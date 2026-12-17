"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createAppServer } = require("../server");
const { createSeedDatabase } = require("../lib/db");
const {
  CAP_COLOR_PRESETS,
  normalizeHexColor,
  normalizeCapColorInput,
  inferCapPresetKeyFromProduct,
  resolveCapPresetByProduct,
  buildCapCssVars,
  renderCapBadgeHtml,
} = require("../ui-product-colors");

async function runTests() {
  let passed = 0;
  async function test(name, fn) {
    await fn();
    passed++;
    console.log(`  PASS: ${name}`);
  }

  console.log("\nRunning StokKu Product Cap Color Tests...\n");

  await test("Seeded 12 CTHI products match official cthiofficial.vercel.app/produk bottle cap colors", () => {
    const seed = createSeedDatabase();
    assert.strictEqual(seed.products.length, 12);
    const byCode = new Map(seed.products.map((p) => [p.kode, p]));

    const expected = {
      "PK-CTHI": { key: "red", label: "Merah" },
      "M23-500ML": { key: "cobalt", label: "Biru" },
      "M23-1L": { key: "cobalt", label: "Biru" },
      "TRD-1L": { key: "navy", label: "Biru Navy" },
      "FXS-250ML": { key: "leaf-green", label: "Hijau Cerah" },
      "FXS-500ML": { key: "leaf-green", label: "Hijau Cerah" },
      "SPP-500ML": { key: "pine-green", label: "Hijau Pinus" },
      "SPP-1L": { key: "pine-green", label: "Hijau Pinus" },
      "KSL-1L": { key: "forest-green", label: "Hijau Tua" },
      "AMB-CTHI": { key: "yellow", label: "Kuning" },
      "AMP-1L": { key: "white", label: "Putih" },
      "PTS-CTHI": { key: "black", label: "Hitam" },
    };

    for (const [kode, exp] of Object.entries(expected)) {
      const prod = byCode.get(kode);
      assert.ok(prod, `Missing seeded product ${kode}`);
      assert.strictEqual(prod.warna_tutup, exp.key, `${kode} cap key`);
      const theme = resolveCapPresetByProduct(prod);
      assert.strictEqual(theme.key, exp.key, `${kode} resolved key`);
      assert.strictEqual(theme.label, exp.label, `${kode} label`);
      assert.strictEqual(theme.isDefault, false);
      const cssVars = buildCapCssVars(theme);
      assert.ok(cssVars.includes("--prod-cap-bar:"));
      assert.ok(cssVars.includes("--prod-cap-bg:"));
      const pill = renderCapBadgeHtml(theme, "pill");
      assert.ok(pill.includes(exp.label));
      assert.strictEqual(pill.includes("Tutup "), false);
    }

    const whiteTheme = resolveCapPresetByProduct(byCode.get("AMP-1L"));
    assert.strictEqual(whiteTheme.capHex, "#FFFFFF");
    assert.strictEqual(whiteTheme.capRimHex, "#64748B");
  });

  await test("Preset keys, labels, 3/6-digit custom hexes normalize and reject invalid inputs", () => {
    assert.strictEqual(normalizeHexColor("#abc"), "#AABBCC");
    assert.strictEqual(normalizeHexColor("not-hex"), "");
    assert.deepStrictEqual(normalizeCapColorInput("auto"), {
      ok: true,
      value: "",
    });
    assert.deepStrictEqual(normalizeCapColorInput("Merah"), {
      ok: true,
      value: "red",
    });
    assert.deepStrictEqual(normalizeCapColorInput("#f97316"), {
      ok: true,
      value: "#F97316",
    });
    const bad = normalizeCapColorInput("ungu-pelangi");
    assert.strictEqual(bad.ok, false);

    const customTheme = resolveCapPresetByProduct({
      kode: "CUSTOM-1",
      nama: "Formula Baru",
      warna_tutup: "#7c3aed",
    });
    assert.strictEqual(customTheme.capHex, "#7C3AED");
    assert.strictEqual(customTheme.isDefault, false);
    assert.ok(renderCapBadgeHtml(customTheme, "dot").includes("prod-cap-dot"));

    const unknownNeutral = resolveCapPresetByProduct({
      kode: "X-99",
      nama: "Tanpa Tutup",
    });
    assert.strictEqual(unknownNeutral.isDefault, true);
    assert.strictEqual(buildCapCssVars(unknownNeutral), "");
    assert.strictEqual(renderCapBadgeHtml(unknownNeutral), "");
    assert.strictEqual(
      inferCapPresetKeyFromProduct({ kode: "PK-500", nama: "Produk Lain" }),
      "red",
    );
    assert.ok(CAP_COLOR_PRESETS.length >= 9);
  });

  await test("Admin product CRUD API persists warna_tutup, rejects bad colors, and survives settings save", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stokku-cap-test-"));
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
      return { status: res.status, json, text };
    }

    try {
      const login = await req("POST", "/api/auth/login", {
        body: { username: "badar@gmail.com", password: "admin123" },
      });
      assert.strictEqual(login.status, 200);
      const token = login.json.accessToken;

      // Static assets allowlisted
      const cssRes = await req("GET", "/ui-product-colors.css");
      assert.strictEqual(cssRes.status, 200);
      assert.ok(cssRes.text.includes(".sales-prod-card.has-cap-theme"));
      const jsRes = await req("GET", "/ui-product-colors.js");
      assert.strictEqual(jsRes.status, 200);
      assert.ok(jsRes.text.includes("StokkuProductColors"));

      // Invalid color rejected with 400
      const invalidCreate = await req("POST", "/api/products", {
        token,
        body: {
          kode: "TEST-BAD",
          nama: "Test Invalid Cap",
          satuan: "botol",
          harga_jual: 50000,
          warna_tutup: "bukan-warna",
        },
      });
      assert.strictEqual(invalidCreate.status, 400);

      // Explicit custom preset color saved on create
      const createRes = await req("POST", "/api/products", {
        token,
        body: {
          kode: "TEST-CAP-1",
          nama: "Pupuk Tutup Ungu",
          satuan: "botol",
          harga_jual: 95000,
          warna_tutup: "purple",
        },
      });
      assert.strictEqual(createRes.status, 201);
      assert.strictEqual(createRes.json.product.warna_tutup, "purple");

      // PUT /api/settings preserves productCapColors
      const settingsRes = await req("PUT", "/api/settings", {
        token,
        body: {
          businessName: "CV CTHI TEST",
          businessAddress: "Jl. Test No. 1",
          businessPhone: "081234567890",
        },
      });
      assert.strictEqual(settingsRes.status, 200);
      assert.strictEqual(
        settingsRes.json.settings.productCapColors[createRes.json.product.id],
        "purple",
      );

      // PATCH updates warna_tutup to custom hex and then auto
      const patchHex = await req(
        "PATCH",
        `/api/products/${createRes.json.product.id}`,
        {
          token,
          body: { warna_tutup: "#ea580c" },
        },
      );
      assert.strictEqual(patchHex.status, 200);
      assert.strictEqual(patchHex.json.product.warna_tutup, "#EA580C");

      const patchAuto = await req(
        "PATCH",
        `/api/products/${createRes.json.product.id}`,
        {
          token,
          body: { warna_tutup: "auto", kode: "KSL-999" },
        },
      );
      assert.strictEqual(patchAuto.status, 200);
      assert.strictEqual(patchAuto.json.product.warna_tutup, "forest-green");
    } finally {
      server.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test("Sales, Admin HTML/JS, and SQL migration properly integrate cap color theming", () => {
    const root = path.join(__dirname, "..");
    const dashHtml = fs.readFileSync(path.join(root, "dashboard.html"), "utf8");
    const adminHtml = fs.readFileSync(path.join(root, "admin.html"), "utf8");
    const dashJs = fs.readFileSync(path.join(root, "dashboard.js"), "utf8");
    const adminJs = fs.readFileSync(path.join(root, "admin.js"), "utf8");
    const migSql = fs.readFileSync(
      path.join(
        root,
        "supabase/migrations/20261216000002_product_cap_colors.sql",
      ),
      "utf8",
    );

    assert.ok(dashHtml.includes("ui-product-colors.css"));
    assert.ok(dashHtml.includes("ui-product-colors.js"));
    assert.ok(adminHtml.includes("ui-product-colors.css"));
    assert.ok(adminHtml.includes("ui-product-colors.js"));
    assert.ok(adminHtml.includes('id="prodCapSwatchGrid"'));
    assert.ok(adminHtml.includes('id="prodCapColorInput"'));

    assert.ok(dashJs.includes("getProductCapAttrAndBadge"));
    assert.strictEqual(dashJs.includes("cap.pillHtml"), false);
    assert.ok(dashJs.includes("cap.styleAttr"));
    assert.strictEqual(adminJs.includes("${cap.pillHtml}${stockBadge}"), false);
    assert.ok(adminJs.includes("renderProductCapPicker"));
    assert.ok(adminJs.includes("updateProductCapPreview"));
    assert.ok(adminJs.includes("warna_tutup: capRaw"));

    assert.ok(migSql.includes("add column if not exists warna_tutup text"));
    assert.ok(migSql.includes("AMB-CTHI"));
    assert.ok(migSql.includes("AMP-1L"));
  });

  console.log(`\nAll ${passed} product cap color tests passed!\n`);
}

runTests().catch((err) => {
  console.error("Test failed:", err);
  process.exit(1);
});
