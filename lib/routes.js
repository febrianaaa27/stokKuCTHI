"use strict";

const fs = require("fs");
const {
  hashPassword,
  verifyPassword,
  validateCredentialForRole,
  uuid,
  normalizePhone,
  normalizeStoreName,
  validateAndNormalizePhone,
  validateAndNormalizeEmail,
  inferUserEmail,
  normalizeProductDiscounts,
  normalizeCapColorInput,
  inferCapPresetKeyFromProduct,
  calculateProductLinePricing,
} = require("./db");
const { toUuid } = require("./supabase-store");
const {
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
} = require("./auth");
const {
  isEmailConfigured,
  buildPasswordResetOtpEmail,
  sendMail,
} = require("./mailer");

const RESET_OTP_TTL_MS = 15 * 60 * 1000;
const RESET_OTP_MAX_ATTEMPTS = 5;
const DEFAULT_RESET_COOLDOWN_MS = 45 * 1000;
const resetCooldownsByDb = new WeakMap();

function getCooldownMap(db) {
  let map = resetCooldownsByDb.get(db);
  if (!map) {
    map = new Map();
    resetCooldownsByDb.set(db, map);
  }
  return map;
}

function pruneResetState(db) {
  const now = Date.now();
  const cooldownMap = getCooldownMap(db);
  if (Array.isArray(db.data.passwordResetTokens)) {
    const before = db.data.passwordResetTokens.length;
    db.data.passwordResetTokens = db.data.passwordResetTokens.filter((t) => {
      const exp = Date.parse(t?.kadaluwarsa_pada || "");
      return Number.isFinite(exp) && exp > now && !t?.used_at;
    });
    if (db.data.passwordResetTokens.length !== before) {
      db.save();
    }
  } else {
    db.data.passwordResetTokens = [];
  }
  for (const [k, ts] of cooldownMap.entries()) {
    if (now - ts > 3600 * 1000) cooldownMap.delete(k);
  }
  while (cooldownMap.size > 2000) {
    const oldest = cooldownMap.keys().next().value;
    if (oldest === undefined) break;
    cooldownMap.delete(oldest);
  }
  return cooldownMap;
}

const MAX_BODY_BYTES = 1024 * 1024;
const sseClients = new Set();

function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
  });
  res.end(JSON.stringify(data));
}

function getIdemp(db, key) {
  if (!key || !db.data.idempotencyKeys) return null;
  return Object.hasOwn(db.data.idempotencyKeys, key)
    ? db.data.idempotencyKeys[key]
    : null;
}

function setIdemp(db, key, val) {
  if (!key) return;
  if (!db.data.idempotencyKeys || typeof db.data.idempotencyKeys !== "object") {
    db.data.idempotencyKeys = {};
  }
  db.data.idempotencyKeys[key] = val;
}

function isValidClientToken(val) {
  if (val === undefined || val === null || val === "") return true;
  return typeof val === "string" && /^[a-zA-Z0-9:_-]{2,80}$/.test(val.trim());
}

function isValidNomorNotaInput(val) {
  if (val === undefined || val === null || val === "") return true;
  return typeof val === "string" && /^[a-zA-Z0-9_-]{3,48}$/.test(val.trim());
}

function getLastMonthCutoffMs(refDate = new Date()) {
  // Compute 1 calendar month back anchored to start of day in WIB (+07:00)
  const wibOffsetMs = 7 * 3600 * 1000;
  const wibNow = new Date(refDate.getTime() + wibOffsetMs);
  wibNow.setUTCMonth(wibNow.getUTCMonth() - 1);
  wibNow.setUTCHours(0, 0, 0, 0);
  return wibNow.getTime() - wibOffsetMs;
}

function isWithinLastMonth(iso, cutoffMs = getLastMonthCutoffMs()) {
  const ts = Date.parse(iso || "");
  return Number.isFinite(ts) && ts >= cutoffMs;
}

function sortByReceiptDateDesc(list) {
  return list.slice().sort((a, b) => {
    const ta = Date.parse(a?.waktu_kejadian || a?.dibuat_pada || "");
    const tb = Date.parse(b?.waktu_kejadian || b?.dibuat_pada || "");
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
  });
}

function computeStoreProductSales(
  db,
  { allowedStoreIds = null, sinceMs = null } = {},
) {
  const byStore = {};
  const jualMutByTx = new Map();
  (db.data.mutations || []).forEach((m) => {
    if (!m || m.jenis !== "jual" || !m.transaksi_id) return;
    if (!jualMutByTx.has(m.transaksi_id)) jualMutByTx.set(m.transaksi_id, []);
    jualMutByTx.get(m.transaksi_id).push(m);
  });

  const addUnit = (storeId, prodId, qty) => {
    const q = Number(qty) || 0;
    if (!storeId || !prodId || q <= 0) return;
    if (!byStore[storeId]) byStore[storeId] = {};
    byStore[storeId][prodId] = (byStore[storeId][prodId] || 0) + q;
  };

  (db.data.transactions || []).forEach((t) => {
    if (!t || t.status === "konflik_stok" || !t.toko_id) return;
    if (allowedStoreIds && !allowedStoreIds.has(t.toko_id)) return;
    if (
      sinceMs !== null &&
      !isWithinLastMonth(t.waktu_kejadian || t.dibuat_pada, sinceMs)
    ) {
      return;
    }
    const items = Array.isArray(t.items) && t.items.length ? t.items : null;
    if (items) {
      items.forEach((it) => addUnit(t.toko_id, it?.produk_id, it?.qty));
    } else {
      (jualMutByTx.get(t.id) || []).forEach((m) =>
        addUnit(
          t.toko_id,
          m.produk_id,
          Math.abs(Number(m.jumlah_perubahan) || 0),
        ),
      );
    }
  });
  return byStore;
}

function computeStoreMonthlyProductSales(db, opts = {}) {
  return computeStoreProductSales(db, {
    ...opts,
    sinceMs: getLastMonthCutoffMs(),
  });
}

function parseOptionalIsoTimestamp(val, fallbackIso) {
  if (val === undefined || val === null || val === "") {
    return { ok: true, iso: fallbackIso };
  }
  if (typeof val !== "string") {
    return { ok: false, error: "Format waktu_kejadian tidak valid." };
  }
  const ts = Date.parse(val.trim());
  if (!Number.isFinite(ts)) {
    return {
      ok: false,
      error: "Format timestamp ISO waktu_kejadian tidak valid.",
    };
  }
  return { ok: true, iso: new Date(ts).toISOString() };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks = [];
    req.on("data", (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        settled = true;
        req.pause?.();
        reject(
          Object.assign(new Error("Payload terlalu besar"), { status: 413 }),
        );
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) return resolve({});
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return reject(
            Object.assign(new Error("Body JSON harus berupa objek."), {
              status: 400,
            }),
          );
        }
        resolve(parsed);
      } catch (_) {
        reject(
          Object.assign(new Error("Body JSON tidak valid."), { status: 400 }),
        );
      }
    });
    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function broadcastEvent(
  type,
  payload = {},
  { targetUserId = null, adminOnly = false } = {},
) {
  const msg = `event: ${type}\ndata: ${JSON.stringify({ ...payload, timestamp: new Date().toISOString() })}\n\n`;
  for (const client of sseClients) {
    if (adminOnly && client.role !== "admin") continue;
    if (
      targetUserId &&
      client.role !== "admin" &&
      client.userId !== targetUserId
    ) {
      continue;
    }
    try {
      client.res.write(msg);
    } catch (_) {
      sseClients.delete(client);
    }
  }
}

async function resolveStoreRegion(
  db,
  { wilayah_id, wilayah_nama },
  { isCreate = false } = {},
) {
  const cleanId = String(wilayah_id || "").trim();
  const cleanName = normalizeStoreName(wilayah_nama || "");

  if (cleanId) {
    const byId = db.data.regions.find((r) => r.id === cleanId);
    if (byId) {
      if (isCreate && !byId.aktif) {
        return {
          ok: false,
          status: 409,
          error: `Wilayah "${byId.nama}" berstatus nonaktif. Pilih wilayah aktif.`,
        };
      }
      return { ok: true, region: byId };
    }
    if (!cleanName) {
      return {
        ok: false,
        status: 404,
        error: isCreate
          ? "Kategori/wilayah tidak ditemukan dalam daftar Admin."
          : "Kategori/wilayah tidak ditemukan.",
      };
    }
  }

  if (!cleanName) {
    return {
      ok: false,
      status: 400,
      error: "Kategori/wilayah wajib diisi (F1-AC1).",
    };
  }

  const existing = db.data.regions.find(
    (r) => normalizeStoreName(r.nama).toLowerCase() === cleanName.toLowerCase(),
  );
  if (existing) {
    if (!existing.aktif) {
      if (db.supabase?.isConnected()) {
        const supRes = await db.supabase.upsertRegion({
          ...existing,
          aktif: true,
        });
        if (!supRes.ok) {
          return {
            ok: false,
            status: 500,
            error: "Gagal mengaktifkan kembali wilayah di database.",
          };
        }
      }
      existing.aktif = true;
    }
    return { ok: true, region: existing };
  }

  const rawId = uuid("reg");
  const created = {
    id: db.supabase?.isConnected() ? toUuid(rawId) : rawId,
    nama: cleanName,
    aktif: true,
  };
  if (db.supabase?.isConnected()) {
    const supReg = await db.supabase.upsertRegion(created);
    if (!supReg.ok) {
      if (supReg.code === "23505" && db.supabase.client) {
        const { data: rows } = await db.supabase.client
          .from("wilayah")
          .select("*")
          .ilike("nama", cleanName)
          .limit(1);
        if (rows?.[0]) {
          const fetched = rows[0];
          db.data.regions.push(fetched);
          return { ok: true, region: fetched };
        }
      }
      return {
        ok: false,
        status: supReg.code === "23505" ? 409 : 500,
        error: "Gagal menyimpan wilayah baru ke database.",
      };
    }
  }
  db.data.regions.push(created);
  return { ok: true, region: created };
}

function parseUrl(req) {
  try {
    const urlObj = new URL(req.url || "/", "http://localhost");
    return {
      pathname: urlObj.pathname,
      query: Object.fromEntries(urlObj.searchParams.entries()),
    };
  } catch (_) {
    throw Object.assign(new Error("URL permintaan tidak valid."), {
      status: 400,
    });
  }
}

function matchPath(pattern, pathname) {
  const pParts = pattern.split("/").filter(Boolean);
  const aParts = pathname.split("/").filter(Boolean);
  if (pParts.length !== aParts.length) return null;
  const params = {};
  for (let i = 0; i < pParts.length; i++) {
    if (pParts[i].startsWith(":")) {
      try {
        params[pParts[i].slice(1)] = decodeURIComponent(aParts[i]);
      } catch (_) {
        throw Object.assign(new Error("Parameter URL tidak valid."), {
          status: 400,
        });
      }
    } else if (pParts[i] !== aParts[i]) {
      return null;
    }
  }
  return params;
}

