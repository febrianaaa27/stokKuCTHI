"use strict";

const net = require("net");
const tls = require("tls");

const SMTP_TIMEOUT_MS = 15000;

function stripHeaderBreaks(val) {
  return String(val ?? "")
    .replace(/[\r\n]+/g, " ")
    .trim();
}

function encodeMimeHeaderText(text) {
  const clean = stripHeaderBreaks(text);
  if (/^[\x20-\x7e]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, "utf8").toString("base64")}?=`;
}

function extractEmailAddress(raw) {
  const str = stripHeaderBreaks(raw);
  const angleMatch = str.match(/<([^<>\s]+@[^<>\s]+)>/);
  if (angleMatch) return angleMatch[1].trim().toLowerCase();
  return str.toLowerCase();
}

function getMailerConfig(env = process.env) {
  const resendApiKey = String(env.RESEND_API_KEY || "").trim();
  const smtpHost = String(env.SMTP_HOST || "").trim();
  const smtpPortRaw = Number(env.SMTP_PORT || 0);
  const smtpSecureRaw = String(env.SMTP_SECURE || "")
    .trim()
    .toLowerCase();
  const smtpSecure =
    smtpSecureRaw === "true" || smtpSecureRaw === "1" || smtpPortRaw === 465;
  const smtpPort =
    Number.isFinite(smtpPortRaw) && smtpPortRaw > 0
      ? smtpPortRaw
      : smtpSecure
        ? 465
        : 587;
  const smtpUser = String(env.SMTP_USER || "").trim();
  const smtpPass = String(env.SMTP_PASS || "").trim();
  const defaultFrom =
    smtpUser && smtpUser.includes("@")
      ? `StokKu Admin <${smtpUser}>`
      : "StokKu <noreply@stokku.local>";
  const from =
    stripHeaderBreaks(env.SMTP_FROM || env.EMAIL_FROM || "") || defaultFrom;

  return {
    resendApiKey,
    smtpHost,
    smtpPort,
    smtpSecure,
    smtpUser,
    smtpPass,
    from,
  };
}

function isEmailConfigured(env = process.env) {
  const cfg = getMailerConfig(env);
  if (cfg.resendApiKey) return true;
  return Boolean(cfg.smtpHost);
}

function wrapBase64(input) {
  const b64 = Buffer.from(String(input || ""), "utf8").toString("base64");
  return b64.replace(/.{1,76}/g, "$&\r\n").trimEnd();
}

function buildMimeMessage({ from, to, subject, text, html }) {
  const boundary = `=_StokKu_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const headers = [
    `From: ${stripHeaderBreaks(from)}`,
    `To: ${stripHeaderBreaks(to)}`,
    `Subject: ${encodeMimeHeaderText(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];

  const parts = [
    `--${boundary}`,
    'Content-Type: text/plain; charset="utf-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrapBase64(text || ""),
    `--${boundary}`,
    'Content-Type: text/html; charset="utf-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrapBase64(html || ""),
    `--${boundary}--`,
  ];

  return `${headers.join("\r\n")}\r\n\r\n${parts.join("\r\n")}`;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildPasswordResetOtpEmail({
  nama,
  username,
  peran,
  code,
  expiresMinutes = 15,
  businessName = "StokKu — CTHI",
}) {
  const isSales = peran === "user";
  const secretLabel = isSales ? "PIN Sales" : "Password Admin";
  const subject = `[StokKu] Kode Verifikasi Reset ${secretLabel}`;
  const safeName = escapeHtml(nama || username || "Pengguna");
  const safeUsername = escapeHtml(username || "-");
  const safeBiz = escapeHtml(businessName || "StokKu");
  const safeCode = escapeHtml(code);

  const text = [
    `Halo ${nama || username || "Pengguna"},`,
    "",
    `Kami menerima permintaan reset ${secretLabel} untuk akun StokKu Anda (${username}).`,
    "",
    `Kode Verifikasi OTP Anda: ${code}`,
    `Berlaku selama: ${expiresMinutes} menit`,
    "",
    `Masukkan kode verifikasi tersebut pada halaman Login untuk membuat ${secretLabel} baru.`,
    "Demi keamanan, jangan bagikan kode ini kepada siapa pun.",
    "Jika Anda tidak merasa meminta reset ini, abaikan email ini.",
    "",
    `-- ${businessName}`,
  ].join("\n");

  const html = `<!doctype html>
<html lang="id">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;">
    <div style="background:#0f172a;color:#ffffff;padding:20px 24px;">
      <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#94a3b8;">${safeBiz}</div>
      <h1 style="margin:6px 0 0;font-size:18px;font-weight:700;">Verifikasi Reset ${escapeHtml(secretLabel)}</h1>
    </div>
    <div style="padding:24px;">
      <p style="margin:0 0 12px;font-size:14px;line-height:1.55;">Halo <strong>${safeName}</strong>,</p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.55;color:#334155;">
        Gunakan kode verifikasi 6 digit berikut untuk mengatur ulang <strong>${escapeHtml(secretLabel)}</strong> akun
        <code style="background:#f1f5f9;padding:2px 6px;border-radius:4px;font-size:13px;">${safeUsername}</code>:
      </p>
      <div style="background:#f1f5f9;border:1px solid #cbd5e1;border-radius:10px;padding:16px;text-align:center;margin:0 0 18px;">
        <div style="font-size:32px;font-weight:800;letter-spacing:0.28em;color:#0f172a;font-family:'Courier New',monospace;">${safeCode}</div>
        <div style="margin-top:8px;font-size:12px;color:#475569;">Kode berlaku selama <strong>${expiresMinutes} menit</strong> dan hanya dapat dipakai 1 kali.</div>
      </div>
      <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
        Demi keamanan akun Anda, jangan bagikan kode ini kepada siapa pun termasuk pihak internal. Jika Anda tidak meminta reset ${escapeHtml(secretLabel)}, abaikan email ini.
      </p>
    </div>
  </div>
</body>
</html>`;

  return { subject, text, html };
}

class SmtpClientSession {
  constructor(socket) {
    this.socket = socket;
    this.buffer = "";
    this.pending = null;
    this._bindSocket(socket);
  }

  _bindSocket(sock) {
    this.socket = sock;
    this._onData = (chunk) => {
      this.buffer += chunk.toString("utf8");
      this._tryResolve();
    };
    this._onError = (err) => {
      if (this.pending) {
        const { reject } = this.pending;
        this.pending = null;
        reject(err);
      }
    };
    this._onClose = () => {
      if (this.pending) {
        const { reject } = this.pending;
        this.pending = null;
        reject(new Error("Koneksi SMTP terputus oleh server."));
      }
    };
    sock.on("data", this._onData);
    sock.on("error", this._onError);
    sock.on("close", this._onClose);
  }

  _unbindSocket(sock) {
    if (!sock) return;
    sock.off("data", this._onData);
    sock.off("error", this._onError);
    sock.off("close", this._onClose);
  }

  upgradeToTls(newSocket) {
    this._unbindSocket(this.socket);
    this.buffer = "";
    this._bindSocket(newSocket);
  }

  _tryResolve() {
    if (!this.pending) return;
    const lines = this.buffer.split(/\r?\n/);
    if (!this.buffer.endsWith("\n")) return;
    const nonEmpty = lines.slice(0, -1);
    if (!nonEmpty.length) return;
    const last = nonEmpty[nonEmpty.length - 1];
    if (/^\d{3}(?: |$)/.test(last)) {
      const code = Number(last.slice(0, 3));
      const { expectedCodes, resolve, reject } = this.pending;
      this.pending = null;
      this.buffer = "";
      if (expectedCodes.includes(code)) {
        resolve({ code, lines: nonEmpty });
      } else {
        reject(new Error(`SMTP error (${code}): ${nonEmpty.join(" | ")}`));
      }
    }
  }

  readResponse(expectedCodes) {
    return new Promise((resolve, reject) => {
      this.pending = { expectedCodes, resolve, reject };
      this._tryResolve();
    });
  }

  async command(line, expectedCodes) {
    if (!this.socket || this.socket.destroyed || this.socket.writableEnded) {
      throw new Error("Koneksi SMTP sudah tertutup.");
    }
    const p = this.readResponse(expectedCodes);
    this.socket.write(`${line}\r\n`);
    return p;
  }

  destroy() {
    this._unbindSocket(this.socket);
    try {
      this.socket.destroy();
    } catch (_) {}
  }
}

async function sendViaSmtp(cfg, { to, subject, text, html }) {
  const fromAddr = extractEmailAddress(cfg.from);
  const toAddr = extractEmailAddress(to);
  if (!toAddr || !toAddr.includes("@")) {
    throw new Error("Alamat email tujuan tidak valid.");
  }

  const timeoutMs = SMTP_TIMEOUT_MS;
  const socket = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      s.destroy();
      reject(new Error("Timeout koneksi ke server SMTP."));
    }, timeoutMs);

    const onConnect = () => {
      clearTimeout(timer);
      resolve(s);
    };
    const s = cfg.smtpSecure
      ? tls.connect(
          {
            host: cfg.smtpHost,
            port: cfg.smtpPort,
            servername: cfg.smtpHost,
          },
          onConnect,
        )
      : net.createConnection(
          { host: cfg.smtpHost, port: cfg.smtpPort },
          onConnect,
        );
    s.setTimeout(timeoutMs, () => {
      s.destroy(new Error("SMTP socket timeout."));
    });
    s.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

  const session = new SmtpClientSession(socket);
  try {
    await session.readResponse([220]);
    let ehloRes = await session.command("EHLO stokku.local", [250]);
    const caps = ehloRes.lines.join("\n").toUpperCase();

    if (!cfg.smtpSecure && caps.includes("STARTTLS")) {
      await session.command("STARTTLS", [220]);
      const tlsSocket = await new Promise((resolve, reject) => {
        const rawSock = session.socket;
        session._unbindSocket(rawSock);
        let settled = false;
        const ts = tls.connect(
          { socket: rawSock, servername: cfg.smtpHost },
          () => {
            if (settled) return;
            settled = true;
            ts.off("error", onHandshakeErr);
            ts.off("close", onHandshakeClose);
            resolve(ts);
          },
        );
        const onHandshakeErr = (err) => {
          if (settled) return;
          settled = true;
          ts.off("close", onHandshakeClose);
          try {
            ts.destroy();
          } catch (_) {}
          reject(err);
        };
        const onHandshakeClose = () => {
          if (settled) return;
          settled = true;
          ts.off("error", onHandshakeErr);
          reject(new Error("Koneksi SMTP STARTTLS terputus."));
        };
        ts.setTimeout(timeoutMs, () => {
          onHandshakeErr(new Error("SMTP TLS timeout."));
        });
        ts.once("error", onHandshakeErr);
        ts.once("close", onHandshakeClose);
      });
      session.upgradeToTls(tlsSocket);
      ehloRes = await session.command("EHLO stokku.local", [250]);
    }

    const activeCaps = ehloRes.lines.join("\n").toUpperCase();
    if (cfg.smtpUser || cfg.smtpPass) {
      if (/^250[ -]AUTH\b[^\r\n]*\bPLAIN\b/m.test(activeCaps)) {
        const token = Buffer.from(
          `\u0000${cfg.smtpUser}\u0000${cfg.smtpPass}`,
          "utf8",
        ).toString("base64");
        await session.command(`AUTH PLAIN ${token}`, [235]);
      } else {
        await session.command("AUTH LOGIN", [334]);
        await session.command(
          Buffer.from(cfg.smtpUser, "utf8").toString("base64"),
          [334],
        );
        await session.command(
          Buffer.from(cfg.smtpPass, "utf8").toString("base64"),
          [235],
        );
      }
    }

    await session.command(`MAIL FROM:<${fromAddr}>`, [250]);
    await session.command(`RCPT TO:<${toAddr}>`, [250, 251]);
    await session.command("DATA", [354]);
    const rawMime = buildMimeMessage({
      from: cfg.from,
      to: toAddr,
      subject,
      text,
      html,
    });
    const dotStuffed = rawMime.replace(/^\./gm, "..");
    const dataPromise = session.readResponse([250]);
    session.socket.write(`${dotStuffed}\r\n.\r\n`);
    await dataPromise;
    await session.command("QUIT", [221]).catch(() => {});
    return { ok: true, transport: "smtp", to: toAddr };
  } finally {
    session.destroy();
    if (!socket.destroyed) {
      try {
        socket.destroy();
      } catch (_) {}
    }
  }
}

async function sendViaResend(cfg, { to, subject, text, html }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SMTP_TIMEOUT_MS);
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: cfg.from,
        to: [extractEmailAddress(to)],
        subject: stripHeaderBreaks(subject),
        text,
        html,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(`Resend API error (${res.status}): ${detail}`);
    }
    const json = await res.json().catch(() => ({}));
    return {
      ok: true,
      transport: "resend",
      id: json?.id || null,
      to: extractEmailAddress(to),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function sendMail({ to, subject, text, html }, env = process.env) {
  const cfg = getMailerConfig(env);
  if (cfg.resendApiKey) {
    return sendViaResend(cfg, { to, subject, text, html });
  }
  if (cfg.smtpHost) {
    return sendViaSmtp(cfg, { to, subject, text, html });
  }
  throw new Error(
    "Konfigurasi email server (SMTP_HOST atau RESEND_API_KEY) belum diatur.",
  );
}

module.exports = {
  getMailerConfig,
  isEmailConfigured,
  buildPasswordResetOtpEmail,
  sendMail,
};
