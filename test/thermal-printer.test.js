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
    toArray: () => Array.from(set),
  };
}

function createFakeElement(id, initial = {}) {
  const listeners = new Map();
  const attrs = new Map();
  return {
    id,
    hidden: Boolean(initial.hidden),
    disabled: Boolean(initial.disabled),
    checked: Boolean(initial.checked),
    value: initial.value ?? "",
    textContent: initial.textContent ?? "",
    innerHTML: "",
    options: [],
    className: initial.className ?? "",
    dataset: initial.dataset || {},
    style: {},
    classList: createFakeClassList(initial.classes || []),
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent: async (ev) => {
      const fns = listeners.get(ev.type) || [];
      for (const fn of fns) await fn(ev);
    },
    click: async () => {
      const fns = listeners.get("click") || [];
      for (const fn of fns)
        await fn({ type: "click", target: this, preventDefault: () => {} });
    },
    focus: () => {},
    querySelectorAll: () => [],
    querySelector: () => null,
    closest: () => null,
    appendChild: () => {},
    remove: () => {},
  };
}

function createFakeBleDevice({
  id = "ble-rpp02n",
  name = "RPP02N",
  connectShouldFail = false,
} = {}) {
  const listeners = new Map();
  let connected = false;
  let forgotten = false;
  const charObj = {
    properties: { writeWithoutResponse: true, write: true },
    writeValueWithoutResponse: async () => {},
  };
  const serviceObj = {
    getCharacteristic: async () => charObj,
    getCharacteristics: async () => [charObj],
  };
  const serverObj = {
    get connected() {
      return connected;
    },
    getPrimaryService: async () => serviceObj,
    getPrimaryServices: async () => [serviceObj],
  };
  const device = {
    id,
    name,
    get forgotten() {
      return forgotten;
    },
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    forget: async () => {
      forgotten = true;
    },
    emitDisconnect: () => {
      connected = false;
      for (const fn of listeners.get("gattserverdisconnected") || []) fn({});
    },
    gatt: {
      get connected() {
        return connected;
      },
      connect: async () => {
        if (connectShouldFail)
          throw new Error("Bluetooth device not reachable");
        connected = true;
        return serverObj;
      },
      disconnect: () => {
        connected = false;
        for (const fn of listeners.get("gattserverdisconnected") || []) fn({});
      },
    },
  };
  return device;
}

function loadThermalModule(navigatorMock) {
  const code = fs.readFileSync(
    path.join(__dirname, "..", "thermal-printer.js"),
    "utf8",
  );
  const windowObj = {
    navigator: navigatorMock,
    setTimeout,
    clearTimeout,
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    },
    dispatchEvent: () => {},
  };
  const mod = { exports: {} };
  const ctx = vm.createContext({
    window: windowObj,
    globalThis: windowObj,
    navigator: navigatorMock,
    module: mod,
    exports: mod.exports,
    setTimeout,
    clearTimeout,
    Promise,
    WeakSet,
    Set,
    Map,
    Uint8Array,
    Buffer,
    CustomEvent: windowObj.CustomEvent,
  });
  vm.runInContext(code, ctx);
  return { api: mod.exports, windowObj };
}