// --------------------------------------------------------------------------
// Atomic Stock & Transaction Domain Helpers (Shared by Live & Sync Endpoints)
// --------------------------------------------------------------------------
function isValidIsoDateOnly(str) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const parsed = new Date(`${str}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === str
  );
}

async function executeRestock(db, user, body) {
  const {
    client_batch_id,
    toko_id,
    tanggal = null,
    items,
    catatan = "",
    confirm_large = false,
  } = body;
  if (!isValidClientToken(client_batch_id)) {
    return { status: 400, error: "Format client_batch_id tidak valid." };
  }
  const restockIdempKey = client_batch_id
    ? `${user.id}:rst:${String(client_batch_id).trim()}`
    : "";
  const existingBatch = getIdemp(db, restockIdempKey);
  if (existingBatch) {
    return {
      status: 200,
      data: existingBatch,
      deduplicated: true,
    };
  }

  const storeId = String(toko_id || "").trim();
  if (!storeId)
    return { status: 400, error: "Toko tujuan wajib dipilih (F2-AC1)." };
  const store = db.data.stores.find((s) => s.id === storeId);
  if (!store) return { status: 404, error: "Toko tujuan tidak ditemukan." };
  if (store.tipe === "gudang")
    return {
      status: 400,
      error: "Stok gudang telah dihapus. Sistem hanya menyediakan stok toko.",
    };
  if (!store.aktif)
    return {
      status: 409,
      error:
        "Lokasi tujuan nonaktif dan tidak dapat di-restock (F2 Edge Case).",
    };

  const rawDate =
    tanggal === null || tanggal === undefined ? "" : String(tanggal).trim();
  if (rawDate && !isValidIsoDateOnly(rawDate)) {
    return {
      status: 400,
      error: "Format tanggal restock tidak valid (gunakan YYYY-MM-DD).",
    };
  }

  const rawNote =
    catatan === null || catatan === undefined ? "" : String(catatan).trim();
  if (rawNote.length > 200) {
    return { status: 400, error: "Catatan maksimal 200 karakter (F2-AC1)." };
  }

  if (!Array.isArray(items) || items.length === 0) {
    return { status: 400, error: "Minimal 1 baris produk harus diisi." };
  }

  const merged = new Map();
  for (const row of items) {
    const prodId = String(row?.produk_id || "").trim();
    if (!prodId) {
      return {
        status: 400,
        error: "Produk pada setiap baris wajib dipilih (F2-AC1).",
      };
    }
    const qtyRaw = row?.qty;
    const qty =
      typeof qtyRaw === "boolean" || String(qtyRaw ?? "").trim() === ""
        ? NaN
        : Number(qtyRaw);
    if (!Number.isInteger(qty) || qty <= 0) {
      return {
        status: 400,
        error:
          "Kuantitas restock harus bilangan bulat lebih dari 0 (F2-AC1 / F2 Edge Case).",
      };
    }
    const prod = db.data.products.find((p) => p.id === prodId);
    if (!prod)
      return { status: 404, error: `Produk ${prodId} tidak ditemukan.` };
    if (!prod.aktif)
      return {
        status: 409,
        error: `Produk "${prod.nama}" nonaktif dan tidak dapat di-restock.`,
      };

    const prev = merged.get(prodId) || { produk_id: prodId, qty: 0 };
    prev.qty += qty;
    merged.set(prodId, prev);
  }

  const normalizedItems = Array.from(merged.values());
  for (const row of normalizedItems) {
    if (row.qty >= 100000 && !confirm_large) {
      return {
        status: 422,
        error:
          "Kuantitas sangat besar (>= 100.000). Kirim confirm_large=true untuk konfirmasi.",
      };
    }
  }

  const batchId = client_batch_id || uuid("batch");
  const nowIso = new Date().toISOString();
  const eventIso = rawDate ? `${rawDate}T${nowIso.slice(11)}` : nowIso;
  const storedNote = rawNote || "Restock Admin";

  const createdMutations = [];
  const nextStocks = [];
  for (const row of normalizedItems) {
    const cur = db.data.stocks[storeId]?.[row.produk_id] || {
      jumlah: 0,
      versi: 1,
    };
    const before = cur.jumlah;
    const after = before + row.qty;
    nextStocks.push({
      produk_id: row.produk_id,
      entry: {
        jumlah: after,
        versi: (cur.versi || 1) + 1,
        diperbarui_pada: nowIso,
      },
    });
    const mut = {
      id: uuid("mut"),
      batch_id: batchId,
      toko_id: storeId,
      produk_id: row.produk_id,
      jenis: "masuk",
      jumlah_perubahan: row.qty,
      stok_sebelum: before,
      stok_sesudah: after,
      transaksi_id: null,
      pengguna_id: user.id,
      pengguna: user.nama,
      catatan: storedNote,
      waktu_kejadian: eventIso,
      dibuat_pada: nowIso,
    };
    createdMutations.push(mut);
  }

  if (db.supabase?.isConnected()) {
    const supRes = await db.supabase.callRestockRpc({
      batch_id: batchId,
      toko_id: storeId,
      pengguna_id: user.id,
      items: normalizedItems,
      catatan: storedNote,
      waktu: eventIso,
    });
    if (!supRes.ok) {
      console.error("[RestockRpcSync]", supRes.error);
      return {
        status: 500,
        error: "Gagal menyinkronkan restock ke database.",
      };
    }
  }

  if (!db.data.stocks[storeId]) db.data.stocks[storeId] = {};
  for (const s of nextStocks) {
    db.data.stocks[storeId][s.produk_id] = s.entry;
  }
  for (let i = createdMutations.length - 1; i >= 0; i--) {
    db.data.mutations.unshift(createdMutations[i]);
  }

  db.appendAudit({
    pengguna_id: user.id,
    pengguna: user.nama,
    aksi: "restock.simpan",
    entitas: "mutasi_stok",
    entitas_id: batchId,
    nilai_lama: null,
    nilai_baru: {
      batch_id: batchId,
      toko_id: storeId,
      tanggal: eventIso.slice(0, 10),
      baris: normalizedItems.length,
    },
    detail: `Restock ${normalizedItems.length} baris produk ke ${store.nama}`,
  });

  const result = {
    batch_id: batchId,
    toko_id: storeId,
    tanggal: eventIso.slice(0, 10),
    catatan: storedNote,
    mutations: createdMutations,
  };
  if (restockIdempKey) setIdemp(db, restockIdempKey, result);
  db.save();
  broadcastEvent("stock_updated", { toko_id: storeId, jenis: "masuk" });
  return { status: 201, data: result };
}

async function executeStockOut(db, user, body) {
  const {
    client_op_id,
    toko_id,
    produk_id,
    qty,
    jenis_keluar = "Pengambilan",
    catatan = "",
    expected_versi = null,
    waktu_kejadian = null,
  } = body;

  if (!isValidClientToken(client_op_id)) {
    return { status: 400, error: "Format client_op_id tidak valid." };
  }
  const outIdempKey = client_op_id
    ? `${user.id}:out:${String(client_op_id).trim()}`
    : "";
  const existingOut = getIdemp(db, outIdempKey);
  if (existingOut) {
    return {
      status: 200,
      data: existingOut,
      deduplicated: true,
    };
  }

  const store = db.data.stores.find((s) => s.id === toko_id);
  if (!store || !store.aktif)
    return {
      status: 409,
      error: "Toko tidak ditemukan atau sudah dinonaktifkan.",
      code: "STORE_INACTIVE",
    };

  const prod = db.data.products.find((p) => p.id === produk_id);
  if (!prod || !prod.aktif)
    return {
      status: 409,
      error: "Produk tidak ditemukan atau sudah dinonaktifkan.",
    };

  const qtyNum =
    typeof qty === "boolean" || String(qty ?? "").trim() === ""
      ? NaN
      : Number(qty);
  if (!Number.isInteger(qtyNum) || qtyNum <= 0) {
    return {
      status: 400,
      error: "Kuantitas stok keluar harus bilangan bulat > 0.",
    };
  }

  const nowIso = new Date().toISOString();
  const tsCheck = parseOptionalIsoTimestamp(waktu_kejadian, nowIso);
  if (!tsCheck.ok) return { status: 400, error: tsCheck.error };
  const eventIso = tsCheck.iso;

  const cur = db.getStockEntry(toko_id, produk_id);
  if (expected_versi !== null && Number(expected_versi) !== (cur.versi || 1)) {
    return {
      status: 409,
      error:
        "Data stok berubah sejak form dibuka (versi usang). Muat ulang stok terbaru.",
      code: "STALE_VERSION",
      currentStock: cur.jumlah,
      currentVersion: cur.versi,
    };
  }

  if (qtyNum > cur.jumlah) {
    return {
      status: 409,
      error: `Stok tersisa ${cur.jumlah}`,
      code: "INSUFFICIENT_STOCK",
      currentStock: cur.jumlah,
    };
  }

  const mut = {
    id: uuid("mut"),
    batch_id: null,
    toko_id,
    produk_id,
    jenis: "keluar",
    jumlah_perubahan: -qtyNum,
    stok_sebelum: cur.jumlah,
    stok_sesudah: cur.jumlah - qtyNum,
    transaksi_id: null,
    pengguna_id: user.id,
    pengguna: user.nama,
    catatan: String(catatan || jenis_keluar).slice(0, 200),
    waktu_kejadian: eventIso,
    dibuat_pada: nowIso,
  };

  if (db.supabase?.isConnected()) {
    const supRes = await db.supabase.callStockOutRpc({
      toko_id,
      produk_id,
      pengguna_id: user.id,
      qty: qtyNum,
      catatan: mut.catatan,
      expected_versi,
      waktu: eventIso,
    });
    if (!supRes.ok) {
      console.error("[StockOutRpcSync]", supRes.error);
      const isConflict = /STALE|VERSI|mencukupi|tersisa/i.test(
        supRes.error || "",
      );
      return {
        status: isConflict ? 409 : 500,
        error: isConflict
          ? supRes.error
          : "Gagal menyinkronkan stok keluar ke database.",
      };
    }
  }

  if (!db.data.stocks[toko_id]) db.data.stocks[toko_id] = {};
  db.data.stocks[toko_id][produk_id] = {
    jumlah: cur.jumlah - qtyNum,
    versi: (cur.versi || 1) + 1,
    diperbarui_pada: nowIso,
  };
  db.data.mutations.unshift(mut);

  const result = { mutation: mut, stock: db.data.stocks[toko_id][produk_id] };
  if (outIdempKey) setIdemp(db, outIdempKey, result);
  db.save();
  broadcastEvent("stock_updated", { toko_id, produk_id, jenis: "keluar" });
  return { status: 201, data: result };
}

function validateSaleItemDiscountFields(row) {
  if (
    row.diskon_manual_persen !== undefined &&
    row.diskon_manual_persen !== null &&
    row.diskon_manual_persen !== ""
  ) {
    const pct = Number(row.diskon_manual_persen);
    if (!Number.isInteger(pct) || pct < 0 || pct > 99) {
      return {
        ok: false,
        error: "Custom diskon (%) harus bilangan bulat 0–99%.",
      };
    }
  }
  if (
    row.diskon_manual_nominal !== undefined &&
    row.diskon_manual_nominal !== null &&
    row.diskon_manual_nominal !== ""
  ) {
    const nom = Number(row.diskon_manual_nominal);
    if (!Number.isInteger(nom) || nom < 0) {
      return {
        ok: false,
        error: "Custom potongan diskon (Rp) harus bilangan bulat >= 0.",
      };
    }
  }
  if (
    row.harga_khusus !== undefined &&
    row.harga_khusus !== null &&
    row.harga_khusus !== ""
  ) {
    const hk = Number(row.harga_khusus);
    if (!Number.isInteger(hk) || hk <= 0) {
      return {
        ok: false,
        error: "Harga khusus harus bilangan bulat positif (> 0).",
      };
    }
  }
  return { ok: true };
}

async function executeSaleTransaction(
  db,
  user,
  body,
  { allowOfflineConflict = false } = {},
) {
  const {
    id: clientTxId,
    toko_id,
    nama_pembeli = "",
    items,
    waktu_kejadian = null,
    device_code = "A07",
  } = body;

  if (!isValidClientToken(clientTxId)) {
    return { status: 400, error: "Format ID transaksi tidak valid." };
  }
  if (!isValidNomorNotaInput(body.nomor_nota)) {
    return { status: 400, error: "Format nomor nota tidak valid." };
  }
  const txIdempKey = clientTxId
    ? `${user.id}:tx:${String(clientTxId).trim()}`
    : "";
  const existingTx = getIdemp(db, txIdempKey);
  if (existingTx) {
    return {
      status: 200,
      data: existingTx,
      deduplicated: true,
    };
  }

  const store = db.data.stores.find((s) => s.id === toko_id);
  if (!store || !store.aktif)
    return {
      status: 409,
      error: "Toko sumber tidak ditemukan atau nonaktif.",
      code: "STORE_INACTIVE",
    };
  if (!Array.isArray(items) || items.length === 0) {
    return { status: 400, error: "Keranjang transaksi kosong." };
  }

  // Merge duplicate product rows server-side if present
  const merged = new Map();
  for (const row of items) {
    const qty =
      typeof row?.qty === "boolean" || String(row?.qty ?? "").trim() === ""
        ? NaN
        : Number(row?.qty);
    if (!Number.isInteger(qty) || qty <= 0) {
      return {
        status: 400,
        error: "Kuantitas produk harus bilangan bulat > 0.",
      };
    }
    const discCheck = validateSaleItemDiscountFields(row);
    if (!discCheck.ok) {
      return { status: 400, error: discCheck.error };
    }
    const prev = merged.get(row.produk_id) || {
      produk_id: row.produk_id,
      qty: 0,
      pakai_diskon_perusahaan: row.pakai_diskon_perusahaan !== false,
      diskon_manual_persen: row.diskon_manual_persen,
      diskon_manual_nominal: row.diskon_manual_nominal,
      harga_khusus: row.harga_khusus,
    };
    prev.qty += qty;
    if (row.pakai_diskon_perusahaan === false)
      prev.pakai_diskon_perusahaan = false;
    else if (row.pakai_diskon_perusahaan === true)
      prev.pakai_diskon_perusahaan = true;
    if (
      row.diskon_manual_persen !== undefined &&
      row.diskon_manual_persen !== null &&
      row.diskon_manual_persen !== ""
    ) {
      prev.diskon_manual_persen = row.diskon_manual_persen;
    }
    if (
      row.diskon_manual_nominal !== undefined &&
      row.diskon_manual_nominal !== null &&
      row.diskon_manual_nominal !== ""
    ) {
      prev.diskon_manual_nominal = row.diskon_manual_nominal;
    }
    if (
      row.harga_khusus !== undefined &&
      row.harga_khusus !== null &&
      row.harga_khusus !== ""
    ) {
      prev.harga_khusus = row.harga_khusus;
    }
    merged.set(row.produk_id, prev);
  }

  // Validate products and conditional stock >= qty (NFR-R4)
  const resolvedItems = [];
  let insufficientMsg = null;

  for (const row of merged.values()) {
    const prod = db.data.products.find((p) => p.id === row.produk_id);
    if (!prod || !prod.aktif) {
      return {
        status: 409,
        error: `Produk ${row.produk_id} tidak aktif atau tidak ditemukan.`,
      };
    }
    if (
      row.diskon_manual_nominal !== undefined &&
      row.diskon_manual_nominal !== null &&
      row.diskon_manual_nominal !== ""
    ) {
      if (Number(row.diskon_manual_nominal) >= prod.harga_jual) {
        return {
          status: 400,
          error: `Potongan diskon (Rp) untuk "${prod.nama}" harus lebih kecil dari harga normal.`,
        };
      }
    }
    const cur = db.getStockEntry(toko_id, row.produk_id);
    if (row.qty > cur.jumlah) {
      insufficientMsg = `${prod.nama}: stok tersisa ${cur.jumlah}, diminta ${row.qty}`;
      if (!allowOfflineConflict) {
        return {
          status: 409,
          error: `Stok tidak mencukupi (${insufficientMsg})`,
          code: "INSUFFICIENT_STOCK",
        };
      }
    }

    // F4-AC2 + Company Discounts: User can pick company/wholesale/custom % or Rp discounts; harga_khusus override remains Admin-only
    const pricing = calculateProductLinePricing(prod, {
      qty: row.qty,
      isAdmin: user.peran === "admin",
      pakai_diskon_perusahaan: row.pakai_diskon_perusahaan,
      diskon_manual_persen: row.diskon_manual_persen,
      diskon_manual_nominal: row.diskon_manual_nominal,
      harga_khusus: row.harga_khusus,
    });

    resolvedItems.push({ prod, qty: row.qty, pricing, row, cur });
  }

  const requestedNomorNota = body.nomor_nota
    ? String(body.nomor_nota).trim()
    : "";
  if (
    requestedNomorNota &&
    db.data.transactions.some((t) => t.nomor_nota === requestedNomorNota)
  ) {
    return {
      status: 409,
      error: `Nomor nota "${requestedNomorNota}" sudah digunakan transaksi lain.`,
    };
  }
  const nowIso = new Date().toISOString();
  const tsCheck = parseOptionalIsoTimestamp(waktu_kejadian, nowIso);
  if (!tsCheck.ok) return { status: 400, error: tsCheck.error };
  const eventIso = tsCheck.iso;
  const datePart = eventIso.slice(0, 10).replace(/-/g, "");
  const nextReceiptSeq = requestedNomorNota
    ? db.data.receiptSeq
    : db.data.receiptSeq + 1;
  const seqStr = String(db.data.receiptSeq).padStart(4, "0");
  const cleanDevice =
    String(device_code || "A07")
      .replace(/[^a-zA-Z0-9_-]/g, "")
      .slice(0, 16) || "A07";
  const nomorNota =
    requestedNomorNota || `INV-${datePart}-${cleanDevice}-${seqStr}`;
  const txId = (clientTxId && String(clientTxId).trim()) || uuid("tx");

  // If offline conflict occurred during sync, NEVER make stock negative (PRD 6.3 & NFR-R4)
  if (insufficientMsg && allowOfflineConflict) {
    let total = 0;
    let totalDiskon = 0;
    const txItems = resolvedItems.map(({ prod, qty, pricing, cur }) => {
      const sub = qty * pricing.harga_satuan;
      const lineDisc = pricing.diskon_nominal_per_unit * qty;
      total += sub;
      totalDiskon += lineDisc;
      return {
        id: uuid("item"),
        produk_id: prod.id,
        nama_produk: prod.nama,
        harga_normal: pricing.harga_normal,
        harga_satuan: pricing.harga_satuan,
        diskon_persen: pricing.diskon_persen,
        diskon_nominal: lineDisc,
        jenis_diskon: pricing.jenis_diskon,
        qty,
        subtotal: sub,
        sisa_setelah: cur.jumlah,
      };
    });
    const tx = {
      id: txId,
      nomor_nota: nomorNota,
      toko_id,
      petugas_id: user.id,
      petugas: user.nama,
      petugas_role: user.peran,
      nama_pembeli: String(nama_pembeli || "").trim() || "Umum",
      total,
      total_diskon: totalDiskon,
      status: "konflik_stok",
      catatan_konflik: insufficientMsg,
      setoran_diterima: false,
      setoran_diterima_pada: null,
      setoran_diterima_oleh_id: null,
      setoran_diterima_oleh: null,
      catatan_setoran: "",
      waktu_kejadian: eventIso,
      disinkronkan_pada: nowIso,
      items: txItems,
      total_stok_toko_saat_itu: db.getStoreTotalStock(toko_id),
    };
    const qEntry = {
      id: uuid("sync"),
      tx_id: txId,
      petugas_id: user.id,
      label: `Konflik Offline ${nomorNota} — ${insufficientMsg}`,
      status: "konflik_stok",
      waktu_kejadian: eventIso,
    };
    if (db.supabase?.isConnected()) {
      const supRes = await db.supabase.callRecordSaleRpc({
        tx_id: txId,
        nomor_nota: nomorNota,
        toko_id,
        petugas_id: user.id,
        nama_pembeli: tx.nama_pembeli,
        items: resolvedItems.map((r) => ({
          produk_id: r.prod.id,
          qty: r.qty,
          pakai_diskon_perusahaan: r.row.pakai_diskon_perusahaan !== false,
          diskon_manual_persen: r.row.diskon_manual_persen ?? null,
          diskon_manual_nominal: r.row.diskon_manual_nominal ?? null,
          harga_khusus:
            user.peran === "admin" ? (r.row.harga_khusus ?? null) : null,
        })),
        waktu: eventIso,
        allow_offline_conflict: true,
      });
      if (!supRes.ok) {
        console.error("[RecordSaleConflictSync]", supRes.error);
        return {
          status: 500,
          error: "Gagal menyinkronkan konflik transaksi ke database.",
        };
      }
      if (supRes.data?.queue_id) {
        qEntry.id = supRes.data.queue_id;
      }
    }
    db.data.receiptSeq = nextReceiptSeq;
    db.data.transactions.unshift(tx);
    db.data.offlineQueue.unshift(qEntry);
    if (txIdempKey)
      setIdemp(db, txIdempKey, { transaction: tx, conflict: true });
    db.save();
    broadcastEvent(
      "conflict_detected",
      { tx_id: txId, toko_id },
      { targetUserId: user.id },
    );
    return {
      status: 202,
      data: { transaction: tx, conflict: true, queueItem: qEntry },
    };
  }

  // Prepare atomic deduction & mutation logging before persisting
  let total = 0;
  let totalDiskon = 0;
  let soldDelta = 0;
  const nextStocks = [];
  const nextMutations = [];
  const txItems = resolvedItems.map(({ prod, qty, pricing, cur }) => {
    const after = cur.jumlah - qty;
    soldDelta += qty;
    nextStocks.push({
      prodId: prod.id,
      entry: {
        jumlah: after,
        versi: (cur.versi || 1) + 1,
        diperbarui_pada: nowIso,
      },
    });
    const sub = qty * pricing.harga_satuan;
    const lineDisc = pricing.diskon_nominal_per_unit * qty;
    total += sub;
    totalDiskon += lineDisc;

    nextMutations.push({
      id: uuid("mut"),
      batch_id: null,
      toko_id,
      produk_id: prod.id,
      jenis: "jual",
      jumlah_perubahan: -qty,
      stok_sebelum: cur.jumlah,
      stok_sesudah: after,
      transaksi_id: txId,
      pengguna_id: user.id,
      pengguna: user.nama,
      catatan: `Nota ${nomorNota}`,
      waktu_kejadian: eventIso,
      dibuat_pada: nowIso,
    });

    return {
      id: uuid("item"),
      produk_id: prod.id,
      nama_produk: prod.nama,
      harga_normal: pricing.harga_normal,
      harga_satuan: pricing.harga_satuan,
      diskon_persen: pricing.diskon_persen,
      diskon_nominal: lineDisc,
      jenis_diskon: pricing.jenis_diskon,
      qty,
      subtotal: sub,
      sisa_setelah: after,
    };
  });

  if (db.supabase?.isConnected()) {
    const supRes = await db.supabase.callRecordSaleRpc({
      tx_id: txId,
      nomor_nota: nomorNota,
      toko_id,
      petugas_id: user.id,
      nama_pembeli: String(nama_pembeli || "").trim() || "Umum",
      items: resolvedItems.map((r) => ({
        produk_id: r.prod.id,
        qty: r.qty,
        pakai_diskon_perusahaan: r.row.pakai_diskon_perusahaan !== false,
        diskon_manual_persen: r.row.diskon_manual_persen ?? null,
        diskon_manual_nominal: r.row.diskon_manual_nominal ?? null,
        harga_khusus:
          user.peran === "admin" ? (r.row.harga_khusus ?? null) : null,
      })),
      waktu: eventIso,
      allow_offline_conflict: false,
    });
    if (!supRes.ok) {
      console.error("[RecordSaleSync]", supRes.error);
      const isConflict = /stok tidak mencukupi/i.test(supRes.error || "");
      return {
        status: isConflict ? 409 : 500,
        error: isConflict
          ? supRes.error
          : "Gagal mencatat transaksi ke database.",
        ...(isConflict ? { code: "INSUFFICIENT_STOCK" } : {}),
      };
    }
  }

  db.data.receiptSeq = nextReceiptSeq;
  if (!db.data.stocks[toko_id]) db.data.stocks[toko_id] = {};
  nextStocks.forEach(({ prodId, entry }) => {
    db.data.stocks[toko_id][prodId] = entry;
  });
  for (let i = nextMutations.length - 1; i >= 0; i--) {
    db.data.mutations.unshift(nextMutations[i]);
  }

  const totalTokoSetelah = db.getStoreTotalStock(toko_id);
  const soldMap = new Map(txItems.map((it) => [it.produk_id, it.sisa_setelah]));
  const sisaStokProduk = [
    ...txItems.map((it) => ({
      produk_id: it.produk_id,
      nama_produk: it.nama_produk,
      sisa: it.sisa_setelah,
    })),
    ...db.data.products
      .filter((p) => !soldMap.has(p.id) && db.getStock(toko_id, p.id) > 0)
      .map((p) => ({
        produk_id: p.id,
        nama_produk: p.nama,
        sisa: db.getStock(toko_id, p.id),
      })),
  ];

  const tx = {
    id: txId,
    nomor_nota: nomorNota,
    toko_id,
    petugas_id: user.id,
    petugas: user.nama,
    petugas_role: user.peran,
    nama_pembeli: String(nama_pembeli || "").trim() || "Umum",
    total,
    total_diskon: totalDiskon,
    status: "selesai",
    setoran_diterima: false,
    setoran_diterima_pada: null,
    setoran_diterima_oleh_id: null,
    setoran_diterima_oleh: null,
    catatan_setoran: "",
    waktu_kejadian: eventIso,
    disinkronkan_pada: nowIso,
    items: txItems,
    sisa_stok_produk: sisaStokProduk,
    total_stok_toko_saat_itu: totalTokoSetelah,
  };
  db.data.transactions.unshift(tx);

  const result = { transaction: tx };
  if (txIdempKey) setIdemp(db, txIdempKey, result);
  db.save();
  broadcastEvent("stock_updated", { toko_id, jenis: "jual", tx_id: txId });
  return { status: 201, data: result };
}

async function executeManualFarmerSale(db, user, body) {
  const {
    id: rawId,
    client_sale_id,
    nama_pembeli,
    alamat_pembeli,
    telepon_pembeli,
    catatan = "",
    items,
    diskon_nota_tipe = "none",
    diskon_nota_nilai = 0,
    waktu_kejadian = null,
    device_code = "A07",
  } = body;

  const clientSaleId = client_sale_id || rawId;
  if (!isValidClientToken(clientSaleId)) {
    return { status: 400, error: "Format ID penjualan manual tidak valid." };
  }
  if (!isValidNomorNotaInput(body.nomor_nota)) {
    return { status: 400, error: "Format nomor nota manual tidak valid." };
  }
  const mnfIdempKey = clientSaleId
    ? `${user.id}:mnf:${String(clientSaleId).trim()}`
    : "";
  const existingMnf = getIdemp(db, mnfIdempKey);
  if (existingMnf) {
    return {
      status: 200,
      data: existingMnf,
      deduplicated: true,
    };
  }

  const buyerName = String(nama_pembeli || "").trim();
  const buyerAddr = String(alamat_pembeli || "").trim();
  if (!buyerName)
    return { status: 400, error: "Nama pembeli (petani) wajib diisi." };
  if (buyerName.length > 100)
    return { status: 400, error: "Nama pembeli maksimal 100 karakter." };
  if (!buyerAddr) return { status: 400, error: "Alamat pembeli wajib diisi." };
  if (buyerAddr.length > 250)
    return { status: 400, error: "Alamat pembeli maksimal 250 karakter." };

  const phoneCheck = validateAndNormalizePhone(telepon_pembeli);
  if (!phoneCheck.ok) {
    return {
      status: 400,
      error:
        "No. telepon pembeli tidak valid. Masukkan 9–15 digit nomor telepon/HP aktif.",
    };
  }
  if (!Array.isArray(items) || items.length === 0) {
    return {
      status: 400,
      error: "Daftar produk penjualan manual masih kosong.",
    };
  }

  const merged = new Map();
  for (const row of items) {
    const qty =
      typeof row?.qty === "boolean" || String(row?.qty ?? "").trim() === ""
        ? NaN
        : Number(row?.qty);
    if (!Number.isInteger(qty) || qty <= 0) {
      return {
        status: 400,
        error: "Kuantitas produk harus bilangan bulat > 0.",
      };
    }
    const isGratis = Boolean(row.is_gratis);
    if (!isGratis) {
      const discCheck = validateSaleItemDiscountFields(row);
      if (!discCheck.ok) {
        return { status: 400, error: discCheck.error };
      }
    }
    const modeKey = isGratis
      ? "gratis"
      : `paid|${row.pakai_diskon_perusahaan !== false}|${row.diskon_manual_persen ?? ""}|${row.diskon_manual_nominal ?? ""}|${row.harga_khusus ?? ""}`;
    const mergeKey = `${row.produk_id}::${modeKey}`;
    const prev = merged.get(mergeKey) || {
      produk_id: row.produk_id,
      qty: 0,
      is_gratis: isGratis,
      pakai_diskon_perusahaan: row.pakai_diskon_perusahaan !== false,
      diskon_manual_persen: row.diskon_manual_persen,
      diskon_manual_nominal: row.diskon_manual_nominal,
      harga_khusus: row.harga_khusus,
    };
    prev.qty += qty;
    merged.set(mergeKey, prev);
  }

  let subtotalNormal = 0;
  let diskonItem = 0;
  let nilaiGratis = 0;
  let subtotalSetelahItem = 0;
  const resolvedItems = [];

  for (const row of merged.values()) {
    const prod = db.data.products.find((p) => p.id === row.produk_id);
    if (!prod || !prod.aktif) {
      return {
        status: 409,
        error: `Produk ${row.produk_id} tidak aktif atau tidak ditemukan.`,
      };
    }
    if (
      !row.is_gratis &&
      row.diskon_manual_nominal !== undefined &&
      row.diskon_manual_nominal !== null &&
      row.diskon_manual_nominal !== ""
    ) {
      if (Number(row.diskon_manual_nominal) >= prod.harga_jual) {
        return {
          status: 400,
          error: `Potongan diskon (Rp) untuk "${prod.nama}" harus lebih kecil dari harga normal.`,
        };
      }
    }

    subtotalNormal += prod.harga_jual * row.qty;

    if (row.is_gratis) {
      const freeValue = prod.harga_jual * row.qty;
      nilaiGratis += freeValue;
      resolvedItems.push({
        id: uuid("mitem"),
        produk_id: prod.id,
        nama_produk: prod.nama,
        satuan: prod.satuan || "pcs",
        harga_normal: prod.harga_jual,
        harga_satuan: 0,
        qty: row.qty,
        is_gratis: true,
        diskon_persen: 100,
        diskon_nominal: freeValue,
        jenis_diskon: "gratis",
        subtotal: 0,
      });
    } else {
      const pricing = calculateProductLinePricing(prod, {
        qty: row.qty,
        isAdmin: user.peran === "admin",
        pakai_diskon_perusahaan: row.pakai_diskon_perusahaan,
        diskon_manual_persen: row.diskon_manual_persen,
        diskon_manual_nominal: row.diskon_manual_nominal,
        harga_khusus: row.harga_khusus,
      });
      const sub = row.qty * pricing.harga_satuan;
      const lineDisc = pricing.diskon_nominal_per_unit * row.qty;
      diskonItem += lineDisc;
      subtotalSetelahItem += sub;
      resolvedItems.push({
        id: uuid("mitem"),
        produk_id: prod.id,
        nama_produk: prod.nama,
        satuan: prod.satuan || "pcs",
        harga_normal: pricing.harga_normal,
        harga_satuan: pricing.harga_satuan,
        qty: row.qty,
        is_gratis: false,
        diskon_persen: pricing.diskon_persen,
        diskon_nominal: lineDisc,
        jenis_diskon: pricing.jenis_diskon,
        subtotal: sub,
      });
    }
  }

  const tipeNota = String(diskon_nota_tipe || "none");
  if (!["none", "persen", "nominal"].includes(tipeNota)) {
    return { status: 400, error: "Tipe diskon nota tidak valid." };
  }
  const notaNilaiNum = tipeNota === "none" ? 0 : Number(diskon_nota_nilai || 0);
  if (!Number.isInteger(notaNilaiNum) || notaNilaiNum < 0) {
    return {
      status: 400,
      error: "Nilai diskon nota harus bilangan bulat >= 0.",
    };
  }
  let diskonNotaNominal = 0;
  if (tipeNota === "persen") {
    if (notaNilaiNum > 100)
      return { status: 400, error: "Diskon nota (%) harus antara 0–100%." };
    diskonNotaNominal = Math.round((subtotalSetelahItem * notaNilaiNum) / 100);
  } else if (tipeNota === "nominal") {
    if (notaNilaiNum > subtotalSetelahItem) {
      return {
        status: 400,
        error:
          "Potongan diskon nota (Rp) tidak boleh melebihi subtotal pembayaran.",
      };
    }
    diskonNotaNominal = notaNilaiNum;
  }

  const totalBayar = Math.max(0, subtotalSetelahItem - diskonNotaNominal);
  const nowIso = new Date().toISOString();
  const tsCheck = parseOptionalIsoTimestamp(waktu_kejadian, nowIso);
  if (!tsCheck.ok) return { status: 400, error: tsCheck.error };
  const requestedNomorNota = body.nomor_nota
    ? String(body.nomor_nota).trim()
    : "";
  if (
    requestedNomorNota &&
    (db.data.manualSales || []).some((m) => m.nomor_nota === requestedNomorNota)
  ) {
    return {
      status: 409,
      error: `Nomor nota manual "${requestedNomorNota}" sudah digunakan transaksi lain.`,
    };
  }
  const eventIso = tsCheck.iso;
  const datePart = eventIso.slice(0, 10).replace(/-/g, "");
  const nextManualSeq = requestedNomorNota
    ? db.data.manualReceiptSeq
    : db.data.manualReceiptSeq + 1;
  const seqStr = String(db.data.manualReceiptSeq).padStart(4, "0");
  const cleanDevice =
    String(device_code || "A07")
      .replace(/[^a-zA-Z0-9_-]/g, "")
      .slice(0, 16) || "A07";
  const nomorNota =
    requestedNomorNota || `MNF-${datePart}-${cleanDevice}-${seqStr}`;
  const saleId = (clientSaleId && String(clientSaleId).trim()) || uuid("mnf");
  const cleanNote = String(catatan || "")
    .trim()
    .slice(0, 200);

  const sale = {
    id: saleId,
    nomor_nota: nomorNota,
    petugas_id: user.id,
    petugas: user.nama,
    petugas_role: user.peran,
    nama_pembeli: buyerName,
    alamat_pembeli: buyerAddr,
    telepon_pembeli: phoneCheck.phone,
    catatan: cleanNote,
    subtotal_normal: subtotalNormal,
    diskon_item: diskonItem,
    diskon_nota_tipe: tipeNota,
    diskon_nota_nilai: notaNilaiNum,
    diskon_nota_nominal: diskonNotaNominal,
    nilai_gratis: nilaiGratis,
    total: totalBayar,
    setoran_diterima: false,
    setoran_diterima_pada: null,
    setoran_diterima_oleh_id: null,
    setoran_diterima_oleh: null,
    catatan_setoran: "",
    waktu_kejadian: eventIso,
    dibuat_pada: nowIso,
    items: resolvedItems,
  };

  if (db.supabase?.isConnected()) {
    const supRes = await db.supabase.insertManualSale(sale);
    if (!supRes.ok) {
      console.error("[ManualSaleSync]", supRes.error);
      return {
        status: 500,
        error: "Gagal menyinkronkan penjualan manual ke database.",
      };
    }
  }
  db.data.manualReceiptSeq = nextManualSeq;
  if (!Array.isArray(db.data.manualSales)) db.data.manualSales = [];
  db.data.manualSales.unshift(sale);
  const result = { manualSale: sale };
  if (mnfIdempKey) setIdemp(db, mnfIdempKey, result);
  db.save();
  broadcastEvent(
    "manual_sale_created",
    { sale_id: saleId },
    { targetUserId: user.id },
  );
  return { status: 201, data: result };
}

async function verifyDepositReceiptRecord(
  db,
  user,
  { list, tableName, entitas, notFoundMsg, id, body },
) {
  const record = (list || []).find((r) => r.id === id);
  if (!record) return { status: 404, error: notFoundMsg };
  if (tableName === "transaksi" && record.status === "konflik_stok") {
    return {
      status: 409,
      error:
        "Transaksi berstatus konflik stok harus direkonsiliasi terlebih dahulu sebelum verifikasi setoran uang diterima.",
    };
  }
  if (body.diterima !== undefined && typeof body.diterima !== "boolean") {
    return {
      status: 400,
      error: "Field diterima harus berupa boolean (true/false).",
    };
  }
  const diterima = body.diterima !== undefined ? body.diterima : true;
  const cleanNote = String(body.catatan ?? "").trim();
  if (cleanNote.length > 200) {
    return {
      status: 400,
      error: "Catatan verifikasi setoran maksimal 200 karakter.",
    };
  }

  const nowIso = new Date().toISOString();
  const prevSnapshot = {
    setoran_diterima: Boolean(record.setoran_diterima),
    setoran_diterima_pada: record.setoran_diterima_pada || null,
    setoran_diterima_oleh: record.setoran_diterima_oleh || null,
    catatan_setoran: record.catatan_setoran || "",
  };

  const nextPatch = diterima
    ? {
        setoran_diterima: true,
        setoran_diterima_pada: nowIso,
        setoran_diterima_oleh_id: user.id,
        setoran_diterima_oleh: user.nama,
        catatan_setoran: cleanNote,
      }
    : {
        setoran_diterima: false,
        setoran_diterima_pada: null,
        setoran_diterima_oleh_id: null,
        setoran_diterima_oleh: null,
        catatan_setoran: cleanNote,
      };

  if (db.supabase?.isConnected()) {
    const supRes = await db.supabase.verifyDepositReceipt(tableName, {
      ...record,
      ...nextPatch,
    });
    if (!supRes.ok) {
      console.error("[VerifyDepositSync]", supRes.error);
      return {
        status: 500,
        error: "Gagal menyinkronkan verifikasi setoran ke database.",
      };
    }
  }
  Object.assign(record, nextPatch);

  const jenisLabel =
    tableName === "transaksi" ? "setoran toko" : "penjualan manual petani";
  db.appendAudit({
    pengguna_id: user.id,
    pengguna: user.nama,
    aksi: "setoran.verifikasi",
    entitas,
    entitas_id: record.id,
    nilai_lama: prevSnapshot,
    nilai_baru: {
      setoran_diterima: record.setoran_diterima,
      setoran_diterima_pada: record.setoran_diterima_pada,
      setoran_diterima_oleh: record.setoran_diterima_oleh,
      catatan_setoran: record.catatan_setoran,
    },
    detail: diterima
      ? `Verifikasi uang diterima (${jenisLabel}) nota ${record.nomor_nota} · Rp ${Number(record.total || 0).toLocaleString("id-ID")}${cleanNote ? ` · ${cleanNote}` : ""}`
      : `Batalkan verifikasi setoran (${jenisLabel}) nota ${record.nomor_nota}${cleanNote ? ` · ${cleanNote}` : ""}`,
  });

  db.save();
  broadcastEvent(
    "deposit_verified",
    {
      kind: tableName,
      id: record.id,
      nomor_nota: record.nomor_nota,
      setoran_diterima: record.setoran_diterima,
    },
    { targetUserId: record.petugas_id },
  );
  return { status: 200, data: record };
}

function ensureStoreStockEntries(
  db,
  storeId,
  nowIso = new Date().toISOString(),
) {
  if (!db.data.stocks[storeId]) db.data.stocks[storeId] = {};
  db.data.products.forEach((p) => {
    if (!db.data.stocks[storeId][p.id]) {
      db.data.stocks[storeId][p.id] = {
        jumlah: 0,
        versi: 1,
        diperbarui_pada: nowIso,
      };
    }
  });
}

function checkStoreVersion(store, body) {
  if (body.expected_versi === undefined || body.force_overwrite === true) {
    return {
      ok: true,
      overwroteStale: Boolean(
        body.force_overwrite &&
        body.expected_versi !== undefined &&
        Number(body.expected_versi) !== (store.versi || 1),
      ),
    };
  }
  const currentVersion = store.versi || 1;
  if (Number(body.expected_versi) !== currentVersion) {
    return {
      ok: false,
      status: 409,
      payload: {
        error: `Data toko berubah sejak dibuka (versi saat ini v${currentVersion}). Konfirmasi untuk menimpa dengan perubahan Anda atau muat data terbaru.`,
        code: "VERSION_CONFLICT",
        currentVersion,
        currentStore: store,
      },
    };
  }
  return { ok: true, overwroteStale: false };
}

/**
 * Enrich historical records (transactions/mutations) with store display metadata
 * so deactivated stores keep readable history without exposing them as active stores.
 */
function attachStoreMeta(records, stores, deletedStores = []) {
  const byId = new Map();
  (deletedStores || []).forEach((s) =>
    byId.set(s.id, { ...s, _deleted: true }),
  );
  stores.forEach((s) => byId.set(s.id, s));
  return records.map((rec) => {
    const st = byId.get(rec.toko_id);
    if (!st)
      return { ...rec, toko_nama: rec.toko_nama || "-", toko_aktif: false };
    return {
      ...rec,
      toko_nama: st._deleted ? `${st.nama} (Dihapus)` : st.nama,
      toko_aktif: st._deleted ? false : Boolean(st.aktif),
    };
  });
}

function sortMutationsDesc(list) {
  return list.slice().sort((a, b) => {
    const ta = new Date(a.dibuat_pada || a.waktu_kejadian || 0).getTime();
    const tb = new Date(b.dibuat_pada || b.waktu_kejadian || 0).getTime();
    if (tb !== ta) return tb - ta;
    if (a.toko_id === b.toko_id && a.produk_id === b.produk_id) {
      return (Number(b.stok_sesudah) || 0) - (Number(a.stok_sesudah) || 0);
    }
    return 0;
  });
}

function enrichMutations(records, db) {
  const storeById = new Map();
  (db.data.deletedStores || []).forEach((s) =>
    storeById.set(s.id, { ...s, _deleted: true }),
  );
  (db.data.stores || []).forEach((s) => storeById.set(s.id, s));
  const prodById = new Map((db.data.products || []).map((p) => [p.id, p]));
  const txNotaById = new Map(
    (db.data.transactions || []).map((t) => [t.id, t.nomor_nota]),
  );
  return sortMutationsDesc(records).map((rec) => {
    const st = storeById.get(rec.toko_id);
    const pr = prodById.get(rec.produk_id);
    return {
      ...rec,
      toko_nama: st
        ? st._deleted
          ? `${st.nama} (Dihapus)`
          : st.nama
        : rec.toko_nama || "-",
      toko_aktif: st && !st._deleted ? Boolean(st.aktif) : false,
      produk_kode: pr ? pr.kode : rec.produk_kode || "",
      produk_nama: pr ? pr.nama : rec.produk_nama || rec.produk_id,
      produk_satuan: pr ? pr.satuan || "pcs" : rec.produk_satuan || "pcs",
      nomor_nota: rec.transaksi_id
        ? txNotaById.get(rec.transaksi_id) || null
        : null,
    };
  });
}

function issueSalesEntrySession(db, body, clientIp = "local") {
  const rawUsername = String(body.username || "").trim();
  const rawSecret = body.password ?? body.pin;
  const secret = typeof rawSecret === "string" ? rawSecret : "";
  if (!rawUsername || !secret) {
    return {
      status: 400,
      payload: { error: "Username dan PIN Sales wajib diisi." },
    };
  }
  const auth = authenticateCredentials(db, rawUsername, secret, {
    ip: clientIp,
    scope: "sales-login",
  });
  if (!auth.ok) {
    return { status: auth.status, payload: { error: auth.error } };
  }
  if (auth.user.peran === "admin") {
    return {
      status: 403,
      payload: {
        error:
          "Akun Admin wajib login menggunakan username dan password melalui Dashboard Admin.",
      },
    };
  }
  return {
    status: 200,
    payload: { user: sanitizeUser(auth.user), ...auth.tokens },
  };
}

async function syncUserBeforeAuth(db, username, password = null) {
  const clean = String(username || "")
    .trim()
    .toLowerCase();
  if (!clean) return;
  const localUser = db.data.users.find(
    (u) => u.username.toLowerCase() === clean,
  );
  const needsSync =
    !localUser ||
    (password !== null && !verifyPassword(password, localUser.password_hash));
  if (!needsSync) return;

  if (db.supabase?.isConnected()) {
    await db.supabase.syncUserByUsername(db, clean);
  } else if (db.dbPath && fs.existsSync(db.dbPath)) {
    try {
      const disk = JSON.parse(fs.readFileSync(db.dbPath, "utf8"));
      const diskUser = Array.isArray(disk?.users)
        ? disk.users.find((u) => u.username.toLowerCase() === clean)
        : null;
      if (
        diskUser &&
        (!localUser ||
          new Date(diskUser.diperbarui_pada || 0) >=
            new Date(localUser.diperbarui_pada || 0))
      ) {
        const idx = db.data.users.findIndex(
          (u) => u.id === diskUser.id || u.username.toLowerCase() === clean,
        );
        if (idx >= 0) db.data.users[idx] = diskUser;
        else db.data.users.push(diskUser);
      }
    } catch (_) {}
  }
}

// --------------------------------------------------------------------------
// Main API Dispatcher
// --------------------------------------------------------------------------
async function handleApiRequest(req, res, db, options = {}) {
  const { pathname, query } = parseUrl(req);
  const method = (req.method || "GET").toUpperCase();
  const clientIp = getClientIp(req);

  try {
    // 0. API Route Catalog (full catalog restricted to authenticated Admin)
    if (method === "GET" && pathname === "/api") {
      const maybeAuth = resolveUserFromRequest(req, db);
      const isCatalogAdmin = maybeAuth.ok && maybeAuth.user?.peran === "admin";
      if (!isCatalogAdmin) {
        return sendJson(res, 200, {
          service: "StokKu REST API",
          version: "1.0.0",
          routes: [
            "GET /api/health",
            "POST /api/auth/login",
            "POST /api/auth/sales-login",
            "POST /api/auth/forgot-password",
            "POST /api/auth/reset-password-email",
            "GET /api/stocks",
          ],
        });
      }
      return sendJson(res, 200, {
        service: "StokKu REST API",
        version: "1.0.0",
        routes: [
          "GET /api/health",
          "POST /api/auth/login",
          "POST /api/auth/sales-login",
          "POST /api/auth/forgot-password",
          "POST /api/auth/reset-password-email",
          "POST /api/auth/refresh",
          "POST /api/auth/logout",
          "POST /api/auth/change-password",
          "POST /api/auth/verify-pin",
          "GET /api/auth/me",
          "GET /api/bootstrap",
          "GET /api/events (SSE)",
          "GET /api/stocks",
          "GET /api/regions",
          "POST /api/regions",
          "PATCH /api/regions/:id",
          "DELETE /api/regions/:id",
          "GET /api/stores",
          "GET /api/stores/:id",
          "GET /api/stores/:id/stocks",
          "POST /api/stores",
          "PATCH /api/stores/:id",
          "PATCH /api/stores/:id/status",
          "POST /api/stores/:id/withdraw-stock",
          "DELETE /api/stores/:id",
          "GET /api/products",
          "GET /api/products/:id",
          "POST /api/products",
          "PATCH /api/products/:id",
          "PATCH /api/products/:id/status",
          "GET /api/users",
          "POST /api/users",
          "PATCH /api/users/:id",
          "PATCH /api/users/:id/status",
          "POST /api/users/:id/reset-password",
          "DELETE /api/users/:id",
          "GET /api/restocks",
          "GET /api/restocks/batches/:batchId/receipt",
          "POST /api/restocks",
          "GET /api/stock-outs",
          "POST /api/stock-outs",
          "GET /api/transactions",
          "GET /api/transactions/:id",
          "GET /api/transactions/:id/receipt",
          "POST /api/transactions",
          "PATCH /api/transactions/:id/verify-deposit",
          "GET /api/manual-sales",
          "POST /api/manual-sales",
          "GET /api/manual-sales/:id",
          "GET /api/manual-sales/:id/receipt",
          "PATCH /api/manual-sales/:id/verify-deposit",
          "GET /api/sync/queue",
          "POST /api/sync/batch",
          "POST /api/sync/conflicts/:id/reconcile",
          "GET /api/mutations",
          "GET /api/audit-logs",
          "POST /api/analytics/events",
          "POST /api/admin/integrity-check",
          "GET /api/admin/metrics",
          "POST /api/admin/reset-demo",
          "GET /api/settings",
          "PUT /api/settings",
        ],
      });
    }

    // 1. Health check (no internal topology details leaked publicly)
    if (method === "GET" && pathname === "/api/health") {
      return sendJson(res, 200, {
        ok: true,
        serverTime: new Date().toISOString(),
      });
    }

    // 2. Authentication routes
    if (method === "POST" && pathname === "/api/auth/login") {
      const body = await readJsonBody(req);
      await syncUserBeforeAuth(db, body.username, body.password);
      const auth = authenticateCredentials(db, body.username, body.password, {
        ip: clientIp,
        scope: "login",
      });
      if (!auth.ok) return sendJson(res, auth.status, { error: auth.error });
      return sendJson(res, 200, {
        user: sanitizeUser(auth.user),
        ...auth.tokens,
      });
    }

    if (method === "POST" && pathname === "/api/auth/sales-login") {
      const body = await readJsonBody(req);
      await syncUserBeforeAuth(
        db,
        body.username,
        body.password ?? body.pin ?? null,
      );
      const out = issueSalesEntrySession(db, body, clientIp);
      return sendJson(res, out.status, out.payload);
    }

    if (method === "POST" && pathname === "/api/auth/demo-session") {
      if (process.env.STOKKU_ENABLE_DEMO !== "1") {
        return sendJson(res, 403, {
          error: "Endpoint sesi demo dinonaktifkan.",
        });
      }
      const body = await readJsonBody(req);
      await syncUserBeforeAuth(
        db,
        body.username,
        body.password ?? body.pin ?? null,
      );
      const out = issueSalesEntrySession(db, body, clientIp);
      return sendJson(res, out.status, out.payload);
    }

    if (method === "POST" && pathname === "/api/auth/refresh") {
      const refreshRateKey = `refresh:${clientIp}`;
      const rLimit = checkRateLimit(refreshRateKey, 20);
      if (!rLimit.allowed) {
        return sendJson(res, 429, {
          error: `Terlalu banyak percobaan refresh token. Coba lagi dalam ${rLimit.retryAfterSeconds} detik.`,
        });
      }
      const body = await readJsonBody(req);
      const payload = verifyToken(body.refreshToken);
      if (
        !payload ||
        payload.type !== "refresh" ||
        revokedRefreshIds.has(payload.jti)
      ) {
        recordFailedLogin(refreshRateKey);
        return sendJson(res, 401, {
          error: "Refresh token tidak valid atau sudah dicabut.",
        });
      }
      if (db.supabase?.isConnected()) {
        await db.supabase.syncUserById(db, payload.sub);
      }
      const user = db.data.users.find((u) => u.id === payload.sub);
      if (!user || !user.aktif || (user.token_version || 1) !== payload.tv) {
        recordFailedLogin(refreshRateKey);
        return sendJson(res, 403, { error: "Sesi telah dicabut." });
      }
      clearLoginAttempts(refreshRateKey);
      revokeRefreshId(payload.jti);
      return sendJson(res, 200, {
        user: sanitizeUser(user),
        ...issueTokenPair(user),
      });
    }

    if (method === "POST" && pathname === "/api/auth/logout") {
      const body = await readJsonBody(req);
      const payload = verifyToken(body.refreshToken);
      if (payload && payload.jti) revokeRefreshId(payload.jti);
      return sendJson(res, 200, { ok: true });
    }

    if (method === "POST" && pathname === "/api/auth/forgot-password") {
      const body = await readJsonBody(req);
      const emailCheck = validateAndNormalizeEmail(body.email, {
        required: true,
      });
      if (!emailCheck.ok) {
        return sendJson(res, 400, { error: emailCheck.error });
      }
      const email = emailCheck.value;
      const scopeRole =
        body.scope === "admin"
          ? "admin"
          : body.scope === "user" || body.scope === "sales"
            ? "user"
            : null;

      const activeSender =
        typeof options?.emailSender === "function"
          ? options.emailSender
          : isEmailConfigured()
            ? sendMail
            : null;
      if (!activeSender) {
        return sendJson(res, 503, {
          error:
            "Layanan pengiriman email belum dikonfigurasi oleh Administrator (SMTP / Resend API belum diatur di server).",
        });
      }

      const ipLimit = checkRateLimit(`forgot-ip:${clientIp}`, 15);
      if (!ipLimit.allowed) {
        return sendJson(res, 429, {
          error: `Terlalu banyak permintaan reset. Coba lagi dalam ${ipLimit.retryAfterSeconds} detik.`,
        });
      }
      const emailRateKey = `forgot-email:${clientIp}:${email}`;
      const emailLimit = checkRateLimit(emailRateKey, 5);
      if (!emailLimit.allowed) {
        return sendJson(res, 429, {
          error: `Terlalu banyak permintaan kode ke email ini. Coba lagi dalam ${emailLimit.retryAfterSeconds} detik.`,
        });
      }

      const cooldownMap = pruneResetState(db);
      const cooldownMs =
        typeof options?.resetCooldownMs === "number"
          ? Math.max(0, options.resetCooldownMs)
          : DEFAULT_RESET_COOLDOWN_MS;
      const cooldownKey = `${scopeRole || "any"}:${email}`;
      const lastSentAt = cooldownMap.get(cooldownKey) || 0;
      if (cooldownMs > 0 && Date.now() - lastSentAt < cooldownMs) {
        const waitSec = Math.ceil(
          (cooldownMs - (Date.now() - lastSentAt)) / 1000,
        );
        return sendJson(res, 429, {
          error: `Kode verifikasi baru saja diminta. Tunggu ${waitSec} detik sebelum mengirim ulang.`,
        });
      }

      if (db.supabase?.isConnected() && cooldownMs > 0) {
        const existingRemote = await db.supabase.getActiveResetToken(
          email,
          scopeRole,
        );
        const remoteTs = Date.parse(existingRemote?.token?.dibuat_pada || "");
        if (Number.isFinite(remoteTs) && Date.now() - remoteTs < cooldownMs) {
          cooldownMap.set(cooldownKey, remoteTs);
          const waitSec = Math.ceil(
            (cooldownMs - (Date.now() - remoteTs)) / 1000,
          );
          return sendJson(res, 429, {
            error: `Kode verifikasi baru saja diminta. Tunggu ${waitSec} detik sebelum mengirim ulang.`,
          });
        }
      }

      recordFailedLogin(`forgot-ip:${clientIp}`);
      recordFailedLogin(emailRateKey);
      cooldownMap.set(cooldownKey, Date.now());

      if (db.supabase?.isConnected()) {
        await db.supabase.syncUserByEmail(db, email);
      }

      const target = db.data.users.find(
        (u) =>
          u.aktif &&
          !u.dihapus_pada &&
          inferUserEmail(u) === email &&
          (!scopeRole || u.peran === scopeRole),
      );

      const neutralMsg =
        "Jika alamat email terdaftar dan aktif, kode verifikasi 6 digit telah dikirim. Periksa kotak masuk atau folder spam Anda.";

      if (!target) {
        return sendJson(res, 200, {
          ok: true,
          expiresInMinutes: Math.round(RESET_OTP_TTL_MS / 60000),
          message: neutralMsg,
        });
      }

      const code = generateOtpCode();
      const { salt, hash } = hashResetOtp(code, null, email);
      const nowIso = new Date().toISOString();
      const expiresIso = new Date(Date.now() + RESET_OTP_TTL_MS).toISOString();
      const tokenEntry = {
        id: uuid("rst"),
        user_id: target.id,
        email,
        peran: target.peran,
        salt,
        otp_hash: hash,
        attempts: 0,
        dibuat_pada: nowIso,
        kadaluwarsa_pada: expiresIso,
      };
      if (db.supabase?.isConnected()) {
        const supTok = await db.supabase.upsertResetToken(tokenEntry);
        if (!supTok.ok) {
          console.error("[ForgotPasswordTokenSync]", supTok.error);
          return sendJson(res, 500, {
            error: "Gagal menyimpan kode verifikasi ke database.",
          });
        }
      }
      db.data.passwordResetTokens = (db.data.passwordResetTokens || []).filter(
        (t) => t.user_id !== target.id,
      );
      db.data.passwordResetTokens.push(tokenEntry);
      db.save();

      const emailContent = buildPasswordResetOtpEmail({
        nama: target.nama,
        username: target.username,
        peran: target.peran,
        code,
        expiresMinutes: Math.round(RESET_OTP_TTL_MS / 60000),
        businessName: db.data.settings?.businessName || "StokKu — CTHI",
      });

      try {
        await activeSender({
          to: email,
          subject: emailContent.subject,
          text: emailContent.text,
          html: emailContent.html,
          meta: {
            userId: target.id,
            username: target.username,
            peran: target.peran,
            code,
          },
        });
      } catch (mailErr) {
        db.data.passwordResetTokens = (
          db.data.passwordResetTokens || []
        ).filter((t) => t.id !== tokenEntry.id);
        cooldownMap.delete(cooldownKey);
        db.save();
        if (db.supabase?.isConnected()) {
          await db.supabase.deleteResetToken(tokenEntry.id);
        }
        console.error("[ForgotPasswordMailError]", mailErr.message);
        return sendJson(res, 502, {
          error:
            "Gagal mengirim email verifikasi. Pastikan konfigurasi SMTP / Resend di server benar.",
        });
      }

      db.appendAudit({
        pengguna_id: target.id,
        pengguna: target.nama,
        aksi: "pengguna.lupa_password_request",
        entitas: "pengguna",
        entitas_id: target.id,
        nilai_baru: { email, peran: target.peran },
        detail: `Permintaan OTP reset ${target.peran === "user" ? "PIN Sales" : "Password Admin"} dikirim ke ${email}`,
      });
      db.save();

      return sendJson(res, 200, {
        ok: true,
        expiresInMinutes: Math.round(RESET_OTP_TTL_MS / 60000),
        message: neutralMsg,
      });
    }

    if (method === "POST" && pathname === "/api/auth/reset-password-email") {
      const body = await readJsonBody(req);
      const emailCheck = validateAndNormalizeEmail(body.email, {
        required: true,
      });
      if (!emailCheck.ok) {
        return sendJson(res, 400, { error: emailCheck.error });
      }
      const email = emailCheck.value;
      const scopeRole =
        body.scope === "admin"
          ? "admin"
          : body.scope === "user" || body.scope === "sales"
            ? "user"
            : null;

      const verifyRateKey = `reset-verify:${clientIp}:${email}`;
      const vLimit = checkRateLimit(verifyRateKey, 10);
      if (!vLimit.allowed) {
        return sendJson(res, 429, {
          error: `Terlalu banyak percobaan kode OTP salah. Minta kode baru atau coba lagi dalam ${vLimit.retryAfterSeconds} detik.`,
        });
      }

      const code = String(body.code ?? body.otp ?? "").trim();
      if (!/^\d{6}$/.test(code)) {
        recordFailedLogin(verifyRateKey);
        return sendJson(res, 400, {
          error: "Kode verifikasi harus 6 digit angka dari email Anda.",
        });
      }

      const rawSecret = body.newPassword ?? body.newPin ?? "";
      if (scopeRole) {
        const preCheck = validateCredentialForRole(scopeRole, rawSecret);
        if (!preCheck.ok) {
          return sendJson(res, 400, { error: preCheck.error });
        }
      }

      pruneResetState(db);
      let token = (db.data.passwordResetTokens || []).find(
        (t) =>
          t.email === email &&
          (!scopeRole || t.peran === scopeRole) &&
          Date.parse(t.kadaluwarsa_pada || "") > Date.now(),
      );
      if (db.supabase?.isConnected()) {
        const remoteTokRes = await db.supabase.getActiveResetToken(
          email,
          scopeRole,
        );
        if (remoteTokRes.ok && remoteTokRes.token) {
          if (
            !token ||
            Date.parse(remoteTokRes.token.dibuat_pada || 0) >=
              Date.parse(token.dibuat_pada || 0)
          ) {
            token = remoteTokRes.token;
          }
        }
        await db.supabase.syncUserByEmail(db, email);
        if (token?.user_id) {
          await db.supabase.syncUserById(db, token.user_id);
        }
      }
      const target = token
        ? db.data.users.find(
            (u) =>
              u.id === token.user_id &&
              u.aktif &&
              !u.dihapus_pada &&
              inferUserEmail(u) === email,
          )
        : null;

      const otpValid = Boolean(
        token &&
        target &&
        verifyResetOtpHash(code, email, token.salt, token.otp_hash),
      );
      if (!otpValid) {
        recordFailedLogin(verifyRateKey);
        if (token) {
          token.attempts = (token.attempts || 0) + 1;
          const maxedOut = token.attempts >= RESET_OTP_MAX_ATTEMPTS;
          if (db.supabase?.isConnected()) {
            await db.supabase.updateResetTokenAttempt(token.id, {
              attempts: token.attempts,
              usedAt: maxedOut ? new Date().toISOString() : null,
            });
          }
          if (maxedOut) {
            db.data.passwordResetTokens = (
              db.data.passwordResetTokens || []
            ).filter((t) => t.id !== token.id);
          }
          db.save();
        }
        return sendJson(res, 400, {
          error:
            "Kode verifikasi tidak valid atau sudah kedaluwarsa. Silakan periksa kembali atau minta kode baru.",
        });
      }

      const credCheck = validateCredentialForRole(target.peran, rawSecret);
      if (!credCheck.ok) {
        return sendJson(res, 400, { error: credCheck.error });
      }

      const nowIso = new Date().toISOString();
      const nextHash = hashPassword(credCheck.value);
      const nextTokenVer = (target.token_version || 1) + 1;
      const ensuredEmail = target.email || email;

      if (db.supabase?.isConnected()) {
        const supRes = await db.supabase.upsertUser({
          ...target,
          email: ensuredEmail,
          password_hash: nextHash,
          token_version: nextTokenVer,
          diperbarui_pada: nowIso,
        });
        if (!supRes.ok) {
          console.error("[ResetPasswordEmailSync]", supRes.error);
          return sendJson(res, 500, {
            error: "Gagal menyimpan kredensial baru ke database.",
          });
        }
        await db.supabase.markResetTokensUsedForUser(target.id);
      }

      target.password_hash = nextHash;
      target.token_version = nextTokenVer;
      target.email = ensuredEmail;
      target.diperbarui_pada = nowIso;
      db.data.passwordResetTokens = (db.data.passwordResetTokens || []).filter(
        (t) => t.user_id !== target.id,
      );

      clearLoginAttempts(verifyRateKey);
      clearLoginAttempts(`forgot-email:${clientIp}:${email}`);
      clearLoginAttempts(`login:${clientIp}:${target.username.toLowerCase()}`);
      clearLoginAttempts(
        `sales-login:${clientIp}:${target.username.toLowerCase()}`,
      );

      db.appendAudit({
        pengguna_id: target.id,
        pengguna: target.nama,
        aksi: "pengguna.reset_password_email",
        entitas: "pengguna",
        entitas_id: target.id,
        nilai_baru: {
          username: target.username,
          email: ensuredEmail,
          sesi_aktif: false,
        },
        detail:
          target.peran === "user"
            ? `Reset PIN Sales ${target.username} melalui verifikasi email ${ensuredEmail} & cabut sesi lama`
            : `Reset Password Admin ${target.username} melalui verifikasi email ${ensuredEmail} & cabut sesi lama`,
      });
      db.save();

      return sendJson(res, 200, {
        ok: true,
        username: target.username,
        role: target.peran,
        message:
          target.peran === "user"
            ? `PIN Sales untuk ${target.username} berhasil diubah. Silakan masuk dengan PIN baru Anda.`
            : `Password Admin untuk ${target.username} berhasil diubah. Silakan masuk dengan password baru Anda.`,
      });
    }

    // 3. SSE Real-Time Push Stream (NFR-R1)
    if (method === "GET" && pathname === "/api/events") {
      const auth = resolveUserFromRequest(req, db, query.token);
      if (!auth.ok) return sendJson(res, auth.status, { error: auth.error });
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "X-Content-Type-Options": "nosniff",
      });
      res.write(
        `event: connected\ndata: ${JSON.stringify({ user: auth.user.username, serverTime: new Date().toISOString() })}\n\n`,
      );
      const clientEntry = {
        res,
        userId: auth.user.id,
        role: auth.user.peran,
      };
      sseClients.add(clientEntry);
      const keepAlive = setInterval(() => {
        try {
          res.write(": ping\n\n");
        } catch (_) {}
      }, 20000);
      req.on("close", () => {
        clearInterval(keepAlive);
        sseClients.delete(clientEntry);
      });
      return;
    }

    // All endpoints below require a valid access token
    let auth = resolveUserFromRequest(req, db);
    if (!auth.ok) return sendJson(res, auth.status, { error: auth.error });
    if (
      db.supabase?.isConnected() &&
      (!["GET", "HEAD", "OPTIONS"].includes(method) ||
        pathname.startsWith("/api/auth/"))
    ) {
      await db.supabase.syncUserById(db, auth.user.id);
      auth = resolveUserFromRequest(req, db);
      if (!auth.ok) return sendJson(res, auth.status, { error: auth.error });
    }
    const user = auth.user;
    const isAdmin = user.peran === "admin";

    if (method === "GET" && pathname === "/api/auth/me") {
      return sendJson(res, 200, { user: sanitizeUser(user) });
    }

    if (method === "POST" && pathname === "/api/auth/verify-pin") {
      const pinRateKey = `pin:${clientIp}:${user.id}`;
      const pLimit = checkRateLimit(pinRateKey);
      if (!pLimit.allowed) {
        return sendJson(res, 429, {
          error: `Terlalu banyak percobaan PIN salah. Coba lagi dalam ${pLimit.retryAfterSeconds} detik.`,
        });
      }
      const body = await readJsonBody(req);
      const pin = String(body.pin ?? body.password ?? "");
      if (!pin || !verifyPassword(pin, user.password_hash)) {
        recordFailedLogin(pinRateKey);
        return sendJson(res, 401, {
          error: user.peran === "user" ? "PIN Sales salah." : "Password salah.",
        });
      }
      clearLoginAttempts(pinRateKey);
      return sendJson(res, 200, { ok: true });
    }

    if (method === "POST" && pathname === "/api/auth/change-password") {
      const body = await readJsonBody(req);
      const oldSecret = body.oldPassword ?? body.oldPin;
      if (
        typeof oldSecret !== "string" ||
        !oldSecret ||
        !verifyPassword(oldSecret, user.password_hash)
      ) {
        return sendJson(res, 400, {
          error:
            user.peran === "user"
              ? "PIN saat ini wajib diisi dengan benar."
              : "Password saat ini wajib diisi dengan benar.",
        });
      }
      const newSecret = body.newPassword ?? body.newPin;
      const credCheck = validateCredentialForRole(user.peran, newSecret);
      if (!credCheck.ok) {
        return sendJson(res, 400, { error: credCheck.error });
      }
      const nextHash = hashPassword(credCheck.value);
      const nextTokenVer = (user.token_version || 1) + 1;
      const nextUpdatedAt = new Date().toISOString();
      if (db.supabase?.isConnected()) {
        const supRes = await db.supabase.upsertUser({
          ...user,
          password_hash: nextHash,
          token_version: nextTokenVer,
          diperbarui_pada: nextUpdatedAt,
        });
        if (!supRes.ok) {
          console.error("[ChangePasswordSync]", supRes.error);
          return sendJson(res, 500, {
            error: "Gagal menyimpan kredensial baru ke database.",
          });
        }
      }
      user.password_hash = nextHash;
      user.token_version = nextTokenVer;
      user.diperbarui_pada = nextUpdatedAt;
      db.save();
      return sendJson(res, 200, { ok: true, ...issueTokenPair(user) });
    }

    // 4. Role-Filtered Bootstrap Snapshot
    if (method === "GET" && pathname === "/api/bootstrap") {
      if (db.supabase?.isConnected())
        await db.supabase.syncSettingsFromRemote(db);
      const stores = isAdmin
        ? db.data.stores
        : db.data.stores.filter((s) => s.aktif);
      const products = isAdmin
        ? db.data.products
        : db.data.products.filter((p) => p.aktif);
      const regions = isAdmin
        ? db.data.regions
        : db.data.regions.filter((r) => r.aktif);
      const stocks = isAdmin
        ? db.data.stocks
        : Object.fromEntries(
            stores.map((s) => [s.id, db.data.stocks[s.id] || {}]),
          );
      const rawTransactions = isAdmin
        ? db.data.transactions
        : db.data.transactions.filter((t) => t.petugas_id === user.id);
      const transactions = attachStoreMeta(
        sortByReceiptDateDesc(rawTransactions),
        db.data.stores,
        db.data.deletedStores,
      ).map((t) => ({
        ...t,
        sisa_stok_produk: t.sisa_stok_produk || db.getReceiptStockSnapshot(t),
      }));
      const rawMutations = isAdmin
        ? db.data.mutations
        : db.data.mutations.filter(
            (m) =>
              m.pengguna_id === user.id &&
              (m.jenis === "keluar" || m.jenis === "jual"),
          );
      const mutations = enrichMutations(rawMutations, db);
      const offlineQueue = isAdmin
        ? db.data.offlineQueue
        : db.data.offlineQueue.filter((q) => q.petugas_id === user.id);

      const manualSales = sortByReceiptDateDesc(
        isAdmin
          ? db.data.manualSales || []
          : (db.data.manualSales || []).filter((m) => m.petugas_id === user.id),
      );
      const allowedStoreIds = isAdmin ? null : new Set(stores.map((s) => s.id));
      const storeMonthlyProductSales = computeStoreMonthlyProductSales(db, {
        allowedStoreIds,
      });
      const storeAllTimeProductSales = computeStoreProductSales(db, {
        allowedStoreIds,
        sinceMs: null,
      });

      return sendJson(res, 200, {
        serverTime: new Date().toISOString(),
        receiptSeq: db.data.receiptSeq,
        manualReceiptSeq: db.data.manualReceiptSeq || 1,
        user: sanitizeUser(user),
        settings: db.data.settings,
        regions,
        stores,
        products,
        stocks,
        transactions,
        manualSales,
        mutations,
        offlineQueue,
        storeMonthlyProductSales,
        storeAllTimeProductSales,
        users: isAdmin ? db.data.users.map(sanitizeUser) : [],
        auditLogs: isAdmin ? db.data.auditLogs : [],
      });
    }

    // 5. Settings (pengaturan)
    if (method === "GET" && pathname === "/api/settings") {
      if (db.supabase?.isConnected())
        await db.supabase.syncSettingsFromRemote(db);
      return sendJson(res, 200, { settings: db.data.settings });
    }
    if (method === "PUT" && pathname === "/api/settings") {
      const adm = requireAdmin(auth, db, "PUT /api/settings");
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      const body = await readJsonBody(req);
      const oldCfg = { ...db.data.settings };
      const nextCfg = {
        businessName: String(body.businessName || oldCfg.businessName).trim(),
        businessAddress: String(
          body.businessAddress || oldCfg.businessAddress,
        ).trim(),
        businessPhone: normalizePhone(
          body.businessPhone || oldCfg.businessPhone,
        ),
        footerLine1: String(body.footerLine1 ?? oldCfg.footerLine1).slice(
          0,
          48,
        ),
        footerLine2: String(body.footerLine2 ?? oldCfg.footerLine2).slice(
          0,
          48,
        ),
        defaultPaperWidth: Number(body.defaultPaperWidth) === 80 ? 80 : 58,
        ...(oldCfg.productCapColors &&
        typeof oldCfg.productCapColors === "object"
          ? { productCapColors: oldCfg.productCapColors }
          : {}),
      };
      if (db.supabase?.isConnected()) {
        const supRes = await db.supabase.saveSettings(nextCfg);
        if (!supRes.ok) {
          console.error("[SettingsSync]", supRes.error);
          return sendJson(res, 500, {
            error: "Gagal menyinkronkan pengaturan ke database.",
          });
        }
      }
      db.data.settings = nextCfg;
      db.appendAudit({
        pengguna_id: user.id,
        pengguna: user.nama,
        aksi: "pengaturan.ubah",
        entitas: "pengaturan",
        nilai_lama: oldCfg,
        nilai_baru: db.data.settings,
        detail: "Memperbarui profil usaha & header nota global",
      });
      db.save();
      broadcastEvent("settings_updated");
      return sendJson(res, 200, { settings: db.data.settings });
    }

    // 6. Regions (wilayah)
    if (method === "GET" && pathname === "/api/regions") {
      const list = isAdmin
        ? db.data.regions
        : db.data.regions.filter((r) => r.aktif);
      return sendJson(res, 200, { regions: list });
    }
    if (method === "POST" && pathname === "/api/regions") {
      const adm = requireAdmin(auth, db, "POST /api/regions");
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      const body = await readJsonBody(req);
      const nama = String(body.nama || "").trim();
      if (!nama)
        return sendJson(res, 400, { error: "Nama wilayah wajib diisi." });
      if (
        db.data.regions.some((r) => r.nama.toLowerCase() === nama.toLowerCase())
      ) {
        return sendJson(res, 409, { error: "Nama wilayah sudah ada." });
      }
      const region = { id: uuid("reg"), nama, aktif: true };
      if (db.supabase?.isConnected()) {
        const supRes = await db.supabase.upsertRegion(region);
        if (!supRes.ok) {
          return sendJson(res, 500, {
            error: "Gagal menyinkronkan wilayah ke database.",
          });
        }
      }
      db.data.regions.push(region);
      db.appendAudit({
        pengguna_id: user.id,
        pengguna: user.nama,
        aksi: "wilayah.tambah",
        entitas: "wilayah",
        entitas_id: region.id,
        nilai_baru: region,
        detail: `Menambah wilayah ${nama}`,
      });
      db.save();
      return sendJson(res, 201, { region });
    }
    let params = matchPath("/api/regions/:id", pathname);
    if (params && method === "PATCH") {
      const adm = requireAdmin(auth, db, "PATCH /api/regions/:id");
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      const reg = db.data.regions.find((r) => r.id === params.id);
      if (!reg)
        return sendJson(res, 404, { error: "Wilayah tidak ditemukan." });
      const body = await readJsonBody(req);
      const oldVal = { ...reg };
      const nextReg = {
        ...reg,
        ...(typeof body.nama === "string" && body.nama.trim()
          ? { nama: body.nama.trim() }
          : {}),
        ...(typeof body.aktif === "boolean" ? { aktif: body.aktif } : {}),
      };
      if (db.supabase?.isConnected()) {
        const supRes = await db.supabase.upsertRegion(nextReg);
        if (!supRes.ok) {
          return sendJson(res, 500, {
            error: "Gagal menyinkronkan perubahan wilayah ke database.",
          });
        }
      }
      Object.assign(reg, nextReg);
      db.appendAudit({
        pengguna_id: user.id,
        pengguna: user.nama,
        aksi: "wilayah.ubah",
        entitas: "wilayah",
        entitas_id: reg.id,
        nilai_lama: oldVal,
        nilai_baru: { ...reg },
        detail: `Mengubah wilayah ${reg.nama}`,
      });
      db.save();
      return sendJson(res, 200, { region: reg });
    }
    if (params && method === "DELETE") {
      const adm = requireAdmin(auth, db, "DELETE /api/regions/:id");
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      const reg = db.data.regions.find((r) => r.id === params.id);
      if (!reg)
        return sendJson(res, 404, { error: "Wilayah tidak ditemukan." });
      // F1 Edge Case: Cannot delete a region still used by stores
      if (db.data.stores.some((s) => s.wilayah_id === reg.id)) {
        return sendJson(res, 409, {
          error:
            "Wilayah masih dipakai oleh toko; hanya bisa dinonaktifkan (F1 Edge Case).",
        });
      }
      if (db.supabase?.isConnected()) {
        const supRes = await db.supabase.deleteRegion(reg.id);
        if (!supRes.ok) {
          return sendJson(res, 500, {
            error: "Gagal menghapus wilayah dari database.",
          });
        }
      }
      db.data.regions = db.data.regions.filter((r) => r.id !== reg.id);
      db.appendAudit({
        pengguna_id: user.id,
        pengguna: user.nama,
        aksi: "wilayah.hapus",
        entitas: "wilayah",
        entitas_id: reg.id,
        nilai_lama: reg,
        detail: `Menghapus wilayah ${reg.nama}`,
      });
      db.save();
      return sendJson(res, 200, { ok: true });
    }

    // 7. Stores & Stock Check (F1 & F3)
    if (method === "GET" && pathname === "/api/stores") {
      let list = isAdmin
        ? db.data.stores
        : db.data.stores.filter((s) => s.aktif);
      if (query.wilayah_id && query.wilayah_id !== "all") {
        list = list.filter((s) => s.wilayah_id === query.wilayah_id);
      }
      if (isAdmin && query.status === "active")
        list = list.filter((s) => s.aktif);
      if (isAdmin && query.status === "inactive")
        list = list.filter((s) => !s.aktif);
      if (query.search && query.search.trim()) {
        const q = query.search.trim().toLowerCase();
        list = list.filter(
          (s) =>
            s.nama.toLowerCase().includes(q) ||
            s.nama_pic.toLowerCase().includes(q) ||
            (s.alamat || "").toLowerCase().includes(q),
        );
      }
      return sendJson(res, 200, {
        stores: list.map((s) => ({
          ...s,
          total_stok: db.getStoreTotalStock(s.id),
        })),
      });
    }

    params = matchPath("/api/stores/:id/stocks", pathname);
    if (params && method === "GET") {
      const store = db.data.stores.find((s) => s.id === params.id);
      if (!store || (!isAdmin && !store.aktif)) {
        return sendJson(res, 404, {
          error: "Toko tidak ditemukan atau tidak aktif.",
        });
      }
      const q = (query.search || "").trim().toLowerCase();
      const prods = db.data.products.filter(
        (p) =>
          p.aktif &&
          (!q ||
            p.nama.toLowerCase().includes(q) ||
            p.kode.toLowerCase().includes(q)),
      );
      return sendJson(res, 200, {
        store,
        stocks: prods.map((p) => ({
          produk_id: p.id,
          kode: p.kode,
          nama: p.nama,
          satuan: p.satuan,
          harga_jual: p.harga_jual,
          ...db.getStockEntry(store.id, p.id),
        })),
      });
    }

    // Lightweight Stock Polling Endpoint (NFR-R2)
    if (method === "GET" && pathname === "/api/stocks") {
      const visibleStores = isAdmin
        ? db.data.stores
        : db.data.stores.filter((s) => s.aktif);
      const filteredStores =
        query.toko_id && query.toko_id !== "all"
          ? visibleStores.filter((s) => s.id === query.toko_id)
          : visibleStores;
      const stocks = {};
      filteredStores.forEach((s) => {
        stocks[s.id] = db.data.stocks[s.id] || {};
      });
      return sendJson(res, 200, {
        serverTime: new Date().toISOString(),
        stocks,
      });
    }

    params = matchPath("/api/stores/:id", pathname);
    if (params && method === "GET") {
      const store = db.data.stores.find((s) => s.id === params.id);
      if (!store || (!isAdmin && !store.aktif)) {
        return sendJson(res, 404, {
          error: "Toko tidak ditemukan atau tidak aktif.",
        });
      }
      return sendJson(res, 200, {
        store: { ...store, total_stok: db.getStoreTotalStock(store.id) },
      });
    }

    if (method === "POST" && pathname === "/api/stores") {
      const adm = requireAdmin(auth, db, "POST /api/stores");
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      const body = await readJsonBody(req);
      const nama = normalizeStoreName(body.nama);
      if (body.tipe === "gudang") {
        return sendJson(res, 400, {
          error:
            "Tipe lokasi gudang telah dihapus. Sistem hanya menyediakan toko.",
        });
      }
      const tipe = "toko";
      const alamat = normalizeStoreName(body.alamat);
      const nama_pic = normalizeStoreName(body.nama_pic);
      const phoneCheck = validateAndNormalizePhone(body.kontak_pic);
      const regionRes = await resolveStoreRegion(
        db,
        {
          wilayah_id: body.wilayah_id,
          wilayah_nama: body.wilayah_nama ?? body.wilayah,
        },
        { isCreate: true },
      );
      const zona_waktu = ["WIB", "WITA", "WIT"].includes(body.zona_waktu)
        ? body.zona_waktu
        : "WIB";

      if (!nama)
        return sendJson(res, 400, { error: "Nama toko wajib diisi (F1-AC1)." });
      if (!alamat)
        return sendJson(res, 400, {
          error: "Alamat toko wajib diisi (F1-AC1).",
        });
      if (!nama_pic)
        return sendJson(res, 400, { error: "Nama PIC wajib diisi (F1-AC1)." });
      if (!phoneCheck.ok)
        return sendJson(res, 400, { error: phoneCheck.error });
      if (!regionRes.ok)
        return sendJson(res, regionRes.status, { error: regionRes.error });

      const region = regionRes.region;
      const wilayah_id = region.id;
      if (
        db.data.stores.some(
          (s) =>
            s.wilayah_id === wilayah_id &&
            normalizeStoreName(s.nama).toLowerCase() === nama.toLowerCase(),
        )
      ) {
        return sendJson(res, 409, {
          error: `Nama toko "${nama}" sudah terdaftar di wilayah "${region.nama}". Gunakan nama lain atau pilih wilayah berbeda.`,
        });
      }

      const kontak_pic = phoneCheck.phone;

      const now = new Date().toISOString();
      const store = {
        id: uuid("store"),
        nama,
        tipe,
        alamat,
        nama_pic,
        kontak_pic,
        wilayah_id,
        zona_waktu,
        header_nota: String(body.header_nota || "").trim(),
        versi: 1,
        aktif: true,
        dibuat_pada: now,
        diperbarui_pada: now,
      };
      if (db.supabase?.isConnected()) {
        const supRes = await db.supabase.upsertStore(store, db.data.products);
        if (!supRes.ok) {
          console.error("[StoreCreateSync]", supRes.error);
          const msg =
            supRes.code === "23505"
              ? `Nama toko "${nama}" sudah terdaftar di wilayah "${region.nama}". Gunakan nama lain atau pilih wilayah berbeda.`
              : "Gagal menyinkronkan data toko ke database.";
          return sendJson(res, supRes.code === "23505" ? 409 : 500, {
            error: msg,
          });
        }
      }
      db.data.stores.push(store);
      ensureStoreStockEntries(db, store.id, now);
      db.appendAudit({
        pengguna_id: user.id,
        pengguna: user.nama,
        aksi: "toko.tambah",
        entitas: "toko",
        entitas_id: store.id,
        nilai_baru: { nama, tipe, wilayah_id },
        detail: `Menambah ${nama} dengan stok awal 0`,
      });
      db.save();
      broadcastEvent("store_updated", {
        action: "created",
        store_id: store.id,
        nama: store.nama,
      });
      return sendJson(res, 201, {
        store: { ...store, total_stok: 0 },
        initializedProductCount: db.data.products.length,
        initialStockPerProduct: 0,
      });
    }

    params = matchPath("/api/stores/:id", pathname);
    if (params && method === "PATCH") {
      const adm = requireAdmin(auth, db, "PATCH /api/stores/:id");
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      const store = db.data.stores.find((s) => s.id === params.id);
      if (!store) return sendJson(res, 404, { error: "Toko tidak ditemukan." });
      const body = await readJsonBody(req);

      const verCheck = checkStoreVersion(store, body);
      if (!verCheck.ok) return sendJson(res, verCheck.status, verCheck.payload);

      const nextName =
        body.nama !== undefined ? normalizeStoreName(body.nama) : store.nama;
      const nextAlamat =
        body.alamat !== undefined
          ? normalizeStoreName(body.alamat)
          : store.alamat;
      const nextPic =
        body.nama_pic !== undefined
          ? normalizeStoreName(body.nama_pic)
          : store.nama_pic;
      if (body.tipe === "gudang") {
        return sendJson(res, 400, {
          error:
            "Tipe lokasi gudang telah dihapus. Sistem hanya menyediakan toko.",
        });
      }

      if (!nextName || !nextAlamat || !nextPic) {
        return sendJson(res, 400, {
          error:
            "Nama toko, alamat, nama PIC, dan wilayah wajib diisi (F1-AC1).",
        });
      }
      let nextPhone = store.kontak_pic;
      if (body.kontak_pic !== undefined) {
        const phoneCheck = validateAndNormalizePhone(body.kontak_pic);
        if (!phoneCheck.ok)
          return sendJson(res, 400, { error: phoneCheck.error });
        nextPhone = phoneCheck.phone;
      }
      const hasRegInput =
        body.wilayah_id !== undefined ||
        body.wilayah_nama !== undefined ||
        body.wilayah !== undefined;
      const regRes = hasRegInput
        ? await resolveStoreRegion(
            db,
            {
              wilayah_id: body.wilayah_id,
              wilayah_nama: body.wilayah_nama ?? body.wilayah,
            },
            { isCreate: false },
          )
        : {
            ok: true,
            region: db.data.regions.find((r) => r.id === store.wilayah_id),
          };
      if (!regRes.ok) {
        return sendJson(res, regRes.status, { error: regRes.error });
      }
      const targetRegion = regRes.region;
      if (!targetRegion) {
        return sendJson(res, 404, {
          error: "Kategori/wilayah tidak ditemukan.",
        });
      }
      const nextReg = targetRegion.id;
      if (
        db.data.stores.some(
          (s) =>
            s.id !== store.id &&
            s.wilayah_id === nextReg &&
            normalizeStoreName(s.nama).toLowerCase() === nextName.toLowerCase(),
        )
      ) {
        return sendJson(res, 409, {
          error: `Nama toko "${nextName}" sudah terdaftar di wilayah "${targetRegion.nama}". Gunakan nama lain atau pilih wilayah berbeda.`,
        });
      }

      const nextActive =
        typeof body.aktif === "boolean" ? body.aktif : store.aktif;
      const totalStock = db.getStoreTotalStock(store.id);
      if (
        !nextActive &&
        store.aktif &&
        totalStock > 0 &&
        !body.confirm_with_stock
      ) {
        return sendJson(res, 409, {
          error: `Toko masih memiliki ${totalStock} unit stok tersisa. Kirim confirm_with_stock=true untuk konfirmasi.`,
          remaining_stock: totalStock,
        });
      }

      const updatedStore = {
        ...store,
        nama: nextName,
        tipe: body.tipe === "toko" ? "toko" : store.tipe,
        wilayah_id: nextReg,
        zona_waktu: ["WIB", "WITA", "WIT"].includes(body.zona_waktu)
          ? body.zona_waktu
          : store.zona_waktu,
        alamat: nextAlamat,
        nama_pic: nextPic,
        kontak_pic: nextPhone,
        header_nota:
          body.header_nota !== undefined
            ? String(body.header_nota).trim()
            : store.header_nota || "",
        aktif: nextActive,
        versi: (store.versi || 1) + 1,
        diperbarui_pada: new Date().toISOString(),
      };

      const editableFields = [
        "nama",
        "tipe",
        "alamat",
        "nama_pic",
        "kontak_pic",
        "wilayah_id",
        "zona_waktu",
        "header_nota",
        "aktif",
      ];
      const nilaiLama = {};
      const nilaiBaru = {};
      editableFields.forEach((field) => {
        const prevVal = store[field] ?? "";
        const nextVal = updatedStore[field] ?? "";
        if (prevVal !== nextVal) {
          nilaiLama[field] = prevVal;
          nilaiBaru[field] = nextVal;
        }
      });

      if (db.supabase?.isConnected()) {
        const supRes = await db.supabase.upsertStore(
          updatedStore,
          db.data.products,
        );
        if (!supRes.ok) {
          console.error("[StoreUpdateSync]", supRes.error);
          const msg =
            supRes.code === "23505"
              ? `Nama toko "${nextName}" sudah terdaftar di wilayah "${targetRegion.nama}". Gunakan nama lain atau pilih wilayah berbeda.`
              : "Gagal menyinkronkan perubahan toko ke database.";
          return sendJson(res, supRes.code === "23505" ? 409 : 500, {
            error: msg,
          });
        }
      }

      Object.assign(store, updatedStore);
      if (nextActive) {
        ensureStoreStockEntries(db, store.id, updatedStore.diperbarui_pada);
      }
      const changedKeys = Object.keys(nilaiBaru);
      db.appendAudit({
        pengguna_id: user.id,
        pengguna: user.nama,
        aksi: "toko.ubah",
        entitas: "toko",
        entitas_id: store.id,
        nilai_lama: changedKeys.length ? nilaiLama : { nama: store.nama },
        nilai_baru: changedKeys.length ? nilaiBaru : { nama: store.nama },
        detail: changedKeys.length
          ? `Mengubah data ${store.nama} (${changedKeys.join(", ")})`
          : `Menyimpan data ${store.nama}`,
      });
      db.save();
      const storeAction =
        nilaiBaru.aktif === false
          ? "deactivated"
          : nilaiBaru.aktif === true
            ? "activated"
            : "updated";
      broadcastEvent("store_updated", {
        action: storeAction,
        store_id: store.id,
        nama: store.nama,
        aktif: store.aktif,
      });
      return sendJson(res, 200, { store });
    }

    params = matchPath("/api/stores/:id/status", pathname);
    if (params && method === "PATCH") {
      const adm = requireAdmin(auth, db, "PATCH /api/stores/:id/status");
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      const store = db.data.stores.find((s) => s.id === params.id);
      if (!store) return sendJson(res, 404, { error: "Toko tidak ditemukan." });
      const body = await readJsonBody(req);
      const verCheck = checkStoreVersion(store, body);
      if (!verCheck.ok) return sendJson(res, verCheck.status, verCheck.payload);
      const nextActive =
        typeof body.aktif === "boolean" ? body.aktif : !store.aktif;
      const totalStock = db.getStoreTotalStock(store.id);

      if (
        !nextActive &&
        store.aktif &&
        totalStock > 0 &&
        !body.confirm_with_stock
      ) {
        return sendJson(res, 409, {
          error: `Toko masih memiliki ${totalStock} unit stok tersisa. Kirim confirm_with_stock=true untuk konfirmasi.`,
          remaining_stock: totalStock,
        });
      }

      const oldVal = { aktif: store.aktif };
      const updatedStore = {
        ...store,
        aktif: nextActive,
        versi: (store.versi || 1) + 1,
        diperbarui_pada: new Date().toISOString(),
      };
      if (db.supabase?.isConnected()) {
        const supRes = await db.supabase.upsertStore(
          updatedStore,
          db.data.products,
        );
        if (!supRes.ok) {
          console.error("[StoreStatusSync]", supRes.error);
          return sendJson(res, 500, {
            error: "Gagal menyinkronkan status toko ke database.",
          });
        }
      }
      Object.assign(store, updatedStore);
      if (nextActive) {
        ensureStoreStockEntries(db, store.id, updatedStore.diperbarui_pada);
      }
      db.appendAudit({
        pengguna_id: user.id,
        pengguna: user.nama,
        aksi: nextActive ? "toko.aktif" : "toko.nonaktif",
        entitas: "toko",
        entitas_id: store.id,
        nilai_lama: oldVal,
        nilai_baru: { aktif: nextActive, stok_tersisa: totalStock },
        detail: `${nextActive ? "Mengaktifkan" : "Menonaktifkan"} ${store.nama} (stok tersisa: ${totalStock})`,
      });
      db.save();
      broadcastEvent("store_updated", {
        action: nextActive ? "activated" : "deactivated",
        store_id: store.id,
        nama: store.nama,
        aktif: nextActive,
      });
      return sendJson(res, 200, { store });
    }

    params = matchPath("/api/stores/:id/withdraw-stock", pathname);
    if (params && method === "POST") {
      const adm = requireAdmin(auth, db, "POST /api/stores/:id/withdraw-stock");
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      const store = db.data.stores.find((s) => s.id === params.id);
      if (!store) return sendJson(res, 404, { error: "Toko tidak ditemukan." });

      const body = await readJsonBody(req);
      const rawNote = String(body.catatan || "")
        .trim()
        .slice(0, 200);
      const storedNote = rawNote || "Penarikan stok perusahaan oleh Admin";

      const storeStockMap = db.data.stocks[store.id] || {};
      const requestedMap = new Map();
      if (
        body.withdraw_all === true &&
        (!Array.isArray(body.items) || !body.items.length)
      ) {
        Object.entries(storeStockMap).forEach(([prodId, entry]) => {
          const qtyAvail = Number(entry?.jumlah) || 0;
          if (qtyAvail > 0) requestedMap.set(prodId, qtyAvail);
        });
      } else if (Array.isArray(body.items) && body.items.length) {
        for (const item of body.items) {
          const prodId = String(item?.produk_id || "").trim();
          const qtyNum = Number(item?.qty);
          if (!prodId)
            return sendJson(res, 400, {
              error: "Setiap baris penarikan wajib mencantumkan produk_id.",
            });
          if (!Number.isInteger(qtyNum) || qtyNum <= 0) {
            return sendJson(res, 400, {
              error: "Kuantitas penarikan stok harus bilangan bulat > 0.",
            });
          }
          requestedMap.set(prodId, (requestedMap.get(prodId) || 0) + qtyNum);
        }
      } else {
        return sendJson(res, 400, {
          error:
            "Pilih minimal 1 produk untuk ditarik atau gunakan withdraw_all=true.",
        });
      }

      if (!requestedMap.size) {
        return sendJson(res, 400, {
          error: `Toko "${store.nama}" sudah tidak memiliki stok produk perusahaan.`,
        });
      }

      const itemsPlan = [];
      for (const [prodId, qtyNum] of requestedMap.entries()) {
        const prod = db.data.products.find((p) => p.id === prodId);
        if (!prod)
          return sendJson(res, 404, {
            error: `Produk ${prodId} tidak ditemukan.`,
          });
        const cur = db.getStockEntry(store.id, prodId);
        if (qtyNum > cur.jumlah) {
          return sendJson(res, 409, {
            error: `Stok ${prod.nama} tersisa ${cur.jumlah} ${prod.satuan || "unit"}, tidak bisa menarik ${qtyNum}.`,
            code: "INSUFFICIENT_STOCK",
            produk_id: prodId,
            currentStock: cur.jumlah,
          });
        }
        itemsPlan.push({ prod, cur, qtyNum });
      }

      const nowIso = new Date().toISOString();
      const batchId = uuid("wdr");
      const stockUpdates = [];
      const previousStocks = [];
      const createdMutations = [];
      let totalWithdrawn = 0;

      for (const { prod, cur, qtyNum } of itemsPlan) {
        previousStocks.push({
          toko_id: store.id,
          produk_id: prod.id,
          jumlah: cur.jumlah,
          versi: cur.versi || 1,
          diperbarui_pada: cur.diperbarui_pada || nowIso,
        });
        const afterQty = cur.jumlah - qtyNum;
        const nextEntry = {
          jumlah: afterQty,
          versi: (cur.versi || 1) + 1,
          diperbarui_pada: nowIso,
        };
        stockUpdates.push({
          toko_id: store.id,
          produk_id: prod.id,
          ...nextEntry,
        });

        const mut = {
          id: uuid("mut"),
          batch_id: batchId,
          toko_id: store.id,
          produk_id: prod.id,
          jenis: "keluar",
          jumlah_perubahan: -qtyNum,
          stok_sebelum: cur.jumlah,
          stok_sesudah: afterQty,
          transaksi_id: null,
          pengguna_id: user.id,
          pengguna: user.nama,
          catatan: storedNote,
          waktu_kejadian: nowIso,
          dibuat_pada: nowIso,
        };
        createdMutations.push(mut);
        totalWithdrawn += qtyNum;
      }

      if (db.supabase?.isConnected()) {
        const supRes = await db.supabase.withdrawStoreStock({
          stockUpdates,
          previousStocks,
          mutations: createdMutations,
        });
        if (!supRes.ok) {
          console.error("[WithdrawStockSync]", supRes.error);
          return sendJson(res, 500, {
            error: "Gagal menyinkronkan penarikan stok ke database.",
          });
        }
      }

      if (!db.data.stocks[store.id]) db.data.stocks[store.id] = {};
      for (const st of stockUpdates) {
        db.data.stocks[store.id][st.produk_id] = {
          jumlah: st.jumlah,
          versi: st.versi,
          diperbarui_pada: st.diperbarui_pada,
        };
      }
      for (let i = createdMutations.length - 1; i >= 0; i--) {
        db.data.mutations.unshift(createdMutations[i]);
      }

      const remainingStock = db.getStoreTotalStock(store.id);
      db.appendAudit({
        pengguna_id: user.id,
        pengguna: user.nama,
        aksi: "toko.tarik_stok",
        entitas: "toko",
        entitas_id: store.id,
        nilai_baru: {
          batch_id: batchId,
          jumlah_produk: createdMutations.length,
          total_unit_ditarik: totalWithdrawn,
          sisa_stok_toko: remainingStock,
          catatan: storedNote,
        },
        detail: `Menarik ${totalWithdrawn} unit produk perusahaan (${createdMutations.length} SKU) dari ${store.nama}; sisa stok toko: ${remainingStock}`,
      });

      db.save();
      broadcastEvent("stock_updated", { toko_id: store.id, jenis: "keluar" });
      return sendJson(res, 200, {
        batch_id: batchId,
        toko_id: store.id,
        store_nama: store.nama,
        catatan: storedNote,
        total_withdrawn: totalWithdrawn,
        remaining_stock: remainingStock,
        mutations: createdMutations,
      });
    }

    params = matchPath("/api/stores/:id", pathname);
    if (params && method === "DELETE") {
      const adm = requireAdmin(auth, db, "DELETE /api/stores/:id");
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      const store = db.data.stores.find((s) => s.id === params.id);
      if (!store) return sendJson(res, 404, { error: "Toko tidak ditemukan." });

      const totalStock = db.getStoreTotalStock(store.id);
      if (totalStock > 0) {
        const stockedItems = Object.entries(db.data.stocks[store.id] || {})
          .filter(([, entry]) => (Number(entry?.jumlah) || 0) > 0)
          .map(([prodId, entry]) => {
            const p = db.data.products.find((pr) => pr.id === prodId);
            return {
              produk_id: prodId,
              kode: p?.kode || "",
              nama: p?.nama || prodId,
              satuan: p?.satuan || "unit",
              jumlah: Number(entry.jumlah) || 0,
            };
          });
        return sendJson(res, 409, {
          error: `Toko "${store.nama}" masih tersedia ${totalStock} unit produk perusahaan. Tarik stok perusahaan terlebih dahulu sebelum menghapus toko.`,
          code: "STORE_HAS_STOCK",
          remaining_stock: totalStock,
          stocked_items: stockedItems,
        });
      }

      const txCount = db.data.transactions.filter(
        (t) => t.toko_id === store.id,
      ).length;
      const mutCount = db.data.mutations.filter(
        (m) => m.toko_id === store.id,
      ).length;
      const hasHistory = txCount > 0 || mutCount > 0;
      const nowIso = new Date().toISOString();

      if (db.supabase?.isConnected()) {
        const supRes = await db.supabase.deleteStore(store.id, {
          hasHistory,
          deletedAt: nowIso,
          originalName: store.nama,
        });
        if (!supRes.ok) {
          console.error("[StoreDeleteSync]", supRes.error);
          return sendJson(res, 500, {
            error: "Gagal menyinkronkan penghapusan toko ke database.",
          });
        }
      }

      const removedSnapshot = {
        id: store.id,
        nama: store.nama,
        tipe: store.tipe,
        alamat: store.alamat,
        nama_pic: store.nama_pic,
        kontak_pic: store.kontak_pic,
        wilayah_id: store.wilayah_id,
        zona_waktu: store.zona_waktu,
        header_nota: store.header_nota || "",
        aktif: store.aktif,
        total_stok: 0,
        archived_history: hasHistory,
        dihapus_pada: nowIso,
      };
      db.data.stores = db.data.stores.filter((s) => s.id !== store.id);
      delete db.data.stocks[store.id];
      if (hasHistory) {
        if (!Array.isArray(db.data.deletedStores)) db.data.deletedStores = [];
        if (!db.data.deletedStores.some((s) => s.id === store.id)) {
          db.data.deletedStores.push(removedSnapshot);
        }
      } else {
        (db.data.analyticsEvents || []).forEach((evt) => {
          if (evt.toko_id === store.id) evt.toko_id = null;
        });
      }

      db.appendAudit({
        pengguna_id: user.id,
        pengguna: user.nama,
        aksi: "toko.hapus",
        entitas: "toko",
        entitas_id: store.id,
        nilai_lama: removedSnapshot,
        detail: hasHistory
          ? `Menghapus toko ${store.nama} setelah stok ditarik (riwayat ${txCount} transaksi & ${mutCount} mutasi tetap terarsip)`
          : `Menghapus permanen toko ${store.nama}`,
      });
      db.save();
      broadcastEvent("store_updated", {
        action: "deleted",
        store_id: store.id,
        nama: store.nama,
      });
      return sendJson(res, 200, {
        deleted: true,
        archived_history: hasHistory,
        store: removedSnapshot,
      });
    }

    // 8. Products (produk)
    if (method === "GET" && pathname === "/api/products") {
      let list = isAdmin
        ? db.data.products
        : db.data.products.filter((p) => p.aktif);
      if (query.search) {
        const q = query.search.toLowerCase();
        list = list.filter(
          (p) =>
            p.nama.toLowerCase().includes(q) ||
            p.kode.toLowerCase().includes(q),
        );
      }
      return sendJson(res, 200, { products: list });
    }

    if (method === "POST" && pathname === "/api/products") {
      const adm = requireAdmin(auth, db, "POST /api/products");
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      const body = await readJsonBody(req);
      const kode = String(body.kode || "")
        .trim()
        .toUpperCase();
      const nama = String(body.nama || "").trim();
      const satuan = String(body.satuan || "pcs").trim();
      const harga_jual = Number(body.harga_jual);
      if (!kode || !nama || !Number.isInteger(harga_jual) || harga_jual <= 0) {
        return sendJson(res, 400, {
          error:
            "Kode SKU, nama produk, dan harga jual bulat positif wajib diisi.",
        });
      }
      const discCheck = normalizeProductDiscounts(body, harga_jual);
      if (!discCheck.ok) {
        return sendJson(res, 400, { error: discCheck.error });
      }
      const capCheck = normalizeCapColorInput(body.warna_tutup);
      if (!capCheck.ok) {
        return sendJson(res, 400, { error: capCheck.error });
      }
      if (db.data.products.some((p) => p.kode.toUpperCase() === kode)) {
        return sendJson(res, 409, {
          error: "Kode SKU sudah digunakan produk lain.",
        });
      }
      const now = new Date().toISOString();
      const explicitCap = capCheck.value;
      const resolvedCap =
        explicitCap || inferCapPresetKeyFromProduct({ kode, nama }) || "";
      const product = {
        id: uuid("prod"),
        kode,
        nama,
        satuan,
        harga_jual,
        warna_tutup: resolvedCap,
        diskon_perusahaan_persen: discCheck.diskon_perusahaan_persen,
        diskon_perusahaan_nominal: discCheck.diskon_perusahaan_nominal,
        grosir_min_qty: discCheck.grosir_min_qty,
        grosir_diskon_persen: discCheck.grosir_diskon_persen,
        grosir_diskon_nominal: discCheck.grosir_diskon_nominal,
        aktif: true,
        dibuat_pada: now,
        diperbarui_pada: now,
      };
      if (db.supabase?.isConnected()) {
        const supRes = await db.supabase.upsertProduct(product, db.data.stores);
        if (supRes && !supRes.ok) {
          console.error("[ProductCreateSync]", supRes.error);
          return sendJson(res, supRes.code === "23505" ? 409 : 500, {
            error:
              supRes.code === "23505"
                ? "Kode SKU sudah digunakan produk lain."
                : "Gagal menyinkronkan produk ke database.",
          });
        }
      }
      if (explicitCap) {
        db.data.settings.productCapColors = {
          ...(db.data.settings.productCapColors || {}),
          [product.id]: explicitCap,
        };
        if (db.supabase?.isConnected()) {
          await db.supabase.saveSettings(db.data.settings);
        }
      }
      db.data.products.push(product);
      db.data.stores.forEach((s) => {
        if (!db.data.stocks[s.id]) db.data.stocks[s.id] = {};
        db.data.stocks[s.id][product.id] = {
          jumlah: 0,
          versi: 1,
          diperbarui_pada: now,
        };
      });
      db.appendAudit({
        pengguna_id: user.id,
        pengguna: user.nama,
        aksi: "produk.tambah",
        entitas: "produk",
        entitas_id: product.id,
        nilai_baru: {
          kode,
          nama,
          harga_jual,
          warna_tutup: product.warna_tutup,
          diskon_perusahaan_persen: product.diskon_perusahaan_persen,
          diskon_perusahaan_nominal: product.diskon_perusahaan_nominal,
          grosir_min_qty: product.grosir_min_qty,
          grosir_diskon_persen: product.grosir_diskon_persen,
          grosir_diskon_nominal: product.grosir_diskon_nominal,
        },
        detail: `Menambah produk ${nama} (${kode})`,
      });
      db.save();
      broadcastEvent("product_updated", { product_id: product.id });
      return sendJson(res, 201, { product });
    }

    params = matchPath("/api/products/:id", pathname);
    if (params && method === "GET") {
      const prod = db.data.products.find((p) => p.id === params.id);
      if (!prod || (!isAdmin && !prod.aktif)) {
        return sendJson(res, 404, { error: "Produk tidak ditemukan." });
      }
      return sendJson(res, 200, { product: prod });
    }

    params = matchPath("/api/products/:id", pathname);
    if (params && method === "PATCH") {
      const adm = requireAdmin(auth, db, "PATCH /api/products/:id");
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      const prod = db.data.products.find((p) => p.id === params.id);
      if (!prod)
        return sendJson(res, 404, { error: "Produk tidak ditemukan." });
      const body = await readJsonBody(req);
      const kode =
        body.kode !== undefined
          ? String(body.kode).trim().toUpperCase()
          : prod.kode;
      const nama =
        body.nama !== undefined ? String(body.nama).trim() : prod.nama;
      const satuan =
        body.satuan !== undefined ? String(body.satuan).trim() : prod.satuan;
      const harga_jual =
        body.harga_jual !== undefined
          ? Number(body.harga_jual)
          : prod.harga_jual;

      if (!kode || !nama || !Number.isInteger(harga_jual) || harga_jual <= 0) {
        return sendJson(res, 400, {
          error: "Data produk atau harga jual tidak valid.",
        });
      }
      const discCheck = normalizeProductDiscounts(
        {
          diskon_perusahaan_persen:
            body.diskon_perusahaan_persen !== undefined
              ? body.diskon_perusahaan_persen
              : prod.diskon_perusahaan_persen || 0,
          diskon_perusahaan_nominal:
            body.diskon_perusahaan_nominal !== undefined
              ? body.diskon_perusahaan_nominal
              : prod.diskon_perusahaan_nominal || 0,
          grosir_min_qty:
            body.grosir_min_qty !== undefined
              ? body.grosir_min_qty
              : prod.grosir_min_qty || 0,
          grosir_diskon_persen:
            body.grosir_diskon_persen !== undefined
              ? body.grosir_diskon_persen
              : prod.grosir_diskon_persen || 0,
          grosir_diskon_nominal:
            body.grosir_diskon_nominal !== undefined
              ? body.grosir_diskon_nominal
              : prod.grosir_diskon_nominal || 0,
        },
        harga_jual,
      );
      if (!discCheck.ok) {
        return sendJson(res, 400, { error: discCheck.error });
      }
      let nextCap = prod.warna_tutup || "";
      let capTouched = false;
      if (body.warna_tutup !== undefined) {
        const capCheck = normalizeCapColorInput(body.warna_tutup);
        if (!capCheck.ok) {
          return sendJson(res, 400, { error: capCheck.error });
        }
        capTouched = true;
        nextCap =
          capCheck.value || inferCapPresetKeyFromProduct({ kode, nama }) || "";
      }
      if (
        db.data.products.some(
          (p) => p.id !== prod.id && p.kode.toUpperCase() === kode,
        )
      ) {
        return sendJson(res, 409, { error: "Kode SKU sudah digunakan." });
      }

      const oldSnap = {
        kode: prod.kode,
        nama: prod.nama,
        harga_jual: prod.harga_jual,
        warna_tutup: prod.warna_tutup || "",
        diskon_perusahaan_persen: prod.diskon_perusahaan_persen || 0,
        diskon_perusahaan_nominal: prod.diskon_perusahaan_nominal || 0,
        grosir_min_qty: prod.grosir_min_qty || 0,
        grosir_diskon_persen: prod.grosir_diskon_persen || 0,
        grosir_diskon_nominal: prod.grosir_diskon_nominal || 0,
      };
      const newSnap = {
        kode,
        nama,
        harga_jual,
        warna_tutup: nextCap,
        diskon_perusahaan_persen: discCheck.diskon_perusahaan_persen,
        diskon_perusahaan_nominal: discCheck.diskon_perusahaan_nominal,
        grosir_min_qty: discCheck.grosir_min_qty,
        grosir_diskon_persen: discCheck.grosir_diskon_persen,
        grosir_diskon_nominal: discCheck.grosir_diskon_nominal,
      };
      const nextProduct = {
        ...prod,
        kode,
        nama,
        satuan,
        harga_jual,
        warna_tutup: nextCap,
        diskon_perusahaan_persen: discCheck.diskon_perusahaan_persen,
        diskon_perusahaan_nominal: discCheck.diskon_perusahaan_nominal,
        grosir_min_qty: discCheck.grosir_min_qty,
        grosir_diskon_persen: discCheck.grosir_diskon_persen,
        grosir_diskon_nominal: discCheck.grosir_diskon_nominal,
        diperbarui_pada: new Date().toISOString(),
      };
      if (db.supabase?.isConnected()) {
        const supRes = await db.supabase.upsertProduct(nextProduct);
        if (supRes && !supRes.ok) {
          console.error("[ProductUpdateSync]", supRes.error);
          return sendJson(res, supRes.code === "23505" ? 409 : 500, {
            error:
              supRes.code === "23505"
                ? "Kode SKU sudah digunakan."
                : "Gagal menyinkronkan perubahan produk ke database.",
          });
        }
      }
      if (capTouched) {
        const capMap = { ...(db.data.settings.productCapColors || {}) };
        const explicitOnly = normalizeCapColorInput(body.warna_tutup).value;
        const mappedKey = toUuid(prod.id) || prod.id;
        if (explicitOnly) {
          capMap[prod.id] = explicitOnly;
          capMap[mappedKey] = explicitOnly;
        } else {
          delete capMap[prod.id];
          delete capMap[mappedKey];
        }
        db.data.settings.productCapColors = capMap;
        if (db.supabase?.isConnected()) {
          await db.supabase.saveSettings(db.data.settings);
        }
      }
      Object.assign(prod, nextProduct);
      const priceOrDiscChanged =
        oldSnap.harga_jual !== harga_jual ||
        oldSnap.diskon_perusahaan_persen !== newSnap.diskon_perusahaan_persen ||
        oldSnap.diskon_perusahaan_nominal !==
          newSnap.diskon_perusahaan_nominal ||
        oldSnap.grosir_min_qty !== newSnap.grosir_min_qty ||
        oldSnap.grosir_diskon_persen !== newSnap.grosir_diskon_persen ||
        oldSnap.grosir_diskon_nominal !== newSnap.grosir_diskon_nominal;
      db.appendAudit({
        pengguna_id: user.id,
        pengguna: user.nama,
        aksi: priceOrDiscChanged ? "produk.ubah_harga" : "produk.ubah",
        entitas: "produk",
        entitas_id: prod.id,
        nilai_lama: oldSnap,
        nilai_baru: newSnap,
        detail: `Mengubah ${nama} (${kode})`,
      });
      db.save();
      broadcastEvent("product_updated", { product_id: prod.id });
      return sendJson(res, 200, { product: prod });
    }

    params = matchPath("/api/products/:id/status", pathname);
    if (params && method === "PATCH") {
      const adm = requireAdmin(auth, db, "PATCH /api/products/:id/status");
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      const prod = db.data.products.find((p) => p.id === params.id);
      if (!prod)
        return sendJson(res, 404, { error: "Produk tidak ditemukan." });
      const body = await readJsonBody(req);
      const oldVal = { aktif: prod.aktif };
      const nextAktif =
        typeof body.aktif === "boolean" ? body.aktif : !prod.aktif;
      const nextUpdatedAt = new Date().toISOString();
      if (db.supabase?.isConnected()) {
        const supRes = await db.supabase.upsertProduct({
          ...prod,
          aktif: nextAktif,
          diperbarui_pada: nextUpdatedAt,
        });
        if (supRes && !supRes.ok) {
          return sendJson(res, 500, {
            error: "Gagal menyinkronkan status produk ke database.",
          });
        }
      }
      prod.aktif = nextAktif;
      prod.diperbarui_pada = nextUpdatedAt;
      db.appendAudit({
        pengguna_id: user.id,
        pengguna: user.nama,
        aksi: prod.aktif ? "produk.aktif" : "produk.nonaktif",
        entitas: "produk",
        entitas_id: prod.id,
        nilai_lama: oldVal,
        nilai_baru: { aktif: prod.aktif },
        detail: `${prod.aktif ? "Mengaktifkan" : "Menonaktifkan"} ${prod.nama}`,
      });
      db.save();
      broadcastEvent("product_updated", { product_id: prod.id });
      return sendJson(res, 200, { product: prod });
    }

    // 9. Users Management (pengguna - Admin Only)
    if (method === "GET" && pathname === "/api/users") {
      const adm = requireAdmin(auth, db, "GET /api/users");
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      return sendJson(res, 200, { users: db.data.users.map(sanitizeUser) });
    }

    if (method === "POST" && pathname === "/api/users") {
      const adm = requireAdmin(auth, db, "POST /api/users");
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      const body = await readJsonBody(req);
      const nama = String(body.nama || "").trim();
      const username = String(body.username || "")
        .trim()
        .toLowerCase();
      const peran = body.peran === "admin" ? "admin" : "user";
      const rawSecret = body.password ?? body.pin ?? "";
      if (!nama || !username) {
        return sendJson(res, 400, { error: "Nama dan username wajib diisi." });
      }
      if (/\s/.test(username)) {
        return sendJson(res, 400, {
          error: "Username tidak boleh mengandung spasi.",
        });
      }
      let email = null;
      if (body.email !== undefined) {
        const emailCheck = validateAndNormalizeEmail(body.email, {
          required: false,
        });
        if (!emailCheck.ok) {
          return sendJson(res, 400, { error: emailCheck.error });
        }
        email = emailCheck.value || inferUserEmail({ username });
      } else {
        email = inferUserEmail({ username });
      }
      const credCheck = validateCredentialForRole(peran, rawSecret);
      if (!credCheck.ok) {
        return sendJson(res, 400, { error: credCheck.error });
      }
      const password = credCheck.value;
      if (db.data.users.some((u) => u.username.toLowerCase() === username)) {
        return sendJson(res, 409, {
          error: "Username sudah dipakai akun lain.",
        });
      }
      if (
        email &&
        db.data.users.some((u) => u.email && u.email.toLowerCase() === email)
      ) {
        return sendJson(res, 409, {
          error: "Alamat email sudah dipakai akun lain.",
        });
      }
      const now = new Date().toISOString();
      const newUser = {
        id: uuid("usr"),
        nama,
        username,
        email,
        password_hash: hashPassword(password),
        peran,
        aktif: true,
        token_version: 1,
        dibuat_pada: now,
        diperbarui_pada: now,
      };
      if (db.supabase?.isConnected()) {
        const supRes = await db.supabase.upsertUser(newUser);
        if (!supRes.ok) {
          console.error("[UserCreateSync]", supRes.error);
          return sendJson(res, supRes.code === "23505" ? 409 : 500, {
            error:
              supRes.code === "23505"
                ? "Username atau email sudah dipakai akun lain."
                : "Gagal menyinkronkan akun baru ke database.",
          });
        }
      }
      db.data.users.push(newUser);
      db.appendAudit({
        pengguna_id: user.id,
        pengguna: user.nama,
        aksi: "pengguna.tambah",
        entitas: "pengguna",
        entitas_id: newUser.id,
        nilai_baru: { nama, username, email, peran },
        detail: `Membuat akun baru ${username} (${peran})`,
      });
      db.save();
      return sendJson(res, 201, { user: sanitizeUser(newUser) });
    }

    params = matchPath("/api/users/:id", pathname);
    if (params && method === "PATCH") {
      const adm = requireAdmin(auth, db, "PATCH /api/users/:id");
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      const target = db.data.users.find((u) => u.id === params.id);
      if (!target)
        return sendJson(res, 404, { error: "Akun tidak ditemukan." });
      const body = await readJsonBody(req);
      const nextNama =
        body.nama !== undefined ? String(body.nama).trim() : target.nama;
      const nextUsername =
        body.username !== undefined
          ? String(body.username).trim().toLowerCase()
          : target.username;
      const nextPeran =
        body.peran === "admin"
          ? "admin"
          : body.peran === "user"
            ? "user"
            : target.peran;

      if (!nextNama || !nextUsername) {
        return sendJson(res, 400, { error: "Nama dan username wajib diisi." });
      }
      if (/\s/.test(nextUsername)) {
        return sendJson(res, 400, {
          error: "Username tidak boleh mengandung spasi.",
        });
      }
      let nextEmail = target.email ?? null;
      if (body.email !== undefined) {
        const emailCheck = validateAndNormalizeEmail(body.email, {
          required: false,
        });
        if (!emailCheck.ok) {
          return sendJson(res, 400, { error: emailCheck.error });
        }
        nextEmail = emailCheck.value;
      }
      if (!nextEmail) {
        nextEmail = inferUserEmail({ username: nextUsername });
      }
      if (
        db.data.users.some(
          (u) =>
            u.id !== target.id && u.username.toLowerCase() === nextUsername,
        )
      ) {
        return sendJson(res, 409, {
          error: "Username sudah dipakai akun lain.",
        });
      }
      if (
        nextEmail &&
        db.data.users.some(
          (u) =>
            u.id !== target.id &&
            u.email &&
            u.email.toLowerCase() === nextEmail,
        )
      ) {
        return sendJson(res, 409, {
          error: "Alamat email sudah dipakai akun lain.",
        });
      }
      if (target.peran === "admin" && nextPeran !== "admin") {
        const activeAdmins = db.data.users.filter(
          (u) => u.aktif && u.peran === "admin",
        ).length;
        if (activeAdmins <= 1) {
          return sendJson(res, 409, {
            error:
              "Admin terakhir yang aktif tidak dapat diturunkan ke peran user (Bagian 2).",
          });
        }
      }
      const oldSnap = {
        nama: target.nama,
        username: target.username,
        email: target.email || null,
        peran: target.peran,
      };
      const rawNewSecret = body.password ?? body.pin;
      const hasSecretUpdate =
        typeof rawNewSecret === "string" && rawNewSecret.length > 0;
      let secretHash = null;
      if (hasSecretUpdate) {
        const credCheck = validateCredentialForRole(nextPeran, rawNewSecret);
        if (!credCheck.ok)
          return sendJson(res, 400, { error: credCheck.error });
        secretHash = hashPassword(credCheck.value);
      }
      const nextUpdated = {
        nama: nextNama,
        username: nextUsername,
        email: nextEmail,
        peran: nextPeran,
        diperbarui_pada: new Date().toISOString(),
      };
      const shouldRotateToken =
        Boolean(secretHash) ||
        oldSnap.peran !== nextPeran ||
        oldSnap.username !== nextUsername;
      const nextTokenVer = shouldRotateToken
        ? (target.token_version || 1) + 1
        : target.token_version || 1;
      if (db.supabase?.isConnected()) {
        const supRes = await db.supabase.upsertUser({
          ...target,
          ...nextUpdated,
          ...(secretHash ? { password_hash: secretHash } : {}),
          token_version: nextTokenVer,
        });
        if (!supRes.ok) {
          console.error("[UserUpdateSync]", supRes.error);
          const msg =
            supRes.code === "23505"
              ? "Username atau email sudah dipakai akun lain."
              : "Gagal menyinkronkan perubahan pengguna ke database.";
          return sendJson(res, supRes.code === "23505" ? 409 : 500, {
            error: msg,
          });
        }
      }
      Object.assign(target, nextUpdated, { token_version: nextTokenVer });
      if (secretHash) {
        target.password_hash = secretHash;
      }
      db.appendAudit({
        pengguna_id: user.id,
        pengguna: user.nama,
        aksi: "pengguna.ubah",
        entitas: "pengguna",
        entitas_id: target.id,
        nilai_lama: oldSnap,
        nilai_baru: {
          nama: nextNama,
          username: nextUsername,
          email: nextEmail,
          peran: nextPeran,
          ...(secretHash ? { pin_diperbarui: true } : {}),
        },
        detail: secretHash
          ? `Mengubah akun & PIN/password ${nextUsername}`
          : `Mengubah akun ${nextUsername}`,
      });
      db.save();
      return sendJson(res, 200, { user: sanitizeUser(target) });
    }

    params = matchPath("/api/users/:id/status", pathname);
    if (params && method === "PATCH") {
      const adm = requireAdmin(auth, db, "PATCH /api/users/:id/status");
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      const target = db.data.users.find((u) => u.id === params.id);
      if (!target)
        return sendJson(res, 404, { error: "Akun tidak ditemukan." });
      const body = await readJsonBody(req);
      const nextActive =
        typeof body.aktif === "boolean" ? body.aktif : !target.aktif;

      if (!nextActive && target.aktif && target.peran === "admin") {
        const activeAdmins = db.data.users.filter(
          (u) => u.aktif && u.peran === "admin",
        ).length;
        if (activeAdmins <= 1) {
          return sendJson(res, 409, {
            error:
              "Admin terakhir yang aktif tidak dapat dinonaktifkan (Bagian 2).",
          });
        }
      }
      const oldVal = { aktif: target.aktif };
      const nextTokenVer = (target.token_version || 1) + 1;
      const nextUpdatedAt = new Date().toISOString();
      if (db.supabase?.isConnected()) {
        const supRes = await db.supabase.upsertUser({
          ...target,
          aktif: nextActive,
          token_version: nextTokenVer,
          diperbarui_pada: nextUpdatedAt,
        });
        if (!supRes.ok) {
          return sendJson(res, 500, {
            error: "Gagal menyinkronkan status akun ke database.",
          });
        }
      }
      target.aktif = nextActive;
      target.token_version = nextTokenVer; // NFR-S3: instant session revocation
      target.diperbarui_pada = nextUpdatedAt;
      db.appendAudit({
        pengguna_id: user.id,
        pengguna: user.nama,
        aksi: nextActive ? "pengguna.aktif" : "pengguna.nonaktif",
        entitas: "pengguna",
        entitas_id: target.id,
        nilai_lama: oldVal,
        nilai_baru: { aktif: nextActive, sesi_aktif: nextActive },
        detail: `${nextActive ? "Mengaktifkan" : "Menonaktifkan & mencabut sesi"} akun ${target.username}`,
      });
      db.save();
      return sendJson(res, 200, { user: sanitizeUser(target) });
    }

    params = matchPath("/api/users/:id/reset-password", pathname);
    if (params && method === "POST") {
      const adm = requireAdmin(auth, db, "POST /api/users/:id/reset-password");
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      const target = db.data.users.find((u) => u.id === params.id);
      if (!target)
        return sendJson(res, 404, { error: "Akun tidak ditemukan." });
      const body = await readJsonBody(req);
      const rawInput = body.newPassword ?? body.newPin ?? body.pin;
      const defaultSecret = target.peran === "user" ? "1234" : "stokku123";
      const candidate =
        rawInput !== undefined && String(rawInput).length > 0
          ? String(rawInput)
          : defaultSecret;
      const credCheck = validateCredentialForRole(target.peran, candidate);
      if (!credCheck.ok) return sendJson(res, 400, { error: credCheck.error });
      const nextHash = hashPassword(credCheck.value);
      const nextTokenVer = (target.token_version || 1) + 1;
      const nextUpdatedAt = new Date().toISOString();
      if (db.supabase?.isConnected()) {
        const supRes = await db.supabase.upsertUser({
          ...target,
          password_hash: nextHash,
          token_version: nextTokenVer,
          diperbarui_pada: nextUpdatedAt,
        });
        if (!supRes.ok) {
          return sendJson(res, 500, {
            error: "Gagal menyinkronkan reset password ke database.",
          });
        }
      }
      target.password_hash = nextHash;
      target.token_version = nextTokenVer;
      target.diperbarui_pada = nextUpdatedAt;
      db.appendAudit({
        pengguna_id: user.id,
        pengguna: user.nama,
        aksi: "pengguna.reset_password",
        entitas: "pengguna",
        entitas_id: target.id,
        nilai_baru: { username: target.username, sesi_aktif: false },
        detail:
          target.peran === "user"
            ? `Reset PIN Sales ${target.username} & cabut sesi aktif`
            : `Reset password ${target.username} & cabut sesi aktif`,
      });
      db.save();
      return sendJson(res, 200, {
        user: sanitizeUser(target),
        ...(target.peran === "user" && (!rawInput || !String(rawInput).length)
          ? { defaultPin: "1234" }
          : {}),
      });
    }

    params = matchPath("/api/users/:id", pathname);
    if (params && method === "DELETE") {
      const adm = requireAdmin(auth, db, "DELETE /api/users/:id");
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      const target = db.data.users.find((u) => u.id === params.id);
      if (!target)
        return sendJson(res, 404, { error: "Akun tidak ditemukan." });
      if (target.id === user.id) {
        return sendJson(res, 400, {
          error: "Anda tidak dapat menghapus akun yang sedang aktif digunakan.",
        });
      }
      if (target.peran === "admin" && target.aktif) {
        const activeAdmins = db.data.users.filter(
          (u) => u.aktif && u.peran === "admin",
        ).length;
        if (activeAdmins <= 1) {
          return sendJson(res, 409, {
            error: "Admin terakhir yang aktif tidak dapat dihapus.",
          });
        }
      }

      const txCount = db.data.transactions.filter(
        (t) => t.petugas_id === target.id,
      ).length;
      const mutCount = db.data.mutations.filter(
        (m) => m.pengguna_id === target.id,
      ).length;
      const manualCount = (db.data.manualSales || []).filter(
        (m) => m.petugas_id === target.id,
      ).length;
      const hasHistory = txCount > 0 || mutCount > 0 || manualCount > 0;
      const nowIso = new Date().toISOString();
      const nextTokenVersion = (target.token_version || 1) + 1;

      if (db.supabase?.isConnected()) {
        const supRes = await db.supabase.deleteUser(target.id, {
          hasHistory,
          deletedAt: nowIso,
          originalUsername: target.username,
          nextTokenVersion,
        });
        if (!supRes.ok) {
          console.error("[UserDeleteSync]", supRes.error);
          return sendJson(res, 500, {
            error: "Gagal menyinkronkan penghapusan akun ke database.",
          });
        }
      }

      const removedSnap = {
        id: target.id,
        nama: target.nama,
        username: target.username,
        peran: target.peran,
        aktif: target.aktif,
        dihapus_pada: nowIso,
      };
      db.data.users = db.data.users.filter((u) => u.id !== target.id);
      if (hasHistory) {
        if (!Array.isArray(db.data.deletedUsers)) db.data.deletedUsers = [];
        if (!db.data.deletedUsers.some((x) => x.id === target.id)) {
          db.data.deletedUsers.push(removedSnap);
        }
      } else {
        (db.data.auditLogs || []).forEach((a) => {
          if (a.pengguna_id === target.id) a.pengguna_id = null;
        });
        (db.data.offlineQueue || []).forEach((q) => {
          if (q.petugas_id === target.id) q.petugas_id = null;
        });
      }

      db.appendAudit({
        pengguna_id: user.id,
        pengguna: user.nama,
        aksi: "pengguna.hapus",
        entitas: "pengguna",
        entitas_id: target.id,
        nilai_lama: removedSnap,
        detail: hasHistory
          ? `Menghapus akun ${target.username} (${target.peran}) dengan mengarsipkan riwayat ${txCount} transaksi, ${mutCount} mutasi & ${manualCount} manual`
          : `Menghapus permanen akun ${target.username} (${target.peran})`,
      });
      db.save();
      return sendJson(res, 200, {
        deleted: true,
        archived_history: hasHistory,
        user: sanitizeUser(target),
      });
    }

    // 10. Restock (F2 - Admin Only)
    if (method === "GET" && pathname === "/api/restocks") {
      const adm = requireAdmin(auth, db, "GET /api/restocks");
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      let list = db.data.mutations.filter((m) => m.jenis === "masuk");
      if (query.date)
        list = list.filter((m) => m.waktu_kejadian.slice(0, 10) === query.date);
      else if (query.period === "1m") {
        const cutoffMs = getLastMonthCutoffMs();
        list = list.filter((m) =>
          isWithinLastMonth(m.waktu_kejadian || m.dibuat_pada, cutoffMs),
        );
      }
      if (query.toko_id && query.toko_id !== "all")
        list = list.filter((m) => m.toko_id === query.toko_id);
      if (query.produk_id && query.produk_id !== "all")
        list = list.filter((m) => m.produk_id === query.produk_id);
      return sendJson(res, 200, {
        restocks: attachStoreMeta(
          sortByReceiptDateDesc(list),
          db.data.stores,
          db.data.deletedStores,
        ),
      });
    }

    if (method === "POST" && pathname === "/api/restocks") {
      const adm = requireAdmin(auth, db, "POST /api/restocks");
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      const body = await readJsonBody(req);
      const resOp = await executeRestock(db, user, body);
      return sendJson(
        res,
        resOp.status,
        resOp.error ? { error: resOp.error } : resOp.data,
      );
    }

    params = matchPath("/api/restocks/batches/:batchId/receipt", pathname);
    if (params && method === "GET") {
      const adm = requireAdmin(
        auth,
        db,
        "GET /api/restocks/batches/:batchId/receipt",
      );
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      const batchMuts = db.data.mutations
        .filter((m) => m.jenis === "masuk" && m.batch_id === params.batchId)
        .slice()
        .reverse();
      if (!batchMuts.length) {
        return sendJson(res, 404, {
          error: "Batch stok masuk tidak ditemukan.",
        });
      }
      const first = batchMuts[0];
      const items = batchMuts.map((m) => {
        const prod = db.data.products.find((p) => p.id === m.produk_id);
        const pricing = prod
          ? calculateProductLinePricing(prod, { isAdmin: true })
          : { harga_satuan: 0 };
        const qty = Number(m.jumlah_perubahan) || 0;
        const unitVal = pricing.harga_satuan || 0;
        return {
          produk_id: m.produk_id,
          kode: prod?.kode || "",
          nama_produk: prod?.nama || m.produk_id,
          satuan: prod?.satuan || "pcs",
          qty,
          harga_netto: unitVal,
          subtotal: qty * unitVal,
          stok_sebelum: Number(m.stok_sebelum) || 0,
          stok_sesudah: Number(m.stok_sesudah) || 0,
        };
      });
      const cols = Number(query.paper) === 80 ? 48 : 32;
      const isCopy = query.copy === "true";
      const batchObj = {
        batch_id: params.batchId,
        toko_id: first.toko_id,
        waktu_kejadian: first.waktu_kejadian,
        pengguna: first.pengguna,
        catatan: first.catatan,
        total_toko: db.getStoreTotalStock(first.toko_id),
        items,
      };
      return sendJson(res, 200, {
        batch: batchObj,
        receipt: db.formatRestockReceipt(batchObj, cols, isCopy),
      });
    }

    // 11. Stock Out (F3 - Admin & User)
    if (method === "GET" && pathname === "/api/stock-outs") {
      const list = db.data.mutations.filter(
        (m) => m.jenis === "keluar" && (isAdmin || m.pengguna_id === user.id),
      );
      return sendJson(res, 200, {
        stockOuts: attachStoreMeta(list, db.data.stores, db.data.deletedStores),
      });
    }

    if (method === "POST" && pathname === "/api/stock-outs") {
      const body = await readJsonBody(req);
      const resOp = await executeStockOut(db, user, body);
      return sendJson(
        res,
        resOp.status,
        resOp.error
          ? {
              error: resOp.error,
              code: resOp.code,
              currentStock: resOp.currentStock,
            }
          : resOp.data,
      );
    }

    // 12. Sales Transactions & Thermal Receipts (F4 & F5)
    if (method === "GET" && pathname === "/api/transactions") {
      let list = isAdmin
        ? db.data.transactions
        : db.data.transactions.filter((t) => t.petugas_id === user.id);
      if (query.period === "1m") {
        const cutoffMs = getLastMonthCutoffMs();
        list = list.filter((t) =>
          isWithinLastMonth(t.waktu_kejadian || t.dibuat_pada, cutoffMs),
        );
      }
      if (query.toko_id && query.toko_id !== "all")
        list = list.filter((t) => t.toko_id === query.toko_id);
      if (query.status && query.status !== "all")
        list = list.filter((t) => t.status === query.status);
      if (query.setoran === "pending")
        list = list.filter((t) => !t.setoran_diterima);
      else if (query.setoran === "diterima")
        list = list.filter((t) => Boolean(t.setoran_diterima));
      return sendJson(res, 200, {
        transactions: attachStoreMeta(
          sortByReceiptDateDesc(list),
          db.data.stores,
          db.data.deletedStores,
        ),
      });
    }

    params = matchPath("/api/transactions/:id/verify-deposit", pathname);
    if (params && method === "PATCH") {
      const adm = requireAdmin(auth, db, `PATCH ${pathname}`);
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      const body = await readJsonBody(req);
      const resOp = await verifyDepositReceiptRecord(db, user, {
        list: db.data.transactions,
        tableName: "transaksi",
        entitas: "transaksi",
        notFoundMsg: "Transaksi tidak ditemukan.",
        id: params.id,
        body,
      });
      if (resOp.error)
        return sendJson(res, resOp.status, { error: resOp.error });
      return sendJson(res, 200, {
        transaction: attachStoreMeta(
          [resOp.data],
          db.data.stores,
          db.data.deletedStores,
        )[0],
      });
    }

    params = matchPath("/api/transactions/:id/receipt", pathname);
    if (params && method === "GET") {
      const tx = db.data.transactions.find((t) => t.id === params.id);
      if (!tx)
        return sendJson(res, 404, { error: "Transaksi tidak ditemukan." });
      if (!isAdmin && tx.petugas_id !== user.id) {
        return sendJson(res, 403, {
          error:
            "403 Forbidden: User hanya dapat mencetak ulang transaksi miliknya.",
        });
      }
      if (db.supabase?.isConnected())
        await db.supabase.syncSettingsFromRemote(db);
      const cols = Number(query.paper) === 80 ? 48 : 32;
      const isCopy = query.copy === "true";
      return sendJson(res, 200, {
        transaction: tx,
        receipt: db.formatReceipt(tx, cols, isCopy),
      });
    }

    params = matchPath("/api/transactions/:id", pathname);
    if (params && method === "GET") {
      const tx = db.data.transactions.find((t) => t.id === params.id);
      if (!tx)
        return sendJson(res, 404, { error: "Transaksi tidak ditemukan." });
      if (!isAdmin && tx.petugas_id !== user.id) {
        return sendJson(res, 403, {
          error: "403 Forbidden: User hanya dapat melihat transaksi miliknya.",
        });
      }
      return sendJson(res, 200, {
        transaction: attachStoreMeta(
          [tx],
          db.data.stores,
          db.data.deletedStores,
        )[0],
      });
    }

    if (method === "POST" && pathname === "/api/transactions") {
      const body = await readJsonBody(req);
      const resOp = await executeSaleTransaction(db, user, body, {
        allowOfflineConflict: false,
      });
      return sendJson(
        res,
        resOp.status,
        resOp.error ? { error: resOp.error, code: resOp.code } : resOp.data,
      );
    }

    // 12.5 Direct Manual Farmer Sales (Non-Stock, Buyer Info, Discount & Bonus Gratis)
    if (method === "GET" && pathname === "/api/manual-sales") {
      const all = db.data.manualSales || [];
      let list = isAdmin ? all : all.filter((m) => m.petugas_id === user.id);
      if (query.period === "1m") {
        const cutoffMs = getLastMonthCutoffMs();
        list = list.filter((m) =>
          isWithinLastMonth(m.waktu_kejadian || m.dibuat_pada, cutoffMs),
        );
      }
      if (query.setoran === "pending")
        list = list.filter((m) => !m.setoran_diterima);
      else if (query.setoran === "diterima")
        list = list.filter((m) => Boolean(m.setoran_diterima));
      return sendJson(res, 200, { manualSales: sortByReceiptDateDesc(list) });
    }

    if (method === "POST" && pathname === "/api/manual-sales") {
      const body = await readJsonBody(req);
      const resOp = await executeManualFarmerSale(db, user, body);
      return sendJson(
        res,
        resOp.status,
        resOp.error ? { error: resOp.error, code: resOp.code } : resOp.data,
      );
    }

    params = matchPath("/api/manual-sales/:id/verify-deposit", pathname);
    if (params && method === "PATCH") {
      const adm = requireAdmin(auth, db, `PATCH ${pathname}`);
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      const body = await readJsonBody(req);
      const resOp = await verifyDepositReceiptRecord(db, user, {
        list: db.data.manualSales || [],
        tableName: "penjualan_manual",
        entitas: "penjualan_manual",
        notFoundMsg: "Nota penjualan manual tidak ditemukan.",
        id: params.id,
        body,
      });
      if (resOp.error)
        return sendJson(res, resOp.status, { error: resOp.error });
      return sendJson(res, 200, { manualSale: resOp.data });
    }

    params = matchPath("/api/manual-sales/:id/receipt", pathname);
    if (params && method === "GET") {
      const sale = (db.data.manualSales || []).find((m) => m.id === params.id);
      if (!sale)
        return sendJson(res, 404, {
          error: "Nota penjualan manual tidak ditemukan.",
        });
      if (!isAdmin && sale.petugas_id !== user.id) {
        return sendJson(res, 403, {
          error:
            "403 Forbidden: User hanya dapat mencetak ulang penjualan miliknya.",
        });
      }
      if (db.supabase?.isConnected())
        await db.supabase.syncSettingsFromRemote(db);
      const cols = Number(query.paper) === 80 ? 48 : 32;
      const isCopy = query.copy === "true";
      return sendJson(res, 200, {
        manualSale: sale,
        receipt: db.formatManualSaleReceipt(sale, cols, isCopy),
      });
    }

    params = matchPath("/api/manual-sales/:id", pathname);
    if (params && method === "GET") {
      const sale = (db.data.manualSales || []).find((m) => m.id === params.id);
      if (!sale)
        return sendJson(res, 404, {
          error: "Nota penjualan manual tidak ditemukan.",
        });
      if (!isAdmin && sale.petugas_id !== user.id) {
        return sendJson(res, 403, {
          error: "403 Forbidden: User hanya dapat melihat penjualan miliknya.",
        });
      }
      return sendJson(res, 200, { manualSale: sale });
    }

    // 13. Offline Sync Batch & Admin Reconciliation (Section 6.3)
    if (method === "GET" && pathname === "/api/sync/queue") {
      const list = isAdmin
        ? db.data.offlineQueue
        : db.data.offlineQueue.filter((q) => q.petugas_id === user.id);
      return sendJson(res, 200, { queue: list });
    }

    if (method === "POST" && pathname === "/api/sync/batch") {
      const body = await readJsonBody(req);
      const ops = Array.isArray(body.operations) ? body.operations.slice() : [];
      // PRD 6.3: Process sequentially ordered by waktu_kejadian (validating timestamps safely)
      ops.sort((a, b) => {
        const ta = Date.parse(a?.waktu_kejadian || "");
        const tb = Date.parse(b?.waktu_kejadian || "");
        return (Number.isFinite(ta) ? ta : 0) - (Number.isFinite(tb) ? tb : 0);
      });

      const results = [];
      for (const op of ops) {
        if (op.type === "stock_out") {
          const r = await executeStockOut(db, user, op.payload || {});
          results.push({
            id: op.id,
            type: op.type,
            status: r.status,
            result: r.data || { error: r.error, code: r.code },
          });
        } else if (op.type === "sale") {
          const r = await executeSaleTransaction(db, user, op.payload || {}, {
            allowOfflineConflict: true,
          });
          results.push({
            id: op.id,
            type: op.type,
            status: r.status,
            result: r.data || { error: r.error, code: r.code },
          });
        }
      }
      return sendJson(res, 200, { processed: results.length, results });
    }

    params = matchPath("/api/sync/conflicts/:id/reconcile", pathname);
    if (params && method === "POST") {
      const adm = requireAdmin(
        auth,
        db,
        "POST /api/sync/conflicts/:id/reconcile",
      );
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      const item = db.data.offlineQueue.find((q) => q.id === params.id);
      if (!item)
        return sendJson(res, 404, { error: "Item konflik tidak ditemukan." });
      const body = await readJsonBody(req);
      const catatanRekon = String(body.catatan || "Direkonsiliasi Admin").slice(
        0,
        200,
      );
      if (db.supabase?.isConnected()) {
        const supRes = await db.supabase.reconcileConflict({
          ...item,
          catatan_rekonsiliasi: catatanRekon,
        });
        if (!supRes.ok) {
          return sendJson(res, 500, {
            error: "Gagal menyinkronkan rekonsiliasi konflik ke database.",
          });
        }
      }
      item.status = "berhasil";
      item.catatan_rekonsiliasi = catatanRekon;
      if (item.tx_id) {
        const tx = db.data.transactions.find((t) => t.id === item.tx_id);
        if (tx) tx.status = "selesai";
      }
      db.appendAudit({
        pengguna_id: user.id,
        pengguna: user.nama,
        aksi: "sinkronisasi.rekonsiliasi",
        entitas: "transaksi",
        entitas_id: item.tx_id || item.id,
        nilai_lama: { status: "konflik_stok" },
        nilai_baru: { status: "berhasil", catatan: item.catatan_rekonsiliasi },
        detail: `Admin merekonsiliasi konflik offline ${item.id}`,
      });
      db.save();
      broadcastEvent("conflict_reconciled", { id: item.id });
      return sendJson(res, 200, { queueItem: item });
    }

    // 14. Append-Only Mutations, Audit Logs, Integrity Check & Metrics (7.7-7.9, 8.1)
    if (method === "GET" && pathname === "/api/mutations") {
      const adm = requireAdmin(auth, db, "GET /api/mutations");
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      let list = db.data.mutations;
      if (query.jenis === "keluar_all") {
        list = list.filter((m) => m.jenis === "keluar" || m.jenis === "jual");
      } else if (query.jenis && query.jenis !== "all") {
        list = list.filter((m) => m.jenis === query.jenis);
      }
      if (query.toko_id && query.toko_id !== "all")
        list = list.filter((m) => m.toko_id === query.toko_id);
      if (query.produk_id && query.produk_id !== "all")
        list = list.filter((m) => m.produk_id === query.produk_id);
      if (query.tanggal) {
        list = list.filter(
          (m) =>
            String(m.waktu_kejadian || m.dibuat_pada || "").slice(0, 10) ===
            query.tanggal,
        );
      }
      const enriched = enrichMutations(list, db);
      let totalMasuk = 0;
      let totalKeluar = 0;
      let totalJual = 0;
      enriched.forEach((m) => {
        const delta = Number(m.jumlah_perubahan) || 0;
        if (m.jenis === "masuk" || delta > 0) totalMasuk += delta;
        else if (m.jenis === "jual") totalJual += Math.abs(delta);
        else totalKeluar += Math.abs(delta);
      });
      const totalOut = totalKeluar + totalJual;
      return sendJson(res, 200, {
        mutations: enriched,
        summary: {
          count: enriched.length,
          totalMasuk,
          totalKeluar,
          totalJual,
          totalOut,
          neto: totalMasuk - totalOut,
        },
      });
    }

    if (method === "GET" && pathname === "/api/audit-logs") {
      const adm = requireAdmin(auth, db, "GET /api/audit-logs");
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      let list = db.data.auditLogs;
      if (query.aksi && query.aksi !== "all")
        list = list.filter((a) => a.aksi.startsWith(query.aksi));
      return sendJson(res, 200, { auditLogs: list });
    }

    if (method === "POST" && pathname === "/api/admin/integrity-check") {
      const adm = requireAdmin(auth, db, "POST /api/admin/integrity-check");
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });

      let checkedPairs = 0;
      const discrepancies = [];
      db.data.stores.forEach((s) => {
        db.data.products.forEach((p) => {
          checkedPairs++;
          const stockQty = db.getStock(s.id, p.id);
          const ledgerSum = db.data.mutations
            .filter((m) => m.toko_id === s.id && m.produk_id === p.id)
            .reduce((sum, m) => sum + Number(m.jumlah_perubahan || 0), 0);
          if (stockQty < 0 || stockQty !== ledgerSum) {
            discrepancies.push({
              toko_id: s.id,
              toko: s.nama,
              produk_id: p.id,
              produk: p.nama,
              stok_jumlah: stockQty,
              ledger_sum: ledgerSum,
            });
          }
        });
      });

      const report = {
        checkedPairs,
        totalMutations: db.data.mutations.length,
        discrepancies,
        ok: discrepancies.length === 0,
        checkedAt: new Date().toISOString(),
      };
      db.appendAudit({
        pengguna_id: user.id,
        pengguna: user.nama,
        aksi: "integritas.audit",
        entitas: "stok",
        nilai_baru: {
          pasangan_diperiksa: checkedPairs,
          selisih: discrepancies.length,
        },
        detail: `Audit integritas: ${checkedPairs} pasangan diperiksa, ${discrepancies.length} selisih`,
      });
      db.save();
      return sendJson(res, 200, report);
    }

    // 14.5 Observability & Analytics Events (Section 6.5 - anonymized, no buyer PII)
    if (method === "POST" && pathname === "/api/analytics/events") {
      const body = await readJsonBody(req);
      const allowed = new Set([
        "tx_created",
        "print_success",
        "print_failed",
        "sync_pending",
      ]);
      if (!allowed.has(body.event)) {
        return sendJson(res, 400, {
          error: "Tipe event analitik tidak dikenal.",
        });
      }
      const rawTokoId =
        body.toko_id !== undefined && body.toko_id !== null
          ? String(body.toko_id).trim()
          : "";
      if (
        rawTokoId &&
        !db.data.stores.some((s) => s.id === rawTokoId) &&
        !(db.data.deletedStores || []).some((s) => s.id === rawTokoId)
      ) {
        return sendJson(res, 400, {
          error: "toko_id pada event analitik tidak dikenal.",
        });
      }
      const durRaw =
        body.duration_ms !== undefined &&
        body.duration_ms !== null &&
        body.duration_ms !== ""
          ? Number(body.duration_ms)
          : NaN;
      const paperNum = Number(body.paper_width);
      const ev = {
        id: uuid("evt"),
        event: body.event,
        role: user.peran,
        toko_id: rawTokoId || null,
        duration_ms:
          Number.isFinite(durRaw) && durRaw >= 0 ? Math.round(durRaw) : null,
        paper_width: paperNum === 58 || paperNum === 80 ? paperNum : null,
        waktu: new Date().toISOString(),
      };
      db.data.analyticsEvents.unshift(ev);
      if (db.data.analyticsEvents.length > 1000)
        db.data.analyticsEvents.length = 1000;
      db.save();
      if (db.supabase?.isConnected()) await db.supabase.appendAnalytics(ev);
      return sendJson(res, 201, { event: ev });
    }

    if (method === "GET" && pathname === "/api/admin/metrics") {
      const adm = requireAdmin(auth, db, "GET /api/admin/metrics");
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      const activeToko = db.data.stores.filter(
        (s) => s.aktif && s.tipe === "toko",
      );
      const adoptedToko = activeToko.filter(
        (s) =>
          db.data.transactions.some((t) => t.toko_id === s.id) ||
          db.data.mutations.some(
            (m) => m.toko_id === s.id && m.jenis !== "masuk",
          ),
      );
      const conflicts = db.data.offlineQueue.filter(
        (q) => q.status === "konflik_stok",
      ).length;
      const denied403 = db.data.auditLogs.filter(
        (a) => a.aksi === "akses.ditolak",
      ).length;

      const events = db.data.analyticsEvents || [];
      const printSuccesses = events.filter((e) => e.event === "print_success");
      const printFails = events.filter((e) => e.event === "print_failed");
      const totalPrints = printSuccesses.length + printFails.length;
      const printSuccessPct = totalPrints
        ? Math.round((printSuccesses.length / totalPrints) * 100)
        : null;

      const printDurations = printSuccesses
        .map((e) => e.duration_ms)
        .filter((d) => Number.isFinite(d))
        .sort((a, b) => a - b);
      const p95PrintMs = printDurations.length
        ? printDurations[
            Math.min(
              printDurations.length - 1,
              Math.floor(printDurations.length * 0.95),
            )
          ]
        : null;

      const txDurations = events
        .filter(
          (e) => e.event === "tx_created" && Number.isFinite(e.duration_ms),
        )
        .map((e) => e.duration_ms)
        .sort((a, b) => a - b);
      const medianTxSec = txDurations.length
        ? Math.round(txDurations[Math.floor(txDurations.length / 2)] / 1000)
        : null;

      const completedStoreTx = db.data.transactions.filter(
        (t) => t.status !== "konflik_stok",
      );
      const pendingStoreDeposits = completedStoreTx.filter(
        (t) => !t.setoran_diterima,
      );
      const verifiedStoreDeposits = completedStoreTx.filter((t) =>
        Boolean(t.setoran_diterima),
      );
      const allManualSales = db.data.manualSales || [];
      const pendingManualDeposits = allManualSales.filter(
        (m) => !m.setoran_diterima,
      );
      const verifiedManualDeposits = allManualSales.filter((m) =>
        Boolean(m.setoran_diterima),
      );
      const sumTotals = (arr) =>
        arr.reduce((acc, row) => acc + (Number(row.total) || 0), 0);

      return sendJson(res, 200, {
        activeTokoCount: activeToko.length,
        adoptedTokoCount: adoptedToko.length,
        adoptionPct: activeToko.length
          ? Math.round((adoptedToko.length / activeToko.length) * 100)
          : 100,
        conflicts,
        denied403,
        printSuccessPct,
        totalPrints,
        p95PrintMs,
        medianTxSec,
        pendingStoreDepositCount: pendingStoreDeposits.length,
        pendingStoreDepositAmount: sumTotals(pendingStoreDeposits),
        pendingManualDepositCount: pendingManualDeposits.length,
        pendingManualDepositAmount: sumTotals(pendingManualDeposits),
        verifiedDepositCount:
          verifiedStoreDeposits.length + verifiedManualDeposits.length,
        verifiedDepositAmount:
          sumTotals(verifiedStoreDeposits) + sumTotals(verifiedManualDeposits),
        storeCapacityPct: Math.round((db.data.stores.length / 200) * 100),
        productCapacityPct: Math.round((db.data.products.length / 2000) * 100),
      });
    }

    if (method === "POST" && pathname === "/api/admin/reset-demo") {
      const adm = requireAdmin(auth, db, "POST /api/admin/reset-demo");
      if (!adm.ok) return sendJson(res, adm.status, { error: adm.error });
      if (db.supabase?.isConnected()) {
        await db.supabase.hydrateDb(db);
      } else {
        db.reset();
      }
      broadcastEvent("demo_reset");
      return sendJson(res, 200, { ok: true });
    }

    return sendJson(res, 404, {
      error: `Endpoint ${method} ${pathname} tidak ditemukan.`,
    });
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) {
      console.error("[API Error]", method, pathname, err);
    }
    return sendJson(res, status, {
      error:
        status >= 500
          ? "Terjadi kesalahan internal pada server."
          : err.message || "Permintaan tidak valid.",
    });
  }
}

module.exports = { handleApiRequest };
