"use strict";

const assert = require("assert");
const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");
const { createAppServer } = require("../server");
const { toUuid } = require("../lib/supabase-store");
const {
  buildPasswordResetOtpEmail,
  isEmailConfigured,
  sendMail,
} = require("../lib/mailer");

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stokku-test-"));
  const dbPath = path.join(tmpDir, "db.json");
  const { server } = createAppServer({ dbPath, enableSupabase: false });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  async function req(method, urlPath, { token, body } = {}) {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch (_) {}
    return { status: res.status, headers: res.headers, json, text };
  }

  let passed = 0;
  async function test(name, fn) {
    await fn();
    passed++;
    console.log(`  PASS: ${name}`);
  }

  try {
    console.log("\nRunning StokKu API & RBAC Test Suite...\n");

    await test("Health check returns 200", async () => {
      const r = await req("GET", "/api/health");
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.json.ok, true);
    });

    await test("Static security guard blocks /lib/db.js, /data/db.json, /StokKuCTHI.env, and /supabase/", async () => {
      const r1 = await req("GET", "/lib/db.js");
      const r2 = await req("GET", "/data/db.json");
      const r3 = await req("GET", "/StokKuCTHI.env");
      const r4 = await req("GET", "/supabase/seed.sql");
      assert.strictEqual(r1.status, 403);
      assert.strictEqual(r2.status, 403);
      assert.strictEqual(r3.status, 403);
      assert.strictEqual(r4.status, 403);
    });

    await test("Unauthenticated protected request returns 401", async () => {
      const r = await req("GET", "/api/stores");
      assert.strictEqual(r.status, 401);
    });

    await test("Login rate limiter locks after 5 failed attempts (NFR-S6)", async () => {
      for (let i = 0; i < 5; i++) {
        const fail = await req("POST", "/api/auth/login", {
          body: { username: "budi.sales", password: "wrong" },
        });
        assert.strictEqual(fail.status, 401);
      }
      const blocked = await req("POST", "/api/auth/login", {
        body: { username: "budi.sales", password: "wrong" },
      });
      assert.strictEqual(blocked.status, 429);
    });

    const adminLogin = await req("POST", "/api/auth/login", {
      body: { username: "badar@gmail.com", password: "admin123" },
    });
    assert.strictEqual(adminLogin.status, 200);
    const adminToken = adminLogin.json.accessToken;

    const userLogin = await req("POST", "/api/auth/login", {
      body: { username: "rina.sales", password: "1234" },
    });
    assert.strictEqual(userLogin.status, 200);
    const userToken = userLogin.json.accessToken;

    await test("Initial clean state has 1 admin (badar@gmail.com), 2 sales users, 0 transactions & 0 mutations", async () => {
      const adminBoot = await req("GET", "/api/bootstrap", {
        token: adminToken,
      });
      assert.strictEqual(adminBoot.status, 200);
      const admins = adminBoot.json.users.filter((u) => u.peran === "admin");
      const sales = adminBoot.json.users.filter((u) => u.peran === "user");
      assert.strictEqual(admins.length, 1);
      assert.strictEqual(admins[0].username, "badar@gmail.com");
      assert.strictEqual(sales.length, 2);
      assert.ok(
        adminBoot.json.stores.every((s) => s.tipe === "toko"),
        "Seed must only contain toko locations (no gudang)",
      );
      assert.ok(!adminBoot.json.stores.some((s) => s.tipe === "gudang"));
      assert.deepStrictEqual(sales.map((u) => u.username).sort(), [
        "budi.sales",
        "rina.sales",
      ]);
      assert.strictEqual(adminBoot.json.transactions.length, 0);
      assert.strictEqual(adminBoot.json.mutations.length, 0);
      assert.strictEqual(adminBoot.json.auditLogs.length, 0);
    });

    await test("User RBAC denies all Admin endpoints with 403 and logs to log_audit", async () => {
      const endpoints = [
        [
          "POST",
          "/api/restocks",
          {
            toko_id: "store-sejahtera",
            items: [{ produk_id: "prod-pk", qty: 5 }],
          },
        ],
        [
          "POST",
          "/api/stores",
          {
            nama: "Bypass",
            alamat: "Jl X",
            nama_pic: "A",
            kontak_pic: "0812345678",
            wilayah_id: "reg-bdg",
          },
        ],
        [
          "POST",
          "/api/products",
          { kode: "X-1", nama: "Test", harga_jual: 1000 },
        ],
        ["GET", "/api/users"],
        ["GET", "/api/mutations"],
        ["GET", "/api/audit-logs"],
        ["PUT", "/api/settings", { businessName: "HACK" }],
        ["POST", "/api/admin/integrity-check", {}],
      ];
      for (const [m, p, b] of endpoints) {
        const r = await req(m, p, { token: userToken, body: b });
        assert.strictEqual(
          r.status,
          403,
          `Expected 403 for ${m} ${p}, got ${r.status}`,
        );
      }
      const logs = await req("GET", "/api/audit-logs?aksi=akses.ditolak", {
        token: adminToken,
      });
      assert.strictEqual(logs.status, 200);
      assert.ok(logs.json.auditLogs.length >= endpoints.length);
    });

    await test("User bootstrap hides inactive stores, other users transactions, and users table", async () => {
      const boot = await req("GET", "/api/bootstrap", { token: userToken });
      assert.strictEqual(boot.status, 200);
      assert.ok(boot.json.stores.every((s) => s.aktif === true));
      assert.ok(
        boot.json.transactions.every((t) => t.petugas_id === "usr-rina"),
      );
      assert.strictEqual(boot.json.users.length, 0);
      assert.strictEqual(boot.json.auditLogs.length, 0);
    });

    await test("F1-AC1 & F1-AC2 Store validation: required fields, phone format, unique per region, version check", async () => {
      // F1-AC1: Missing/invalid required fields & invalid phone formats rejected with 400
      const missingAddr = await req("POST", "/api/stores", {
        token: adminToken,
        body: {
          nama: "Toko Uji",
          alamat: "   ",
          nama_pic: "Sari",
          kontak_pic: "08123456789",
          wilayah_id: "reg-bdg",
        },
      });
      assert.strictEqual(missingAddr.status, 400);

      const badPhoneLetters = await req("POST", "/api/stores", {
        token: adminToken,
        body: {
          nama: "Toko Uji",
          alamat: "Jl Merdeka 1",
          nama_pic: "Sari",
          kontak_pic: "0812-abc-1234",
          wilayah_id: "reg-bdg",
        },
      });
      assert.strictEqual(badPhoneLetters.status, 400);

      const badPhoneShort = await req("POST", "/api/stores", {
        token: adminToken,
        body: {
          nama: "Toko Uji",
          alamat: "Jl Merdeka 1",
          nama_pic: "Sari",
          kontak_pic: "12345678",
          wilayah_id: "reg-bdg",
        },
      });
      assert.strictEqual(badPhoneShort.status, 400);

      const missingRegion = await req("POST", "/api/stores", {
        token: adminToken,
        body: {
          nama: "Toko Uji",
          alamat: "Jl Merdeka 1",
          nama_pic: "Sari",
          kontak_pic: "08123456789",
          wilayah_id: "",
        },
      });
      assert.strictEqual(missingRegion.status, 400);

      // F1-AC2: Duplicate store name in same region (different case & extra whitespace) rejected with clear message
      const dup = await req("POST", "/api/stores", {
        token: adminToken,
        body: {
          nama: "  toko   sejahtera  jaya ",
          alamat: "Jl X",
          nama_pic: "A",
          kontak_pic: "08123456789",
          wilayah_id: "reg-bdg",
        },
      });
      assert.strictEqual(dup.status, 409);
      assert.ok(dup.json.error.includes("Bandung Raya"));

      // F1-AC2: Same store name in DIFFERENT region IS allowed + phone normalized (+62 -> 08)
      const diffRegion = await req("POST", "/api/stores", {
        token: adminToken,
        body: {
          nama: "Toko Sejahtera Jaya",
          alamat: "Jl Margonda 5",
          nama_pic: "Andi",
          kontak_pic: "+62 812-9988-7766",
          wilayah_id: "reg-jkt",
        },
      });
      assert.strictEqual(diffRegion.status, 201);
      assert.strictEqual(diffRegion.json.store.kontak_pic, "081299887766");

      // F1-AC2 on PATCH: Moving a store into a region that already has that store name is rejected
      const moveDup = await req(
        "PATCH",
        `/api/stores/${diffRegion.json.store.id}`,
        {
          token: adminToken,
          body: { wilayah_id: "reg-bdg" },
        },
      );
      assert.strictEqual(moveDup.status, 409);

      const stale = await req("PATCH", "/api/stores/store-sejahtera", {
        token: adminToken,
        body: { nama: "Toko Sejahtera Jaya", expected_versi: 999 },
      });
      assert.strictEqual(stale.status, 409);

      const delReg = await req("DELETE", "/api/regions/reg-bdg", {
        token: adminToken,
      });
      assert.strictEqual(delReg.status, 409);

      // Manual free-text region/category via Tambah Toko auto-creates region and prevents duplicate inside same manual category
      const manualCatStore = await req("POST", "/api/stores", {
        token: adminToken,
        body: {
          nama: "Toko Tani Mandiri",
          alamat: "Jl Raya Pajarakan 12",
          nama_pic: "Pak Hasan",
          kontak_pic: "081234567890",
          wilayah_nama: "Probolinggo Timur",
        },
      });
      assert.strictEqual(manualCatStore.status, 201);
      const createdCatId = manualCatStore.json.store.wilayah_id;
      assert.ok(createdCatId);

      const dupInManualCat = await req("POST", "/api/stores", {
        token: adminToken,
        body: {
          nama: "Toko Tani Mandiri",
          alamat: "Jl Raya Pajarakan 99",
          nama_pic: "Pak Ali",
          kontak_pic: "081234567891",
          wilayah_nama: "probolinggo timur",
        },
      });
      assert.strictEqual(dupInManualCat.status, 409);

      const editManualCat = await req(
        "PATCH",
        `/api/stores/${manualCatStore.json.store.id}`,
        {
          token: adminToken,
          body: {
            expected_versi: manualCatStore.json.store.versi,
            wilayah_nama: "Kraksaan Barat",
          },
        },
      );
      assert.strictEqual(editManualCat.status, 200);
      assert.notStrictEqual(editManualCat.json.store.wilayah_id, createdCatId);
    });

    await test("F1-AC3 New store appears immediately for User via SSE & bootstrap with 0 stock for all products", async () => {
      const ac = new AbortController();
      const sseRes = await fetch(
        `${baseUrl}/api/events?token=${encodeURIComponent(userToken)}`,
        { signal: ac.signal },
      );
      assert.strictEqual(sseRes.status, 200);
      const reader = sseRes.body.getReader();
      const decoder = new TextDecoder();

      // Consume initial connected event
      const firstChunk = await reader.read();
      assert.ok(decoder.decode(firstChunk.value).includes("event: connected"));

      // Admin adds a new store
      const created = await req("POST", "/api/stores", {
        token: adminToken,
        body: {
          nama: "Toko Instan Baru",
          alamat: "Jl Dago No 88",
          nama_pic: "Lina",
          kontak_pic: "081277778888",
          wilayah_id: "reg-bdg",
        },
      });
      assert.strictEqual(created.status, 201);
      assert.strictEqual(created.json.initialStockPerProduct, 0);
      assert.strictEqual(created.json.initializedProductCount, 12);
      const newStoreId = created.json.store.id;

      // User SSE immediately receives store_updated without manual action
      const sseChunk = await reader.read();
      const sseText = decoder.decode(sseChunk.value);
      assert.ok(
        sseText.includes("event: store_updated"),
        `Expected store_updated SSE, got: ${sseText}`,
      );
      assert.ok(sseText.includes(newStoreId));
      ac.abort();

      // User GET /api/stores and /api/stores/:id/stocks immediately reflect new store with 0 stock across all products
      const userStores = await req("GET", "/api/stores", { token: userToken });
      const found = userStores.json.stores.find((s) => s.id === newStoreId);
      assert.ok(found, "New store must appear immediately in User store list");
      assert.strictEqual(found.total_stok, 0);

      const storeStocks = await req("GET", `/api/stores/${newStoreId}/stocks`, {
        token: userToken,
      });
      assert.strictEqual(storeStocks.status, 200);
      assert.strictEqual(storeStocks.json.stocks.length, 12);
      assert.ok(
        storeStocks.json.stocks.every(
          (st) => st.jumlah === 0 && st.versi === 1,
        ),
      );

      const userBoot = await req("GET", "/api/bootstrap", { token: userToken });
      assert.ok(userBoot.json.stores.some((s) => s.id === newStoreId));
      assert.strictEqual(
        Object.keys(userBoot.json.stocks[newStoreId]).length,
        12,
      );
      assert.ok(
        Object.values(userBoot.json.stocks[newStoreId]).every(
          (e) => e.jumlah === 0,
        ),
      );
    });

    await test("F2 Restock: atomic batch, large confirmation, and idempotency", async () => {
      const large = await req("POST", "/api/restocks", {
        token: adminToken,
        body: {
          client_batch_id: "b-large",
          toko_id: "store-sejahtera",
          items: [{ produk_id: "prod-amino-booster", qty: 100000 }],
        },
      });
      assert.strictEqual(large.status, 422);

      const ok1 = await req("POST", "/api/restocks", {
        token: adminToken,
        body: {
          client_batch_id: "b-idem-1",
          toko_id: "store-sejahtera",
          items: [
            { produk_id: "prod-amino-booster", qty: 20 },
            { produk_id: "prod-fixsya-250", qty: 12 },
          ],
          catatan: "Restock Amino Booster & FIXSYA",
        },
      });
      assert.strictEqual(ok1.status, 201);

      const ok2 = await req("POST", "/api/restocks", {
        token: adminToken,
        body: {
          client_batch_id: "b-idem-1",
          toko_id: "store-sejahtera",
          items: [{ produk_id: "prod-amino-booster", qty: 20 }],
        },
      });
      assert.strictEqual(ok2.status, 200);

      const stockRes = await req("GET", "/api/stores/store-sejahtera/stocks", {
        token: userToken,
      });
      const booster = stockRes.json.stocks.find(
        (s) => s.produk_id === "prod-amino-booster",
      );
      assert.strictEqual(booster.jumlah, 20);

      const batchId = ok1.json.batch_id;
      const rReceipt58 = await req(
        "GET",
        `/api/restocks/batches/${batchId}/receipt?paper=58&copy=false`,
        { token: adminToken },
      );
      assert.strictEqual(rReceipt58.status, 200);
      assert.strictEqual(rReceipt58.json.batch.batch_id, batchId);
      assert.strictEqual(rReceipt58.json.receipt.paperWidth, 58);
      assert.strictEqual(rReceipt58.json.receipt.columns, 32);
      assert.ok(
        rReceipt58.json.receipt.lines.every((l) => l.length <= 32),
        "58mm restock receipt lines must fit 32 columns",
      );
      assert.ok(rReceipt58.json.receipt.text.includes("NOTA STOK MASUK TOKO"));
      assert.ok(
        rReceipt58.json.receipt.text.includes("CV.CLINIC TANAMAN HORTIKULTURA"),
      );
      assert.ok(rReceipt58.json.receipt.text.includes("INDONESIA"));
      assert.ok(!rReceipt58.json.receipt.text.includes("*** SALINAN ***"));
      assert.ok(rReceipt58.json.receipt.text.includes("TOTAL UNIT MASUK"));
      assert.ok(rReceipt58.json.receipt.text.includes("+32 pcs"));
      assert.ok(rReceipt58.json.receipt.text.includes("NILAI STOK MASUK"));
      assert.deepStrictEqual(rReceipt58.json.receipt.lines.slice(-3), [
        "",
        "",
        "",
      ]);

      const rReceipt80Copy = await req(
        "GET",
        `/api/restocks/batches/${batchId}/receipt?paper=80&copy=true`,
        { token: adminToken },
      );
      assert.strictEqual(rReceipt80Copy.status, 200);
      assert.strictEqual(rReceipt80Copy.json.receipt.paperWidth, 80);
      assert.strictEqual(rReceipt80Copy.json.receipt.columns, 48);
      assert.ok(
        rReceipt80Copy.json.receipt.lines.every((l) => l.length <= 48),
        "80mm restock receipt lines must fit 48 columns",
      );
      assert.ok(rReceipt80Copy.json.receipt.text.includes("*** SALINAN ***"));
      assert.ok(
        rReceipt80Copy.json.receipt.text.includes(
          "CV.CLINIC TANAMAN HORTIKULTURA INDONESIA",
        ),
      );

      const rReceiptMissing = await req(
        "GET",
        "/api/restocks/batches/batch-does-not-exist/receipt",
        { token: adminToken },
      );
      assert.strictEqual(rReceiptMissing.status, 404);

      const rReceiptUserForbidden = await req(
        "GET",
        `/api/restocks/batches/${batchId}/receipt`,
        { token: userToken },
      );
      assert.strictEqual(rReceiptUserForbidden.status, 403);
    });

    await test("F3 Stock Out rejects exceeding stock with Stok tersisa X", async () => {
      const over = await req("POST", "/api/stock-outs", {
        token: userToken,
        body: {
          client_op_id: "so-1",
          toko_id: "store-sejahtera",
          produk_id: "prod-fixsya-250",
          qty: 999,
        },
      });
      assert.strictEqual(over.status, 409);
      assert.ok(over.json.error.includes("Stok tersisa 12"));

      const ok = await req("POST", "/api/stock-outs", {
        token: userToken,
        body: {
          client_op_id: "so-2",
          toko_id: "store-sejahtera",
          produk_id: "prod-fixsya-250",
          qty: 2,
          jenis_keluar: "Pengambilan",
        },
      });
      assert.strictEqual(ok.status, 201);
      assert.strictEqual(ok.json.stock.jumlah, 10);
    });

    await test("F4 & F5 Sale ignores User price override, checks stock, formats receipt & enforces receipt ownership", async () => {
      const sale = await req("POST", "/api/transactions", {
        token: userToken,
        body: {
          id: "tx-user-1",
          toko_id: "store-sejahtera",
          nama_pembeli: "",
          items: [{ produk_id: "prod-fixsya-250", qty: 2, harga_khusus: 1 }], // User override ignored!
        },
      });
      assert.strictEqual(sale.status, 201);
      assert.strictEqual(sale.json.transaction.nama_pembeli, "Umum");
      assert.strictEqual(sale.json.transaction.total, 100000); // 2 * 50000

      const receipt = await req(
        "GET",
        "/api/transactions/tx-user-1/receipt?paper=58&copy=true",
        { token: userToken },
      );
      assert.strictEqual(receipt.status, 200);
      assert.ok(receipt.json.receipt.text.includes("*** SALINAN ***"));
      assert.ok(receipt.json.receipt.text.includes("SISA STOK"));
      const pemilikIdx = receipt.json.receipt.text.indexOf("Pemilik:");
      const tokoIdx = receipt.json.receipt.text.indexOf(
        "Toko   : Toko Sejahtera Jaya",
      );
      assert.ok(
        pemilikIdx > 0 && tokoIdx > pemilikIdx,
        "Store name must appear below owner name on sales receipt",
      );
      assert.ok(
        receipt.json.receipt.text.includes("AMINO BOOSTER CTHI"),
        "Remaining stock of other products in store must appear on receipt",
      );
      assert.ok(
        receipt.json.receipt.text.includes("FIXSYA CTHI 250ml"),
        "Remaining stock of sold product must appear on receipt",
      );

      // Admin stocks & records an Admin transaction; User cannot view another actor's transaction receipt
      assert.strictEqual(
        (
          await req("POST", "/api/restocks", {
            token: adminToken,
            body: {
              client_batch_id: "b-admin-makmur",
              toko_id: "store-makmur",
              items: [{ produk_id: "prod-pk", qty: 5 }],
            },
          })
        ).status,
        201,
      );
      assert.strictEqual(
        (
          await req("POST", "/api/transactions", {
            token: adminToken,
            body: {
              id: "tx-admin-own",
              toko_id: "store-makmur",
              nama_pembeli: "Ibu Sari",
              items: [{ produk_id: "prod-pk", qty: 1 }],
            },
          })
        ).status,
        201,
      );

      const otherReceipt = await req(
        "GET",
        "/api/transactions/tx-admin-own/receipt",
        { token: userToken },
      );
      assert.strictEqual(otherReceipt.status, 403);
    });

    await test("6.3 Offline Sync flags insufficient stock as konflik_stok & Admin reconciles", async () => {
      const syncRes = await req("POST", "/api/sync/batch", {
        token: userToken,
        body: {
          operations: [
            {
              id: "off-op-1",
              type: "sale",
              waktu_kejadian: new Date().toISOString(),
              payload: {
                id: "tx-conflict-1",
                toko_id: "store-sejahtera",
                items: [{ produk_id: "prod-fixsya-250", qty: 50 }], // only 8 left
              },
            },
          ],
        },
      });
      assert.strictEqual(syncRes.status, 200);
      assert.strictEqual(syncRes.json.results[0].result.conflict, true);
      const qId = syncRes.json.results[0].result.queueItem.id;

      const rec = await req("POST", `/api/sync/conflicts/${qId}/reconcile`, {
        token: adminToken,
        body: { catatan: "Disesuaikan opname" },
      });
      assert.strictEqual(rec.status, 200);
      assert.strictEqual(rec.json.queueItem.status, "berhasil");
    });

    await test("6.5 & 8.1 Analytics events, stock polling, detail GETs & route catalog", async () => {
      const catalog = await req("GET", "/api");
      assert.strictEqual(catalog.status, 200);
      assert.ok(
        Array.isArray(catalog.json.routes) &&
          catalog.json.routes.includes("GET /api/stocks"),
      );
      assert.ok(
        !catalog.json.routes.includes("POST /api/sync/simulate-conflict"),
        "Offline conflict simulator route must be removed",
      );

      const simConflictGone = await req("POST", "/api/sync/simulate-conflict", {
        token: adminToken,
        body: {},
      });
      assert.strictEqual(simConflictGone.status, 404);

      const stocksPoll = await req("GET", "/api/stocks", { token: userToken });
      assert.strictEqual(stocksPoll.status, 200);
      assert.ok(!stocksPoll.json.stocks["store-lama"]);

      const storeDetail = await req("GET", "/api/stores/store-sejahtera", {
        token: userToken,
      });
      assert.strictEqual(storeDetail.status, 200);
      assert.strictEqual(storeDetail.json.store.id, "store-sejahtera");

      const prodDetail = await req("GET", "/api/products/prod-pk", {
        token: userToken,
      });
      assert.strictEqual(prodDetail.status, 200);
      assert.strictEqual(prodDetail.json.product.kode, "PK-CTHI");

      const txDetail = await req("GET", "/api/transactions/tx-user-1", {
        token: userToken,
      });
      assert.strictEqual(txDetail.status, 200);
      const txOther = await req("GET", "/api/transactions/tx-admin-own", {
        token: userToken,
      });
      assert.strictEqual(txOther.status, 403);

      const evt1 = await req("POST", "/api/analytics/events", {
        token: userToken,
        body: {
          event: "print_success",
          toko_id: "store-sejahtera",
          duration_ms: 1500,
          paper_width: 58,
        },
      });
      assert.strictEqual(evt1.status, 201);

      const evt2 = await req("POST", "/api/analytics/events", {
        token: userToken,
        body: {
          event: "print_failed",
          toko_id: "store-sejahtera",
          paper_width: 58,
        },
      });
      assert.strictEqual(evt2.status, 201);

      const metrics = await req("GET", "/api/admin/metrics", {
        token: adminToken,
      });
      assert.strictEqual(metrics.status, 200);
      assert.strictEqual(metrics.json.totalPrints, 2);
      assert.strictEqual(metrics.json.printSuccessPct, 50);
    });

    await test("F1-AC4 & RBAC: Admin edits all store fields with audit diff, RBAC matrix, receipt SALINAN & header fallback", async () => {
      const origBoot = await req("GET", "/api/bootstrap", {
        token: adminToken,
      });
      assert.strictEqual(origBoot.status, 200);
      const origSettings = origBoot.json.settings;

      const created = await req("POST", "/api/stores", {
        token: adminToken,
        body: {
          nama: "Toko Audit Awal",
          tipe: "toko",
          alamat: "Jl Asia Afrika 10",
          nama_pic: "Dewi",
          kontak_pic: "081211112222",
          wilayah_id: "reg-bdg",
          zona_waktu: "WIB",
          header_nota: "",
        },
      });
      assert.strictEqual(created.status, 201);
      const sId = created.json.store.id;
      const origStore = created.json.store;

      // Restock initial stock (5) and create a User sale (1) -> remaining stock 4
      const r1 = await req("POST", "/api/restocks", {
        token: adminToken,
        body: {
          client_batch_id: "b-ac4-1",
          toko_id: sId,
          items: [{ produk_id: "prod-pk", qty: 5 }],
          catatan: "Stok AC4",
        },
      });
      assert.strictEqual(r1.status, 201);

      const s1 = await req("POST", "/api/transactions", {
        token: userToken,
        body: {
          id: "tx-ac4-1",
          toko_id: sId,
          items: [{ produk_id: "prod-pk", qty: 1 }],
        },
      });
      assert.strictEqual(s1.status, 201);

      // RBAC matrix checks (PRD lines 100-109)
      assert.strictEqual(
        (await req("GET", "/api/restocks", { token: userToken })).status,
        403,
      );
      assert.strictEqual(
        (await req("GET", "/api/mutations", { token: userToken })).status,
        403,
      );
      assert.strictEqual(
        (
          await req("PUT", "/api/settings", {
            token: userToken,
            body: { businessName: "Hack" },
          })
        ).status,
        403,
      );
      assert.strictEqual(
        (
          await req("PATCH", `/api/stores/${sId}`, {
            token: userToken,
            body: { nama: "Hack" },
          })
        ).status,
        403,
      );

      assert.strictEqual(
        (await req("GET", "/api/restocks", { token: adminToken })).status,
        200,
      );
      assert.strictEqual(
        (await req("GET", "/api/mutations", { token: adminToken })).status,
        200,
      );

      const adminTx = await req("GET", "/api/transactions", {
        token: adminToken,
      });
      assert.strictEqual(adminTx.status, 200);
      assert.ok(adminTx.json.transactions.some((t) => t.id === "tx-admin-own"));
      assert.ok(adminTx.json.transactions.some((t) => t.id === "tx-ac4-1"));

      const userTx = await req("GET", "/api/transactions", {
        token: userToken,
      });
      assert.strictEqual(userTx.status, 200);
      assert.ok(
        userTx.json.transactions.every((t) => t.petugas_id === "usr-rina"),
      );
      assert.ok(!userTx.json.transactions.some((t) => t.id === "tx-admin-own"));

      // PRD 7.3 empty store header_nota falls back to global businessName
      const updSet = await req("PUT", "/api/settings", {
        token: adminToken,
        body: { ...origSettings, businessName: "CV HARAPAN GLOBAL" },
      });
      assert.strictEqual(updSet.status, 200);

      const receiptBefore = await req(
        "GET",
        "/api/transactions/tx-ac4-1/receipt?paper=58&copy=true",
        { token: userToken },
      );
      assert.strictEqual(receiptBefore.status, 200);
      assert.ok(receiptBefore.json.receipt.text.includes("*** SALINAN ***"));
      assert.ok(receiptBefore.json.receipt.text.includes("CV HARAPAN GLOBAL"));
      assert.ok(receiptBefore.json.receipt.text.includes("Toko Audit Awal"));
      const sisaSectionBefore =
        receiptBefore.json.receipt.text.split("SISA STOK")[1];

      // Restock +2 after sale; live stock becomes 6, but SALINAN reprint keeps transaction-time stock snapshot (4)
      const r2 = await req("POST", "/api/restocks", {
        token: adminToken,
        body: {
          client_batch_id: "b-ac4-2",
          toko_id: sId,
          items: [{ produk_id: "prod-pk", qty: 2 }],
        },
      });
      assert.strictEqual(r2.status, 201);

      const reprintUser = await req(
        "GET",
        "/api/transactions/tx-ac4-1/receipt?paper=58&copy=true",
        { token: userToken },
      );
      const reprintAdmin = await req(
        "GET",
        "/api/transactions/tx-ac4-1/receipt?paper=58&copy=true",
        { token: adminToken },
      );
      assert.strictEqual(reprintUser.status, 200);
      assert.strictEqual(reprintAdmin.status, 200);
      assert.ok(reprintUser.json.receipt.text.includes("*** SALINAN ***"));
      assert.ok(reprintAdmin.json.receipt.text.includes("*** SALINAN ***"));
      assert.strictEqual(
        reprintUser.json.receipt.text.split("SISA STOK")[1],
        sisaSectionBefore,
      );
      assert.strictEqual(
        reprintAdmin.json.receipt.text.split("SISA STOK")[1],
        sisaSectionBefore,
      );

      // Restore original global settings
      const restoreSet = await req("PUT", "/api/settings", {
        token: adminToken,
        body: origSettings,
      });
      assert.strictEqual(restoreSet.status, 200);

      // Deactivating a store with remaining stock requires confirmation
      const needConfirm = await req("PATCH", `/api/stores/${sId}`, {
        token: adminToken,
        body: { expected_versi: origStore.versi, aktif: false },
      });
      assert.strictEqual(needConfirm.status, 409);
      assert.strictEqual(needConfirm.json.remaining_stock, 6);

      // Warehouse creation/switch is disabled (400) — system only provides stores
      const rejectGudangCreate = await req("POST", "/api/stores", {
        token: adminToken,
        body: {
          nama: "Gudang Ditolak",
          tipe: "gudang",
          alamat: "Jl Industri 1",
          nama_pic: "Badar",
          kontak_pic: "081234567890",
          wilayah_id: "reg-bdg",
        },
      });
      assert.strictEqual(rejectGudangCreate.status, 400);

      const rejectGudangPatch = await req("PATCH", `/api/stores/${sId}`, {
        token: adminToken,
        body: {
          expected_versi: origStore.versi,
          confirm_with_stock: true,
          tipe: "gudang",
        },
      });
      assert.strictEqual(rejectGudangPatch.status, 400);

      // F1-AC4: Admin edits ALL store fields with confirm_with_stock (toko only)
      const patched = await req("PATCH", `/api/stores/${sId}`, {
        token: adminToken,
        body: {
          expected_versi: origStore.versi,
          confirm_with_stock: true,
          nama: "Toko Audit Baru",
          tipe: "toko",
          alamat: "Jl Sudirman No 99",
          nama_pic: "Bapak Hadi",
          kontak_pic: "+62 813-5555-6666",
          wilayah_id: "reg-jkt",
          zona_waktu: "WITA",
          header_nota: "HEADER KHUSUS AC4",
          aktif: false,
        },
      });
      assert.strictEqual(patched.status, 200);
      assert.strictEqual(patched.json.store.nama, "Toko Audit Baru");
      assert.strictEqual(patched.json.store.tipe, "toko");
      assert.strictEqual(patched.json.store.alamat, "Jl Sudirman No 99");
      assert.strictEqual(patched.json.store.nama_pic, "Bapak Hadi");
      assert.strictEqual(patched.json.store.kontak_pic, "081355556666");
      assert.strictEqual(patched.json.store.wilayah_id, "reg-jkt");
      assert.strictEqual(patched.json.store.zona_waktu, "WITA");
      assert.strictEqual(patched.json.store.header_nota, "HEADER KHUSUS AC4");
      assert.strictEqual(patched.json.store.aktif, false);
      assert.strictEqual(patched.json.store.versi, origStore.versi + 1);

      // Custom store header_nota overrides global businessName
      const customReceipt = await req(
        "GET",
        "/api/transactions/tx-ac4-1/receipt?paper=58&copy=true",
        { token: adminToken },
      );
      assert.strictEqual(customReceipt.status, 200);
      assert.ok(customReceipt.json.receipt.text.includes("HEADER KHUSUS AC4"));

      // Verify log_audit captures who, when, old and new values for edited fields
      const logs = await req("GET", "/api/audit-logs?aksi=toko.ubah", {
        token: adminToken,
      });
      assert.strictEqual(logs.status, 200);
      const entry = logs.json.auditLogs.find(
        (l) => l.entitas === "toko" && l.entitas_id === sId,
      );
      assert.ok(entry, "Audit entry toko.ubah must exist");
      assert.strictEqual(
        entry.pengguna_id,
        "20000000-0000-4000-8000-000000000005",
      );
      assert.ok(
        typeof entry.pengguna === "string" && entry.pengguna.length > 0,
      );
      assert.ok(
        typeof (entry.dibuat_pada || entry.waktu) === "string" &&
          (entry.dibuat_pada || entry.waktu).length > 0,
      );
      assert.deepStrictEqual(entry.nilai_lama, {
        nama: "Toko Audit Awal",
        alamat: "Jl Asia Afrika 10",
        nama_pic: "Dewi",
        kontak_pic: "081211112222",
        wilayah_id: "reg-bdg",
        zona_waktu: "WIB",
        header_nota: "",
        aktif: true,
      });
      assert.deepStrictEqual(entry.nilai_baru, {
        nama: "Toko Audit Baru",
        alamat: "Jl Sudirman No 99",
        nama_pic: "Bapak Hadi",
        kontak_pic: "081355556666",
        wilayah_id: "reg-jkt",
        zona_waktu: "WITA",
        header_nota: "HEADER KHUSUS AC4",
        aktif: false,
      });
    });

    await test("F1-AC5 Deactivating a store hides it from User, blocks new transactions, and preserves history & stock", async () => {
      const created = await req("POST", "/api/stores", {
        token: adminToken,
        body: {
          nama: "Toko AC5 Aktif",
          tipe: "toko",
          alamat: "Jl Veteran No 5",
          nama_pic: "Sinta",
          kontak_pic: "081233334444",
          wilayah_id: "reg-bdg",
        },
      });
      assert.strictEqual(created.status, 201);
      const sId = created.json.store.id;

      // Build stock (10) + User stock-out (-2 -> 8) + User sale (-3 -> 5) before deactivation
      assert.strictEqual(
        (
          await req("POST", "/api/restocks", {
            token: adminToken,
            body: {
              client_batch_id: "b-ac5-1",
              toko_id: sId,
              items: [{ produk_id: "prod-m23-500", qty: 10 }],
              catatan: "Restock AC5",
            },
          })
        ).status,
        201,
      );

      assert.strictEqual(
        (
          await req("POST", "/api/stock-outs", {
            token: userToken,
            body: {
              client_op_id: "so-ac5-1",
              toko_id: sId,
              produk_id: "prod-m23-500",
              qty: 2,
              jenis_keluar: "Pengambilan",
            },
          })
        ).status,
        201,
      );

      assert.strictEqual(
        (
          await req("POST", "/api/transactions", {
            token: userToken,
            body: {
              id: "tx-ac5-1",
              toko_id: sId,
              nama_pembeli: "Pelanggan AC5",
              items: [{ produk_id: "prod-m23-500", qty: 3 }],
            },
          })
        ).status,
        201,
      );

      // Listen on User SSE to confirm real-time store_updated deactivation push
      const ac = new AbortController();
      const sseRes = await fetch(
        `${baseUrl}/api/events?token=${encodeURIComponent(userToken)}`,
        { signal: ac.signal },
      );
      const reader = sseRes.body.getReader();
      const decoder = new TextDecoder();
      await reader.read(); // connected

      // Deactivating store with stock > 0 requires confirm_with_stock=true
      const unconfirmed = await req("PATCH", `/api/stores/${sId}/status`, {
        token: adminToken,
        body: { aktif: false },
      });
      assert.strictEqual(unconfirmed.status, 409);
      assert.strictEqual(unconfirmed.json.remaining_stock, 5);

      const deactivated = await req("PATCH", `/api/stores/${sId}/status`, {
        token: adminToken,
        body: { aktif: false, confirm_with_stock: true },
      });
      assert.strictEqual(deactivated.status, 200);
      assert.strictEqual(deactivated.json.store.aktif, false);

      const sseChunk = await reader.read();
      const sseText = decoder.decode(sseChunk.value);
      assert.ok(sseText.includes("event: store_updated"));
      assert.ok(sseText.includes("deactivated"));
      assert.ok(sseText.includes(sId));
      ac.abort();

      // 1) Hidden from User store lists & User stock endpoints
      const userStores = await req("GET", "/api/stores", { token: userToken });
      assert.strictEqual(userStores.status, 200);
      assert.ok(!userStores.json.stores.some((s) => s.id === sId));

      const userBoot = await req("GET", "/api/bootstrap", { token: userToken });
      assert.strictEqual(userBoot.status, 200);
      assert.ok(!userBoot.json.stores.some((s) => s.id === sId));
      assert.ok(
        !userBoot.json.stocks[sId],
        "Deactivated store live stock must not appear in User bootstrap",
      );

      const userStocks = await req("GET", `/api/stocks?toko_id=${sId}`, {
        token: userToken,
      });
      assert.strictEqual(userStocks.status, 200);
      assert.ok(!userStocks.json.stocks[sId]);

      assert.strictEqual(
        (await req("GET", `/api/stores/${sId}`, { token: userToken })).status,
        404,
      );
      assert.strictEqual(
        (await req("GET", `/api/stores/${sId}/stocks`, { token: userToken }))
          .status,
        404,
      );

      // 2) New transactions, stock-outs, restocks, and offline batch sync closed for this store
      const blockedSaleUser = await req("POST", "/api/transactions", {
        token: userToken,
        body: {
          id: "tx-ac5-blocked-u",
          toko_id: sId,
          items: [{ produk_id: "prod-m23-500", qty: 1 }],
        },
      });
      assert.strictEqual(blockedSaleUser.status, 409);
      assert.strictEqual(blockedSaleUser.json.code, "STORE_INACTIVE");

      const blockedSaleAdmin = await req("POST", "/api/transactions", {
        token: adminToken,
        body: {
          id: "tx-ac5-blocked-a",
          toko_id: sId,
          items: [{ produk_id: "prod-m23-500", qty: 1 }],
        },
      });
      assert.strictEqual(blockedSaleAdmin.status, 409);
      assert.strictEqual(blockedSaleAdmin.json.code, "STORE_INACTIVE");

      const blockedStockOut = await req("POST", "/api/stock-outs", {
        token: userToken,
        body: {
          client_op_id: "so-ac5-blocked",
          toko_id: sId,
          produk_id: "prod-m23-500",
          qty: 1,
        },
      });
      assert.strictEqual(blockedStockOut.status, 409);
      assert.strictEqual(blockedStockOut.json.code, "STORE_INACTIVE");

      const blockedRestock = await req("POST", "/api/restocks", {
        token: adminToken,
        body: {
          client_batch_id: "b-ac5-blocked",
          toko_id: sId,
          items: [{ produk_id: "prod-m23-500", qty: 5 }],
        },
      });
      assert.strictEqual(blockedRestock.status, 409);

      const blockedBatch = await req("POST", "/api/sync/batch", {
        token: userToken,
        body: {
          operations: [
            {
              id: "off-ac5-sale",
              type: "sale",
              waktu_kejadian: new Date().toISOString(),
              payload: {
                id: "tx-ac5-off",
                toko_id: sId,
                items: [{ produk_id: "prod-m23-500", qty: 1 }],
              },
            },
            {
              id: "off-ac5-so",
              type: "stock_out",
              waktu_kejadian: new Date().toISOString(),
              payload: {
                client_op_id: "so-ac5-off",
                toko_id: sId,
                produk_id: "prod-m23-500",
                qty: 1,
              },
            },
          ],
        },
      });
      assert.strictEqual(blockedBatch.status, 200);
      assert.strictEqual(blockedBatch.json.results.length, 2);
      assert.ok(
        blockedBatch.json.results.every(
          (r) => r.status === 409 && r.result.code === "STORE_INACTIVE",
        ),
      );

      // 3) History and remaining stock remain intact
      const adminInactive = await req("GET", "/api/stores?status=inactive", {
        token: adminToken,
      });
      assert.strictEqual(adminInactive.status, 200);
      const savedInactive = adminInactive.json.stores.find((s) => s.id === sId);
      assert.ok(savedInactive);
      assert.strictEqual(savedInactive.total_stok, 5);

      const adminStocks = await req("GET", `/api/stores/${sId}/stocks`, {
        token: adminToken,
      });
      assert.strictEqual(adminStocks.status, 200);
      const m23Stock = adminStocks.json.stocks.find(
        (st) => st.produk_id === "prod-m23-500",
      );
      assert.strictEqual(m23Stock.jumlah, 5);

      const userTxList = await req("GET", "/api/transactions", {
        token: userToken,
      });
      const preservedUserTx = userTxList.json.transactions.find(
        (t) => t.id === "tx-ac5-1",
      );
      assert.ok(preservedUserTx);
      assert.strictEqual(preservedUserTx.toko_nama, "Toko AC5 Aktif");
      assert.strictEqual(preservedUserTx.toko_aktif, false);
      assert.ok(
        !userTxList.json.transactions.some(
          (t) => t.id === "tx-ac5-blocked-u" || t.id === "tx-ac5-off",
        ),
      );

      const userBootTx = userBoot.json.transactions.find(
        (t) => t.id === "tx-ac5-1",
      );
      assert.ok(userBootTx && userBootTx.toko_nama === "Toko AC5 Aktif");

      const userSoList = await req("GET", "/api/stock-outs", {
        token: userToken,
      });
      const preservedSo = userSoList.json.stockOuts.find(
        (m) => m.toko_id === sId && m.jenis === "keluar",
      );
      assert.ok(preservedSo && preservedSo.toko_nama === "Toko AC5 Aktif");

      const reprint = await req(
        "GET",
        "/api/transactions/tx-ac5-1/receipt?paper=58&copy=true",
        { token: userToken },
      );
      assert.strictEqual(reprint.status, 200);
      assert.ok(reprint.json.receipt.text.includes("*** SALINAN ***"));
      assert.ok(reprint.json.receipt.text.includes("Toko AC5 Aktif"));

      const adminMuts = await req("GET", `/api/mutations?toko_id=${sId}`, {
        token: adminToken,
      });
      assert.strictEqual(adminMuts.status, 200);
      assert.strictEqual(adminMuts.json.mutations.length, 3);
      assert.ok(
        adminMuts.json.mutations.every(
          (m) =>
            m.toko_nama === "Toko AC5 Aktif" && m.produk_nama && m.produk_kode,
        ),
      );
      assert.strictEqual(adminMuts.json.summary.totalMasuk, 10);
      assert.strictEqual(adminMuts.json.summary.totalOut, 5);
      assert.strictEqual(adminMuts.json.summary.neto, 5);

      const adminOutMuts = await req(
        "GET",
        `/api/mutations?toko_id=${sId}&jenis=keluar_all`,
        { token: adminToken },
      );
      assert.strictEqual(adminOutMuts.status, 200);
      assert.strictEqual(adminOutMuts.json.mutations.length, 2);
      assert.strictEqual(adminOutMuts.json.summary.totalOut, 5);
      assert.ok(
        adminOutMuts.json.mutations.some(
          (m) =>
            m.jenis === "jual" &&
            m.nomor_nota &&
            m.nomor_nota.startsWith("INV-"),
        ),
      );
    });

    await test("F1-AC6 Inactive store can be reactivated by Admin, restoring User visibility, preserved stock & transactions", async () => {
      // Seed store-lama starts inactive with preserved stock
      const beforeStores = await req("GET", "/api/stores", {
        token: userToken,
      });
      assert.ok(!beforeStores.json.stores.some((s) => s.id === "store-lama"));

      // Create & stock a store, deactivate it, then test full Admin reactivation lifecycle
      const created = await req("POST", "/api/stores", {
        token: adminToken,
        body: {
          nama: "Toko AC6 Siklus",
          tipe: "toko",
          alamat: "Jl Merdeka 66",
          nama_pic: "Bagus",
          kontak_pic: "081244445555",
          wilayah_id: "reg-bdg",
        },
      });
      assert.strictEqual(created.status, 201);
      const sId = created.json.store.id;

      assert.strictEqual(
        (
          await req("POST", "/api/restocks", {
            token: adminToken,
            body: {
              client_batch_id: "b-ac6-1",
              toko_id: sId,
              items: [{ produk_id: "prod-potassil", qty: 6 }],
            },
          })
        ).status,
        201,
      );

      const deact = await req("PATCH", `/api/stores/${sId}/status`, {
        token: adminToken,
        body: { aktif: false, confirm_with_stock: true },
      });
      assert.strictEqual(deact.status, 200);
      assert.strictEqual(deact.json.store.aktif, false);

      // User cannot reactivate via either status or edit endpoint (403)
      assert.strictEqual(
        (
          await req("PATCH", `/api/stores/${sId}/status`, {
            token: userToken,
            body: { aktif: true },
          })
        ).status,
        403,
      );
      assert.strictEqual(
        (
          await req("PATCH", `/api/stores/${sId}`, {
            token: userToken,
            body: { aktif: true },
          })
        ).status,
        403,
      );

      // Stale version check rejected with 409
      assert.strictEqual(
        (
          await req("PATCH", `/api/stores/${sId}/status`, {
            token: adminToken,
            body: { aktif: true, expected_versi: 999 },
          })
        ).status,
        409,
      );

      // Subscribe User SSE to verify real-time activation notification
      const ac = new AbortController();
      const sseRes = await fetch(
        `${baseUrl}/api/events?token=${encodeURIComponent(userToken)}`,
        { signal: ac.signal },
      );
      const reader = sseRes.body.getReader();
      const decoder = new TextDecoder();
      await reader.read(); // connected

      // Admin reactivates via /status
      const react = await req("PATCH", `/api/stores/${sId}/status`, {
        token: adminToken,
        body: { aktif: true, expected_versi: deact.json.store.versi },
      });
      assert.strictEqual(react.status, 200);
      assert.strictEqual(react.json.store.aktif, true);
      assert.strictEqual(react.json.store.versi, deact.json.store.versi + 1);

      const sseChunk = await reader.read();
      const sseText = decoder.decode(sseChunk.value);
      assert.ok(sseText.includes("event: store_updated"));
      assert.ok(sseText.includes("activated"));
      assert.ok(sseText.includes(sId));
      ac.abort();

      // Audit log records toko.aktif
      const aud = await req("GET", "/api/audit-logs?aksi=toko.aktif", {
        token: adminToken,
      });
      assert.strictEqual(aud.status, 200);
      const reactAud = aud.json.auditLogs.find((a) => a.entitas_id === sId);
      assert.ok(reactAud);
      assert.deepStrictEqual(reactAud.nilai_lama, { aktif: false });
      assert.deepStrictEqual(reactAud.nilai_baru, {
        aktif: true,
        stok_tersisa: 6,
      });

      // User immediately sees reactivated store & its preserved stock (6 units)
      const userStoresAfter = await req("GET", "/api/stores", {
        token: userToken,
      });
      const foundUserStore = userStoresAfter.json.stores.find(
        (s) => s.id === sId,
      );
      assert.ok(foundUserStore && foundUserStore.total_stok === 6);

      const userBootAfter = await req("GET", "/api/bootstrap", {
        token: userToken,
      });
      assert.ok(userBootAfter.json.stores.some((s) => s.id === sId));
      assert.strictEqual(
        userBootAfter.json.stocks[sId]["prod-potassil"].jumlah,
        6,
      );

      const userStoreStocks = await req("GET", `/api/stores/${sId}/stocks`, {
        token: userToken,
      });
      assert.strictEqual(userStoreStocks.status, 200);
      assert.strictEqual(
        userStoreStocks.json.stocks.find(
          (st) => st.produk_id === "prod-potassil",
        ).jumlah,
        6,
      );

      // Transactions, stock-outs & restocks work again on the reactivated store
      const saleAfter = await req("POST", "/api/transactions", {
        token: userToken,
        body: {
          id: "tx-ac6-1",
          toko_id: sId,
          items: [{ produk_id: "prod-potassil", qty: 2 }],
        },
      });
      assert.strictEqual(saleAfter.status, 201);

      const soAfter = await req("POST", "/api/stock-outs", {
        token: userToken,
        body: {
          client_op_id: "so-ac6-1",
          toko_id: sId,
          produk_id: "prod-potassil",
          qty: 1,
        },
      });
      assert.strictEqual(soAfter.status, 201);
      assert.strictEqual(soAfter.json.stock.jumlah, 3);

      // Admin can also reactivate seed inactive store-lama via PATCH /api/stores/:id (Edit Modal path)
      const reactLama = await req("PATCH", "/api/stores/store-lama", {
        token: adminToken,
        body: { aktif: true },
      });
      assert.strictEqual(reactLama.status, 200);
      assert.strictEqual(reactLama.json.store.aktif, true);
      const afterLamaStores = await req("GET", "/api/stores", {
        token: userToken,
      });
      const lamaVisible = afterLamaStores.json.stores.find(
        (s) => s.id === "store-lama",
      );
      assert.ok(lamaVisible && lamaVisible.total_stok === 0);
    });

    await test("F1-AC7 & Edge Cases: Store search/filters, concurrent edit conflict/overwrite, phone normalization & region delete guard", async () => {
      // Edge Case: Unusual phone formats (country code, spaces, (0), 0062, international) normalized on save
      const sPhone1 = await req("POST", "/api/stores", {
        token: adminToken,
        body: {
          nama: "Toko Filter Aktif",
          alamat: "Jl Raya Bogor 10",
          nama_pic: "Eko",
          kontak_pic: "+62 (0) 812 7788 9900",
          wilayah_id: "reg-jkt",
        },
      });
      assert.strictEqual(sPhone1.status, 201);
      assert.strictEqual(sPhone1.json.store.kontak_pic, "081277889900");

      const sPhone2 = await req("POST", "/api/stores", {
        token: adminToken,
        body: {
          nama: "Toko Filter Nonaktif",
          alamat: "Jl Thamrin 20",
          nama_pic: "Tia",
          kontak_pic: "0062-813.4455.6677",
          wilayah_id: "reg-jkt",
        },
      });
      assert.strictEqual(sPhone2.status, 201);
      assert.strictEqual(sPhone2.json.store.kontak_pic, "081344556677");

      // International phone (+65 / 0065) normalized cleanly
      const sPhoneIntl = await req(
        "PATCH",
        `/api/stores/${sPhone2.json.store.id}`,
        {
          token: adminToken,
          body: {
            kontak_pic: "0065 (9876) 5432",
            aktif: false,
            expected_versi: sPhone2.json.store.versi,
          },
        },
      );
      assert.strictEqual(sPhoneIntl.status, 200);
      assert.strictEqual(sPhoneIntl.json.store.kontak_pic, "+6598765432");

      // Store in Bandung for cross-region filtering & concurrent edit tests
      const sBdg = await req("POST", "/api/stores", {
        token: adminToken,
        body: {
          nama: "Toko Filter Bandung",
          alamat: "Jl Braga 30",
          nama_pic: "Yusuf",
          kontak_pic: "+65 9123 4567",
          wilayah_id: "reg-bdg",
        },
      });
      assert.strictEqual(sBdg.status, 201);
      assert.strictEqual(sBdg.json.store.kontak_pic, "+6591234567");

      // F1-AC7: Combined search by name + filter by region + filter by status
      const filterActJkt = await req(
        "GET",
        "/api/stores?search=%20filter%20&wilayah_id=reg-jkt&status=active",
        { token: adminToken },
      );
      assert.strictEqual(filterActJkt.status, 200);
      assert.strictEqual(filterActJkt.json.stores.length, 1);
      assert.strictEqual(filterActJkt.json.stores[0].id, sPhone1.json.store.id);

      const filterInactJkt = await req(
        "GET",
        "/api/stores?search=filter&wilayah_id=reg-jkt&status=inactive",
        { token: adminToken },
      );
      assert.strictEqual(filterInactJkt.status, 200);
      assert.strictEqual(filterInactJkt.json.stores.length, 1);
      assert.strictEqual(
        filterInactJkt.json.stores[0].id,
        sPhone2.json.store.id,
      );

      const userCannotSeeInactiveFilter = await req(
        "GET",
        "/api/stores?search=filter&wilayah_id=reg-jkt&status=inactive",
        { token: userToken },
      );
      assert.strictEqual(userCannotSeeInactiveFilter.status, 200);
      assert.ok(
        userCannotSeeInactiveFilter.json.stores.every((s) => s.aktif === true),
      );
      assert.ok(
        !userCannotSeeInactiveFilter.json.stores.some(
          (s) => s.id === sPhone2.json.store.id,
        ),
      );

      // Edge Case: Concurrent two-Admin edits notify stale version & allow last-write-wins via force_overwrite
      const v1Version = sBdg.json.store.versi;
      const admin1Edit = await req(
        "PATCH",
        `/api/stores/${sBdg.json.store.id}`,
        {
          token: adminToken,
          body: { nama: "Toko Edit Pertama", expected_versi: v1Version },
        },
      );
      assert.strictEqual(admin1Edit.status, 200);
      assert.strictEqual(admin1Edit.json.store.versi, v1Version + 1);

      const admin2Conflict = await req(
        "PATCH",
        `/api/stores/${sBdg.json.store.id}`,
        {
          token: adminToken,
          body: { nama: "Toko Edit Terakhir", expected_versi: v1Version },
        },
      );
      assert.strictEqual(admin2Conflict.status, 409);
      assert.strictEqual(admin2Conflict.json.code, "VERSION_CONFLICT");
      assert.strictEqual(admin2Conflict.json.currentVersion, v1Version + 1);
      assert.strictEqual(
        admin2Conflict.json.currentStore.nama,
        "Toko Edit Pertama",
      );

      const admin2LastWins = await req(
        "PATCH",
        `/api/stores/${sBdg.json.store.id}`,
        {
          token: adminToken,
          body: {
            nama: "Toko Edit Terakhir",
            expected_versi: v1Version,
            force_overwrite: true,
          },
        },
      );
      assert.strictEqual(admin2LastWins.status, 200);
      assert.strictEqual(admin2LastWins.json.store.nama, "Toko Edit Terakhir");
      assert.strictEqual(admin2LastWins.json.store.versi, v1Version + 2);

      // Edge Case: Used region cannot be deleted (only deactivated); unused region can be deleted
      const usedRegRes = await req("POST", "/api/regions", {
        token: adminToken,
        body: { nama: "Bali Test" },
      });
      assert.strictEqual(usedRegRes.status, 201);
      const regBaliId = usedRegRes.json.region.id;

      const storeInBali = await req("POST", "/api/stores", {
        token: adminToken,
        body: {
          nama: "Toko Bali",
          alamat: "Jl Kuta 1",
          nama_pic: "Made",
          kontak_pic: "081255551111",
          wilayah_id: regBaliId,
        },
      });
      assert.strictEqual(storeInBali.status, 201);

      const delUsed = await req("DELETE", `/api/regions/${regBaliId}`, {
        token: adminToken,
      });
      assert.strictEqual(delUsed.status, 409);
      assert.ok(delUsed.json.error.includes("hanya bisa dinonaktifkan"));

      const deactReg = await req("PATCH", `/api/regions/${regBaliId}`, {
        token: adminToken,
        body: { aktif: false },
      });
      assert.strictEqual(deactReg.status, 200);
      assert.strictEqual(deactReg.json.region.aktif, false);
      const userRegs = await req("GET", "/api/regions", { token: userToken });
      assert.ok(!userRegs.json.regions.some((r) => r.id === regBaliId));

      const unusedRegRes = await req("POST", "/api/regions", {
        token: adminToken,
        body: { nama: "Wilayah Sementara" },
      });
      assert.strictEqual(unusedRegRes.status, 201);
      const delUnused = await req(
        "DELETE",
        `/api/regions/${unusedRegRes.json.region.id}`,
        { token: adminToken },
      );
      assert.strictEqual(delUnused.status, 200);
    });

    await test("F2-AC1 Restock form rules: required toko, default/valid date, integer qty > 0, and optional <=200 char note", async () => {
      // 1) Missing target store rejected with 400
      const noLoc = await req("POST", "/api/restocks", {
        token: adminToken,
        body: { toko_id: "", items: [{ produk_id: "prod-pk", qty: 5 }] },
      });
      assert.strictEqual(noLoc.status, 400);

      // 2) Invalid calendar/format date rejected with 400
      for (const badDate of ["2026-02-30", "08-12-2026", "bukan-tanggal"]) {
        const resBadDate = await req("POST", "/api/restocks", {
          token: adminToken,
          body: {
            toko_id: "store-makmur",
            tanggal: badDate,
            items: [{ produk_id: "prod-pk", qty: 5 }],
          },
        });
        assert.strictEqual(
          resBadDate.status,
          400,
          `Expected 400 for invalid date ${badDate}`,
        );
      }

      // 3) Invalid product quantities (0, negative, decimal, blank, boolean) rejected with 400
      for (const badQty of [0, -3, 2.5, "", "abc", true]) {
        const resBadQty = await req("POST", "/api/restocks", {
          token: adminToken,
          body: {
            toko_id: "store-makmur",
            items: [{ produk_id: "prod-pk", qty: badQty }],
          },
        });
        assert.strictEqual(
          resBadQty.status,
          400,
          `Expected 400 for qty=${String(badQty)}`,
        );
      }

      // 4) Note > 200 chars rejected with 400
      const tooLong = await req("POST", "/api/restocks", {
        token: adminToken,
        body: {
          toko_id: "store-makmur",
          items: [{ produk_id: "prod-pk", qty: 5 }],
          catatan: "A".repeat(201),
        },
      });
      assert.strictEqual(tooLong.status, 400);

      // 5) Restock into store-makmur with omitted date (defaults today), optional null note, and duplicate product rows merged cleanly
      const todayUtc = new Date().toISOString().slice(0, 10);
      const okMakmur = await req("POST", "/api/restocks", {
        token: adminToken,
        body: {
          client_batch_id: "b-f2-ac1-makmur",
          toko_id: "store-makmur",
          catatan: null,
          items: [
            { produk_id: "prod-fixsya-250", qty: 3 },
            { produk_id: "prod-fixsya-250", qty: 4 },
            { produk_id: "prod-pk", qty: 5 },
          ],
        },
      });
      assert.strictEqual(okMakmur.status, 201);
      assert.strictEqual(okMakmur.json.tanggal, todayUtc);
      assert.strictEqual(okMakmur.json.catatan, "Restock Admin");
      assert.strictEqual(okMakmur.json.mutations.length, 2);
      const mutFixsya = okMakmur.json.mutations.find(
        (m) => m.produk_id === "prod-fixsya-250",
      );
      assert.strictEqual(mutFixsya.jumlah_perubahan, 7);
      assert.strictEqual(mutFixsya.jenis, "masuk");

      // 6) Restock into toko with explicit valid date and exact 200-char note
      const exactNote = "N".repeat(200);
      const okToko = await req("POST", "/api/restocks", {
        token: adminToken,
        body: {
          client_batch_id: "b-f2-ac1-toko",
          toko_id: "store-sejahtera",
          tanggal: "2026-12-01",
          catatan: exactNote,
          items: [{ produk_id: "prod-potassil", qty: 4 }],
        },
      });
      assert.strictEqual(okToko.status, 201);
      assert.strictEqual(okToko.json.tanggal, "2026-12-01");
      assert.strictEqual(okToko.json.catatan, exactNote);
      assert.strictEqual(
        okToko.json.mutations[0].waktu_kejadian.slice(0, 10),
        "2026-12-01",
      );
    });

    await test("Entry UI & Auth Separation: Root serves Sales entry, newly registered Sales logs in by username, Admin requires username + password", async () => {
      // 1) Root / serves Dashboard Sales initial gate, /admin serves Admin login gate
      const rootRes = await req("GET", "/");
      assert.strictEqual(rootRes.status, 200);
      assert.ok(
        rootRes.text.includes('id="salesAuthGate"') &&
          rootRes.text.includes('id="salesEntryForm"') &&
          rootRes.text.includes('id="salesPinInput"') &&
          rootRes.text.includes('id="stockOutForm"'),
      );

      const adminRes = await req("GET", "/admin");
      assert.strictEqual(adminRes.status, 200);
      assert.ok(
        adminRes.text.includes('id="adminLoginScreen"') &&
          adminRes.text.includes('id="adminLoginForm"') &&
          adminRes.text.includes('id="adminChangePasswordForm"'),
      );
      assert.ok(/id="adminShell"\s+hidden/.test(adminRes.text));

      // 2) Admin registers a new Sales account using numeric PIN (min. 4 digits); Admin still requires min. 8 chars
      const shortPinSales = await req("POST", "/api/users", {
        token: adminToken,
        body: {
          nama: "PIN Pendek",
          username: "pin.pendek",
          peran: "user",
          password: "123",
        },
      });
      assert.strictEqual(shortPinSales.status, 400);

      const alphaPinSales = await req("POST", "/api/users", {
        token: adminToken,
        body: {
          nama: "PIN Huruf",
          username: "pin.huruf",
          peran: "user",
          password: "Password123!",
        },
      });
      assert.strictEqual(alphaPinSales.status, 400);

      const shortAdminPw = await req("POST", "/api/users", {
        token: adminToken,
        body: {
          nama: "Admin Pendek",
          username: "adm.pendek",
          peran: "admin",
          password: "1234",
        },
      });
      assert.strictEqual(shortAdminPw.status, 400);

      const newSales = await req("POST", "/api/users", {
        token: adminToken,
        body: {
          nama: "Siti Salesbaru",
          username: "siti.sales",
          peran: "user",
          password: "1234",
        },
      });
      assert.strictEqual(newSales.status, 201);
      const sitiId = newSales.json.user.id;

      const pinLogin = await req("POST", "/api/auth/login", {
        body: { username: "siti.sales", password: "1234" },
      });
      assert.strictEqual(pinLogin.status, 200);
      assert.strictEqual(
        (
          await req("POST", "/api/auth/verify-pin", {
            token: pinLogin.json.accessToken,
            body: { pin: "1234" },
          })
        ).status,
        200,
      );
      assert.strictEqual(
        (
          await req("POST", "/api/auth/verify-pin", {
            token: pinLogin.json.accessToken,
            body: { pin: "9999" },
          })
        ).status,
        401,
      );

      // Sales changes PIN: rejects letters / < 4 digits, accepts 4+ digits, revokes prior token
      assert.strictEqual(
        (
          await req("POST", "/api/auth/change-password", {
            token: pinLogin.json.accessToken,
            body: { oldPassword: "1234", newPassword: "123" },
          })
        ).status,
        400,
      );
      assert.strictEqual(
        (
          await req("POST", "/api/auth/change-password", {
            token: pinLogin.json.accessToken,
            body: { oldPassword: "1234", newPassword: "abcd1234" },
          })
        ).status,
        400,
      );
      const changedPinRes = await req("POST", "/api/auth/change-password", {
        token: pinLogin.json.accessToken,
        body: { oldPassword: "1234", newPassword: "5678" },
      });
      assert.strictEqual(changedPinRes.status, 200);
      assert.strictEqual(
        (
          await req("POST", "/api/auth/verify-pin", {
            token: changedPinRes.json.accessToken,
            body: { pin: "5678" },
          })
        ).status,
        200,
      );

      // Admin edits PIN directly via PATCH /api/users/:id & resets to default 1234
      assert.strictEqual(
        (
          await req("PATCH", `/api/users/${sitiId}`, {
            token: adminToken,
            body: { password: "12a" },
          })
        ).status,
        400,
      );
      assert.strictEqual(
        (
          await req("PATCH", `/api/users/${sitiId}`, {
            token: adminToken,
            body: { password: "4321" },
          })
        ).status,
        200,
      );
      assert.strictEqual(
        (
          await req("POST", "/api/auth/login", {
            body: { username: "siti.sales", password: "4321" },
          })
        ).status,
        200,
      );
      const resetPinRes = await req(
        "POST",
        `/api/users/${sitiId}/reset-password`,
        { token: adminToken, body: {} },
      );
      assert.strictEqual(resetPinRes.status, 200);
      assert.strictEqual(resetPinRes.json.defaultPin, "1234");
      assert.strictEqual(
        (
          await req("POST", "/api/auth/login", {
            body: { username: "siti.sales", password: "1234" },
          })
        ).status,
        200,
      );

      // Passwordless sales-login MUST be rejected; valid PIN logs in cleanly
      const passwordlessSales = await req("POST", "/api/auth/sales-login", {
        body: { username: "  siti.sales " },
      });
      assert.strictEqual(passwordlessSales.status, 400);

      const badPinSales = await req("POST", "/api/auth/sales-login", {
        body: { username: "siti.sales", password: "9999" },
      });
      assert.strictEqual(badPinSales.status, 401);

      const salesLogin = await req("POST", "/api/auth/sales-login", {
        body: { username: "  siti.sales ", password: "1234" },
      });
      assert.strictEqual(salesLogin.status, 200);
      assert.strictEqual(salesLogin.json.user.peran, "user");
      assert.strictEqual(salesLogin.json.user.username, "siti.sales");

      // Unregistered username rejected with uniform 401 (no user enumeration)
      const unknownSales = await req("POST", "/api/auth/sales-login", {
        body: { username: "tidak.terdaftar", password: "1234" },
      });
      assert.strictEqual(unknownSales.status, 401);

      // 3) Admin accounts CANNOT bypass password via sales-login or demo-session (403)
      const adminBypass1 = await req("POST", "/api/auth/sales-login", {
        body: { username: "badar@gmail.com", password: "admin123" },
      });
      assert.strictEqual(adminBypass1.status, 403);
      const adminBypass2 = await req("POST", "/api/auth/demo-session", {
        body: {
          username: "badar@gmail.com",
          userId: "20000000-0000-4000-8000-000000000005",
        },
      });
      assert.strictEqual(adminBypass2.status, 403);

      // 4) Admin login requires valid username AND password via /api/auth/login; Sales user blocked from Admin API
      const badAdminPass = await req("POST", "/api/auth/login", {
        body: { username: "badar@gmail.com", password: "wrong" },
      });
      assert.strictEqual(badAdminPass.status, 401);

      const badarAdminLogin = await req("POST", "/api/auth/login", {
        body: { username: "badar@gmail.com", password: "admin123" },
      });
      assert.strictEqual(badarAdminLogin.status, 200);
      assert.strictEqual(badarAdminLogin.json.user.peran, "admin");
      assert.strictEqual(badarAdminLogin.json.user.username, "badar@gmail.com");

      const salesOnAdminApi = await req("GET", "/api/admin/metrics", {
        token: salesLogin.json.accessToken,
      });
      assert.strictEqual(salesOnAdminApi.status, 403);
    });

    await test("F4-AC2 & F5 PRD Compliance: Admin special price, price freeze, emoji/ASCII, timezone, 58/80mm wrap, 3 feed lines & toUuid", async () => {
      // Create product with emoji + long name + custom WIT store for timezone & thermal verification
      const prodEmoji = await req("POST", "/api/products", {
        token: adminToken,
        body: {
          kode: "EMO-01",
          nama: "Kopi Arabika Spesial Nusantara ☕ 250g",
          satuan: "pack",
          harga_jual: 45000,
        },
      });
      assert.strictEqual(prodEmoji.status, 201);
      const pId = prodEmoji.json.product.id;

      const storeWit = await req("POST", "/api/stores", {
        token: adminToken,
        body: {
          nama: "Toko Jayapura WIT",
          alamat: "Jl Ahmad Yani 99 Jayapura",
          nama_pic: "Matius",
          kontak_pic: "081266667777",
          wilayah_id: "reg-bdg",
          zona_waktu: "WIT",
        },
      });
      assert.strictEqual(storeWit.status, 201);
      const sWitId = storeWit.json.store.id;

      assert.strictEqual(
        (
          await req("POST", "/api/restocks", {
            token: adminToken,
            body: { toko_id: sWitId, items: [{ produk_id: pId, qty: 10 }] },
          })
        ).status,
        201,
      );

      // Admin applies special price harga_khusus=40000 at 16:00 UTC -> 01:00 WIT next day
      const adminSale = await req("POST", "/api/transactions", {
        token: adminToken,
        body: {
          id: "tx-f5-wit",
          toko_id: sWitId,
          nama_pembeli: "Ibu Béatrice 🌟",
          waktu_kejadian: "2026-12-08T16:00:00.000Z",
          items: [{ produk_id: pId, qty: 2, harga_khusus: 40000 }],
        },
      });
      assert.strictEqual(adminSale.status, 201);
      assert.strictEqual(adminSale.json.transaction.total, 80000);
      assert.strictEqual(
        adminSale.json.transaction.items[0].harga_satuan,
        40000,
      );

      // Changing master product price later must NOT affect already-saved transaction receipt
      assert.strictEqual(
        (
          await req("PATCH", `/api/products/${pId}`, {
            token: adminToken,
            body: { harga_jual: 55000 },
          })
        ).status,
        200,
      );

      const rec58 = await req(
        "GET",
        "/api/transactions/tx-f5-wit/receipt?paper=58&copy=false",
        { token: adminToken },
      );
      assert.strictEqual(rec58.status, 200);
      const lines58 = rec58.json.receipt.lines;
      assert.strictEqual(rec58.json.receipt.columns, 32);
      assert.ok(
        lines58.every((l) => l.length <= 32),
        "Every 58mm receipt line must fit within 32 columns",
      );
      assert.ok(
        lines58.every((l) => /^[\x20-\x7E]*$/.test(l)),
        "Non-ASCII / emoji must be replaced with ASCII '?'",
      );
      assert.ok(
        rec58.json.receipt.text.includes("CV.CLINIC TANAMAN HORTIKULTURA"),
      );
      assert.ok(rec58.json.receipt.text.includes("INDONESIA"));
      assert.ok(
        rec58.json.receipt.text
          .replace(/\s+/g, " ")
          .includes(
            "Perum Pajarakan Land Blok M, No 23, Desa Sukokerto Kec, Pajarakan, Kab, Probolinggo, 67281",
          ),
      );
      assert.ok(
        rec58.json.receipt.text.includes("09/12/2026 01:00 WIT"),
        `Expected WIT timezone conversion, got:\n${rec58.json.receipt.text}`,
      );
      assert.ok(
        rec58.json.receipt.text.includes("2 x 40.000"),
        "Old transaction keeps frozen unit price",
      );
      assert.deepStrictEqual(
        lines58.slice(-3),
        ["", "", ""],
        "Receipt must end with 3 blank feed lines (PRD 5.3)",
      );

      const rec80 = await req(
        "GET",
        "/api/transactions/tx-f5-wit/receipt?paper=80&copy=true",
        { token: adminToken },
      );
      assert.strictEqual(rec80.status, 200);
      assert.strictEqual(rec80.json.receipt.columns, 48);
      assert.ok(rec80.json.receipt.lines.every((l) => l.length <= 48));

      // Long officer/buyer/nota fields still strictly wrap <= 32 columns for RPP02N 58mm hardware
      const longOfficerRes = await req("POST", "/api/users", {
        token: adminToken,
        body: {
          nama: "Muhammad Abdurrahman Soleh Pradopo",
          username: "sales.panjang",
          peran: "user",
          password: "1234",
        },
      });
      assert.strictEqual(longOfficerRes.status, 201);
      const longLogin = await req("POST", "/api/auth/sales-login", {
        body: { username: "sales.panjang", password: "1234" },
      });
      assert.strictEqual(longLogin.status, 200);
      const longSale = await req("POST", "/api/transactions", {
        token: longLogin.json.accessToken,
        body: {
          client_tx_id: "tx-rpp02n-wrap",
          toko_id: sWitId,
          nama_pembeli: "Ibu Siti Aminah Rahmawati Panjang Sekali",
          items: [{ produk_id: pId, qty: 1 }],
        },
      });
      assert.strictEqual(longSale.status, 201);
      const rppReceipt = await req(
        "GET",
        `/api/transactions/${longSale.json.transaction.id}/receipt?paper=58`,
        { token: adminToken },
      );
      assert.strictEqual(rppReceipt.status, 200);
      assert.ok(
        rppReceipt.json.receipt.lines.every((l) => l.length <= 32),
        "Every line with long staff/buyer names must stay <= 32 cols for RPP02N",
      );
      assert.strictEqual(
        (
          await req("DELETE", `/api/users/${longOfficerRes.json.user.id}`, {
            token: adminToken,
          })
        ).status,
        200,
      );
      assert.ok(
        rec80.json.receipt.text.includes(
          "CV.CLINIC TANAMAN HORTIKULTURA INDONESIA",
        ),
      );
      assert.ok(
        rec80.json.receipt.text
          .replace(/\s+/g, " ")
          .includes(
            "Perum Pajarakan Land Blok M, No 23, Desa Sukokerto Kec, Pajarakan, Kab, Probolinggo, 67281",
          ),
      );
      assert.ok(rec80.json.receipt.text.includes("*** SALINAN ***"));
      assert.ok(
        rec80.json.receipt.text.includes("SISA STOK (per 09/12/2026 01:00)"),
      );

      // Deterministic UUID mapping never returns null for non-UUID client IDs
      const uuidRegex =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      assert.ok(uuidRegex.test(toUuid("tx-custom-client-1")));
      assert.strictEqual(
        toUuid("tx-custom-client-1"),
        toUuid("tx-custom-client-1"),
      );
    });

    await test("Fixed Per-Pcs Discounts & Consignment Setoran: auto per-pcs discount, no wholesale, custom %/Rp & F4-AC2 checks", async () => {
      // Invalid product discount configs rejected cleanly with 400
      for (const badBody of [
        {
          kode: "BAD-D1",
          nama: "Bad Disc 1",
          harga_jual: 100000,
          diskon_perusahaan_persen: 100,
        },
        {
          kode: "BAD-D2",
          nama: "Bad Disc 2",
          harga_jual: 100000,
          diskon_perusahaan_nominal: 100000,
        },
      ]) {
        const res = await req("POST", "/api/products", {
          token: adminToken,
          body: badBody,
        });
        assert.strictEqual(res.status, 400, `Expected 400 for ${badBody.kode}`);
      }

      // Create product with fixed 10% per-pcs discount (no wholesale rules required)
      const prodDisc = await req("POST", "/api/products", {
        token: adminToken,
        body: {
          kode: "DISC-01",
          nama: "PK+ Promo Per Pcs",
          satuan: "botol",
          harga_jual: 100000,
          diskon_perusahaan_persen: 10,
        },
      });
      assert.strictEqual(prodDisc.status, 201);
      const dProdId = prodDisc.json.product.id;
      assert.strictEqual(prodDisc.json.product.diskon_perusahaan_persen, 10);
      assert.strictEqual(prodDisc.json.product.diskon_perusahaan_nominal, 0);
      assert.strictEqual(prodDisc.json.product.grosir_min_qty, 0);

      // Create product with fixed Rp 12.000 per-pcs discount
      const prodNomDisc = await req("POST", "/api/products", {
        token: adminToken,
        body: {
          kode: "DISC-02",
          nama: "Amino Promo Rp Per Pcs",
          satuan: "botol",
          harga_jual: 100000,
          diskon_perusahaan_nominal: 12000,
        },
      });
      assert.strictEqual(prodNomDisc.status, 201);
      const dProd2Id = prodNomDisc.json.product.id;
      assert.strictEqual(
        prodNomDisc.json.product.diskon_perusahaan_nominal,
        12000,
      );

      assert.strictEqual(
        (
          await req("POST", "/api/restocks", {
            token: adminToken,
            body: {
              client_batch_id: "b-disc-1",
              toko_id: "store-sejahtera",
              items: [
                { produk_id: dProdId, qty: 40 },
                { produk_id: dProd2Id, qty: 30 },
              ],
            },
          })
        ).status,
        201,
      );

      // Invalid manual transaction discounts rejected with 400
      for (const badTxItem of [
        { produk_id: dProdId, qty: 1, diskon_manual_persen: 100 },
        { produk_id: dProdId, qty: 1, diskon_manual_nominal: 100000 },
      ]) {
        const badTx = await req("POST", "/api/transactions", {
          token: userToken,
          body: {
            id: `tx-bad-${Date.now()}-${Math.random()}`,
            toko_id: "store-sejahtera",
            items: [badTxItem],
          },
        });
        assert.strictEqual(badTx.status, 400);
      }

      // 1) Fixed 10% per-pcs discount applies AUTOMATICALLY when Sales submits, while harga_khusus from User is ignored (F4-AC2)
      const autoFixedPct = await req("POST", "/api/transactions", {
        token: userToken,
        body: {
          id: "tx-disc-auto-pct",
          toko_id: "store-sejahtera",
          items: [{ produk_id: dProdId, qty: 2, harga_khusus: 1 }],
        },
      });
      assert.strictEqual(autoFixedPct.status, 201);
      assert.strictEqual(autoFixedPct.json.transaction.total, 180000);
      assert.strictEqual(autoFixedPct.json.transaction.total_diskon, 20000);
      assert.strictEqual(
        autoFixedPct.json.transaction.items[0].harga_normal,
        100000,
      );
      assert.strictEqual(
        autoFixedPct.json.transaction.items[0].harga_satuan,
        90000,
      );
      assert.strictEqual(
        autoFixedPct.json.transaction.items[0].diskon_persen,
        10,
      );
      assert.strictEqual(
        autoFixedPct.json.transaction.items[0].jenis_diskon,
        "perusahaan",
      );

      // 2) Explicitly opting out (pakai_diskon_perusahaan: false) charges normal price
      const optOutNormal = await req("POST", "/api/transactions", {
        token: userToken,
        body: {
          id: "tx-disc-normal-optout",
          toko_id: "store-sejahtera",
          items: [
            { produk_id: dProdId, qty: 2, pakai_diskon_perusahaan: false },
          ],
        },
      });
      assert.strictEqual(optOutNormal.status, 201);
      assert.strictEqual(optOutNormal.json.transaction.total, 200000);
      assert.strictEqual(optOutNormal.json.transaction.total_diskon, 0);
      assert.strictEqual(
        optOutNormal.json.transaction.items[0].jenis_diskon,
        "normal",
      );

      // 3) Bulk qty=5 stays at fixed 10% per pcs (no wholesale tier override)
      const bulkFixedPerPcs = await req("POST", "/api/transactions", {
        token: userToken,
        body: {
          id: "tx-disc-bulk-per-pcs",
          toko_id: "store-sejahtera",
          items: [{ produk_id: dProdId, qty: 5 }],
        },
      });
      assert.strictEqual(bulkFixedPerPcs.status, 201);
      assert.strictEqual(bulkFixedPerPcs.json.transaction.total, 450000);
      assert.strictEqual(bulkFixedPerPcs.json.transaction.total_diskon, 50000);
      assert.strictEqual(
        bulkFixedPerPcs.json.transaction.items[0].jenis_diskon,
        "perusahaan",
      );

      // 4) Sales User custom % per-pcs (15%) & custom nominal Rp per-pcs (Rp25.000/pcs)
      const salesCustomPct = await req("POST", "/api/transactions", {
        token: userToken,
        body: {
          id: "tx-disc-sales-pct",
          toko_id: "store-sejahtera",
          items: [{ produk_id: dProdId, qty: 2, diskon_manual_persen: 15 }],
        },
      });
      assert.strictEqual(salesCustomPct.status, 201);
      assert.strictEqual(salesCustomPct.json.transaction.total, 170000);
      assert.strictEqual(salesCustomPct.json.transaction.total_diskon, 30000);
      assert.strictEqual(
        salesCustomPct.json.transaction.items[0].harga_satuan,
        85000,
      );
      assert.strictEqual(
        salesCustomPct.json.transaction.items[0].jenis_diskon,
        "manual_perusahaan",
      );

      const salesCustomNom = await req("POST", "/api/transactions", {
        token: userToken,
        body: {
          id: "tx-disc-sales-nom",
          toko_id: "store-sejahtera",
          items: [{ produk_id: dProdId, qty: 2, diskon_manual_nominal: 25000 }],
        },
      });
      assert.strictEqual(salesCustomNom.status, 201);
      assert.strictEqual(salesCustomNom.json.transaction.total, 150000);
      assert.strictEqual(salesCustomNom.json.transaction.total_diskon, 50000);
      assert.strictEqual(
        salesCustomNom.json.transaction.items[0].harga_satuan,
        75000,
      );
      assert.strictEqual(
        salesCustomNom.json.transaction.items[0].jenis_diskon,
        "manual_nominal",
      );

      const recNom58 = await req(
        "GET",
        "/api/transactions/tx-disc-sales-nom/receipt?paper=58&copy=false",
        { token: userToken },
      );
      assert.strictEqual(recNom58.status, 200);
      assert.ok(recNom58.json.receipt.lines.every((l) => l.length <= 32));
      assert.ok(recNom58.json.receipt.text.includes("Disc Prsh 25%"));
      assert.ok(recNom58.json.receipt.text.includes("TOTAL HEMAT"));
      assert.ok(recNom58.json.receipt.text.includes("TOTAL SETORAN"));

      const recNom80 = await req(
        "GET",
        "/api/transactions/tx-disc-sales-nom/receipt?paper=80&copy=false",
        { token: userToken },
      );
      assert.strictEqual(recNom80.status, 200);
      assert.ok(recNom80.json.receipt.lines.every((l) => l.length <= 48));

      // 5) Fixed Rp 12.000/pcs rule applies automatically on Sales & Admin custom overrides still work
      const salesCoNom = await req("POST", "/api/transactions", {
        token: userToken,
        body: {
          id: "tx-disc-co-nom",
          toko_id: "store-sejahtera",
          items: [{ produk_id: dProd2Id, qty: 2 }],
        },
      });
      assert.strictEqual(salesCoNom.status, 201);
      assert.strictEqual(salesCoNom.json.transaction.total, 176000);
      assert.strictEqual(salesCoNom.json.transaction.total_diskon, 24000);
      assert.strictEqual(
        salesCoNom.json.transaction.items[0].jenis_diskon,
        "perusahaan",
      );

      const admManualDisc = await req("POST", "/api/transactions", {
        token: adminToken,
        body: {
          id: "tx-disc-admin-manual",
          toko_id: "store-sejahtera",
          items: [
            { produk_id: dProdId, qty: 2, diskon_manual_persen: 15 },
            { produk_id: dProd2Id, qty: 1, diskon_manual_nominal: 30000 },
          ],
        },
      });
      assert.strictEqual(admManualDisc.status, 201);
      assert.strictEqual(admManualDisc.json.transaction.total, 240000);
      assert.strictEqual(admManualDisc.json.transaction.total_diskon, 60000);
      assert.strictEqual(
        admManualDisc.json.transaction.items[0].jenis_diskon,
        "manual_perusahaan",
      );
      assert.strictEqual(
        admManualDisc.json.transaction.items[1].harga_satuan,
        70000,
      );
      assert.strictEqual(
        admManualDisc.json.transaction.items[1].jenis_diskon,
        "manual_nominal",
      );
    });

    await test("Manual farmer sale (non-stock) supports buyer fields, item & nota discounts, gratis items, thermal receipt & RBAC", async () => {
      // Create a product with ZERO stock in every store
      const zeroStockProd = await req("POST", "/api/products", {
        token: adminToken,
        body: {
          kode: "MNF-ZERO",
          nama: "Pupuk Petani Zero Stok",
          satuan: "liter",
          harga_jual: 100000,
          diskon_perusahaan_persen: 10,
          diskon_perusahaan_nominal: 0,
        },
      });
      assert.strictEqual(zeroStockProd.status, 201);
      const zProdId = zeroStockProd.json.product.id;

      // Reject missing/invalid buyer name, address, phone, or empty items with 400
      for (const badBody of [
        {
          nama_pembeli: "",
          alamat_pembeli: "Desa Sukokerto",
          telepon_pembeli: "081234567890",
          items: [{ produk_id: zProdId, qty: 1 }],
        },
        {
          nama_pembeli: "Pak Joko",
          alamat_pembeli: "  ",
          telepon_pembeli: "081234567890",
          items: [{ produk_id: zProdId, qty: 1 }],
        },
        {
          nama_pembeli: "Pak Joko",
          alamat_pembeli: "Desa Sukokerto",
          telepon_pembeli: "0812",
          items: [{ produk_id: zProdId, qty: 1 }],
        },
        {
          nama_pembeli: "Pak Joko",
          alamat_pembeli: "Desa Sukokerto",
          telepon_pembeli: "081234567890",
          items: [],
        },
      ]) {
        const badRes = await req("POST", "/api/manual-sales", {
          token: userToken,
          body: badBody,
        });
        assert.strictEqual(badRes.status, 400);
      }

      const beforeBoot = await req("GET", "/api/bootstrap", {
        token: adminToken,
      });
      const beforeStocksJson = JSON.stringify(beforeBoot.json.stocks);
      const beforeMutCount = beforeBoot.json.mutations.length;

      // Record manual sale: 2x zProd (custom 15% = 85k/pcs, 30k disc) + 1x zProd GRATIS (100k bonus) + nota discount Rp 20.000 => total 150.000
      const created = await req("POST", "/api/manual-sales", {
        token: userToken,
        body: {
          client_sale_id: "mnf-client-001",
          nama_pembeli: "Pak Joko Petani",
          alamat_pembeli: "Dusun Krajan RT 02 RW 01 Kec. Pajarakan",
          telepon_pembeli: "0812-3456-7890",
          catatan: "Kirim sore ke lahan",
          items: [
            { produk_id: zProdId, qty: 2, diskon_manual_persen: 15 },
            { produk_id: zProdId, qty: 1, is_gratis: true },
          ],
          diskon_nota_tipe: "nominal",
          diskon_nota_nilai: 20000,
        },
      });
      assert.strictEqual(created.status, 201);
      const ms = created.json.manualSale;
      assert.ok(ms.nomor_nota.startsWith("MNF-"));
      assert.strictEqual(ms.nama_pembeli, "Pak Joko Petani");
      assert.strictEqual(ms.telepon_pembeli, "081234567890");
      assert.strictEqual(ms.subtotal_normal, 300000);
      assert.strictEqual(ms.diskon_item, 30000);
      assert.strictEqual(ms.diskon_nota_tipe, "nominal");
      assert.strictEqual(ms.diskon_nota_nominal, 20000);
      assert.strictEqual(ms.nilai_gratis, 100000);
      assert.strictEqual(ms.total, 150000);
      assert.strictEqual(ms.items.length, 2);
      assert.strictEqual(ms.items[0].is_gratis, false);
      assert.strictEqual(ms.items[0].harga_satuan, 85000);
      assert.strictEqual(ms.items[1].is_gratis, true);
      assert.strictEqual(ms.items[1].harga_satuan, 0);
      assert.strictEqual(ms.items[1].jenis_diskon, "gratis");

      // Idempotent retry returns 200 without duplicating
      const retry = await req("POST", "/api/manual-sales", {
        token: userToken,
        body: {
          client_sale_id: "mnf-client-001",
          nama_pembeli: "Pak Joko Petani",
          alamat_pembeli: "Dusun Krajan RT 02 RW 01 Kec. Pajarakan",
          telepon_pembeli: "0812-3456-7890",
          items: [{ produk_id: zProdId, qty: 2, diskon_manual_persen: 15 }],
        },
      });
      assert.strictEqual(retry.status, 200);
      assert.strictEqual(retry.json.manualSale.id, ms.id);

      // Verify NO store stock was touched and NO mutasi_stok rows were created
      const afterBoot = await req("GET", "/api/bootstrap", {
        token: adminToken,
      });
      assert.strictEqual(
        JSON.stringify(afterBoot.json.stocks),
        beforeStocksJson,
      );
      assert.strictEqual(afterBoot.json.mutations.length, beforeMutCount);

      // Verify 58mm & 80mm thermal receipts (company header, buyer details, GRATIS, DISKON NOTA, no SISA STOK, 3 feed lines)
      const rec58 = await req(
        "GET",
        `/api/manual-sales/${ms.id}/receipt?paper=58&copy=false`,
        { token: userToken },
      );
      assert.strictEqual(rec58.status, 200);
      assert.ok(rec58.json.receipt.lines.every((l) => l.length <= 32));
      assert.ok(rec58.json.receipt.text.includes("NOTA PENJUALAN PETANI"));
      assert.ok(rec58.json.receipt.text.includes("Pak Joko Petani"));
      assert.ok(rec58.json.receipt.text.includes("081234567890"));
      assert.ok(rec58.json.receipt.text.includes("GRATIS"));
      assert.ok(rec58.json.receipt.text.includes("DISKON NOTA"));
      assert.ok(rec58.json.receipt.text.includes("BONUS GRATIS"));
      assert.ok(rec58.json.receipt.text.includes("Non-Stok"));
      assert.ok(!rec58.json.receipt.text.includes("SISA STOK"));
      assert.deepStrictEqual(rec58.json.receipt.lines.slice(-3), ["", "", ""]);

      const rec80 = await req(
        "GET",
        `/api/manual-sales/${ms.id}/receipt?paper=80&copy=true`,
        { token: userToken },
      );
      assert.strictEqual(rec80.status, 200);
      assert.ok(rec80.json.receipt.lines.every((l) => l.length <= 48));
      assert.ok(rec80.json.receipt.text.includes("** SALINAN **"));

      // Other sales user cannot read Rina's manual sale or its receipt (403); Admin can read & reprint
      const otherSales = await req("POST", "/api/users", {
        token: adminToken,
        body: {
          nama: "Sales Pembanding",
          username: "sales.petani2",
          peran: "user",
          password: "2468",
        },
      });
      assert.strictEqual(otherSales.status, 201);
      const otherLogin = await req("POST", "/api/auth/login", {
        body: { username: "sales.petani2", password: "2468" },
      });
      assert.strictEqual(otherLogin.status, 200);
      const otherList = await req("GET", "/api/manual-sales", {
        token: otherLogin.json.accessToken,
      });
      assert.strictEqual(otherList.status, 200);
      assert.ok(!otherList.json.manualSales.some((x) => x.id === ms.id));
      assert.strictEqual(
        (
          await req("GET", `/api/manual-sales/${ms.id}/receipt`, {
            token: otherLogin.json.accessToken,
          })
        ).status,
        403,
      );

      const adminList = await req("GET", "/api/manual-sales", {
        token: adminToken,
      });
      assert.ok(adminList.json.manualSales.some((x) => x.id === ms.id));
      assert.strictEqual(
        (
          await req(
            "GET",
            `/api/manual-sales/${ms.id}/receipt?paper=58&copy=true`,
            { token: adminToken },
          )
        ).status,
        200,
      );
    });

    await test("Admin withdraws company stock & deletes stores cleanly with audit preservation", async () => {
      // 1) Clean store with 0 stock & 0 history deletes permanently
      const cleanStoreRes = await req("POST", "/api/stores", {
        token: adminToken,
        body: {
          nama: "Toko Hapus Bersih",
          alamat: "Jl. Sukokerto No. 11, Pajarakan",
          nama_pic: "Pak Hadi",
          kontak_pic: "081277778888",
          wilayah_nama: "Pajarakan Manual",
        },
      });
      assert.strictEqual(cleanStoreRes.status, 201);
      const cleanId = cleanStoreRes.json.store.id;

      // Sales user cannot withdraw stock or delete stores (403 + logged to log_audit)
      assert.strictEqual(
        (
          await req("POST", `/api/stores/${cleanId}/withdraw-stock`, {
            token: userToken,
            body: { withdraw_all: true },
          })
        ).status,
        403,
      );
      assert.strictEqual(
        (await req("DELETE", `/api/stores/${cleanId}`, { token: userToken }))
          .status,
        403,
      );

      // Unknown store returns 404
      assert.strictEqual(
        (
          await req("DELETE", "/api/stores/store-tidak-ada", {
            token: adminToken,
          })
        ).status,
        404,
      );

      const deletedClean = await req("DELETE", `/api/stores/${cleanId}`, {
        token: adminToken,
      });
      assert.strictEqual(deletedClean.status, 200);
      assert.strictEqual(deletedClean.json.deleted, true);
      assert.strictEqual(deletedClean.json.archived_history, false);
      assert.strictEqual(
        (await req("GET", `/api/stores/${cleanId}`, { token: adminToken }))
          .status,
        404,
      );

      // 2) Store that still has company products MUST be withdrawn before delete
      const stockedStoreRes = await req("POST", "/api/stores", {
        token: adminToken,
        body: {
          nama: "Toko Tarik Lalu Hapus",
          alamat: "Desa Sukokerto Pajarakan",
          nama_pic: "Pak Pras",
          kontak_pic: "081988887777",
          wilayah_nama: "Probolinggo Tarik",
        },
      });
      assert.strictEqual(stockedStoreRes.status, 201);
      const stockedId = stockedStoreRes.json.store.id;

      const restockRes = await req("POST", "/api/restocks", {
        token: adminToken,
        body: {
          toko_id: stockedId,
          items: [
            { produk_id: "prod-pk", qty: 5 },
            { produk_id: "prod-potassil", qty: 3 },
          ],
          catatan: "Stok perusahaan awal",
        },
      });
      assert.strictEqual(restockRes.status, 201);

      // Trying to delete while 8 company products are in store -> 409 STORE_HAS_STOCK with stocked_items
      const blockedDel = await req("DELETE", `/api/stores/${stockedId}`, {
        token: adminToken,
      });
      assert.strictEqual(blockedDel.status, 409);
      assert.strictEqual(blockedDel.json.code, "STORE_HAS_STOCK");
      assert.strictEqual(blockedDel.json.remaining_stock, 8);
      assert.strictEqual(blockedDel.json.stocked_items.length, 2);

      // Admin partially withdraws 2 pcs of prod-pk -> 6 remain
      const partialWithdraw = await req(
        "POST",
        `/api/stores/${stockedId}/withdraw-stock`,
        {
          token: adminToken,
          body: {
            items: [{ produk_id: "prod-pk", qty: 2 }],
            catatan: "Tarik sebagian",
          },
        },
      );
      assert.strictEqual(partialWithdraw.status, 200);
      assert.strictEqual(partialWithdraw.json.total_withdrawn, 2);
      assert.strictEqual(partialWithdraw.json.remaining_stock, 6);

      // Still blocked while 6 pcs remain
      assert.strictEqual(
        (await req("DELETE", `/api/stores/${stockedId}`, { token: adminToken }))
          .status,
        409,
      );

      // Even after deactivating the store, Admin can withdraw all remaining company products
      const deactStocked = await req(
        "PATCH",
        `/api/stores/${stockedId}/status`,
        {
          token: adminToken,
          body: { aktif: false, confirm_with_stock: true },
        },
      );
      assert.strictEqual(deactStocked.status, 200);

      const fullWithdraw = await req(
        "POST",
        `/api/stores/${stockedId}/withdraw-stock`,
        {
          token: adminToken,
          body: {
            withdraw_all: true,
            catatan: "Penarikan seluruh stok sebelum hapus",
          },
        },
      );
      assert.strictEqual(fullWithdraw.status, 200);
      assert.strictEqual(fullWithdraw.json.total_withdrawn, 6);
      assert.strictEqual(fullWithdraw.json.remaining_stock, 0);

      // Now store stock is 0: DELETE succeeds and preserves append-only mutation history
      const delAfterWithdraw = await req("DELETE", `/api/stores/${stockedId}`, {
        token: adminToken,
      });
      assert.strictEqual(delAfterWithdraw.status, 200);
      assert.strictEqual(delAfterWithdraw.json.deleted, true);
      assert.strictEqual(delAfterWithdraw.json.archived_history, true);

      const adminStoresAfter = await req("GET", "/api/stores", {
        token: adminToken,
      });
      assert.ok(
        !adminStoresAfter.json.stores.some((s) => s.id === stockedId),
        "Deleted store must be hidden from stores list",
      );

      const mutRes = await req("GET", `/api/mutations?toko_id=${stockedId}`, {
        token: adminToken,
      });
      assert.strictEqual(mutRes.status, 200);
      assert.ok(
        mutRes.json.mutations.some(
          (m) =>
            m.jenis === "keluar" &&
            m.toko_nama.includes("Toko Tarik Lalu Hapus"),
        ),
        "Append-only mutations remain traceable",
      );

      const audWithdraw = await req(
        "GET",
        "/api/audit-logs?aksi=toko.tarik_stok",
        { token: adminToken },
      );
      assert.ok(
        audWithdraw.json.auditLogs.some((a) => a.entitas_id === stockedId),
      );
      const audDel = await req("GET", "/api/audit-logs?aksi=toko.hapus", {
        token: adminToken,
      });
      assert.ok(
        audDel.json.auditLogs.some((a) => a.entitas_id === cleanId) &&
          audDel.json.auditLogs.some((a) => a.entitas_id === stockedId),
      );
    });

    await test("NFR-S3 User deactivation immediately revokes token & forbids deactivating last Admin", async () => {
      const badarAuth = await req("POST", "/api/auth/login", {
        body: { username: "badar@gmail.com", password: "admin123" },
      });
      assert.strictEqual(badarAuth.status, 200);
      const badarToken = badarAuth.json.accessToken;

      // Badar is the sole active Admin: deactivating the last active Admin MUST return 409
      const deactLastAdmin = await req(
        "PATCH",
        "/api/users/20000000-0000-4000-8000-000000000005/status",
        {
          token: badarToken,
          body: { aktif: false },
        },
      );
      assert.strictEqual(deactLastAdmin.status, 409);

      // Create a second Admin temporarily, verify deactivating it succeeds and revokes its token
      const secondAdmin = await req("POST", "/api/users", {
        token: badarToken,
        body: {
          nama: "Admin Cadangan",
          username: "admin.temp",
          peran: "admin",
          password: "AdminTemp123!",
        },
      });
      assert.strictEqual(secondAdmin.status, 201);
      const tempLogin = await req("POST", "/api/auth/login", {
        body: { username: "admin.temp", password: "AdminTemp123!" },
      });
      assert.strictEqual(tempLogin.status, 200);

      const deactTemp = await req(
        "PATCH",
        `/api/users/${secondAdmin.json.user.id}/status`,
        {
          token: badarToken,
          body: { aktif: false },
        },
      );
      assert.strictEqual(deactTemp.status, 200);
      assert.strictEqual(
        (
          await req("GET", "/api/auth/me", {
            token: tempLogin.json.accessToken,
          })
        ).status,
        403,
      );

      const deactUser = await req("PATCH", "/api/users/usr-rina/status", {
        token: badarToken,
        body: { aktif: false },
      });
      assert.strictEqual(deactUser.status, 200);

      const revokedCheck = await req("GET", "/api/auth/me", {
        token: userToken,
      });
      assert.strictEqual(revokedCheck.status, 403);
    });

    await test("Admin Edit Username/PIN & Delete Sales (Hard Delete vs Historical Archive)", async () => {
      const freshAdmin = await req("POST", "/api/auth/login", {
        body: { username: "badar@gmail.com", password: "admin123" },
      });
      assert.strictEqual(freshAdmin.status, 200);
      const freshAdminToken = freshAdmin.json.accessToken;

      // 1) Create a clean Sales account, update BOTH username and PIN via PATCH /api/users/:id
      const createRes = await req("POST", "/api/users", {
        token: freshAdminToken,
        body: {
          nama: "Sales Awal",
          username: "sales.awal",
          peran: "user",
          password: "1122",
        },
      });
      assert.strictEqual(createRes.status, 201);
      const salesEditId = createRes.json.user.id;

      const salesAwalLogin = await req("POST", "/api/auth/login", {
        body: { username: "sales.awal", password: "1122" },
      });
      assert.strictEqual(salesAwalLogin.status, 200);
      const salesAwalToken = salesAwalLogin.json.accessToken;

      // Reject RBAC Sales calling DELETE /api/users/:id (403)
      const rbacDel = await req("DELETE", `/api/users/${salesEditId}`, {
        token: salesAwalToken,
      });
      assert.strictEqual(rbacDel.status, 403);

      // Reject empty/spaced username (400), duplicate username (409), invalid Sales PIN (400)
      assert.strictEqual(
        (
          await req("PATCH", `/api/users/${salesEditId}`, {
            token: freshAdminToken,
            body: { username: "   " },
          })
        ).status,
        400,
      );
      assert.strictEqual(
        (
          await req("PATCH", `/api/users/${salesEditId}`, {
            token: freshAdminToken,
            body: { username: "sales spasi" },
          })
        ).status,
        400,
      );
      assert.strictEqual(
        (
          await req("PATCH", `/api/users/${salesEditId}`, {
            token: freshAdminToken,
            body: { username: "siti.sales" },
          })
        ).status,
        409,
      );
      assert.strictEqual(
        (
          await req("PATCH", `/api/users/${salesEditId}`, {
            token: freshAdminToken,
            body: { password: "123" },
          })
        ).status,
        400,
      );

      // Update nama, username, AND PIN simultaneously -> revokes previous token
      const patchBoth = await req("PATCH", `/api/users/${salesEditId}`, {
        token: freshAdminToken,
        body: { nama: "Sales Baru", username: "sales.baru", password: "6789" },
      });
      assert.strictEqual(patchBoth.status, 200);
      assert.strictEqual(patchBoth.json.user.nama, "Sales Baru");
      assert.strictEqual(patchBoth.json.user.username, "sales.baru");

      // Old token revoked immediately after username/PIN change; old username cannot log in; new credentials work
      assert.strictEqual(
        (await req("GET", "/api/auth/me", { token: salesAwalToken })).status,
        401,
      );
      assert.strictEqual(
        (
          await req("POST", "/api/auth/sales-login", {
            body: { username: "sales.awal", password: "1234" },
          })
        ).status,
        401,
      );
      const salesBaruAuth = await req("POST", "/api/auth/login", {
        body: { username: "sales.baru", password: "6789" },
      });
      assert.strictEqual(salesBaruAuth.status, 200);
      assert.strictEqual(salesBaruAuth.json.user.nama, "Sales Baru");
      assert.strictEqual(
        (
          await req("POST", "/api/auth/sales-login", {
            body: { username: "sales.baru", password: "6789" },
          })
        ).status,
        200,
      );

      // 2) Self-delete blocked (400), missing user returns 404
      assert.strictEqual(
        (
          await req(
            "DELETE",
            "/api/users/20000000-0000-4000-8000-000000000005",
            { token: freshAdminToken },
          )
        ).status,
        400,
      );
      assert.strictEqual(
        (
          await req("DELETE", "/api/users/does-not-exist", {
            token: freshAdminToken,
          })
        ).status,
        404,
      );

      // 3) Hard-delete unused Sales (0 transactions/mutations/manualSales)
      const delClean = await req("DELETE", `/api/users/${salesEditId}`, {
        token: freshAdminToken,
      });
      assert.strictEqual(delClean.status, 200);
      assert.strictEqual(delClean.json.deleted, true);
      assert.strictEqual(delClean.json.archived_history, false);
      assert.strictEqual(
        (
          await req("GET", "/api/auth/me", {
            token: salesBaruAuth.json.accessToken,
          })
        ).status,
        401,
      );
      assert.strictEqual(
        (
          await req("POST", "/api/auth/sales-login", {
            body: { username: "sales.baru", password: "6789" },
          })
        ).status,
        401,
      );
      assert.ok(
        !(
          await req("GET", "/api/users", { token: freshAdminToken })
        ).json.users.some((u) => u.id === salesEditId),
      );

      const delAud = await req("GET", "/api/audit-logs?aksi=pengguna.hapus", {
        token: freshAdminToken,
      });
      assert.ok(
        delAud.json.auditLogs.some(
          (a) =>
            a.entitas_id === salesEditId &&
            a.nilai_lama?.username === "sales.baru",
        ),
      );

      // 4) Reuse freed username, record manual sale history, then delete -> archives staff name without FK breakage
      const reuseSales = await req("POST", "/api/users", {
        token: freshAdminToken,
        body: {
          nama: "Sales Hist Arsip",
          username: "sales.baru",
          peran: "user",
          password: "5566",
        },
      });
      assert.strictEqual(reuseSales.status, 201);
      const reuseId = reuseSales.json.user.id;
      const reuseLogin = await req("POST", "/api/auth/login", {
        body: { username: "sales.baru", password: "5566" },
      });
      assert.strictEqual(reuseLogin.status, 200);

      const msCreated = await req("POST", "/api/manual-sales", {
        token: reuseLogin.json.accessToken,
        body: {
          client_sale_id: "mnf-del-user-01",
          nama_pembeli: "Pak Arsip Tani",
          alamat_pembeli: "Desa Sukokerto Pajarakan",
          telepon_pembeli: "081211112222",
          items: [{ produk_id: "prod-pk", qty: 1 }],
        },
      });
      assert.strictEqual(msCreated.status, 201);

      const delHist = await req("DELETE", `/api/users/${reuseId}`, {
        token: freshAdminToken,
      });
      assert.strictEqual(delHist.status, 200);
      assert.strictEqual(delHist.json.deleted, true);
      assert.strictEqual(delHist.json.archived_history, true);
      assert.strictEqual(
        (
          await req("GET", "/api/auth/me", {
            token: reuseLogin.json.accessToken,
          })
        ).status,
        401,
      );
      assert.strictEqual(
        (
          await req("POST", "/api/auth/sales-login", {
            body: { username: "sales.baru", password: "5566" },
          })
        ).status,
        401,
      );

      const manualAfterDel = await req("GET", "/api/manual-sales", {
        token: freshAdminToken,
      });
      const preservedMs = manualAfterDel.json.manualSales.find(
        (m) => m.id === msCreated.json.manualSale.id,
      );
      assert.ok(
        preservedMs,
        "Manual sale remains intact after deleting Sales account",
      );
      assert.strictEqual(preservedMs.petugas, "Sales Hist Arsip");

      // Reusing username again even after historical archive must succeed without 409
      const reuseAgain = await req("POST", "/api/users", {
        token: freshAdminToken,
        body: {
          nama: "Sales Pengganti",
          username: "sales.baru",
          peran: "user",
          password: "9988",
        },
      });
      assert.strictEqual(reuseAgain.status, 201);

      // 5) Deleting Sales with existing store transactions & mutations (usr-rina) preserves history in ledger & receipts
      const delRina = await req("DELETE", "/api/users/usr-rina", {
        token: freshAdminToken,
      });
      assert.strictEqual(delRina.status, 200);
      assert.strictEqual(delRina.json.deleted, true);
      assert.strictEqual(delRina.json.archived_history, true);

      const txAfter = await req("GET", "/api/transactions", {
        token: freshAdminToken,
      });
      assert.ok(
        txAfter.json.transactions.some(
          (t) => t.petugas_id === "usr-rina" && t.petugas === "Rina Kartika",
        ),
        "Deleted Sales name preserved on transactions",
      );
      const mutAfter = await req("GET", "/api/mutations", {
        token: freshAdminToken,
      });
      assert.ok(
        mutAfter.json.mutations.some(
          (m) => m.pengguna_id === "usr-rina" && m.pengguna === "Rina Kartika",
        ),
        "Deleted Sales name preserved on mutations",
      );
    });

    await test("Admin Deposit Verification (Uang Diterima) covers store deposits & manual farmer sales with RBAC", async () => {
      const freshAdmin = await req("POST", "/api/auth/login", {
        body: { username: "badar@gmail.com", password: "admin123" },
      });
      assert.strictEqual(freshAdmin.status, 200);
      const freshAdminToken = freshAdmin.json.accessToken;

      const freshSales = await req("POST", "/api/auth/sales-login", {
        body: { username: "sales.baru", password: "9988" },
      });
      assert.strictEqual(freshSales.status, 200);
      const freshSalesToken = freshSales.json.accessToken;

      // Seed active store stock then record store deposit tx and manual farmer sale as Sales
      const addStore = await req("POST", "/api/stores", {
        token: freshAdminToken,
        body: {
          nama: "Toko Setoran Test",
          nama_pic: "Pak Setor",
          kontak_pic: "081234560001",
          wilayah_nama: "Probolinggo",
          alamat: "Jl. Sukokerto",
        },
      });
      assert.strictEqual(addStore.status, 201);
      const depStoreId = addStore.json.store.id;

      const rs = await req("POST", "/api/restocks", {
        token: freshAdminToken,
        body: {
          toko_id: depStoreId,
          items: [{ produk_id: "prod-pk", qty: 5 }],
          catatan: "Stok test setoran",
        },
      });
      assert.strictEqual(rs.status, 201);

      const salesTx = await req("POST", "/api/transactions", {
        token: freshSalesToken,
        body: {
          client_tx_id: "dep-tx-01",
          toko_id: depStoreId,
          nama_pembeli: "Pak Setor",
          items: [{ produk_id: "prod-pk", qty: 2 }],
        },
      });
      assert.strictEqual(salesTx.status, 201);
      const depTxId = salesTx.json.transaction.id;
      assert.strictEqual(salesTx.json.transaction.setoran_diterima, false);
      assert.strictEqual(salesTx.json.transaction.setoran_diterima_pada, null);

      const salesManual = await req("POST", "/api/manual-sales", {
        token: freshSalesToken,
        body: {
          client_sale_id: "dep-mnf-01",
          nama_pembeli: "Pak Tani Setor",
          alamat_pembeli: "Desa Sukokerto Pajarakan",
          telepon_pembeli: "081299998888",
          items: [{ produk_id: "prod-pk", qty: 1 }],
        },
      });
      assert.strictEqual(salesManual.status, 201);
      const depManualId = salesManual.json.manualSale.id;
      assert.strictEqual(salesManual.json.manualSale.setoran_diterima, false);

      // Sales cannot self-verify cash deposit -> 403
      const forbidTx = await req(
        "PATCH",
        `/api/transactions/${depTxId}/verify-deposit`,
        {
          token: freshSalesToken,
          body: { diterima: true, catatan: "Coba verifikasi sendiri" },
        },
      );
      assert.strictEqual(forbidTx.status, 403);
      const forbidManual = await req(
        "PATCH",
        `/api/manual-sales/${depManualId}/verify-deposit`,
        {
          token: freshSalesToken,
          body: { diterima: true },
        },
      );
      assert.strictEqual(forbidManual.status, 403);

      // Pending filters include both unverified items
      const pendingTxList = await req(
        "GET",
        "/api/transactions?setoran=pending",
        { token: freshAdminToken },
      );
      assert.ok(pendingTxList.json.transactions.some((t) => t.id === depTxId));
      const pendingManList = await req(
        "GET",
        "/api/manual-sales?setoran=pending",
        { token: freshAdminToken },
      );
      assert.ok(
        pendingManList.json.manualSales.some((m) => m.id === depManualId),
      );

      // Offline conflict transaction cannot be verified until reconciled -> 409
      const conflictTx = await req("POST", "/api/sync/batch", {
        token: freshSalesToken,
        body: {
          operations: [
            {
              id: "op-dep-conflict",
              type: "sale",
              waktu_kejadian: new Date().toISOString(),
              payload: {
                client_tx_id: "dep-tx-conflict",
                toko_id: depStoreId,
                items: [{ produk_id: "prod-pk", qty: 99 }],
              },
            },
          ],
        },
      });
      assert.strictEqual(conflictTx.status, 200);
      const conflictTxId = conflictTx.json.results[0].result.transaction.id;
      const conflictVerify = await req(
        "PATCH",
        `/api/transactions/${conflictTxId}/verify-deposit`,
        {
          token: freshAdminToken,
          body: { diterima: true },
        },
      );
      assert.strictEqual(conflictVerify.status, 409);

      // Admin verifies store deposit receipt
      const verTx = await req(
        "PATCH",
        `/api/transactions/${depTxId}/verify-deposit`,
        {
          token: freshAdminToken,
          body: { diterima: true, catatan: "Tunai diterima di kantor" },
        },
      );
      assert.strictEqual(verTx.status, 200);
      assert.strictEqual(verTx.json.transaction.setoran_diterima, true);
      assert.strictEqual(verTx.json.transaction.setoran_diterima_oleh, "Badar");
      assert.strictEqual(
        verTx.json.transaction.catatan_setoran,
        "Tunai diterima di kantor",
      );
      assert.ok(verTx.json.transaction.setoran_diterima_pada);

      // Admin verifies manual farmer sale deposit receipt
      const verManual = await req(
        "PATCH",
        `/api/manual-sales/${depManualId}/verify-deposit`,
        {
          token: freshAdminToken,
          body: { diterima: true, catatan: "Transfer BRI terkonfirmasi" },
        },
      );
      assert.strictEqual(verManual.status, 200);
      assert.strictEqual(verManual.json.manualSale.setoran_diterima, true);
      assert.strictEqual(
        verManual.json.manualSale.catatan_setoran,
        "Transfer BRI terkonfirmasi",
      );

      // Sales immediately reads verified status in bootstrap & filtered lists, plus Admin metrics
      const salesBoot = await req("GET", "/api/bootstrap", {
        token: freshSalesToken,
      });
      assert.strictEqual(
        salesBoot.json.transactions.find((t) => t.id === depTxId)
          ?.setoran_diterima,
        true,
      );
      assert.strictEqual(
        salesBoot.json.manualSales.find((m) => m.id === depManualId)
          ?.setoran_diterima,
        true,
      );
      const verifiedTxFilter = await req(
        "GET",
        "/api/transactions?setoran=diterima",
        { token: freshAdminToken },
      );
      assert.ok(
        verifiedTxFilter.json.transactions.some((t) => t.id === depTxId),
      );
      const metricsRes = await req("GET", "/api/admin/metrics", {
        token: freshAdminToken,
      });
      assert.ok(
        metricsRes.json.verifiedDepositCount >= 2 &&
          metricsRes.json.verifiedDepositAmount >=
            salesTx.json.transaction.total + salesManual.json.manualSale.total,
      );

      // Audit log records setoran.verifikasi and Admin can revert status back to pending
      const logs = await req("GET", "/api/audit-logs?aksi=setoran.verifikasi", {
        token: freshAdminToken,
      });
      assert.ok(
        logs.json.auditLogs.length >= 2,
        "Deposit verification must write setoran.verifikasi audit entries",
      );

      const revertManual = await req(
        "PATCH",
        `/api/manual-sales/${depManualId}/verify-deposit`,
        {
          token: freshAdminToken,
          body: { diterima: false, catatan: "Cek mutasi bank ulang" },
        },
      );
      assert.strictEqual(revertManual.status, 200);
      assert.strictEqual(revertManual.json.manualSale.setoran_diterima, false);
      assert.strictEqual(
        revertManual.json.manualSale.setoran_diterima_pada,
        null,
      );
      assert.strictEqual(
        revertManual.json.manualSale.catatan_setoran,
        "Cek mutasi bank ulang",
      );
    });

    await test("7.9 Nightly Integrity Check verifies 0 discrepancies against mutasi_stok ledger", async () => {
      const freshAdmin = await req("POST", "/api/auth/login", {
        body: { username: "badar@gmail.com", password: "admin123" },
      });
      const check = await req("POST", "/api/admin/integrity-check", {
        token: freshAdmin.json.accessToken,
        body: {},
      });
      assert.strictEqual(check.status, 200);
      assert.strictEqual(check.json.ok, true);
      assert.strictEqual(check.json.discrepancies.length, 0);
    });

    await test("Security Hardening: static allowlist blocks traversal/case/config, security headers set, change-password & verify-pin rate-limited, XSS IDs & bool qty rejected", async () => {
      // 1) Traversal, case-variation & internal root file guards
      for (const badPath of [
        "/./data/db.json",
        "/DATA/db.json",
        "/Lib/db.js",
        "/x/../lib/db.js",
        "/server.js",
        "/package.json",
        "/prd.md",
      ]) {
        const res = await req("GET", badPath);
        assert.strictEqual(
          res.status,
          403,
          `Expected 403 for ${badPath}, got ${res.status}`,
        );
        assert.strictEqual(
          res.headers.get("x-content-type-options"),
          "nosniff",
        );
        assert.strictEqual(res.headers.get("x-frame-options"), "DENY");
      }

      // 2) Security headers present on HTML & API
      const homeHtml = await req("GET", "/");
      assert.strictEqual(homeHtml.status, 200);
      assert.ok(homeHtml.headers.get("content-security-policy"));
      assert.strictEqual(homeHtml.headers.get("x-frame-options"), "DENY");

      // 3) Unauthenticated GET /api does not expose admin-only routes
      const anonCat = await req("GET", "/api");
      assert.strictEqual(anonCat.status, 200);
      assert.ok(!anonCat.json.routes.includes("POST /api/admin/reset-demo"));

      // 4) change-password rejects missing oldPassword/oldPin
      const salesAuth = await req("POST", "/api/auth/sales-login", {
        body: { username: "sales.baru", password: "9988" },
      });
      assert.strictEqual(salesAuth.status, 200);
      const salesTokenNow = salesAuth.json.accessToken;
      const noOldPw = await req("POST", "/api/auth/change-password", {
        token: salesTokenNow,
        body: { newPassword: "7777" },
      });
      assert.strictEqual(noOldPw.status, 400);

      // 5) Malicious XSS client ID / nomor_nota & boolean qty rejected with 400
      const badTxId = await req("POST", "/api/transactions", {
        token: salesTokenNow,
        body: {
          id: "<img src=x onerror=alert(1)>",
          toko_id: "store-sejahtera",
          items: [{ produk_id: "prod-pk", qty: 1 }],
        },
      });
      assert.strictEqual(badTxId.status, 400);

      const boolQty = await req("POST", "/api/transactions", {
        token: salesTokenNow,
        body: {
          id: "tx-bool-qty",
          toko_id: "store-sejahtera",
          items: [{ produk_id: "prod-pk", qty: true }],
        },
      });
      assert.strictEqual(boolQty.status, 400);

      // 6) verify-pin is rate limited after 5 consecutive wrong tries (429)
      for (let i = 0; i < 5; i++) {
        const failPin = await req("POST", "/api/auth/verify-pin", {
          token: salesTokenNow,
          body: { pin: "0000" },
        });
        assert.strictEqual(failPin.status, 401);
      }
      const lockedPin = await req("POST", "/api/auth/verify-pin", {
        token: salesTokenNow,
        body: { pin: "9988" },
      });
      assert.strictEqual(lockedPin.status, 429);
    });

    await test("1-Month Receipt History (?period=1m) returns receipts from last 1 month sorted newest-first and excludes older archives", async () => {
      const adm = await req("POST", "/api/auth/login", {
        body: { username: "badar@gmail.com", password: "admin123" },
      });
      assert.strictEqual(adm.status, 200);
      const admTok = adm.json.accessToken;

      const sls = await req("POST", "/api/auth/sales-login", {
        body: { username: "sales.baru", password: "9988" },
      });
      assert.strictEqual(sls.status, 200);
      const slsTok = sls.json.accessToken;

      const dayAgo = (days) =>
        new Date(Date.now() - days * 86400000).toISOString();
      const recentDateOnly = dayAgo(5).slice(0, 10);
      const oldDateOnly = dayAgo(70).slice(0, 10);

      // Seed stock & two restocks (5 days ago vs 70 days ago)
      const rOld = await req("POST", "/api/restocks", {
        token: admTok,
        body: {
          client_batch_id: "batch-old-70d",
          toko_id: "store-sejahtera",
          tanggal: oldDateOnly,
          items: [{ produk_id: "prod-pk", qty: 5 }],
        },
      });
      assert.strictEqual(rOld.status, 201);
      const rRecent = await req("POST", "/api/restocks", {
        token: admTok,
        body: {
          client_batch_id: "batch-recent-5d",
          toko_id: "store-sejahtera",
          tanggal: recentDateOnly,
          items: [{ produk_id: "prod-pk", qty: 5 }],
        },
      });
      assert.strictEqual(rRecent.status, 201);

      const restocks1m = await req("GET", "/api/restocks?period=1m", {
        token: admTok,
      });
      assert.strictEqual(restocks1m.status, 200);
      assert.ok(
        restocks1m.json.restocks.some((m) => m.batch_id === "batch-recent-5d"),
      );
      assert.ok(
        !restocks1m.json.restocks.some((m) => m.batch_id === "batch-old-70d"),
      );

      // Record store transactions (65 days ago vs 10 days ago)
      const txOld = await req("POST", "/api/transactions", {
        token: slsTok,
        body: {
          id: "tx-hist-old-65d",
          toko_id: "store-sejahtera",
          items: [{ produk_id: "prod-pk", qty: 1 }],
          waktu_kejadian: dayAgo(65),
        },
      });
      assert.strictEqual(txOld.status, 201);
      const txMid = await req("POST", "/api/transactions", {
        token: slsTok,
        body: {
          id: "tx-hist-10d",
          toko_id: "store-sejahtera",
          items: [{ produk_id: "prod-pk", qty: 1 }],
          waktu_kejadian: dayAgo(10),
        },
      });
      assert.strictEqual(txMid.status, 201);

      const tx1m = await req("GET", "/api/transactions?period=1m", {
        token: slsTok,
      });
      assert.strictEqual(tx1m.status, 200);
      assert.ok(tx1m.json.transactions.some((t) => t.id === "tx-hist-10d"));
      assert.ok(
        !tx1m.json.transactions.some((t) => t.id === "tx-hist-old-65d"),
      );

      // Record manual farmer sales (65 days ago vs 3 days ago)
      const mOld = await req("POST", "/api/manual-sales", {
        token: slsTok,
        body: {
          client_sale_id: "mnf-old-65d",
          nama_pembeli: "Petani Lama",
          alamat_pembeli: "Desa Lama",
          telepon_pembeli: "081234567891",
          items: [{ produk_id: "prod-pk", qty: 1 }],
          waktu_kejadian: dayAgo(65),
        },
      });
      assert.strictEqual(mOld.status, 201);
      const mNew = await req("POST", "/api/manual-sales", {
        token: slsTok,
        body: {
          client_sale_id: "mnf-recent-3d",
          nama_pembeli: "Petani Baru",
          alamat_pembeli: "Desa Baru",
          telepon_pembeli: "081234567892",
          items: [{ produk_id: "prod-pk", qty: 1 }],
          waktu_kejadian: dayAgo(3),
        },
      });
      assert.strictEqual(mNew.status, 201);

      const man1m = await req("GET", "/api/manual-sales?period=1m", {
        token: slsTok,
      });
      assert.strictEqual(man1m.status, 200);
      assert.ok(man1m.json.manualSales.some((m) => m.id === "mnf-recent-3d"));
      assert.ok(!man1m.json.manualSales.some((m) => m.id === "mnf-old-65d"));

      // Bootstrap exposes storeMonthlyProductSales excluding > 1 month sales and inactive stores for Sales
      const bootSls = await req("GET", "/api/bootstrap", { token: slsTok });
      assert.strictEqual(bootSls.status, 200);
      assert.ok(
        bootSls.json.storeMonthlyProductSales &&
          typeof bootSls.json.storeMonthlyProductSales === "object",
      );
      assert.ok(
        (bootSls.json.storeMonthlyProductSales["store-sejahtera"]?.[
          "prod-pk"
        ] || 0) >= 1,
      );
      assert.strictEqual(
        bootSls.json.storeMonthlyProductSales["store-lama"],
        undefined,
        "Sales bootstrap monthly store sales must exclude inactive stores",
      );
    });

    await test("Forgot password via registered email: user email management, OTP security, cooldown, role rules, and session revocation", async () => {
      // 1. Verify email template builder escapes HTML & formats OTP cleanly
      const tpl = buildPasswordResetOtpEmail({
        nama: "Badar <Admin>",
        username: "badar@gmail.com",
        peran: "admin",
        code: "654321",
        expiresMinutes: 15,
      });
      assert.ok(tpl.subject.includes("Password Admin"));
      assert.ok(tpl.text.includes("654321"));
      assert.ok(tpl.html.includes("Badar &lt;Admin&gt;"));
      assert.strictEqual(
        isEmailConfigured({}),
        false,
        "Empty env must report email unconfigured",
      );
      assert.strictEqual(
        isEmailConfigured({ SMTP_HOST: "smtp.example.com" }),
        true,
      );
      assert.strictEqual(
        isEmailConfigured({ RESEND_API_KEY: "re_test_123" }),
        true,
      );

      // 2. Unconfigured server returns 503 cleanly on forgot-password
      const savedEnv = {
        SMTP_HOST: process.env.SMTP_HOST,
        RESEND_API_KEY: process.env.RESEND_API_KEY,
      };
      delete process.env.SMTP_HOST;
      delete process.env.RESEND_API_KEY;
      const uncfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "stokku-nocfg-"));
      const uncfgApp = createAppServer({
        dbPath: path.join(uncfgDir, "db.json"),
        enableSupabase: false,
        resetCooldownMs: 60000,
      });
      await new Promise((r) => uncfgApp.server.listen(0, "127.0.0.1", r));
      const uncfgUrl = `http://127.0.0.1:${uncfgApp.server.address().port}`;
      try {
        const uncfgRes = await fetch(`${uncfgUrl}/api/auth/forgot-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: "badar@gmail.com", scope: "admin" }),
        });
        assert.strictEqual(uncfgRes.status, 503);
      } finally {
        uncfgApp.server.close();
        fs.rmSync(uncfgDir, { recursive: true, force: true });
        if (savedEnv.SMTP_HOST !== undefined)
          process.env.SMTP_HOST = savedEnv.SMTP_HOST;
        if (savedEnv.RESEND_API_KEY !== undefined)
          process.env.RESEND_API_KEY = savedEnv.RESEND_API_KEY;
      }

      // 3. Dedicated test server with captured emailSender
      const sentEmails = [];
      const fpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stokku-fp-"));
      const fpApp = createAppServer({
        dbPath: path.join(fpDir, "db.json"),
        enableSupabase: false,
        resetCooldownMs: 0,
        emailSender: async (payload) => {
          sentEmails.push(payload);
        },
      });
      await new Promise((r) => fpApp.server.listen(0, "127.0.0.1", r));
      const fpUrl = `http://127.0.0.1:${fpApp.server.address().port}`;
      const fpReq = async (m, u, { token: t, body: b } = {}) => {
        const headers = { "Content-Type": "application/json" };
        if (t) headers.Authorization = `Bearer ${t}`;
        const r = await fetch(`${fpUrl}${u}`, {
          method: m,
          headers,
          body: b !== undefined ? JSON.stringify(b) : undefined,
        });
        const text = await r.text();
        let json = null;
        try {
          json = JSON.parse(text);
        } catch (_) {}
        return { status: r.status, json, text };
      };

      try {
        // Static asset & UI wiring checks
        const jsAsset = await fetch(`${fpUrl}/ui-forgot-password.js`);
        const cssAsset = await fetch(`${fpUrl}/ui-forgot-password.css`);
        const admHtml = await (await fetch(`${fpUrl}/admin.html`)).text();
        const dashHtml = await (await fetch(`${fpUrl}/dashboard.html`)).text();
        assert.strictEqual(jsAsset.status, 200);
        assert.strictEqual(cssAsset.status, 200);
        assert.ok(admHtml.includes('id="adminForgotPasswordBtn"'));
        assert.ok(admHtml.includes('id="userEmailInput"'));
        assert.ok(admHtml.includes("ui-forgot-password.js"));
        assert.ok(dashHtml.includes('id="salesForgotPinBtn"'));
        assert.ok(dashHtml.includes("ui-forgot-password.js"));

        // Login as Admin and verify seeded admin email
        const admLogin = await fpReq("POST", "/api/auth/login", {
          body: { username: "badar@gmail.com", password: "admin123" },
        });
        assert.strictEqual(admLogin.status, 200);
        assert.strictEqual(admLogin.json.user.email, "badar@gmail.com");
        const fpAdmToken = admLogin.json.accessToken;

        // Admin creates Sales user with verification email & duplicate email is rejected
        const createAni = await fpReq("POST", "/api/users", {
          token: fpAdmToken,
          body: {
            nama: "Ani Sales",
            username: "ani.sales",
            email: "Ani@Toko.ID",
            peran: "user",
            pin: "4321",
          },
        });
        assert.strictEqual(createAni.status, 201);
        assert.strictEqual(createAni.json.user.email, "ani@toko.id");

        const dupEmail = await fpReq("POST", "/api/users", {
          token: fpAdmToken,
          body: {
            nama: "Dup User",
            username: "dup.sales",
            email: "ani@toko.id",
            peran: "user",
            pin: "9999",
          },
        });
        assert.strictEqual(dupEmail.status, 409);

        // Admin edits rina.sales to register email rina@toko.id
        const patchRina = await fpReq("PATCH", "/api/users/usr-rina", {
          token: fpAdmToken,
          body: { email: "rina@toko.id" },
        });
        assert.strictEqual(patchRina.status, 200);
        assert.strictEqual(patchRina.json.user.email, "rina@toko.id");

        // Rina logs in first so we verify session revocation after email reset
        const rinaOldLogin = await fpReq("POST", "/api/auth/sales-login", {
          body: { username: "rina.sales", pin: "1234" },
        });
        assert.strictEqual(rinaOldLogin.status, 200);
        const rinaOldToken = rinaOldLogin.json.accessToken;

        // Request OTP for unregistered email returns neutral 200 and sends NO email
        const ghostRes = await fpReq("POST", "/api/auth/forgot-password", {
          body: { email: "tidakada@toko.id", scope: "user" },
        });
        assert.strictEqual(ghostRes.status, 200);
        assert.strictEqual(sentEmails.length, 0);

        // Request OTP for rina@toko.id (Sales scope)
        const rinaForgot = await fpReq("POST", "/api/auth/forgot-password", {
          body: { email: "Rina@Toko.ID", scope: "user" },
        });
        assert.strictEqual(rinaForgot.status, 200);
        assert.strictEqual(sentEmails.length, 1);
        const rinaMail = sentEmails[0];
        assert.strictEqual(rinaMail.to, "rina@toko.id");
        const rinaOtp = rinaMail.meta.code;
        assert.ok(/^\d{6}$/.test(rinaOtp));
        assert.ok(
          !rinaForgot.text.includes(rinaOtp),
          "API response must never leak OTP code",
        );
        assert.ok(
          !JSON.stringify(fpApp.db.data.passwordResetTokens).includes(rinaOtp),
          "Reset OTP must be hashed at rest, never stored in plaintext",
        );

        // Wrong OTP fails with 400
        const wrongOtp = String((Number(rinaOtp) + 1) % 1000000).padStart(
          6,
          "0",
        );
        const badOtpRes = await fpReq(
          "POST",
          "/api/auth/reset-password-email",
          {
            body: {
              email: "rina@toko.id",
              code: wrongOtp,
              newPassword: "8899",
              scope: "user",
            },
          },
        );
        assert.strictEqual(badOtpRes.status, 400);

        // Cross-scope (admin scope on sales account) fails cleanly
        const wrongScopeRes = await fpReq(
          "POST",
          "/api/auth/reset-password-email",
          {
            body: {
              email: "rina@toko.id",
              code: rinaOtp,
              newPassword: "ValidAdminPass123",
              scope: "admin",
            },
          },
        );
        assert.strictEqual(wrongScopeRes.status, 400);

        // Invalid non-numeric PIN for Sales rejected cleanly
        const invalidPinRes = await fpReq(
          "POST",
          "/api/auth/reset-password-email",
          {
            body: {
              email: "rina@toko.id",
              code: rinaOtp,
              newPassword: "abcd",
              scope: "user",
            },
          },
        );
        assert.strictEqual(invalidPinRes.status, 400);

        // Valid OTP + valid 4-digit PIN resets PIN & revokes old token
        const resetRinaOk = await fpReq(
          "POST",
          "/api/auth/reset-password-email",
          {
            body: {
              email: "rina@toko.id",
              code: rinaOtp,
              newPassword: "8899",
              scope: "user",
            },
          },
        );
        assert.strictEqual(resetRinaOk.status, 200);
        assert.strictEqual(resetRinaOk.json.username, "rina.sales");
        assert.strictEqual(resetRinaOk.json.role, "user");

        // Old access token must be revoked immediately (token_version incremented)
        const oldMe = await fpReq("GET", "/api/auth/me", {
          token: rinaOldToken,
        });
        assert.strictEqual(oldMe.status, 401);

        // Reusing OTP fails (single-use token consumed)
        const replayRes = await fpReq(
          "POST",
          "/api/auth/reset-password-email",
          {
            body: {
              email: "rina@toko.id",
              code: rinaOtp,
              newPassword: "7766",
              scope: "user",
            },
          },
        );
        assert.strictEqual(replayRes.status, 400);

        // Old PIN rejected, new PIN logs in cleanly
        const rinaFailOldPin = await fpReq("POST", "/api/auth/sales-login", {
          body: { username: "rina.sales", pin: "1234" },
        });
        assert.strictEqual(rinaFailOldPin.status, 401);
        const rinaNewPinOk = await fpReq("POST", "/api/auth/sales-login", {
          body: { username: "rina.sales", pin: "8899" },
        });
        assert.strictEqual(rinaNewPinOk.status, 200);

        // Admin forgot-password flow via badar@gmail.com
        const admForgot = await fpReq("POST", "/api/auth/forgot-password", {
          body: { email: "badar@gmail.com", scope: "admin" },
        });
        assert.strictEqual(admForgot.status, 200);
        assert.strictEqual(sentEmails.length, 2);
        const admOtp = sentEmails[1].meta.code;

        const weakAdmPw = await fpReq(
          "POST",
          "/api/auth/reset-password-email",
          {
            body: {
              email: "badar@gmail.com",
              code: admOtp,
              newPassword: "short",
              scope: "admin",
            },
          },
        );
        assert.strictEqual(weakAdmPw.status, 400);

        const resetAdmOk = await fpReq(
          "POST",
          "/api/auth/reset-password-email",
          {
            body: {
              email: "badar@gmail.com",
              code: admOtp,
              newPassword: "NewAdminPass99",
              scope: "admin",
            },
          },
        );
        assert.strictEqual(resetAdmOk.status, 200);

        const admNewLogin = await fpReq("POST", "/api/auth/login", {
          body: { username: "badar@gmail.com", password: "NewAdminPass99" },
        });
        assert.strictEqual(admNewLogin.status, 200);

        // Max-attempt brute-force guard (5 wrong OTP guesses invalidates token)
        const lockReq = await fpReq("POST", "/api/auth/forgot-password", {
          body: { email: "ani@toko.id", scope: "user" },
        });
        assert.strictEqual(lockReq.status, 200);
        const aniOtp = sentEmails[sentEmails.length - 1].meta.code;
        const badAniOtp = String((Number(aniOtp) + 7) % 1000000).padStart(
          6,
          "0",
        );
        for (let i = 0; i < 5; i++) {
          const miss = await fpReq("POST", "/api/auth/reset-password-email", {
            body: {
              email: "ani@toko.id",
              code: badAniOtp,
              newPassword: "5566",
              scope: "user",
            },
          });
          assert.strictEqual(miss.status, 400);
        }
        // Even the real OTP is now invalidated after 5 failed attempts
        const afterBurn = await fpReq(
          "POST",
          "/api/auth/reset-password-email",
          {
            body: {
              email: "ani@toko.id",
              code: aniOtp,
              newPassword: "5566",
              scope: "user",
            },
          },
        );
        assert.strictEqual(afterBurn.status, 400);
      } finally {
        fpApp.server.close();
        fs.rmSync(fpDir, { recursive: true, force: true });
      }

      // 4. Cooldown enforcement (429 on immediate repeat) & loopback SMTP protocol test
      let smtpTranscript = "";
      const smtpServer = net.createServer((sock) => {
        let readingData = false;
        let dataBuf = "";
        sock.write("220 stokku.mock.smtp ESMTP\r\n");
        let buf = "";
        sock.on("data", (chunk) => {
          const str = chunk.toString("utf8");
          smtpTranscript += str;
          if (readingData) {
            dataBuf += str;
            if (dataBuf.includes("\r\n.\r\n")) {
              readingData = false;
              sock.write("250 2.0.0 OK queued\r\n");
            }
            return;
          }
          buf += str;
          const lines = buf.split(/\r?\n/);
          buf = lines.pop();
          for (const line of lines) {
            const upper = line.toUpperCase();
            if (upper.startsWith("EHLO")) {
              sock.write("250-stokku.mock.smtp\r\n250 AUTH PLAIN LOGIN\r\n");
            } else if (upper.startsWith("AUTH ")) {
              sock.write("235 2.7.0 Authentication successful\r\n");
            } else if (
              upper.startsWith("MAIL FROM:") ||
              upper.startsWith("RCPT TO:")
            ) {
              sock.write("250 2.1.0 OK\r\n");
            } else if (upper === "DATA") {
              readingData = true;
              dataBuf = "";
              sock.write("354 Start mail input\r\n");
            } else if (upper === "QUIT") {
              sock.write("221 Bye\r\n");
              sock.end();
            }
          }
        });
      });
      await new Promise((r) => smtpServer.listen(0, "127.0.0.1", r));
      const smtpPort = smtpServer.address().port;

      const cdDir = fs.mkdtempSync(path.join(os.tmpdir(), "stokku-cd-"));
      const cdApp = createAppServer({
        dbPath: path.join(cdDir, "db.json"),
        enableSupabase: false,
        resetCooldownMs: 60000,
        emailSender: (msg) =>
          sendMail(msg, {
            SMTP_HOST: "127.0.0.1",
            SMTP_PORT: String(smtpPort),
            SMTP_SECURE: "false",
            SMTP_USER: "mailer@stokku.test",
            SMTP_PASS: "secret123",
            SMTP_FROM: "StokKu <mailer@stokku.test>",
          }),
      });
      await new Promise((r) => cdApp.server.listen(0, "127.0.0.1", r));
      const cdUrl = `http://127.0.0.1:${cdApp.server.address().port}`;
      try {
        const r1 = await fetch(`${cdUrl}/api/auth/forgot-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: "badar@gmail.com", scope: "admin" }),
        });
        assert.strictEqual(r1.status, 200);
        assert.ok(smtpTranscript.includes("AUTH PLAIN "));
        assert.ok(smtpTranscript.includes("RCPT TO:<badar@gmail.com>"));

        const r2 = await fetch(`${cdUrl}/api/auth/forgot-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: "badar@gmail.com", scope: "admin" }),
        });
        assert.strictEqual(r2.status, 429);
      } finally {
        cdApp.server.close();
        smtpServer.close();
        fs.rmSync(cdDir, { recursive: true, force: true });
      }
    });

    await test("Input hardening & SQL/Supabase/SMTP bug-fix regressions hold", async () => {
      // 1. Non-object JSON & malformed percent-encoded param return 400 (not 500)
      const admRes = await req("POST", "/api/auth/login", {
        body: { username: "badar@gmail.com", password: "admin123" },
      });
      assert.strictEqual(admRes.status, 200);
      const admTok = admRes.json.accessToken;

      const arrBody = await req("POST", "/api/regions", {
        token: admTok,
        body: ["not-an-object"],
      });
      assert.strictEqual(arrBody.status, 400);

      const badUri = await req("GET", "/api/stores/%E0%A4%A", {
        token: admTok,
      });
      assert.strictEqual(badUri.status, 400);

      const badAnalytics = await req("POST", "/api/analytics/events", {
        token: admTok,
        body: { event: "print_success", toko_id: "nonexistent-store-id" },
      });
      assert.strictEqual(badAnalytics.status, 400);

      // Verify custom nomor_nota duplicate & invalid harga_khusus rejection
      const bootRes = await req("GET", "/api/bootstrap", { token: admTok });
      const activeStore = bootRes.json.stores.find((s) => s.aktif);
      const activeProd = bootRes.json.products.find((p) => p.aktif);
      await req("POST", "/api/restocks", {
        token: admTok,
        body: {
          toko_id: activeStore.id,
          items: [{ produk_id: activeProd.id, qty: 10 }],
        },
      });
      const badHk = await req("POST", "/api/transactions", {
        token: admTok,
        body: {
          toko_id: activeStore.id,
          items: [{ produk_id: activeProd.id, qty: 1, harga_khusus: -5 }],
        },
      });
      assert.strictEqual(badHk.status, 400);

      const txOk = await req("POST", "/api/transactions", {
        token: admTok,
        body: {
          toko_id: activeStore.id,
          nomor_nota: "INV-CUSTOM-DUP-01",
          items: [{ produk_id: activeProd.id, qty: 1 }],
        },
      });
      assert.strictEqual(txOk.status, 201);
      const txDup = await req("POST", "/api/transactions", {
        token: admTok,
        body: {
          toko_id: activeStore.id,
          nomor_nota: "INV-CUSTOM-DUP-01",
          items: [{ produk_id: activeProd.id, qty: 1 }],
        },
      });
      assert.strictEqual(txDup.status, 409);

      // 2. Verify SQL migrations insert p_toko_id into mutasi_stok & trigger checks dihapus_pada is null
      const mig4 = fs.readFileSync(
        path.join(
          __dirname,
          "..",
          "supabase",
          "migrations",
          "20261208000004_product_discounts.sql",
        ),
        "utf8",
      );
      const migFix = fs.readFileSync(
        path.join(
          __dirname,
          "..",
          "supabase",
          "migrations",
          "20261216000001_stokku_rpc_integrity_fixes.sql",
        ),
        "utf8",
      );
      [mig4, migFix].forEach((sql) => {
        assert.ok(
          /insert into public\.mutasi_stok[\s\S]*?values\s*\(\s*p_toko_id,/i.test(
            sql,
          ),
          "stokku_record_sale must insert p_toko_id (not p_tx_id) into mutasi_stok",
        );
      });
      assert.ok(migFix.includes("t.dihapus_pada is null"));

      // 3. Verify SupabaseAdapter upsertProduct return value & withdrawStoreStock rollback
      const { SupabaseAdapter } = require("../lib/supabase-store");
      const { StokKuDB } = require("../lib/db");
      const sbTmp = fs.mkdtempSync(path.join(os.tmpdir(), "stokku-sb-"));
      try {
        const fakeDb = new StokKuDB(path.join(sbTmp, "db.json"));
        const upserts = [];
        let rollbackSeen = false;
        const adapter = new SupabaseAdapter();
        adapter.status = { connected: true, reason: "OK", message: "Mock" };
        adapter.client = {
          from: (table) => ({
            upsert: async (rows) => {
              upserts.push({ table, rows });
              if (table === "stok" && upserts.length > 1) rollbackSeen = true;
              return { error: null };
            },
            insert: async () => ({ error: { message: "simulated mut error" } }),
          }),
        };
        const upRes = await adapter.upsertProduct({
          id: "prod_test",
          kode: "SKU-T",
          nama: "Produk Uji",
          satuan: "pcs",
          harga_jual: 10000,
          aktif: true,
        });
        assert.strictEqual(upRes?.ok, true);
        const wdRes = await adapter.withdrawStoreStock({
          stockUpdates: [
            {
              toko_id: "t1",
              produk_id: "p1",
              jumlah: 0,
              versi: 2,
              diperbarui_pada: new Date().toISOString(),
            },
          ],
          previousStocks: [
            {
              toko_id: "t1",
              produk_id: "p1",
              jumlah: 5,
              versi: 1,
              diperbarui_pada: new Date().toISOString(),
            },
          ],
          mutations: [
            {
              id: "m1",
              toko_id: "t1",
              produk_id: "p1",
              jenis: "keluar",
              jumlah_perubahan: -5,
              stok_sebelum: 5,
              stok_sesudah: 0,
              pengguna_id: "u1",
              waktu_kejadian: new Date().toISOString(),
              dibuat_pada: new Date().toISOString(),
            },
          ],
        });
        assert.strictEqual(wdRes.ok, false);
        assert.strictEqual(
          rollbackSeen,
          true,
          "withdrawStoreStock must rollback stok when mutasi_stok insert fails",
        );

        // 4. Bare 250 SMTP reply (without trailing space) succeeds cleanly
        let bareData = false;
        const bareSmtp = net.createServer((sock) => {
          sock.write("220 bare.smtp\r\n");
          let buf = "";
          sock.on("data", (ch) => {
            buf += ch.toString("utf8");
            if (bareData) {
              if (buf.includes("\r\n.\r\n")) {
                bareData = false;
                buf = "";
                sock.write("250\r\n");
              }
              return;
            }
            while (buf.includes("\n")) {
              const idx = buf.indexOf("\n");
              const line = buf.slice(0, idx).trim();
              buf = buf.slice(idx + 1);
              const u = line.toUpperCase();
              if (u.startsWith("EHLO")) sock.write("250 bare.smtp\r\n");
              else if (u.startsWith("MAIL FROM:") || u.startsWith("RCPT TO:"))
                sock.write("250\r\n");
              else if (u === "DATA") {
                bareData = true;
                sock.write("354\r\n");
              } else if (u === "QUIT") {
                sock.write("221\r\n");
                sock.end();
              }
            }
          });
        });
        await new Promise((r) => bareSmtp.listen(0, "127.0.0.1", r));
        try {
          const sent = await sendMail(
            {
              to: "badar@gmail.com",
              subject: "Test Bare 250",
              text: "Hello",
              html: "<p>Hello</p>",
            },
            {
              SMTP_HOST: "127.0.0.1",
              SMTP_PORT: String(bareSmtp.address().port),
              SMTP_SECURE: "false",
              SMTP_FROM: "noreply@stokku.local",
            },
          );
          assert.strictEqual(sent.ok, true);
        } finally {
          bareSmtp.close();
        }
        assert.ok(fakeDb);
      } finally {
        fs.rmSync(sbTmp, { recursive: true, force: true });
      }
    });

    console.log(`\nAll ${passed} API & RBAC tests passed!\n`);
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