function createStorageMock(seed = {}) {
  const map = new Map(Object.entries(seed));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

async function runDashboardScenario({
  savedPref,
  getDevicesImpl,
  requestDeviceImpl,
}) {
  const thermalCode = fs.readFileSync(
    path.join(__dirname, "..", "thermal-printer.js"),
    "utf8",
  );
  const dashCode = fs.readFileSync(
    path.join(__dirname, "..", "dashboard.js"),
    "utf8",
  );

  const elements = new Map();
  const getEl = (id) => {
    if (!elements.has(id)) elements.set(id, createFakeElement(id));
    return elements.get(id);
  };
  const reprintBtn = createFakeElement("reprint-tx-1", {
    dataset: { reprintMy: "tx-1" },
  });
  // Pre-seed critical elements
  [
    "printerTopbarPill",
    "printerTopbarLabel",
    "printerPairingCard",
    "printerPairingBadge",
    "printerPairedDeviceTitle",
    "printerPairedDeviceMeta",
    "printerPairManageRow",
    "printerHardwareStatus",
    "connectPrinterHardwareBtn",
    "pairedPrinterSelect",
    "printerTransportSelect",
    "btPermissionToggle",
    "requirePairingToggle",
    "modalPrinterTransportSelect",
    "modalConnectPrinterBtn",
    "printerFaultToggle",
    "printerStatusBar",
    "printerStatusText",
    "printerErrorBox",
    "printerErrorTitle",
    "printerErrorDesc",
    "printerRetryActions",
    "modalQuickPairActions",
    "confirmPrintBtn",
    "receiptModal",
    "receiptModalTitle",
    "receiptSuccessSub",
    "modalReceiptPre",
    "pairBleBtn",
    "pairSerialBtn",
    "reconnectPrinterBtn",
    "unpairPrinterBtn",
    "salesAuthGate",
    "salesShell",
    "salesLoginError",
    "toastRegion",
    "salesUsernameInput",
    "activeWorkStoreSelect",
    "connStatusPill",
    "connLabel",
    "lastSyncTime",
    "staffAvatar",
    "staffDisplayName",
    "staffDisplayUsername",
    "revokedBanner",
    "saleConfirmModal",
    "newPasswordInput",
    "changePasswordForm",
    "testPrintBtn",
    "retryPrintBtn",
    "switchPrinterBtn",
    "newSaleAfterReceiptBtn",
    "storeSearchInput",
    "storeRegionFilter",
    "myTxStoreFilter",
  ].forEach((id) => getEl(id));

  const storage = createStorageMock({
    stokku_device_printer_v1: JSON.stringify(savedPref),
    stokku_user_cache_v1: JSON.stringify({
      lastSyncAt: new Date().toISOString(),
      settings: {},
      regions: [],
      stores: [
        { id: "st-1", nama: "Toko Uji", zona_waktu: "WIB", aktif: true },
      ],
      products: [],
      stocks: {},
      transactions: [
        {
          id: "tx-1",
          nomor_nota: "INV-1",
          waktu_kejadian: new Date().toISOString(),
          toko_id: "st-1",
          items: [],
          total: 1000,
        },
      ],
      manualSales: [],
      mutations: [],
    }),
  });

  const sessStorage = createStorageMock({
    stokku_sales_session_v1: JSON.stringify({
      accessToken: "tok-1",
      refreshToken: null,
      user: {
        id: "u-1",
        nama: "Rina",
        username: "rina",
        peran: "user",
        aktif: true,
      },
    }),
  });

  const navigatorMock = {
    onLine: true,
    bluetooth: {
      getDevices: getDevicesImpl,
      requestDevice:
        requestDeviceImpl ||
        (async () => {
          throw Object.assign(new Error("Cancelled"), {
            name: "NotFoundError",
          });
        }),
    },
  };

  const documentMock = {
    body: { classList: createFakeClassList() },
    head: { appendChild: () => {} },
    getElementById: (id) => getEl(id),
    querySelectorAll: (sel) =>
      sel === "[data-reprint-my]" ? [reprintBtn] : [],
    querySelector: () => null,
    addEventListener: () => {},
    createElement: (tag) => createFakeElement(`dyn-${tag}`),
  };

  const windowObj = {
    navigator: navigatorMock,
    document: documentMock,
    localStorage: storage,
    sessionStorage: sessStorage,
    innerWidth: 1280,
    location: { href: "http://localhost/dashboard.html" },
    addEventListener: () => {},
    removeEventListener: () => {},
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    },
    dispatchEvent: () => {},
    fetch: async (url) => {
      if (String(url).includes("/api/auth/me")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            user: {
              id: "u-1",
              nama: "Rina",
              username: "rina",
              peran: "user",
              aktif: true,
            },
          }),
        };
      }
      if (String(url).includes("/api/bootstrap")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            user: {
              id: "u-1",
              nama: "Rina",
              username: "rina",
              peran: "user",
              aktif: true,
            },
            settings: {},
            regions: [],
            stores: [
              { id: "st-1", nama: "Toko Uji", zona_waktu: "WIB", aktif: true },
            ],
            products: [],
            stocks: {},
            transactions: [
              {
                id: "tx-1",
                nomor_nota: "INV-1",
                waktu_kejadian: new Date().toISOString(),
                toko_id: "st-1",
                items: [],
                total: 1000,
              },
            ],
            manualSales: [],
            mutations: [],
          }),
        };
      }
      if (String(url).includes("/receipt")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ receipt: { text: "RECEIPT" } }),
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    },
  };
  windowObj.window = windowObj;

  const ctx = vm.createContext({
    window: windowObj,
    globalThis: windowObj,
    document: documentMock,
    navigator: navigatorMock,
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
    CustomEvent: windowObj.CustomEvent,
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

  vm.runInContext(thermalCode, ctx);
  vm.runInContext(dashCode, ctx);

  // Let async boot() + autoReconnectPairedPrinter() + syncFromServer() finish
  for (let i = 0; i < 15; i++) {
    await new Promise((r) => setTimeout(r, 10));
  }

  return {
    getEl,
    storage,
    windowObj,
    thermal: windowObj.StokkuThermalPrinter,
    reprintBtn,
  };
}

async function runAdminScenario({ savedPaired, getDevicesImpl }) {
  const thermalCode = fs.readFileSync(
    path.join(__dirname, "..", "thermal-printer.js"),
    "utf8",
  );
  const adminCode = fs.readFileSync(
    path.join(__dirname, "..", "admin.js"),
    "utf8",
  );
  const elements = new Map();
  const getEl = (id) => {
    if (!elements.has(id)) elements.set(id, createFakeElement(id));
    return elements.get(id);
  };
  const storage = createStorageMock({
    stokku_admin_print_mode_v1: "web_bluetooth",
    ...(savedPaired
      ? { stokku_admin_paired_device_v1: JSON.stringify(savedPaired) }
      : {}),
  });
  const sessStorage = createStorageMock({});
  const navigatorMock = {
    onLine: true,
    bluetooth: { getDevices: getDevicesImpl },
  };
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
    navigator: navigatorMock,
    document: documentMock,
    localStorage: storage,
    sessionStorage: sessStorage,
    innerWidth: 1280,
    addEventListener: () => {},
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    },
    dispatchEvent: () => {},
    fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
  };
  windowObj.window = windowObj;
  const ctx = vm.createContext({
    window: windowObj,
    globalThis: windowObj,
    document: documentMock,
    navigator: navigatorMock,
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
    CustomEvent: windowObj.CustomEvent,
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
  vm.runInContext(thermalCode, ctx);
  vm.runInContext(adminCode, ctx);
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  return { getEl, storage };
}

async function runTests() {
  let passed = 0;
  async function test(name, fn) {
    await fn();
    passed++;
    console.log(`  PASS: ${name}`);
  }

  console.log("\nRunning StokKu Thermal Printer Pairing Tests...\n");

  await test("autoReconnectPairedPrinter rejects unrelated devices and reports not_paired when BLE is unauthorized", async () => {
    const unrelated = createFakeBleDevice({
      id: "other-1",
      name: "Headphones",
    });
    const { api } = loadThermalModule({
      bluetooth: {
        getDevices: async () => [unrelated],
      },
    });

    const res = await api.autoReconnectPairedPrinter({
      id: "rpp-1",
      name: "RPP02N",
      transport: "web_bluetooth",
    });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.reason, "not_paired");
    assert.strictEqual(res.deviceAuthorized, false);
    assert.strictEqual(api.getHardwareStatus().bleConnected, false);
  });

  await test("autoReconnectPairedPrinter returns no_persistent_api when getDevices is unavailable", async () => {
    const { api } = loadThermalModule({
      bluetooth: {},
    });
    const res = await api.autoReconnectPairedPrinter({
      id: "rpp-1",
      name: "RPP02N",
      transport: "web_bluetooth",
    });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.reason, "no_persistent_api");
    assert.strictEqual(res.deviceAuthorized, false);
  });

  await test("connectBluetoothPrinter emits connect & unexpected disconnect events, and disconnectPrinter calls forget()", async () => {
    const dev = createFakeBleDevice({ id: "rpp-1", name: "RPP02N" });
    const { api } = loadThermalModule({
      bluetooth: {
        requestDevice: async () => dev,
      },
    });
    const events = [];
    api.onHardwareStatusChange((e) => events.push(e.type));

    const conn = await api.connectBluetoothPrinter();
    assert.strictEqual(conn.ok, true);
    assert.strictEqual(api.getHardwareStatus().bleConnected, true);
    assert.deepStrictEqual(events, ["ble_connected"]);

    dev.emitDisconnect();
    assert.strictEqual(api.getHardwareStatus().bleConnected, false);
    assert.deepStrictEqual(events, ["ble_connected", "ble_disconnected"]);

    // Reconnect and test manual disconnect
    await api.connectBluetoothPrinter();
    await api.disconnectPrinter();
    assert.strictEqual(api.getHardwareStatus().bleConnected, false);
    assert.strictEqual(api.getHardwareStatus().bleHasHandle, false);
    assert.strictEqual(dev.forgotten, true);
    assert.deepStrictEqual(events, [
      "ble_connected",
      "ble_disconnected",
      "ble_connected",
      "manual_disconnect",
    ]);
  });

  await test("Dashboard clears stale BLE localStorage pairing when browser has no paired BLE device", async () => {
    const { getEl, storage } = await runDashboardScenario({
      savedPref: {
        printerName: "RPP02N Portable 58mm (Bluetooth / USB)",
        paperWidth: 58,
        transportMode: "web_bluetooth",
        btPermissionGranted: true,
        requirePairing: true,
        pairedDevice: {
          id: "rpp-old",
          name: "RPP02N",
          transport: "web_bluetooth",
          pairedAt: "2026-12-10T07:07:00.000Z",
        },
      },
      getDevicesImpl: async () => [],
    });

    const card = getEl("printerPairingCard");
    const badge = getEl("printerPairingBadge");
    const pill = getEl("printerTopbarPill");
    const pillLbl = getEl("printerTopbarLabel");

    assert.strictEqual(
      card.classList.contains("is-paired"),
      false,
      "Card must NOT show green is-paired when BT is not paired",
    );
    assert.strictEqual(badge.textContent, "Belum Di-Pairing");
    assert.strictEqual(badge.className, "badge badge-amber");
    assert.strictEqual(pill.classList.contains("is-paired"), false);
    assert.strictEqual(pill.classList.contains("is-unpaired"), true);
    assert.strictEqual(pillLbl.textContent, "Printer: Belum Pair");

    const updatedPref = JSON.parse(storage.getItem("stokku_device_printer_v1"));
    assert.strictEqual(
      updatedPref.pairedDevice,
      null,
      "Stale unverified BLE pairedDevice must be cleared",
    );
  });

  await test("Dashboard shows amber Belum Terhubung (never Sudah Di-Pairing ✓) when BLE device is authorized but offline/disconnected", async () => {
    const dev = createFakeBleDevice({
      id: "rpp-1",
      name: "RPP02N",
      connectShouldFail: true,
    });
    const { getEl, storage } = await runDashboardScenario({
      savedPref: {
        printerName: "RPP02N Portable 58mm (Bluetooth / USB)",
        paperWidth: 58,
        transportMode: "web_bluetooth",
        btPermissionGranted: true,
        requirePairing: true,
        pairedDevice: {
          id: "rpp-1",
          name: "RPP02N",
          transport: "web_bluetooth",
          pairedAt: "2026-12-10T07:07:00.000Z",
        },
      },
      getDevicesImpl: async () => [dev],
    });

    const card = getEl("printerPairingCard");
    const badge = getEl("printerPairingBadge");
    const pill = getEl("printerTopbarPill");
    const pillLbl = getEl("printerTopbarLabel");

    assert.strictEqual(card.classList.contains("is-paired"), false);
    assert.strictEqual(card.classList.contains("is-disconnected"), true);
    assert.strictEqual(badge.className, "badge badge-amber");
    assert.strictEqual(badge.textContent, "Belum Terhubung");
    assert.strictEqual(pill.classList.contains("is-paired"), false);
    assert.strictEqual(pill.classList.contains("is-unpaired"), true);
    assert.strictEqual(pillLbl.textContent, "RPP02N · Belum Terhubung");

    // Authorized handle kept for quick reconnect
    const updatedPref = JSON.parse(storage.getItem("stokku_device_printer_v1"));
    assert.strictEqual(updatedPref.pairedDevice.name, "RPP02N");
  });

  await test("Dashboard immediately transitions from Ter-Pair & Terhubung ✓ to Belum Terhubung when BLE disconnects", async () => {
    const dev = createFakeBleDevice({ id: "rpp-1", name: "RPP02N" });
    const { getEl } = await runDashboardScenario({
      savedPref: {
        printerName: "RPP02N Portable 58mm (Bluetooth / USB)",
        paperWidth: 58,
        transportMode: "web_bluetooth",
        btPermissionGranted: true,
        requirePairing: true,
        pairedDevice: null,
      },
      getDevicesImpl: async () => [],
      requestDeviceImpl: async () => dev,
    });

    // Click Pair Bluetooth (BLE)
    await getEl("pairBleBtn").click();
    assert.strictEqual(
      getEl("printerPairingCard").classList.contains("is-paired"),
      true,
    );
    assert.strictEqual(
      getEl("printerPairingBadge").textContent,
      "Ter-Pair & Terhubung ✓",
    );
    assert.strictEqual(
      getEl("printerTopbarLabel").textContent,
      "RPP02N · Terhubung ✓",
    );

    // Simulate printer powering off / Bluetooth disconnect
    dev.emitDisconnect();
    assert.strictEqual(
      getEl("printerPairingCard").classList.contains("is-paired"),
      false,
    );
    assert.strictEqual(
      getEl("printerPairingCard").classList.contains("is-disconnected"),
      true,
    );
    assert.strictEqual(
      getEl("printerPairingBadge").className,
      "badge badge-amber",
    );
    assert.strictEqual(
      getEl("printerPairingBadge").textContent,
      "Belum Terhubung",
    );
    assert.strictEqual(
      getEl("printerTopbarLabel").textContent,
      "RPP02N · Belum Terhubung",
    );
  });

  await test("Receipt modal blocks printing and warns when Bluetooth BLE is unpaired or disconnected", async () => {
    const dev = createFakeBleDevice({
      id: "rpp-1",
      name: "RPP02N",
      connectShouldFail: true,
    });
    const { getEl, reprintBtn } = await runDashboardScenario({
      savedPref: {
        printerName: "RPP02N Portable 58mm (Bluetooth / USB)",
        paperWidth: 58,
        transportMode: "web_bluetooth",
        btPermissionGranted: true,
        requirePairing: true,
        pairedDevice: {
          id: "rpp-1",
          name: "RPP02N",
          transport: "web_bluetooth",
          pairedAt: "2026-12-10T07:07:00.000Z",
        },
      },
      getDevicesImpl: async () => [dev],
    });

    await reprintBtn.click();
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(getEl("receiptModal").hidden, false);
    assert.strictEqual(
      getEl("printerStatusBar").classList.contains("is-fault"),
      true,
    );
    assert.strictEqual(getEl("printerErrorBox").hidden, false);
    assert.strictEqual(
      getEl("printerErrorTitle").textContent,
      "Bluetooth BLE Belum Terhubung",
    );
    assert.strictEqual(getEl("confirmPrintBtn").disabled, true);
  });

  await test("Admin badge clears unauthorized BLE pairing and marks disconnected BLE as amber (not emerald Paired)", async () => {
    const unauthorized = await runAdminScenario({
      savedPaired: {
        id: "rpp-1",
        name: "RPP02N",
        transport: "web_bluetooth",
        pairedAt: "2026-12-10T07:07:00.000Z",
      },
      getDevicesImpl: async () => [],
    });
    assert.strictEqual(
      unauthorized.getEl("adminPairedDeviceBadge").className,
      "badge badge-neutral",
    );
    assert.strictEqual(
      unauthorized.getEl("adminPairedDeviceBadge").textContent,
      "Belum Pair Perangkat",
    );
    assert.strictEqual(
      unauthorized.storage.getItem("stokku_admin_paired_device_v1"),
      null,
    );

    const dev = createFakeBleDevice({
      id: "rpp-1",
      name: "RPP02N",
      connectShouldFail: true,
    });
    const disconnected = await runAdminScenario({
      savedPaired: {
        id: "rpp-1",
        name: "RPP02N",
        transport: "web_bluetooth",
        pairedAt: "2026-12-10T07:07:00.000Z",
      },
      getDevicesImpl: async () => [dev],
    });
    assert.strictEqual(
      disconnected.getEl("adminPairedDeviceBadge").className,
      "badge badge-amber",
    );
    assert.strictEqual(
      disconnected.getEl("adminPairedDeviceBadge").textContent,
      "RPP02N (Belum Terhubung)",
    );
  });

  await test("ensureBleCharacteristic reuses connected device without characteristic and rejects overlapping BLE prints", async () => {
    const dev = createFakeBleDevice({ id: "rpp-preconn", name: "RPP02N" });
    await dev.gatt.connect(); // already connected at OS level, gatt.connected === true
    let failFirstLookup = true;
    const origConnect = dev.gatt.connect;
    dev.gatt.getPrimaryService = async () => {
      throw new Error("Transient service discovery failure");
    };
    dev.gatt.getPrimaryServices = async () => {
      throw new Error("Transient service discovery failure");
    };
    dev.gatt.connect = async () => {
      const srv = await origConnect();
      failFirstLookup = false;
      return srv;
    };

    let requestDeviceCalled = false;
    const { api } = loadThermalModule({
      bluetooth: {
        getDevices: async () => [dev],
        requestDevice: async () => {
          requestDeviceCalled = true;
          return dev;
        },
      },
    });
    api.setPairedDeviceMeta({
      id: "rpp-preconn",
      name: "RPP02N",
      transport: "web_bluetooth",
    });

    // autoReconnect stores activeBleDevice=dev with gatt.connected=true, activeBleCharacteristic=null
    const rec = await api.autoReconnectPairedPrinter();
    assert.strictEqual(rec.ok, false);
    assert.strictEqual(failFirstLookup, true);

    // Printing must call ensureBleCharacteristic -> dev.gatt.connect() without opening OS picker
    await api.printReceipt("TEST 1\n", {
      transportMode: "web_bluetooth",
      printerName: "RPP02N",
    });
    assert.strictEqual(requestDeviceCalled, false);
    assert.strictEqual(failFirstLookup, false);

    // Concurrent hardware print guard
    const p1 = api.printReceipt("A".repeat(400), {
      transportMode: "web_bluetooth",
      printerName: "RPP02N",
      chunkDelayMs: 10,
    });
    await assert.rejects(
      () =>
        api.printReceipt("TEST 2\n", {
          transportMode: "web_bluetooth",
          printerName: "RPP02N",
        }),
      /masih berjalan/i,
    );
    await p1;
  });

  console.log(`\nAll ${passed} thermal printer pairing tests passed!\n`);
}

runTests().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
