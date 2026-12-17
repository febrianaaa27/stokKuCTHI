"use strict";

const crypto = require("crypto");
const {
  hashPassword,
  inferUserEmail,
  inferCapPresetKeyFromProduct,
} = require("./db");
const { verifySupabaseConnection } = require("./supabase");

// Deterministic UUID mapping between local demo IDs and supabase/seed.sql UUIDs
const LOCAL_TO_UUID = {
  "reg-pusat": "10000000-0000-4000-8000-000000000001",
  "reg-bdg": "10000000-0000-4000-8000-000000000002",
  "reg-jkt": "10000000-0000-4000-8000-000000000003",
  "usr-rina": "20000000-0000-4000-8000-000000000002",
  "usr-budi": "20000000-0000-4000-8000-000000000003",
  "usr-badar": "20000000-0000-4000-8000-000000000005",
  "store-gudang": "30000000-0000-4000-8000-000000000001",
  "store-sejahtera": "30000000-0000-4000-8000-000000000002",
  "store-makmur": "30000000-0000-4000-8000-000000000003",
  "store-lama": "30000000-0000-4000-8000-000000000004",
  "prod-pk": "40000000-0000-4000-8000-000000000001",
  "prod-m23-500": "40000000-0000-4000-8000-000000000002",
  "prod-m23-1l": "40000000-0000-4000-8000-000000000003",
  "prod-fixsya-250": "40000000-0000-4000-8000-000000000004",
  "prod-fixsya-500": "40000000-0000-4000-8000-000000000005",
  "prod-potassil": "40000000-0000-4000-8000-000000000006",
  "prod-kasil": "40000000-0000-4000-8000-000000000007",
  "prod-amino-plant": "40000000-0000-4000-8000-000000000008",
  "prod-trichoderma": "40000000-0000-4000-8000-000000000009",
  "prod-spp-500": "40000000-0000-4000-8000-000000000010",
  "prod-spp-1l": "40000000-0000-4000-8000-000000000011",
  "prod-amino-booster": "40000000-0000-4000-8000-000000000012",
};

