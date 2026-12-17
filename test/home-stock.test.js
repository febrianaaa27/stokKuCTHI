"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function createFakeClassList(initial = []) {
  const set = new Set(initial);
  return {
    add: (...cls) => cls.forEach((c) => set.add(c)),
    remove: (...cls) => cls.forEach((c) => set.delete(c)),
    toggle: (cls, force) => {
      if (force === undefined) {
        if (set.has(cls)) {
          set.delete(cls);
          return false;
        }
        set.add(cls);
        return true;
      }
      if (force) set.add(cls);
      else set.delete(cls);
      return Boolean(force);
    },
    contains: (cls) => set.has(cls),
  };
}

function createFakeElement(id) {
  const listeners = new Map();
  const attrs = new Map();
  return {
    id,
    hidden: false,
    disabled: false,
    checked: false,
    value: "",
    textContent: "",
    innerHTML: "",
    options: [],
    className: "",
    dataset: {},
    style: {},
    classList: createFakeClassList(),
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    click: async () => {
      for (const fn of listeners.get("click") || []) {
        await fn({
          type: "click",
          preventDefault: () => {},
          stopPropagation: () => {},
        });
      }
    },
    dispatchEvent: async (ev) => {
      for (const fn of listeners.get(ev.type) || []) {
        await fn({ target: null, ...ev, preventDefault: () => {} });
      }
    },
    focus: () => {},
    querySelectorAll: () => [],
    querySelector: () => null,
    closest: () => null,
    appendChild: () => {},
    remove: () => {},
  };
}

function createStorageMock(seed = {}) {
  const map = new Map(Object.entries(seed));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

async function runDashboardWithStocks(
  products,
  stocks,
  { transactions = [], manualSales = [] } = {},
) {
  const dashCode = fs.readFileSync(
    path.join(__dirname, "..", "dashboard.js"),
    "utf8",
  );
  const elements = new Map();
  const getEl = (id) => {
    if (!elements.has(id)) elements.set(id, createFakeElement(id));
    return elements.get(id);
  };
  getEl("myTxPeriodFilter").value = "1m";

  const bootstrapPayload = {
    user: {
      id: "u-1",
      nama: "Rina",
      username: "rina",
      peran: "user",
      aktif: true,
    },
    settings: {},
    regions: [{ id: "reg-1", nama: "Probolinggo" }],
    stores: [
      {
        id: "st-1",
        nama: "Toko Uji",
        wilayah_id: "reg-1",
        zona_waktu: "WIB",
        aktif: true,
        tipe: "toko",
      },
    ],
    products,
    stocks,
    transactions,
    manualSales,
    mutations: [],
  };

  const storage = createStorageMock({
    stokku_user_cache_v1: JSON.stringify({
      ...bootstrapPayload,
      lastSyncAt: new Date().toISOString(),
    }),
  });
  const sessStorage = createStorageMock({
    stokku_sales_session_v1: JSON.stringify({
      accessToken: "tok-1",
      refreshToken: null,
      user: bootstrapPayload.user,
    }),
  });

  const documentMock = {
    body: { classList: createFakeClassList() },
    head: { appendChild: () => {} },
    getElementById: (id) => getEl(id),
    querySelectorAll: () => [],
    querySelector: () => null,
    addEventListener: () => {},
    createElement: (tag) => createFakeElement(`dyn-${tag}`),
  };

  const windowObj = {
    navigator: { onLine: true },
    document: documentMock,
    localStorage: storage,
    sessionStorage: sessStorage,
    innerWidth: 1280,
    location: { href: "http://localhost/dashboard.html" },
    addEventListener: () => {},
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    fetch: async (url) => {
      if (String(url).includes("/api/auth/me")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ user: bootstrapPayload.user }),
        };
      }
      if (String(url).includes("/api/bootstrap")) {
        return { ok: true, status: 200, json: async () => bootstrapPayload };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    },
  };
  windowObj.window = windowObj;

  const ctx = vm.createContext({
    window: windowObj,
    globalThis: windowObj,
    document: documentMock,
    navigator: windowObj.navigator,
    localStorage: storage,
    sessionStorage: sessStorage,
    fetch: windowObj.fetch,
    EventSource: class EventSource {
      constructor() {
        this.readyState = 1;
      }
      addEventListener() {}
      close() {}
    },
    setTimeout,
    clearTimeout,
    setInterval: windowObj.setInterval,
    clearInterval: windowObj.clearInterval,
    Promise,
    WeakSet,
    Set,
    Map,
    Uint8Array,
    Buffer,
    Intl,
    Date,
    JSON,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Error,
  });

  vm.runInContext(dashCode, ctx);
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  return { getEl };
}

