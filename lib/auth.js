"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { verifyPassword } = require("./db");

function resolveTokenSecret(env = process.env, argv = process.argv) {
  const envSecret = env.STOKKU_SECRET ? String(env.STOKKU_SECRET).trim() : "";
  if (envSecret) return envSecret;

  const isTestProcess =
    env.NODE_ENV === "test" || argv.some((a) => a.includes(".test."));
  if (isTestProcess) {
    return crypto.randomBytes(32).toString("hex");
  }

  // Derive a single deterministic server-wide secret on multi-instance serverless
  // deployments when STOKKU_SECRET is not explicitly set, avoiding cross-instance 401s.
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY
    ? String(env.SUPABASE_SERVICE_ROLE_KEY).trim()
    : "";
  if (serviceKey) {
    return crypto
      .createHmac("sha256", "stokku-jwt-signing-v1")
      .update(serviceKey)
      .digest("hex");
  }

  const isServerless = Boolean(
    env.VERCEL || env.VERCEL_ENV || env.AWS_LAMBDA_FUNCTION_NAME,
  );
  if (isServerless) {
    console.warn(
      "[StokKu Auth] STOKKU_SECRET env var belum diatur di Vercel; token JWT dapat ter-reset saat cold start.",
    );
  }

  // Persist a machine-local CSPRNG secret (or /tmp fallback on read-only serverless)
  const secretPath = isServerless
    ? path.join(os.tmpdir(), "stokku-data", ".token_secret")
    : path.join(__dirname, "..", "data", ".token_secret");
  try {
    if (fs.existsSync(secretPath)) {
      const existing = fs.readFileSync(secretPath, "utf8").trim();
      if (existing.length >= 32) return existing;
    }
    fs.mkdirSync(path.dirname(secretPath), { recursive: true });
    const generated = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(secretPath, `${generated}\n`, { mode: 0o600 });
    return generated;
  } catch (_) {
    return crypto.randomBytes(32).toString("hex");
  }
}

// Never fall back to a known hardcoded literal secret
const TOKEN_SECRET = resolveTokenSecret();
const ACCESS_TTL_MS = 15 * 60 * 1000; // NFR-S3: max 15 minutes
const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000; // NFR-S6: 5 failures per 15 minutes
const LOGIN_MAX_ATTEMPTS = 5;
const MAX_RATE_ENTRIES = 5000;
const MAX_REVOKED_REFRESH_IDS = 10000;

const loginAttempts = new Map();
const revokedRefreshIds = new Set();

function revokeRefreshId(jti) {
  if (!jti) return;
  revokedRefreshIds.add(jti);
  while (revokedRefreshIds.size > MAX_REVOKED_REFRESH_IDS) {
    const oldest = revokedRefreshIds.values().next().value;
    if (oldest === undefined) break;
    revokedRefreshIds.delete(oldest);
  }
}

function getClientIp(req) {
  const headers = req?.headers || {};
  const isProxied = Boolean(
    process.env.VERCEL ||
    process.env.VERCEL_ENV ||
    process.env.AWS_LAMBDA_FUNCTION_NAME ||
    process.env.TRUST_PROXY === "1" ||
    headers["x-vercel-forwarded-for"],
  );
  if (isProxied) {
    const forwarded =
      headers["x-vercel-forwarded-for"] ||
      headers["x-real-ip"] ||
      headers["x-forwarded-for"];
    if (typeof forwarded === "string" && forwarded.trim()) {
      return forwarded.split(",")[0].trim();
    }
  }
  return String(req?.socket?.remoteAddress || "local");
}

function base64UrlEncode(obj) {
  return Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
}

function base64UrlDecode(str) {
  return JSON.parse(Buffer.from(str, "base64url").toString("utf8"));
}