function toUuid(id) {
  if (!id) return null;
  if (LOCAL_TO_UUID[id]) return LOCAL_TO_UUID[id];
  const uuidRegex =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (uuidRegex.test(id)) return id;
  // Strip prefix like "tx-<uuid>" or "store-<uuid>"
  const stripped = String(id).replace(/^[a-z]+-/, "");
  if (uuidRegex.test(stripped)) return stripped;
  // Deterministically derive an RFC-4122 v4-shaped UUID so non-UUID client IDs never drop to null in Postgres RPCs
  const hex = crypto.createHash("sha256").update(String(id)).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

class SupabaseAdapter {
  constructor() {
    this.client = null;
    this.status = {
      connected: false,
      reason: "NOT_INITIALIZED",
      message: "Belum diperiksa",
    };
  }

  async init() {
    const res = await verifySupabaseConnection();
    if (res.ok) {
      this.client = res.client;
      this.status = {
        connected: true,
        reason: "OK",
        message: "Terhubung ke Supabase PostgreSQL",
      };
    } else {
      this.client = null;
      this.status = {
        connected: false,
        reason: res.reason,
        message: res.message,
      };
    }
    return this.status;
  }

  isConnected() {
    return Boolean(this.client && this.status.connected);
  }

  async hydrateDb(db) {
    if (!this.isConnected()) return false;
    const c = this.client;

    const [
      regRes,
      cfgRes,
      usrRes,
      storeRes,
      prodRes,
      stokRes,
      txRes,
      itemRes,
      mutRes,
      audRes,
      qRes,
      evtRes,
    ] = await Promise.all([
      c.from("wilayah").select("*").order("nama"),
      c.from("pengaturan").select("*").eq("kunci", "global").maybeSingle(),
      c.from("pengguna").select("*").order("dibuat_pada"),
      c.from("toko").select("*").order("dibuat_pada"),
      c.from("produk").select("*").order("kode"),
      c.from("stok").select("*"),
      c
        .from("transaksi")
        .select("*")
        .order("waktu_kejadian", { ascending: false })
        .limit(5000),
      c.from("transaksi_item").select("*").limit(10000),
      c
        .from("mutasi_stok")
        .select("*")
        .order("dibuat_pada", { ascending: false })
        .order("stok_sesudah", { ascending: false })
        .limit(5000),
      c
        .from("log_audit")
        .select("*")
        .order("dibuat_pada", { ascending: false })
        .limit(300),
      c
        .from("antrean_sinkronisasi")
        .select("*")
        .order("waktu_kejadian", { ascending: false }),
      c
        .from("analitik_event")
        .select("*")
        .order("dibuat_pada", { ascending: false })
        .limit(500),
    ]);

    if (
      regRes.error ||
      usrRes.error ||
      storeRes.error ||
      prodRes.error ||
      stokRes.error ||
      txRes.error ||
      itemRes.error ||
      mutRes.error
    ) {
      throw new Error(
        "Gagal membaca tabel Supabase: " +
          (
            regRes.error ||
            usrRes.error ||
            storeRes.error ||
            prodRes.error ||
            stokRes.error ||
            txRes.error ||
            itemRes.error ||
            mutRes.error
          ).message,
      );
    }

    if (!usrRes.data?.length && !storeRes.data?.length) {
      throw new Error(
        "Database Supabase masih kosong (0 baris). Jalankan supabase/seed.sql terlebih dahulu.",
      );
    }

    const existingUserEmailById = new Map(
      (db.data.users || []).map((u) => [u.id, inferUserEmail(u)]),
    );

    const allUsers = (usrRes.data || []).map((u) => ({
      ...u,
      email: Object.hasOwn(u, "email")
        ? inferUserEmail(u)
        : inferUserEmail({
            ...u,
            email: existingUserEmailById.get(u.id) || null,
          }),
      password_hash:
        u.password_hash === "seed_pending_badar"
          ? hashPassword("admin123")
          : u.password_hash === "seed_pending_reset"
            ? hashPassword("1234")
            : u.password_hash,
    }));

    const isDeletedUserRow = (u) =>
      Boolean(
        u.dihapus_pada ||
        u.password_hash === "deleted_account" ||
        /__deleted_[0-9a-f-]{4,}$/i.test(u.username || ""),
      );
    const users = allUsers.filter((u) => !isDeletedUserRow(u));
    const deletedUsers = allUsers
      .filter((u) => isDeletedUserRow(u))
      .map((u) => ({
        ...u,
        username: String(u.username || "").replace(
          /__deleted_[0-9a-f-]{4,}$/i,
          "",
        ),
      }));

    const userNameById = new Map(allUsers.map((u) => [u.id, u.nama]));
    const userRoleById = new Map(allUsers.map((u) => [u.id, u.peran]));

    const stocks = {};
    for (const st of stokRes.data || []) {
      if (!stocks[st.toko_id]) stocks[st.toko_id] = {};
      stocks[st.toko_id][st.produk_id] = {
        jumlah: st.jumlah,
        versi: st.versi,
        diperbarui_pada: st.diperbarui_pada,
      };
    }

    const itemsByTx = new Map();
    for (const it of itemRes.data || []) {
      if (!itemsByTx.has(it.transaksi_id)) itemsByTx.set(it.transaksi_id, []);
      itemsByTx.get(it.transaksi_id).push(it);
    }

    const existingDiscById = new Map(
      (db.data.products || []).map((p) => [
        p.id,
        {
          diskon_perusahaan_persen: p.diskon_perusahaan_persen || 0,
          diskon_perusahaan_nominal: p.diskon_perusahaan_nominal || 0,
          grosir_min_qty: p.grosir_min_qty || 0,
          grosir_diskon_persen: p.grosir_diskon_persen || 0,
          grosir_diskon_nominal: p.grosir_diskon_nominal || 0,
          warna_tutup: p.warna_tutup || "",
        },
      ]),
    );

    db.data.regions = regRes.data || [];
    if (cfgRes.data?.nilai) db.data.settings = cfgRes.data.nilai;
    db.data.users = users;
    db.data.deletedUsers = deletedUsers;
    const allStores = storeRes.data || [];
    db.data.stores = allStores.filter(
      (s) => !s.dihapus_pada && s.header_nota !== "__STOKKU_DELETED__",
    );
    db.data.deletedStores = allStores
      .filter((s) =>
        Boolean(s.dihapus_pada || s.header_nota === "__STOKKU_DELETED__"),
      )
      .map((s) => ({
        ...s,
        nama:
          String(s.nama || "")
            .replace(/\s*\[Dihapus\s+[0-9a-f-]{4,}\]$/i, "")
            .trim() || s.nama,
      }));
    const settingsCapColors = cfgRes.data?.nilai?.productCapColors || {};
    db.data.products = (prodRes.data || []).map((p) => {
      const localDisc = existingDiscById.get(p.id) || {};
      const capOverride =
        p.warna_tutup ||
        settingsCapColors[p.id] ||
        settingsCapColors[toUuid(p.id)] ||
        localDisc.warna_tutup ||
        inferCapPresetKeyFromProduct(p) ||
        "";
      return {
        ...p,
        warna_tutup: capOverride,
        diskon_perusahaan_persen:
          p.diskon_perusahaan_persen ?? localDisc.diskon_perusahaan_persen ?? 0,
        diskon_perusahaan_nominal:
          p.diskon_perusahaan_nominal ??
          localDisc.diskon_perusahaan_nominal ??
          0,
        grosir_min_qty: p.grosir_min_qty ?? localDisc.grosir_min_qty ?? 0,
        grosir_diskon_persen:
          p.grosir_diskon_persen ?? localDisc.grosir_diskon_persen ?? 0,
        grosir_diskon_nominal:
          p.grosir_diskon_nominal ?? localDisc.grosir_diskon_nominal ?? 0,
      };
    });
    db.data.stocks = stocks;
    db.data.transactions = (txRes.data || []).map((t) => ({
      ...t,
      petugas: userNameById.get(t.petugas_id) || "Petugas",
      petugas_role: userRoleById.get(t.petugas_id) || "user",
      setoran_diterima: Boolean(t.setoran_diterima),
      setoran_diterima_pada: t.setoran_diterima_pada || null,
      setoran_diterima_oleh_id: t.setoran_diterima_oleh_id || null,
      setoran_diterima_oleh:
        t.setoran_diterima_oleh ||
        (t.setoran_diterima_oleh_id
          ? userNameById.get(t.setoran_diterima_oleh_id) || "Admin"
          : null),
      catatan_setoran: String(t.catatan_setoran || ""),
      items: itemsByTx.get(t.id) || [],
    }));
    db.data.mutations = (mutRes.data || []).map((m) => ({
      ...m,
      pengguna: userNameById.get(m.pengguna_id) || "Petugas",
    }));
    db.data.auditLogs = (audRes.data || []).map((a) => ({
      ...a,
      pengguna: a.pengguna_nama || userNameById.get(a.pengguna_id) || "System",
      waktu: a.dibuat_pada,
    }));
    db.data.offlineQueue = qRes.data || [];
    db.data.analyticsEvents = evtRes.data || [];

    try {
      const [manRes, manItemRes] = await Promise.all([
        c
          .from("penjualan_manual")
          .select("*")
          .order("waktu_kejadian", { ascending: false })
          .limit(2000),
        c.from("penjualan_manual_item").select("*").limit(10000),
      ]);
      if (!manRes.error && !manItemRes.error && Array.isArray(manRes.data)) {
        const manItemsById = new Map();
        (manItemRes.data || []).forEach((it) => {
          if (!manItemsById.has(it.penjualan_id))
            manItemsById.set(it.penjualan_id, []);
          manItemsById.get(it.penjualan_id).push(it);
        });
        db.data.manualSales = manRes.data.map((m) => ({
          ...m,
          petugas: userNameById.get(m.petugas_id) || "Petugas",
          petugas_role: userRoleById.get(m.petugas_id) || "user",
          setoran_diterima: Boolean(m.setoran_diterima),
          setoran_diterima_pada: m.setoran_diterima_pada || null,
          setoran_diterima_oleh_id: m.setoran_diterima_oleh_id || null,
          setoran_diterima_oleh:
            m.setoran_diterima_oleh ||
            (m.setoran_diterima_oleh_id
              ? userNameById.get(m.setoran_diterima_oleh_id) || "Admin"
              : null),
          catatan_setoran: String(m.catatan_setoran || ""),
          items: manItemsById.get(m.id) || [],
        }));
      }
    } catch (_) {}

    const extractSeq = (rows) =>
      (rows || []).reduce((max, row) => {
        const m = String(row?.nomor_nota || "").match(/-(\d{1,8})$/);
        const n = m ? Number(m[1]) : 0;
        return Number.isFinite(n) && n > max ? n : max;
      }, 0);
    db.data.receiptSeq = Math.max(
      Number(db.data.receiptSeq) || 1,
      extractSeq(db.data.transactions) + 1,
    );
    db.data.manualReceiptSeq = Math.max(
      Number(db.data.manualReceiptSeq) || 1,
      extractSeq(db.data.manualSales) + 1,
    );

    db.save();
    return true;
  }

  async syncSafe(label, fn) {
    if (!this.isConnected()) return { ok: true };
    try {
      const res = await fn(this.client);
      if (res?.error) {
        console.error(`[SupabaseSync:${label}]`, res.error.message);
        return { ok: false, error: res.error.message, code: res.error.code };
      }
      return { ok: true, data: res?.data };
    } catch (err) {
      console.error(`[SupabaseSync:${label}]`, err.message);
      return { ok: false, error: err.message };
    }
  }

  async upsertRegion(region) {
    return this.syncSafe("upsertRegion", (c) =>
      c.from("wilayah").upsert({
        id: toUuid(region.id) || region.id,
        nama: region.nama,
        aktif: region.aktif,
      }),
    );
  }

  async deleteRegion(regionId) {
    return this.syncSafe("deleteRegion", (c) =>
      c
        .from("wilayah")
        .delete()
        .eq("id", toUuid(regionId) || regionId),
    );
  }

  async deleteStore(
    storeId,
    {
      hasHistory = false,
      deletedAt = new Date().toISOString(),
      originalName = "",
    } = {},
  ) {
    const id = toUuid(storeId) || storeId;
    if (!hasHistory) {
      await this.syncSafe("nullifyStoreAnalytics", (c) =>
        c.from("analitik_event").update({ toko_id: null }).eq("toko_id", id),
      );
      const stockRes = await this.syncSafe("deleteStoreStocks", (c) =>
        c.from("stok").delete().eq("toko_id", id),
      );
      if (!stockRes.ok) return stockRes;
      return this.syncSafe("deleteStore", (c) =>
        c.from("toko").delete().eq("id", id),
      );
    }

    const softRes = await this.syncSafe("softDeleteStore", (c) =>
      c
        .from("toko")
        .update({
          aktif: false,
          dihapus_pada: deletedAt,
          diperbarui_pada: deletedAt,
        })
        .eq("id", id),
    );
    if (softRes.ok) return softRes;
    if (
      /column .* does not exist|schema cache|dihapus_pada/i.test(
        softRes.error || "",
      )
    ) {
      const markerName = `${originalName || id} [Dihapus ${String(id).slice(0, 6)}]`;
      return this.syncSafe("softDeleteStoreFallback", (c) =>
        c
          .from("toko")
          .update({
            aktif: false,
            nama: markerName,
            header_nota: "__STOKKU_DELETED__",
            diperbarui_pada: deletedAt,
          })
          .eq("id", id),
      );
    }
    return softRes;
  }

  async withdrawStoreStock({
    stockUpdates = [],
    previousStocks = [],
    mutations = [],
    auditEntry = null,
  }) {
    if (stockUpdates.length) {
      const stockRows = stockUpdates.map((st) => ({
        toko_id: toUuid(st.toko_id) || st.toko_id,
        produk_id: toUuid(st.produk_id) || st.produk_id,
        jumlah: st.jumlah,
        versi: st.versi,
        diperbarui_pada: st.diperbarui_pada,
      }));
      const stRes = await this.syncSafe("withdrawStockRows", (c) =>
        c.from("stok").upsert(stockRows, { onConflict: "toko_id,produk_id" }),
      );
      if (!stRes.ok) return stRes;
    }
    if (mutations.length) {
      const mutRows = mutations.map((m) => ({
        id: toUuid(m.id) || m.id,
        toko_id: toUuid(m.toko_id) || m.toko_id,
        produk_id: toUuid(m.produk_id) || m.produk_id,
        jenis: m.jenis,
        jumlah_perubahan: m.jumlah_perubahan,
        stok_sebelum: m.stok_sebelum,
        stok_sesudah: m.stok_sesudah,
        batch_id: m.batch_id ? toUuid(m.batch_id) || m.batch_id : null,
        transaksi_id: null,
        pengguna_id: toUuid(m.pengguna_id) || m.pengguna_id,
        catatan: m.catatan || "",
        waktu_kejadian: m.waktu_kejadian,
        dibuat_pada: m.dibuat_pada,
      }));
      const mutRes = await this.syncSafe("withdrawMutations", (c) =>
        c.from("mutasi_stok").insert(mutRows),
      );
      if (!mutRes.ok) {
        if (previousStocks.length) {
          const rollbackRows = previousStocks.map((st) => ({
            toko_id: toUuid(st.toko_id) || st.toko_id,
            produk_id: toUuid(st.produk_id) || st.produk_id,
            jumlah: st.jumlah,
            versi: st.versi,
            diperbarui_pada: st.diperbarui_pada,
          }));
          await this.syncSafe("withdrawStockRollback", (c) =>
            c
              .from("stok")
              .upsert(rollbackRows, { onConflict: "toko_id,produk_id" }),
          );
        }
        return mutRes;
      }
    }
    if (auditEntry) {
      await this.appendAudit(auditEntry);
    }
    return { ok: true };
  }

  async upsertStore(store, products = []) {
    const storeRes = await this.syncSafe("upsertStore", (c) =>
      c.from("toko").upsert({
        id: toUuid(store.id) || store.id,
        nama: store.nama,
        tipe: store.tipe,
        alamat: store.alamat,
        nama_pic: store.nama_pic,
        kontak_pic: store.kontak_pic,
        wilayah_id: toUuid(store.wilayah_id) || store.wilayah_id,
        zona_waktu: store.zona_waktu,
        header_nota: store.header_nota || "",
        versi: store.versi || 1,
        aktif: store.aktif,
        diperbarui_pada: store.diperbarui_pada || new Date().toISOString(),
      }),
    );
    if (!storeRes.ok) return storeRes;
    if (products.length) {
      const rows = products.map((p) => ({
        toko_id: toUuid(store.id) || store.id,
        produk_id: toUuid(p.id) || p.id,
        jumlah: 0,
        versi: 1,
      }));
      await this.syncSafe("initStoreStocks", (c) =>
        c.from("stok").upsert(rows, {
          onConflict: "toko_id,produk_id",
          ignoreDuplicates: true,
        }),
      );
    }
    return storeRes;
  }

  async upsertProduct(prod, stores = []) {
    const baseRow = {
      id: toUuid(prod.id) || prod.id,
      kode: prod.kode,
      nama: prod.nama,
      satuan: prod.satuan,
      harga_jual: prod.harga_jual,
      aktif: prod.aktif,
      diperbarui_pada: prod.diperbarui_pada || new Date().toISOString(),
    };
    const discountRow = {
      ...baseRow,
      diskon_perusahaan_persen: prod.diskon_perusahaan_persen || 0,
      diskon_perusahaan_nominal: prod.diskon_perusahaan_nominal || 0,
      grosir_min_qty: prod.grosir_min_qty || 0,
      grosir_diskon_persen: prod.grosir_diskon_persen || 0,
      grosir_diskon_nominal: prod.grosir_diskon_nominal || 0,
    };
    const fullRow = {
      ...discountRow,
      warna_tutup: prod.warna_tutup || null,
    };
    let res = await this.syncSafe("upsertProduct", (c) =>
      c.from("produk").upsert(fullRow),
    );
    if (!res.ok && /warna_tutup/i.test(res.error || "")) {
      res = await this.syncSafe("upsertProductNoCapCol", (c) =>
        c.from("produk").upsert(discountRow),
      );
    }
    if (
      !res.ok &&
      /column .* does not exist|schema cache|diskon_perusahaan_persen|grosir_/i.test(
        res.error || "",
      )
    ) {
      res = await this.syncSafe("upsertProductFallback", (c) =>
        c.from("produk").upsert(baseRow),
      );
    }
    if (!res.ok) return res;
    if (stores.length) {
      const rows = stores.map((s) => ({
        toko_id: toUuid(s.id) || s.id,
        produk_id: toUuid(prod.id) || prod.id,
        jumlah: 0,
        versi: 1,
      }));
      await this.syncSafe("initProductStocks", (c) =>
        c.from("stok").upsert(rows, {
          onConflict: "toko_id,produk_id",
          ignoreDuplicates: true,
        }),
      );
    }
    return res;
  }

  async upsertUser(u) {
    const id = toUuid(u.id) || u.id;
    const basePayload = {
      id,
      nama: u.nama,
      username: u.username,
      password_hash: u.password_hash,
      peran: u.peran,
      aktif: u.aktif,
      token_version: u.token_version || 1,
      diperbarui_pada: u.diperbarui_pada || new Date().toISOString(),
    };
    const res = await this.syncSafe("upsertUser", (c) =>
      c.from("pengguna").upsert({
        ...basePayload,
        email: inferUserEmail(u),
      }),
    );
    if (
      !res.ok &&
      /column .*email.* does not exist|schema cache|'email'/i.test(
        res.error || "",
      )
    ) {
      return this.syncSafe("upsertUserFallbackNoEmail", (c) =>
        c.from("pengguna").upsert(basePayload),
      );
    }
    return res;
  }

  async deleteUser(
    userId,
    {
      hasHistory = false,
      deletedAt = new Date().toISOString(),
      originalUsername = "",
      nextTokenVersion = 2,
    } = {},
  ) {
    const id = toUuid(userId) || userId;
    if (!hasHistory) {
      await this.syncSafe("nullifyAuditUser", (c) =>
        c.from("log_audit").update({ pengguna_id: null }).eq("pengguna_id", id),
      );
      await this.syncSafe("nullifyQueueUser", (c) =>
        c
          .from("antrean_sinkronisasi")
          .update({ petugas_id: null })
          .eq("petugas_id", id),
      );
      return this.syncSafe("deleteUser", (c) =>
        c.from("pengguna").delete().eq("id", id),
      );
    }

    const softRes = await this.syncSafe("softDeleteUser", (c) =>
      c
        .from("pengguna")
        .update({
          aktif: false,
          token_version: nextTokenVersion,
          dihapus_pada: deletedAt,
          diperbarui_pada: deletedAt,
        })
        .eq("id", id),
    );
    if (softRes.ok) return softRes;
    if (
      /column .* does not exist|schema cache|dihapus_pada/i.test(
        softRes.error || "",
      )
    ) {
      const markerUsername = `${originalUsername || id}__deleted_${String(id).slice(0, 6)}`;
      return this.syncSafe("softDeleteUserFallback", (c) =>
        c
          .from("pengguna")
          .update({
            aktif: false,
            token_version: nextTokenVersion,
            username: markerUsername,
            password_hash: "deleted_account",
            diperbarui_pada: deletedAt,
          })
          .eq("id", id),
      );
    }
    return softRes;
  }

  _normalizeSyncedUser(db, row) {
    if (
      !row ||
      row.dihapus_pada ||
      row.password_hash === "deleted_account" ||
      /__deleted_[0-9a-f-]{4,}$/i.test(row.username || "")
    ) {
      if (row?.id && Array.isArray(db.data.users)) {
        const prevLen = db.data.users.length;
        db.data.users = db.data.users.filter((u) => u.id !== row.id);
        if (db.data.users.length !== prevLen) db.save();
      }
      return null;
    }
    const existingLocal = db.data.users.find(
      (u) =>
        u.id === row.id ||
        u.username.toLowerCase() === String(row.username || "").toLowerCase(),
    );
    const normalized = {
      ...row,
      email: Object.hasOwn(row, "email")
        ? inferUserEmail(row)
        : inferUserEmail({ ...row, email: existingLocal?.email || null }),
      password_hash:
        row.password_hash === "seed_pending_badar"
          ? hashPassword("admin123")
          : row.password_hash === "seed_pending_reset"
            ? hashPassword("1234")
            : row.password_hash,
    };
    const idx = db.data.users.findIndex(
      (u) =>
        u.id === normalized.id ||
        u.username.toLowerCase() === normalized.username.toLowerCase(),
    );
    if (
      idx < 0 ||
      new Date(normalized.diperbarui_pada || 0) >=
        new Date(db.data.users[idx].diperbarui_pada || 0)
    ) {
      if (idx >= 0) db.data.users[idx] = normalized;
      else db.data.users.push(normalized);
      db.save();
    }
    return normalized;
  }

  async syncUserById(db, userId) {
    if (!this.isConnected() || !userId) return null;
    const id = toUuid(userId) || userId;
    const res = await this.syncSafe("syncUserById", (c) =>
      c.from("pengguna").select("*").eq("id", id).maybeSingle(),
    );
    if (!res.ok || !res.data) return null;
    return this._normalizeSyncedUser(db, res.data);
  }

  async syncUserByUsername(db, username) {
    const clean = String(username || "")
      .trim()
      .toLowerCase();
    if (!this.isConnected() || !clean) return null;
    let res = await this.syncSafe("syncUserByUsername", (c) =>
      c
        .from("pengguna")
        .select("*")
        .ilike("username", clean)
        .is("dihapus_pada", null)
        .limit(1)
        .maybeSingle(),
    );
    if (
      !res.ok &&
      /column .*dihapus_pada.* does not exist|schema cache/i.test(
        res.error || "",
      )
    ) {
      res = await this.syncSafe("syncUserByUsernameFallback", (c) =>
        c
          .from("pengguna")
          .select("*")
          .ilike("username", clean)
          .order("dibuat_pada", { ascending: false })
          .limit(1)
          .maybeSingle(),
      );
    }
    if (!res.ok || !res.data) return null;
    const synced = this._normalizeSyncedUser(db, res.data);
    return synced
      ? db.data.users.find((u) => u.id === synced.id) || synced
      : null;
  }

  async syncUserByEmail(db, email) {
    const clean = String(email || "")
      .trim()
      .toLowerCase();
    if (!this.isConnected() || !clean) return null;
    let res = await this.syncSafe("syncUserByEmail", (c) =>
      c
        .from("pengguna")
        .select("*")
        .ilike("email", clean)
        .is("dihapus_pada", null)
        .limit(1)
        .maybeSingle(),
    );
    if (
      !res.ok &&
      /column .*dihapus_pada.* does not exist|schema cache/i.test(
        res.error || "",
      )
    ) {
      res = await this.syncSafe("syncUserByEmailNoDel", (c) =>
        c
          .from("pengguna")
          .select("*")
          .ilike("email", clean)
          .order("dibuat_pada", { ascending: false })
          .limit(1)
          .maybeSingle(),
      );
    }
    if (
      (!res.ok &&
        /column .*email.* does not exist|schema cache|'email'/i.test(
          res.error || "",
        )) ||
      (res.ok && !res.data)
    ) {
      let unameRes = await this.syncSafe("syncUserByEmailFallback", (c) =>
        c
          .from("pengguna")
          .select("*")
          .ilike("username", clean)
          .is("dihapus_pada", null)
          .limit(1)
          .maybeSingle(),
      );
      if (
        !unameRes.ok &&
        /column .*dihapus_pada.* does not exist|schema cache/i.test(
          unameRes.error || "",
        )
      ) {
        unameRes = await this.syncSafe("syncUserByEmailFallbackNoDel", (c) =>
          c
            .from("pengguna")
            .select("*")
            .ilike("username", clean)
            .order("dibuat_pada", { ascending: false })
            .limit(1)
            .maybeSingle(),
        );
      }
      if (unameRes.ok && unameRes.data) res = unameRes;
    }
    if (!res.ok || !res.data) return null;
    const synced = this._normalizeSyncedUser(db, res.data);
    return synced
      ? db.data.users.find((u) => u.id === synced.id) || synced
      : null;
  }

  async upsertResetToken(tokenEntry) {
    if (!this.isConnected() || !tokenEntry) return { ok: true };
    try {
      const uid = toUuid(tokenEntry.user_id) || tokenEntry.user_id;
      const nowIso = new Date().toISOString();
      await this.client
        .from("reset_password_tokens")
        .update({ used_at: nowIso })
        .eq("pengguna_id", uid)
        .is("used_at", null);
      const res = await this.client.from("reset_password_tokens").insert({
        id: toUuid(tokenEntry.id) || tokenEntry.id,
        pengguna_id: uid,
        email: tokenEntry.email,
        peran: tokenEntry.peran,
        salt: tokenEntry.salt,
        otp_hash: tokenEntry.otp_hash,
        attempts: tokenEntry.attempts || 0,
        expires_at: tokenEntry.kadaluwarsa_pada,
        used_at: null,
        dibuat_pada: tokenEntry.dibuat_pada || nowIso,
      });
      if (res.error) {
        if (
          /does not exist|schema cache|PGRST205/i.test(res.error.message || "")
        ) {
          return { ok: true, skippedMissingTable: true };
        }
        return { ok: false, error: res.error.message };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  async getActiveResetToken(email, scopeRole = null) {
    if (!this.isConnected() || !email) return { ok: true, token: null };
    try {
      const clean = String(email).trim().toLowerCase();
      let q = this.client
        .from("reset_password_tokens")
        .select("*")
        .ilike("email", clean)
        .is("used_at", null)
        .gt("expires_at", new Date().toISOString())
        .order("dibuat_pada", { ascending: false })
        .limit(1);
      if (scopeRole) q = q.eq("peran", scopeRole);
      const res = await q.maybeSingle();
      if (res.error) {
        if (
          /does not exist|schema cache|PGRST205/i.test(res.error.message || "")
        ) {
          return { ok: true, skippedMissingTable: true, token: null };
        }
        return { ok: false, error: res.error.message, token: null };
      }
      if (!res.data) return { ok: true, token: null };
      return {
        ok: true,
        token: {
          id: res.data.id,
          user_id: res.data.pengguna_id,
          email: String(res.data.email || "").toLowerCase(),
          peran: res.data.peran,
          salt: res.data.salt,
          otp_hash: res.data.otp_hash,
          attempts: Number(res.data.attempts) || 0,
          dibuat_pada: res.data.dibuat_pada,
          kadaluwarsa_pada: res.data.expires_at,
          _remote: true,
        },
      };
    } catch (err) {
      return { ok: false, error: err.message, token: null };
    }
  }

  async updateResetTokenAttempt(tokenId, { attempts, usedAt = null }) {
    if (!this.isConnected() || !tokenId) return { ok: true };
    try {
      const id = toUuid(tokenId) || tokenId;
      const patch = { attempts: Number(attempts) || 0 };
      if (usedAt) patch.used_at = usedAt;
      const res = await this.client
        .from("reset_password_tokens")
        .update(patch)
        .eq("id", id);
      if (
        res.error &&
        !/does not exist|schema cache|PGRST205/i.test(res.error.message || "")
      ) {
        return { ok: false, error: res.error.message };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  async deleteResetToken(tokenId) {
    if (!this.isConnected() || !tokenId) return { ok: true };
    try {
      await this.client
        .from("reset_password_tokens")
        .delete()
        .eq("id", toUuid(tokenId) || tokenId);
      return { ok: true };
    } catch (_) {
      return { ok: true };
    }
  }

  async markResetTokensUsedForUser(userId) {
    if (!this.isConnected() || !userId) return { ok: true };
    try {
      await this.client
        .from("reset_password_tokens")
        .update({ used_at: new Date().toISOString() })
        .eq("pengguna_id", toUuid(userId) || userId)
        .is("used_at", null);
      return { ok: true };
    } catch (_) {
      return { ok: true };
    }
  }

  async syncSettingsFromRemote(db) {
    if (!this.isConnected()) return false;
    const now = Date.now();
    if (this._lastSettingsSyncAt && now - this._lastSettingsSyncAt < 3000)
      return false;
    this._lastSettingsSyncAt = now;
    const res = await this.syncSafe("syncSettings", (c) =>
      c.from("pengaturan").select("nilai").eq("kunci", "global").maybeSingle(),
    );
    if (res.ok && res.data?.nilai) {
      const next = res.data.nilai;
      if (JSON.stringify(db.data.settings) !== JSON.stringify(next)) {
        db.data.settings = next;
        db.save();
        return true;
      }
    }
    return false;
  }

  async saveSettings(settings) {
    return this.syncSafe("saveSettings", (c) =>
      c.from("pengaturan").upsert({
        kunci: "global",
        nilai: settings,
        diperbarui_pada: new Date().toISOString(),
      }),
    );
  }

  async callRestockRpc({
    batch_id,
    toko_id,
    pengguna_id,
    items,
    catatan,
    waktu,
  }) {
    return this.syncSafe("restockRpc", (c) =>
      c.rpc("stokku_restock_batch", {
        p_batch_id: toUuid(batch_id),
        p_toko_id: toUuid(toko_id),
        p_pengguna_id: toUuid(pengguna_id),
        p_items: items.map((i) => ({
          produk_id: toUuid(i.produk_id),
          qty: i.qty,
        })),
        p_catatan: catatan,
        p_waktu: waktu,
      }),
    );
  }

  async callStockOutRpc({
    toko_id,
    produk_id,
    pengguna_id,
    qty,
    catatan,
    expected_versi,
    waktu,
  }) {
    return this.syncSafe("stockOutRpc", (c) =>
      c.rpc("stokku_stock_out", {
        p_toko_id: toUuid(toko_id),
        p_produk_id: toUuid(produk_id),
        p_pengguna_id: toUuid(pengguna_id),
        p_qty: qty,
        p_catatan: catatan,
        p_expected_versi: expected_versi,
        p_waktu: waktu,
      }),
    );
  }

  async callRecordSaleRpc({
    tx_id,
    nomor_nota,
    toko_id,
    petugas_id,
    nama_pembeli,
    items,
    waktu,
    allow_offline_conflict,
  }) {
    return this.syncSafe("recordSaleRpc", (c) =>
      c.rpc("stokku_record_sale", {
        p_tx_id: toUuid(tx_id),
        p_nomor_nota: nomor_nota,
        p_toko_id: toUuid(toko_id),
        p_petugas_id: toUuid(petugas_id),
        p_nama_pembeli: nama_pembeli,
        p_items: items.map((i) => ({
          produk_id: toUuid(i.produk_id),
          qty: i.qty,
          pakai_diskon_perusahaan: i.pakai_diskon_perusahaan !== false,
          diskon_manual_persen: i.diskon_manual_persen ?? null,
          diskon_manual_nominal: i.diskon_manual_nominal ?? null,
          harga_khusus: i.harga_khusus || null,
        })),
        p_waktu: waktu,
        p_allow_offline_conflict: allow_offline_conflict,
      }),
    );
  }

  async appendAudit(entry) {
    return this.syncSafe("appendAudit", (c) =>
      c.from("log_audit").insert({
        pengguna_id: toUuid(entry.pengguna_id),
        pengguna_nama: entry.pengguna || "",
        aksi: entry.aksi,
        entitas: entry.entitas,
        entitas_id: entry.entitas_id ? String(entry.entitas_id) : null,
        nilai_lama: entry.nilai_lama,
        nilai_baru: entry.nilai_baru,
        detail: entry.detail || "",
      }),
    );
  }

  async appendAnalytics(ev) {
    return this.syncSafe("appendAnalytics", (c) =>
      c.from("analitik_event").insert({
        event: ev.event,
        role: ev.role,
        toko_id: toUuid(ev.toko_id),
        duration_ms: ev.duration_ms,
        paper_width: ev.paper_width,
      }),
    );
  }

  async insertManualSale(sale) {
    if (!this.isConnected()) return { ok: true };
    try {
      const baseRow = {
        id: toUuid(sale.id) || sale.id,
        nomor_nota: sale.nomor_nota,
        petugas_id: toUuid(sale.petugas_id) || sale.petugas_id,
        nama_pembeli: sale.nama_pembeli,
        alamat_pembeli: sale.alamat_pembeli,
        telepon_pembeli: sale.telepon_pembeli,
        catatan: sale.catatan || "",
        subtotal_normal: sale.subtotal_normal,
        diskon_item: sale.diskon_item || 0,
        diskon_nota_tipe: sale.diskon_nota_tipe || "none",
        diskon_nota_nilai: sale.diskon_nota_nilai || 0,
        diskon_nota_nominal: sale.diskon_nota_nominal || 0,
        nilai_gratis: sale.nilai_gratis || 0,
        total: sale.total,
        waktu_kejadian: sale.waktu_kejadian,
        dibuat_pada: sale.dibuat_pada || sale.waktu_kejadian,
      };
      const extendedRow = {
        ...baseRow,
        setoran_diterima: Boolean(sale.setoran_diterima),
        setoran_diterima_pada: sale.setoran_diterima_pada || null,
        setoran_diterima_oleh_id: sale.setoran_diterima_oleh_id
          ? toUuid(sale.setoran_diterima_oleh_id) ||
            sale.setoran_diterima_oleh_id
          : null,
        setoran_diterima_oleh: sale.setoran_diterima_oleh || null,
        catatan_setoran: String(sale.catatan_setoran || ""),
      };
      let headRes = await this.client
        .from("penjualan_manual")
        .upsert(extendedRow);
      if (
        headRes.error &&
        /column .* does not exist|schema cache|PGRST204/i.test(
          headRes.error.message || "",
        )
      ) {
        headRes = await this.client.from("penjualan_manual").upsert(baseRow);
      }
      if (headRes.error) {
        if (
          /does not exist|schema cache|PGRST205/i.test(
            headRes.error.message || "",
          )
        ) {
          return { ok: true, skippedMissingTable: true };
        }
        console.error("[SupabaseSync:insertManualSale]", headRes.error.message);
        return { ok: false, error: headRes.error.message };
      }
      if (Array.isArray(sale.items) && sale.items.length) {
        const itemRows = sale.items.map((it) => ({
          id: toUuid(it.id) || it.id,
          penjualan_id: toUuid(sale.id) || sale.id,
          produk_id: toUuid(it.produk_id) || it.produk_id,
          nama_produk: it.nama_produk,
          satuan: it.satuan || "pcs",
          harga_normal: it.harga_normal,
          harga_satuan: it.harga_satuan,
          qty: it.qty,
          is_gratis: Boolean(it.is_gratis),
          diskon_persen: it.diskon_persen || 0,
          diskon_nominal: it.diskon_nominal || 0,
          jenis_diskon: it.jenis_diskon || "normal",
          subtotal: it.subtotal,
        }));
        const itemRes = await this.client
          .from("penjualan_manual_item")
          .upsert(itemRows);
        if (itemRes.error) {
          console.error(
            "[SupabaseSync:insertManualSaleItem]",
            itemRes.error.message,
          );
          return { ok: false, error: itemRes.error.message };
        }
      }
      return { ok: true };
    } catch (err) {
      console.error("[SupabaseSync:insertManualSale]", err.message);
      return { ok: false, error: err.message };
    }
  }

  async reconcileConflict(item) {
    const qPatch = {
      status: "berhasil",
      catatan_rekonsiliasi: item.catatan_rekonsiliasi,
    };
    const qRes = item.tx_id
      ? await this.syncSafe("reconcileQueueByTx", (c) =>
          c
            .from("antrean_sinkronisasi")
            .update(qPatch)
            .eq("tx_id", toUuid(item.tx_id) || item.tx_id),
        )
      : await this.syncSafe("reconcileQueue", (c) =>
          c
            .from("antrean_sinkronisasi")
            .update(qPatch)
            .eq("id", toUuid(item.id) || item.id),
        );
    if (!qRes.ok) return qRes;
    if (item.tx_id) {
      const txRes = await this.syncSafe("reconcileTx", (c) =>
        c
          .from("transaksi")
          .update({ status: "selesai" })
          .eq("id", toUuid(item.tx_id) || item.tx_id),
      );
      if (!txRes.ok) return txRes;
    }
    return { ok: true };
  }

  async verifyDepositReceipt(tableName, record) {
    if (!this.isConnected()) return { ok: true };
    if (tableName !== "transaksi" && tableName !== "penjualan_manual") {
      return {
        ok: false,
        error: "Tabel target verifikasi setoran tidak valid.",
      };
    }
    try {
      const payload = {
        setoran_diterima: Boolean(record.setoran_diterima),
        setoran_diterima_pada: record.setoran_diterima_pada || null,
        setoran_diterima_oleh_id: record.setoran_diterima_oleh_id
          ? toUuid(record.setoran_diterima_oleh_id) ||
            record.setoran_diterima_oleh_id
          : null,
        setoran_diterima_oleh: record.setoran_diterima_oleh || null,
        catatan_setoran: String(record.catatan_setoran || ""),
      };
      const res = await this.client
        .from(tableName)
        .update(payload)
        .eq("id", toUuid(record.id) || record.id);
      if (res.error) {
        if (
          /does not exist|schema cache|PGRST204|PGRST205/i.test(
            res.error.message || "",
          )
        ) {
          console.warn(
            `[SupabaseSync:verifyDepositReceipt:${tableName}] Kolom setoran_diterima belum ada di Supabase, jalankan migrasi 20261210000001_deposit_verification.sql.`,
          );
          return { ok: true, skippedMissingColumn: true };
        }
        console.error(
          `[SupabaseSync:verifyDepositReceipt:${tableName}]`,
          res.error.message,
        );
        return { ok: false, error: res.error.message };
      }
      return { ok: true };
    } catch (err) {
      console.error(
        `[SupabaseSync:verifyDepositReceipt:${tableName}]`,
        err.message,
      );
      return { ok: false, error: err.message };
    }
  }
}

module.exports = { SupabaseAdapter, toUuid, LOCAL_TO_UUID };