async function runTests() {
  let passed = 0;
  async function test(name, fn) {
    await fn();
    passed++;
    console.log(`  PASS: ${name}`);
  }

  console.log("\nRunning StokKu Home Stock Table Filter Tests...\n");

  const products = [
    {
      id: "p1",
      kode: "AMB-CTHI",
      nama: "AMINO BOOSTER CTHI",
      harga_jual: 150000,
      satuan: "btl",
      aktif: true,
    },
    {
      id: "p2",
      kode: "FXS-250ML",
      nama: "FIXSYA CTHI 250ml",
      harga_jual: 50000,
      satuan: "btl",
      aktif: true,
    },
    {
      id: "p3",
      kode: "KSL-1L",
      nama: "KASIL CTHI 1000ml",
      harga_jual: 50000,
      satuan: "btl",
      aktif: true,
    },
    {
      id: "p4",
      kode: "PK-CTHI",
      nama: "PK+ CTHI",
      harga_jual: 150000,
      satuan: "pcs",
      aktif: true,
    },
  ];

  await test("Home stock table shows only available products by default and toggles full table via button", async () => {
    const { getEl } = await runDashboardWithStocks(products, {
      "st-1": {
        p1: { jumlah: 5 },
        p2: { jumlah: 0 },
        p3: { jumlah: 0 },
        p4: { jumlah: 3 },
      },
    });

    const tbody = getEl("homeStoreStockBody");
    const toggleBtn = getEl("toggleHomeStockBtn");
    const footer = getEl("homeStoreStockFooter");
    const footerBtn = getEl("toggleHomeStockFooterBtn");
    const subtitle = getEl("homeStoreStockSubtitle");

    assert.ok(tbody.innerHTML.includes("AMINO BOOSTER CTHI"));
    assert.ok(tbody.innerHTML.includes("PK+ CTHI"));
    assert.ok(
      !tbody.innerHTML.includes("FIXSYA CTHI 250ml"),
      "Out-of-stock p2 must be hidden by default",
    );
    assert.ok(
      !tbody.innerHTML.includes("KASIL CTHI 1000ml"),
      "Out-of-stock p3 must be hidden by default",
    );
    assert.strictEqual(toggleBtn.hidden, false);
    assert.strictEqual(toggleBtn.textContent, "Lihat Semua (4)");
    assert.strictEqual(toggleBtn.getAttribute("aria-pressed"), "false");
    assert.strictEqual(footer.hidden, false);
    assert.strictEqual(footerBtn.textContent, "Lihat Keseluruhan Tabel (4)");
    assert.ok(subtitle.textContent.includes("2 produk tersedia"));

    // Click top toggle button to view entire table
    await toggleBtn.click();
    assert.ok(
      tbody.innerHTML.includes("FIXSYA CTHI 250ml"),
      "Out-of-stock p2 must appear when expanded",
    );
    assert.ok(
      tbody.innerHTML.includes("KASIL CTHI 1000ml"),
      "Out-of-stock p3 must appear when expanded",
    );
    assert.ok(tbody.innerHTML.includes("Stok 0"));
    assert.strictEqual(toggleBtn.textContent, "Hanya Tersedia (2)");
    assert.strictEqual(toggleBtn.getAttribute("aria-pressed"), "true");
    assert.strictEqual(footerBtn.textContent, "Tampilkan Tersedia Saja (2)");

    // Click footer toggle button to collapse back to available-only
    await footerBtn.click();
    assert.ok(!tbody.innerHTML.includes("FIXSYA CTHI 250ml"));
    assert.strictEqual(toggleBtn.textContent, "Lihat Semua (4)");
  });

  await test("Home stock table hides toggle button when all products are available", async () => {
    const { getEl } = await runDashboardWithStocks(products, {
      "st-1": {
        p1: { jumlah: 5 },
        p2: { jumlah: 2 },
        p3: { jumlah: 1 },
        p4: { jumlah: 3 },
      },
    });
    assert.strictEqual(getEl("toggleHomeStockBtn").hidden, true);
    assert.strictEqual(getEl("homeStoreStockFooter").hidden, true);
  });

  await test("Home stock table shows empty notice + Lihat Semua button when all products have stock 0", async () => {
    const { getEl } = await runDashboardWithStocks(products, {
      "st-1": {
        p1: { jumlah: 0 },
        p2: { jumlah: 0 },
        p3: { jumlah: 0 },
        p4: { jumlah: 0 },
      },
    });
    const tbody = getEl("homeStoreStockBody");
    assert.ok(
      tbody.innerHTML.includes("Belum ada produk dengan stok tersedia"),
    );
    assert.ok(tbody.innerHTML.includes("homeEmptyShowAllBtn"));
    assert.strictEqual(getEl("toggleHomeStockBtn").hidden, false);
    assert.strictEqual(getEl("homeStoreStockFooter").hidden, true);

    await getEl("homeEmptyShowAllBtn").click();
    assert.ok(tbody.innerHTML.includes("AMINO BOOSTER CTHI"));
    assert.ok(tbody.innerHTML.includes("FIXSYA CTHI 250ml"));
  });

  await test("Home & History always display ALL receipts within the last 1 month (> 4 items) and exclude > 1 month unless All selected", async () => {
    const daysAgoIso = (days) =>
      new Date(Date.now() - days * 86400000).toISOString();
    const recentTxList = [1, 3, 7, 14, 21].map((d, i) => ({
      id: `tx-1m-${i}`,
      nomor_nota: `INV-RECENT-${i}`,
      toko_id: "st-1",
      nama_pembeli: "Umum",
      status: "selesai",
      total: 100000 + i * 1000,
      total_diskon: 0,
      waktu_kejadian: daysAgoIso(d),
    }));
    const oldTx = {
      id: "tx-old-75d",
      nomor_nota: "INV-OLD-75D",
      toko_id: "st-1",
      nama_pembeli: "Umum",
      status: "selesai",
      total: 50000,
      total_diskon: 0,
      waktu_kejadian: daysAgoIso(75),
    };
    const recentManual = {
      id: "mnf-1m-1",
      nomor_nota: "MNF-RECENT-1",
      nama_pembeli: "Pak Tani",
      telepon_pembeli: "081234567890",
      alamat_pembeli: "Probolinggo",
      total: 200000,
      waktu_kejadian: daysAgoIso(2),
    };
    const oldManual = {
      id: "mnf-old-75d",
      nomor_nota: "MNF-OLD-75D",
      nama_pembeli: "Pak Lama",
      telepon_pembeli: "081234567899",
      alamat_pembeli: "Probolinggo",
      total: 120000,
      waktu_kejadian: daysAgoIso(75),
    };

    const { getEl } = await runDashboardWithStocks(
      products,
      { "st-1": { p1: { jumlah: 5 } } },
      {
        transactions: [oldTx, ...recentTxList],
        manualSales: [oldManual, recentManual],
      },
    );

    const homeRecentHtml = getEl("homeRecentTxList").innerHTML;
    recentTxList.forEach((t) => {
      assert.ok(
        homeRecentHtml.includes(t.nomor_nota),
        `Home recent receipts must keep all 5 recent store receipts (${t.nomor_nota}) without slicing to 4`,
      );
    });
    assert.ok(
      homeRecentHtml.includes("MNF-RECENT-1"),
      "Home recent receipts must include manual receipts from last 1 month",
    );
    assert.ok(
      !homeRecentHtml.includes("INV-OLD-75D") &&
        !homeRecentHtml.includes("MNF-OLD-75D"),
      "Home recent receipts must exclude receipts older than 1 month",
    );
    assert.strictEqual(getEl("homeRecentCountBadge").textContent, "6 nota");

    const myTxHtml = getEl("myTxBody").innerHTML;
    assert.ok(myTxHtml.includes("INV-RECENT-4"));
    assert.ok(!myTxHtml.includes("INV-OLD-75D"));
    const myManualHtml = getEl("myManualSalesBody").innerHTML;
    assert.ok(myManualHtml.includes("MNF-RECENT-1"));
    assert.ok(!myManualHtml.includes("MNF-OLD-75D"));

    // Switching period filter to "all" reveals older archive receipts too
    getEl("myTxPeriodFilter").value = "all";
    await getEl("myTxPeriodFilter").dispatchEvent({ type: "change" });
    assert.ok(getEl("myTxBody").innerHTML.includes("INV-OLD-75D"));
    assert.ok(getEl("myManualSalesBody").innerHTML.includes("MNF-OLD-75D"));
  });

  async function runAuthLockScenario({
    scriptFile,
    sessionKey,
    sessionPayload,
    screenLockKey,
    verifierKey,
    initialVerifier,
    initiallyLocked = false,
    onLine = true,
    fakeClock = null,
    fetchHandler,
  }) {
    const code = fs.readFileSync(
      path.join(__dirname, "..", scriptFile),
      "utf8",
    );
    const localStore = new Map();
    const sessStore = new Map();
    if (sessionPayload) {
      sessStore.set(sessionKey, JSON.stringify(sessionPayload));
    }
    if (initiallyLocked && screenLockKey) {
      sessStore.set(screenLockKey, "1");
    }
    if (initialVerifier && verifierKey) {
      sessStore.set(verifierKey, initialVerifier);
    }
    const makeStoreApi = (m) => ({
      getItem: (k) => (m.has(k) ? m.get(k) : null),
      setItem: (k, v) => m.set(k, String(v)),
      removeItem: (k) => m.delete(k),
    });
    const localStorageMock = makeStoreApi(localStore);
    const sessionStorageMock = makeStoreApi(sessStore);

    const elements = new Map();
    const makeClassList = () => {
      const set = new Set();
      return {
        add: (...cls) => cls.forEach((c) => set.add(c)),
        remove: (...cls) => cls.forEach((c) => set.delete(c)),
        toggle: (c, force) =>
          force === undefined
            ? set.has(c)
              ? (set.delete(c), false)
              : (set.add(c), true)
            : force
              ? (set.add(c), true)
              : (set.delete(c), false),
        contains: (c) => set.has(c),
      };
    };
    const makeEl = (id) => {
      const listeners = {};
      const attrs = {};
      const el = {
        id,
        hidden:
          id.includes("Modal") || id.includes("Error") || id.includes("Shell"),
        value: "",
        textContent: "",
        innerHTML: "",
        disabled: false,
        focused: false,
        style: {},
        dataset: {},
        attrs,
        children: [],
        classList: makeClassList(),
        options: [],
        selectedIndex: 0,
        appendChild: (c) => {
          el.children.push(c);
          return c;
        },
        removeChild: () => {},
        remove: () => {},
        insertBefore: (c) => c,
        setAttribute: (k, v) => {
          attrs[k] = String(v);
          if (k === "hidden") el.hidden = true;
        },
        getAttribute: (k) => (k in attrs ? attrs[k] : null),
        removeAttribute: (k) => {
          delete attrs[k];
          if (k === "hidden") el.hidden = false;
        },
        querySelector: () => null,
        querySelectorAll: () => [],
        closest: () => null,
        focus: () => {
          el.focused = true;
        },
        addEventListener: (ev, fn) => {
          listeners[ev] = listeners[ev] || [];
          listeners[ev].push(fn);
        },
        removeEventListener: (ev, fn) => {
          if (!listeners[ev]) return;
          listeners[ev] = listeners[ev].filter((f) => f !== fn);
        },
        dispatchEvent: async (ev) => {
          const event = {
            preventDefault: () => {},
            stopPropagation: () => {},
            target: el,
            currentTarget: el,
            ...ev,
          };
          for (const fn of listeners[event.type] || []) {
            await fn(event);
          }
        },
        click: () => el.dispatchEvent({ type: "click" }),
      };
      return el;
    };
    const getEl = (id) => {
      if (!elements.has(id)) elements.set(id, makeEl(id));
      return elements.get(id);
    };

    const docListeners = {};
    const docListenerOpts = {};
    const documentMock = {
      hidden: false,
      body: { classList: makeClassList(), appendChild: () => {} },
      head: { appendChild: () => {} },
      getElementById: (id) => getEl(id),
      querySelectorAll: () => [],
      querySelector: () => null,
      createElement: (tag) => makeEl(`dyn-${tag}`),
      createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }),
      addEventListener: (ev, fn, opts) => {
        docListeners[ev] = docListeners[ev] || [];
        docListeners[ev].push(fn);
        docListenerOpts[ev] = docListenerOpts[ev] || [];
        docListenerOpts[ev].push(opts || null);
      },
      removeEventListener: () => {},
    };

    const capturedTimeouts = new Map();
    const capturedIntervals = [];
    let nextFakeTimerId = 1;
    const vmSetTimeout = (fn, delay = 0, ...args) => {
      if (fakeClock && delay >= 1000) {
        const id = nextFakeTimerId++;
        capturedTimeouts.set(id, { fn, delay, args });
        return id;
      }
      const t = setTimeout(fn, delay, ...args);
      if (delay >= 1000 && t && typeof t.unref === "function") {
        t.unref();
      }
      return t;
    };
    const vmClearTimeout = (id) => {
      if (fakeClock && capturedTimeouts.has(id)) {
        capturedTimeouts.delete(id);
        return;
      }
      clearTimeout(id);
    };
    const vmSetInterval = (fn, delay = 0) => {
      if (fakeClock) {
        capturedIntervals.push({ fn, delay });
        return capturedIntervals.length;
      }
      return 0;
    };

    const RealDate = Date;
    const DateForVm = fakeClock
      ? class FakeDate extends RealDate {
          constructor(...args) {
            if (args.length === 0) super(fakeClock.now);
            else super(...args);
          }
          static now() {
            return fakeClock.now;
          }
        }
      : Date;

    const winListeners = {};
    const windowObj = {
      navigator: { onLine },
      document: documentMock,
      localStorage: localStorageMock,
      sessionStorage: sessionStorageMock,
      innerWidth: 1280,
      location: {
        href: `http://localhost/${scriptFile === "admin.js" ? "admin.html" : "dashboard.html"}`,
      },
      addEventListener: (ev, fn) => {
        winListeners[ev] = winListeners[ev] || [];
        winListeners[ev].push(fn);
      },
      removeEventListener: () => {},
      setTimeout: vmSetTimeout,
      clearTimeout: vmClearTimeout,
      setInterval: vmSetInterval,
      clearInterval: () => {},
      fetch: fetchHandler,
    };
    windowObj.window = windowObj;

    const ctx = vm.createContext({
      window: windowObj,
      globalThis: windowObj,
      document: documentMock,
      navigator: windowObj.navigator,
      localStorage: localStorageMock,
      sessionStorage: sessionStorageMock,
      fetch: fetchHandler,
      EventSource: class EventSource {
        constructor() {
          this.readyState = 1;
        }
        addEventListener() {}
        close() {}
      },
      TextEncoder,
      btoa: (s) => Buffer.from(String(s), "binary").toString("base64"),
      atob: (s) => Buffer.from(String(s), "base64").toString("binary"),
      encodeURIComponent,
      decodeURIComponent,
      URL,
      setTimeout: vmSetTimeout,
      clearTimeout: vmClearTimeout,
      setInterval: windowObj.setInterval,
      clearInterval: windowObj.clearInterval,
      Promise,
      WeakSet,
      Set,
      Map,
      Uint8Array,
      Buffer,
      Intl,
      Date: DateForVm,
      JSON,
      Math,
      Number,
      String,
      Boolean,
      Array,
      Object,
      Error,
      RegExp,
      TypeError,
    });

    vm.runInContext(code, ctx);
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    return {
      getEl,
      sessStore,
      localStore,
      windowObj,
      docListeners,
      docListenerOpts,
      capturedTimeouts,
      capturedIntervals,
    };
  }

  await test("Sales keeps session persistent without PIN lock after login, auto-refreshes tokens, and clears session on logout or unrecoverable 401", async () => {
    const calls = [];
    const salesUser = {
      id: "u-sales-1",
      nama: "Rafi",
      username: "rafi",
      peran: "user",
      aktif: true,
    };
    const bootstrapPayload = {
      user: salesUser,
      regions: [{ id: "reg-1", nama: "Jatim", aktif: true }],
      stores: [
        { id: "st-1", nama: "Toko Jaya", wilayah_id: "reg-1", aktif: true },
      ],
      products: [
        {
          id: "p1",
          kode: "AMB",
          nama: "Amino",
          harga_jual: 150000,
          satuan: "btl",
          aktif: true,
        },
      ],
      stocks: { "st-1": { p1: { jumlah: 5 } } },
      transactions: [],
      manualSales: [],
      mutations: [],
      settings: { defaultPaperWidth: 58 },
      serverTime: new Date().toISOString(),
    };

    // Case 1: /api/auth/me returns 401 once -> silent /api/auth/refresh succeeds -> stays open, no PIN requested!
    const refreshedBoot = await runAuthLockScenario({
      scriptFile: "dashboard.js",
      sessionKey: "stokku_sales_session_v1",
      sessionPayload: {
        accessToken: "stale.jwt.token",
        refreshToken: "valid.refresh.token",
        user: salesUser,
      },
      fetchHandler: async (url, opts = {}) => {
        const pathUrl = String(url);
        const headers = opts.headers || {};
        calls.push({ url: pathUrl, method: opts.method || "GET" });
        if (pathUrl.includes("/api/auth/refresh")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              accessToken: "fresh.access.token",
              refreshToken: "fresh.refresh.token",
              user: salesUser,
            }),
          };
        }
        if (pathUrl.includes("/api/auth/me")) {
          if (headers.Authorization === "Bearer stale.jwt.token") {
            return {
              ok: false,
              status: 401,
              json: async () => ({ error: "Token kedaluwarsa." }),
            };
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({ user: salesUser }),
          };
        }
        if (pathUrl.includes("/api/bootstrap")) {
          return { ok: true, status: 200, json: async () => bootstrapPayload };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      },
    });

    assert.strictEqual(refreshedBoot.getEl("salesAuthGate").hidden, true);
    assert.strictEqual(refreshedBoot.getEl("salesShell").hidden, false);
    assert.ok(
      calls.some((c) => c.url.includes("/api/auth/refresh")),
      "Boot with stale accessToken must refresh silently",
    );
    assert.ok(
      !calls.some(
        (c) =>
          c.url.includes("/api/auth/verify-pin") ||
          c.url.includes("/api/auth/sales-login"),
      ),
      "Must NEVER ask for PIN again after login",
    );
    const savedInLocal = JSON.parse(
      refreshedBoot.localStore.get("stokku_sales_session_v1"),
    );
    assert.strictEqual(savedInLocal.accessToken, "fresh.access.token");
    assert.strictEqual(
      refreshedBoot.sessStore.has("stokku_sales_session_v1"),
      false,
    );

    // Case 2: Both access & refresh rejected with 401 -> cleanly returns to login screen without PIN lock loop
    const failedBoot = await runAuthLockScenario({
      scriptFile: "dashboard.js",
      sessionKey: "stokku_sales_session_v1",
      sessionPayload: {
        accessToken: "expired.jwt.token",
        refreshToken: "expired.refresh.token",
        user: salesUser,
      },
      fetchHandler: async (url) => {
        const pathUrl = String(url);
        if (pathUrl.includes("/api/auth/me")) {
          return {
            ok: false,
            status: 401,
            json: async () => ({ error: "Token kedaluwarsa." }),
          };
        }
        if (pathUrl.includes("/api/auth/refresh")) {
          return {
            ok: false,
            status: 401,
            json: async () => ({ error: "Refresh token kedaluwarsa." }),
          };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      },
    });
    assert.strictEqual(failedBoot.getEl("salesAuthGate").hidden, false);
    assert.strictEqual(failedBoot.getEl("salesShell").hidden, true);
    assert.strictEqual(
      failedBoot.localStore.has("stokku_sales_session_v1"),
      false,
    );
  });

  await test("Sales offline boot with open session keeps shell open without PIN prompt and salesLogoutBtn exits cleanly", async () => {
    const salesUser = {
      id: "u-sales-2",
      nama: "Budi",
      username: "budi",
      peran: "user",
      aktif: true,
    };

    const { getEl, sessStore, localStore } = await runAuthLockScenario({
      scriptFile: "dashboard.js",
      sessionKey: "stokku_sales_session_v1",
      onLine: false,
      sessionPayload: {
        accessToken: "cached.jwt.token",
        refreshToken: "cached.refresh.token",
        user: salesUser,
      },
      fetchHandler: async () => {
        throw new TypeError("Failed to fetch (offline)");
      },
    });

    assert.strictEqual(
      getEl("salesAuthGate").hidden,
      true,
      "Offline boot with active session must stay inside shell",
    );
    assert.strictEqual(getEl("salesShell").hidden, false);

    // Explicit logout returns to login gate and clears both storages
    await getEl("salesLogoutBtn").click();
    assert.strictEqual(getEl("salesAuthGate").hidden, false);
    assert.strictEqual(getEl("salesShell").hidden, true);
    assert.strictEqual(sessStore.has("stokku_sales_session_v1"), false);
    assert.strictEqual(localStore.has("stokku_sales_session_v1"), false);
  });

  await test("Admin keeps session persistent without lock screen after login, silently refreshes tokens, stays open offline, and clears session on logout or unrecoverable 401", async () => {
    const calls = [];
    const adminUser = {
      id: "u-admin-1",
      nama: "Super Admin",
      username: "admin",
      peran: "admin",
      aktif: true,
    };
    const adminSnap = {
      user: adminUser,
      users: [adminUser],
      regions: [],
      stores: [],
      products: [],
      stocks: {},
      transactions: [],
      manualSales: [],
      mutations: [],
      offlineQueue: [],
      auditLogs: [],
      settings: { defaultPaperWidth: 58 },
      serverTime: new Date().toISOString(),
    };

    // Case 1: /api/auth/me returns 401 -> silent /api/auth/refresh succeeds -> stays open in adminShell with no lock modal
    const refreshedAdmin = await runAuthLockScenario({
      scriptFile: "admin.js",
      sessionKey: "stokku_admin_session_v1",
      screenLockKey: "stokku_admin_screen_locked_v1",
      initiallyLocked: true,
      sessionPayload: {
        accessToken: "stale.admin.jwt",
        refreshToken: "valid.admin.refresh",
        user: adminUser,
      },
      fetchHandler: async (url, opts = {}) => {
        const pathUrl = String(url);
        const headers = opts.headers || {};
        calls.push({ url: pathUrl, method: opts.method || "GET" });
        if (pathUrl.includes("/api/auth/refresh")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              accessToken: "fresh.admin.jwt",
              refreshToken: "fresh.admin.refresh",
              user: adminUser,
            }),
          };
        }
        if (pathUrl.includes("/api/auth/me")) {
          if (headers.Authorization === "Bearer stale.admin.jwt") {
            return {
              ok: false,
              status: 401,
              json: async () => ({ error: "Token kedaluwarsa." }),
            };
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({ user: adminUser }),
          };
        }
        if (pathUrl.includes("/api/bootstrap")) {
          return { ok: true, status: 200, json: async () => adminSnap };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      },
    });

    assert.strictEqual(refreshedAdmin.getEl("adminLoginScreen").hidden, true);
    assert.strictEqual(refreshedAdmin.getEl("adminShell").hidden, false);
    assert.strictEqual(
      refreshedAdmin.sessStore.has("stokku_admin_screen_locked_v1"),
      false,
    );
    assert.ok(calls.some((c) => c.url.includes("/api/auth/refresh")));
    assert.ok(!calls.some((c) => c.url.includes("/api/auth/verify-pin")));
    const savedInLocal = JSON.parse(
      refreshedAdmin.localStore.get("stokku_admin_session_v1"),
    );
    assert.strictEqual(savedInLocal.accessToken, "fresh.admin.jwt");

    // Case 2: Both access & refresh rejected with 401 -> cleanly returns to login screen
    const failedAdmin = await runAuthLockScenario({
      scriptFile: "admin.js",
      sessionKey: "stokku_admin_session_v1",
      sessionPayload: {
        accessToken: "expired.admin.jwt",
        refreshToken: "expired.admin.refresh",
        user: adminUser,
      },
      fetchHandler: async (url) => {
        const pathUrl = String(url);
        if (pathUrl.includes("/api/auth/me")) {
          return {
            ok: false,
            status: 401,
            json: async () => ({ error: "Token kedaluwarsa." }),
          };
        }
        if (pathUrl.includes("/api/auth/refresh")) {
          return {
            ok: false,
            status: 401,
            json: async () => ({ error: "Refresh token kedaluwarsa." }),
          };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      },
    });
    assert.strictEqual(failedAdmin.getEl("adminLoginScreen").hidden, false);
    assert.strictEqual(failedAdmin.getEl("adminShell").hidden, true);
    assert.strictEqual(
      failedAdmin.localStore.has("stokku_admin_session_v1"),
      false,
    );

    // Case 3: Offline Admin boot stays inside adminShell without lock screen, and Logout clears storages
    const offlineAdmin = await runAuthLockScenario({
      scriptFile: "admin.js",
      sessionKey: "stokku_admin_session_v1",
      onLine: false,
      sessionPayload: savedInLocal,
      fetchHandler: async () => {
        throw new TypeError("Failed to fetch (offline)");
      },
    });
    assert.strictEqual(offlineAdmin.getEl("adminLoginScreen").hidden, true);
    assert.strictEqual(offlineAdmin.getEl("adminShell").hidden, false);

    await offlineAdmin.getEl("adminLogoutBtn").click();
    assert.strictEqual(offlineAdmin.getEl("adminLoginScreen").hidden, false);
    assert.strictEqual(offlineAdmin.getEl("adminShell").hidden, true);
    assert.strictEqual(
      offlineAdmin.sessStore.has("stokku_admin_session_v1"),
      false,
    );
    assert.strictEqual(
      offlineAdmin.localStore.has("stokku_admin_session_v1"),
      false,
    );
  });

  await test("Stock notifications ignore stok 0 completely and only notify when store stock <= 2 (> 0)", async () => {
    const prods = [
      {
        id: "p-zero",
        kode: "ZRO",
        nama: "Produk Nol",
        harga_jual: 10000,
        satuan: "btl",
        aktif: true,
      },
      {
        id: "p-two",
        kode: "TWO",
        nama: "Produk Tinggal Dua",
        harga_jual: 15000,
        satuan: "btl",
        aktif: true,
      },
      {
        id: "p-ok",
        kode: "OK1",
        nama: "Produk Aman",
        harga_jual: 20000,
        satuan: "btl",
        aktif: true,
      },
    ];
    const stores = [
      {
        id: "st-alert",
        nama: "Toko Uji Notif",
        tipe: "toko",
        alamat: "Jl 1",
        nama_pic: "Budi",
        kontak_pic: "08123",
        wilayah_id: "reg-1",
        zona_waktu: "WIB",
        aktif: true,
      },
    ];
    const regions = [{ id: "reg-1", nama: "Jatim", aktif: true }];

    // Case 1: Only stok 0 + stok 10 -> ZERO notification badge or toast on Sales & Admin
    const salesUser = {
      id: "u-s1",
      nama: "Sales",
      username: "sales1",
      peran: "user",
      aktif: true,
    };
    const zeroOnlySales = await runAuthLockScenario({
      scriptFile: "dashboard.js",
      sessionKey: "stokku_sales_session_v1",
      screenLockKey: "stokku_screen_locked_v1",
      sessionPayload: {
        accessToken: "ok.jwt",
        refreshToken: "ok.ref",
        user: salesUser,
      },
      fetchHandler: async (url) => {
        if (String(url).includes("/api/auth/me")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ user: salesUser }),
          };
        }
        if (String(url).includes("/api/bootstrap")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              user: salesUser,
              regions,
              stores,
              products: prods,
              stocks: {
                "st-alert": {
                  "p-zero": { jumlah: 0 },
                  "p-two": { jumlah: 10 },
                  "p-ok": { jumlah: 12 },
                },
              },
              transactions: [],
              manualSales: [],
              mutations: [],
              settings: { defaultPaperWidth: 58 },
              serverTime: new Date().toISOString(),
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      },
    });
    assert.strictEqual(zeroOnlySales.getEl("salesNavBellBadge").hidden, true);
    assert.strictEqual(zeroOnlySales.getEl("toastRegion").children.length, 0);

    // Case 2: One product drops to 2 alongside stok 0 -> notifies ONLY for Produk Tinggal Dua
    const twoSales = await runAuthLockScenario({
      scriptFile: "dashboard.js",
      sessionKey: "stokku_sales_session_v1",
      screenLockKey: "stokku_screen_locked_v1",
      sessionPayload: {
        accessToken: "ok.jwt",
        refreshToken: "ok.ref",
        user: salesUser,
      },
      fetchHandler: async (url) => {
        if (String(url).includes("/api/auth/me")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ user: salesUser }),
          };
        }
        if (String(url).includes("/api/bootstrap")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              user: salesUser,
              regions,
              stores,
              products: prods,
              stocks: {
                "st-alert": {
                  "p-zero": { jumlah: 0 },
                  "p-two": { jumlah: 2 },
                  "p-ok": { jumlah: 12 },
                },
              },
              transactions: [],
              manualSales: [],
              mutations: [],
              settings: { defaultPaperWidth: 58 },
              serverTime: new Date().toISOString(),
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      },
    });
    assert.strictEqual(twoSales.getEl("salesNavBellBadge").hidden, false);
    assert.strictEqual(twoSales.getEl("salesNavBellBadge").textContent, "1");
    assert.strictEqual(twoSales.getEl("toastRegion").children.length, 1);
    const salesToastText =
      twoSales.getEl("toastRegion").children[0].textContent;
    assert.ok(salesToastText.includes("Produk Tinggal Dua"));
    assert.ok(!salesToastText.includes("Produk Nol"));

    // Case 3: Admin overview & notifications also ignore stok 0 and alert on stok === 2
    const adminUser = {
      id: "u-a1",
      nama: "Admin",
      username: "admin",
      peran: "admin",
      aktif: true,
    };
    const twoAdmin = await runAuthLockScenario({
      scriptFile: "admin.js",
      sessionKey: "stokku_admin_session_v1",
      sessionPayload: {
        accessToken: "ok.jwt",
        refreshToken: "ok.ref",
        user: adminUser,
      },
      fetchHandler: async (url) => {
        if (String(url).includes("/api/auth/me")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ user: adminUser }),
          };
        }
        if (String(url).includes("/api/bootstrap")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              user: adminUser,
              users: [adminUser],
              regions,
              stores,
              products: prods,
              stocks: {
                "st-alert": {
                  "p-zero": { jumlah: 0 },
                  "p-two": { jumlah: 2 },
                  "p-ok": { jumlah: 12 },
                },
              },
              transactions: [],
              manualSales: [],
              mutations: [],
              offlineQueue: [],
              auditLogs: [],
              settings: { defaultPaperWidth: 58 },
              serverTime: new Date().toISOString(),
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      },
    });
    assert.strictEqual(twoAdmin.getEl("adminNavBellBadge").hidden, false);
    assert.strictEqual(twoAdmin.getEl("adminNavBellBadge").textContent, "1");
    assert.strictEqual(twoAdmin.getEl("kpiNeedsAction").textContent, "1");
    const actionHtml = twoAdmin.getEl("actionNeededList").innerHTML;
    assert.ok(actionHtml.includes("STOK TINGGAL 2"));
    assert.ok(actionHtml.includes("Produk Tinggal Dua"));
    assert.ok(!actionHtml.includes("STOK 0"));
    assert.ok(!actionHtml.includes("Produk Nol"));
    const adminToastText =
      twoAdmin.getEl("toastRegion").children[0].textContent;
    assert.ok(adminToastText.includes("Produk Tinggal Dua"));
    assert.ok(!adminToastText.includes("Produk Nol"));
  });

  await test("Overview Status Stok per Toko condenses columns cleanly on mobile without clipping", async () => {
    const admHtml = fs.readFileSync(
      path.join(__dirname, "..", "admin.html"),
      "utf8",
    );
    const tblCss = fs.readFileSync(
      path.join(__dirname, "..", "ui-table.css"),
      "utf8",
    );
    const admJs = fs.readFileSync(
      path.join(__dirname, "..", "admin.js"),
      "utf8",
    );
    assert.ok(admHtml.includes("overview-stores-table"));
    assert.ok(admHtml.includes('<th class="col-hide-mobile">Tipe</th>'));
    assert.ok(admHtml.includes('<th class="col-hide-mobile">Wilayah</th>'));
    assert.ok(
      admHtml.includes('<th class="col-hide-mobile">PIC &amp; Kontak</th>'),
    );
    assert.ok(
      admHtml.includes(
        '<th class="col-hide-mobile text-right">Nilai Stok</th>',
      ),
    );
    assert.ok(tblCss.includes(".store-meta-mobile"));
    assert.ok(tblCss.includes(".store-value-mobile"));
    assert.ok(admJs.includes('class="store-meta-mobile"'));
    assert.ok(admJs.includes('class="store-value-mobile mono"'));
    assert.ok(admJs.includes("data-overview-store"));

    // Manajemen Akun uses same mobile 3-column condensation
    assert.ok(admHtml.includes("admin-users-table"));
    assert.ok(admHtml.includes('<th class="col-hide-mobile">Username</th>'));
    assert.ok(
      admHtml.includes('<th class="col-hide-mobile">Email Verifikasi</th>'),
    );
    assert.ok(admHtml.includes('<th class="col-hide-mobile">Status Sesi</th>'));
    assert.ok(tblCss.includes(".user-meta-mobile"));
    assert.ok(tblCss.includes(".admin-users-table .user-actions-group"));
    assert.ok(admJs.includes('class="user-meta-mobile mono"'));
    assert.ok(admJs.includes("user-actions-group"));

    // Stok Masuk history table & workspace mobile layout
    const admCss = fs.readFileSync(
      path.join(__dirname, "..", "admin.css"),
      "utf8",
    );
    assert.ok(admHtml.includes("restock-history-table"));
    assert.ok(
      admHtml.includes('<th class="ui-table-head col-hide-mobile">Lokasi</th>'),
    );
    assert.ok(
      admHtml.includes('<th class="ui-table-head col-hide-mobile">Produk</th>'),
    );
    assert.ok(
      admHtml.includes('<th class="ui-table-head col-hide-mobile">Admin</th>'),
    );
    assert.ok(tblCss.includes(".restock-hist-mobile"));
    assert.ok(tblCss.includes(".restock-after-mobile"));
    assert.ok(admJs.includes('class="restock-hist-mobile"'));
    assert.ok(admJs.includes('class="restock-after-mobile mono"'));
    assert.ok(
      admJs.includes('inputmode="numeric" class="input input-sm restock-qty'),
    );
    assert.ok(admCss.includes("scroll-snap-type: x proximity"));

    // Riwayat Penjualan Petani mobile 3-column condensation on both Sales & Admin
    const dashHtml = fs.readFileSync(
      path.join(__dirname, "..", "dashboard.html"),
      "utf8",
    );
    const dashJs = fs.readFileSync(
      path.join(__dirname, "..", "dashboard.js"),
      "utf8",
    );
    assert.ok(dashHtml.includes("manual-sales-table"));
    assert.ok(
      dashHtml.includes('<th class="ui-table-head col-hide-mobile">Waktu</th>'),
    );
    assert.ok(
      dashHtml.includes(
        '<th class="ui-table-head col-hide-mobile">Alamat</th>',
      ),
    );
    assert.ok(admHtml.includes("manual-sales-table"));
    assert.ok(
      admHtml.includes('<th class="ui-table-head col-hide-mobile">Sales</th>'),
    );
    assert.ok(tblCss.includes(".manual-meta-mobile"));
    assert.ok(tblCss.includes(".manual-actions-group"));
    assert.ok(dashJs.includes('class="manual-meta-mobile"'));
    assert.ok(admJs.includes('class="manual-meta-mobile"'));
    assert.ok(admJs.includes("manual-actions-group"));
  });

  await test("Neither Sales nor Admin shows any inactivity screen lock even after 30+ minutes idle", async () => {
    const emptyBoot = {
      regions: [],
      stores: [],
      products: [],
      stocks: {},
      transactions: [],
      manualSales: [],
      mutations: [],
      offlineQueue: [],
      auditLogs: [],
      settings: { defaultPaperWidth: 58 },
      serverTime: new Date().toISOString(),
    };

    // Sales: never locks or asks for PIN even after 30 minutes idle
    const salesClock = { now: 1700000000000 };
    const salesUser = {
      id: "u-idle-1",
      nama: "Sales Aktif",
      username: "sales.aktif",
      peran: "user",
      aktif: true,
    };
    const salesSim = await runAuthLockScenario({
      scriptFile: "dashboard.js",
      sessionKey: "stokku_sales_session_v1",
      fakeClock: salesClock,
      onLine: true,
      sessionPayload: {
        accessToken: "valid.token",
        refreshToken: "valid.refresh",
        user: salesUser,
      },
      fetchHandler: async (url) => {
        const u = String(url);
        if (u.includes("/api/auth/me")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ user: salesUser }),
          };
        }
        if (u.includes("/api/bootstrap")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ ...emptyBoot, user: salesUser }),
          };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      },
    });
    salesClock.now += 30 * 60 * 1000;
    for (const iv of salesSim.capturedIntervals) {
      await iv.fn();
    }
    assert.strictEqual(salesSim.getEl("salesShell").hidden, false);
    assert.strictEqual(salesSim.getEl("salesAuthGate").hidden, true);

    // Admin: never locks or prompts after inactivity either
    const adminClock = { now: 1700000000000 };
    const adminUser = {
      id: "u-idle-adm",
      nama: "Admin Aktif",
      username: "admin@stokku.co.id",
      peran: "admin",
      aktif: true,
    };
    const adminSim = await runAuthLockScenario({
      scriptFile: "admin.js",
      sessionKey: "stokku_admin_session_v1",
      fakeClock: adminClock,
      onLine: true,
      sessionPayload: {
        accessToken: "valid.token",
        refreshToken: "valid.refresh",
        user: adminUser,
      },
      fetchHandler: async (url) => {
        const u = String(url);
        if (u.includes("/api/auth/me")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ user: adminUser }),
          };
        }
        if (u.includes("/api/bootstrap")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ...emptyBoot,
              user: adminUser,
              users: [adminUser],
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      },
    });
    adminClock.now += 30 * 60 * 1000;
    for (const [, entry] of Array.from(adminSim.capturedTimeouts.entries())) {
      entry.fn(...entry.args);
    }
    for (const iv of adminSim.capturedIntervals) {
      await iv.fn();
    }
    assert.strictEqual(adminSim.getEl("adminShell").hidden, false);
    assert.strictEqual(adminSim.getEl("adminLoginScreen").hidden, true);
  });

  await test("Sales clears stale lock flags, refreshes expired JWT without PIN prompt, and serverless secret is deterministic when SUPABASE_SERVICE_ROLE_KEY is present", async () => {
    const { resolveTokenSecret } = require("../lib/auth");
    const s1 = resolveTokenSecret(
      { VERCEL: "1", SUPABASE_SERVICE_ROLE_KEY: "srv-key-123" },
      ["node", "server.js"],
    );
    const s2 = resolveTokenSecret(
      { VERCEL: "1", SUPABASE_SERVICE_ROLE_KEY: "srv-key-123" },
      ["node", "server.js"],
    );
    assert.strictEqual(s1, s2);
    assert.strictEqual(s1.length, 64);

    const expPayload = Buffer.from(
      JSON.stringify({ sub: "u-sales-exp", exp: Date.now() - 60000 }),
    ).toString("base64url");
    const expiredJwt = `h.${expPayload}.s`;
    let refreshCalls = 0;

    const sim = await runAuthLockScenario({
      scriptFile: "dashboard.js",
      sessionKey: "stokku_sales_session_v1",
      screenLockKey: "stokku_screen_locked_v1",
      initiallyLocked: true,
      sessionPayload: {
        accessToken: expiredJwt,
        refreshToken: "valid-ref",
        user: {
          id: "u-sales-exp",
          nama: "Siti",
          username: "siti",
          peran: "user",
          aktif: true,
        },
      },
      fetchHandler: async (url) => {
        if (url === "/api/auth/refresh") {
          refreshCalls += 1;
          return {
            ok: true,
            status: 200,
            json: async () => ({
              accessToken: "fresh-tok",
              refreshToken: "fresh-ref",
              user: {
                id: "u-sales-exp",
                nama: "Siti",
                username: "siti",
                peran: "user",
                aktif: true,
              },
            }),
          };
        }
        if (url === "/api/auth/me") {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              user: {
                id: "u-sales-exp",
                nama: "Siti",
                username: "siti",
                peran: "user",
                aktif: true,
              },
            }),
          };
        }
        if (url === "/api/bootstrap") {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              user: {
                id: "u-sales-exp",
                nama: "Siti",
                username: "siti",
                peran: "user",
                aktif: true,
              },
              settings: { defaultPaperWidth: 58 },
              regions: [],
              stores: [],
              products: [],
              stocks: {},
              transactions: [],
              manualSales: [],
              mutations: [],
              serverTime: new Date().toISOString(),
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      },
    });

    assert.strictEqual(refreshCalls, 1);
    assert.strictEqual(sim.sessStore.has("stokku_screen_locked_v1"), false);
    assert.strictEqual(sim.getEl("salesShell").hidden, false);
    assert.strictEqual(sim.getEl("salesAuthGate").hidden, true);

    const admHtml = fs.readFileSync(
      path.join(__dirname, "..", "admin.html"),
      "utf8",
    );
    const dashHtml = fs.readFileSync(
      path.join(__dirname, "..", "dashboard.html"),
      "utf8",
    );
    assert.strictEqual(
      (admHtml.match(/id="adminChangePasswordForm"/g) || []).length,
      1,
      "admin.html must have only one adminChangePasswordForm",
    );
    assert.strictEqual(
      (admHtml.match(/id="restockLargeConfirmWrap"/g) || []).length,
      1,
      "admin.html must have only one restockLargeConfirmWrap",
    );
    assert.strictEqual(
      /<label[^>]*id="restockLargeConfirmWrap"[^>]*style=/i.test(admHtml),
      false,
      "restockLargeConfirmWrap must not use inline display style overriding hidden",
    );
    assert.strictEqual(admHtml.includes('id="adminLockModal"'), false);
    assert.strictEqual(admHtml.includes('id="adminUnlockPassword"'), false);
    assert.strictEqual(admHtml.includes('id="adminNavLockBtn"'), false);
    assert.ok(
      admHtml.indexOf('id="toastRegion"') >
        admHtml.indexOf('id="receiptModal"'),
      "admin #toastRegion must be outside #adminShell at body level",
    );
    assert.strictEqual(dashHtml.includes('id="screenLockModal"'), false);
    assert.strictEqual(dashHtml.includes('id="unlockPinInput"'), false);
    assert.strictEqual(dashHtml.includes('id="lockScreenBtn"'), false);
    assert.ok(
      dashHtml.indexOf('id="toastRegion"') >
        dashHtml.indexOf('id="stockOutModal"'),
      "dashboard #toastRegion must be outside #salesShell at body level",
    );
  });

  console.log(`\nAll ${passed} home stock & session lock tests passed!\n`);
}

runTests().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
