"use strict";

const {
  verifySupabaseConnection,
  getSupabaseConfig,
} = require("../lib/supabase");

async function main() {
  const cfg = getSupabaseConfig();
  console.log("Checking Supabase configuration from StokKuCTHI.env...");
  console.log("SUPABASE_URL present:", Boolean(cfg.url));
  console.log(
    "SUPABASE_SERVICE_ROLE_KEY present:",
    Boolean(cfg.serviceRoleKey),
    `(length: ${cfg.serviceRoleKey.length})`,
  );

  const res = await verifySupabaseConnection();
  if (!res.ok) {
    console.log("Status:", res.reason);
    console.log("Detail:", res.message);
    process.exitCode = 1;
    return;
  }

  const { data: stores, error } = await res.client
    .from("toko")
    .select("id, nama, tipe, aktif");
  if (error) {
    console.error("Query error:", error.message);
    process.exitCode = 1;
    return;
  }
  console.log(`Connected! Found ${stores.length} stores in Supabase Postgres.`);
  const { data: diffs, error: rpcErr } = await res.client.rpc(
    "stokku_integrity_check",
  );
  if (!rpcErr) {
    console.log("Integrity check discrepancies:", diffs.length);
  }
}

main();
