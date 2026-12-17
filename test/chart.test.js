"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function createFakeChartDom() {
  function makeNode(tag) {
    const attrs = new Map();
    const listeners = new Map();
    const classSet = new Set();
    let _text = "";
    let _innerHTML = "";
    const styleObj = {
      setProperty: (k, v) => {
        styleObj[k] = v;
      },
    };
    const node = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      children: [],
      parentNode: null,
      style: styleObj,
      dataset: {},
      hidden: false,
      id: "",
      get className() {
        return Array.from(classSet).join(" ");
      },
      set className(val) {
        classSet.clear();
        String(val || "")
          .split(/\s+/)
          .filter(Boolean)
          .forEach((c) => classSet.add(c));
      },
      classList: {
        add: (...c) => c.forEach((x) => classSet.add(x)),
        remove: (...c) => c.forEach((x) => classSet.delete(x)),
        contains: (c) => classSet.has(c),
      },
      setAttribute: (k, v) => {
        attrs.set(k, String(v));
        if (k === "id") node.id = String(v);
        if (k === "class") node.className = String(v);
        if (k.startsWith("data-")) {
          const camel = k
            .slice(5)
            .replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
          node.dataset[camel] = String(v);
        }
      },
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      hasAttribute: (k) => attrs.has(k),
      appendChild: (child) => {
        child.parentNode = node;
        node.children.push(child);
        return child;
      },
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatchEvent: (ev) => {
        const event = {
          preventDefault: () => {},
          stopPropagation: () => {},
          target: node,
          currentTarget: node,
          ...ev,
        };
        for (const fn of listeners.get(event.type) || []) fn(event);
      },
      click: () => node.dispatchEvent({ type: "click" }),
      get textContent() {
        if (node.children.length) {
          return _text + node.children.map((c) => c.textContent).join("");
        }
        return _text;
      },
      set textContent(v) {
        node.children = [];
        _text = String(v ?? "");
      },
      get innerHTML() {
        return _innerHTML;
      },
      set innerHTML(v) {
        _innerHTML = String(v ?? "");
        node.children = [];
        // Parse minimal data-chart-* placeholders needed for interactive click checks
        if (_innerHTML.includes("data-chart-mount")) {
          const d = makeNode("div");
          d.setAttribute("data-chart-mount", "");
          node.children.push(d);
        }
        if (_innerHTML.includes("data-board-chart")) {
          const stage = makeNode("div");
          stage.setAttribute("data-board-chart", "");
          const aside = makeNode("div");
          aside.setAttribute("data-board-aside", "");
          const tabAll = makeNode("button");
          tabAll.setAttribute("data-board-tab", "all");
          const tabDetail = makeNode("button");
          tabDetail.setAttribute("data-board-tab", "detail");
          const per1m = makeNode("button");
          per1m.setAttribute("data-board-period", "1m");
          const perAll = makeNode("button");
          perAll.setAttribute("data-board-period", "all");
          node.children.push(tabAll, tabDetail, per1m, perAll, stage, aside);
        }
      },
      querySelector: (sel) => {
        const list = node.querySelectorAll(sel);
        return list[0] || null;
      },
      querySelectorAll: (sel) => {
        const out = [];
        const match = (n) => {
          if (sel.startsWith("[") && sel.endsWith("]")) {
            const inner = sel.slice(1, -1);
            const eqIdx = inner.indexOf("=");
            if (eqIdx === -1) return n.hasAttribute(inner);
            const attrName = inner.slice(0, eqIdx);
            const attrVal = inner.slice(eqIdx + 1).replace(/^["']|["']$/g, "");
            return n.getAttribute(attrName) === attrVal;
          }
          if (sel.startsWith(".")) return n.classList.contains(sel.slice(1));
          return n.tagName.toLowerCase() === sel.toLowerCase();
        };
        const walk = (cur) => {
          for (const c of cur.children) {
            if (match(c)) out.push(c);
            walk(c);
          }
        };
        walk(node);
        return out;
      },
    };
    return node;
  }

  return {
    createElement: (tag) => makeNode(tag),
    createElementNS: (_ns, tag) => makeNode(tag),
    createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }),
  };
}

