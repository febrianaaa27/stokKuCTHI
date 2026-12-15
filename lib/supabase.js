"use strict";

const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");
const { createClient } = require("@supabase/supabase-js");

function loadEnvConfig() {
  const customEnvPath = path.join(__dirname, "..", "StokKuCTHI.env");
  const defaultEnvPath = path.join(__dirname, "..", ".env");
  if (fs.existsSync(customEnvPath)) {
    dotenv.config({ path: customEnvPath, quiet: true });
  }
  if (fs.existsSync(defaultEnvPath)) {
    dotenv.config({ path: defaultEnvPath, quiet: true });
  }
}

loadEnvConfig();

function normalizeSupabaseUrl(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  try {
    return new URL(trimmed).origin;
  } catch (_) {
    return trimmed;
  }
}

function getSupabaseConfig() {
  const url = normalizeSupabaseUrl(process.env.SUPABASE_URL);
  const serviceRoleKey = String(
    process.env.SUPABASE_SERVICE_ROLE_KEY || "",
  ).trim();
  return { url, serviceRoleKey };
}

function decodeJwtRole(token) {
  if (!token || !token.startsWith("eyJ")) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(
      Buffer.from(parts[1], "base64url").toString("utf8"),
    );
    return payload.role || null;
  } catch (_) {
    return null;
  }
}

function isLikelyValidSupabaseKey(key) {
  if (!key) return false;
  // Supabase service_role JWT (~200+ chars starting with eyJ) or sb_secret_ key (~30+ chars)
  return (
    (key.startsWith("eyJ") && key.length > 100) ||
    (key.startsWith("sb_secret_") && key.length > 25)
  );
}

function createSupabaseAdminClient() {
  const { url, serviceRoleKey } = getSupabaseConfig();
  if (!url || !serviceRoleKey) return null;
  return createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

async function verifySupabaseConnection() {
  const { url, serviceRoleKey } = getSupabaseConfig();
  if (!url || !serviceRoleKey) {
    return {
      ok: false,
      reason: "MISSING_ENV",
      message:
        "SUPABASE_URL atau SUPABASE_SERVICE_ROLE_KEY belum diatur di StokKuCTHI.env.",
    };
  }
  if (!isLikelyValidSupabaseKey(serviceRoleKey)) {
    return {
      ok: false,
      reason: "INVALID_KEY_FORMAT",
      message: `SUPABASE_SERVICE_ROLE_KEY di StokKuCTHI.env tampak bukan service_role key Supabase yang valid (panjang ${serviceRoleKey.length} karakter; seharusnya JWT eyJ... atau sb_secret_...).`,
    };
  }
  const jwtRole = decodeJwtRole(serviceRoleKey);
  if (jwtRole && jwtRole !== "service_role") {
    return {
      ok: false,
      reason: "WRONG_KEY_ROLE",
      message: `SUPABASE_SERVICE_ROLE_KEY di StokKuCTHI.env adalah key ber-peran '${jwtRole}' (anon/public), bukan 'service_role'. Gunakan key 'service_role' atau Secret key (sb_secret_...) dari Supabase Dashboard → Project Settings → API Keys.`,
    };
  }

  const client = createSupabaseAdminClient();
  const { error, status } = await client.from("pengguna").select("id").limit(1);
  if (status === 401 || status === 403) {
    return {
      ok: false,
      reason: "AUTH_FAILED",
      message: `Otentikasi Supabase gagal (HTTP ${status}): ${error?.message || "Invalid API key"}`,
    };
  }
  if (error && /relation .* does not exist|schema cache/i.test(error.message)) {
    return {
      ok: false,
      reason: "SCHEMA_NOT_APPLIED",
      message:
        "Koneksi Supabase berhasil, tetapi tabel PRD belum dimigrasi. Jalankan supabase/migrations/20261208000001_stokku_schema.sql dan supabase/seed.sql di Supabase SQL Editor.",
    };
  }
  if (error) {
    return { ok: false, reason: "QUERY_ERROR", message: error.message };
  }
  return { ok: true, client };
}

module.exports = {
  loadEnvConfig,
  getSupabaseConfig,
  isLikelyValidSupabaseKey,
  createSupabaseAdminClient,
  verifySupabaseConnection,
};
