/* ==========================================================================
   StokKu Staf & Sales Dashboard — Real-Time API Connected Engine
   ========================================================================== */

(function () {
  "use strict";

  const CACHE_KEY = "stokku_user_cache_v1";
  const SALES_SESSION_KEY = "stokku_sales_session_v1";
  const CART_DRAFT_KEY = "stokku_user_cart_draft_v1";
  const PRINTER_PREF_KEY = "stokku_device_printer_v1";
  const SCREEN_LOCK_KEY = "stokku_screen_locked_v1";
  const PIN_VERIFIER_KEY = "stokku_offline_pin_verifier_v1";
  const INACTIVITY_LOCK_MS = 10 * 60 * 1000;
  const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

  try {
    localStorage.removeItem("stokku_user_offline_queue_v1");
  } catch (_) {}

  const isBrowserOnline = () =>
    typeof navigator === "undefined" || navigator.onLine !== false;

  let state = loadCache() || {
    lastSyncAt: new Date().toISOString(),
    receiptSeq: 100,
    settings: {
      businessName: "CV.CLINIC TANAMAN HORTIKULTURA INDONESIA",
      businessAddress:
        "Perum Pajarakan Land Blok M, No 23, Desa Sukokerto Kec, Pajarakan, Kab, Probolinggo, 67281",
      businessPhone: "0812-0000-0000",
      footerLine1: "Terima kasih",
      footerLine2: "Simpan nota sebagai bukti",
      defaultPaperWidth: 58,
    },
    regions: [],
    stores: [],
    products: [],
    stocks: {},
    transactions: [],
    manualSales: [],
    mutations: [],
    storeMonthlyProductSales: null,
    storeAllTimeProductSales: null,
  };

  let printerPref = loadPrinterPref();
  let cartDraftStoreId = "";
  let cart = loadCartDraft();
  let manualCart = [];
  let currentStaffUser = null;
  let activeWorkStoreId = "";
  let activeView = "home";
  let homeShowAllProducts = false;
  let activeReceiptTarget = { kind: "tx", id: null, isCopy: false };
  let confirmModalMode = "store";
  let lastNotifiedLowStockSig = "";
  const LOW_STOCK_NOTIFY_MAX = 2;
  let accessToken = null;
  let refreshToken = null;
  let refreshPromise = null;
  let sseSource = null;
  let txStartedAt = null;
  let inactivityTimer = null;
  let lastActivityAt = Date.now();
  let resetInactivityTimerFn = () => {};
  let lockNowFn = () => {};
  let printerCheckPending = Boolean(
    printerPref.pairedDevice &&
    (printerPref.pairedDevice.transport === "web_bluetooth" ||
      printerPref.pairedDevice.transport === "web_serial"),
  );

  function saveSalesSession() {
    try {
      if (currentStaffUser) {
        sessionStorage.setItem(
          SALES_SESSION_KEY,
          JSON.stringify({
            accessToken,
            refreshToken,
            user: currentStaffUser,
          }),
        );
      } else {
        sessionStorage.removeItem(SALES_SESSION_KEY);
      }
    } catch (_) {}
  }

  function loadSalesSession() {
    try {
      const raw = sessionStorage.getItem(SALES_SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  async function hashOfflinePin(userId, pin) {
    const raw = `stokku-lock:${userId || ""}:${String(pin || "")}`;
    if (window.crypto?.subtle && typeof TextEncoder === "function") {
      try {
        const buf = await window.crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(raw),
        );
        return Array.from(new Uint8Array(buf))
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
      } catch (_) {}
    }
    let h1 = 0x811c9dc5;
    for (let i = 0; i < raw.length; i++) {
      h1 ^= raw.charCodeAt(i);
      h1 = Math.imul(h1, 0x01000193);
    }
    return `fvn1:${(h1 >>> 0).toString(16)}`;
  }

  async function saveOfflinePinVerifier(userId, pin) {
    try {
      const digest = await hashOfflinePin(userId, pin);
      sessionStorage.setItem(PIN_VERIFIER_KEY, digest);
    } catch (_) {}
  }

  function persistLockState(locked) {
    try {
      if (locked) sessionStorage.setItem(SCREEN_LOCK_KEY, "1");
      else sessionStorage.removeItem(SCREEN_LOCK_KEY);
    } catch (_) {}
  }

  function showSalesAuthGate(message = "") {
    if (inactivityTimer) {
      clearTimeout(inactivityTimer);
      inactivityTimer = null;
    }
    if (sseSource) {
      sseSource.close();
      sseSource = null;
    }
    accessToken = null;
    refreshToken = null;
    refreshPromise = null;
    currentStaffUser = null;
    lastNotifiedLowStockSig = "";
    state.transactions = [];
    state.manualSales = [];
    state.mutations = [];
    state.storeMonthlyProductSales = null;
    state.storeAllTimeProductSales = null;
    saveSalesSession();
    persistLockState(false);
    try {
      sessionStorage.removeItem(PIN_VERIFIER_KEY);
      localStorage.removeItem(CACHE_KEY);
    } catch (_) {}
    [
      "saleConfirmModal",
      "receiptModal",
      "screenLockModal",
      "stockOutModal",
    ].forEach((id) => {
      const m = document.getElementById(id);
      if (m) m.hidden = true;
    });
    document.getElementById("salesShell").hidden = true;
    document.getElementById("salesAuthGate").hidden = false;
    setSalesLoginErrorState(message);
    const pinInp = document.getElementById("salesPinInput");
    if (pinInp) pinInp.value = "";
    const inp = document.getElementById("salesUsernameInput");
    if (inp) inp.focus();
  }

  function showSalesDashboardShell() {
    document.getElementById("salesAuthGate").hidden = true;
    document.getElementById("salesShell").hidden = false;
    document.getElementById("salesLoginError").hidden = true;
    let wasLocked = false;
    try {
      wasLocked = sessionStorage.getItem(SCREEN_LOCK_KEY) === "1";
    } catch (_) {}
    if (wasLocked) {
      lockNowFn();
    } else {
      resetInactivityTimerFn();
    }
  }

  function lockSessionForPinReauth(reasonMsg = "") {
    if (!currentStaffUser) {
      showSalesAuthGate(reasonMsg);
      return;
    }
    if (sseSource) {
      sseSource.close();
      sseSource = null;
    }
    accessToken = null;
    refreshToken = null;
    refreshPromise = null;
    saveSalesSession();
    persistLockState(true);
    document.getElementById("salesAuthGate").hidden = true;
    document.getElementById("salesShell").hidden = false;
    document.getElementById("salesLoginError").hidden = true;
    lockNowFn(
      reasonMsg ||
        "Sesi berakhir sementara. Masukkan PIN Anda untuk melanjutkan tanpa login ulang.",
    );
  }

  function loadCache() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.settings) {
          if (parsed.settings.businessName === "TOKO SEJAHTERA JAYA") {
            parsed.settings.businessName =
              "CV.CLINIC TANAMAN HORTIKULTURA INDONESIA";
          }
          if (
            parsed.settings.businessAddress === "Jl. Merdeka No. 12, Bandung"
          ) {
            parsed.settings.businessAddress =
              "Perum Pajarakan Land Blok M, No 23, Desa Sukokerto Kec, Pajarakan, Kab, Probolinggo, 67281";
          }
        }
        return parsed;
      }
    } catch (_) {}
    return null;
  }

  function saveCache() {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(state));
    } catch (_) {}
  }

  function loadPrinterPref() {
    try {
      const raw = localStorage.getItem(PRINTER_PREF_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        const pref = {
          printerName:
            parsed.printerName || "RPP02N Portable 58mm (Bluetooth / USB)",
          paperWidth: Number(parsed.paperWidth) === 80 ? 80 : 58,
          transportMode: parsed.transportMode || "system_print",
          btPermissionGranted: parsed.btPermissionGranted !== false,
          requirePairing: parsed.requirePairing !== false,
          pairedDevice: parsed.pairedDevice || null,
        };
        if (pref.pairedDevice)
          window.StokkuThermalPrinter?.setPairedDeviceMeta(pref.pairedDevice);
        return pref;
      }
    } catch (_) {}
    return {
      printerName: "RPP02N Portable 58mm (Bluetooth / USB)",
      paperWidth: 58,
      transportMode: "system_print",
      btPermissionGranted: true,
      requirePairing: true,
      pairedDevice: null,
    };
  }

  function savePrinterPref() {
    try {
      if (printerPref.pairedDevice) {
        window.StokkuThermalPrinter?.setPairedDeviceMeta(
          printerPref.pairedDevice,
        );
      } else {
        window.StokkuThermalPrinter?.setPairedDeviceMeta(null);
      }
      localStorage.setItem(PRINTER_PREF_KEY, JSON.stringify(printerPref));
    } catch (_) {}
  }

  function loadCartDraft() {
    try {
      const raw = localStorage.getItem(CART_DRAFT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (
          parsed.savedAt &&
          Date.now() - parsed.savedAt <= DRAFT_TTL_MS &&
          Array.isArray(parsed.items)
        ) {
          cartDraftStoreId = String(parsed.toko_id || "");
          return parsed.items;
        }
      }
    } catch (_) {}
    cartDraftStoreId = "";
    return [];
  }

  function saveCartDraft() {
    try {
      cartDraftStoreId = activeWorkStoreId || cartDraftStoreId || "";
      localStorage.setItem(
        CART_DRAFT_KEY,
        JSON.stringify({
          savedAt: Date.now(),
          toko_id: cartDraftStoreId,
          items: cart,
        }),
      );
    } catch (_) {}
  }

  // --------------------------------------------------------------------------
  // 1. API Client & SSE
  // --------------------------------------------------------------------------
  const AUTH_NO_REFRESH_PATHS = new Set([
    "/api/auth/login",
    "/api/auth/sales-login",
    "/api/auth/demo-session",
    "/api/auth/refresh",
    "/api/auth/logout",
    "/api/auth/verify-pin",
  ]);

  function getTokenExpMs(token) {
    try {
      if (typeof atob !== "function") return 0;
      const parts = String(token || "").split(".");
      if (parts.length !== 3) return 0;
      const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
      const payload = JSON.parse(atob(padded));
      return Number(payload.exp) || 0;
    } catch (_) {
      return 0;
    }
  }

  async function refreshSalesSession() {
    if (!refreshToken) return false;
    if (refreshPromise) return refreshPromise;
    refreshPromise = (async () => {
      try {
        const res = await fetch("/api/auth/refresh", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refreshToken }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.accessToken || !data.user || !data.user.aktif) {
          const err = new Error(data.error || "Sesi berakhir.");
          err.status = res.status;
          throw err;
        }
        accessToken = data.accessToken;
        refreshToken = data.refreshToken || refreshToken;
        currentStaffUser = data.user;
        saveSalesSession();
        connectSse();
        return true;
      } catch (err) {
        if (err?.status === 403) {
          showSalesAuthGate(
            err.message ||
              "Akun dinonaktifkan atau dicabut oleh Admin. Silakan masuk kembali.",
          );
        } else if (err?.status === 401) {
          if (currentStaffUser?.username) {
            lockSessionForPinReauth(
              "Sesi berakhir sementara. Masukkan PIN Anda untuk melanjutkan tanpa login ulang.",
            );
          } else {
            showSalesAuthGate(
              "Sesi Sales berakhir atau dicabut. Silakan masuk kembali dengan username sales.",
            );
          }
        }
        return false;
      } finally {
        refreshPromise = null;
      }
    })();
    return refreshPromise;
  }

  async function apiFetch(url, options = {}) {
    const cleanPath = String(url || "").split("?")[0];
    const allowAutoRefresh =
      !options._retriedAfterRefresh && !AUTH_NO_REFRESH_PATHS.has(cleanPath);
    if (allowAutoRefresh && refreshToken) {
      const exp = getTokenExpMs(accessToken);
      if (!accessToken || (exp > 0 && Date.now() >= exp - 60000)) {
        await refreshSalesSession();
      }
    }

    const headers = {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    };
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    const res = await fetch(url, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && allowAutoRefresh && refreshToken) {
      const refreshed = await refreshSalesSession();
      if (refreshed) {
        return apiFetch(url, { ...options, _retriedAfterRefresh: true });
      }
    }
    if (!res.ok) {
      const err = new Error(data.error || `HTTP ${res.status}`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function setSalesLoginErrorState(message = "", invalidField = null) {
    const errEl = document.getElementById("salesLoginError");
    const uField = document.getElementById("salesUsernameField");
    const pField = document.getElementById("salesPinField");
    const uInp = document.getElementById("salesUsernameInput");
    const pInp = document.getElementById("salesPinInput");
    const hasErr = Boolean(message);
    if (errEl) {
      if (hasErr) {
        errEl.textContent = message;
        errEl.hidden = false;
      } else {
        errEl.textContent = "";
        errEl.hidden = true;
      }
    }
    const invU =
      hasErr && (invalidField === "username" || invalidField === "both");
    const invP = hasErr && (invalidField === "pin" || invalidField === "both");
    if (uField?.setAttribute) {
      if (invU) uField.setAttribute("data-invalid", "true");
      else uField.removeAttribute?.("data-invalid");
    }
    if (pField?.setAttribute) {
      if (invP) pField.setAttribute("data-invalid", "true");
      else pField.removeAttribute?.("data-invalid");
    }
    if (uInp?.setAttribute) {
      if (invU) uInp.setAttribute("aria-invalid", "true");
      else uInp.removeAttribute?.("aria-invalid");
    }
    if (pInp?.setAttribute) {
      if (invP) pInp.setAttribute("aria-invalid", "true");
      else pInp.removeAttribute?.("aria-invalid");
    }
  }

  async function loginSalesByUsername(username, pin) {
    const cleanUsername = String(username || "").trim();
    const cleanPin = String(pin || "").trim();
    setSalesLoginErrorState("");
    if (!cleanUsername) {
      setSalesLoginErrorState("Username sales wajib diisi.", "username");
      document.getElementById("salesUsernameInput")?.focus?.();
      return;
    }
    if (!/^\d{4,}$/.test(cleanPin)) {
      setSalesLoginErrorState(
        "PIN Sales wajib berupa angka minimal 4 digit.",
        "pin",
      );
      document.getElementById("salesPinInput")?.focus?.();
      return;
    }
    try {
      const res = await apiFetch("/api/auth/sales-login", {
        method: "POST",
        body: JSON.stringify({ username: cleanUsername, password: cleanPin }),
      });
      accessToken = res.accessToken;
      refreshToken = res.refreshToken;
      currentStaffUser = res.user;
      saveSalesSession();
      await saveOfflinePinVerifier(res.user.id, cleanPin);
      const pinInp = document.getElementById("salesPinInput");
      if (pinInp) pinInp.value = "";
      setSalesLoginErrorState("");
      showSalesDashboardShell();
      connectSse();
      await syncFromServer();
      showToast(`Selamat bekerja, ${res.user.nama} (@${res.user.username}).`);
    } catch (err) {
      setSalesLoginErrorState(
        err.message || "Gagal masuk ke Dashboard Sales.",
        "both",
      );
    }
  }

  async function logoutSales() {
    const prevRefresh = refreshToken;
    if (prevRefresh && isBrowserOnline()) {
      try {
        await apiFetch("/api/auth/logout", {
          method: "POST",
          body: JSON.stringify({ refreshToken: prevRefresh }),
        });
      } catch (_) {}
    }
    showSalesAuthGate("");
  }

  async function syncFromServer() {
    if (!isBrowserOnline() || !accessToken) return;
    try {
      const snap = await apiFetch("/api/bootstrap");
      currentStaffUser = snap.user;
      state.settings = snap.settings || state.settings;
      state.regions = snap.regions || [];
      state.stores = snap.stores || [];
      state.products = snap.products || [];
      state.stocks = snap.stocks || {};
      state.transactions = snap.transactions || [];
      state.manualSales = snap.manualSales || [];
      state.mutations = snap.mutations || [];
      state.storeMonthlyProductSales = snap.storeMonthlyProductSales || null;
      state.storeAllTimeProductSales = snap.storeAllTimeProductSales || null;
      state.receiptSeq = snap.receiptSeq || state.receiptSeq;
      state.lastSyncAt = snap.serverTime || new Date().toISOString();
      if (!state.stores.some((s) => s.id === activeWorkStoreId)) {
        if (
          cart.length &&
          cartDraftStoreId &&
          state.stores.some((s) => s.id === cartDraftStoreId)
        ) {
          activeWorkStoreId = cartDraftStoreId;
        } else {
          const preferred =
            state.stores.find((s) => s.tipe === "toko") || state.stores[0];
          activeWorkStoreId = preferred ? preferred.id : "";
        }
      }
      saveCache();
      renderAll();
      maybeNotifyLowStock();
    } catch (err) {
      if (err.status === 403) {
        if (currentStaffUser) currentStaffUser.aktif = false;
        showToast(err.message, "error");
        renderAll();
      } else if (err.status === 401 && currentStaffUser?.username) {
        lockSessionForPinReauth(
          "Sesi memerlukan verifikasi PIN. Masukkan PIN Anda untuk melanjutkan.",
        );
      }
    }
  }

  function connectSse() {
    if (sseSource) {
      sseSource.close();
      sseSource = null;
    }
    if (!accessToken || !isBrowserOnline() || typeof EventSource !== "function")
      return;
    sseSource = new EventSource(
      `/api/events?token=${encodeURIComponent(accessToken)}`,
    );
    sseSource.addEventListener("open", () => renderChrome());
    sseSource.addEventListener("error", () => renderChrome());
    const onUpdate = () => {
      if (isBrowserOnline()) syncFromServer();
    };
    sseSource.addEventListener("store_updated", async (ev) => {
      if (!isBrowserOnline()) return;
      const prevStoreId = activeWorkStoreId;
      await syncFromServer();
      try {
        const info = JSON.parse(ev.data || "{}");
        if (info.action === "created" && info.nama) {
          showToast(
            `Toko baru "${info.nama}" langsung tersedia dengan stok awal 0.`,
          );
        } else if (info.action === "activated" && info.nama) {
          showToast(
            `Toko "${info.nama}" diaktifkan kembali oleh Admin dan tersedia di daftar toko.`,
          );
        } else if (info.action === "deactivated" && info.nama) {
          if (prevStoreId === info.store_id) {
            if (cart.length) {
              cart = [];
              saveCartDraft();
              renderAll();
            }
            showToast(
              `Toko "${info.nama}" dinonaktifkan Admin; transaksi baru di toko itu ditutup.`,
              "warning",
            );
          } else {
            showToast(
              `Toko "${info.nama}" dinonaktifkan & disembunyikan dari daftar.`,
              "warning",
            );
          }
        }
      } catch (_) {}
      if (
        prevStoreId &&
        !state.stores.some((s) => s.id === prevStoreId) &&
        cart.length
      ) {
        cart = [];
        saveCartDraft();
        renderAll();
      }
    });
    [
      "stock_updated",
      "manual_sale_created",
      "deposit_verified",
      "product_updated",
      "settings_updated",
      "conflict_reconciled",
      "demo_reset",
    ].forEach((ev) => {
      sseSource.addEventListener(ev, onUpdate);
    });
  }

  // --------------------------------------------------------------------------
  // 2. Helpers & Formatters
  // --------------------------------------------------------------------------
  const idNumber = new Intl.NumberFormat("id-ID");
  const formatRp = (n) => "Rp " + idNumber.format(Math.round(n || 0));
  const formatNum = (n) => idNumber.format(Math.round(n || 0));
  const escapeHtml = (val) =>
    String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  function formatDateTime(iso, tzName = null) {
    const base = new Date(iso);
    const pad = (x) => String(x).padStart(2, "0");
    if (tzName) {
      const offsetHrs = tzName === "WIT" ? 9 : tzName === "WITA" ? 8 : 7;
      const d = new Date(base.getTime() + offsetHrs * 3600000);
      return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
    }
    return `${pad(base.getDate())}/${pad(base.getMonth() + 1)}/${base.getFullYear()} ${pad(base.getHours())}:${pad(base.getMinutes())}`;
  }

  function formatTimeOnly(iso) {
    const d = new Date(iso);
    const pad = (x) => String(x).padStart(2, "0");
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function getLastMonthCutoffMs(refDate = new Date()) {
    const cutoff = new Date(refDate.getTime());
    cutoff.setMonth(cutoff.getMonth() - 1);
    cutoff.setHours(0, 0, 0, 0);
    return cutoff.getTime();
  }

  function isWithinLastMonth(iso, cutoffMs = getLastMonthCutoffMs()) {
    const ts = Date.parse(iso || "");
    return Number.isFinite(ts) && ts >= cutoffMs;
  }

  function sortByReceiptDateDesc(list) {
    return list.slice().sort((a, b) => {
      const ta = Date.parse(a?.waktu_kejadian || a?.dibuat_pada || "");
      const tb = Date.parse(b?.waktu_kejadian || b?.dibuat_pada || "");
      return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
    });
  }

  function uuid() {
    if (window.crypto?.randomUUID) return window.crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  const getStore = (id) => state.stores.find((s) => s.id === id);
  function switchWorkStore(nextStoreId) {
    const cleanNext = String(nextStoreId || "");
    if (cart.length && cleanNext && cleanNext !== activeWorkStoreId) {
      cart = [];
      txStartedAt = null;
      saveCartDraft();
    }
    activeWorkStoreId = cleanNext;
  }
  const getHistoryStoreName = (tokoId, rec) => {
    const active = getStore(tokoId);
    if (active) return active.nama;
    const name = rec?.toko_nama;
    if (!name || name === "-") return "-";
    return /nonaktif/i.test(name) ? name : `${name} (Nonaktif)`;
  };
  const getProduct = (id) => state.products.find((p) => p.id === id);
  const getRegionName = (id) =>
    state.regions.find((r) => r.id === id)?.nama || "-";
  const getStock = (storeId, productId) =>
    state.stocks[storeId]?.[productId]?.jumlah ?? 0;
  const getStockVersion = (storeId, productId) =>
    state.stocks[storeId]?.[productId]?.versi ?? 1;

  function getStoreTotalStock(storeId) {
    return Object.values(state.stocks[storeId] || {}).reduce(
      (sum, e) => sum + (e.jumlah || 0),
      0,
    );
  }

  function showToast(msg, type = "success", extra = {}) {
    if (window.StokkuToast?.show) {
      return window.StokkuToast.show(msg, type, extra);
    }
    const region = document.getElementById("toastRegion");
    if (!region) return null;
    const el = document.createElement("div");
    el.className = `toast ${type === "error" ? "is-error" : type === "warning" ? "is-warning" : ""}`;
    el.textContent = msg;
    region.appendChild(el);
    setTimeout(() => el.remove(), 4200);
    return null;
  }

  async function emitAnalytics(event, extra = {}) {
    if (!isBrowserOnline() || !accessToken) return;
    try {
      await apiFetch("/api/analytics/events", {
        method: "POST",
        body: JSON.stringify({ event, toko_id: activeWorkStoreId, ...extra }),
      });
    } catch (_) {}
  }

  async function pollStocksFallback() {
    if (!isBrowserOnline() || !accessToken) return;
    // Also refresh active store list so new stores appear automatically even when SSE is down (F1-AC3 + NFR-R2)
    await syncFromServer();
  }

  // --------------------------------------------------------------------------
  // 3. Navigation & Chrome
  // --------------------------------------------------------------------------
  const VIEW_META = {
    home: [
      "Beranda Staf Lapangan",
      "Pantau stok toko, keluarkan produk terjual & input penjualan petani manual",
    ],
    sales: [
      "Keluarkan Stok Terjual & Setoran",
      "Keluarkan produk terjual di toko & buat nota tagihan setoran per pcs",
    ],
    "manual-sale": [
      "Penjualan Petani Individu (Manual)",
      "Semua produk tersedia tanpa stok toko · Input pembeli, diskon & bonus gratis",
    ],
    stores: [
      "Cek Stok Toko",
      "Menampilkan toko aktif dan produk dengan penanda stok 0",
    ],
    "my-history": [
      "Riwayat Setoran & Penjualan",
      "Menampilkan nota setoran toko dan penjualan manual petani milik Anda",
    ],
    printer: [
      "Pengaturan Printer & Keamanan Akun",
      "Bluetooth SPP 58mm/80mm per perangkat & ganti password sendiri",
    ],
  };

  const VIEW_GROUPS = {
    home: { label: "Platform Kasir", items: ["home", "sales", "manual-sale"] },
    sales: { label: "Platform Kasir", items: ["home", "sales", "manual-sale"] },
    "manual-sale": {
      label: "Platform Kasir",
      items: ["home", "sales", "manual-sale"],
    },
    stores: {
      label: "Inventori & Perangkat",
      items: ["stores", "my-history", "printer"],
    },
    "my-history": {
      label: "Inventori & Perangkat",
      items: ["stores", "my-history", "printer"],
    },
    printer: {
      label: "Inventori & Perangkat",
      items: ["stores", "my-history", "printer"],
    },
  };

  function renderTopbarBreadcrumb() {
    const nav = document.getElementById("staffBreadcrumbNav");
    if (!nav || !window.StokkuBreadcrumb) return;
    const [title] = VIEW_META[activeView] || ["Dashboard Staf", ""];
    const group = VIEW_GROUPS[activeView] || VIEW_GROUPS.home;
    const groupMenuItems = group.items.map((v) => ({
      label: (VIEW_META[v] && VIEW_META[v][0]) || v,
      active: v === activeView,
      onSelect: () => switchView(v),
    }));
    const activeStore = getStore(activeWorkStoreId);
    const hasStoreTrail =
      (activeView === "sales" || activeView === "stores") &&
      Boolean(activeStore);
    const items = [
      {
        id: "breadcrumbHomeBtn",
        label: "StokKu POS",
        onClick: () => switchView("home"),
      },
      {
        label: group.label,
        menuLabel: group.label,
        menuItems: groupMenuItems,
      },
      hasStoreTrail
        ? { label: title, onClick: () => switchView(activeView) }
        : { id: "breadcrumbCurrentPage", label: title, current: true },
    ];
    if (hasStoreTrail) {
      items.push({
        id: "breadcrumbCurrentPage",
        label: activeStore.nama,
        current: true,
      });
    }
    const vw =
      typeof window !== "undefined" ? Number(window.innerWidth) || 1280 : 1280;
    const maxItems = vw <= 640 ? 2 : vw <= 1120 && items.length > 3 ? 3 : 0;
    window.StokkuBreadcrumb.render(nav, items, {
      className: "ui-breadcrumb--nowrap",
      maxItems,
      itemsBeforeCollapse: 1,
      itemsAfterCollapse: 1,
      ellipsisLabel: "Jalur navigasi lainnya",
      ellipsisMenuLabel: "Navigasi",
    });
  }

  function switchView(viewName) {
    activeView = viewName;
    document
      .querySelectorAll(".dash-view")
      .forEach((el) =>
        el.classList.toggle("is-active", el.id === `view-${viewName}`),
      );
    document
      .querySelectorAll("#staffNav .nav-item")
      .forEach((btn) =>
        btn.classList.toggle("is-active", btn.dataset.view === viewName),
      );
    const [title, sub] = VIEW_META[viewName] || ["Dashboard Staf", ""];
    const titleEl = document.getElementById("pageTitle");
    const subEl = document.getElementById("pageSubtitle");
    if (titleEl) titleEl.textContent = title;
    if (subEl) subEl.textContent = sub;
    renderTopbarBreadcrumb();
    closeMobileSidebar();
    renderAll();
  }

  const SIDEBAR_COLLAPSE_KEY = "stokku_sidebar_collapsed_v1";

  function applySidebarCollapsedState() {
    let collapsed = false;
    if (window.innerWidth > 860) {
      try {
        collapsed = localStorage.getItem(SIDEBAR_COLLAPSE_KEY) === "1";
      } catch (_) {}
    }
    const shell = document.getElementById("salesShell");
    if (shell)
      shell.dataset.sidebarState = collapsed ? "collapsed" : "expanded";
  }

  function closeSidebarPopovers() {
    ["teamSwitcherMenu", "navUserMenu"].forEach((id) => {
      const m = document.getElementById(id);
      if (m) m.hidden = true;
    });
    ["teamSwitcherBtn", "navUserBtn"].forEach((id) => {
      const b = document.getElementById(id);
      if (b) b.setAttribute("aria-expanded", "false");
    });
    window.StokkuDropdownMenu?.closeAllMenus();
  }

  function getSalesAlertSummary() {
    const myId = currentStaffUser?.id;
    const myTx = (state.transactions || []).filter(
      (t) => !myId || t.petugas_id === myId,
    );
    const pendingDeposits = myTx.filter(
      (t) => t.status !== "konflik_stok" && !t.setoran_diterima,
    ).length;
    const orderedStores = (state.stores || [])
      .filter((s) => s.aktif)
      .slice()
      .sort((a, b) =>
        a.id === activeWorkStoreId ? -1 : b.id === activeWorkStoreId ? 1 : 0,
      );
    const lowStockItems = [];
    orderedStores.forEach((store) => {
      (state.products || []).forEach((p) => {
        if (!p.aktif) return;
        const qty = getStock(store.id, p.id);
        if (qty > 0 && qty <= LOW_STOCK_NOTIFY_MAX) {
          lowStockItems.push({ store, product: p, qty });
        }
      });
    });
    const lowStock = lowStockItems.length;
    return {
      pendingDeposits,
      lowStock,
      lowStockItems,
      total: pendingDeposits + lowStock,
    };
  }

  function formatLowStockPreview(lowStockItems = []) {
    const preview = lowStockItems
      .slice(0, 3)
      .map(
        (item) => `${item.store.nama}: ${item.product.nama} (sisa ${item.qty})`,
      )
      .join(" · ");
    const rest = lowStockItems.length - 3;
    return rest > 0 ? `${preview} · +${rest} lainnya` : preview;
  }

  function maybeNotifyLowStock() {
    if (!currentStaffUser) return;
    const lockModal = document.getElementById("screenLockModal");
    if (lockModal && !lockModal.hidden) return;
    const { lowStockItems } = getSalesAlertSummary();
    if (!lowStockItems.length) {
      lastNotifiedLowStockSig = "";
      return;
    }
    const sig = lowStockItems
      .map((i) => `${i.store.id}:${i.product.id}=${i.qty}`)
      .join("|");
    if (sig === lastNotifiedLowStockSig) return;
    lastNotifiedLowStockSig = sig;
    showToast(formatLowStockPreview(lowStockItems), "warning", {
      title: `Stok di Toko Tinggal ≤ ${LOW_STOCK_NOTIFY_MAX}`,
      actionProps: {
        children: "Lihat Stok",
        onClick: () => {
          const firstStore = lowStockItems[0]?.store?.id;
          if (firstStore) switchWorkStore(firstStore);
          switchView("stores");
          renderAll();
        },
      },
    });
  }

  function openSalesNotifications() {
    closeSidebarPopovers();
    const alerts = getSalesAlertSummary();
    switchView("home");
    if (alerts.total > 0) {
      const parts = [];
      if (alerts.lowStock > 0) {
        parts.push(
          `${alerts.lowStock} produk stok tinggal ≤ ${LOW_STOCK_NOTIFY_MAX} (${formatLowStockPreview(alerts.lowStockItems)})`,
        );
      }
      if (alerts.pendingDeposits > 0) {
        parts.push(
          `${alerts.pendingDeposits} setoran menunggu verifikasi Admin`,
        );
      }
      showToast(parts.join(" · "), "warning", {
        title: "Notifikasi Stok & Setoran",
        actionProps:
          alerts.lowStock > 0
            ? { children: "Lihat Stok", onClick: () => switchView("stores") }
            : {
                children: "Riwayat",
                onClick: () => switchView("my-history"),
              },
      });
    } else {
      showToast("Semua stok & setoran aman terkendali.", "success", {
        title: "Notifikasi Stok & Setoran",
      });
    }
  }

  function toggleSidebarShell() {
    if (window.innerWidth <= 860) {
      applySidebarCollapsedState();
      const sb = document.getElementById("sidebar");
      const open = !sb.classList.contains("is-open");
      sb.classList.toggle("is-open", open);
      document.getElementById("sidebarBackdrop").hidden = !open;
      return;
    }
    const shell = document.getElementById("salesShell");
    const nextCollapsed = shell.dataset.sidebarState !== "collapsed";
    shell.dataset.sidebarState = nextCollapsed ? "collapsed" : "expanded";
    try {
      localStorage.setItem(SIDEBAR_COLLAPSE_KEY, nextCollapsed ? "1" : "0");
    } catch (_) {}
    closeSidebarPopovers();
  }

  function closeMobileSidebar() {
    document.getElementById("sidebar").classList.remove("is-open");
    document.getElementById("sidebarBackdrop").hidden = true;
    closeSidebarPopovers();
  }

  function renderChrome() {
    applySidebarCollapsedState();
    renderTopbarBreadcrumb();
    const user = currentStaffUser || {
      nama: "Petugas",
      username: "-",
      aktif: false,
    };
    const initials = (user.nama || "ST")
      .split(" ")
      .map((w) => w[0])
      .slice(0, 2)
      .join("")
      .toUpperCase();
    document.getElementById("staffAvatar").textContent = initials;
    document.getElementById("staffDisplayName").textContent = user.nama || "-";
    document.getElementById("staffDisplayUsername").textContent =
      `@${user.username || "-"} · A07`;
    const menuNameEl = document.getElementById("navMenuUserName");
    const menuSubEl = document.getElementById("navMenuUserSub");
    if (menuNameEl) menuNameEl.textContent = user.nama || "-";
    if (menuSubEl)
      menuSubEl.textContent = `@${user.username || "-"} · Perangkat A07`;
    document.getElementById("revokedBanner").hidden =
      !currentStaffUser || Boolean(user.aktif);

    const stores = state.stores;
    const workSel = document.getElementById("activeWorkStoreSelect");
    const optionsHtml = stores.length
      ? stores
          .map(
            (s) =>
              `<option value="${escapeHtml(s.id)}">${escapeHtml(s.nama)}</option>`,
          )
          .join("")
      : '<option value="">Tidak ada toko aktif</option>';
    workSel.innerHTML = optionsHtml;
    if (stores.some((s) => s.id === activeWorkStoreId)) {
      workSel.value = activeWorkStoreId;
    } else if (stores[0]) {
      activeWorkStoreId = stores[0].id;
      workSel.value = activeWorkStoreId;
    } else {
      activeWorkStoreId = "";
      workSel.value = "";
    }

    const activeStore = stores.find((s) => s.id === activeWorkStoreId);
    const tsName = document.getElementById("teamSwitcherName");
    const tsPlan = document.getElementById("teamSwitcherPlan");
    const tsList = document.getElementById("teamSwitcherList");
    if (tsName)
      tsName.textContent = activeStore ? activeStore.nama : "Tidak ada toko";
    if (tsPlan)
      tsPlan.textContent = activeStore ? "Toko Kerja Aktif" : "Pilih toko";
    if (tsList) {
      tsList.innerHTML = stores.length
        ? stores
            .map(
              (s) => `
            <button type="button" class="popover-item ${s.id === activeWorkStoreId ? "is-selected" : ""}" data-select-team-store="${s.id}" role="menuitem">
              <span>${escapeHtml(s.nama)}</span>
              <span class="mono" style="font-size:0.7rem;color:var(--ink-muted);">${s.id === activeWorkStoreId ? "Aktif" : escapeHtml(s.zona_waktu || "")}</span>
            </button>
          `,
            )
            .join("")
        : '<div style="padding:0.4rem 0.5rem;font-size:0.76rem;color:var(--ink-muted);">Tidak ada toko aktif</div>';
      tsList.querySelectorAll("[data-select-team-store]").forEach((btn) => {
        btn.addEventListener("click", () => {
          switchWorkStore(btn.dataset.selectTeamStore);
          workSel.value = activeWorkStoreId;
          closeSidebarPopovers();
          renderAll();
        });
      });
    }

    const onlineNow = isBrowserOnline();
    const sseLive = onlineNow && sseSource?.readyState === 1;
    const connPill = document.getElementById("connStatusPill");
    if (connPill) {
      connPill.classList.toggle("is-online", onlineNow);
      connPill.classList.toggle("is-offline", !onlineNow);
    }
    document.getElementById("connLabel").textContent = onlineNow
      ? sseLive
        ? "Online · SSE Real-Time"
        : "Online · Polling 30s"
      : `Mode Offline · data terakhir pukul ${formatTimeOnly(state.lastSyncAt)}`;
    document.getElementById("lastSyncTime").textContent = formatTimeOnly(
      state.lastSyncAt,
    );

    const pPill = document.getElementById("printerTopbarPill");
    const pLbl = document.getElementById("printerTopbarLabel");
    if (pPill && pLbl) {
      const ps = getPrinterConnectionState();
      pPill.classList.toggle("is-paired", ps.isPairedReady);
      pPill.classList.toggle("is-unpaired", !ps.isPairedReady);
      if (ps.pd) {
        const shortName = String(ps.pd.name || "RPP02N").slice(0, 14);
        if (ps.isHwTransport) {
          if (ps.isLiveHw) {
            pLbl.textContent = `${shortName} · Terhubung ✓`;
          } else if (printerCheckPending) {
            pLbl.textContent = `${shortName} · Cek BT...`;
          } else {
            pLbl.textContent = `${shortName} · Belum Terhubung`;
          }
        } else {
          pLbl.textContent = `${shortName} · Siap (OS)`;
        }
      } else {
        pLbl.textContent = "Printer: Belum Pair";
      }
    }

    const salesAlerts = getSalesAlertSummary();
    const navBellBadge = document.getElementById("salesNavBellBadge");
    if (navBellBadge) {
      navBellBadge.hidden = salesAlerts.total <= 0;
      navBellBadge.textContent = String(salesAlerts.total);
    }
    const topbarProfileMount = document.getElementById("topbarProfileMount");
    if (topbarProfileMount && window.StokkuDropdownMenu) {
      window.StokkuDropdownMenu.mountAvatarMenu(topbarProfileMount, {
        idPrefix: "topbarProfile",
        initials: initials || "ST",
        avatarSrc: user.avatar_url || "",
        name: user.nama || "Petugas",
        subtitle: `@${user.username || "-"}`,
        roleBadge: "SALES",
        roleBadgeClass: "badge badge-emerald",
        align: "end",
        alertCount: salesAlerts.total,
        onOpen: () => closeSidebarPopovers(),
        groups: [
          [
            {
              id: "topbarProfileAccountBtn",
              icon: "badge-check",
              label: "Akun & PIN / Printer",
              onSelect: () => switchView("printer"),
            },
            {
              id: "topbarProfileBillingBtn",
              icon: "credit-card",
              label: "Setoran & Riwayat",
              badge:
                salesAlerts.pendingDeposits > 0
                  ? salesAlerts.pendingDeposits
                  : "",
              onSelect: () => switchView("my-history"),
            },
            {
              id: "topbarProfileNotifyBtn",
              icon: "bell",
              label: "Notifikasi Stok",
              badge: salesAlerts.total > 0 ? salesAlerts.total : "",
              badgeAlert: salesAlerts.total > 0,
              onSelect: openSalesNotifications,
            },
            {
              id: "topbarProfileLockBtn",
              icon: "lock",
              label: "Kunci Layar",
              onSelect: () => lockNowFn?.(""),
            },
          ],
          [
            {
              icon: "arrow-right-left",
              label: "Masuk Dashboard Admin →",
              href: "admin.html",
            },
          ],
          [
            {
              id: "topbarProfileLogoutBtn",
              icon: "log-out",
              label: "Keluar / Ganti Akun",
              destructive: true,
              onSelect: logoutSales,
            },
          ],
        ],
      });
    }
  }

  // --------------------------------------------------------------------------
  // 4. Views Rendering
  // --------------------------------------------------------------------------
  function renderStoreBannerPills(containerEl, stores, attrName, emptyText) {
    if (!containerEl) return;
    containerEl.innerHTML = stores.length
      ? stores
          .map((s) => {
            const isAct = s.id === activeWorkStoreId;
            const total = getStoreTotalStock(s.id);
            const availSku = state.products.filter(
              (p) => p.aktif && getStock(s.id, p.id) > 0,
            ).length;
            return `
            <button type="button" class="sales-banner-pill ${isAct ? "is-active" : ""}" ${attrName}="${escapeHtml(s.id)}">
              <div class="sales-banner-pill-top">
                <span class="sales-banner-pill-name">${escapeHtml(s.nama)}</span>
                <span class="badge ${isAct ? "badge-emerald" : "badge-neutral"}">${isAct ? "Aktif ✓" : "Pilih"}</span>
              </div>
              <div class="sales-banner-pill-meta">${escapeHtml(getRegionName(s.wilayah_id))} · PIC: ${escapeHtml(s.nama_pic || "-")}</div>
              <div class="sales-banner-pill-stock">${formatNum(total)} unit · ${availSku} produk tersedia</div>
            </button>
          `;
          })
          .join("")
      : `<div style="grid-column:1/-1;font-size:0.8rem;color:var(--ink-muted);">${escapeHtml(emptyText)}</div>`;

    containerEl.querySelectorAll(`[${attrName}]`).forEach((btn) => {
      btn.addEventListener("click", () => {
        switchWorkStore(btn.getAttribute(attrName));
        renderAll();
      });
    });
  }

  function renderSalesDepositBadge(rec, compact = false) {
    if (rec.status === "konflik_stok") {
      return '<span class="badge badge-danger">Konflik Stok</span>';
    }
    if (rec.setoran_diterima) {
      if (compact)
        return '<span class="badge badge-emerald">Uang Diterima ✓</span>';
      const who = rec.setoran_diterima_oleh
        ? `Oleh ${escapeHtml(rec.setoran_diterima_oleh)}`
        : "Terverifikasi";
      const when = rec.setoran_diterima_pada
        ? ` · ${formatDateTime(rec.setoran_diterima_pada)}`
        : "";
      const note = rec.catatan_setoran
        ? `<div style="font-size:0.7rem;color:var(--ink-secondary);margin-top:0.12rem;">Catatan: ${escapeHtml(rec.catatan_setoran)}</div>`
        : "";
      return `<span class="badge badge-emerald">Uang Diterima Admin ✓</span><div style="font-size:0.7rem;color:var(--ink-muted);margin-top:0.15rem;">${who}${when}</div>${note}`;
    }
    if (compact) return '<span class="badge badge-amber">Belum Disetor</span>';
    const note = rec.catatan_setoran
      ? `<div style="font-size:0.7rem;color:var(--ink-muted);margin-top:0.12rem;">Catatan: ${escapeHtml(rec.catatan_setoran)}</div>`
      : "";
    return `<span class="badge badge-amber">Belum Disetor</span>${note}`;
  }

  function renderHomeView() {
    const store = getStore(activeWorkStoreId);
    const homeBannerEl = document.getElementById("homeSelectedStoreBanner");
    if (homeBannerEl) {
      homeBannerEl.textContent = store
        ? `${store.nama} · PIC: ${store.nama_pic || "-"} (${store.zona_waktu})`
        : "Tidak ada toko aktif";
    }
    renderStoreBannerPills(
      document.getElementById("homeStorePills"),
      state.stores,
      "data-pick-home-store",
      "Belum ada toko aktif.",
    );

    document.getElementById("kpiActiveStoreStock").textContent = formatNum(
      getStoreTotalStock(activeWorkStoreId),
    );
    document.getElementById("kpiActiveStoreName").textContent = store
      ? `${store.nama} (${store.zona_waktu})`
      : "-";

    const myTx = state.transactions;
    document.getElementById("kpiMySalesAmount").textContent = formatRp(
      myTx.reduce((s, t) => s + t.total, 0),
    );
    document.getElementById("kpiMySalesCount").textContent =
      `${myTx.length} nota setoran`;

    const soldUnits = myTx.reduce(
      (sum, t) =>
        sum + (t.items || []).reduce((a, it) => a + (Number(it.qty) || 0), 0),
      0,
    );
    document.getElementById("kpiMyStockOutUnits").textContent =
      `${formatNum(soldUnits)} unit`;

    const myManual = state.manualSales || [];
    const manualTotalAmt = myManual.reduce(
      (s, m) => s + (Number(m.total) || 0),
      0,
    );
    const manualUnits = myManual.reduce(
      (sum, m) =>
        sum + (m.items || []).reduce((a, it) => a + (Number(it.qty) || 0), 0),
      0,
    );
    const manualAmtEl = document.getElementById("kpiMyManualAmount");
    if (manualAmtEl) manualAmtEl.textContent = formatRp(manualTotalAmt);
    const manualCntEl = document.getElementById("kpiMyManualCount");
    if (manualCntEl)
      manualCntEl.textContent = `${myManual.length} nota · ${formatNum(manualUnits)} unit`;

    document.getElementById("homeStoreTitle").textContent =
      store?.nama || "Tidak Ada Toko Aktif";
    const allProducts = state.products || [];
    const availableProducts = store
      ? allProducts.filter((p) => getStock(activeWorkStoreId, p.id) > 0)
      : [];
    const hiddenCount = Math.max(
      0,
      allProducts.length - availableProducts.length,
    );
    const displayProducts = homeShowAllProducts
      ? allProducts
      : availableProducts;

    const subtitleEl = document.getElementById("homeStoreStockSubtitle");
    if (subtitleEl) {
      if (!store) {
        subtitleEl.textContent =
          "Pilih toko aktif untuk melihat stok produk tersedia";
      } else if (homeShowAllProducts) {
        subtitleEl.textContent = `Menampilkan semua ${allProducts.length} produk (${availableProducts.length} tersedia) · Read-only`;
      } else if (hiddenCount > 0) {
        subtitleEl.textContent = `Menampilkan ${availableProducts.length} produk tersedia · ${hiddenCount} stok 0 disembunyikan`;
      } else {
        subtitleEl.textContent = `Menampilkan ${availableProducts.length} produk tersedia · Read-only`;
      }
    }

    const toggleBtn = document.getElementById("toggleHomeStockBtn");
    const canToggleAll =
      Boolean(store) &&
      allProducts.length > 0 &&
      (hiddenCount > 0 || homeShowAllProducts);
    if (toggleBtn) {
      toggleBtn.hidden = !canToggleAll;
      toggleBtn.setAttribute("aria-pressed", String(homeShowAllProducts));
      toggleBtn.textContent = homeShowAllProducts
        ? `Hanya Tersedia (${availableProducts.length})`
        : `Lihat Semua (${allProducts.length})`;
    }

    const stockBodyEl = document.getElementById("homeStoreStockBody");
    if (!displayProducts.length) {
      const emptyMsg = !store
        ? "Belum ada toko aktif."
        : !allProducts.length
          ? "Belum ada produk aktif."
          : `Belum ada produk dengan stok tersedia (${allProducts.length} produk stok 0).`;
      const emptyBtnHtml =
        store && allProducts.length > 0 && !homeShowAllProducts
          ? `<div><button type="button" class="btn btn-sm btn-outline" id="homeEmptyShowAllBtn" style="margin-top:0.55rem;">Lihat Semua Produk (${allProducts.length})</button></div>`
          : "";
      stockBodyEl.innerHTML = `<tr class="ui-table-row"><td colspan="5" class="ui-table-empty">${escapeHtml(emptyMsg)}${emptyBtnHtml}</td></tr>`;
      document
        .getElementById("homeEmptyShowAllBtn")
        ?.addEventListener("click", () => {
          homeShowAllProducts = true;
          renderHomeView();
        });
    } else {
      stockBodyEl.innerHTML = displayProducts
        .map((p) => {
          const qty = store ? getStock(activeWorkStoreId, p.id) : 0;
          const coDisc = calcDiscPerUnit(
            p.harga_jual,
            p.diskon_perusahaan_persen,
            p.diskon_perusahaan_nominal,
          );
          const netPrice = p.harga_jual - coDisc;
          return `
          <tr class="ui-table-row">
            <td class="ui-table-cell mono col-hide-mobile">${escapeHtml(p.kode)}</td>
            <td class="ui-table-cell"><strong>${escapeHtml(p.nama)}</strong><div class="prod-code-mobile">${escapeHtml(p.kode)}</div></td>
            <td class="ui-table-cell mono text-right price-net-nowrap">${coDisc > 0 ? `<del class="price-old-mobile-stack" style="color:var(--ink-muted);margin-right:0.25rem;font-size:0.74rem;">${formatRp(p.harga_jual)}</del><strong>${formatRp(netPrice)}</strong>` : formatRp(netPrice)}</td>
            <td class="ui-table-cell text-right" style="white-space:nowrap;">
              <span class="mono${qty === 0 ? " stock-zero-num-mobile-hide" : ""}" style="font-weight:800;">${formatNum(qty)}</span>
              ${qty === 0 ? '<span class="badge badge-danger" style="margin-left:0.25rem;">Stok 0</span>' : ""}
            </td>
            <td class="ui-table-cell text-right"><button type="button" class="btn btn-sm btn-outline" data-quick-sell="${p.id}" ${qty === 0 || !store ? "disabled" : ""}>Keluarkan</button></td>
          </tr>
        `;
        })
        .join("");
    }

    const stockFooterEl = document.getElementById("homeStoreStockFooter");
    const stockSummaryEl = document.getElementById("homeStoreStockSummary");
    const stockFooterBtn = document.getElementById("toggleHomeStockFooterBtn");
    if (stockFooterEl) {
      stockFooterEl.hidden = !canToggleAll || !displayProducts.length;
      if (stockSummaryEl) {
        stockSummaryEl.textContent = homeShowAllProducts
          ? `Menampilkan keseluruhan tabel (${allProducts.length} produk)`
          : `${hiddenCount} produk stok 0 disembunyikan agar tampilan ringkas`;
      }
      if (stockFooterBtn) {
        stockFooterBtn.textContent = homeShowAllProducts
          ? `Tampilkan Tersedia Saja (${availableProducts.length})`
          : `Lihat Keseluruhan Tabel (${allProducts.length})`;
      }
    }

    document.querySelectorAll("[data-quick-sell]").forEach((btn) => {
      btn.addEventListener("click", () => {
        addToCart(btn.dataset.quickSell);
        switchView("sales");
      });
    });

    const cutoffMs = getLastMonthCutoffMs();
    const recentReceipts = sortByReceiptDateDesc([
      ...myTx
        .filter((t) =>
          isWithinLastMonth(t.waktu_kejadian || t.dibuat_pada, cutoffMs),
        )
        .map((t) => ({ ...t, _kind: "tx" })),
      ...myManual
        .filter((m) =>
          isWithinLastMonth(m.waktu_kejadian || m.dibuat_pada, cutoffMs),
        )
        .map((m) => ({ ...m, _kind: "manual" })),
    ]);
    const recentCountBadge = document.getElementById("homeRecentCountBadge");
    if (recentCountBadge) {
      recentCountBadge.textContent = `${recentReceipts.length} nota`;
    }
    const recentEl = document.getElementById("homeRecentTxList");
    recentEl.innerHTML = recentReceipts.length
      ? recentReceipts
          .map((rec) => {
            const isManual = rec._kind === "manual";
            const tz = isManual ? "WIB" : getStore(rec.toko_id)?.zona_waktu;
            const subLabel = isManual
              ? `Petani: ${rec.nama_pembeli || "-"} · ${formatDateTime(rec.waktu_kejadian, tz)}`
              : `${getHistoryStoreName(rec.toko_id, rec)} · ${formatDateTime(rec.waktu_kejadian, tz)}`;
            return `
          <div class="mini-tx-row">
            <div>
              <strong class="mono">${escapeHtml(rec.nomor_nota)}</strong>
              <span class="badge ${isManual ? "badge-neutral" : "badge-emerald"}" style="margin-left:0.35rem;font-size:0.65rem;">${isManual ? "Petani" : "Toko"}</span>
              <div style="font-size:0.75rem;color:var(--ink-muted);">${escapeHtml(subLabel)}</div>
            </div>
            <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap;justify-content:flex-end;">
              ${renderSalesDepositBadge(rec, true)}
              <strong class="mono">${formatRp(rec.total)}</strong>
              <button type="button" class="btn btn-sm btn-outline" data-reprint="${escapeHtml(rec.id)}" data-reprint-kind="${isManual ? "manual" : "tx"}">SALINAN</button>
            </div>
          </div>
        `;
          })
          .join("")
      : '<div class="empty-note">Belum ada riwayat nota dalam 1 bulan terakhir.</div>';
    recentEl
      .querySelectorAll("[data-reprint]")
      .forEach((b) =>
        b.addEventListener("click", () =>
          openReceiptModal(
            b.dataset.reprint,
            true,
            b.dataset.reprintKind || "tx",
          ),
        ),
      );

    const homeChartMount = document.getElementById("homeMonthlyChartMount");
    if (homeChartMount && window.StokkuChart) {
      window.StokkuChart.renderStoreSalesAnalytics(homeChartMount, {
        stores: state.stores,
        products: state.products,
        stocks: state.stocks,
        transactions: state.transactions,
        mutations: state.mutations,
        storeMonthlyProductSales: state.storeMonthlyProductSales,
        storeAllTimeProductSales: state.storeAllTimeProductSales,
        selectedStoreId: activeWorkStoreId,
        mode: "board",
        title: "Penjualan Produk 1 Bulan di Setiap Toko",
        subtitle:
          "Menampilkan produk terjual & stok berjalan (termasuk toko yang belum genap 1 bulan) · klik toko untuk fokus",
        onSelectStore: (sid) => {
          switchWorkStore(sid);
          renderAll();
        },
      });
    }
  }

  function renderSalesView() {
    renderStoreBannerPills(
      document.getElementById("salesStoreQuickPills"),
      state.stores,
      "data-pick-sales-store",
      "Belum ada toko aktif.",
    );

    const currentStore = getStore(activeWorkStoreId);
    document.getElementById("salesBannerStoreName").textContent = currentStore
      ? `${currentStore.nama} · PIC: ${currentStore.nama_pic || "-"} (${currentStore.zona_waktu})`
      : "Tidak ada toko aktif — pengeluaran stok ditutup";

    const q = document
      .getElementById("salesProductSearch")
      .value.trim()
      .toLowerCase();
    const prods = state.products.filter(
      (p) =>
        !q ||
        p.nama.toLowerCase().includes(q) ||
        p.kode.toLowerCase().includes(q),
    );
    const grid = document.getElementById("salesProductGrid");
    grid.innerHTML = currentStore
      ? prods
          .map((p) => {
            const stok = getStock(activeWorkStoreId, p.id);
            const coPct = Number(p.diskon_perusahaan_persen) || 0;
            const coNom = Number(p.diskon_perusahaan_nominal) || 0;
            const coDisc = calcDiscPerUnit(p.harga_jual, coPct, coNom);
            const netPrice = p.harga_jual - coDisc;
            const priceHtml =
              coDisc > 0
                ? `<div style="font-weight:800;font-size:0.95rem;color:var(--color-success);margin:0.1rem 0;"><del style="color:var(--ink-muted);font-size:0.78rem;font-weight:500;margin-right:0.3rem;">${formatRp(p.harga_jual)}</del>${formatRp(netPrice)} <span style="font-size:0.72rem;font-weight:600;color:var(--ink-muted);">/ ${escapeHtml(p.satuan)}</span></div>`
                : `<div style="font-weight:800;font-size:0.95rem;color:var(--color-text-primary);margin:0.1rem 0;">${formatRp(p.harga_jual)} <span style="font-size:0.72rem;font-weight:600;color:var(--ink-muted);">/ ${escapeHtml(p.satuan)}</span></div>`;
            const badgeHtml =
              coDisc > 0
                ? `<div class="sales-prod-badges"><span class="disc-pill is-company">Diskon ${formatRuleAmount(coPct, coNom)}/pcs</span></div>`
                : "";
            const inCartQty = cart.find((c) => c.produk_id === p.id)?.qty || 0;
            const footHtml =
              stok === 0
                ? `<span class="prod-empty-label">Stok Habis</span>`
                : inCartQty > 0
                  ? `<span class="prod-picked-badge">Terpilih: ${formatNum(inCartQty)}</span><span class="prod-click-hint">+1 klik lagi</span>`
                  : `<span class="prod-click-hint">Klik kotak untuk +1</span>`;
            return `
            <button type="button" class="sales-prod-card ${stok === 0 ? "is-empty" : ""}${inCartQty > 0 ? " is-in-cart" : ""}" data-add-cart="${p.id}" ${stok === 0 ? "disabled" : ""} aria-label="Tambahkan ${escapeHtml(p.nama)} ke daftar stok terjual">
              <strong>${escapeHtml(p.nama)}</strong>
              <div class="sales-prod-meta"><span class="mono">${escapeHtml(p.kode)}</span><span>Stok Toko: <b>${formatNum(stok)}</b></span></div>
              ${priceHtml}
              ${badgeHtml}
              <div class="sales-prod-foot" data-prod-foot="${p.id}">${footHtml}</div>
            </button>
          `;
          })
          .join("")
      : '<div class="empty-note">Tidak ada toko aktif. Pengeluaran stok terjual ditutup hingga toko diaktifkan kembali oleh Admin.</div>';
    grid
      .querySelectorAll("[data-add-cart]")
      .forEach((b) =>
        b.addEventListener("click", () => addToCart(b.dataset.addCart)),
      );
    renderCart();
  }

  function calcDiscPerUnit(hargaNormal, pct, nom) {
    const n = Number(nom) || 0;
    const p = Number(pct) || 0;
    if (n > 0 && n < hargaNormal) return n;
    if (p > 0)
      return Math.min(
        Math.max(0, hargaNormal - 1),
        Math.round((hargaNormal * p) / 100),
      );
    return 0;
  }

  function formatRuleAmount(pct, nom) {
    if ((Number(nom) || 0) > 0) return `-${formatRp(Number(nom))}`;
    if ((Number(pct) || 0) > 0) return `-${Number(pct)}%`;
    return "";
  }

  function productHasCompanyRule(prod) {
    return Boolean(
      prod &&
      calcDiscPerUnit(
        Number(prod.harga_jual) || 0,
        prod.diskon_perusahaan_persen,
        prod.diskon_perusahaan_nominal,
      ) > 0,
    );
  }

  function getCartItemDiscountMode(item, prod) {
    const hasCo = productHasCompanyRule(prod);
    if (
      item &&
      ["auto", "normal", "custom_pct", "custom_rp"].includes(item.disc_mode)
    ) {
      if (item.disc_mode === "normal" && !hasCo) return "auto";
      return item.disc_mode;
    }
    if (item && item.disc_mode === "company") return "auto";
    return "auto";
  }

  function computeSalesLinePricing(prod, item) {
    const hargaNormal = Number(prod.harga_jual) || 0;
    const mode = getCartItemDiscountMode(item, prod);

    if (mode === "custom_pct") {
      const hasRaw =
        item.disc_val !== "" &&
        item.disc_val !== undefined &&
        item.disc_val !== null;
      const pct = hasRaw ? Number(item.disc_val) : 0;
      if (!Number.isInteger(pct) || pct < 0 || pct > 99) {
        return {
          harga_normal: hargaNormal,
          harga_satuan: hargaNormal,
          diskon_persen: 0,
          diskon_nominal_per_unit: 0,
          jenis_diskon: "normal",
          error: "Diskon % harus bilangan bulat 0–99.",
        };
      }
      const unitPrice =
        pct > 0
          ? Math.max(1, Math.round((hargaNormal * (100 - pct)) / 100))
          : hargaNormal;
      return {
        harga_normal: hargaNormal,
        harga_satuan: unitPrice,
        diskon_persen: pct,
        diskon_nominal_per_unit: Math.max(0, hargaNormal - unitPrice),
        jenis_diskon: pct > 0 ? "manual_perusahaan" : "normal",
        error: null,
      };
    }

    if (mode === "custom_rp") {
      const hasRaw =
        item.disc_val !== "" &&
        item.disc_val !== undefined &&
        item.disc_val !== null;
      const nom = hasRaw ? Number(item.disc_val) : 0;
      if (!Number.isInteger(nom) || nom < 0 || nom >= hargaNormal) {
        return {
          harga_normal: hargaNormal,
          harga_satuan: hargaNormal,
          diskon_persen: 0,
          diskon_nominal_per_unit: 0,
          jenis_diskon: "normal",
          error: `Potongan Rp harus bilangan bulat < ${formatRp(hargaNormal)}.`,
        };
      }
      const unitPrice = nom > 0 ? Math.max(1, hargaNormal - nom) : hargaNormal;
      const pct =
        nom > 0 && hargaNormal > 0 ? Math.round((nom / hargaNormal) * 100) : 0;
      return {
        harga_normal: hargaNormal,
        harga_satuan: unitPrice,
        diskon_persen: pct,
        diskon_nominal_per_unit: nom,
        jenis_diskon: nom > 0 ? "manual_nominal" : "normal",
        error: null,
      };
    }

    if (mode === "normal") {
      return {
        harga_normal: hargaNormal,
        harga_satuan: hargaNormal,
        diskon_persen: 0,
        diskon_nominal_per_unit: 0,
        jenis_diskon: "normal",
        error: null,
      };
    }

    // Mode "auto": fixed per-pcs company discount applies automatically if set on product
    const coPct = Number(prod.diskon_perusahaan_persen) || 0;
    const coNom = Number(prod.diskon_perusahaan_nominal) || 0;
    const appliedDisc = calcDiscPerUnit(hargaNormal, coPct, coNom);
    const appliedPct =
      appliedDisc > 0
        ? coNom > 0 && hargaNormal > 0
          ? Math.round((appliedDisc / hargaNormal) * 100)
          : coPct
        : 0;
    const hargaSatuan =
      appliedDisc > 0 ? Math.max(1, hargaNormal - appliedDisc) : hargaNormal;
    return {
      harga_normal: hargaNormal,
      harga_satuan: hargaSatuan,
      diskon_persen: appliedPct,
      diskon_nominal_per_unit: appliedDisc,
      jenis_diskon: appliedDisc > 0 ? "perusahaan" : "normal",
      error: null,
    };
  }

  function addToCart(productId) {
    const p = getProduct(productId);
    if (!p) return;
    const avail = getStock(activeWorkStoreId, productId);
    if (avail <= 0) return;
    if (!cart.length) txStartedAt = Date.now();
    const existing = cart.find((c) => c.produk_id === productId);
    if (existing) {
      if (existing.qty >= avail) {
        showToast(
          `Stok ${p.nama} di toko tersisa ${avail} ${p.satuan}.`,
          "warning",
        );
        return;
      }
      existing.qty += 1;
    } else {
      cart.push({
        produk_id: productId,
        qty: 1,
        disc_mode: "auto",
        disc_val: "",
      });
    }
    saveCartDraft();
    renderCart();
  }

  function syncProductCardCartBadges() {
    const qtyByProd = new Map(cart.map((c) => [c.produk_id, c.qty]));
    document
      .querySelectorAll("#salesProductGrid [data-add-cart]")
      .forEach((card) => {
        const prodId = card.dataset.addCart;
        const stok = getStock(activeWorkStoreId, prodId);
        const inCartQty = qtyByProd.get(prodId) || 0;
        card.classList.toggle("is-in-cart", inCartQty > 0 && stok > 0);
        const foot = card.querySelector(`[data-prod-foot="${prodId}"]`);
        if (foot) {
          foot.innerHTML =
            stok === 0
              ? `<span class="prod-empty-label">Stok Habis</span>`
              : inCartQty > 0
                ? `<span class="prod-picked-badge">Terpilih: ${formatNum(inCartQty)}</span><span class="prod-click-hint">+1 klik lagi</span>`
                : `<span class="prod-click-hint">Klik kotak untuk +1</span>`;
        }
      });
  }

  function getCartSummaryTotals() {
    let hasOverStock = false;
    let hasDiscError = false;
    let total = 0;
    let totalDiscount = 0;
    cart.forEach((item) => {
      const p = getProduct(item.produk_id);
      if (!p) {
        hasOverStock = true;
        return;
      }
      const avail = getStock(activeWorkStoreId, item.produk_id);
      if (item.qty > avail || item.qty <= 0) hasOverStock = true;
      const pricing = computeSalesLinePricing(p, item);
      if (pricing.error) hasDiscError = true;
      total += item.qty * pricing.harga_satuan;
      totalDiscount += pricing.diskon_nominal_per_unit * item.qty;
    });
    return { hasOverStock, hasDiscError, total, totalDiscount };
  }

  function applyCartTotalsToFooter() {
    const { hasOverStock, hasDiscError, total, totalDiscount } =
      getCartSummaryTotals();
    const errEl = document.getElementById("cartErrorBox");
    const submitBtn = document.getElementById("completeSaleBtn");
    const discRow = document.getElementById("cartDiscountRow");
    const storeActive = Boolean(getStore(activeWorkStoreId));

    discRow.hidden = totalDiscount <= 0;
    document.getElementById("cartDiscountAmount").textContent =
      "-" + formatRp(totalDiscount);
    document.getElementById("cartTotalAmount").textContent = formatRp(total);
    errEl.hidden = !hasOverStock && !hasDiscError && storeActive;
    if (!storeActive)
      errEl.textContent =
        "Toko sumber nonaktif. Transaksi baru di toko ini ditutup.";
    else if (hasOverStock) errEl.textContent = "Ada produk melebihi sisa stok.";
    else if (hasDiscError)
      errEl.textContent =
        "Periksa nominal/persentase diskon custom pada item keranjang.";
    submitBtn.disabled =
      hasOverStock || hasDiscError || !currentStaffUser.aktif || !storeActive;
  }

  function renderCartPriceMetaHtml(p, pricing, avail) {
    const priceText =
      pricing.diskon_nominal_per_unit > 0
        ? `<del style="color:var(--ink-muted);margin-right:0.25rem;">${formatRp(pricing.harga_normal)}</del><strong style="color:var(--color-success);">${formatRp(pricing.harga_satuan)}</strong>`
        : `${formatRp(pricing.harga_satuan)}`;
    return `${priceText} / ${escapeHtml(p.satuan)} · Sisa stok: <b>${formatNum(avail)}</b>`;
  }

  function renderCartSubHtml(sub, savedLine) {
    return `<strong class="mono">${formatRp(sub)}</strong>${savedLine > 0 ? `<div style="font-size:0.69rem;color:var(--color-success);font-weight:700;">Hemat ${formatRp(savedLine)}</div>` : ""}`;
  }

  function renderCart() {
    const listEl = document.getElementById("cartList");
    const errEl = document.getElementById("cartErrorBox");
    const submitBtn = document.getElementById("completeSaleBtn");
    const discRow = document.getElementById("cartDiscountRow");
    if (!cart.length) {
      listEl.innerHTML =
        '<div class="empty-note">Keranjang masih kosong. Klik kotak produk di kiri untuk menambahkan.</div>';
      document.getElementById("cartTotalAmount").textContent = "Rp 0";
      discRow.hidden = true;
      errEl.hidden = true;
      submitBtn.disabled = true;
      syncProductCardCartBadges();
      return;
    }

    listEl.innerHTML = cart
      .map((item, idx) => {
        const p = getProduct(item.produk_id);
        if (!p)
          return `<div class="cart-item is-over">Produk tidak ditemukan.</div>`;
        const avail = getStock(activeWorkStoreId, item.produk_id);
        const over = item.qty > avail || item.qty <= 0;
        const pricing = computeSalesLinePricing(p, item);
        const sub = item.qty * pricing.harga_satuan;
        const savedLine = pricing.diskon_nominal_per_unit * item.qty;

        const coPct = Number(p.diskon_perusahaan_persen) || 0;
        const coNom = Number(p.diskon_perusahaan_nominal) || 0;
        const hasCo = productHasCompanyRule(p);
        const mode = getCartItemDiscountMode(item, p);

        const discBadgeHtml =
          pricing.jenis_diskon === "perusahaan"
            ? `<span class="disc-pill is-company">Diskon Tetap ${formatRuleAmount(coPct, coNom)} / ${escapeHtml(p.satuan)}</span>`
            : "";

        const customValStr =
          item.disc_val === undefined || item.disc_val === null
            ? ""
            : String(item.disc_val);
        const maxCustom =
          mode === "custom_pct" ? 99 : Math.max(0, p.harga_jual - 1);
        const discSelectHtml = `
        <div class="cart-disc-box">
          <select class="cart-disc-select" data-cart-disc-mode="${idx}" aria-label="Opsi diskon per pcs ${escapeHtml(p.nama)}">
            <option value="auto" ${mode === "auto" ? "selected" : ""}>${hasCo ? `Diskon Tetap Produk (${formatRuleAmount(coPct, coNom).replace("-", "")}/pcs)` : "Harga Normal / Pcs"}</option>
            ${hasCo ? `<option value="normal" ${mode === "normal" ? "selected" : ""}>Tanpa Diskon (Harga Normal)</option>` : ""}
            <option value="custom_pct" ${mode === "custom_pct" ? "selected" : ""}>Custom Diskon (% / pcs)</option>
            <option value="custom_rp" ${mode === "custom_rp" ? "selected" : ""}>Custom Potongan (Rp / pcs)</option>
          </select>
          ${
            mode === "custom_pct" || mode === "custom_rp"
              ? `
            <div class="cart-disc-custom-row">
              <input type="number" class="cart-disc-input" data-cart-disc-val="${idx}" min="0" max="${maxCustom}" step="1" value="${escapeHtml(customValStr)}" placeholder="${mode === "custom_pct" ? "0 - 99" : "Potongan Rp"}" />
              <span class="cart-disc-unit">${mode === "custom_pct" ? "% / pcs" : "Rp / pcs"}</span>
            </div>
          `
              : ""
          }
          <small class="cart-disc-err" data-cart-disc-err="${idx}" ${pricing.error ? "" : "hidden"}>${escapeHtml(pricing.error || "")}</small>
        </div>
      `;

        return `
        <div class="cart-item ${over ? "is-over" : ""}" data-cart-idx="${idx}">
          <div class="cart-item-top">
            <div><strong style="font-size:0.86rem;">${escapeHtml(p.nama)}</strong><div style="font-size:0.75rem;color:var(--ink-muted);" data-cart-price-meta="${idx}">${renderCartPriceMetaHtml(p, pricing, avail)}</div></div>
            <button type="button" class="btn btn-sm btn-danger-outline" data-remove-cart="${idx}" style="min-height:30px;padding:0 0.5rem;">&times;</button>
          </div>
          ${discBadgeHtml}
          ${discSelectHtml}
          <div class="cart-item-controls">
            <div class="qty-stepper">
              <button type="button" data-dec-cart="${idx}">-</button>
              <input type="number" min="1" value="${item.qty}" data-inp-cart="${idx}" />
              <button type="button" data-inc-cart="${idx}">+</button>
            </div>
            <div style="text-align:right;" data-cart-sub-wrap="${idx}">
              ${renderCartSubHtml(sub, savedLine)}
            </div>
          </div>
          ${over ? `<small style="color:var(--accent-danger);font-weight:700;">Melebihi sisa stok (${avail})</small>` : ""}
        </div>
      `;
      })
      .join("");

    listEl.querySelectorAll("[data-remove-cart]").forEach((b) =>
      b.addEventListener("click", () => {
        cart.splice(Number(b.dataset.removeCart), 1);
        saveCartDraft();
        renderCart();
      }),
    );
    listEl.querySelectorAll("[data-dec-cart]").forEach((b) =>
      b.addEventListener("click", () => {
        const i = Number(b.dataset.decCart);
        cart[i].qty = Math.max(1, cart[i].qty - 1);
        saveCartDraft();
        renderCart();
      }),
    );
    listEl.querySelectorAll("[data-inc-cart]").forEach((b) =>
      b.addEventListener("click", () => {
        const i = Number(b.dataset.incCart);
        cart[i].qty += 1;
        saveCartDraft();
        renderCart();
      }),
    );
    listEl.querySelectorAll("[data-inp-cart]").forEach((inp) =>
      inp.addEventListener("change", () => {
        const i = Number(inp.dataset.inpCart);
        cart[i].qty = Math.max(1, Math.floor(Number(inp.value) || 1));
        saveCartDraft();
        renderCart();
      }),
    );
    listEl.querySelectorAll("[data-cart-disc-mode]").forEach((sel) =>
      sel.addEventListener("change", () => {
        const i = Number(sel.dataset.cartDiscMode);
        const nextMode = sel.value;
        cart[i].disc_mode = nextMode;
        cart[i].disc_val = "";
        saveCartDraft();
        renderCart();
        if (nextMode === "custom_pct" || nextMode === "custom_rp") {
          const inp = listEl.querySelector(`[data-cart-disc-val="${i}"]`);
          if (inp) inp.focus();
        }
      }),
    );
    listEl.querySelectorAll("[data-cart-disc-val]").forEach((inp) =>
      inp.addEventListener("input", () => {
        const i = Number(inp.dataset.cartDiscVal);
        const raw = inp.value.trim();
        cart[i].disc_val = raw === "" ? "" : Number(raw);
        saveCartDraft();
        const p = getProduct(cart[i].produk_id);
        if (p) {
          const avail = getStock(activeWorkStoreId, cart[i].produk_id);
          const pricing = computeSalesLinePricing(p, cart[i]);
          const sub = cart[i].qty * pricing.harga_satuan;
          const savedLine = pricing.diskon_nominal_per_unit * cart[i].qty;
          const priceMetaEl = listEl.querySelector(
            `[data-cart-price-meta="${i}"]`,
          );
          const subWrapEl = listEl.querySelector(`[data-cart-sub-wrap="${i}"]`);
          const errItemEl = listEl.querySelector(`[data-cart-disc-err="${i}"]`);
          if (priceMetaEl)
            priceMetaEl.innerHTML = renderCartPriceMetaHtml(p, pricing, avail);
          if (subWrapEl)
            subWrapEl.innerHTML = renderCartSubHtml(sub, savedLine);
          if (errItemEl) {
            errItemEl.textContent = pricing.error || "";
            errItemEl.hidden = !pricing.error;
          }
        }
        applyCartTotalsToFooter();
      }),
    );

    applyCartTotalsToFooter();
    syncProductCardCartBadges();
  }

  // --------------------------------------------------------------------------
  // 4.5 Penjualan Manual Petani Individu (Tanpa Penyediaan Stok)
  // --------------------------------------------------------------------------
  function getManualItemMode(item, prod) {
    if (item.is_gratis || item.disc_mode === "gratis") return "gratis";
    return getCartItemDiscountMode(item, prod);
  }

  function computeManualLinePricing(prod, item) {
    if (item.is_gratis || item.disc_mode === "gratis") {
      return {
        harga_normal: Number(prod?.harga_jual || 0),
        harga_satuan: 0,
        diskon_persen: 100,
        diskon_nominal_per_unit: Number(prod?.harga_jual || 0),
        jenis_diskon: "gratis",
        is_gratis: true,
        error: null,
      };
    }
    return { ...computeSalesLinePricing(prod, item), is_gratis: false };
  }

  function addToManualCart(productId, isGratis = false) {
    const p = getProduct(productId);
    if (!p) return;
    if (!manualCart.length) txStartedAt = Date.now();
    const match = manualCart.find(
      (c) =>
        c.produk_id === productId &&
        Boolean(c.is_gratis) === Boolean(isGratis) &&
        (!isGratis ? (c.disc_mode || "auto") === "auto" : true),
    );
    if (match) match.qty += 1;
    else
      manualCart.push({
        produk_id: productId,
        qty: 1,
        disc_mode: isGratis ? "gratis" : "auto",
        disc_val: "",
        is_gratis: Boolean(isGratis),
      });
    renderManualCart();
  }

  function getManualSummaryTotals() {
    let normalTotal = 0;
    let itemDiscount = 0;
    let paidSubtotal = 0;
    let gratisValue = 0;
    let hasDiscError = false;

    manualCart.forEach((item) => {
      const p = getProduct(item.produk_id);
      if (!p || item.qty <= 0) {
        hasDiscError = true;
        return;
      }
      const pricing = computeManualLinePricing(p, item);
      if (pricing.error) hasDiscError = true;
      normalTotal += item.qty * pricing.harga_normal;
      if (pricing.is_gratis) {
        gratisValue += item.qty * pricing.harga_normal;
      } else {
        itemDiscount += item.qty * pricing.diskon_nominal_per_unit;
        paidSubtotal += item.qty * pricing.harga_satuan;
      }
    });

    const totalDiscount = itemDiscount;
    const grandTotal = Math.max(0, paidSubtotal);
    return {
      normalTotal,
      itemDiscount,
      totalDiscount,
      gratisValue,
      paidSubtotal,
      grandTotal,
      hasDiscError,
    };
  }

  function syncManualProductCardBadges() {
    const paidQty = new Map();
    const freeQty = new Map();
    manualCart.forEach((c) => {
      if (c.is_gratis || c.disc_mode === "gratis")
        freeQty.set(c.produk_id, (freeQty.get(c.produk_id) || 0) + c.qty);
      else paidQty.set(c.produk_id, (paidQty.get(c.produk_id) || 0) + c.qty);
    });
    document
      .querySelectorAll("#manualProductGrid [data-add-manual-cart]")
      .forEach((card) => {
        const pid = card.dataset.addManualCart;
        const pQty = paidQty.get(pid) || 0;
        const fQty = freeQty.get(pid) || 0;
        card.classList.toggle("is-in-cart", pQty + fQty > 0);
        const foot = card.querySelector(`[data-manual-foot="${pid}"]`);
        if (foot) {
          foot.innerHTML =
            pQty + fQty > 0
              ? `<span class="prod-picked-badge">Dipilih: ${formatNum(pQty)}${fQty > 0 ? ` + ${formatNum(fQty)} Gratis` : ""}</span><span class="prod-click-hint">+1 klik lagi</span>`
              : `<span class="prod-click-hint">Tersedia · Klik +1</span>`;
        }
      });
  }

  function applyManualTotalsToFooter() {
    const s = getManualSummaryTotals();
    const discRow = document.getElementById("manualCartDiscountRow");
    const gratisRow = document.getElementById("manualCartGratisRow");
    const errEl = document.getElementById("manualCartErrorBox");
    const btn = document.getElementById("completeManualSaleBtn");

    discRow.hidden = s.totalDiscount <= 0;
    document.getElementById("manualCartDiscountAmount").textContent =
      "-" + formatRp(s.totalDiscount);
    gratisRow.hidden = s.gratisValue <= 0;
    document.getElementById("manualCartGratisAmount").textContent = formatRp(
      s.gratisValue,
    );
    document.getElementById("manualCartTotalAmount").textContent = formatRp(
      s.grandTotal,
    );

    errEl.hidden = !s.hasDiscError;
    if (s.hasDiscError)
      errEl.textContent = "Periksa kembali diskon pada produk keranjang.";
    btn.disabled =
      !manualCart.length || s.hasDiscError || !currentStaffUser?.aktif;
  }

  function renderManualSaleView() {
    const q = document
      .getElementById("manualProductSearch")
      .value.trim()
      .toLowerCase();
    const prods = state.products.filter(
      (p) =>
        !q ||
        p.nama.toLowerCase().includes(q) ||
        p.kode.toLowerCase().includes(q),
    );
    const paidQty = new Map();
    const freeQty = new Map();
    manualCart.forEach((c) => {
      if (c.is_gratis || c.disc_mode === "gratis")
        freeQty.set(c.produk_id, (freeQty.get(c.produk_id) || 0) + c.qty);
      else paidQty.set(c.produk_id, (paidQty.get(c.produk_id) || 0) + c.qty);
    });

    const grid = document.getElementById("manualProductGrid");
    grid.innerHTML = prods.length
      ? prods
          .map((p) => {
            const coPct = Number(p.diskon_perusahaan_persen) || 0;
            const coNom = Number(p.diskon_perusahaan_nominal) || 0;
            const coDisc = calcDiscPerUnit(p.harga_jual, coPct, coNom);
            const netPrice = p.harga_jual - coDisc;
            const pQty = paidQty.get(p.id) || 0;
            const fQty = freeQty.get(p.id) || 0;
            const priceHtml =
              coDisc > 0
                ? `<div style="font-weight:800;font-size:0.95rem;color:var(--color-success);margin:0.1rem 0;"><del style="color:var(--ink-muted);font-size:0.78rem;font-weight:500;margin-right:0.3rem;">${formatRp(p.harga_jual)}</del>${formatRp(netPrice)} <span style="font-size:0.72rem;font-weight:600;color:var(--ink-muted);">/ ${escapeHtml(p.satuan)}</span></div>`
                : `<div style="font-weight:800;font-size:0.95rem;color:var(--color-text-primary);margin:0.1rem 0;">${formatRp(p.harga_jual)} <span style="font-size:0.72rem;font-weight:600;color:var(--ink-muted);">/ ${escapeHtml(p.satuan)}</span></div>`;
            const badgeHtml =
              coDisc > 0
                ? `<div class="sales-prod-badges"><span class="disc-pill is-company">Diskon ${formatRuleAmount(coPct, coNom)}/pcs</span></div>`
                : "";
            const footHtml =
              pQty + fQty > 0
                ? `<span class="prod-picked-badge">Dipilih: ${formatNum(pQty)}${fQty > 0 ? ` + ${formatNum(fQty)} Gratis` : ""}</span><span class="prod-click-hint">+1 klik lagi</span>`
                : `<span class="prod-click-hint">Tersedia · Klik +1</span>`;
            return `
            <button type="button" class="sales-prod-card ${pQty + fQty > 0 ? "is-in-cart" : ""}" data-add-manual-cart="${p.id}" aria-label="Tambah ${escapeHtml(p.nama)} ke nota petani">
              <strong>${escapeHtml(p.nama)}</strong>
              <div class="sales-prod-meta"><span class="mono">${escapeHtml(p.kode)}</span><span style="color:var(--color-info);font-weight:700;">Non-Stok · Tersedia</span></div>
              ${priceHtml}
              ${badgeHtml}
              <div class="sales-prod-foot" data-manual-foot="${p.id}">${footHtml}</div>
            </button>
          `;
          })
          .join("")
      : '<div class="empty-note">Tidak ada produk aktif cocok dengan pencarian.</div>';

    grid.querySelectorAll("[data-add-manual-cart]").forEach((b) => {
      b.addEventListener("click", () =>
        addToManualCart(b.dataset.addManualCart, false),
      );
    });
    renderManualCart();
  }

  function renderManualCart() {
    const listEl = document.getElementById("manualCartList");

    if (!manualCart.length) {
      listEl.innerHTML =
        '<div class="empty-note">Keranjang kosong. Klik kotak produk di kiri untuk menambahkan.</div>';
      applyManualTotalsToFooter();
      syncManualProductCardBadges();
      return;
    }

    listEl.innerHTML = manualCart
      .map((item, idx) => {
        const p = getProduct(item.produk_id);
        if (!p)
          return '<div class="cart-item is-over">Produk tidak ditemukan.</div>';
        const pricing = computeManualLinePricing(p, item);
        const sub = item.qty * pricing.harga_satuan;
        const savedLine = pricing.diskon_nominal_per_unit * item.qty;
        const coPct = Number(p.diskon_perusahaan_persen) || 0;
        const coNom = Number(p.diskon_perusahaan_nominal) || 0;
        const hasCo = productHasCompanyRule(p);
        const mode = getManualItemMode(item, p);
        const customValStr =
          item.disc_val === undefined || item.disc_val === null
            ? ""
            : String(item.disc_val);
        const maxCustom =
          mode === "custom_pct" ? 99 : Math.max(0, p.harga_jual - 1);

        const priceText = pricing.is_gratis
          ? `<del style="color:var(--ink-muted);margin-right:0.25rem;">${formatRp(pricing.harga_normal)}</del><strong style="color:var(--color-success);">GRATIS (Rp 0)</strong>`
          : pricing.diskon_nominal_per_unit > 0
            ? `<del style="color:var(--ink-muted);margin-right:0.25rem;">${formatRp(pricing.harga_normal)}</del><strong style="color:var(--color-success);">${formatRp(pricing.harga_satuan)}</strong>`
            : formatRp(pricing.harga_satuan);

        return `
        <div class="cart-item" data-manual-idx="${idx}" ${pricing.is_gratis ? 'style="background:#DCFCE7;border-color:#86EFAC;"' : ""}>
          <div class="cart-item-top">
            <div>
              <strong style="font-size:0.86rem;">${escapeHtml(p.nama)}</strong>
              <div style="font-size:0.75rem;color:var(--ink-muted);">${priceText} / ${escapeHtml(p.satuan)}</div>
            </div>
            <div style="display:flex;gap:0.3rem;align-items:center;">
              ${!pricing.is_gratis ? `<button type="button" class="btn-free-bonus" data-manual-add-free="${p.id}" title="Tambah 1 pcs bonus gratis">+ 1 Gratis</button>` : ""}
              <button type="button" class="btn btn-sm btn-danger-outline" data-remove-manual="${idx}" style="min-height:30px;padding:0 0.5rem;">&times;</button>
            </div>
          </div>
          ${pricing.is_gratis ? `<span class="disc-pill is-gratis">Bonus Produk Gratis (Senilai ${formatRp(savedLine)})</span>` : ""}
          <div class="cart-disc-box">
            <select class="cart-disc-select" data-manual-disc-mode="${idx}" aria-label="Skema harga ${escapeHtml(p.nama)}">
              <option value="auto" ${mode === "auto" ? "selected" : ""}>${hasCo ? `Diskon Tetap Produk (${formatRuleAmount(coPct, coNom).replace("-", "")}/pcs)` : "Harga Normal / Pcs"}</option>
              ${hasCo ? `<option value="normal" ${mode === "normal" ? "selected" : ""}>Tanpa Diskon (Harga Normal)</option>` : ""}
              <option value="custom_pct" ${mode === "custom_pct" ? "selected" : ""}>Custom Diskon (% / pcs)</option>
              <option value="custom_rp" ${mode === "custom_rp" ? "selected" : ""}>Custom Potongan (Rp / pcs)</option>
              <option value="gratis" ${mode === "gratis" ? "selected" : ""}>GRATIS (Bonus Produk Rp 0)</option>
            </select>
            ${
              mode === "custom_pct" || mode === "custom_rp"
                ? `
              <div class="cart-disc-custom-row">
                <input type="number" class="cart-disc-input" data-manual-disc-val="${idx}" min="0" max="${maxCustom}" step="1" value="${escapeHtml(customValStr)}" placeholder="${mode === "custom_pct" ? "0 - 99" : "Potongan Rp"}" />
                <span class="cart-disc-unit">${mode === "custom_pct" ? "% / pcs" : "Rp / pcs"}</span>
              </div>
            `
                : ""
            }
            <small class="cart-disc-err" data-manual-disc-err="${idx}" ${pricing.error ? "" : "hidden"}>${escapeHtml(pricing.error || "")}</small>
          </div>
          <div class="cart-item-controls">
            <div class="qty-stepper">
              <button type="button" data-dec-manual="${idx}">-</button>
              <input type="number" min="1" value="${item.qty}" data-inp-manual="${idx}" />
              <button type="button" data-inc-manual="${idx}">+</button>
            </div>
            <div style="text-align:right;">
              <strong class="mono">${pricing.is_gratis ? "GRATIS" : formatRp(sub)}</strong>
              ${!pricing.is_gratis && savedLine > 0 ? `<div style="font-size:0.69rem;color:var(--color-success);font-weight:700;">Hemat ${formatRp(savedLine)}</div>` : ""}
            </div>
          </div>
        </div>
      `;
      })
      .join("");

    listEl
      .querySelectorAll("[data-manual-add-free]")
      .forEach((b) =>
        b.addEventListener("click", () =>
          addToManualCart(b.dataset.manualAddFree, true),
        ),
      );
    listEl.querySelectorAll("[data-remove-manual]").forEach((b) =>
      b.addEventListener("click", () => {
        manualCart.splice(Number(b.dataset.removeManual), 1);
        renderManualCart();
      }),
    );
    listEl.querySelectorAll("[data-dec-manual]").forEach((b) =>
      b.addEventListener("click", () => {
        const i = Number(b.dataset.decManual);
        manualCart[i].qty = Math.max(1, manualCart[i].qty - 1);
        renderManualCart();
      }),
    );
    listEl.querySelectorAll("[data-inc-manual]").forEach((b) =>
      b.addEventListener("click", () => {
        const i = Number(b.dataset.incManual);
        manualCart[i].qty += 1;
        renderManualCart();
      }),
    );
    listEl.querySelectorAll("[data-inp-manual]").forEach((inp) =>
      inp.addEventListener("change", () => {
        const i = Number(inp.dataset.inpManual);
        manualCart[i].qty = Math.max(1, Math.floor(Number(inp.value) || 1));
        renderManualCart();
      }),
    );
    listEl.querySelectorAll("[data-manual-disc-mode]").forEach((sel) =>
      sel.addEventListener("change", () => {
        const i = Number(sel.dataset.manualDiscMode);
        const next = sel.value;
        manualCart[i].disc_mode = next;
        manualCart[i].is_gratis = next === "gratis";
        manualCart[i].disc_val = "";
        renderManualCart();
      }),
    );
    listEl.querySelectorAll("[data-manual-disc-val]").forEach((inp) =>
      inp.addEventListener("input", () => {
        const i = Number(inp.dataset.manualDiscVal);
        const raw = inp.value.trim();
        manualCart[i].disc_val = raw === "" ? "" : Number(raw);
        const errEl = listEl.querySelector(`[data-manual-disc-err="${i}"]`);
        const p = getProduct(manualCart[i].produk_id);
        if (p && errEl) {
          const pr = computeManualLinePricing(p, manualCart[i]);
          errEl.textContent = pr.error || "";
          errEl.hidden = !pr.error;
        }
        applyManualTotalsToFooter();
      }),
    );

    applyManualTotalsToFooter();
    syncManualProductCardBadges();
  }

  function getStoreProductSold1mMap(storeId) {
    if (window.StokkuChart?.aggregateMonthlyStoreSales) {
      const targetStore = getStore(storeId);
      if (targetStore) {
        const res = window.StokkuChart.aggregateMonthlyStoreSales({
          stores: [targetStore],
          products: state.products,
          stocks: state.stocks,
          transactions: state.transactions,
          storeMonthlyProductSales: state.storeMonthlyProductSales,
        });
        return res.storeSummaries[0]?.productMap || new Map();
      }
    }
    const map = new Map();
    const serverMap = state.storeMonthlyProductSales?.[storeId];
    if (serverMap && typeof serverMap === "object") {
      Object.entries(serverMap).forEach(([pid, qty]) => {
        if ((Number(qty) || 0) > 0) map.set(pid, Number(qty));
      });
      return map;
    }
    const cutoffMs = getLastMonthCutoffMs();
    (state.transactions || []).forEach((t) => {
      if (
        !t ||
        t.toko_id !== storeId ||
        t.status === "konflik_stok" ||
        !isWithinLastMonth(t.waktu_kejadian || t.dibuat_pada, cutoffMs)
      ) {
        return;
      }
      (t.items || []).forEach((it) => {
        const pid = it?.produk_id;
        const qty = Number(it?.qty) || 0;
        if (pid && qty > 0) map.set(pid, (map.get(pid) || 0) + qty);
      });
    });
    return map;
  }

  function renderStoresView() {
    const regFilter = document.getElementById("storeRegionFilter");
    const prevR = regFilter.value || "all";
    const usedRegIds = new Set(
      state.stores.map((s) => s.wilayah_id).filter(Boolean),
    );
    const availableRegions = state.regions.filter((r) => usedRegIds.has(r.id));
    regFilter.innerHTML =
      '<option value="all">Semua Wilayah</option>' +
      availableRegions
        .map((r) => `<option value="${r.id}">${escapeHtml(r.nama)}</option>`)
        .join("");
    regFilter.value = [...regFilter.options].some((o) => o.value === prevR)
      ? prevR
      : "all";

    const q = document
      .getElementById("storeSearchInput")
      .value.trim()
      .toLowerCase();
    let list = state.stores;
    if (regFilter.value !== "all")
      list = list.filter((s) => s.wilayah_id === regFilter.value);
    if (q)
      list = list.filter(
        (s) =>
          s.nama.toLowerCase().includes(q) ||
          s.alamat.toLowerCase().includes(q),
      );

    const listCol = document.getElementById("activeStoresList");
    const storesChartMount = document.getElementById("salesStoresChartMount");
    if (!list.length) {
      listCol.innerHTML =
        '<div class="empty-note">Tidak ada toko aktif yang cocok.</div>';
      document.getElementById("activeStoreDetail").innerHTML = "";
      if (storesChartMount) storesChartMount.innerHTML = "";
      return;
    }
    if (!list.some((s) => s.id === activeWorkStoreId))
      activeWorkStoreId = list[0].id;

    if (storesChartMount && window.StokkuChart) {
      window.StokkuChart.renderStoreSalesAnalytics(storesChartMount, {
        stores: list,
        products: state.products,
        stocks: state.stocks,
        transactions: state.transactions,
        mutations: state.mutations,
        storeMonthlyProductSales: state.storeMonthlyProductSales,
        storeAllTimeProductSales: state.storeAllTimeProductSales,
        selectedStoreId: activeWorkStoreId,
        mode: "board",
        title: "Penjualan Produk 1 Bulan di Setiap Toko",
        subtitle:
          "Menampilkan produk terjual & stok berjalan di setiap toko (meskipun belum 1 bulan) · klik toko untuk detail",
        onSelectStore: (sid) => {
          switchWorkStore(sid);
          renderAll();
        },
      });
    }

    listCol.innerHTML = list
      .map(
        (s) => `
      <div class="store-row-card ${s.id === activeWorkStoreId ? "is-selected" : ""}" data-select-store="${escapeHtml(s.id)}">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;">
          <strong>${escapeHtml(s.nama)}</strong>
          <span class="badge badge-neutral">TOKO</span>
        </div>
        <div style="font-size:0.75rem;color:var(--ink-muted);margin:0.2rem 0;">${escapeHtml(getRegionName(s.wilayah_id))} · ${escapeHtml(s.zona_waktu)}</div>
        <div style="font-size:0.82rem;">Total stok: <strong class="mono">${formatNum(getStoreTotalStock(s.id))}</strong></div>
      </div>
    `,
      )
      .join("");

    listCol.querySelectorAll("[data-select-store]").forEach((row) => {
      row.addEventListener("click", () => {
        switchWorkStore(row.dataset.selectStore);
        renderAll();
      });
    });

    const store = getStore(activeWorkStoreId);
    const sold1mMap = getStoreProductSold1mMap(store.id);
    const detailEl = document.getElementById("activeStoreDetail");
    detailEl.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:0.75rem;flex-wrap:wrap;padding-bottom:0.85rem;border-bottom:1px solid var(--border-subtle);margin-bottom:0.9rem;">
        <div>
          <nav class="ui-breadcrumb ui-breadcrumb--sm" id="storeDetailBreadcrumb" aria-label="breadcrumb" data-slot="breadcrumb" style="margin-bottom:0.35rem;"></nav>
          <h3 style="margin:0;">${escapeHtml(store.nama)}</h3>
          <p style="margin:0.25rem 0 0;font-size:0.78rem;color:var(--ink-muted);">${escapeHtml(store.alamat)} · PIC: ${escapeHtml(store.nama_pic)}</p>
        </div>
        <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
          <button type="button" class="btn btn-sm btn-outline" id="detailStockOutBtn">Catat Stok Keluar</button>
          <button type="button" class="btn btn-sm btn-primary" id="detailToSalesBtn">+ Keluarkan Terjual &amp; Setoran</button>
        </div>
      </div>
      <div id="activeStoreChartMount"></div>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;margin-bottom:0.65rem;flex-wrap:wrap;">
        <span style="font-size:0.8rem;color:var(--ink-muted);">Tidak ada tombol edit stok langsung</span>
        <input type="search" id="detailProdFilter" class="input input-sm" placeholder="Cari produk atau kode..." />
      </div>
      <div class="table-wrap ui-table-container"><table class="data-table ui-table"><thead class="ui-table-header"><tr class="ui-table-row"><th class="ui-table-head col-hide-mobile">Kode</th><th class="ui-table-head">Nama Produk</th><th class="ui-table-head text-right">Terjual (1 Bln)</th><th class="ui-table-head text-right">Harga Setoran</th><th class="ui-table-head text-right">Sisa Stok</th></tr></thead><tbody id="detailProdBody" class="ui-table-body"></tbody></table></div>
    `;
    const activeStoreChartMount = document.getElementById(
      "activeStoreChartMount",
    );
    if (activeStoreChartMount && window.StokkuChart) {
      window.StokkuChart.renderStoreSalesAnalytics(activeStoreChartMount, {
        stores: [store],
        products: state.products,
        stocks: state.stocks,
        transactions: state.transactions,
        mutations: state.mutations,
        storeMonthlyProductSales: state.storeMonthlyProductSales,
        storeAllTimeProductSales: state.storeAllTimeProductSales,
        selectedStoreId: store.id,
        mode: "store-detail",
      });
    }
    const storeBcNav = document.getElementById("storeDetailBreadcrumb");
    if (storeBcNav && window.StokkuBreadcrumb) {
      const regionName = getRegionName(store.wilayah_id);
      const storeBcItems = [
        {
          label: "Semua Toko",
          onClick: () => {
            document.getElementById("storeSearchInput").value = "";
            regFilter.value = "all";
            window.StokkuSelect?.refresh(regFilter);
            renderStoresView();
          },
        },
      ];
      if (store.wilayah_id && regionName) {
        storeBcItems.push({
          label: regionName,
          onClick: () => {
            regFilter.value = store.wilayah_id;
            window.StokkuSelect?.refresh(regFilter);
            renderStoresView();
          },
        });
      }
      storeBcItems.push({ label: store.nama, current: true });
      window.StokkuBreadcrumb.render(storeBcNav, storeBcItems, {
        className: "ui-breadcrumb--sm",
      });
    }

    const fillProds = (term) => {
      const t = (term || "").trim().toLowerCase();
      const rows = state.products.filter(
        (p) =>
          !t ||
          p.nama.toLowerCase().includes(t) ||
          p.kode.toLowerCase().includes(t),
      );
      document.getElementById("detailProdBody").innerHTML = rows
        .map((p) => {
          const qty = getStock(store.id, p.id);
          const sold1m = sold1mMap.get(p.id) || 0;
          const coDisc = calcDiscPerUnit(
            p.harga_jual,
            p.diskon_perusahaan_persen,
            p.diskon_perusahaan_nominal,
          );
          return `<tr class="ui-table-row"><td class="ui-table-cell mono col-hide-mobile">${escapeHtml(p.kode)}</td><td class="ui-table-cell"><strong>${escapeHtml(p.nama)}</strong><div class="prod-code-mobile">${escapeHtml(p.kode)}</div></td><td class="ui-table-cell mono text-right">${sold1m > 0 ? `<span class="badge badge-emerald">${formatNum(sold1m)}</span>` : '<span style="color:var(--ink-muted);">0</span>'}</td><td class="ui-table-cell mono text-right price-net-nowrap">${formatRp(p.harga_jual - coDisc)}</td><td class="ui-table-cell text-right" style="white-space:nowrap;"><span class="mono${qty === 0 ? " stock-zero-num-mobile-hide" : ""}" style="font-weight:800;">${formatNum(qty)}</span>${qty === 0 ? '<span class="badge badge-danger" style="margin-left:0.25rem;">Stok 0</span>' : ""}</td></tr>`;
        })
        .join("");
    };
    fillProds("");
    document
      .getElementById("detailProdFilter")
      .addEventListener("input", (e) => fillProds(e.target.value));
    document
      .getElementById("detailStockOutBtn")
      ?.addEventListener("click", () => openStockOutModal(store.id));
    document
      .getElementById("detailToSalesBtn")
      .addEventListener("click", () => switchView("sales"));
  }

  function openStockOutModal(storeId) {
    const store = getStore(storeId || activeWorkStoreId);
    if (!store) return;
    if (!isBrowserOnline()) {
      showToast(
        "Stok keluar non-penjualan membutuhkan koneksi internet aktif.",
        "warning",
      );
      return;
    }
    const stockedProds = state.products.filter(
      (p) => p.aktif && getStock(store.id, p.id) > 0,
    );
    const sel = document.getElementById("stockOutProductSelect");
    const errEl = document.getElementById("stockOutFormError");
    const subEl = document.getElementById("stockOutStoreSubtitle");
    if (subEl) {
      subEl.textContent = `Toko: ${store.nama} · Sisa stok tersedia akan dikurangi langsung`;
    }
    if (errEl) errEl.hidden = true;
    if (sel) {
      sel.dataset.storeId = store.id;
      sel.innerHTML = stockedProds.length
        ? stockedProds
            .map(
              (p) =>
                `<option value="${escapeHtml(p.id)}">${escapeHtml(p.nama)} (Sisa: ${formatNum(getStock(store.id, p.id))} ${escapeHtml(p.satuan)})</option>`,
            )
            .join("")
        : '<option value="">Tidak ada produk berstok > 0 di toko ini</option>';
    }
    const qtyEl = document.getElementById("stockOutQtyInput");
    if (qtyEl) qtyEl.value = "1";
    const noteEl = document.getElementById("stockOutNoteInput");
    if (noteEl) noteEl.value = "";
    const submitBtn = document.getElementById("submitStockOutBtn");
    if (submitBtn) submitBtn.disabled = stockedProds.length === 0;
    const modal = document.getElementById("stockOutModal");
    if (modal) modal.hidden = false;
  }

  function renderMyHistoryView() {
    document.getElementById("historyOwnerLabel").textContent =
      currentStaffUser.nama;

    const periodEl = document.getElementById("myTxPeriodFilter");
    const periodMode = periodEl?.value || "1m";
    const cutoffMs = getLastMonthCutoffMs();
    const periodBadgeEl = document.getElementById("myTxPeriodBadge");
    if (periodBadgeEl) {
      periodBadgeEl.textContent =
        periodMode === "all" ? "Semua Riwayat" : "1 Bulan Terakhir";
    }

    const baseTx = sortByReceiptDateDesc(
      periodMode === "all"
        ? state.transactions
        : state.transactions.filter((t) =>
            isWithinLastMonth(t.waktu_kejadian || t.dibuat_pada, cutoffMs),
          ),
    );

    const storeF = document.getElementById("myTxStoreFilter");
    const prev = storeF.value || "all";
    const historyStoreMap = new Map();
    state.stores.forEach((s) =>
      historyStoreMap.set(s.id, { id: s.id, nama: s.nama }),
    );
    baseTx.forEach((t) => {
      if (t.toko_id && !historyStoreMap.has(t.toko_id)) {
        historyStoreMap.set(t.toko_id, {
          id: t.toko_id,
          nama: getHistoryStoreName(t.toko_id, t),
        });
      }
    });
    storeF.innerHTML =
      '<option value="all">Semua Toko (Termasuk Riwayat Nonaktif)</option>' +
      Array.from(historyStoreMap.values())
        .map(
          (s) =>
            `<option value="${escapeHtml(s.id)}">${escapeHtml(s.nama)}</option>`,
        )
        .join("");
    storeF.value = [...storeF.options].some((o) => o.value === prev)
      ? prev
      : "all";

    let list = baseTx;
    if (storeF.value !== "all")
      list = list.filter((t) => t.toko_id === storeF.value);
    document.getElementById("myTxBody").innerHTML = list.length
      ? list
          .map(
            (t) => `
          <tr class="ui-table-row">
            <td class="ui-table-cell font-medium mono">${escapeHtml(t.nomor_nota)}</td>
            <td class="ui-table-cell mono">${formatDateTime(t.waktu_kejadian, getStore(t.toko_id)?.zona_waktu)}</td>
            <td class="ui-table-cell">${escapeHtml(getHistoryStoreName(t.toko_id, t))}</td>
            <td class="ui-table-cell">${escapeHtml(t.nama_pembeli || "Umum")}</td>
            <td class="ui-table-cell"><span class="badge ${t.status === "selesai" ? "badge-emerald" : t.status === "konflik_stok" ? "badge-danger" : "badge-amber"}">${escapeHtml(t.status)}</span></td>
            <td class="ui-table-cell">${renderSalesDepositBadge(t)}</td>
            <td class="ui-table-cell text-right mono"><strong>${formatRp(t.total)}</strong>${t.total_diskon > 0 ? `<div style="font-size:0.7rem;color:var(--color-success);font-weight:700;">Hemat ${formatRp(t.total_diskon)}</div>` : ""}</td>
            <td class="ui-table-cell text-right"><button type="button" class="btn btn-sm btn-outline" data-reprint-my="${escapeHtml(t.id)}">Cetak Ulang</button></td>
          </tr>
        `,
          )
          .join("")
      : `<tr class="ui-table-row"><td colspan="8" class="ui-table-empty">${periodMode === "all" ? "Belum ada riwayat transaksi milik Anda." : "Tidak ada riwayat nota toko dalam 1 bulan terakhir."}</td></tr>`;
    const myTxFooter = document.getElementById("myTxFooter");
    if (myTxFooter) {
      const mySum = list.reduce((s, t) => s + (Number(t.total) || 0), 0);
      myTxFooter.innerHTML = list.length
        ? `<tr class="ui-table-row"><td colspan="6">Total (${list.length} nota setoran)</td><td class="text-right mono">${formatRp(mySum)}</td><td></td></tr>`
        : "";
    }
    document
      .querySelectorAll("[data-reprint-my]")
      .forEach((b) =>
        b.addEventListener("click", () =>
          openReceiptModal(b.dataset.reprintMy, true, "tx"),
        ),
      );

    const manualOwnerEl = document.getElementById("historyManualOwnerLabel");
    if (manualOwnerEl) manualOwnerEl.textContent = currentStaffUser.nama;
    const rawManual = state.manualSales || [];
    const mList = sortByReceiptDateDesc(
      periodMode === "all"
        ? rawManual
        : rawManual.filter((m) =>
            isWithinLastMonth(m.waktu_kejadian || m.dibuat_pada, cutoffMs),
          ),
    );
    const mBody = document.getElementById("myManualSalesBody");
    const mFooter = document.getElementById("myManualSalesFooter");
    if (mBody) {
      mBody.innerHTML = mList.length
        ? mList
            .map(
              (m) => `
            <tr class="ui-table-row">
              <td class="ui-table-cell font-medium mono">${escapeHtml(m.nomor_nota)}</td>
              <td class="ui-table-cell mono">${formatDateTime(m.waktu_kejadian)}</td>
              <td class="ui-table-cell"><strong>${escapeHtml(m.nama_pembeli)}</strong><div class="mono" style="font-size:0.74rem;color:var(--ink-muted);">${escapeHtml(m.telepon_pembeli)}</div></td>
              <td class="ui-table-cell" style="max-width:220px;font-size:0.78rem;color:var(--ink-secondary);white-space:normal;">${escapeHtml(m.alamat_pembeli)}</td>
              <td class="ui-table-cell">${renderSalesDepositBadge(m)}</td>
              <td class="ui-table-cell text-right mono">
                <strong>${formatRp(m.total)}</strong>
                ${Number(m.diskon_item || 0) + Number(m.diskon_nota_nominal || 0) > 0 ? `<div style="font-size:0.7rem;color:var(--color-success);font-weight:700;">Diskon ${formatRp(Number(m.diskon_item || 0) + Number(m.diskon_nota_nominal || 0))}</div>` : ""}
                ${Number(m.nilai_gratis || 0) > 0 ? `<div style="font-size:0.7rem;color:var(--color-info);font-weight:700;">Bonus Gratis ${formatRp(m.nilai_gratis)}</div>` : ""}
              </td>
              <td class="ui-table-cell text-right"><button type="button" class="btn btn-sm btn-outline" data-reprint-manual="${escapeHtml(m.id)}">Cetak Ulang</button></td>
            </tr>
          `,
            )
            .join("")
        : '<tr class="ui-table-row"><td colspan="7" class="ui-table-empty">Belum ada penjualan petani manual milik Anda.</td></tr>';
      if (mFooter) {
        const manSum = mList.reduce((s, m) => s + (Number(m.total) || 0), 0);
        mFooter.innerHTML = mList.length
          ? `<tr class="ui-table-row"><td colspan="5">Total (${mList.length} nota petani)</td><td class="text-right mono">${formatRp(manSum)}</td><td></td></tr>`
          : "";
      }
      mBody.querySelectorAll("[data-reprint-manual]").forEach((b) => {
        b.addEventListener("click", () =>
          openReceiptModal(b.dataset.reprintManual, true, "manual"),
        );
      });
    }
  }

  // --------------------------------------------------------------------------
  // 5. Thermal Receipt Formatter (Server + Local Fallback)
  // --------------------------------------------------------------------------
  function formatReceiptLocal(tx, cols, isCopy) {
    const store = getStore(tx.toko_id);
    const cfg = state.settings;
    const eq = "=".repeat(cols);
    const dash = "-".repeat(cols);
    const toAscii = (text) => String(text || "").replace(/[^\x20-\x7E]/g, "?");
    const wrap = (text, max) => {
      const clean = toAscii(text);
      if (clean.length <= max) return [clean];
      const words = clean.split(" ");
      const out = [];
      let cur = "";
      words.forEach((w) => {
        if ((cur + " " + w).trim().length <= max) cur = (cur + " " + w).trim();
        else {
          if (cur) {
            out.push(cur);
            cur = "";
          }
          if (w.length > max) {
            for (let i = 0; i < w.length; i += max) {
              const part = w.slice(i, i + max);
              if (i + max < w.length) out.push(part);
              else cur = part;
            }
          } else {
            cur = w;
          }
        }
      });
      if (cur) out.push(cur);
      return out;
    };
    const center = (txt) => {
      const clean = toAscii(txt).slice(0, cols);
      return (
        " ".repeat(Math.max(0, Math.floor((cols - clean.length) / 2))) + clean
      );
    };
    const lr = (l, r) => {
      const rs = toAscii(r).slice(0, cols - 2);
      const ls = toAscii(l).slice(0, Math.max(1, cols - rs.length - 1));
      return ls + " ".repeat(Math.max(1, cols - ls.length - rs.length)) + rs;
    };
    const tz = store?.zona_waktu || "WIB";
    const storeName = toAscii(store?.nama || tx.toko_nama || "");
    const hasCustomHeader = Boolean(
      store?.header_nota && String(store.header_nota).trim(),
    );
    const headerTitle = toAscii(
      store?.header_nota || cfg.businessName || storeName,
    ).toUpperCase();
    const headerAddress = hasCustomHeader
      ? store?.alamat || cfg.businessAddress
      : cfg.businessAddress || store?.alamat;
    const headerPhone = hasCustomHeader
      ? store?.kontak_pic || cfg.businessPhone
      : cfg.businessPhone || store?.kontak_pic;
    const lines = [];
    if (isCopy) lines.push(center("*** SALINAN ***"));
    lines.push(eq);
    wrap(headerTitle, cols).forEach((l) => lines.push(center(l)));
    lines.push(
      ...wrap(headerAddress, cols).map(center),
      center("Telp " + headerPhone),
      eq,
    );
    const ownerName =
      tx.nama_pembeli && tx.nama_pembeli !== "Umum"
        ? tx.nama_pembeli
        : store?.nama_pic || tx.nama_pembeli || "Umum";
    wrap(`No     : ${tx.nomor_nota}`, cols).forEach((l) => lines.push(l));
    wrap(
      `Tanggal: ${formatDateTime(tx.waktu_kejadian, tz)} ${tz}`,
      cols,
    ).forEach((l) => lines.push(l));
    wrap(`Petugas: ${tx.petugas}`, cols).forEach((l) => lines.push(l));
    wrap(`Pemilik: ${ownerName}`, cols).forEach((l) => lines.push(l));
    if (storeName)
      wrap(`Toko   : ${storeName}`, cols).forEach((l) => lines.push(l));
    lines.push(dash);
    tx.items.forEach((it) => {
      const ld = `${it.qty} x ${formatNum(it.harga_satuan)}`;
      const rs = formatNum(it.subtotal);
      const prodName = toAscii(it.nama_produk);
      if (cols >= 48 && prodName.length + ld.length + rs.length + 4 <= cols)
        lines.push(lr(`${prodName} (${ld})`, rs));
      else {
        wrap(prodName, cols).forEach((w) => lines.push(w));
        lines.push(lr("  " + ld, rs));
      }
      const lineDisc =
        Number(it.diskon_nominal || 0) ||
        (it.harga_normal && it.harga_normal > it.harga_satuan
          ? (it.harga_normal - it.harga_satuan) * it.qty
          : 0);
      if (lineDisc > 0) {
        const tag =
          it.jenis_diskon === "grosir"
            ? "Grosir"
            : it.jenis_diskon === "perusahaan" ||
                it.jenis_diskon === "manual_perusahaan" ||
                it.jenis_diskon === "manual_nominal"
              ? "Prsh"
              : "Khusus";
        const pctStr = it.diskon_persen ? ` ${it.diskon_persen}%` : "";
        lines.push(lr(`  Disc ${tag}${pctStr}`, "-" + formatNum(lineDisc)));
      }
    });
    const totalDiskon =
      Number(tx.total_diskon || 0) ||
      tx.items.reduce(
        (s, it) =>
          s +
          (Number(it.diskon_nominal || 0) ||
            (it.harga_normal && it.harga_normal > it.harga_satuan
              ? (it.harga_normal - it.harga_satuan) * it.qty
              : 0)),
        0,
      );
    lines.push(dash);
    if (totalDiskon > 0) lines.push(lr("TOTAL HEMAT", formatRp(totalDiskon)));
    lines.push(
      lr("TOTAL SETORAN", formatRp(tx.total)),
      eq,
      toAscii(
        isCopy
          ? `SISA STOK (per ${formatDateTime(tx.waktu_kejadian, tz)})`
          : "SISA STOK PRODUK DI TOKO",
      ),
    );
    let stockRows =
      Array.isArray(tx.sisa_stok_produk) && tx.sisa_stok_produk.length
        ? tx.sisa_stok_produk
        : null;
    if (!stockRows) {
      const soldMap = new Map(
        tx.items.map((it) => [it.produk_id, it.sisa_setelah]),
      );
      stockRows = [
        ...tx.items.map((it) => ({
          nama_produk: it.nama_produk,
          sisa: it.sisa_setelah,
        })),
        ...state.products
          .filter((p) => !soldMap.has(p.id) && getStock(tx.toko_id, p.id) > 0)
          .map((p) => ({
            nama_produk: p.nama,
            sisa: getStock(tx.toko_id, p.id),
          })),
      ];
    }
    stockRows.forEach((entry) => {
      const qtyStr = formatNum(entry.sisa);
      const nameMax = Math.max(8, cols - qtyStr.length - 1);
      const nameLines = wrap(entry.nama_produk, nameMax);
      nameLines.slice(0, -1).forEach((l) => lines.push(l));
      lines.push(lr(nameLines[nameLines.length - 1] || "", qtyStr));
    });
    lines.push(
      dash,
      lr("Total stok toko", formatNum(tx.total_stok_toko_saat_itu)),
      dash,
      center(cfg.footerLine1 || "Terima kasih"),
      center(cfg.footerLine2 || "Simpan nota sebagai bukti"),
      "",
      "",
      "",
    );
    return lines.join("\n");
  }

  function getTransportLabel(mode) {
    if (mode === "rawbt") return "RawBT Android (SPP)";
    if (mode === "web_bluetooth") return "Bluetooth BLE";
    if (mode === "web_serial") return "USB Serial (9600 bps)";
    return "Driver / Dialog Sistem";
  }

  function getPrinterConnectionState() {
    const pd = printerPref.pairedDevice;
    const hw = window.StokkuThermalPrinter?.getHardwareStatus() || {};
    const transport = pd?.transport || null;
    const isHwTransport =
      transport === "web_bluetooth" || transport === "web_serial";
    const isLiveHw =
      (transport === "web_bluetooth" && Boolean(hw.bleConnected)) ||
      (transport === "web_serial" && Boolean(hw.serialConnected));
    const activeTransport = printerPref.transportMode || "system_print";
    const activeNeedsLiveHw =
      activeTransport === "web_bluetooth" || activeTransport === "web_serial";
    const activeHwLive =
      (activeTransport === "web_bluetooth" && Boolean(hw.bleConnected)) ||
      (activeTransport === "web_serial" && Boolean(hw.serialConnected));
    const transportMismatch =
      Boolean(pd) && activeNeedsLiveHw && pd.transport !== activeTransport;
    const isPairedReady =
      Boolean(pd) && (!isHwTransport || isLiveHw) && !transportMismatch;
    return {
      pd,
      hw,
      transport,
      isHwTransport,
      isLiveHw,
      activeTransport,
      activeNeedsLiveHw,
      activeHwLive,
      transportMismatch,
      isPairedReady,
    };
  }

  function renderPrinterView() {
    document.getElementById("pairedPrinterSelect").value =
      printerPref.printerName;
    const modeSel = document.getElementById("printerTransportSelect");
    if (modeSel) modeSel.value = printerPref.transportMode || "system_print";
    document.getElementById("btPermissionToggle").checked =
      printerPref.btPermissionGranted;
    const reqPairEl = document.getElementById("requirePairingToggle");
    if (reqPairEl) reqPairEl.checked = printerPref.requirePairing !== false;
    document
      .querySelectorAll("[data-device-paper]")
      .forEach((b) =>
        b.classList.toggle(
          "is-active",
          Number(b.dataset.devicePaper) === printerPref.paperWidth,
        ),
      );

    const prof = window.StokkuThermalPrinter?.getProfile(
      printerPref.printerName,
      printerPref.paperWidth,
    );
    const ps = getPrinterConnectionState();
    const {
      pd,
      hw: st,
      isHwTransport,
      isLiveHw,
      isPairedReady,
      transportMismatch,
    } = ps;

    const card = document.getElementById("printerPairingCard");
    const badge = document.getElementById("printerPairingBadge");
    const titleEl = document.getElementById("printerPairedDeviceTitle");
    const metaEl = document.getElementById("printerPairedDeviceMeta");
    const manageRow = document.getElementById("printerPairManageRow");
    if (card && badge && titleEl && metaEl) {
      card.classList.toggle("is-paired", isPairedReady);
      card.classList.toggle(
        "is-disconnected",
        Boolean(pd) && ((isHwTransport && !isLiveHw) || transportMismatch),
      );
      if (pd) {
        const modeTxt = getTransportLabel(
          pd.transport || printerPref.transportMode,
        );
        const timeTxt = pd.pairedAt
          ? ` · Di-pair ${formatDateTime(pd.pairedAt)}`
          : "";
        if (isHwTransport && !isLiveHw) {
          badge.className = "badge badge-amber";
          badge.textContent = printerCheckPending
            ? "Memeriksa Koneksi..."
            : "Belum Terhubung";
          titleEl.textContent = `${pd.name || "RPP02N Portable"} (Belum Terhubung)`;
          metaEl.textContent = printerCheckPending
            ? `${modeTxt}${timeTxt} · Memeriksa koneksi Bluetooth / USB aktif...`
            : `${modeTxt}${timeTxt} · Perangkat belum terhubung saat ini. Pastikan Bluetooth aktif & printer menyala, lalu tekan Sambungkan Ulang atau Pair ulang.`;
        } else if (transportMismatch) {
          badge.className = "badge badge-amber";
          badge.textContent = "Metode Aktif Belum Terhubung";
          titleEl.textContent = `${pd.name || "RPP02N Portable"} (${modeTxt})`;
          metaEl.textContent = `Metode cetak aktif diubah ke ${getTransportLabel(printerPref.transportMode)}, yang belum di-pairing & dihubungkan.`;
        } else if (isHwTransport && isLiveHw) {
          badge.className = "badge badge-emerald";
          badge.textContent = "Ter-Pair & Terhubung ✓";
          titleEl.textContent = pd.name || "RPP02N Portable";
          metaEl.textContent = `${modeTxt}${timeTxt} · Koneksi aktif siap cetak`;
        } else {
          badge.className = "badge badge-emerald";
          badge.textContent = "Terkonfirmasi (OS / RawBT) ✓";
          titleEl.textContent = pd.name || "RPP02N Portable";
          metaEl.textContent = `${modeTxt}${timeTxt} · Pastikan perangkat sudah ter-pair di Setelan Bluetooth HP/PC`;
        }
        if (manageRow) manageRow.hidden = false;
      } else {
        badge.className = "badge badge-amber";
        badge.textContent = "Belum Di-Pairing";
        titleEl.textContent = "Belum ada perangkat printer yang dipairing";
        metaEl.textContent =
          "Pilih salah satu tombol pairing di bawah untuk menghubungkan printer RPP02N terlebih dahulu.";
        if (manageRow) manageRow.hidden = true;
      }
    }

    const hwEl = document.getElementById("printerHardwareStatus");
    if (hwEl) {
      const connInfo = st?.bleConnected
        ? `Terhubung ke ${st.bleName || "BLE RPP02N"}`
        : st?.serialConnected
          ? "Port USB Serial 9600 bps terhubung"
          : pd && !isHwTransport && !transportMismatch
            ? `Terkonfirmasi: ${pd.name} (${getTransportLabel(pd.transport || printerPref.transportMode)})`
            : pd
              ? `Belum terhubung: ${pd.name} (${getTransportLabel(pd.transport || printerPref.transportMode)})`
              : `Mode: ${getTransportLabel(printerPref.transportMode)}`;
      hwEl.textContent = `${connInfo} · ${printerPref.paperWidth}mm (${printerPref.paperWidth === 80 ? 48 : 32} kol ESC/POS, lebar cetak ${prof?.printWidthMm || 48}mm / ${prof?.dotsPerLine || 384} dots)`;
    }
    const connBtn = document.getElementById("connectPrinterHardwareBtn");
    if (connBtn) {
      connBtn.hidden = false;
    }
  }

  function formatManualReceiptLocal(sale, cols, isCopy) {
    const cfg = state.settings;
    const eq = "=".repeat(cols);
    const dash = "-".repeat(cols);
    const toAscii = (text) => String(text || "").replace(/[^\x20-\x7E]/g, "?");
    const wrap = (text, max) => {
      const clean = toAscii(text);
      if (clean.length <= max) return [clean];
      const words = clean.split(" ");
      const out = [];
      let cur = "";
      words.forEach((w) => {
        if ((cur + " " + w).trim().length <= max) cur = (cur + " " + w).trim();
        else {
          if (cur) {
            out.push(cur);
            cur = "";
          }
          if (w.length > max) {
            for (let i = 0; i < w.length; i += max) {
              const part = w.slice(i, i + max);
              if (i + max < w.length) out.push(part);
              else cur = part;
            }
          } else {
            cur = w;
          }
        }
      });
      if (cur) out.push(cur);
      return out;
    };
    const center = (txt) => {
      const c = toAscii(txt).slice(0, cols);
      return " ".repeat(Math.max(0, Math.floor((cols - c.length) / 2))) + c;
    };
    const lr = (l, r) => {
      const rs = toAscii(r).slice(0, cols - 2);
      const ls = toAscii(l).slice(0, Math.max(1, cols - rs.length - 1));
      return ls + " ".repeat(Math.max(1, cols - ls.length - rs.length)) + rs;
    };
    const headerTitle = toAscii(
      cfg.businessName || "CV.CLINIC TANAMAN HORTIKULTURA INDONESIA",
    ).toUpperCase();
    const lines = [];
    if (isCopy) lines.push(center("*** SALINAN ***"));
    lines.push(eq);
    wrap(headerTitle, cols).forEach((l) => lines.push(center(l)));
    wrap(cfg.businessAddress, cols).forEach((l) => lines.push(center(l)));
    lines.push(
      center("Telp " + (cfg.businessPhone || "-")),
      eq,
      center("NOTA PENJUALAN PETANI"),
      dash,
    );
    lines.push(
      toAscii(`No     : ${sale.nomor_nota}`),
      toAscii(`Tanggal: ${formatDateTime(sale.waktu_kejadian, "WIB")} WIB`),
    );
    wrap(`Sales  : ${sale.petugas || "-"}`, cols).forEach((l) => lines.push(l));
    wrap(`Pembeli: ${sale.nama_pembeli || "-"}`, cols).forEach((l) =>
      lines.push(l),
    );
    wrap(`Alamat : ${sale.alamat_pembeli || "-"}`, cols).forEach((l) =>
      lines.push(l),
    );
    wrap(`Telp   : ${sale.telepon_pembeli || "-"}`, cols).forEach((l) =>
      lines.push(l),
    );
    if (sale.catatan)
      wrap(`Catatan: ${sale.catatan}`, cols).forEach((l) => lines.push(l));
    lines.push(dash);
    (sale.items || []).forEach((it) => {
      const prodName = toAscii(it.nama_produk);
      if (it.is_gratis) {
        const ld = `${it.qty} x GRATIS`;
        if (cols >= 48 && prodName.length + ld.length + 5 <= cols)
          lines.push(lr(`${prodName} (${ld})`, "0"));
        else {
          wrap(prodName, cols).forEach((w) => lines.push(w));
          lines.push(lr("  " + ld, "0"));
        }
        lines.push(
          lr(
            "  Bonus Gratis",
            formatNum((Number(it.harga_normal) || 0) * (Number(it.qty) || 0)),
          ),
        );
        return;
      }
      const ld = `${it.qty} x ${formatNum(it.harga_satuan)}`;
      const rs = formatNum(it.subtotal);
      if (cols >= 48 && prodName.length + ld.length + rs.length + 4 <= cols)
        lines.push(lr(`${prodName} (${ld})`, rs));
      else {
        wrap(prodName, cols).forEach((w) => lines.push(w));
        lines.push(lr("  " + ld, rs));
      }
      if (Number(it.diskon_nominal || 0) > 0) {
        lines.push(
          lr(
            `  Disc${it.diskon_persen ? ` ${it.diskon_persen}%` : ""}`,
            `-${formatNum(it.diskon_nominal)}`,
          ),
        );
      }
    });
    lines.push(dash);
    if (
      (Number(sale.diskon_item) || 0) +
        (Number(sale.diskon_nota_nominal) || 0) +
        (Number(sale.nilai_gratis) || 0) >
      0
    ) {
      lines.push(lr("SUBTOTAL NORMAL", formatRp(sale.subtotal_normal)));
    }
    if (Number(sale.diskon_item || 0) > 0)
      lines.push(lr("DISKON PRODUK", "-" + formatRp(sale.diskon_item)));
    if (Number(sale.diskon_nota_nominal || 0) > 0)
      lines.push(lr("DISKON NOTA", "-" + formatRp(sale.diskon_nota_nominal)));
    if (Number(sale.nilai_gratis || 0) > 0)
      lines.push(lr("BONUS GRATIS", "-" + formatRp(sale.nilai_gratis)));
    lines.push(
      lr("TOTAL BAYAR", formatRp(sale.total)),
      eq,
      center("Penjualan Langsung (Non-Stok)"),
      center(cfg.footerLine1 || "Terima kasih"),
      center(cfg.footerLine2 || "Simpan nota sebagai bukti"),
      "",
      "",
      "",
    );
    return lines.join("\n");
  }

  async function openReceiptModal(id, isCopy = false, kind = "tx") {
    activeReceiptTarget = { kind, id, isCopy };
    document.getElementById("printerFaultToggle").checked = false;
    document.getElementById("receiptModalTitle").textContent =
      kind === "test"
        ? "Uji Cetak Thermal RPP02N (32 Kolom)"
        : kind === "manual"
          ? isCopy
            ? "Cetak Ulang Nota Petani (SALINAN)"
            : "Nota Penjualan Petani Berhasil"
          : isCopy
            ? "Cetak Ulang Nota (SALINAN)"
            : "Transaksi Berhasil & Pratinjau Nota";
    document.getElementById("receiptSuccessSub").textContent =
      kind === "test"
        ? "Kalibrasi lebar kertas 58mm / 48mm (384 dots) & potong manual"
        : kind === "manual"
          ? "Penjualan langsung non-stok · Nota siap dicetak"
          : "Stok berkurang atomik · Nota siap dicetak";
    await renderReceiptModal();
    document.getElementById("receiptModal").hidden = false;
  }

  async function renderReceiptModal() {
    const isTest = activeReceiptTarget.kind === "test";
    const isManual = activeReceiptTarget.kind === "manual";
    const record = isTest
      ? { id: "test-rpp02n" }
      : isManual
        ? (state.manualSales || []).find((m) => m.id === activeReceiptTarget.id)
        : state.transactions.find((t) => t.id === activeReceiptTarget.id);
    if (!record) return;
    const modalBc = document.getElementById("receiptModalBreadcrumb");
    if (modalBc && window.StokkuBreadcrumb) {
      modalBc.hidden = false;
      const trail = isTest
        ? [
            {
              label: "Printer & Akun",
              onClick: () => {
                document.getElementById("receiptModal").hidden = true;
                switchView("printer");
              },
            },
            { label: "Uji Cetak Thermal", current: true },
          ]
        : [
            {
              label: isManual ? "Penjualan Petani" : "Riwayat Setoran",
              onClick: () => {
                document.getElementById("receiptModal").hidden = true;
                switchView("my-history");
              },
            },
            { label: record.nomor_nota || "Pratinjau Nota", current: true },
          ];
      window.StokkuBreadcrumb.render(modalBc, trail, {
        className: "ui-breadcrumb--sm",
      });
    }
    const cols = printerPref.paperWidth === 80 ? 48 : 32;
    const ps = getPrinterConnectionState();
    const {
      pd,
      hw,
      activeTransport,
      activeNeedsLiveHw,
      activeHwLive,
      transportMismatch,
    } = ps;
    const isFault = document.getElementById("printerFaultToggle").checked;
    const noPerm = !printerPref.btPermissionGranted;
    const needsPairing =
      !isTest &&
      Boolean(printerPref.requirePairing) &&
      (!pd || transportMismatch);
    const needsHwConnect =
      !isTest &&
      Boolean(printerPref.requirePairing) &&
      activeNeedsLiveHw &&
      !activeHwLive &&
      !needsPairing;
    const blocked = isFault || noPerm || needsPairing || needsHwConnect;

    document
      .querySelectorAll("[data-modal-paper]")
      .forEach((b) =>
        b.classList.toggle(
          "is-active",
          Number(b.dataset.modalPaper) === printerPref.paperWidth,
        ),
      );
    const modalModeSel = document.getElementById("modalPrinterTransportSelect");
    if (modalModeSel)
      modalModeSel.value = printerPref.transportMode || "system_print";
    const modalConnBtn = document.getElementById("modalConnectPrinterBtn");
    if (modalConnBtn) {
      modalConnBtn.hidden = false;
      modalConnBtn.textContent =
        pd && !transportMismatch
          ? "Ganti / Hubungkan Ulang"
          : "Pair / Hubungkan RPP02N";
    }
    window.StokkuThermalPrinter?.applyPrintPageStyles(printerPref.paperWidth);

    const bar = document.getElementById("printerStatusBar");
    const statusText = document.getElementById("printerStatusText");
    const errBox = document.getElementById("printerErrorBox");
    const errTitle = document.getElementById("printerErrorTitle");
    const errDesc = document.getElementById("printerErrorDesc");
    const retryActions = document.getElementById("printerRetryActions");
    const pairActions = document.getElementById("modalQuickPairActions");
    const printBtn = document.getElementById("confirmPrintBtn");

    bar.classList.toggle("is-fault", blocked);
    bar.classList.toggle(
      "is-warning",
      !blocked && activeNeedsLiveHw && !activeHwLive,
    );
    if (noPerm) {
      statusText.textContent = "Izin BLUETOOTH_CONNECT belum diberikan";
      errTitle.textContent = "Izin Bluetooth diperlukan (Android 12+)";
      errDesc.textContent =
        "StokKu memerlukan izin BLUETOOTH_CONNECT untuk mengirim nota ke printer termal.";
      if (retryActions) retryActions.hidden = false;
      if (pairActions) pairActions.hidden = true;
    } else if (isFault) {
      statusText.textContent = `Terputus · ${pd?.name || printerPref.printerName}`;
      errTitle.textContent = "Printer tidak terhubung";
      errDesc.textContent =
        "Transaksi tetap aman tersimpan. Sambungkan kembali printer Bluetooth default atau pilih perangkat lain.";
      if (retryActions) retryActions.hidden = false;
      if (pairActions) pairActions.hidden = true;
    } else if (needsPairing) {
      statusText.textContent =
        "Printer belum di-pairing — lakukan pairing perangkat terlebih dahulu";
      errTitle.textContent = "Pairing Printer Terlebih Dahulu";
      errDesc.textContent =
        "Pair perangkat RPP02N sebelum mencetak nota (pilih Bluetooth BLE, Kabel USB/COM, atau atur pairing Bluetooth Klasik RawBT / OS).";
      if (retryActions) retryActions.hidden = true;
      if (pairActions) pairActions.hidden = false;
    } else if (needsHwConnect) {
      statusText.textContent =
        activeTransport === "web_bluetooth"
          ? `Bluetooth BLE belum terhubung · ${pd?.name || printerPref.printerName}`
          : `USB Serial belum terhubung · ${pd?.name || printerPref.printerName}`;
      errTitle.textContent =
        activeTransport === "web_bluetooth"
          ? "Bluetooth BLE Belum Terhubung"
          : "USB Serial Belum Terhubung";
      errDesc.textContent =
        activeTransport === "web_bluetooth"
          ? `Perangkat ${pd?.name || "RPP02N"} belum tersambung saat ini. Nyalakan printer dan Bluetooth, lalu tekan Pair Bluetooth (BLE) untuk menghubungkan.`
          : "Port USB / COM printer belum terhubung. Periksa kabel lalu tekan Pair USB / COM.";
      if (retryActions) retryActions.hidden = true;
      if (pairActions) pairActions.hidden = false;
    } else if (printerPref.transportMode === "web_bluetooth") {
      statusText.textContent = hw?.bleConnected
        ? `Ter-Pair & Terhubung · ${hw.bleName || pd?.name || printerPref.printerName} (${printerPref.paperWidth}mm)`
        : `Bluetooth BLE Belum Terhubung · ${pd?.name || printerPref.printerName} (${printerPref.paperWidth}mm)`;
    } else if (printerPref.transportMode === "web_serial") {
      statusText.textContent = hw?.serialConnected
        ? `USB Serial 9600 bps Terhubung · ${pd?.name || printerPref.printerName}`
        : `USB Serial Belum Terhubung · ${pd?.name || printerPref.printerName}`;
    } else {
      statusText.textContent = pd
        ? `Terkonfirmasi (${pd.name}) · ${getTransportLabel(printerPref.transportMode)} (${printerPref.paperWidth}mm)`
        : `${getTransportLabel(printerPref.transportMode)} · ${printerPref.printerName} (${printerPref.paperWidth}mm)`;
    }
    errBox.hidden = !blocked;
    printBtn.disabled = blocked;

    if (isTest) {
      document.getElementById("modalReceiptPre").textContent =
        window.StokkuThermalPrinter
          ? window.StokkuThermalPrinter.buildTestPrintText(printerPref)
          : "UJI CETAK RPP02N (32 KOLOM / 58MM)";
      return;
    }

    if (isBrowserOnline() && accessToken) {
      try {
        const endpoint = isManual
          ? `/api/manual-sales/${encodeURIComponent(record.id)}/receipt?paper=${printerPref.paperWidth}&copy=${activeReceiptTarget.isCopy}`
          : `/api/transactions/${encodeURIComponent(record.id)}/receipt?paper=${printerPref.paperWidth}&copy=${activeReceiptTarget.isCopy}`;
        const res = await apiFetch(endpoint);
        document.getElementById("modalReceiptPre").textContent =
          res.receipt.text;
        return;
      } catch (_) {}
    }
    document.getElementById("modalReceiptPre").textContent = isManual
      ? formatManualReceiptLocal(record, cols, activeReceiptTarget.isCopy)
      : formatReceiptLocal(record, cols, activeReceiptTarget.isCopy);
  }

  // --------------------------------------------------------------------------
  // 6. Events
  // --------------------------------------------------------------------------
  function bindEvents() {
    document
      .querySelectorAll("#staffNav .nav-item")
      .forEach((b) =>
        b.addEventListener("click", () => switchView(b.dataset.view)),
      );
    document.querySelectorAll("[data-jump]").forEach((b) =>
      b.addEventListener("click", () => {
        closeSidebarPopovers();
        switchView(b.dataset.jump);
      }),
    );
    document
      .getElementById("homeHeroSalesBtn")
      ?.addEventListener("click", () => {
        closeSidebarPopovers();
        switchView("sales");
      });
    document
      .getElementById("homeHeroManualBtn")
      ?.addEventListener("click", () => {
        closeSidebarPopovers();
        switchView("manual-sale");
      });
    const toggleHomeStockVisibility = () => {
      homeShowAllProducts = !homeShowAllProducts;
      renderHomeView();
    };
    document
      .getElementById("toggleHomeStockBtn")
      ?.addEventListener("click", toggleHomeStockVisibility);
    document
      .getElementById("toggleHomeStockFooterBtn")
      ?.addEventListener("click", toggleHomeStockVisibility);
    document.querySelectorAll("[data-toggle-group]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const grp = btn.closest(".sidebar-group");
        if (!grp) return;
        const collapsed = grp.classList.toggle("is-collapsed");
        btn.setAttribute("aria-expanded", String(!collapsed));
      });
    });
    document
      .getElementById("sidebarTriggerBtn")
      .addEventListener("click", toggleSidebarShell);
    document
      .getElementById("breadcrumbHomeBtn")
      ?.addEventListener("click", () => switchView("home"));
    document
      .getElementById("sidebarCloseBtn")
      .addEventListener("click", closeMobileSidebar);
    document
      .getElementById("sidebarBackdrop")
      .addEventListener("click", closeMobileSidebar);

    document
      .getElementById("teamSwitcherBtn")
      .addEventListener("click", (e) => {
        e.stopPropagation();
        const menu = document.getElementById("teamSwitcherMenu");
        const willOpen = menu.hidden;
        closeSidebarPopovers();
        menu.hidden = !willOpen;
        e.currentTarget.setAttribute("aria-expanded", String(willOpen));
      });
    document.getElementById("navUserBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      const menu = document.getElementById("navUserMenu");
      const willOpen = menu.hidden;
      closeSidebarPopovers();
      menu.hidden = !willOpen;
      e.currentTarget.setAttribute("aria-expanded", String(willOpen));
    });
    document.addEventListener("click", (e) => {
      if (
        !e.target.closest("#teamSwitcher") &&
        !e.target.closest(".sidebar-footer")
      )
        closeSidebarPopovers();
    });
    document.addEventListener("keydown", (e) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === "b"
      ) {
        const shell = document.getElementById("salesShell");
        if (shell && !shell.hidden) {
          e.preventDefault();
          toggleSidebarShell();
        }
      }
    });

    document
      .getElementById("salesUsernameInput")
      ?.addEventListener("input", () => setSalesLoginErrorState(""));
    document.getElementById("salesPinInput")?.addEventListener("input", (e) => {
      e.target.value = e.target.value.replace(/\D/g, "");
      setSalesLoginErrorState("");
    });
    document
      .getElementById("salesEntryForm")
      .addEventListener("submit", async (e) => {
        e.preventDefault();
        await loginSalesByUsername(
          document.getElementById("salesUsernameInput").value,
          document.getElementById("salesPinInput")?.value || "",
        );
      });
    document
      .getElementById("salesForgotPinBtn")
      ?.addEventListener("click", () => {
        if (!window.StokkuForgotPassword) return;
        window.StokkuForgotPassword.open({
          scope: "user",
          initialIdentifier:
            document.getElementById("salesUsernameInput")?.value || "",
          showToast,
          onSuccess: ({ username }) => {
            const uInp = document.getElementById("salesUsernameInput");
            const pInp = document.getElementById("salesPinInput");
            setSalesLoginErrorState("");
            if (uInp && username) uInp.value = username;
            if (pInp) {
              pInp.value = "";
              pInp.focus();
            }
          },
        });
      });
    document
      .getElementById("salesLogoutBtn")
      .addEventListener("click", logoutSales);
    document
      .getElementById("salesProfileNotifyNavBtn")
      ?.addEventListener("click", openSalesNotifications);
    document
      .getElementById("revokedBackToLoginBtn")
      .addEventListener("click", logoutSales);

    const syncStoreSel = (e) => {
      switchWorkStore(e.target.value);
      renderAll();
    };
    document
      .getElementById("activeWorkStoreSelect")
      .addEventListener("change", syncStoreSel);

    window.addEventListener("resize", () => {
      applySidebarCollapsedState();
      if (window.innerWidth > 860) closeMobileSidebar();
      renderTopbarBreadcrumb();
    });
    window.addEventListener("online", async () => {
      if (currentStaffUser && !accessToken && !refreshToken) {
        lockSessionForPinReauth(
          "Koneksi tersambung kembali. Masukkan PIN Anda untuk melanjutkan sesi.",
        );
        renderChrome();
        return;
      }
      connectSse();
      await syncFromServer();
      showToast("Koneksi internet tersambung kembali.");
      renderAll();
    });
    window.addEventListener("offline", () => {
      if (sseSource) {
        sseSource.close();
        sseSource = null;
      }
      renderChrome();
      showToast(
        "Koneksi internet terputus. Sambungkan internet untuk mencatat transaksi.",
        "warning",
      );
    });

    const searchInp = document.getElementById("salesProductSearch");
    searchInp.addEventListener("input", renderSalesView);
    searchInp.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      const term = searchInp.value.trim().toLowerCase();
      if (!term) return;
      const matches = state.products.filter(
        (p) =>
          (p.nama.toLowerCase().includes(term) ||
            p.kode.toLowerCase().includes(term)) &&
          getStock(activeWorkStoreId, p.id) > 0,
      );
      const exactSku = matches.find((p) => p.kode.toLowerCase() === term);
      const picked = exactSku || (matches.length === 1 ? matches[0] : null);
      if (picked) {
        addToCart(picked.id);
        searchInp.select();
      }
    });
    document.getElementById("clearCartBtn").addEventListener("click", () => {
      cart = [];
      saveCartDraft();
      renderCart();
    });

    let isSubmittingSale = false;

    function buildSaleConfirmSnapshot() {
      const store = getStore(activeWorkStoreId);
      const buyer =
        document.getElementById("salesBuyerInput").value.trim() || "Umum";
      let normalTotal = 0;
      let totalDiscount = 0;
      let grandTotal = 0;
      const rows = cart.map((c) => {
        const p = getProduct(c.produk_id);
        const pricing = computeSalesLinePricing(p, c);
        const mode = getCartItemDiscountMode(c, p);
        const sub = c.qty * pricing.harga_satuan;
        const savedLine = pricing.diskon_nominal_per_unit * c.qty;
        normalTotal += c.qty * pricing.harga_normal;
        totalDiscount += savedLine;
        grandTotal += sub;
        let schemeLabel = "Harga Normal / Pcs";
        if (pricing.jenis_diskon === "perusahaan")
          schemeLabel = `Diskon Tetap Produk (${pricing.diskon_persen ? `-${pricing.diskon_persen}%/pcs` : `-${formatRp(pricing.diskon_nominal_per_unit)}/pcs`})`;
        else if (pricing.jenis_diskon === "manual_perusahaan")
          schemeLabel = `Custom Diskon (-${pricing.diskon_persen}%/pcs)`;
        else if (pricing.jenis_diskon === "manual_nominal")
          schemeLabel = `Custom Potongan (-${formatRp(pricing.diskon_nominal_per_unit)}/pcs)`;
        const customZeroWarn =
          (mode === "custom_pct" || mode === "custom_rp") &&
          (c.disc_val === "" ||
            c.disc_val === undefined ||
            Number(c.disc_val || 0) === 0);
        return {
          p,
          item: c,
          pricing,
          sub,
          savedLine,
          schemeLabel,
          customZeroWarn,
        };
      });
      return { store, buyer, rows, normalTotal, totalDiscount, grandTotal };
    }

    function openSaleConfirmModal() {
      if (!currentStaffUser.aktif)
        return showToast("Sesi dicabut oleh Admin.", "error");
      const store = getStore(activeWorkStoreId);
      if (!store)
        return showToast(
          "Toko nonaktif atau belum dipilih. Pengeluaran stok ditutup.",
          "error",
        );
      if (!cart.length)
        return showToast("Daftar stok terjual masih kosong.", "error");

      const { hasOverStock, hasDiscError } = getCartSummaryTotals();
      if (hasOverStock)
        return showToast("Ada produk melebihi sisa stok di toko.", "error");
      if (hasDiscError)
        return showToast(
          "Periksa kembali nominal/persentase diskon per pcs.",
          "error",
        );

      confirmModalMode = "store";
      document.getElementById("saleConfirmModalTitle").textContent =
        "Verifikasi Stok Terjual & Setoran";
      const subTitleEl = document.getElementById("saleConfirmModalSubtitle");
      if (subTitleEl)
        subTitleEl.textContent =
          "Periksa kembali produk terjual, diskon per pcs, dan tagihan setoran toko sebelum stok dikurangi.";
      const snap = buildSaleConfirmSnapshot();
      document.getElementById("saleConfirmMeta").innerHTML = `
        <div><strong>Toko Asal Stok:</strong> ${escapeHtml(snap.store.nama)} &middot; <strong>Petugas:</strong> ${escapeHtml(currentStaffUser.nama)}</div>
        <div><strong>Penyetor / PIC:</strong> ${escapeHtml(snap.buyer)} &middot; <strong>Penyimpanan:</strong> Langsung Tersimpan ke Server</div>
      `;
      document.getElementById("saleConfirmItems").innerHTML = snap.rows
        .map(
          (r) => `
        <div class="confirm-item-row">
          <div>
            <strong>${escapeHtml(r.p.nama)}</strong>
            <div style="font-size:0.75rem;color:var(--ink-muted);">
              ${r.item.qty} ${escapeHtml(r.p.satuan)} &times; ${
                r.pricing.diskon_nominal_per_unit > 0
                  ? `<del>${formatRp(r.pricing.harga_normal)}</del> <strong style="color:var(--color-success);">${formatRp(r.pricing.harga_satuan)}</strong>`
                  : formatRp(r.pricing.harga_satuan)
              }
            </div>
            <div style="font-size:0.72rem;color:var(--color-primary);font-weight:600;">${escapeHtml(r.schemeLabel)}</div>
            ${r.customZeroWarn ? '<div class="confirm-item-warn">Diskon custom masih 0 &mdash; memakai harga normal</div>' : ""}
          </div>
          <div style="text-align:right;">
            <strong class="mono">${formatRp(r.sub)}</strong>
            ${r.savedLine > 0 ? `<div style="font-size:0.71rem;color:var(--color-success);font-weight:700;">Potongan -${formatRp(r.savedLine)}</div>` : ""}
          </div>
        </div>
      `,
        )
        .join("");
      document.getElementById("saleConfirmTotals").innerHTML = `
        ${snap.totalDiscount > 0 ? `<div class="confirm-totals-line"><span>Subtotal Harga Normal</span><span class="mono">${formatRp(snap.normalTotal)}</span></div>` : ""}
        <div class="confirm-totals-line" style="color:${snap.totalDiscount > 0 ? "var(--color-success)" : "var(--ink-muted)"};font-weight:700;">
          <span>Total Potongan Diskon / Pcs</span>
          <span class="mono">${snap.totalDiscount > 0 ? "-" + formatRp(snap.totalDiscount) : "Rp 0"}</span>
        </div>
        <div class="confirm-totals-line is-grand">
          <span>Total Tagihan Setoran Toko</span>
          <span class="mono">${formatRp(snap.grandTotal)}</span>
        </div>
      `;
      const btn = document.getElementById("confirmCreateReceiptBtn");
      btn.disabled = false;
      btn.textContent = "Ya, Keluarkan Stok & Buat Nota";
      document.getElementById("saleConfirmModal").hidden = false;
    }

    async function executeSaleSubmission() {
      if (isSubmittingSale) return;
      if (!currentStaffUser.aktif)
        return showToast("Sesi dicabut oleh Admin.", "error");
      const store = getStore(activeWorkStoreId);
      if (!store)
        return showToast(
          "Toko nonaktif atau belum dipilih. Pengeluaran stok ditutup.",
          "error",
        );

      const {
        hasOverStock,
        hasDiscError,
        total: expectedTotal,
        totalDiscount: expectedDiscount,
      } = getCartSummaryTotals();
      if (hasOverStock)
        return showToast("Ada produk melebihi sisa stok di toko.", "error");
      if (hasDiscError)
        return showToast(
          "Periksa kembali nominal/persentase diskon per pcs.",
          "error",
        );

      isSubmittingSale = true;
      const confirmBtn = document.getElementById("confirmCreateReceiptBtn");
      confirmBtn.disabled = true;
      confirmBtn.textContent = "Memproses...";

      try {
        const buyer =
          document.getElementById("salesBuyerInput").value.trim() || "Umum";
        const clientTxId = uuid("tx");
        const nowIso = new Date().toISOString();
        const itemsPayload = cart.map((c) => {
          const p = getProduct(c.produk_id);
          const mode = getCartItemDiscountMode(c, p);
          const line = { produk_id: c.produk_id, qty: c.qty };
          if (mode === "custom_pct") {
            line.diskon_manual_persen =
              c.disc_val === "" || c.disc_val === undefined
                ? 0
                : Number(c.disc_val);
          } else if (mode === "custom_rp") {
            line.diskon_manual_nominal =
              c.disc_val === "" || c.disc_val === undefined
                ? 0
                : Number(c.disc_val);
          } else if (mode === "normal") {
            line.pakai_diskon_perusahaan = false;
          } else if (productHasCompanyRule(p)) {
            line.pakai_diskon_perusahaan = true;
          }
          return line;
        });

        if (!isBrowserOnline() || (!accessToken && !refreshToken)) {
          throw new Error(
            "Koneksi internet atau sesi terputus. Sambungkan internet sebelum membuat nota setoran.",
          );
        }
        const res = await apiFetch("/api/transactions", {
          method: "POST",
          body: JSON.stringify({
            id: clientTxId,
            toko_id: activeWorkStoreId,
            nama_pembeli: buyer,
            items: itemsPayload,
            waktu_kejadian: nowIso,
          }),
        });
        document.getElementById("saleConfirmModal").hidden = true;
        if (
          res.transaction.total_diskon === undefined ||
          (expectedDiscount > 0 &&
            Number(res.transaction.total_diskon || 0) === 0)
        ) {
          showToast(
            "Peringatan: Server mengembalikan nota tanpa diskon! Restart server (node server.js) agar pemotongan diskon aktif.",
            "warning",
          );
        } else if (res.transaction.total !== expectedTotal) {
          showToast(
            "Catatan: Total nota dihitung ulang oleh server sesuai aturan master produk.",
            "warning",
          );
        }
        const elapsedMs = txStartedAt ? Date.now() - txStartedAt : null;
        txStartedAt = null;
        emitAnalytics("tx_created", { duration_ms: elapsedMs });
        cart = [];
        document.getElementById("salesBuyerInput").value = "";
        saveCartDraft();
        await syncFromServer();
        openReceiptModal(res.transaction.id, false);
        return;
      } catch (err) {
        showToast(err.message, "error");
      } finally {
        isSubmittingSale = false;
        confirmBtn.disabled = false;
        confirmBtn.textContent = "Ya, Keluarkan Stok & Buat Nota";
      }
    }

    // Manual Farmer Sale (Non-Stock) Events
    const manSearchInp = document.getElementById("manualProductSearch");
    manSearchInp.addEventListener("input", renderManualSaleView);
    manSearchInp.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      const term = manSearchInp.value.trim().toLowerCase();
      if (!term) return;
      const matches = state.products.filter(
        (p) =>
          p.nama.toLowerCase().includes(term) ||
          p.kode.toLowerCase().includes(term),
      );
      const exactSku = matches.find((p) => p.kode.toLowerCase() === term);
      const picked = exactSku || (matches.length === 1 ? matches[0] : null);
      if (picked) {
        addToManualCart(picked.id, false);
        manSearchInp.select();
      }
    });
    document
      .getElementById("clearManualCartBtn")
      .addEventListener("click", () => {
        manualCart = [];
        renderManualCart();
      });

    function openManualConfirmModal() {
      if (!currentStaffUser.aktif)
        return showToast("Sesi dicabut oleh Admin.", "error");
      if (!manualCart.length)
        return showToast("Daftar produk penjualan masih kosong.", "error");
      const name = document.getElementById("manualBuyerName").value.trim();
      const phone = document.getElementById("manualBuyerPhone").value.trim();
      const addr = document.getElementById("manualBuyerAddress").value.trim();
      const note = document.getElementById("manualSaleNote").value.trim();
      if (!name)
        return showToast("Nama pembeli (petani) wajib diisi.", "error");
      if (!addr) return showToast("Alamat pembeli wajib diisi.", "error");
      const digits = phone.replace(/[^\d]/g, "");
      if (digits.length < 9)
        return showToast("No. telepon pembeli minimal 9 digit angka.", "error");

      const sum = getManualSummaryTotals();
      if (sum.hasDiscError)
        return showToast("Periksa kembali nilai diskon.", "error");

      confirmModalMode = "manual";
      document.getElementById("saleConfirmModalTitle").textContent =
        "Verifikasi Penjualan Petani (Manual)";
      const subTitleEl = document.getElementById("saleConfirmModalSubtitle");
      if (subTitleEl)
        subTitleEl.textContent =
          "Penjualan non-stok ke petani individu. Pastikan data pembeli, diskon, dan produk gratis sudah benar.";

      document.getElementById("saleConfirmMeta").innerHTML = `
        <div><strong>Pembeli (Petani):</strong> ${escapeHtml(name)} &middot; <strong>Telp:</strong> <span class="mono">${escapeHtml(phone)}</span></div>
        <div><strong>Alamat:</strong> ${escapeHtml(addr)}</div>
        ${note ? `<div><strong>Catatan:</strong> ${escapeHtml(note)}</div>` : ""}
      `;
      document.getElementById("saleConfirmItems").innerHTML = manualCart
        .map((c) => {
          const p = getProduct(c.produk_id);
          const pr = computeManualLinePricing(p, c);
          const sub = c.qty * pr.harga_satuan;
          const saved = c.qty * pr.diskon_nominal_per_unit;
          const label = pr.is_gratis
            ? `GRATIS (Bonus Produk Rp 0)`
            : pr.jenis_diskon === "perusahaan"
              ? "Diskon Tetap Produk"
              : pr.jenis_diskon === "manual_perusahaan"
                ? `Custom Diskon (-${pr.diskon_persen}%/pcs)`
                : pr.jenis_diskon === "manual_nominal"
                  ? `Custom Potongan (-${formatRp(pr.diskon_nominal_per_unit)}/pcs)`
                  : "Harga Normal / Pcs";
          return `
          <div class="confirm-item-row">
            <div>
              <strong>${escapeHtml(p.nama)}</strong>
              <div style="font-size:0.75rem;color:var(--ink-muted);">
                ${c.qty} ${escapeHtml(p.satuan)} &times; ${pr.is_gratis ? "<strong>GRATIS</strong>" : pr.diskon_nominal_per_unit > 0 ? `<del>${formatRp(pr.harga_normal)}</del> <strong style="color:var(--color-success);">${formatRp(pr.harga_satuan)}</strong>` : formatRp(pr.harga_satuan)}
              </div>
              <div style="font-size:0.72rem;color:var(--color-primary);font-weight:600;">${escapeHtml(label)}</div>
            </div>
            <div style="text-align:right;">
              <strong class="mono">${pr.is_gratis ? "GRATIS" : formatRp(sub)}</strong>
              ${saved > 0 ? `<div style="font-size:0.71rem;color:var(--color-success);font-weight:700;">${pr.is_gratis ? `Senilai ${formatRp(saved)}` : `Potongan -${formatRp(saved)}`}</div>` : ""}
            </div>
          </div>
        `;
        })
        .join("");
      document.getElementById("saleConfirmTotals").innerHTML = `
        ${sum.totalDiscount > 0 || sum.gratisValue > 0 ? `<div class="confirm-totals-line"><span>Subtotal Harga Normal</span><span class="mono">${formatRp(sum.normalTotal)}</span></div>` : ""}
        ${sum.totalDiscount > 0 ? `<div class="confirm-totals-line" style="color:var(--color-success);font-weight:700;"><span>Total Potongan Diskon</span><span class="mono">-${formatRp(sum.totalDiscount)}</span></div>` : ""}
        ${sum.gratisValue > 0 ? `<div class="confirm-totals-line" style="color:var(--color-success);font-weight:700;"><span>Nilai Bonus Produk Gratis</span><span class="mono">-${formatRp(sum.gratisValue)}</span></div>` : ""}
        <div class="confirm-totals-line is-grand"><span>Total Bayar Pembeli</span><span class="mono">${formatRp(sum.grandTotal)}</span></div>
      `;
      const btn = document.getElementById("confirmCreateReceiptBtn");
      btn.disabled = false;
      btn.textContent = "Ya, Simpan & Buat Nota Petani";
      document.getElementById("saleConfirmModal").hidden = false;
    }

    async function executeManualSaleSubmission() {
      if (isSubmittingSale) return;
      isSubmittingSale = true;
      const confirmBtn = document.getElementById("confirmCreateReceiptBtn");
      confirmBtn.disabled = true;
      confirmBtn.textContent = "Menyimpan...";
      try {
        if (!isBrowserOnline() || (!accessToken && !refreshToken)) {
          throw new Error(
            "Koneksi internet atau sesi terputus. Sambungkan internet sebelum membuat nota.",
          );
        }
        const itemsPayload = manualCart.map((c) => {
          const p = getProduct(c.produk_id);
          const mode = getManualItemMode(c, p);
          if (mode === "gratis")
            return { produk_id: c.produk_id, qty: c.qty, is_gratis: true };
          const line = { produk_id: c.produk_id, qty: c.qty };
          if (mode === "custom_pct")
            line.diskon_manual_persen =
              c.disc_val === "" || c.disc_val === undefined
                ? 0
                : Number(c.disc_val);
          else if (mode === "custom_rp")
            line.diskon_manual_nominal =
              c.disc_val === "" || c.disc_val === undefined
                ? 0
                : Number(c.disc_val);
          else if (mode === "normal") line.pakai_diskon_perusahaan = false;
          else if (productHasCompanyRule(p))
            line.pakai_diskon_perusahaan = true;
          return line;
        });

        const res = await apiFetch("/api/manual-sales", {
          method: "POST",
          body: JSON.stringify({
            id: uuid("mnf"),
            nama_pembeli: document
              .getElementById("manualBuyerName")
              .value.trim(),
            alamat_pembeli: document
              .getElementById("manualBuyerAddress")
              .value.trim(),
            telepon_pembeli: document
              .getElementById("manualBuyerPhone")
              .value.trim(),
            catatan: document.getElementById("manualSaleNote").value.trim(),
            items: itemsPayload,
            waktu_kejadian: new Date().toISOString(),
          }),
        });
        document.getElementById("saleConfirmModal").hidden = true;
        manualCart = [];
        document.getElementById("manualBuyerName").value = "";
        document.getElementById("manualBuyerPhone").value = "";
        document.getElementById("manualBuyerAddress").value = "";
        document.getElementById("manualSaleNote").value = "";
        await syncFromServer();
        openReceiptModal(res.manualSale.id, false, "manual");
      } catch (err) {
        showToast(err.message, "error");
      } finally {
        isSubmittingSale = false;
        confirmBtn.disabled = false;
        confirmBtn.textContent = "Ya, Simpan & Buat Nota Petani";
      }
    }

    // Complete Sale -> Pre-receipt Verification Modal -> Submit
    document
      .getElementById("completeSaleBtn")
      .addEventListener("click", openSaleConfirmModal);
    document
      .getElementById("completeManualSaleBtn")
      .addEventListener("click", openManualConfirmModal);
    document
      .getElementById("confirmCreateReceiptBtn")
      .addEventListener("click", () => {
        if (confirmModalMode === "manual") return executeManualSaleSubmission();
        return executeSaleSubmission();
      });

    ["storeSearchInput", "storeRegionFilter"].forEach((id) => {
      document.getElementById(id).addEventListener("input", renderStoresView);
      document.getElementById(id).addEventListener("change", renderStoresView);
    });
    document
      .getElementById("myTxPeriodFilter")
      ?.addEventListener("change", renderMyHistoryView);
    document
      .getElementById("myTxStoreFilter")
      .addEventListener("change", renderMyHistoryView);

    async function startBlePairing() {
      if (!window.StokkuThermalPrinter) return;
      try {
        const r =
          await window.StokkuThermalPrinter.connectBluetoothPrinter(
            printerPref,
          );
        printerPref.transportMode = "web_bluetooth";
        printerPref.pairedDevice = {
          id: r.id || null,
          name: r.name || "RPP02N BLE",
          transport: "web_bluetooth",
          pairedAt: r.pairedAt || new Date().toISOString(),
        };
        savePrinterPref();
        showToast(
          `Perangkat ${printerPref.pairedDevice.name} berhasil di-pairing (Bluetooth BLE).`,
        );
        renderAll();
        if (!document.getElementById("receiptModal").hidden)
          await renderReceiptModal();
      } catch (err) {
        if (err?.name === "SecurityError") {
          showToast(
            "Klik tombol Pair Bluetooth (BLE) secara langsung untuk membuka daftar perangkat.",
            "error",
          );
        } else if (err?.name !== "NotFoundError") {
          showToast(
            err.message || "Gagal pairing Bluetooth BLE ke printer.",
            "error",
          );
        }
      }
    }

    async function startSerialPairing() {
      if (!window.StokkuThermalPrinter) return;
      try {
        const r =
          await window.StokkuThermalPrinter.connectSerialPrinter(printerPref);
        printerPref.transportMode = "web_serial";
        printerPref.pairedDevice = {
          name: r.name || "USB COM RPP02N",
          vendorId: r.vendorId || null,
          productId: r.productId || null,
          baudRate: r.baudRate || 9600,
          transport: "web_serial",
          pairedAt: r.pairedAt || new Date().toISOString(),
        };
        savePrinterPref();
        showToast(
          `Perangkat ${printerPref.pairedDevice.name} berhasil di-pairing (USB Serial).`,
        );
        renderAll();
        if (!document.getElementById("receiptModal").hidden)
          await renderReceiptModal();
      } catch (err) {
        if (err?.name !== "NotFoundError") {
          showToast(
            err.message || "Gagal pairing USB Serial ke printer.",
            "error",
          );
        }
      }
    }

    function saveClassicPairing(rawName, transport) {
      const cleanName = String(rawName || "").trim() || "RPP02N";
      const nextMode = transport === "rawbt" ? "rawbt" : "system_print";
      printerPref.transportMode = nextMode;
      printerPref.pairedDevice = {
        name: cleanName,
        transport: nextMode,
        pairedAt: new Date().toISOString(),
      };
      savePrinterPref();
      const box = document.getElementById("classicPairBox");
      if (box) box.hidden = true;
      showToast(
        `Pairing ${cleanName} (${getTransportLabel(nextMode)}) disimpan.`,
      );
      renderAll();
      if (!document.getElementById("receiptModal").hidden) renderReceiptModal();
    }

    async function connectPrinterHardwareFlow() {
      if (printerPref.transportMode === "web_bluetooth") {
        await startBlePairing();
      } else if (printerPref.transportMode === "web_serial") {
        await startSerialPairing();
      } else {
        const box = document.getElementById("classicPairBox");
        if (box) box.hidden = false;
        if (activeView !== "printer") {
          document.getElementById("receiptModal").hidden = true;
          switchView("printer");
        }
      }
    }

    document
      .getElementById("printerTopbarPill")
      ?.addEventListener("click", () => switchView("printer"));
    document
      .getElementById("pairBleBtn")
      ?.addEventListener("click", startBlePairing);
    document
      .getElementById("pairSerialBtn")
      ?.addEventListener("click", startSerialPairing);
    document
      .getElementById("pairClassicToggleBtn")
      ?.addEventListener("click", () => {
        const box = document.getElementById("classicPairBox");
        if (box) box.hidden = !box.hidden;
      });
    document
      .getElementById("confirmClassicPairBtn")
      ?.addEventListener("click", () => {
        const nameVal = document.getElementById(
          "classicDeviceNameInput",
        )?.value;
        const modeVal = document.getElementById(
          "classicTransportChoice",
        )?.value;
        saveClassicPairing(nameVal, modeVal);
      });
    document
      .getElementById("reconnectPrinterBtn")
      ?.addEventListener("click", async () => {
        const pd = printerPref.pairedDevice;
        if (!pd) return;
        if (pd.transport === "web_bluetooth" || pd.transport === "web_serial") {
          const hw = window.StokkuThermalPrinter?.getHardwareStatus();
          if (pd.transport === "web_bluetooth" && !hw?.bleHasHandle) {
            await startBlePairing();
            return;
          }
          const r =
            await window.StokkuThermalPrinter?.autoReconnectPairedPrinter(pd, {
              timeoutMs: 2500,
            });
          if (r?.ok) {
            showToast(`Tersambung ulang ke ${r.name}.`);
            renderAll();
            if (!document.getElementById("receiptModal").hidden)
              await renderReceiptModal();
          } else if (pd.transport === "web_bluetooth") {
            await startBlePairing();
          } else {
            await startSerialPairing();
          }
        } else {
          showToast(
            `Pairing ${pd.name} aktif siap cetak (${getTransportLabel(pd.transport)}).`,
          );
        }
      });
    document
      .getElementById("unpairPrinterBtn")
      ?.addEventListener("click", async () => {
        await window.StokkuThermalPrinter?.disconnectPrinter();
        printerPref.pairedDevice = null;
        printerCheckPending = false;
        savePrinterPref();
        showToast("Pairing printer dilepas.");
        renderAll();
        if (!document.getElementById("receiptModal").hidden)
          await renderReceiptModal();
      });
    document
      .getElementById("modalPairBleBtn")
      ?.addEventListener("click", startBlePairing);
    document
      .getElementById("modalPairSerialBtn")
      ?.addEventListener("click", startSerialPairing);
    document
      .getElementById("modalGoPairingBtn")
      ?.addEventListener("click", () => {
        document.getElementById("receiptModal").hidden = true;
        switchView("printer");
        const box = document.getElementById("classicPairBox");
        if (box) box.hidden = false;
      });
    document
      .getElementById("modalBypassPairingBtn")
      ?.addEventListener("click", () => {
        printerPref.requirePairing = false;
        printerPref.transportMode = "system_print";
        savePrinterPref();
        renderAll();
        renderReceiptModal();
      });

    document
      .getElementById("pairedPrinterSelect")
      .addEventListener("change", (e) => {
        printerPref.printerName = e.target.value;
        savePrinterPref();
        renderAll();
      });
    document
      .getElementById("printerTransportSelect")
      ?.addEventListener("change", (e) => {
        printerPref.transportMode = e.target.value;
        savePrinterPref();
        renderPrinterView();
        if (!document.getElementById("receiptModal").hidden)
          renderReceiptModal();
      });
    document
      .getElementById("modalPrinterTransportSelect")
      ?.addEventListener("change", (e) => {
        printerPref.transportMode = e.target.value;
        savePrinterPref();
        renderPrinterView();
        renderReceiptModal();
      });
    document
      .getElementById("connectPrinterHardwareBtn")
      ?.addEventListener("click", connectPrinterHardwareFlow);
    document
      .getElementById("modalConnectPrinterBtn")
      ?.addEventListener("click", connectPrinterHardwareFlow);
    document.querySelectorAll("[data-device-paper]").forEach((b) => {
      b.addEventListener("click", () => {
        printerPref.paperWidth = Number(b.dataset.devicePaper);
        savePrinterPref();
        renderAll();
      });
    });
    document
      .getElementById("btPermissionToggle")
      .addEventListener("change", (e) => {
        printerPref.btPermissionGranted = e.target.checked;
        savePrinterPref();
        renderAll();
      });
    document
      .getElementById("requirePairingToggle")
      ?.addEventListener("change", (e) => {
        printerPref.requirePairing = e.target.checked;
        savePrinterPref();
        renderAll();
      });
    document
      .getElementById("testPrintBtn")
      .addEventListener("click", async () => {
        if (!printerPref.btPermissionGranted)
          return showToast("Izin BLUETOOTH_CONNECT belum diberikan.", "error");
        const testText = window.StokkuThermalPrinter
          ? window.StokkuThermalPrinter.buildTestPrintText(printerPref)
          : "TEST PRINT RPP02N";
        if (printerPref.transportMode === "system_print") {
          await openReceiptModal("test-rpp02n", false, "test");
          window.StokkuThermalPrinter?.printViaSystemDialog(
            printerPref.paperWidth,
          );
          showToast(
            `Pratinjau & uji cetak ${printerPref.paperWidth}mm dikirim untuk ${printerPref.printerName}.`,
          );
          return;
        }
        try {
          await window.StokkuThermalPrinter.printReceipt(testText, printerPref);
          showToast(
            `Cetak Uji ESC/POS (${printerPref.paperWidth}mm) dikirim ke ${printerPref.printerName} via ${getTransportLabel(printerPref.transportMode)}.`,
          );
        } catch (err) {
          showToast(err.message || "Gagal mencetak uji ke RPP02N.", "error");
        }
      });

    document.querySelectorAll("[data-modal-paper]").forEach((b) => {
      b.addEventListener("click", () => {
        printerPref.paperWidth = Number(b.dataset.modalPaper);
        savePrinterPref();
        renderReceiptModal();
      });
    });
    document
      .getElementById("printerFaultToggle")
      .addEventListener("change", () => {
        if (document.getElementById("printerFaultToggle").checked) {
          emitAnalytics("print_failed", {
            paper_width: printerPref.paperWidth,
          });
        }
        renderReceiptModal();
      });
    document.getElementById("retryPrintBtn").addEventListener("click", () => {
      printerPref.btPermissionGranted = true;
      document.getElementById("btPermissionToggle").checked = true;
      document.getElementById("printerFaultToggle").checked = false;
      savePrinterPref();
      renderReceiptModal();
    });
    document
      .getElementById("switchPrinterBtn")
      .addEventListener("click", () => {
        document.getElementById("printerFaultToggle").checked = false;
        document.getElementById("receiptModal").hidden = true;
        switchView("printer");
        const sel = document.getElementById("pairedPrinterSelect");
        if (sel && typeof sel.focus === "function") sel.focus();
        showToast(
          "Pilih perangkat printer thermal lain lalu simpan atau lakukan pairing.",
        );
      });
    document
      .getElementById("confirmPrintBtn")
      .addEventListener("click", async () => {
        const receiptText =
          document.getElementById("modalReceiptPre").textContent || "";
        const printStartMs = Date.now();
        try {
          if (window.StokkuThermalPrinter) {
            await window.StokkuThermalPrinter.printReceipt(
              receiptText,
              printerPref,
            );
          } else if (typeof window.print === "function") {
            window.print();
          }
          emitAnalytics("print_success", {
            duration_ms: Math.max(1, Date.now() - printStartMs),
            paper_width: printerPref.paperWidth,
          });
          showToast(
            `Nota ${printerPref.paperWidth}mm dikirim ke ${printerPref.printerName} (${getTransportLabel(printerPref.transportMode)}).`,
          );
          document.getElementById("receiptModal").hidden = true;
        } catch (err) {
          emitAnalytics("print_failed", {
            paper_width: printerPref.paperWidth,
          });
          showToast(
            err.message || "Gagal mencetak ke printer RPP02N.",
            "error",
          );
        }
      });
    document
      .getElementById("newSaleAfterReceiptBtn")
      .addEventListener("click", () => {
        document.getElementById("receiptModal").hidden = true;
        switchView(
          activeReceiptTarget.kind === "manual" ? "manual-sale" : "sales",
        );
      });

    document
      .getElementById("oldPasswordInput")
      ?.addEventListener("input", (e) => {
        e.target.value = e.target.value.replace(/\D/g, "");
      });
    document
      .getElementById("newPasswordInput")
      .addEventListener("input", (e) => {
        e.target.value = e.target.value.replace(/\D/g, "");
      });
    document.getElementById("unlockPinInput").addEventListener("input", (e) => {
      e.target.value = e.target.value.replace(/\D/g, "");
    });

    document
      .getElementById("changePasswordForm")
      .addEventListener("submit", async (e) => {
        e.preventDefault();
        const oldPassword = document.getElementById("oldPasswordInput").value;
        const newPassword = document
          .getElementById("newPasswordInput")
          .value.trim();
        if (!oldPassword) {
          showToast("Masukkan PIN saat ini.", "error");
          return;
        }
        if (!/^\d{4,}$/.test(newPassword)) {
          showToast(
            "PIN baru Sales wajib berupa angka minimal 4 digit (0-9).",
            "error",
          );
          return;
        }
        try {
          const res = await apiFetch("/api/auth/change-password", {
            method: "POST",
            body: JSON.stringify({ oldPassword, newPassword }),
          });
          accessToken = res.accessToken;
          if (res.refreshToken) refreshToken = res.refreshToken;
          saveSalesSession();
          await saveOfflinePinVerifier(currentStaffUser?.id, newPassword);
          document.getElementById("oldPasswordInput").value = "";
          document.getElementById("newPasswordInput").value = "";
          showToast("PIN baru berhasil disimpan & sesi lama dicabut.");
        } catch (err) {
          showToast(err.message, "error");
        }
      });

    document
      .getElementById("stockOutForm")
      ?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const errEl = document.getElementById("stockOutFormError");
        if (errEl) errEl.hidden = true;
        const sel = document.getElementById("stockOutProductSelect");
        const storeId = sel?.dataset?.storeId || activeWorkStoreId;
        const prodId = sel?.value;
        const qty = Number(document.getElementById("stockOutQtyInput")?.value);
        const jenis =
          document.getElementById("stockOutTypeSelect")?.value || "Pengambilan";
        const note =
          document.getElementById("stockOutNoteInput")?.value.trim() || "";
        if (!prodId || !Number.isInteger(qty) || qty <= 0) {
          if (errEl) {
            errEl.textContent = "Pilih produk dan masukkan jumlah bulat > 0.";
            errEl.hidden = false;
          }
          return;
        }
        const submitBtn = document.getElementById("submitStockOutBtn");
        if (submitBtn) submitBtn.disabled = true;
        try {
          await apiFetch("/api/stock-outs", {
            method: "POST",
            body: JSON.stringify({
              client_op_id: uuid("out"),
              toko_id: storeId,
              produk_id: prodId,
              qty,
              jenis_keluar: jenis,
              catatan: note || jenis,
              expected_versi: getStockVersion(storeId, prodId),
              waktu_kejadian: new Date().toISOString(),
            }),
          });
          document.getElementById("stockOutModal").hidden = true;
          showToast(`Stok keluar (${jenis}: ${qty} unit) berhasil dicatat.`);
          await syncFromServer();
        } catch (err) {
          if (errEl) {
            errEl.textContent = err.message || "Gagal mencatat stok keluar.";
            errEl.hidden = false;
          }
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
      });

    const lockNow = (reasonMsg = "") => {
      if (!currentStaffUser) return;
      persistLockState(true);
      document.getElementById("lockStaffName").textContent =
        currentStaffUser.nama || "Petugas";
      const descEl = document.getElementById("lockModalDesc");
      if (descEl) {
        const who = currentStaffUser.nama || "Petugas";
        const uname = currentStaffUser.username
          ? ` (@${currentStaffUser.username})`
          : "";
        descEl.textContent = reasonMsg
          ? `${reasonMsg} — ${who}${uname}`
          : `Aplikasi masih terbuka untuk ${who}${uname}. Masukkan PIN Anda untuk melanjutkan (tidak perlu login ulang).`;
      }
      const pinInp = document.getElementById("unlockPinInput");
      if (pinInp) pinInp.value = "";
      const lockErr = document.getElementById("unlockPinError");
      if (lockErr) lockErr.hidden = true;
      document.getElementById("screenLockModal").hidden = false;
      if (pinInp && typeof pinInp.focus === "function") pinInp.focus();
    };
    const resetInactivityTimer = () => {
      lastActivityAt = Date.now();
      if (inactivityTimer) clearTimeout(inactivityTimer);
      if (
        !currentStaffUser ||
        !document.getElementById("screenLockModal").hidden
      )
        return;
      inactivityTimer = setTimeout(() => lockNow(""), INACTIVITY_LOCK_MS);
    };
    const checkResumeLock = () => {
      if (!currentStaffUser) return;
      const lockModal = document.getElementById("screenLockModal");
      if (!lockModal || !lockModal.hidden) return;
      if (Date.now() - lastActivityAt >= INACTIVITY_LOCK_MS) {
        lockNow(
          "Aplikasi tidak aktif melebihi batas waktu. Masukkan PIN untuk membuka layar.",
        );
      }
    };
    lockNowFn = lockNow;
    resetInactivityTimerFn = resetInactivityTimer;
    ["pointerdown", "keydown", "touchstart", "scroll"].forEach((evt) => {
      document.addEventListener(evt, resetInactivityTimer, { passive: true });
    });
    document.addEventListener?.("visibilitychange", () => {
      if (!document.hidden) checkResumeLock();
    });
    window.addEventListener?.("focus", checkResumeLock);
    window.addEventListener?.("pageshow", checkResumeLock);
    document
      .getElementById("lockScreenBtn")
      .addEventListener("click", () => lockNow(""));
    document
      .getElementById("lockScreenBtn2")
      .addEventListener("click", () => lockNow(""));
    document
      .getElementById("lockSwitchAccountBtn")
      ?.addEventListener("click", logoutSales);
    document
      .getElementById("unlockForm")
      .addEventListener("submit", async (e) => {
        e.preventDefault();
        const pin = document.getElementById("unlockPinInput").value.trim();
        const errEl = document.getElementById("unlockPinError");
        if (errEl) errEl.hidden = true;
        if (!/^\d{4,}$/.test(pin)) {
          if (errEl) {
            errEl.textContent = "Masukkan PIN minimal 4 digit angka (0-9).";
            errEl.hidden = false;
          }
          return;
        }
        if (isBrowserOnline()) {
          const expMs = getTokenExpMs(accessToken);
          const tokenMissingOrExpired =
            !accessToken || (expMs > 0 && Date.now() >= expMs);
          if (!tokenMissingOrExpired) {
            try {
              await apiFetch("/api/auth/verify-pin", {
                method: "POST",
                body: JSON.stringify({ pin }),
              });
              await saveOfflinePinVerifier(currentStaffUser?.id, pin);
            } catch (err) {
              const isTokenError =
                err.status === 401 &&
                /token|kedaluwarsa|otentikasi/i.test(err.message || "");
              if (!isTokenError) {
                if (err.status === 403) {
                  showSalesAuthGate(
                    err.message || "Akun dinonaktifkan oleh Admin.",
                  );
                  return;
                }
                if (errEl) {
                  errEl.textContent = err.message || "PIN salah.";
                  errEl.hidden = false;
                }
                return;
              }
              accessToken = null;
            }
          }
          if (!accessToken) {
            if (!currentStaffUser?.username) {
              showSalesAuthGate("Sesi tidak ditemukan. Silakan masuk kembali.");
              return;
            }
            try {
              const reauth = await apiFetch("/api/auth/sales-login", {
                method: "POST",
                body: JSON.stringify({
                  username: currentStaffUser.username,
                  password: pin,
                }),
              });
              accessToken = reauth.accessToken;
              refreshToken = reauth.refreshToken;
              currentStaffUser = reauth.user;
              saveSalesSession();
              await saveOfflinePinVerifier(reauth.user.id, pin);
              connectSse();
              await syncFromServer();
            } catch (err) {
              if (err.status === 403) {
                showSalesAuthGate(
                  err.message || "Akun dinonaktifkan oleh Admin.",
                );
                return;
              }
              if (errEl) {
                errEl.textContent = err.message || "PIN Sales salah.";
                errEl.hidden = false;
              }
              return;
            }
          }
        } else {
          let storedVerifier = "";
          try {
            storedVerifier = sessionStorage.getItem(PIN_VERIFIER_KEY) || "";
          } catch (_) {}
          const candidateVerifier = await hashOfflinePin(
            currentStaffUser?.id,
            pin,
          );
          if (!storedVerifier || candidateVerifier !== storedVerifier) {
            if (errEl) {
              errEl.textContent = storedVerifier
                ? "PIN Sales salah."
                : "Sambungkan internet untuk verifikasi PIN offline pertama kali.";
              errEl.hidden = false;
            }
            return;
          }
        }
        persistLockState(false);
        document.getElementById("screenLockModal").hidden = true;
        resetInactivityTimer();
        showToast("Layar dibuka kembali.");
      });

    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.getElementById(btn.dataset.closeModal).hidden = true;
      });
    });
    window.StokkuThermalPrinter?.onHardwareStatusChange?.((ev) => {
      if (ev?.type === "ble_connected" && ev.deviceName) {
        printerPref.pairedDevice = {
          id: ev.deviceId || printerPref.pairedDevice?.id || null,
          name: ev.deviceName,
          transport: "web_bluetooth",
          pairedAt:
            printerPref.pairedDevice?.pairedAt || new Date().toISOString(),
        };
        savePrinterPref();
      } else if (ev?.type === "serial_connected" && ev.deviceName) {
        printerPref.pairedDevice = {
          name: ev.deviceName,
          vendorId: ev.vendorId || null,
          productId: ev.productId || null,
          baudRate: ev.baudRate || 9600,
          transport: "web_serial",
          pairedAt:
            printerPref.pairedDevice?.pairedAt || new Date().toISOString(),
        };
        savePrinterPref();
      }
      renderChrome();
      if (currentStaffUser) renderAll();
      if (!document.getElementById("receiptModal").hidden) renderReceiptModal();
      if (ev?.type === "ble_disconnected") {
        showToast("Koneksi Bluetooth BLE ke printer terputus.", "error");
      } else if (ev?.type === "serial_disconnected") {
        showToast("Koneksi kabel USB Serial printer terputus.", "error");
      }
    });
  }

  function renderAll() {
    if (!currentStaffUser) return;
    renderChrome();
    renderHomeView();
    renderSalesView();
    renderManualSaleView();
    renderStoresView();
    renderMyHistoryView();
    renderPrinterView();
  }

  async function boot() {
    bindEvents();
    if (printerPref.pairedDevice) {
      window.StokkuThermalPrinter?.autoReconnectPairedPrinter(
        printerPref.pairedDevice,
      ).then((r) => {
        printerCheckPending = false;
        const t = printerPref.pairedDevice?.transport;
        if (
          !r?.ok &&
          !r?.deviceAuthorized &&
          (t === "web_bluetooth" || t === "web_serial")
        ) {
          printerPref.pairedDevice = null;
          savePrinterPref();
        }
        renderChrome();
        if (currentStaffUser) renderAll();
        if (!document.getElementById("receiptModal").hidden)
          renderReceiptModal();
      });
    }
    const saved = loadSalesSession();
    if (saved?.user) {
      accessToken = saved.accessToken || null;
      refreshToken = saved.refreshToken || null;
      currentStaffUser = saved.user;
      if (!accessToken) {
        lockSessionForPinReauth(
          "Aplikasi masih terbuka. Masukkan PIN Anda untuk melanjutkan tanpa login ulang.",
        );
      } else if (!isBrowserOnline()) {
        showSalesDashboardShell();
        renderAll();
      } else {
        try {
          const me = await apiFetch("/api/auth/me");
          currentStaffUser = me.user;
          saveSalesSession();
          showSalesDashboardShell();
          connectSse();
          await syncFromServer();
        } catch (err1) {
          if (err1?.status === 403) {
            showSalesAuthGate(
              err1.message || "Akun dinonaktifkan atau dicabut oleh Admin.",
            );
          } else if (err1?.status === 401 && refreshToken) {
            try {
              const ref = await apiFetch("/api/auth/refresh", {
                method: "POST",
                body: JSON.stringify({ refreshToken }),
              });
              accessToken = ref.accessToken;
              refreshToken = ref.refreshToken;
              currentStaffUser = ref.user;
              saveSalesSession();
              showSalesDashboardShell();
              connectSse();
              await syncFromServer();
            } catch (err2) {
              if (err2?.status === 403) {
                showSalesAuthGate(
                  err2.message || "Akun dinonaktifkan oleh Admin.",
                );
              } else if (err2?.status === 401) {
                lockSessionForPinReauth(
                  "Sesi berakhir sementara. Masukkan PIN Anda untuk melanjutkan tanpa login ulang.",
                );
              } else {
                showSalesDashboardShell();
                renderAll();
              }
            }
          } else if (err1?.status === 401) {
            lockSessionForPinReauth(
              "Sesi berakhir sementara. Masukkan PIN Anda untuk melanjutkan tanpa login ulang.",
            );
          } else {
            // Network/offline error: keep cached workspace open instead of kicking back to full login
            showSalesDashboardShell();
            renderAll();
          }
        }
      }
    } else {
      showSalesAuthGate("");
    }

    // Real-time token keep-alive & polling fallback every 30 seconds
    setInterval(async () => {
      if (!currentStaffUser || !isBrowserOnline()) return;
      const exp = getTokenExpMs(accessToken);
      if (
        refreshToken &&
        (!accessToken || (exp > 0 && Date.now() >= exp - 120000))
      ) {
        await refreshSalesSession();
      }
      if (accessToken && (!sseSource || sseSource.readyState === 2)) {
        connectSse();
        pollStocksFallback();
      }
    }, 30000);
  }

  boot();
})();