function loadChartRuntime() {
  const colorCode = fs.readFileSync(
    path.join(__dirname, "..", "ui-product-colors.js"),
    "utf8",
  );
  const code = fs.readFileSync(
    path.join(__dirname, "..", "ui-chart.js"),
    "utf8",
  );
  const document = createFakeChartDom();
  const windowObj = { document, innerWidth: 1280 };
  windowObj.window = windowObj;
  const ctx = vm.createContext({
    window: windowObj,
    globalThis: windowObj,
    document,
    Intl,
    Math,
    Number,
    String,
    Array,
    Object,
    Map,
    Set,
    Date,
    RegExp,
  });
  vm.runInContext(colorCode, ctx);
  vm.runInContext(code, ctx);
  return { api: windowObj.StokkuChart, document };
}

async function runTests() {
  let passed = 0;
  function test(name, fn) {
    fn();
    passed++;
    console.log(`  PASS: ${name}`);
  }

  console.log("\nRunning StokKu shadcn/ui Store Chart Tests...\n");

  test("renderBarChart renders ChartContainer, --color-* vars, horizontal-only CartesianGrid, and radius=4 Bars", () => {
    const { api, document } = loadChartRuntime();
    const mount = document.createElement("div");

    const chart = api.renderBarChart(mount, {
      data: [
        { id: "p1", label: "Amino Booster", terjual: 18, sisa: 12 },
        { id: "p2", label: "Fixsya 250ml", terjual: 9, sisa: 5 },
      ],
      config: {
        terjual: { label: "Terjual (1 Bln)", color: "#2563eb" },
        sisa: { label: "Sisa Stok", color: "#60a5fa" },
      },
      dataKeys: ["terjual", "sisa"],
      categoryKey: "label",
      radius: 4,
    });

    assert.strictEqual(chart.getAttribute("data-slot"), "chart");
    assert.strictEqual(chart.style["--color-terjual"], "#2563eb");
    assert.strictEqual(chart.style["--color-sisa"], "#60a5fa");

    // CartesianGrid vertical={false}: horizontal lines only (y1 === y2 on all grid lines)
    const gridLines = chart.querySelectorAll(".ui-chart-grid-line");
    assert.ok(gridLines.length >= 3);
    gridLines.forEach((ln) => {
      assert.strictEqual(ln.getAttribute("y1"), ln.getAttribute("y2"));
    });

    // Bars use var(--color-*) and rounded-top path syntax
    const bars = chart.querySelectorAll(".ui-chart-bar");
    assert.strictEqual(bars.length, 4);
    assert.ok(bars[0].getAttribute("style").includes("var(--color-terjual"));
    assert.ok(bars[1].getAttribute("style").includes("var(--color-sisa"));
    assert.ok(bars[0].getAttribute("d").includes("a4,4"));

    // Interactive tooltip opens when hovering/focusing a bar group
    const groups = chart.querySelectorAll(".ui-chart-group");
    const tooltip = chart.querySelector(".ui-chart-tooltip");
    assert.strictEqual(tooltip.hidden, true);
    groups[0].dispatchEvent({ type: "mouseenter" });
    assert.strictEqual(tooltip.hidden, false);
    assert.ok(tooltip.innerHTML.includes("Amino Booster"));
    assert.ok(tooltip.innerHTML.includes("18"));
    assert.ok(tooltip.innerHTML.includes("12"));
  });

  test("aggregateMonthlyStoreSales sums only last-1-month non-conflict product sales per store", () => {
    const { api } = loadChartRuntime();
    const daysAgoIso = (d) => new Date(Date.now() - d * 86400000).toISOString();

    const stores = [
      { id: "st-a", nama: "Toko Subur Jaya", aktif: true },
      { id: "st-b", nama: "Toko Makmur", aktif: true },
      { id: "st-c", nama: "Toko Kosong", aktif: true },
    ];
    const products = [
      { id: "p1", kode: "AMB", nama: "AMINO BOOSTER" },
      { id: "p2", kode: "FXS", nama: "FIXSYA 250ML" },
    ];
    const stocks = {
      "st-a": { p1: { jumlah: 14 }, p2: { jumlah: 6 } },
      "st-b": { p1: { jumlah: 8 }, p2: { jumlah: 0 } },
    };
    const transactions = [
      {
        id: "tx-1",
        toko_id: "st-a",
        status: "selesai",
        waktu_kejadian: daysAgoIso(3),
        items: [
          { produk_id: "p1", qty: 10 },
          { produk_id: "p2", qty: 4 },
        ],
      },
      {
        id: "tx-2",
        toko_id: "st-a",
        status: "selesai",
        waktu_kejadian: daysAgoIso(12),
        items: [{ produk_id: "p1", qty: 5 }],
      },
      {
        id: "tx-conflict",
        toko_id: "st-b",
        status: "konflik_stok",
        waktu_kejadian: daysAgoIso(2),
        items: [{ produk_id: "p1", qty: 99 }],
      },
      {
        id: "tx-old",
        toko_id: "st-b",
        status: "selesai",
        waktu_kejadian: daysAgoIso(65),
        items: [{ produk_id: "p1", qty: 40 }],
      },
      {
        id: "tx-3",
        toko_id: "st-b",
        status: "selesai",
        waktu_kejadian: daysAgoIso(5),
        items: [{ produk_id: "p2", qty: 7 }],
      },
    ];

    const res = api.aggregateMonthlyStoreSales({
      stores,
      products,
      stocks,
      transactions,
    });

    assert.strictEqual(res.storeSummaries[0].store.id, "st-a");
    assert.strictEqual(res.storeSummaries[0].totalSold, 19);
    assert.strictEqual(res.storeSummaries[0].productsSold[0].qty, 15);
    assert.strictEqual(res.storeSummaries[0].productsSold[1].qty, 4);
    assert.strictEqual(res.storeSummaries[1].store.id, "st-b");
    assert.strictEqual(res.storeSummaries[1].totalSold, 7);
    assert.strictEqual(res.storeSummaries[2].totalSold, 0);
  });

  test("renderStoreSalesAnalytics builds bento layout across stores and switches to per-product store detail", () => {
    const { api, document } = loadChartRuntime();
    const mount = document.createElement("div");

    const stores = [
      { id: "st-1", nama: "Toko Tani Makmur", aktif: true },
      { id: "st-2", nama: "Toko Agro Sejahtera", aktif: true },
    ];
    const products = [
      { id: "p1", kode: "AMB", nama: "AMINO BOOSTER" },
      { id: "p2", kode: "PK", nama: "PK+ CTHI" },
    ];
    const stocks = {
      "st-1": { p1: { jumlah: 10 }, p2: { jumlah: 5 } },
      "st-2": { p1: { jumlah: 3 }, p2: { jumlah: 8 } },
    };
    const storeMonthlyProductSales = {
      "st-1": { p1: 12, p2: 3 },
      "st-2": { p2: 9 },
    };

    api.renderStoreSalesAnalytics(mount, {
      stores,
      products,
      stocks,
      storeMonthlyProductSales,
    });

    const aside = mount.querySelector("[data-board-aside]");
    const initialStage = mount.querySelector("[data-board-chart]");
    assert.ok(mount.innerHTML.includes("Toko Tani Makmur"));
    assert.ok(mount.innerHTML.includes("24 unit"));
    assert.ok(aside.innerHTML.includes("Toko Tani Makmur"));
    assert.ok(aside.innerHTML.includes("Toko Agro Sejahtera"));
    assert.ok(aside.innerHTML.includes("AMINO BOOSTER"));
    assert.ok(aside.innerHTML.includes("PK+ CTHI"));
    assert.ok(aside.innerHTML.includes("15 unit"));
    assert.ok(aside.innerHTML.includes("9 unit"));
    assert.ok(
      initialStage.querySelectorAll(".ui-chart-bar").length >= 3,
      "Stacked store chart must render bar segments per sold product",
    );

    // Switch tab to "detail" ("Per Produk Toko") -> renders grouped Terjual vs Sisa Stok bars
    const detailTab = mount.querySelector('[data-board-tab="detail"]');
    detailTab.click();
    const stage = mount.querySelector("[data-board-chart]");
    const chart = stage.querySelector('[data-slot="chart"]');
    assert.strictEqual(chart.style["--color-terjual"], "#2563eb");
    assert.strictEqual(chart.style["--color-sisa"], "#60a5fa");
    const soldBars = stage.querySelectorAll('[data-series="terjual"]');
    assert.ok(
      soldBars.some((b) => (b.getAttribute("style") || "").includes("#EAB308")),
      "AMINO BOOSTER sold bar must use yellow cap color",
    );
    assert.ok(
      soldBars.some((b) => (b.getAttribute("style") || "").includes("#C82820")),
      "PK+ CTHI sold bar must use red cap color",
    );
  });

  test("Sold product chart bars, legend swatches, and white-cap outlines match official CTHI bottle cap colors", () => {
    const { api, document } = loadChartRuntime();
    const mount = document.createElement("div");
    const stores = [{ id: "st-1", nama: "Toko Tani", aktif: true }];
    const products = [
      {
        id: "p-pk",
        kode: "PK-CTHI",
        nama: "PK+ CTHI",
        warna_tutup: "red",
      },
      {
        id: "p-amb",
        kode: "AMB-CTHI",
        nama: "AMINO BOOSTER CTHI",
        warna_tutup: "yellow",
      },
      {
        id: "p-amp",
        kode: "AMP-1L",
        nama: "Amino Plant CTHI 1000ml",
        warna_tutup: "white",
      },
      {
        id: "p-fxs",
        kode: "FXS-250ML",
        nama: "FIXSYA CTHI 250ml",
        warna_tutup: "leaf-green",
      },
    ];
    const stocks = {
      "st-1": {
        "p-pk": { jumlah: 5 },
        "p-amb": { jumlah: 4 },
        "p-amp": { jumlah: 3 },
        "p-fxs": { jumlah: 8 },
      },
    };
    const storeMonthlyProductSales = {
      "st-1": { "p-pk": 10, "p-amb": 8, "p-amp": 6, "p-fxs": 4 },
    };

    api.renderStoreSalesAnalytics(mount, {
      stores,
      products,
      stocks,
      storeMonthlyProductSales,
      mode: "board",
    });

    const boardChart = mount
      .querySelector("[data-board-chart]")
      .querySelector('[data-slot="chart"]');
    assert.strictEqual(boardChart.style["--color-prod_0"], "#C82820");
    assert.strictEqual(boardChart.style["--color-prod_1"], "#EAB308");
    assert.strictEqual(boardChart.style["--color-prod_2"], "#F1F5F9");
    assert.strictEqual(boardChart.style["--color-prod_3"], "#009B2D");
    const whiteBar = mount
      .querySelector("[data-board-chart]")
      .querySelector('[data-series="prod_2"]');
    assert.ok(
      (whiteBar.getAttribute("style") || "").includes("stroke: #94A3B8"),
      "Amino Plant (white cap) bar must render with visible slate border stroke",
    );
    assert.ok(
      boardChart
        .querySelectorAll(".ui-chart-legend-item")
        .some(
          (el) =>
            el.innerHTML.includes("background:#FFFFFF") &&
            el.innerHTML.includes("#64748B"),
        ),
      "Legend swatch for Amino Plant must display white dot with rim",
    );

    const detailMount = document.createElement("div");
    api.renderStoreSalesAnalytics(detailMount, {
      stores,
      products,
      stocks,
      storeMonthlyProductSales,
      selectedStoreId: "st-1",
      mode: "store-detail",
    });
    const detailBars = detailMount
      .querySelector("[data-chart-mount]")
      .querySelectorAll('[data-series="terjual"]');
    assert.strictEqual(detailBars.length, 4);
    assert.ok(
      detailBars.some((b) =>
        (b.getAttribute("style") || "").includes("#009B2D"),
      ),
      "Store-detail chart must paint FIXSYA bar with leaf-green cap color",
    );
  });

  test("renders live shadcn BarChart data even when store is < 1 month with 0 sales, and switches to All period", () => {
    const { api, document } = loadChartRuntime();
    const daysAgoIso = (d) => new Date(Date.now() - d * 86400000).toISOString();

    const stores = [
      { id: "st-new-1", nama: "Agro Tani Mandiri", aktif: true },
      { id: "st-new-2", nama: "Toko Tani", aktif: true },
    ];
    const products = [
      { id: "p1", kode: "AMB", nama: "AMINO BOOSTER" },
      { id: "p2", kode: "PK", nama: "PK+ CTHI" },
    ];
    const stocks = {
      "st-new-1": { p1: { jumlah: 17 }, p2: { jumlah: 20 } },
      "st-new-2": { p1: { jumlah: 5 }, p2: { jumlah: 0 } },
    };

    // Case A: Stores < 1 month with 0 sales so far (only restock/sisa stok) -> MUST still render visible bars!
    const boardMount = document.createElement("div");
    api.renderStoreSalesAnalytics(boardMount, {
      stores,
      products,
      stocks,
      transactions: [],
      mode: "board",
    });

    const boardStage = boardMount.querySelector("[data-board-chart]");
    const boardChart = boardStage.querySelector('[data-slot="chart"]');
    assert.ok(boardChart, "Early-period board must still render BarChart");
    assert.strictEqual(boardChart.style["--color-terjual"], "#2563eb");
    assert.strictEqual(boardChart.style["--color-stok"], "#60a5fa");
    assert.strictEqual(
      boardStage.querySelectorAll(".ui-chart-bar").length,
      2,
      "Both stocked stores should show Stok Tersedia bars even with 0 sales",
    );
    const boardAside = boardMount.querySelector("[data-board-aside]");
    assert.ok(boardAside.innerHTML.includes("Agro Tani Mandiri"));
    assert.ok(boardAside.innerHTML.includes("37 stok"));
    assert.ok(boardAside.innerHTML.includes("Toko Tani"));

    // Store detail modal / view also renders product stock bars cleanly when 0 sold
    const detailMount = document.createElement("div");
    api.renderStoreSalesAnalytics(detailMount, {
      stores: [stores[0]],
      products,
      stocks,
      transactions: [],
      selectedStoreId: "st-new-1",
      mode: "store-detail",
    });
    const detailBars = detailMount
      .querySelector("[data-chart-mount]")
      .querySelectorAll(".ui-chart-bar");
    assert.strictEqual(
      detailBars.length,
      2,
      "Store detail chart must show product stock bars before first sale",
    );

    // Case B: Older > 1 month sales appear when switching period pill to "all"
    const periodMount = document.createElement("div");
    api.renderStoreSalesAnalytics(periodMount, {
      stores,
      products,
      stocks,
      transactions: [
        {
          id: "tx-old-50d",
          toko_id: "st-new-1",
          status: "selesai",
          waktu_kejadian: daysAgoIso(50),
          items: [{ produk_id: "p1", qty: 11 }],
        },
      ],
    });
    assert.ok(periodMount.innerHTML.includes("42 unit")); // Total stok 37+5 when 1m sold = 0
    periodMount.querySelector('[data-board-period="all"]').click();
    assert.ok(
      periodMount.innerHTML.includes("11 unit"),
      "Switching period to 'all' shows historical > 1 month sales",
    );
  });

  test("dashboard.html, admin.html, and server.js register ui-chart assets and Stok Toko chart mounts", () => {
    const dashHtml = fs.readFileSync(
      path.join(__dirname, "..", "dashboard.html"),
      "utf8",
    );
    const adminHtml = fs.readFileSync(
      path.join(__dirname, "..", "admin.html"),
      "utf8",
    );
    const serverJs = fs.readFileSync(
      path.join(__dirname, "..", "server.js"),
      "utf8",
    );

    assert.ok(dashHtml.includes("ui-chart.css"));
    assert.ok(dashHtml.includes("ui-chart.js"));
    assert.ok(dashHtml.includes('id="homeMonthlyChartMount"'));
    assert.ok(dashHtml.includes('id="salesStoresChartMount"'));

    assert.ok(adminHtml.includes("ui-chart.css"));
    assert.ok(adminHtml.includes("ui-chart.js"));
    assert.ok(adminHtml.includes('id="adminOverviewChartMount"'));
    assert.ok(adminHtml.includes('id="adminStoresChartMount"'));
    assert.ok(adminHtml.includes('id="storeDetailChartMount"'));

    assert.ok(
      dashHtml.indexOf("ui-product-colors.js") <
        dashHtml.indexOf("ui-chart.js"),
      "ui-product-colors.js must load before ui-chart.js in dashboard.html",
    );
    assert.ok(
      adminHtml.indexOf("ui-product-colors.js") <
        adminHtml.indexOf("ui-chart.js"),
      "ui-product-colors.js must load before ui-chart.js in admin.html",
    );
    assert.ok(serverJs.includes('"ui-chart.css"'));
    assert.ok(serverJs.includes('"ui-chart.js"'));
  });

  test("external selectedStoreId update overrides stale focusedStoreId on board", () => {
    const { api, document } = loadChartRuntime();
    const mount = document.createElement("div");
    const sList = [
      {
        id: "st-a",
        nama: "Toko A",
        wilayah_id: "reg-1",
        tipe: "toko",
        aktif: true,
      },
      {
        id: "st-b",
        nama: "Toko B",
        wilayah_id: "reg-1",
        tipe: "toko",
        aktif: true,
      },
    ];
    const pList = [
      {
        id: "p1",
        nama: "Produk 1",
        kode: "P1",
        harga_jual: 10000,
        aktif: true,
      },
    ];
    api.renderStoreSalesAnalytics(mount, {
      stores: sList,
      products: pList,
      stocks: { "st-a": { p1: { jumlah: 5 } }, "st-b": { p1: { jumlah: 5 } } },
      transactions: [],
      selectedStoreId: "st-a",
      mode: "board",
    });
    assert.strictEqual(mount.dataset.focusedStoreId || "st-a", "st-a");

    // User clicks Toko B inside board -> focusedStoreId stays st-b while external prop unchanged
    mount.dataset.focusedStoreId = "st-b";
    api.renderStoreSalesAnalytics(mount, {
      stores: sList,
      products: pList,
      stocks: { "st-a": { p1: { jumlah: 5 } }, "st-b": { p1: { jumlah: 5 } } },
      transactions: [],
      selectedStoreId: "st-a",
      mode: "board",
    });
    assert.strictEqual(mount.dataset.focusedStoreId, "st-b");

    // External caller explicitly changes selectedStoreId back to "st-a" via another value -> must override
    api.renderStoreSalesAnalytics(mount, {
      stores: sList,
      products: pList,
      stocks: { "st-a": { p1: { jumlah: 5 } }, "st-b": { p1: { jumlah: 5 } } },
      transactions: [],
      selectedStoreId: "st-b",
      mode: "board",
    });
    api.renderStoreSalesAnalytics(mount, {
      stores: sList,
      products: pList,
      stocks: { "st-a": { p1: { jumlah: 5 } }, "st-b": { p1: { jumlah: 5 } } },
      transactions: [],
      selectedStoreId: "st-a",
      mode: "board",
    });
    assert.strictEqual(mount.dataset.focusedStoreId, "st-a");
  });

  console.log(`\nAll ${passed} shadcn/ui store chart tests passed!\n`);
}

runTests().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