function signToken(payload) {
  const headerB64 = base64UrlEncode({ alg: "HS256", typ: "JWT" });
  const payloadB64 = base64UrlEncode(payload);
  const sig = crypto
    .createHmac("sha256", TOKEN_SECRET)
    .update(`${headerB64}.${payloadB64}`)
    .digest("base64url");
  return `${headerB64}.${payloadB64}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sig] = parts;
  const expectedSig = crypto
    .createHmac("sha256", TOKEN_SECRET)
    .update(`${headerB64}.${payloadB64}`)
    .digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (
    sigBuf.length !== expBuf.length ||
    !crypto.timingSafeEqual(sigBuf, expBuf)
  ) {
    return null;
  }
  try {
    const header = base64UrlDecode(headerB64);
    if (!header || header.alg !== "HS256" || header.typ !== "JWT") return null;
    const payload = base64UrlDecode(payloadB64);
    if (
      !payload ||
      typeof payload !== "object" ||
      typeof payload.exp !== "number" ||
      !Number.isFinite(payload.exp) ||
      Date.now() > payload.exp
    ) {
      return null;
    }
    return payload;
  } catch (_) {
    return null;
  }
}

function issueTokenPair(user) {
  const now = Date.now();
  const jti = crypto.randomUUID();
  const accessToken = signToken({
    sub: user.id,
    role: user.peran,
    tv: user.token_version || 1,
    type: "access",
    iat: now,
    exp: now + ACCESS_TTL_MS,
  });
  const refreshToken = signToken({
    sub: user.id,
    tv: user.token_version || 1,
    jti,
    type: "refresh",
    iat: now,
    exp: now + REFRESH_TTL_MS,
  });
  return {
    accessToken,
    refreshToken,
    expiresInSeconds: Math.floor(ACCESS_TTL_MS / 1000),
  };
}

function pruneRateMap(now) {
  for (const [k, entry] of loginAttempts.entries()) {
    if (now > entry.resetAt) loginAttempts.delete(k);
  }
  while (loginAttempts.size >= MAX_RATE_ENTRIES) {
    const oldest = loginAttempts.keys().next().value;
    if (oldest === undefined) break;
    loginAttempts.delete(oldest);
  }
}

function checkRateLimit(key, maxAttempts = LOGIN_MAX_ATTEMPTS) {
  const cleanKey = String(key || "").toLowerCase();
  const now = Date.now();
  const entry = loginAttempts.get(cleanKey);
  if (!entry) return { allowed: true };
  if (now > entry.resetAt) {
    loginAttempts.delete(cleanKey);
    return { allowed: true };
  }
  if (entry.count >= maxAttempts) {
    return {
      allowed: false,
      retryAfterSeconds: Math.ceil((entry.resetAt - now) / 1000),
    };
  }
  return { allowed: true };
}

function recordFailedLogin(key, windowMs = LOGIN_WINDOW_MS) {
  const cleanKey = String(key || "").toLowerCase();
  const now = Date.now();
  if (loginAttempts.size >= MAX_RATE_ENTRIES) pruneRateMap(now);
  const entry = loginAttempts.get(cleanKey);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(cleanKey, { count: 1, resetAt: now + windowMs });
  } else {
    entry.count += 1;
  }
}

function clearLoginAttempts(key) {
  loginAttempts.delete(String(key || "").toLowerCase());
}

function authenticateCredentials(
  db,
  username,
  password,
  { ip = "local", scope = "login" } = {},
) {
  const cleanUsername = String(username || "")
    .trim()
    .toLowerCase();
  const rateKey = `${scope}:${ip}:${cleanUsername}`;
  const limit = checkRateLimit(rateKey);
  if (!limit.allowed) {
    return {
      ok: false,
      status: 429,
      error: `Terlalu banyak percobaan login gagal. Coba lagi dalam ${limit.retryAfterSeconds} detik.`,
    };
  }

  const user = db.data.users.find(
    (u) => u.username.toLowerCase() === cleanUsername,
  );
  if (!user || !verifyPassword(password, user.password_hash)) {
    recordFailedLogin(rateKey);
    return { ok: false, status: 401, error: "Username atau password salah." };
  }

  if (!user.aktif) {
    return { ok: false, status: 403, error: "Akun dinonaktifkan oleh Admin." };
  }

  clearLoginAttempts(rateKey);
  return { ok: true, user, tokens: issueTokenPair(user) };
}

function extractBearerToken(req) {
  const authHeader = req.headers.authorization || "";
  if (authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7).trim();
  }
  return null;
}

function resolveUserFromRequest(req, db, queryToken = null) {
  const token = extractBearerToken(req) || queryToken;
  if (!token)
    return { ok: false, status: 401, error: "Token otentikasi diperlukan." };

  const payload = verifyToken(token);
  if (!payload || payload.type !== "access") {
    return {
      ok: false,
      status: 401,
      error: "Token tidak valid atau telah kedaluwarsa.",
    };
  }

  const user = db.data.users.find((u) => u.id === payload.sub);
  if (!user) {
    return { ok: false, status: 401, error: "Akun tidak ditemukan." };
  }
  if (!user.aktif) {
    return {
      ok: false,
      status: 403,
      error: "Sesi dicabut: akun dinonaktifkan oleh Admin.",
    };
  }
  if ((user.token_version || 1) !== payload.tv) {
    return {
      ok: false,
      status: 401,
      error: "Sesi dicabut karena perubahan password atau status akun.",
    };
  }
  return { ok: true, user, payload };
}

function requireAdmin(authResult, db, actionLabel) {
  if (!authResult.ok) return authResult;
  if (authResult.user.peran === "admin") {
    return { ok: true, user: authResult.user };
  }

  // PRD Section 2: Log every User attempt to invoke Admin function
  db.appendAudit({
    pengguna_id: authResult.user.id,
    pengguna: `${authResult.user.nama} (${authResult.user.username})`,
    aksi: "akses.ditolak",
    entitas: "rbac_guard",
    nilai_lama: null,
    nilai_baru: {
      http_status: 403,
      role: authResult.user.peran,
      aksi: actionLabel,
    },
    detail: `403 Forbidden: Akun User (${authResult.user.username}) mencoba ${actionLabel}`,
  });
  db.save();

  return {
    ok: false,
    status: 403,
    error: `403 Forbidden: Hak akses Admin diperlukan untuk ${actionLabel}.`,
  };
}

function sanitizeUser(user) {
  const { password_hash, ...safe } = user;
  return {
    ...safe,
    email: user.email || null,
    sesi_aktif: Boolean(user.aktif),
  };
}

function generateOtpCode() {
  return String(crypto.randomInt(100000, 1000000));
}

function hashResetOtp(code, saltHex, email) {
  const salt = saltHex || crypto.randomBytes(16).toString("hex");
  const normalizedEmail = String(email || "")
    .trim()
    .toLowerCase();
  const normalizedCode = String(code || "").trim();
  const digest = crypto
    .scryptSync(`${normalizedEmail}:${normalizedCode}`, salt, 32)
    .toString("hex");
  return { salt, hash: digest };
}

function verifyResetOtpHash(code, email, saltHex, expectedHex) {
  const cleanCode = String(code || "").trim();
  if (!/^\d{6}$/.test(cleanCode) || !saltHex || !expectedHex) return false;
  const { hash } = hashResetOtp(cleanCode, saltHex, email);
  const actualBuf = Buffer.from(hash, "hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

module.exports = {
  resolveTokenSecret,
  issueTokenPair,
  verifyToken,
  revokedRefreshIds,
  revokeRefreshId,
  getClientIp,
  checkRateLimit,
  recordFailedLogin,
  clearLoginAttempts,
  authenticateCredentials,
  resolveUserFromRequest,
  requireAdmin,
  sanitizeUser,
  generateOtpCode,
  hashResetOtp,
  verifyResetOtpHash,
};
