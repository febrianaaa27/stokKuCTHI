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
    const documentMock = {
      hidden: false,
      body: { classList: makeClassList(), appendChild: () => {} },
      head: { appendChild: () => {} },
      getElementById: (id) => getEl(id),
      querySelectorAll: () => [],
      querySelector: () => null,
      createElement: (tag) => makeEl(`dyn-${tag}`),
      createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }),
      addEventListener: (ev, fn) => {
        docListeners[ev] = docListeners[ev] || [];
        docListeners[ev].push(fn);
      },
      removeEventListener: () => {},
    };

    const vmSetTimeout = (fn, delay = 0, ...args) => {
      const t = setTimeout(fn, delay, ...args);
      if (delay >= 1000 && t && typeof t.unref === "function") {
        t.unref();
      }
      return t;
    };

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
      clearTimeout,
      setInterval: () => 0,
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
      RegExp,
      TypeError,
    });

    vm.runInContext(code, ctx);
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    return { getEl, sessStore, localStore, windowObj, docListeners };
  }

  await test("Sales boot after 401 token/refresh failure stays in PIN-only lock modal without kicking to full login, and PIN re-authenticates via sales-login", async () => {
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

    const { getEl, sessStore } = await runAuthLockScenario({
      scriptFile: "dashboard.js",
      sessionKey: "stokku_sales_session_v1",
      screenLockKey: "stokku_screen_locked_v1",
      sessionPayload: {
        accessToken: "expired.jwt.token",
        refreshToken: "expired.refresh.token",
        user: salesUser,
      },
      fetchHandler: async (url, opts = {}) => {
        const pathUrl = String(url);
        const body = opts.body ? JSON.parse(opts.body) : {};
        calls.push({ url: pathUrl, method: opts.method || "GET", body });
        if (pathUrl.includes("/api/auth/me")) {
          return {
            ok: false,
            status: 401,
            json: async () => ({
              error: "Token tidak valid atau telah kedaluwarsa.",
            }),
          };
        }
        if (pathUrl.includes("/api/auth/refresh")) {
          return {
            ok: false,
            status: 401,
            json: async () => ({ error: "Refresh token kedaluwarsa." }),
          };
        }
        if (pathUrl.includes("/api/auth/sales-login")) {
          assert.strictEqual(body.username, "rafi");
          assert.strictEqual(body.password, "1234");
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
        if (pathUrl.includes("/api/bootstrap")) {
          return { ok: true, status: 200, json: async () => bootstrapPayload };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      },
    });

    assert.strictEqual(
      getEl("salesAuthGate").hidden,
      true,
      "Must NOT kick open Sales tab back to full login gate on 401",
    );
    assert.strictEqual(getEl("salesShell").hidden, false);
    assert.strictEqual(
      getEl("screenLockModal").hidden,
      false,
      "Must show PIN-only screenLockModal instead of full login",
    );
    assert.ok(sessStore.has("stokku_sales_session_v1"));

    // Unlock using ONLY PIN input (no username prompt)
    getEl("unlockPinInput").value = "1234";
    await getEl("unlockForm").dispatchEvent({ type: "submit" });
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }

    assert.strictEqual(getEl("screenLockModal").hidden, true);
    assert.strictEqual(getEl("salesAuthGate").hidden, true);
    assert.ok(
      calls.some((c) => c.url.includes("/api/auth/sales-login")),
      "Unlock after token expiry must re-issue tokens via /api/auth/sales-login",
    );
    assert.ok(
      calls.some((c) => c.url.includes("/api/bootstrap")),
      "Unlock must sync bootstrap data after acquiring fresh access token",
    );
    const savedAfter = JSON.parse(sessStore.get("stokku_sales_session_v1"));
    assert.strictEqual(savedAfter.accessToken, "fresh.access.token");
  });

  await test("Sales offline boot with open session keeps shell open and Keluar/Ganti Akun exits cleanly", async () => {
    const salesUser = {
      id: "u-sales-2",
      nama: "Budi",
      username: "budi",
      peran: "user",
      aktif: true,
    };

    const { getEl, sessStore } = await runAuthLockScenario({
      scriptFile: "dashboard.js",
      sessionKey: "stokku_sales_session_v1",
      screenLockKey: "stokku_screen_locked_v1",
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

    // Explicit Keluar / Ganti Akun returns to full login gate and clears session
    await getEl("lockSwitchAccountBtn").click();
    assert.strictEqual(getEl("salesAuthGate").hidden, false);
    assert.strictEqual(getEl("salesShell").hidden, true);
    assert.strictEqual(sessStore.has("stokku_sales_session_v1"), false);
  });

  await test("Admin boot after 401 token/refresh failure stays in password-only lock modal without kicking to full login", async () => {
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

    const { getEl, sessStore } = await runAuthLockScenario({
      scriptFile: "admin.js",
      sessionKey: "stokku_admin_session_v1",
      screenLockKey: "stokku_admin_screen_locked_v1",
      sessionPayload: {
        accessToken: "expired.admin.jwt",
        refreshToken: "expired.admin.refresh",
        user: adminUser,
      },
      fetchHandler: async (url, opts = {}) => {
        const pathUrl = String(url);
        const body = opts.body ? JSON.parse(opts.body) : {};
        calls.push({ url: pathUrl, method: opts.method || "GET", body });
        if (pathUrl.includes("/api/auth/me")) {
          return {
            ok: false,
            status: 401,
            json: async () => ({
              error: "Token tidak valid atau telah kedaluwarsa.",
            }),
          };
        }
        if (pathUrl.includes("/api/auth/refresh")) {
          return {
            ok: false,
            status: 401,
            json: async () => ({ error: "Refresh token kedaluwarsa." }),
          };
        }
        if (pathUrl.includes("/api/auth/login")) {
          assert.strictEqual(body.username, "admin");
          assert.strictEqual(body.password, "AdminPass123");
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
        if (pathUrl.includes("/api/bootstrap")) {
          return { ok: true, status: 200, json: async () => adminSnap };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      },
    });

    assert.strictEqual(
      getEl("adminLoginScreen").hidden,
      true,
      "Must NOT kick open Admin tab back to full login screen on 401",
    );
    assert.strictEqual(getEl("adminShell").hidden, false);
    assert.strictEqual(
      getEl("adminLockModal").hidden,
      false,
      "Must show password-only adminLockModal instead of full login",
    );

    getEl("adminUnlockPassword").value = "AdminPass123";
    await getEl("adminUnlockForm").dispatchEvent({ type: "submit" });
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }

    assert.strictEqual(getEl("adminLockModal").hidden, true);
    assert.strictEqual(getEl("adminLoginScreen").hidden, true);
    assert.ok(calls.some((c) => c.url.includes("/api/auth/login")));
    assert.ok(calls.some((c) => c.url.includes("/api/bootstrap")));
    const savedAfter = JSON.parse(sessStore.get("stokku_admin_session_v1"));
    assert.strictEqual(savedAfter.accessToken, "fresh.admin.jwt");
    const savedVerifier = sessStore.get("stokku_admin_verifier_v1");
    assert.ok(
      savedVerifier,
      "Unlocking online stores in-session SHA-256 verifier",
    );

    // Admin Keluar / Ganti Akun returns to full login screen and wipes verifier
    await getEl("adminLockSwitchBtn").click();
    assert.strictEqual(getEl("adminLoginScreen").hidden, false);
    assert.strictEqual(getEl("adminShell").hidden, true);
    assert.strictEqual(sessStore.has("stokku_admin_session_v1"), false);
    assert.strictEqual(sessStore.has("stokku_admin_verifier_v1"), false);

    // Offline Admin boot with open locked session verifies password locally without full re-login
    const offlineAdmin = await runAuthLockScenario({
      scriptFile: "admin.js",
      sessionKey: "stokku_admin_session_v1",
      screenLockKey: "stokku_admin_screen_locked_v1",
      verifierKey: "stokku_admin_verifier_v1",
      initialVerifier: savedVerifier,
      initiallyLocked: true,
      onLine: false,
      sessionPayload: savedAfter,
      fetchHandler: async () => {
        throw new Error("Should not hit network while offline");
      },
    });
    assert.strictEqual(offlineAdmin.getEl("adminLoginScreen").hidden, true);
    assert.strictEqual(offlineAdmin.getEl("adminLockModal").hidden, false);

    offlineAdmin.getEl("adminUnlockPassword").value = "WrongPass999";
    await offlineAdmin
      .getEl("adminUnlockForm")
      .dispatchEvent({ type: "submit" });
    assert.strictEqual(offlineAdmin.getEl("adminLockModal").hidden, false);
    assert.strictEqual(offlineAdmin.getEl("adminUnlockError").hidden, false);

    offlineAdmin.getEl("adminUnlockPassword").value = "AdminPass123";
    await offlineAdmin
      .getEl("adminUnlockForm")
      .dispatchEvent({ type: "submit" });
    assert.strictEqual(offlineAdmin.getEl("adminLockModal").hidden, true);
    assert.strictEqual(offlineAdmin.getEl("adminLoginScreen").hidden, true);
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
      screenLockKey: "stokku_admin_screen_locked_v1",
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

  console.log(`\nAll ${passed} home stock & session lock tests passed!\n`);
}

runTests().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
