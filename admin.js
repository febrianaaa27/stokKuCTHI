/* ==========================================================================
   StokKu Admin Control Center — API-Connected Frontend Logic
   Connects to /api/* routes with SSE real-time push & RBAC 403 enforcement
   ========================================================================== */

(function () {
  "use strict";

  const FALLBACK_STORAGE_KEY = "stokku_dashboard_state_v1";
  const ADMIN_SESSION_KEY = "stokku_admin_session_v1";
  const ADMIN_SCREEN_LOCK_KEY = "stokku_admin_screen_locked_v1";
  const ADMIN_VERIFIER_KEY = "stokku_admin_verifier_v1";
  const ADMIN_INACTIVITY_LOCK_MS = 10 * 60 * 1000;

  const isBrowserOnline = () =>
    typeof navigator === "undefined" || navigator.onLine !== false;

  let state = {
    paperWidth: 58,
    lastSyncAt: new Date().toISOString(),
    metrics: null,
    settings: {
      businessName: "CV.CLINIC TANAMAN HORTIKULTURA INDONESIA",
      businessAddress:
        "Perum Pajarakan Land Blok M, No 23, Desa Sukokerto Kec, Pajarakan, Kab, Probolinggo, 67281",
      businessPhone: "0812-0000-0000",
      footerLine1: "Terima kasih",
      footerLine2: "Simpan nota sebagai bukti",
      defaultPaperWidth: 58,
    },
    users: [],
    regions: [],
    stores: [],
    products: [],
    stocks: {},
    transactions: [],
    manualSales: [],
    mutations: [],
    offlineQueue: [],
    auditLogs: [],
    storeMonthlyProductSales: null,
    storeAllTimeProductSales: null,
  };

  let accessToken = null;
  let refreshToken = null;
  let refreshPromise = null;
  let currentAdminUser = null;
  let apiAvailable = true;
  let sseSource = null;
  let activeView = "overview";
  let activeReceiptTarget = {
    kind: "tx",
    id: null,
    isCopy: true,
    isRecommended: false,
  };
  let pendingRestockDraft = null;
  let activeDetailStoreId = null;
  let activeVerifyDeposit = null;
  let activeWithdrawStoreId = null;
  let withdrawDeleteMode = false;
  let restockLowStockOnly = false;
  let inactivityTimer = null;
  let lastActivityAt = Date.now();
  let lastNotifiedLowStockSig = "";
  const LOW_STOCK_NOTIFY_MAX = 2;

  function utf8Bytes(input) {
    const str = String(input || "");
    if (typeof TextEncoder !== "undefined") {
      return Array.from(new TextEncoder().encode(str));
    }
    const out = [];
    for (let i = 0; i < str.length; i += 1) {
      out.push(str.charCodeAt(i) & 0xff);
    }
    return out;
  }

  function sha256Hex(input) {
    const bytes = utf8Bytes(input);
    const rightRotate = (value, amount) =>
      (value >>> amount) | (value << (32 - amount));
    const maxWord = 0x100000000;
    const strBitLen = bytes.length * 8;
    const hash = [
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
      0x1f83d9ab, 0x5be0cd19,
    ];
    const k = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
      0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
      0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
      0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
      0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
      0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
      0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
      0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
      0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    const bitLenHi = Math.floor(strBitLen / maxWord);
    const bitLenLo = strBitLen >>> 0;
    for (let i = 24; i >= 0; i -= 8) bytes.push((bitLenHi >>> i) & 0xff);
    for (let i = 24; i >= 0; i -= 8) bytes.push((bitLenLo >>> i) & 0xff);
    const w = new Array(64);
    for (let offset = 0; offset < bytes.length; offset += 64) {
      for (let i = 0; i < 16; i += 1) {
        const j = offset + i * 4;
        w[i] =
          ((bytes[j] << 24) |
            (bytes[j + 1] << 16) |
            (bytes[j + 2] << 8) |
            bytes[j + 3]) >>>
          0;
      }
      for (let i = 16; i < 64; i += 1) {
        const s0 =
          rightRotate(w[i - 15], 7) ^
          rightRotate(w[i - 15], 18) ^
          (w[i - 15] >>> 3);
        const s1 =
          rightRotate(w[i - 2], 17) ^
          rightRotate(w[i - 2], 19) ^
          (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let [a, b, c, d, e, f, g, h] = hash;
      for (let i = 0; i < 64; i += 1) {
        const S1 = rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25);
        const ch = (e & f) ^ (~e & g);
        const temp1 = (h + S1 + ch + k[i] + w[i]) >>> 0;
        const S0 = rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) >>> 0;
        h = g;
        g = f;
        f = e;
        e = (d + temp1) >>> 0;
        d = c;
        c = b;
        b = a;
        a = (temp1 + temp2) >>> 0;
      }
      hash[0] = (hash[0] + a) >>> 0;
      hash[1] = (hash[1] + b) >>> 0;
      hash[2] = (hash[2] + c) >>> 0;
      hash[3] = (hash[3] + d) >>> 0;
      hash[4] = (hash[4] + e) >>> 0;
      hash[5] = (hash[5] + f) >>> 0;
      hash[6] = (hash[6] + g) >>> 0;
      hash[7] = (hash[7] + h) >>> 0;
    }
    return hash.map((v) => v.toString(16).padStart(8, "0")).join("");
  }

  function saveAdminVerifier(username, secret) {
    try {
      const cleanUser = String(username || "")
        .trim()
        .toLowerCase();
      if (!cleanUser || !secret) return;
      const salt =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      let digest = `${salt}:${cleanUser}:${secret}`;
      for (let i = 0; i < 200; i += 1) {
        digest = sha256Hex(`${salt}:${i}:${digest}`);
      }
      sessionStorage.setItem(
        ADMIN_VERIFIER_KEY,
        JSON.stringify({ u: cleanUser, s: salt, d: digest }),
      );
    } catch (_) {}
  }

  function clearAdminVerifier() {
    try {
      sessionStorage.removeItem(ADMIN_VERIFIER_KEY);
    } catch (_) {}
  }

  function verifyAdminVerifier(username, secret) {
    try {
      const raw = sessionStorage.getItem(ADMIN_VERIFIER_KEY);
      if (!raw) return { hasVerifier: false, valid: false };
      const parsed = JSON.parse(raw);
      const cleanUser = String(username || "")
        .trim()
        .toLowerCase();
      if (!parsed?.s || !parsed?.d || parsed.u !== cleanUser) {
        return { hasVerifier: false, valid: false };
      }
      let digest = `${parsed.s}:${cleanUser}:${secret}`;
      for (let i = 0; i < 200; i += 1) {
        digest = sha256Hex(`${parsed.s}:${i}:${digest}`);
      }
      return { hasVerifier: true, valid: digest === parsed.d };
    } catch (_) {
      return { hasVerifier: false, valid: false };
    }
  }

  function isAdminScreenLocked() {
    try {
      return sessionStorage.getItem(ADMIN_SCREEN_LOCK_KEY) === "1";
    } catch (_) {
      return false;
    }
  }

  function setAdminScreenLocked(locked) {
    try {
      if (locked) sessionStorage.setItem(ADMIN_SCREEN_LOCK_KEY, "1");
      else sessionStorage.removeItem(ADMIN_SCREEN_LOCK_KEY);
    } catch (_) {}
  }

  function stopAdminInactivity() {
    if (inactivityTimer) {
      clearTimeout(inactivityTimer);
      inactivityTimer = null;
    }
  }

  function saveAdminSession() {
    try {
      if (currentAdminUser?.peran === "admin") {
        sessionStorage.setItem(
          ADMIN_SESSION_KEY,
          JSON.stringify({
            accessToken: accessToken || null,
            refreshToken: refreshToken || null,
            user: currentAdminUser,
          }),
        );
      } else {
        sessionStorage.removeItem(ADMIN_SESSION_KEY);
      }
    } catch (_) {}
  }

  function loadAdminSession() {
    try {
      const raw = sessionStorage.getItem(ADMIN_SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function resetAdminInactivity() {
    stopAdminInactivity();
    lastActivityAt = Date.now();
    if (!currentAdminUser || currentAdminUser.peran !== "admin") return;
    const shell = document.getElementById("adminShell");
    const lockModal = document.getElementById("adminLockModal");
    if ((shell && shell.hidden) || (lockModal && !lockModal.hidden)) return;
    inactivityTimer = setTimeout(() => {
      lockAdminSessionForReauth(
        "Layar Admin terkunci otomatis karena tidak ada aktivitas.",
      );
    }, ADMIN_INACTIVITY_LOCK_MS);
  }

  function lockAdminSessionForReauth(reasonMsg = "", options = {}) {
    if (!currentAdminUser || currentAdminUser.peran !== "admin") {
      showAdminLoginGate(reasonMsg);
      return;
    }
    if (options.clearTokens) {
      if (sseSource) {
        sseSource.close();
        sseSource = null;
      }
      accessToken = null;
      refreshToken = null;
      refreshPromise = null;
    }
    saveAdminSession();
    setAdminScreenLocked(true);
    stopAdminInactivity();
    showAdminDashboardShell();

    const lockModal = document.getElementById("adminLockModal");
    if (!lockModal) {
      showAdminLoginGate(reasonMsg);
      return;
    }
    const descEl = document.getElementById("adminLockModalDesc");
    if (descEl) {
      descEl.textContent = "";
      const prefix =
        reasonMsg || "Masukkan kembali Password Admin untuk membuka sesi ";
      descEl.appendChild(
        document.createTextNode(
          reasonMsg
            ? `${reasonMsg} Masukkan kembali Password Admin untuk sesi `
            : prefix,
        ),
      );
      const strong = document.createElement("strong");
      strong.id = "adminLockUserLabel";
      strong.textContent = `${currentAdminUser.nama || "Admin"} (@${currentAdminUser.username})`;
      descEl.appendChild(strong);
      descEl.appendChild(document.createTextNode(" tanpa perlu login ulang."));
    }
    const pwEl = document.getElementById("adminUnlockPassword");
    if (pwEl) pwEl.value = "";
    const errEl = document.getElementById("adminUnlockError");
    if (errEl) {
      errEl.textContent = "";
      errEl.hidden = true;
    }
    lockModal.hidden = false;
    if (pwEl && typeof pwEl.focus === "function") pwEl.focus();
  }

  function checkAdminResumeLock() {
    if (!currentAdminUser || currentAdminUser.peran !== "admin") return;
    const shell = document.getElementById("adminShell");
    if (shell && shell.hidden) return;
    const lockModal = document.getElementById("adminLockModal");
    if (isAdminScreenLocked()) {
      if (lockModal && lockModal.hidden) {
        lockAdminSessionForReauth(
          "Layar Admin masih terkunci. Masukkan Password Admin untuk melanjutkan.",
        );
      }
      return;
    }
    if (Date.now() - lastActivityAt >= ADMIN_INACTIVITY_LOCK_MS) {
      lockAdminSessionForReauth(
        "Layar Admin terkunci otomatis setelah perangkat tidak aktif.",
      );
      return;
    }
    resetAdminInactivity();
  }

  function showAdminLoginGate(message = "") {
    if (sseSource) {
      sseSource.close();
      sseSource = null;
    }
    stopAdminInactivity();
    setAdminScreenLocked(false);
    clearAdminVerifier();
    accessToken = null;
    refreshToken = null;
    refreshPromise = null;
    currentAdminUser = null;
    lastNotifiedLowStockSig = "";
    saveAdminSession();
    try {
      localStorage.removeItem(FALLBACK_STORAGE_KEY);
    } catch (_) {}
    state.metrics = null;
    state.offlineQueue = [];
    state.users = [];
    state.auditLogs = [];
    state.storeMonthlyProductSales = null;
    state.storeAllTimeProductSales = null;
    [
      "storeModal",
      "productModal",
      "userModal",
      "storeDetailModal",
      "withdrawStockModal",
      "adminSaleModal",
      "restockConfirmModal",
      "verifyDepositModal",
      "receiptModal",
      "adminLockModal",
    ].forEach((id) => {
      const m = document.getElementById(id);
      if (m) m.hidden = true;
    });
    document.getElementById("adminShell").hidden = true;
    document.getElementById("adminLoginScreen").hidden = false;
    setAdminLoginErrorState(message);
    const uInp = document.getElementById("adminLoginUsername");
    if (uInp) uInp.focus();
  }

  function showAdminDashboardShell() {
    document.getElementById("adminLoginScreen").hidden = true;
    document.getElementById("adminShell").hidden = false;
    document.getElementById("adminLoginError").hidden = true;
    if (!isAdminScreenLocked()) {
      const lockModal = document.getElementById("adminLockModal");
      if (lockModal) lockModal.hidden = true;
      resetAdminInactivity();
    }
  }

  // --------------------------------------------------------------------------
  // 1. API Client & SSE Push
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

  async function refreshAdminSession() {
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
        if (
          !res.ok ||
          !data.accessToken ||
          data.user?.peran !== "admin" ||
          !data.user?.aktif
        ) {
          const err = new Error(data.error || "Sesi Admin berakhir.");
          err.status = res.status;
          throw err;
        }
        accessToken = data.accessToken;
        refreshToken = data.refreshToken || refreshToken;
        currentAdminUser = data.user;
        saveAdminSession();
        connectSse();
        return true;
      } catch (err) {
        if (err?.status === 403) {
          showAdminLoginGate(
            err.message || "Sesi Admin dicabut: akun dinonaktifkan.",
          );
        } else if (err?.status === 401) {
          lockAdminSessionForReauth("Sesi token berakhir.", {
            clearTokens: true,
          });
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
        await refreshAdminSession();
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
      const refreshed = await refreshAdminSession();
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

  function setAdminLoginErrorState(message = "", invalidField = null) {
    const errEl = document.getElementById("adminLoginError");
    const uField = document.getElementById("adminUsernameField");
    const pField = document.getElementById("adminPasswordField");
    const uInp = document.getElementById("adminLoginUsername");
    const pInp = document.getElementById("adminLoginPassword");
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
    const invP =
      hasErr && (invalidField === "password" || invalidField === "both");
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

  async function loginAdminWithCredentials(username, password) {
    const cleanUser = String(username || "").trim();
    setAdminLoginErrorState("");
    if (!cleanUser) {
      setAdminLoginErrorState("Username admin wajib diisi.", "username");
      document.getElementById("adminLoginUsername")?.focus?.();
      return;
    }
    if (!password) {
      setAdminLoginErrorState("Password admin wajib diisi.", "password");
      document.getElementById("adminLoginPassword")?.focus?.();
      return;
    }
    try {
      const res = await apiFetch("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ username: cleanUser, password }),
      });
      if (res.user?.peran !== "admin") {
        // Trigger server audit trail & reject non-admin role from Admin dashboard
        try {
          await fetch("/api/admin/metrics", {
            headers: { Authorization: `Bearer ${res.accessToken}` },
          });
        } catch (_) {}
        setAdminLoginErrorState(
          "403 Forbidden: Akun ini ber-peran User (Staf/Sales). Dashboard Admin hanya untuk akun Admin.",
          "username",
        );
        return;
      }
      accessToken = res.accessToken;
      refreshToken = res.refreshToken;
      currentAdminUser = res.user;
      setAdminScreenLocked(false);
      saveAdminVerifier(res.user.username, password);
      saveAdminSession();
      document.getElementById("adminLoginPassword").value = "";
      setAdminLoginErrorState("");
      showAdminDashboardShell();
      connectSse();
      await syncFromServer();
      showToast(
        `Login Admin berhasil: ${res.user.nama} (@${res.user.username}).`,
      );
    } catch (err) {
      setAdminLoginErrorState(
        err.message || "Gagal masuk ke Dashboard Admin.",
        "both",
      );
    }
  }

  async function logoutAdmin() {
    const prevRefresh = refreshToken;
    if (prevRefresh && isBrowserOnline()) {
      try {
        await apiFetch("/api/auth/logout", {
          method: "POST",
          body: JSON.stringify({ refreshToken: prevRefresh }),
        });
      } catch (_) {}
    }
    showAdminLoginGate("");
  }

  async function syncFromServer() {
    if (
      !isBrowserOnline() ||
      !accessToken ||
      currentAdminUser?.peran !== "admin"
    )
      return;
    try {
      const [snap, metrics] = await Promise.all([
        apiFetch("/api/bootstrap"),
        apiFetch("/api/admin/metrics").catch(() => null),
      ]);
      if (snap.user?.peran !== "admin") {
        showAdminLoginGate("403 Forbidden: Akses Admin diperlukan.");
        return;
      }
      currentAdminUser = snap.user;
      saveAdminSession();
      state.metrics = metrics;
      state.settings = snap.settings || state.settings;
      state.paperWidth = snap.settings?.defaultPaperWidth || state.paperWidth;
      state.users = snap.users || [];
      state.regions = snap.regions || [];
      state.stores = snap.stores || [];
      state.products = snap.products || [];
      state.stocks = snap.stocks || {};
      state.transactions = snap.transactions || [];
      state.manualSales = snap.manualSales || [];
      state.mutations = snap.mutations || [];
      state.offlineQueue = snap.offlineQueue || [];
      state.auditLogs = snap.auditLogs || [];
      state.storeMonthlyProductSales = snap.storeMonthlyProductSales || null;
      state.storeAllTimeProductSales = snap.storeAllTimeProductSales || null;
      state.lastSyncAt = snap.serverTime || new Date().toISOString();
      apiAvailable = true;
      localStorage.setItem(FALLBACK_STORAGE_KEY, JSON.stringify(state));
      renderAll();
      maybeNotifyLowStock();
    } catch (err) {
      if (err.status === 403) {
        showAdminLoginGate(err.message || "Akses Admin dicabut.");
      } else if (err.status === 401) {
        lockAdminSessionForReauth("Sesi token berakhir.", {
          clearTokens: true,
        });
      } else if (err.status === 404) {
        apiAvailable = false;
        showToast(
          "API belum tersedia di port ini — restart node server.js untuk mode API penuh.",
          "warning",
        );
      }
    }
  }

  function connectSse() {
    if (sseSource) {
      sseSource.close();
      sseSource = null;
    }
    if (
      !accessToken ||
      !isBrowserOnline() ||
      !apiAvailable ||
      typeof EventSource !== "function"
    )
      return;
    sseSource = new EventSource(
      `/api/events?token=${encodeURIComponent(accessToken)}`,
    );
    sseSource.addEventListener("open", () => renderChrome());
    sseSource.addEventListener("error", () => renderChrome());
    const refreshHandler = () => {
      if (isBrowserOnline() && currentAdminUser?.peran === "admin")
        syncFromServer();
    };
    [
      "stock_updated",
      "store_updated",
      "product_updated",
      "settings_updated",
      "manual_sale_created",
      "deposit_verified",
      "conflict_detected",
      "conflict_reconciled",
      "demo_reset",
    ].forEach((ev) => {
      sseSource.addEventListener(ev, refreshHandler);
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

  function formatDateTime(iso, zonaWaktu = "WIB") {
    const base = new Date(iso);
    if (Number.isNaN(base.getTime())) return "-";
    const tzHours = zonaWaktu === "WIT" ? 9 : zonaWaktu === "WITA" ? 8 : 7;
    const d = new Date(base.getTime() + tzHours * 3600000);
    const pad = (x) => String(x).padStart(2, "0");
    return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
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
  const getProduct = (id) => state.products.find((p) => p.id === id);
  const getRegionName = (id) =>
    state.regions.find((r) => r.id === id)?.nama || "-";
  const getAvailableStoreRegions = ({ activeStoresOnly = false } = {}) => {
    const src = activeStoresOnly
      ? state.stores.filter((s) => s.aktif)
      : state.stores;
    const usedIds = new Set(src.map((s) => s.wilayah_id).filter(Boolean));
    return state.regions.filter((r) => usedIds.has(r.id));
  };
  const getStock = (storeId, productId) =>
    state.stocks[storeId]?.[productId]?.jumlah ?? 0;

  function getStoreTotalStock(storeId) {
    return Object.values(state.stocks[storeId] || {}).reduce(
      (sum, e) => sum + (e.jumlah || 0),
      0,
    );
  }

  function getStoreStockValue(storeId) {
    return state.products.reduce(
      (sum, p) => sum + getStock(storeId, p.id) * p.harga_jual,
      0,
    );
  }

  function getProductNationalStock(productId) {
    return state.stores.reduce((sum, s) => sum + getStock(s.id, productId), 0);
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

  function requireOnline(actionLabel) {
    if (isBrowserOnline()) return true;
    showToast(
      `Koneksi internet terputus: ${actionLabel} memerlukan koneksi aktif.`,
      "warning",
    );
    return false;
  }

  // --------------------------------------------------------------------------
  // 3. Navigation & Chrome
  // --------------------------------------------------------------------------
  const VIEW_META = {
    overview: [
      "Ringkasan Eksekutif Admin",
      "Kontrol sumber kebenaran stok, metrik pilot & keamanan server-side",
    ],
    stores: [
      "Manajemen Toko",
      "Tambah/edit/nonaktifkan toko dan kategorikan wilayahnya secara manual",
    ],
    restock: [
      "Manajemen Stok Masuk",
      "Input restock atomik khusus Admin & riwayat batch append-only",
    ],
    products: [
      "Master Produk & Harga",
      "Pengaturan kode SKU, satuan, harga jual tunggal & status aktif",
    ],
    users: [
      "Manajemen Akun & RBAC",
      "Kontrol akun User & Admin, reset password, dan pencabutan sesi instan",
    ],
    transactions: [
      "Transaksi & Tagihan Setoran",
      "Pantau transaksi lintas toko & cetak ulang nota SALINAN",
    ],
    audit: [
      "Mutasi Stok & Audit Integritas",
      "Buku besar mutasi stok yang sederhana & akurat beserta verifikasi saldo",
    ],
    settings: [
      "Profil Usaha & Header Nota",
      "Konfigurasi header usaha global, catatan kaki nota & lebar kertas default",
    ],
  };

  const VIEW_GROUPS = {
    overview: {
      label: "Operasional & Master",
      items: ["overview", "stores", "restock", "products"],
    },
    stores: {
      label: "Operasional & Master",
      items: ["overview", "stores", "restock", "products"],
    },
    restock: {
      label: "Operasional & Master",
      items: ["overview", "stores", "restock", "products"],
    },
    products: {
      label: "Operasional & Master",
      items: ["overview", "stores", "restock", "products"],
    },
    users: {
      label: "Kontrol & Audit",
      items: ["users", "transactions", "audit", "settings"],
    },
    transactions: {
      label: "Kontrol & Audit",
      items: ["users", "transactions", "audit", "settings"],
    },
    audit: {
      label: "Kontrol & Audit",
      items: ["users", "transactions", "audit", "settings"],
    },
    settings: {
      label: "Kontrol & Audit",
      items: ["users", "transactions", "audit", "settings"],
    },
  };

  function renderTopbarBreadcrumb() {
    const nav = document.getElementById("adminBreadcrumbNav");
    if (!nav || !window.StokkuBreadcrumb) return;
    const [title] = VIEW_META[activeView] || ["Admin Dashboard", ""];
    const group = VIEW_GROUPS[activeView] || VIEW_GROUPS.overview;
    const groupMenuItems = group.items.map((v) => ({
      label: (VIEW_META[v] && VIEW_META[v][0]) || v,
      active: v === activeView,
      onSelect: () => switchView(v),
    }));

    const restockStoreId =
      activeView === "restock"
        ? document.getElementById("restockStore")?.value || ""
        : "";
    const restockStore = restockStoreId ? getStore(restockStoreId) : null;
    const hasStoreTrail = Boolean(restockStore);

    const items = [
      {
        id: "breadcrumbHomeBtn",
        label: "StokKu Admin",
        onClick: () => switchView("overview"),
      },
      {
        label: group.label,
        menuLabel: group.label,
        menuItems: groupMenuItems,
      },
      hasStoreTrail
        ? { label: title, onClick: () => switchView("restock") }
        : { id: "breadcrumbCurrentPage", label: title, current: true },
    ];
    if (hasStoreTrail) {
      items.push({
        id: "breadcrumbCurrentPage",
        label: restockStore.nama,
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
      ellipsisMenuLabel: "Navigasi Admin",
    });
  }

  function switchView(viewName) {
    activeView = viewName;
    document.querySelectorAll(".admin-view").forEach((el) => {
      el.classList.toggle("is-active", el.id === `view-${viewName}`);
    });
    document.querySelectorAll("#adminNav .nav-item").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.view === viewName);
    });
    const [title, sub] = VIEW_META[viewName] || ["Admin Dashboard", ""];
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
    const shell = document.getElementById("adminShell");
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

  function getAdminAlertSummary() {
    const activeStores = (state.stores || []).filter((s) => s.aktif);
    const activeProds = (state.products || []).filter((p) => p.aktif);
    const lowStockItems = [];
    activeStores.forEach((s) => {
      activeProds.forEach((p) => {
        const qty = getStock(s.id, p.id);
        if (qty > 0 && qty <= LOW_STOCK_NOTIFY_MAX) {
          lowStockItems.push({ store: s, product: p, qty });
        }
      });
    });
    const lowStockCount = lowStockItems.length;
    const pendingConflicts = (state.offlineQueue || []).filter(
      (q) => q.status === "konflik_stok",
    ).length;
    const pendingDeposits =
      (state.transactions || []).filter(
        (t) => t.status !== "konflik_stok" && !t.setoran_diterima,
      ).length +
      (state.manualSales || []).filter((m) => !m.setoran_diterima).length;
    return {
      lowStockCount,
      lowStockItems,
      pendingConflicts,
      pendingDeposits,
      total: lowStockCount + pendingConflicts + pendingDeposits,
    };
  }

  function formatAdminLowStockPreview(lowStockItems = []) {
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
    if (!currentAdminUser || currentAdminUser.peran !== "admin") return;
    const lockModal = document.getElementById("adminLockModal");
    if (lockModal && !lockModal.hidden) return;
    const { lowStockItems } = getAdminAlertSummary();
    if (!lowStockItems.length) {
      lastNotifiedLowStockSig = "";
      return;
    }
    const sig = lowStockItems
      .map((i) => `${i.store.id}:${i.product.id}=${i.qty}`)
      .join("|");
    if (sig === lastNotifiedLowStockSig) return;
    lastNotifiedLowStockSig = sig;
    showToast(formatAdminLowStockPreview(lowStockItems), "warning", {
      title: `Stok di Toko Tinggal ≤ ${LOW_STOCK_NOTIFY_MAX}`,
      actionProps: {
        children: "Restock",
        onClick: () => switchView("restock"),
      },
    });
  }

  function formatAdminLowStockPreview(lowStockItems = []) {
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
    if (!currentAdminUser || currentAdminUser.peran !== "admin") return;
    const lockModal = document.getElementById("adminLockModal");
    if (lockModal && !lockModal.hidden) return;
    const { lowStockItems } = getAdminAlertSummary();
    if (!lowStockItems.length) {
      lastNotifiedLowStockSig = "";
      return;
    }
    const sig = lowStockItems
      .map((i) => `${i.store.id}:${i.product.id}=${i.qty}`)
      .join("|");
    if (sig === lastNotifiedLowStockSig) return;
    lastNotifiedLowStockSig = sig;
    showToast(formatAdminLowStockPreview(lowStockItems), "warning", {
      title: `Stok di Toko Tinggal ≤ ${LOW_STOCK_NOTIFY_MAX}`,
      actionProps: {
        children: "Restock",
        onClick: () => switchView("restock"),
      },
    });
  }

  function openAdminNotifications() {
    closeSidebarPopovers();
    const alerts = getAdminAlertSummary();
    switchView("overview");
    if (alerts.total > 0) {
      const parts = [];
      if (alerts.lowStockCount > 0) {
        parts.push(
          `${alerts.lowStockCount} produk stok tinggal ≤ ${LOW_STOCK_NOTIFY_MAX} (${formatAdminLowStockPreview(alerts.lowStockItems)})`,
        );
      }
      if (alerts.pendingConflicts > 0) {
        parts.push(`${alerts.pendingConflicts} konflik stok`);
      }
      if (alerts.pendingDeposits > 0) {
        parts.push(`${alerts.pendingDeposits} setoran menunggu verifikasi`);
      }
      showToast(parts.join(" · "), "warning", {
        title: "Notifikasi Admin",
        actionProps:
          alerts.pendingDeposits > 0
            ? {
                children: "Setoran",
                onClick: () => switchView("transactions"),
              }
            : alerts.lowStockCount > 0
              ? { children: "Restock", onClick: () => switchView("restock") }
              : undefined,
      });
    } else {
      showToast(
        "Semua stok toko & setoran Admin dalam kondisi aman.",
        "success",
        { title: "Notifikasi Admin" },
      );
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
    const shell = document.getElementById("adminShell");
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
    const admin = currentAdminUser || { nama: "-", username: "-" };
    const isAdmin = currentAdminUser?.peran === "admin";
    const tokenBadge = document.getElementById("sessionTokenBadge");
    tokenBadge.textContent = "ADMIN";
    tokenBadge.classList.toggle("is-denied", !isAdmin);

    const initials = (admin.nama || "AD")
      .split(" ")
      .map((w) => w[0])
      .slice(0, 2)
      .join("")
      .toUpperCase();
    document.getElementById("adminAvatar").textContent = initials;
    document.getElementById("adminDisplayName").textContent = admin.nama || "-";
    document.getElementById("adminDisplaySub").textContent =
      `@${admin.username || "-"} · 15m JWT`;
    const menuNameEl = document.getElementById("navMenuAdminName");
    const menuSubEl = document.getElementById("navMenuAdminSub");
    if (menuNameEl) menuNameEl.textContent = admin.nama || "-";
    if (menuSubEl)
      menuSubEl.textContent = `@${admin.username || "-"} · Sesi Admin`;

    document.getElementById("adminMain").hidden = !isAdmin;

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

    const adminAlerts = getAdminAlertSummary();
    const navBellBadge = document.getElementById("adminNavBellBadge");
    if (navBellBadge) {
      navBellBadge.hidden = adminAlerts.total <= 0;
      navBellBadge.textContent = String(adminAlerts.total);
    }
    const topbarProfileMount = document.getElementById("topbarProfileMount");
    if (topbarProfileMount && window.StokkuDropdownMenu) {
      window.StokkuDropdownMenu.mountAvatarMenu(topbarProfileMount, {
        idPrefix: "topbarProfile",
        initials: initials || "AD",
        avatarSrc: admin.avatar_url || "",
        name: admin.nama || "Admin",
        subtitle: `@${admin.username || "-"}`,
        roleBadge: "ADMIN",
        roleBadgeClass: "badge-token",
        align: "end",
        alertCount: adminAlerts.total,
        onOpen: () => closeSidebarPopovers(),
        groups: [
          [
            {
              id: "topbarProfileAccountBtn",
              icon: "badge-check",
              label: "Akun & Pengaturan",
              onSelect: () => switchView("settings"),
            },
            {
              id: "topbarProfileBillingBtn",
              icon: "credit-card",
              label: "Transaksi & Setoran",
              badge:
                adminAlerts.pendingDeposits > 0
                  ? adminAlerts.pendingDeposits
                  : "",
              onSelect: () => switchView("transactions"),
            },
            {
              id: "topbarProfileNotifyBtn",
              icon: "bell",
              label: "Notifikasi Admin",
              badge: adminAlerts.total > 0 ? adminAlerts.total : "",
              badgeAlert: adminAlerts.total > 0,
              onSelect: openAdminNotifications,
            },
            {
              id: "topbarProfileLockBtn",
              icon: "lock",
              label: "Kunci Layar Admin",
              onSelect: () =>
                lockAdminSessionForReauth(
                  "Layar dikunci manual. Masukkan Password Admin untuk membuka kembali.",
                ),
            },
          ],
          [
            {
              icon: "arrow-right-left",
              label: "Buka Dashboard Sales (POS) →",
              href: "/",
            },
          ],
          [
            {
              id: "topbarProfileLogoutBtn",
              icon: "log-out",
              label: "Keluar (Logout Admin)",
              destructive: true,
              onSelect: logoutAdmin,
            },
          ],
        ],
      });
    }
  }

  // --------------------------------------------------------------------------
  // 4. Views Rendering
  // --------------------------------------------------------------------------
  function renderOverview() {
    const activeStores = state.stores.filter((s) => s.aktif);
    const tokoCount = activeStores.length;
    const totalUnits = state.stores.reduce(
      (sum, s) => sum + getStoreTotalStock(s.id),
      0,
    );
    const totalValue = state.stores.reduce(
      (sum, s) => sum + getStoreStockValue(s.id),
      0,
    );
    const activeProdCount = state.products.filter((p) => p.aktif).length;
    const totalSales = state.transactions.reduce((sum, t) => sum + t.total, 0);

    let lowSkuCount = 0;
    const lowAlerts = [];
    activeStores.forEach((s) => {
      state.products
        .filter((p) => p.aktif)
        .forEach((p) => {
          const qty = getStock(s.id, p.id);
          if (qty > 0 && qty <= LOW_STOCK_NOTIFY_MAX) {
            lowSkuCount++;
            lowAlerts.push({ store: s, product: p, qty });
          }
        });
    });
    const denied403Count = state.auditLogs.filter(
      (a) => a.aksi === "akses.ditolak",
    ).length;
    const pendingConflicts = (state.offlineQueue || []).filter(
      (q) => q.status === "konflik_stok",
    );

    document.getElementById("kpiTotalUnits").textContent =
      formatNum(totalUnits);
    document.getElementById("kpiLocationBreakdown").textContent =
      `${tokoCount} toko aktif · ${state.stores.length} terdaftar`;
    document.getElementById("kpiInventoryValue").textContent =
      formatRp(totalValue);
    document.getElementById("kpiProductCount").textContent =
      `${activeProdCount} SKU produk aktif`;
    document.getElementById("kpiTotalSales").textContent = formatRp(totalSales);
    document.getElementById("kpiTxCount").textContent =
      `${state.transactions.length} transaksi semua lokasi`;
    document.getElementById("kpiNeedsAction").textContent = formatNum(
      lowSkuCount + pendingConflicts.length,
    );
    document.getElementById("kpiActionFoot").textContent =
      `${pendingConflicts.length} konflik · ${lowSkuCount} stok ≤${LOW_STOCK_NOTIFY_MAX} · ${denied403Count} akses 403`;

    const actionEl = document.getElementById("actionNeededList");
    const itemsHtml = [];
    pendingConflicts.slice(0, 6).forEach((q) => {
      const storeName = getStore(q.toko_id)?.nama || q.toko_id || "Toko";
      itemsHtml.push(`
        <div class="action-item">
          <div>
            <span class="badge badge-danger">KONFLIK STOK</span>
            <strong style="margin-left:0.35rem;">${escapeHtml(q.detail || q.tx_id || "Transaksi Offline")}</strong>
            <div style="font-size:0.75rem;color:var(--ink-muted);">Lokasi: ${escapeHtml(storeName)} · ${formatDateTime(q.waktu_kejadian || q.dibuat_pada, getStore(q.toko_id)?.zona_waktu)}</div>
          </div>
          <button type="button" class="btn btn-sm btn-danger" data-reconcile-conflict="${escapeHtml(q.id)}">Rekonsiliasi</button>
        </div>
      `);
    });
    lowAlerts.slice(0, 6).forEach((z) => {
      itemsHtml.push(`
        <div class="action-item">
          <div>
            <span class="badge badge-amber">STOK TINGGAL ${z.qty}</span>
            <strong style="margin-left:0.35rem;">${escapeHtml(z.product.nama)}</strong>
            <div style="font-size:0.75rem;color:var(--ink-muted);">Lokasi: ${escapeHtml(z.store.nama)} · Sisa ${formatNum(z.qty)} unit</div>
          </div>
          <button type="button" class="btn btn-sm btn-primary" data-quick-restock="${escapeHtml(z.store.id)}:${escapeHtml(z.product.id)}">+ Restock</button>
        </div>
      `);
    });

    actionEl.innerHTML = itemsHtml.length
      ? itemsHtml.join("")
      : `<div class="empty-note">Semua lokasi aman. Tidak ada konflik stok atau stok tinggal ≤ ${LOW_STOCK_NOTIFY_MAX} saat ini.</div>`;
    actionEl.querySelectorAll("[data-reconcile-conflict]").forEach((b) => {
      b.addEventListener("click", async () => {
        if (!requireOnline("rekonsiliasi konflik stok")) return;
        const note = window.prompt(
          "Catatan rekonsiliasi konflik stok:",
          "Direkonsiliasi Admin dari Overview",
        );
        if (note === null) return;
        try {
          await apiFetch(
            `/api/sync/conflicts/${encodeURIComponent(b.dataset.reconcileConflict)}/reconcile`,
            {
              method: "POST",
              body: JSON.stringify({ catatan: note }),
            },
          );
          showToast("Konflik stok berhasil direkonsiliasi.");
          await syncFromServer();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
    actionEl.querySelectorAll("[data-quick-restock]").forEach((b) => {
      b.addEventListener("click", () => {
        const [sId, pId] = b.dataset.quickRestock.split(":");
        switchView("restock");
        document.getElementById("restockStore").value = sId;
        const firstSel = document.querySelector("#restockRows .restock-prod");
        if (firstSel) firstSel.value = pId;
      });
    });

    document.getElementById("overviewLocationBody").innerHTML = state.stores
      .map(
        (s) => `
      <tr>
        <td><strong>${escapeHtml(s.nama)}</strong></td>
        <td><span class="badge badge-neutral">TOKO</span></td>
        <td>${escapeHtml(getRegionName(s.wilayah_id))}</td>
        <td>${escapeHtml(s.nama_pic)}<br><small class="mono">${escapeHtml(s.kontak_pic)}</small></td>
        <td><span class="badge ${s.aktif ? "badge-emerald" : "badge-danger"}">${s.aktif ? "Aktif" : "Nonaktif"}</span></td>
        <td class="mono"><strong>${formatNum(getStoreTotalStock(s.id))}</strong></td>
        <td class="mono">${formatRp(getStoreStockValue(s.id))}</td>
      </tr>
    `,
      )
      .join("");

    const overviewChartMount = document.getElementById(
      "adminOverviewChartMount",
    );
    if (overviewChartMount && window.StokkuChart) {
      window.StokkuChart.renderStoreSalesAnalytics(overviewChartMount, {
        stores: state.stores,
        products: state.products,
        stocks: state.stocks,
        transactions: state.transactions,
        mutations: state.mutations,
        storeMonthlyProductSales: state.storeMonthlyProductSales,
        storeAllTimeProductSales: state.storeAllTimeProductSales,
        mode: "board",
        title: "Grafik Penjualan Produk 1 Bulan per Toko",
        subtitle:
          "Menampilkan data terjual berjalan (< 1 bln s.d. 1 bln) & stok di setiap toko",
        onSelectStore: (sid) => {
          overviewChartMount.dataset.focusedStoreId = sid;
          renderOverview();
        },
        onOpenStoreDetail: (sid) => openStoreDetailModal(sid),
      });
    }
  }

  function getAdminStoreSold1mMap(storeId) {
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
    const prevReg = regFilter.value || "all";
    const availableRegions = getAvailableStoreRegions();
    regFilter.innerHTML =
      '<option value="all">Semua Wilayah</option>' +
      availableRegions
        .map((r) => `<option value="${r.id}">${escapeHtml(r.nama)}</option>`)
        .join("");
    regFilter.value = [...regFilter.options].some((o) => o.value === prevReg)
      ? prevReg
      : "all";

    const q = document
      .getElementById("storeSearchInput")
      .value.trim()
      .toLowerCase();
    const statusFilter = document.getElementById("storeStatusFilter").value;

    let list = state.stores;
    if (regFilter.value !== "all")
      list = list.filter((s) => s.wilayah_id === regFilter.value);
    if (statusFilter === "active") list = list.filter((s) => s.aktif);
    if (statusFilter === "inactive") list = list.filter((s) => !s.aktif);
    if (q) {
      list = list.filter(
        (s) =>
          s.nama.toLowerCase().includes(q) ||
          s.alamat.toLowerCase().includes(q) ||
          s.nama_pic.toLowerCase().includes(q),
      );
    }

    const storesChartMount = document.getElementById("adminStoresChartMount");
    if (storesChartMount && window.StokkuChart) {
      window.StokkuChart.renderStoreSalesAnalytics(storesChartMount, {
        stores: list,
        products: state.products,
        stocks: state.stocks,
        transactions: state.transactions,
        mutations: state.mutations,
        storeMonthlyProductSales: state.storeMonthlyProductSales,
        storeAllTimeProductSales: state.storeAllTimeProductSales,
        mode: "board",
        title: "Penjualan Produk 1 Bulan di Setiap Toko",
        subtitle:
          "Menampilkan produk terjual & stok berjalan di setiap toko (termasuk toko baru < 1 bulan)",
        onSelectStore: (sid) => {
          storesChartMount.dataset.focusedStoreId = sid;
          renderStoresView();
        },
        onOpenStoreDetail: (sid) => openStoreDetailModal(sid),
      });
    }

    document.getElementById("adminStoresBody").innerHTML = list.length
      ? list
          .map((s) => {
            const totalStock = getStoreTotalStock(s.id);
            return `
          <tr>
            <td>
              <button type="button" class="btn-link" data-detail-store="${escapeHtml(s.id)}" style="background:none;border:0;padding:0;font:inherit;font-weight:700;color:var(--bg-forest);cursor:pointer;text-align:left;">${escapeHtml(s.nama)}</button>
              <div style="font-size:0.74rem;color:var(--ink-muted);">${escapeHtml(s.alamat)}</div>
            </td>
            <td><span class="badge badge-neutral">toko</span></td>
            <td>${escapeHtml(getRegionName(s.wilayah_id))}</td>
            <td>${escapeHtml(s.nama_pic)}<div class="mono" style="font-size:0.74rem;">${escapeHtml(s.kontak_pic)}</div></td>
            <td class="mono">${escapeHtml(s.zona_waktu)}</td>
            <td class="mono"><strong>${formatNum(totalStock)}</strong></td>
            <td class="mono">v${s.versi || 1}</td>
            <td><span class="badge ${s.aktif ? "badge-emerald" : "badge-danger"}">${s.aktif ? "Aktif" : "Nonaktif"}</span></td>
            <td>
              <div class="btn-group-inline">
                <button type="button" class="btn btn-sm btn-outline" data-detail-store="${escapeHtml(s.id)}">Detail</button>
                <button type="button" class="btn btn-sm btn-outline" data-edit-store="${escapeHtml(s.id)}">Edit</button>
                ${totalStock > 0 ? `<button type="button" class="btn btn-sm btn-outline" data-withdraw-store="${escapeHtml(s.id)}">Tarik Stok</button>` : ""}
                <button type="button" class="btn btn-sm ${s.aktif ? "btn-danger-outline" : "btn-primary"}" data-toggle-store="${escapeHtml(s.id)}">${s.aktif ? "Nonaktifkan" : "Aktifkan"}</button>
                <button type="button" class="btn btn-sm btn-danger" data-delete-store="${escapeHtml(s.id)}">Hapus</button>
              </div>
            </td>
          </tr>
        `;
          })
          .join("")
      : '<tr><td colspan="9" style="text-align:center;color:var(--ink-muted);">Tidak ada lokasi yang cocok.</td></tr>';

    document
      .querySelectorAll("[data-detail-store]")
      .forEach((b) =>
        b.addEventListener("click", () =>
          openStoreDetailModal(b.dataset.detailStore),
        ),
      );
    document
      .querySelectorAll("[data-edit-store]")
      .forEach((b) =>
        b.addEventListener("click", () =>
          openStoreModal(getStore(b.dataset.editStore)),
        ),
      );
    document.querySelectorAll("[data-withdraw-store]").forEach((b) =>
      b.addEventListener("click", () =>
        openWithdrawModal(getStore(b.dataset.withdrawStore), {
          deleteAfter: false,
        }),
      ),
    );
    document
      .querySelectorAll("[data-toggle-store]")
      .forEach((b) =>
        b.addEventListener("click", () =>
          toggleStoreActive(getStore(b.dataset.toggleStore)),
        ),
      );
    document
      .querySelectorAll("[data-delete-store]")
      .forEach((b) =>
        b.addEventListener("click", () =>
          deleteStore(getStore(b.dataset.deleteStore)),
        ),
      );
  }

  function normalizeStoreName(raw) {
    return String(raw || "")
      .trim()
      .replace(/\s+/g, " ");
  }

  function validateAndNormalizePhone(raw) {
    const stripped = String(raw || "")
      .trim()
      .replace(/[\s().\-\u2010-\u2015]+/g, "");
    if (!stripped || !/^\+?\d+$/.test(stripped)) {
      return {
        ok: false,
        error:
          "Nomor kontak PIC harus berupa angka telepon yang valid (contoh: 0812-3456-7890 atau +62 812-3456-7890).",
      };
    }
    let normalized = stripped;
    if (/^(?:\+62|0062)0*/.test(normalized))
      normalized = "0" + normalized.replace(/^(?:\+62|0062)0*/, "");
    else if (/^620*\d{8,}$/.test(normalized))
      normalized = "0" + normalized.replace(/^620*/, "");
    else if (normalized.startsWith("00") && normalized.length >= 10)
      normalized = "+" + normalized.slice(2);

    const valid =
      /^0[1-9]\d{7,13}$/.test(normalized) ||
      /^\+[1-9]\d{7,14}$/.test(normalized);
    if (!valid) {
      return {
        ok: false,
        error:
          "Format nomor kontak PIC tidak valid. Gunakan 9–15 digit nomor telepon Indonesia (08xx / 02xx) atau kode negara (+xx).",
      };
    }
    return { ok: true, phone: normalized };
  }

  function deriveManualRegionFromAddress(alamatRaw) {
    const clean = normalizeStoreName(alamatRaw);
    if (!clean) return "";
    const parts = clean
      .split(",")
      .map((p) => normalizeStoreName(p))
      .filter(Boolean);
    const tail = parts.length > 1 ? parts[parts.length - 1] : clean;
    return tail.slice(0, 60).trim();
  }

  function updateStoreRegionHint() {
    const regEl = document.getElementById("storeRegionInput");
    const hintEl = document.getElementById("storeRegionHint");
    const pillsEl = document.getElementById("storeRegionQuickPills");
    const typed = normalizeStoreName(regEl?.value || "");
    if (pillsEl) {
      pillsEl.querySelectorAll("[data-pick-region]").forEach((btn) => {
        btn.classList.toggle(
          "is-active",
          typed && btn.dataset.pickRegion.toLowerCase() === typed.toLowerCase(),
        );
      });
    }
    if (!hintEl) return;
    if (!typed) {
      hintEl.textContent =
        "Ketik wilayah atau daerah baru secara manual, atau pilih pilihan yang tersedia";
      hintEl.style.color = "var(--ink-muted)";
      return;
    }
    const existing = state.regions.find(
      (r) => normalizeStoreName(r.nama).toLowerCase() === typed.toLowerCase(),
    );
    if (existing) {
      hintEl.textContent = `Menggunakan wilayah terdaftar: ${existing.nama}`;
      hintEl.style.color = "var(--color-primary)";
    } else {
      hintEl.textContent = `Wilayah manual baru akan ditambahkan: "${typed}"`;
      hintEl.style.color = "var(--color-info)";
    }
  }

  function renderStoreRegionPills() {
    const pillsEl = document.getElementById("storeRegionQuickPills");
    if (!pillsEl) return;
    const uniqueRegs = Array.from(
      new Set(
        getAvailableStoreRegions()
          .map((r) => normalizeStoreName(r.nama))
          .filter(Boolean),
      ),
    );
    pillsEl.innerHTML = uniqueRegs
      .map(
        (name) =>
          `<button type="button" class="region-quick-pill" data-pick-region="${escapeHtml(name)}">${escapeHtml(name)}</button>`,
      )
      .join("");
    pillsEl.querySelectorAll("[data-pick-region]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const regInput = document.getElementById("storeRegionInput");
        if (regInput) regInput.value = btn.dataset.pickRegion;
        updateStoreRegionHint();
        checkStoreDuplicateInline();
      });
    });
  }

  function checkStoreDuplicateInline() {
    const editId = document.getElementById("storeEditId").value;
    const nama = normalizeStoreName(
      document.getElementById("storeNameInput").value,
    );
    const wilayahRaw = normalizeStoreName(
      document.getElementById("storeRegionInput").value,
    );
    const alamatRaw = normalizeStoreName(
      document.getElementById("storeAddressInput").value,
    );
    const wilayahNama = wilayahRaw || deriveManualRegionFromAddress(alamatRaw);
    const errEl = document.getElementById("storeFormError");
    const saveBtn = document.getElementById("saveStoreBtn");

    if (!nama || !wilayahNama) {
      errEl.hidden = true;
      if (saveBtn) saveBtn.disabled = false;
      return false;
    }

    const dup = state.stores.some((s) => {
      if (s.id === editId) return false;
      const regName = normalizeStoreName(
        getRegionName(s.wilayah_id),
      ).toLowerCase();
      return (
        regName === wilayahNama.toLowerCase() &&
        normalizeStoreName(s.nama).toLowerCase() === nama.toLowerCase()
      );
    });
    if (dup) {
      errEl.textContent = `Nama toko "${nama}" sudah terdaftar di wilayah "${wilayahNama}". Gunakan nama lain atau ubah wilayah.`;
      errEl.hidden = false;
      if (saveBtn) saveBtn.disabled = true;
      return true;
    }
    errEl.hidden = true;
    if (saveBtn) saveBtn.disabled = false;
    return false;
  }

  function openStoreModal(store = null) {
    if (!requireOnline("kelola toko")) return;
    const dlEl = document.getElementById("storeRegionSuggestions");
    if (dlEl) {
      const uniqueRegs = Array.from(
        new Set(
          getAvailableStoreRegions()
            .map((r) => normalizeStoreName(r.nama))
            .filter(Boolean),
        ),
      );
      dlEl.innerHTML = uniqueRegs
        .map((name) => `<option value="${escapeHtml(name)}"></option>`)
        .join("");
    }
    renderStoreRegionPills();

    const errEl = document.getElementById("storeFormError");
    const saveBtn = document.getElementById("saveStoreBtn");
    errEl.hidden = true;
    if (saveBtn) saveBtn.disabled = false;

    document.getElementById("storeModalTitle").textContent = store
      ? `Edit Toko (v${store.versi || 1})`
      : "Tambah Toko Baru";
    document.getElementById("storeEditId").value = store ? store.id : "";
    document.getElementById("storeEditVersion").value = store
      ? store.versi || 1
      : 1;
    document.getElementById("storeNameInput").value = store ? store.nama : "";
    document.getElementById("storeTypeInput").value = "toko";
    const storeReg = store ? getRegionName(store.wilayah_id) : "";
    document.getElementById("storeRegionInput").value =
      storeReg && storeReg !== "-" ? storeReg : "";
    document.getElementById("storeTzInput").value = store
      ? store.zona_waktu
      : "WIB";
    document.getElementById("storeAddressInput").value = store
      ? store.alamat
      : "";
    document.getElementById("storePicInput").value = store
      ? store.nama_pic
      : "";
    document.getElementById("storePhoneInput").value = store
      ? store.kontak_pic
      : "";
    document.getElementById("storeHeaderNotaInput").value = store
      ? store.header_nota || ""
      : "";
    const statusWrap = document.getElementById("storeStatusEditWrap");
    if (statusWrap) {
      statusWrap.hidden = !store;
      document.getElementById("storeStatusInput").value = store
        ? String(Boolean(store.aktif))
        : "true";
    }
    updateStoreRegionHint();
    document.getElementById("storeModal").hidden = false;
  }

  function openStoreDetailModal(storeId) {
    const store = getStore(storeId);
    if (!store) return;
    activeDetailStoreId = store.id;
    document.getElementById("storeDetailTitle").textContent = store.nama;

    const detailBc = document.getElementById("storeDetailBreadcrumb");
    if (detailBc && window.StokkuBreadcrumb) {
      detailBc.hidden = false;
      const regName = getRegionName(store.wilayah_id);
      const trail = [
        {
          label: "Toko & Wilayah",
          onClick: () => {
            document.getElementById("storeDetailModal").hidden = true;
            switchView("stores");
          },
        },
      ];
      if (store.wilayah_id && regName) {
        trail.push({
          label: regName,
          onClick: () => {
            document.getElementById("storeDetailModal").hidden = true;
            const regF = document.getElementById("storeRegionFilter");
            if (regF) {
              regF.value = store.wilayah_id;
              window.StokkuSelect?.refresh(regF);
            }
            switchView("stores");
          },
        });
      }
      trail.push({ label: store.nama, current: true });
      window.StokkuBreadcrumb.render(detailBc, trail, {
        className: "ui-breadcrumb--sm",
      });
    }

    const statusBadge = document.getElementById("storeDetailStatusBadge");
    statusBadge.className = `badge ${store.aktif ? "badge-emerald" : "badge-danger"}`;
    statusBadge.textContent = store.aktif ? "Aktif" : "Nonaktif";
    document.getElementById("storeDetailVersionBadge").textContent =
      `v${store.versi || 1}`;
    document.getElementById("storeDetailTypeBadge").textContent = (
      store.tipe || "toko"
    ).toUpperCase();

    const headerNotaDisplay = store.header_nota
      ? store.header_nota
      : `${state.settings.businessName || "Global"} (fallback global)`;
    const totalStock = getStoreTotalStock(store.id);
    document.getElementById("storeDetailMeta").innerHTML = `
      <div><strong>Wilayah</strong><div>${escapeHtml(getRegionName(store.wilayah_id))}</div></div>
      <div><strong>Zona Waktu Nota</strong><div class="mono">${escapeHtml(store.zona_waktu || "WIB")}</div></div>
      <div><strong>Alamat</strong><div>${escapeHtml(store.alamat)}</div></div>
      <div><strong>PIC & Kontak</strong><div>${escapeHtml(store.nama_pic)} · <span class="mono">${escapeHtml(store.kontak_pic)}</span></div></div>
      <div><strong>Header Nota</strong><div>${escapeHtml(headerNotaDisplay)}</div></div>
      <div><strong>Total Stok Tersimpan</strong><div class="mono"><strong>${formatNum(totalStock)} unit</strong></div></div>
    `;

    const detailChartMount = document.getElementById("storeDetailChartMount");
    if (detailChartMount && window.StokkuChart) {
      window.StokkuChart.renderStoreSalesAnalytics(detailChartMount, {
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

    const sold1mMap = getAdminStoreSold1mMap(store.id);
    document.getElementById("storeDetailStockBody").innerHTML = state.products
      .length
      ? state.products
          .map((p) => {
            const qty = state.stocks[store.id]?.[p.id]?.jumlah ?? 0;
            const sold1m = sold1mMap.get(p.id) || 0;
            return `<tr><td class="mono">${escapeHtml(p.kode)}</td><td>${escapeHtml(p.nama)}</td><td class="mono">${sold1m > 0 ? `<span class="badge badge-emerald">${formatNum(sold1m)} terjual</span>` : '<span style="color:var(--ink-muted);">0</span>'}</td><td class="mono"><strong>${formatNum(qty)}</strong> ${qty === 0 ? '<span class="badge badge-danger" style="margin-left:0.35rem;">Stok 0</span>' : ""}</td></tr>`;
          })
          .join("")
      : '<tr><td colspan="4" style="text-align:center;color:var(--ink-muted);">Belum ada produk.</td></tr>';

    const withdrawBtn = document.getElementById("detailWithdrawStockBtn");
    if (withdrawBtn) withdrawBtn.hidden = totalStock <= 0;

    const toggleBtn = document.getElementById("detailToggleStoreBtn");
    toggleBtn.textContent = store.aktif ? "Nonaktifkan Toko" : "Aktifkan Toko";
    toggleBtn.className = `btn ${store.aktif ? "btn-danger-outline" : "btn-primary"}`;
    document.getElementById("storeDetailModal").hidden = false;
  }

  async function toggleStoreActive(store, flags = {}) {
    if (!store || !requireOnline("ubah status toko")) return;
    const nextActive = !store.aktif;
    try {
      await apiFetch(`/api/stores/${store.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({
          aktif: nextActive,
          confirm_with_stock: Boolean(flags.confirmWithStock),
          force_overwrite: Boolean(flags.forceOverwrite),
          expected_versi: store.versi || 1,
        }),
      });
      const savedStock = getStoreTotalStock(store.id);
      showToast(
        nextActive
          ? `Toko "${store.nama}" diaktifkan kembali (stok tersimpan: ${formatNum(savedStock)} unit).`
          : `Toko "${store.nama}" dinonaktifkan${savedStock > 0 ? " (stok tetap tersimpan)" : ""}.`,
      );
      await syncFromServer();
    } catch (err) {
      if (err.status === 409 && err.data?.code === "VERSION_CONFLICT") {
        const msg = `Data toko "${store.nama}" telah diubah Admin lain (sekarang v${err.data.currentVersion}).\n\nKlik OK untuk tetap menerapkan perubahan status Anda (perubahan terakhir menang), atau Cancel untuk memuat data terbaru.`;
        if (confirm(msg)) {
          await toggleStoreActive(store, { ...flags, forceOverwrite: true });
          return;
        }
        await syncFromServer();
        showToast(
          `Data toko diperbarui ke versi terbaru v${err.data.currentVersion}.`,
          "warning",
        );
        return;
      }
      if (err.status === 409 && err.data?.remaining_stock !== undefined) {
        if (
          confirm(
            `Peringatan: "${store.nama}" masih memiliki ${formatNum(err.data.remaining_stock)} unit stok tersisa. Tetap nonaktifkan?`,
          )
        ) {
          await toggleStoreActive(store, { ...flags, confirmWithStock: true });
        }
      } else {
        showToast(err.message, "error");
      }
    }
  }

  function updateWithdrawSummary() {
    const inputs = [
      ...document.querySelectorAll("#withdrawItemsList .withdraw-item-qty"),
    ];
    let totalPull = 0;
    let totalAvail = 0;
    inputs.forEach((inp) => {
      totalAvail += Number(inp.dataset.maxQty) || 0;
      const val = Math.max(
        0,
        Math.min(
          Number(inp.dataset.maxQty) || 0,
          Math.floor(Number(inp.value) || 0),
        ),
      );
      totalPull += val;
    });
    const sumEl = document.getElementById("withdrawSummaryText");
    if (sumEl)
      sumEl.textContent = `Total ditarik: ${formatNum(totalPull)} / ${formatNum(totalAvail)} unit`;
  }

  function openWithdrawModal(store, { deleteAfter = false } = {}) {
    if (!store || !requireOnline("tarik stok perusahaan")) return;
    const stockMap = state.stocks[store.id] || {};
    const rows = state.products
      .map((p) => ({ prod: p, qty: Number(stockMap[p.id]?.jumlah) || 0 }))
      .filter((r) => r.qty > 0);
    if (!rows.length) {
      if (deleteAfter) deleteStore(store);
      else
        showToast(
          `Toko "${store.nama}" tidak memiliki sisa stok untuk ditarik.`,
          "warning",
        );
      return;
    }

    activeWithdrawStoreId = store.id;
    withdrawDeleteMode = Boolean(deleteAfter);
    const withdrawBc = document.getElementById("withdrawModalBreadcrumb");
    if (withdrawBc && window.StokkuBreadcrumb) {
      withdrawBc.hidden = false;
      window.StokkuBreadcrumb.render(
        withdrawBc,
        [
          {
            label: "Toko & Wilayah",
            onClick: () => {
              document.getElementById("withdrawStockModal").hidden = true;
              switchView("stores");
            },
          },
          {
            label: store.nama,
            onClick: () => {
              document.getElementById("withdrawStockModal").hidden = true;
              openStoreDetailModal(store.id);
            },
          },
          {
            label: deleteAfter ? "Tarik & Hapus" : "Tarik Stok",
            current: true,
          },
        ],
        { className: "ui-breadcrumb--sm" },
      );
    }
    document.getElementById("withdrawModalTitle").textContent = deleteAfter
      ? "Tarik Stok Perusahaan Sebelum Hapus Toko"
      : "Tarik Stok Produk Perusahaan";
    document.getElementById("withdrawModalSub").textContent =
      `${store.nama} · ${getRegionName(store.wilayah_id)}`;
    document.getElementById("withdrawDeleteWarnBox").hidden = !deleteAfter;
    document.getElementById("confirmWithdrawAndDeleteBtn").hidden =
      !deleteAfter;
    document.getElementById("confirmWithdrawOnlyBtn").textContent = deleteAfter
      ? "Tarik Stok Saja"
      : "Simpan Penarikan Stok";
    document.getElementById("withdrawNoteInput").value = deleteAfter
      ? "Penarikan stok perusahaan sebelum hapus toko"
      : "Penarikan stok produk ke perusahaan";
    document.getElementById("withdrawFormError").hidden = true;

    const listEl = document.getElementById("withdrawItemsList");
    listEl.innerHTML = rows
      .map(
        ({ prod, qty }) => `
      <div class="withdraw-item-row">
        <div class="withdraw-item-meta">
          <strong>${escapeHtml(prod.nama)}</strong>
          <small class="mono">${escapeHtml(prod.kode)} · Tersedia: ${formatNum(qty)} ${escapeHtml(prod.satuan || "unit")}</small>
        </div>
        <input type="number" class="input withdraw-item-qty" min="0" max="${qty}" step="1" value="${qty}" data-prod-id="${prod.id}" data-max-qty="${qty}" aria-label="Jumlah tarik ${escapeHtml(prod.nama)}" />
      </div>
    `,
      )
      .join("");
    listEl
      .querySelectorAll(".withdraw-item-qty")
      .forEach((inp) => inp.addEventListener("input", updateWithdrawSummary));
    updateWithdrawSummary();
    document.getElementById("withdrawStockModal").hidden = false;
  }

  async function submitStoreWithdraw({ deleteAfter = false } = {}) {
    const store = getStore(activeWithdrawStoreId);
    if (!store || !requireOnline("tarik stok")) return;
    const errEl = document.getElementById("withdrawFormError");
    errEl.hidden = true;
    const catatan = document.getElementById("withdrawNoteInput").value.trim();

    if (deleteAfter) {
      const totalStock = getStoreTotalStock(store.id);
      if (
        !confirm(
          `Tarik seluruh ${formatNum(totalStock)} unit stok produk perusahaan dari "${store.nama}" lalu hapus toko ini?`,
        )
      ) {
        return;
      }
      try {
        const wRes = await apiFetch(`/api/stores/${store.id}/withdraw-stock`, {
          method: "POST",
          body: JSON.stringify({ withdraw_all: true, catatan }),
        });
        await apiFetch(`/api/stores/${store.id}`, { method: "DELETE" });
        document.getElementById("withdrawStockModal").hidden = true;
        const detailModal = document.getElementById("storeDetailModal");
        if (detailModal) detailModal.hidden = true;
        showToast(
          `Berhasil menarik ${formatNum(wRes.total_withdrawn)} unit & menghapus toko "${store.nama}".`,
        );
        await syncFromServer();
      } catch (err) {
        errEl.textContent =
          err.message || "Gagal menarik stok dan menghapus toko.";
        errEl.hidden = false;
      }
      return;
    }

    const inputs = [
      ...document.querySelectorAll("#withdrawItemsList .withdraw-item-qty"),
    ];
    const items = [];
    for (const inp of inputs) {
      const maxQ = Number(inp.dataset.maxQty) || 0;
      const val = Number(inp.value);
      if (!Number.isInteger(val) || val < 0 || val > maxQ) {
        errEl.textContent = `Jumlah tarik harus bilangan bulat 0 sampai ${maxQ}.`;
        errEl.hidden = false;
        return;
      }
      if (val > 0) items.push({ produk_id: inp.dataset.prodId, qty: val });
    }
    if (!items.length) {
      errEl.textContent = "Masukkan minimal 1 unit stok untuk ditarik.";
      errEl.hidden = false;
      return;
    }

    try {
      const wRes = await apiFetch(`/api/stores/${store.id}/withdraw-stock`, {
        method: "POST",
        body: JSON.stringify({ items, catatan }),
      });
      document.getElementById("withdrawStockModal").hidden = true;
      showToast(
        `Berhasil menarik ${formatNum(wRes.total_withdrawn)} unit produk perusahaan dari "${store.nama}". Sisa stok: ${formatNum(wRes.remaining_stock)} unit.`,
      );
      await syncFromServer();
      if (
        activeDetailStoreId === store.id &&
        !document.getElementById("storeDetailModal").hidden
      ) {
        openStoreDetailModal(store.id);
      }
    } catch (err) {
      errEl.textContent = err.message || "Gagal menarik stok.";
      errEl.hidden = false;
    }
  }

  async function deleteStore(store) {
    if (!store || !requireOnline("hapus toko")) return;
    const regName = getRegionName(store.wilayah_id);
    const stockCount = getStoreTotalStock(store.id);
    if (stockCount > 0) {
      const detailModal = document.getElementById("storeDetailModal");
      if (detailModal) detailModal.hidden = true;
      openWithdrawModal(store, { deleteAfter: true });
      return;
    }

    if (
      !confirm(
        `Hapus toko "${store.nama}" (${regName})? Riwayat transaksi/mutasi sebelumnya tetap tersimpan di log audit.`,
      )
    ) {
      return;
    }
    try {
      const res = await apiFetch(`/api/stores/${store.id}`, {
        method: "DELETE",
      });
      const detailModal = document.getElementById("storeDetailModal");
      if (detailModal) detailModal.hidden = true;
      showToast(
        res.archived_history
          ? `Toko "${store.nama}" dihapus dari daftar (riwayat mutasi & transaksi tetap terjaga di audit).`
          : `Toko "${store.nama}" berhasil dihapus & dicatat di log audit.`,
      );
      await syncFromServer();
    } catch (err) {
      if (err.status === 409 && err.data?.code === "STORE_HAS_STOCK") {
        await syncFromServer();
        const refreshed = getStore(store.id);
        if (refreshed) openWithdrawModal(refreshed, { deleteAfter: true });
        return;
      }
      showToast(err.message || "Gagal menghapus toko.", "error");
    }
  }

  function getTodayLocalIso() {
    const d = new Date();
    const pad = (x) => String(x).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function syncRestockProductSelectOptions(selectEl, preferredProdId = "") {
    const activeProds = state.products.filter((p) => p.aktif);
    const prevVal = preferredProdId || selectEl.value;
    selectEl.innerHTML =
      (activeProds.length
        ? '<option value="">-- Pilih Produk --</option>'
        : '<option value="">-- Tidak ada produk aktif --</option>') +
      activeProds
        .map(
          (p) =>
            `<option value="${p.id}">${escapeHtml(p.nama)} (${escapeHtml(p.kode)})</option>`,
        )
        .join("");
    if (activeProds.some((p) => p.id === prevVal)) selectEl.value = prevVal;
    else if (activeProds.length) selectEl.value = activeProds[0].id;
  }

  function renderRestockStoreCards() {
    const cardsEl = document.getElementById("restockStoreCards");
    if (!cardsEl) return;
    const activeStores = state.stores.filter((s) => s.aktif);
    const activeProds = state.products.filter((p) => p.aktif);
    const regFilterEl = document.getElementById("restockRegionFilter");
    if (regFilterEl) {
      const prevR = regFilterEl.value || "all";
      const activeStoreRegions = getAvailableStoreRegions({
        activeStoresOnly: true,
      });
      regFilterEl.innerHTML =
        '<option value="all">Semua Wilayah</option>' +
        activeStoreRegions
          .map((r) => `<option value="${r.id}">${escapeHtml(r.nama)}</option>`)
          .join("");
      regFilterEl.value = [...regFilterEl.options].some(
        (o) => o.value === prevR,
      )
        ? prevR
        : "all";
    }
    const regionVal = regFilterEl?.value || "all";
    const term = (document.getElementById("restockStoreSearch")?.value || "")
      .trim()
      .toLowerCase();
    const selectedId = document.getElementById("restockStore").value;

    const filtered = activeStores.filter((s) => {
      if (regionVal !== "all" && s.wilayah_id !== regionVal) return false;
      if (!term) return true;
      const regName = getRegionName(s.wilayah_id).toLowerCase();
      return (
        s.nama.toLowerCase().includes(term) ||
        (s.nama_pic || "").toLowerCase().includes(term) ||
        regName.includes(term)
      );
    });

    const countLabel = document.getElementById("restockStoreCountLabel");
    if (countLabel)
      countLabel.textContent = `${filtered.length} dari ${activeStores.length} lokasi aktif`;

    cardsEl.innerHTML = filtered.length
      ? filtered
          .map((s) => {
            const totalStock = getStoreTotalStock(s.id);
            const zeroCount = activeProds.filter(
              (p) => getStock(s.id, p.id) === 0,
            ).length;
            const lowCount = activeProds.filter((p) => {
              const q = getStock(s.id, p.id);
              return q > 0 && q <= 5;
            }).length;
            const statusBadge =
              zeroCount > 0
                ? `<span class="badge badge-danger">${zeroCount} Stok Habis</span>`
                : lowCount > 0
                  ? `<span class="badge badge-amber">${lowCount} Menipis</span>`
                  : `<span class="badge badge-emerald">Semua Tersedia</span>`;
            return `
            <button type="button" class="restock-store-card ${s.id === selectedId ? "is-selected" : ""}" data-select-restock-store="${s.id}">
              <div class="restock-store-card-top">
                <span class="restock-store-card-name">${escapeHtml(s.nama)}</span>
                <span class="badge badge-neutral">Toko</span>
              </div>
              <div class="restock-store-card-meta">${escapeHtml(getRegionName(s.wilayah_id))} · PIC: ${escapeHtml(s.nama_pic || "-")}</div>
              <div class="restock-store-card-foot">
                <span class="mono" style="font-weight:700;color:var(--ink-secondary);">Total: ${formatNum(totalStock)} unit</span>
                ${statusBadge}
              </div>
            </button>
          `;
          })
          .join("")
      : '<div class="empty-note" style="grid-column:1/-1;">Tidak ada toko cocok dengan pencarian.</div>';

    cardsEl.querySelectorAll("[data-select-restock-store]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.getElementById("restockStore").value =
          btn.dataset.selectRestockStore;
        renderRestockStoreCards();
        renderRestockCatalogGrid();
        syncRestockLiveIndicators();
      });
    });
  }

  function renderRestockCatalogGrid() {
    const gridEl = document.getElementById("restockCatalogGrid");
    if (!gridEl) return;
    const storeId = document.getElementById("restockStore").value;
    const search = (document.getElementById("restockProdSearch")?.value || "")
      .trim()
      .toLowerCase();
    const toggleBtn = document.getElementById("restockLowStockToggle");
    if (toggleBtn)
      toggleBtn.classList.toggle("is-active-filter", restockLowStockOnly);

    const queuedMap = new Map();
    readRestockRows().forEach((r) => {
      if (r.produk_id && Number.isInteger(r.qty) && r.qty > 0) {
        queuedMap.set(r.produk_id, (queuedMap.get(r.produk_id) || 0) + r.qty);
      }
    });

    const prods = state.products
      .filter((p) => {
        if (!p.aktif) return false;
        if (
          search &&
          !p.nama.toLowerCase().includes(search) &&
          !p.kode.toLowerCase().includes(search)
        )
          return false;
        if (restockLowStockOnly && storeId && getStock(storeId, p.id) > 5)
          return false;
        return true;
      })
      .sort((a, b) => {
        const sa = storeId ? getStock(storeId, a.id) : 0;
        const sb = storeId ? getStock(storeId, b.id) : 0;
        if ((sa === 0) !== (sb === 0)) return sa === 0 ? -1 : 1;
        if (sa <= 5 !== sb <= 5) return sa <= 5 ? -1 : 1;
        return a.nama.localeCompare(b.nama);
      });

    gridEl.innerHTML = prods.length
      ? prods
          .map((p) => {
            const curStock = storeId ? getStock(storeId, p.id) : 0;
            const queued = queuedMap.get(p.id) || 0;
            const stockBadge =
              curStock === 0
                ? '<span class="badge badge-danger">Stok: 0 (Habis)</span>'
                : curStock <= 5
                  ? `<span class="badge badge-amber">Menipis: ${formatNum(curStock)}</span>`
                  : `<span class="badge badge-neutral">Stok: ${formatNum(curStock)}</span>`;
            const queuedBadge =
              queued > 0
                ? `<span class="badge badge-emerald">+${formatNum(queued)} di batch</span>`
                : "";
            return `
            <div class="restock-prod-card ${queued > 0 ? "is-in-batch" : ""}" data-catalog-prod="${p.id}">
              <button type="button" class="restock-prod-tap" data-tap-restock-prod="${p.id}" title="Klik untuk menambah ke daftar restock">
                <div class="restock-prod-title">${escapeHtml(p.nama)}</div>
                <div class="restock-prod-sku">
                  <span class="mono">${escapeHtml(p.kode)}</span>
                  <span class="mono">${formatRp(p.harga_jual)} / ${escapeHtml(p.satuan || "pcs")}</span>
                </div>
                <div class="restock-stock-pills">${stockBadge}${queuedBadge}</div>
              </button>
              <div class="restock-quick-bar">
                <button type="button" class="restock-quick-btn" data-quick-restock="${p.id}" data-quick-qty="1">+1</button>
                <button type="button" class="restock-quick-btn" data-quick-restock="${p.id}" data-quick-qty="5">+5</button>
                <button type="button" class="restock-quick-btn" data-quick-restock="${p.id}" data-quick-qty="10">+10</button>
                <button type="button" class="restock-quick-btn" data-quick-restock="${p.id}" data-quick-qty="25">+25</button>
              </div>
            </div>
          `;
          })
          .join("")
      : '<div class="empty-note" style="grid-column:1/-1;">Tidak ada produk cocok.</div>';

    gridEl.querySelectorAll("[data-tap-restock-prod]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pid = btn.dataset.tapRestockProd;
        const alreadyIn = readRestockRows().some((r) => r.produk_id === pid);
        addOrIncrementRestockProduct(pid, alreadyIn ? 5 : 10);
      });
    });
    gridEl.querySelectorAll("[data-quick-restock]").forEach((btn) => {
      btn.addEventListener("click", () => {
        addOrIncrementRestockProduct(
          btn.dataset.quickRestock,
          Number(btn.dataset.quickQty) || 1,
        );
      });
    });
  }

  function syncRestockLiveIndicators() {
    const storeId = document.getElementById("restockStore")?.value || "";
    const rowEls = Array.from(
      document.querySelectorAll("#restockRows .restock-row"),
    );
    const emptyEl = document.getElementById("restockRowsEmpty");
    if (emptyEl) emptyEl.hidden = rowEls.length > 0;

    const skuSet = new Set();
    let totalUnits = 0;
    let totalValue = 0;

    rowEls.forEach((row) => {
      const pid = row.querySelector(".restock-prod")?.value || "";
      const rawQty = (row.querySelector(".restock-qty")?.value || "").trim();
      const qty = /^\d+$/.test(rawQty) ? Number(rawQty) : NaN;
      const prod = getProduct(pid);
      const curStock = storeId && pid ? getStock(storeId, pid) : 0;
      const prevEl = row.querySelector(".restock-delta-preview");
      if (prevEl) {
        if (pid && Number.isInteger(qty) && qty > 0) {
          prevEl.innerHTML = `Stok toko: <b class="mono">${formatNum(curStock)}</b> &rarr; <b class="mono" style="color:var(--color-success);">${formatNum(curStock + qty)} ${escapeHtml(prod?.satuan || "pcs")}</b>`;
        } else {
          prevEl.innerHTML = `<span style="color:var(--color-error);">Isi produk &amp; qty &gt; 0</span>`;
        }
      }
      if (pid && Number.isInteger(qty) && qty > 0 && prod) {
        skuSet.add(pid);
        totalUnits += qty;
        const coDisc = calcDiscPerUnit(
          prod.harga_jual,
          prod.diskon_perusahaan_persen,
          prod.diskon_perusahaan_nominal,
        );
        totalValue += qty * (prod.harga_jual - coDisc);
      }
    });

    const badgeEl = document.getElementById("restockBatchSkuCount");
    if (badgeEl) badgeEl.textContent = `${skuSet.size} SKU`;
    const totalsEl = document.getElementById("restockLiveTotals");
    if (totalsEl) {
      totalsEl.hidden = totalUnits <= 0;
      if (totalUnits > 0) {
        totalsEl.innerHTML = `
          <span><strong>+${formatNum(totalUnits)} unit</strong> (${skuSet.size} produk) ke ${escapeHtml(getStore(storeId)?.nama || "toko")}</span>
          <strong class="mono">Nilai: ${formatRp(totalValue)}</strong>
        `;
      }
    }

    document
      .querySelectorAll("#restockStoreCards [data-select-restock-store]")
      .forEach((b) => {
        b.classList.toggle(
          "is-selected",
          b.dataset.selectRestockStore === storeId,
        );
      });
    renderRestockCatalogGrid();
    renderTopbarBreadcrumb();
  }

  function addOrIncrementRestockProduct(prodId, deltaQty = 10) {
    const existing = Array.from(
      document.querySelectorAll("#restockRows .restock-row"),
    ).find((r) => r.querySelector(".restock-prod")?.value === prodId);
    if (existing) {
      const qtyInp = existing.querySelector(".restock-qty");
      if (qtyInp) {
        const cur = Number(qtyInp.value) || 0;
        qtyInp.value = String(Math.max(1, cur + deltaQty));
      }
      syncRestockLiveIndicators();
    } else {
      addRestockRow(prodId, deltaQty);
    }
  }

  function renderRestockView() {
    const activeStores = state.stores.filter((s) => s.aktif);
    const storeSel = document.getElementById("restockStore");
    const prevS = storeSel.value;
    storeSel.innerHTML =
      (activeStores.length
        ? '<option value="">-- Pilih Toko Tujuan --</option>'
        : '<option value="">-- Tidak ada toko aktif --</option>') +
      activeStores
        .map((s) => `<option value="${s.id}">${escapeHtml(s.nama)}</option>`)
        .join("");
    if (activeStores.some((s) => s.id === prevS)) storeSel.value = prevS;
    else if (!prevS && activeStores.length) storeSel.value = activeStores[0].id;

    const dateInput = document.getElementById("restockDate");
    if (!dateInput.value) dateInput.value = getTodayLocalIso();

    const rowsEl = document.getElementById("restockRows");
    rowsEl
      .querySelectorAll(".restock-prod")
      .forEach((sel) => syncRestockProductSelectOptions(sel));
    renderRestockStoreCards();
    syncRestockLiveIndicators();

    const fStore = document.getElementById("restockFilterStore");
    const fProd = document.getElementById("restockFilterProduct");
    const prevFS = fStore.value || "all";
    const prevFP = fProd.value || "all";
    fStore.innerHTML =
      '<option value="all">Semua Lokasi</option>' +
      state.stores
        .map(
          (s) =>
            `<option value="${escapeHtml(s.id)}">${escapeHtml(s.nama)}</option>`,
        )
        .join("");
    fProd.innerHTML =
      '<option value="all">Semua Produk</option>' +
      state.products
        .map(
          (p) =>
            `<option value="${escapeHtml(p.id)}">${escapeHtml(p.nama)}</option>`,
        )
        .join("");
    fStore.value = [...fStore.options].some((o) => o.value === prevFS)
      ? prevFS
      : "all";
    fProd.value = [...fProd.options].some((o) => o.value === prevFP)
      ? prevFP
      : "all";

    const fPeriod =
      document.getElementById("restockPeriodFilter")?.value || "1m";
    const fDate = document.getElementById("restockFilterDate").value;
    const cutoffMs = getLastMonthCutoffMs();
    let masuk = sortByReceiptDateDesc(
      state.mutations.filter((m) => m.jenis === "masuk"),
    );
    if (fDate)
      masuk = masuk.filter((m) => m.waktu_kejadian.slice(0, 10) === fDate);
    else if (fPeriod !== "all")
      masuk = masuk.filter((m) =>
        isWithinLastMonth(m.waktu_kejadian || m.dibuat_pada, cutoffMs),
      );
    if (fStore.value !== "all")
      masuk = masuk.filter((m) => m.toko_id === fStore.value);
    if (fProd.value !== "all")
      masuk = masuk.filter((m) => m.produk_id === fProd.value);

    document.getElementById("restockHistoryBody").innerHTML = masuk.length
      ? masuk
          .map(
            (m) => `
          <tr class="ui-table-row">
            <td class="ui-table-cell"><div class="mono font-medium">${formatDateTime(m.waktu_kejadian, getStore(m.toko_id)?.zona_waktu)}</div><small class="mono" style="color:var(--ink-muted);" title="${escapeHtml(m.batch_id || "-")}">${m.batch_id ? `Batch #${escapeHtml(String(m.batch_id).slice(-6))}` : "-"}</small>${m.catatan ? `<div style="font-size:0.72rem;color:var(--ink-muted);max-width:220px;white-space:normal;">${escapeHtml(m.catatan)}</div>` : ""}</td>
            <td class="ui-table-cell">${escapeHtml(getStore(m.toko_id)?.nama || m.toko_nama || "-")}</td>
            <td class="ui-table-cell">${escapeHtml(getProduct(m.produk_id)?.nama || m.produk_nama || "-")}</td>
            <td class="ui-table-cell text-right mono" style="color:var(--color-success);font-weight:700;">+${formatNum(m.jumlah_perubahan)}</td>
            <td class="ui-table-cell text-right mono">${formatNum(m.stok_sesudah)}</td>
            <td class="ui-table-cell">${escapeHtml(m.pengguna)}</td>
            <td class="ui-table-cell text-right"><button type="button" class="btn btn-sm btn-outline" data-print-restock="${escapeHtml(m.batch_id || "")}" ${m.batch_id ? "" : "disabled"}>Cetak Nota</button></td>
          </tr>
        `,
          )
          .join("")
      : '<tr class="ui-table-row"><td colspan="7" class="ui-table-empty">Tidak ada riwayat stok masuk.</td></tr>';

    const restockFootEl = document.getElementById("restockHistoryFooter");
    if (restockFootEl) {
      const totalMasuk = masuk.reduce(
        (s, m) => s + (Number(m.jumlah_perubahan) || 0),
        0,
      );
      restockFootEl.innerHTML = masuk.length
        ? `<tr class="ui-table-row"><td colspan="3">Total (${masuk.length} entri restock)</td><td class="text-right mono" style="color:var(--color-success);">+${formatNum(totalMasuk)}</td><td colspan="3"></td></tr>`
        : "";
    }

    document.querySelectorAll("[data-print-restock]").forEach((b) => {
      b.addEventListener("click", () => {
        if (!b.dataset.printRestock) return;
        openRestockReceiptModal(b.dataset.printRestock, true, false);
      });
    });
  }

  function addRestockRow(presetProdId = "", presetQty = 10) {
    const usedIds = new Set(readRestockRows().map((r) => r.produk_id));
    const fallbackProd =
      presetProdId ||
      state.products.find((p) => p.aktif && !usedIds.has(p.id))?.id ||
      "";
    const row = document.createElement("div");
    row.className = "restock-row";
    row.innerHTML = `
      <div class="restock-row-top">
        <select class="input input-sm restock-prod" required></select>
        <button type="button" class="btn btn-sm btn-danger-outline restock-del" title="Hapus baris">&times;</button>
      </div>
      <div class="restock-row-bottom">
        <span class="restock-delta-preview"></span>
        <div class="restock-qty-group">
          <button type="button" class="restock-step-dec" title="Kurangi 1">-</button>
          <input type="number" class="input input-sm restock-qty mono" min="1" step="1" value="${Math.max(1, Number(presetQty) || 10)}" required />
          <button type="button" class="restock-step-inc" title="Tambah 1">+</button>
        </div>
      </div>
    `;
    const prodSel = row.querySelector(".restock-prod");
    const qtyInp = row.querySelector(".restock-qty");
    const delBtn = row.querySelector(".restock-del");
    const decBtn = row.querySelector(".restock-step-dec");
    const incBtn = row.querySelector(".restock-step-inc");
    syncRestockProductSelectOptions(prodSel, fallbackProd);
    if (prodSel) prodSel.addEventListener("change", syncRestockLiveIndicators);
    if (qtyInp) qtyInp.addEventListener("input", syncRestockLiveIndicators);
    if (decBtn && qtyInp)
      decBtn.addEventListener("click", () => {
        qtyInp.value = String(Math.max(1, (Number(qtyInp.value) || 1) - 1));
        syncRestockLiveIndicators();
      });
    if (incBtn && qtyInp)
      incBtn.addEventListener("click", () => {
        qtyInp.value = String(Math.max(1, (Number(qtyInp.value) || 0) + 1));
        syncRestockLiveIndicators();
      });
    if (delBtn)
      delBtn.addEventListener("click", () => {
        row.remove();
        syncRestockLiveIndicators();
      });
    document.getElementById("restockRows").appendChild(row);
    syncRestockLiveIndicators();
  }

  function readRestockRows() {
    return Array.from(
      document.querySelectorAll("#restockRows .restock-row"),
    ).map((r) => {
      const rawQty = r.querySelector(".restock-qty").value.trim();
      const qty = /^\d+$/.test(rawQty) ? Number(rawQty) : NaN;
      return {
        produk_id: r.querySelector(".restock-prod").value,
        qty,
      };
    });
  }

  function validateRestockForm() {
    const errEl = document.getElementById("restockFormError");
    const showErr = (msg) => {
      errEl.textContent = msg;
      errEl.hidden = false;
      return { ok: false, error: msg };
    };

    const toko_id = document.getElementById("restockStore").value.trim();
    const store = getStore(toko_id);
    if (!toko_id || !store) {
      return showErr("Toko tujuan wajib dipilih.");
    }
    if (!store.aktif) {
      return showErr(
        "Lokasi tujuan sedang nonaktif dan tidak dapat menerima restock.",
      );
    }

    const tanggal = document.getElementById("restockDate").value.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) {
      return showErr("Tanggal restock wajib diisi dengan format yang valid.");
    }

    const rows = readRestockRows();
    if (!rows.length) {
      return showErr(
        "Minimal 1 baris produk dengan kuantitas > 0 harus diisi.",
      );
    }
    for (const r of rows) {
      if (!r.produk_id) {
        return showErr("Produk pada setiap baris restock wajib dipilih.");
      }
      if (!Number.isInteger(r.qty) || r.qty <= 0) {
        return showErr("Kuantitas restock harus bilangan bulat lebih dari 0.");
      }
    }

    const catatan = document.getElementById("restockNote").value.trim();
    if (catatan.length > 200) {
      return showErr("Catatan maksimal 200 karakter.");
    }

    errEl.hidden = true;
    return { ok: true, store, toko_id, tanggal, items: rows, catatan };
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

  function renderProductsView() {
    const q = document
      .getElementById("prodSearchInput")
      .value.trim()
      .toLowerCase();
    const statusFilter = document.getElementById("prodStatusFilter").value;
    let list = state.products;
    if (statusFilter === "active") list = list.filter((p) => p.aktif);
    if (statusFilter === "inactive") list = list.filter((p) => !p.aktif);
    if (q)
      list = list.filter(
        (p) =>
          p.nama.toLowerCase().includes(q) || p.kode.toLowerCase().includes(q),
      );

    document.getElementById("prodCountLabel").textContent =
      `${list.length} produk ditampilkan`;
    document.getElementById("adminProductsBody").innerHTML = list.length
      ? list
          .map((p) => {
            const coPct = Number(p.diskon_perusahaan_persen) || 0;
            const coNom = Number(p.diskon_perusahaan_nominal) || 0;
            const coDisc = calcDiscPerUnit(p.harga_jual, coPct, coNom);
            const discBadges = [];
            if (coDisc > 0)
              discBadges.push(
                `<span class="badge badge-emerald">Diskon ${formatRuleAmount(coPct, coNom)}/pcs &rarr; ${formatRp(p.harga_jual - coDisc)}</span>`,
              );
            return `
          <tr>
            <td class="mono">${escapeHtml(p.kode)}</td>
            <td><strong>${escapeHtml(p.nama)}</strong></td>
            <td>${escapeHtml(p.satuan)}</td>
            <td class="mono"><strong>${formatRp(p.harga_jual)}</strong></td>
            <td><div class="disc-badge-col">${discBadges.length ? discBadges.join("") : '<span style="color:var(--ink-muted);font-size:0.78rem;">Harga Normal</span>'}</div></td>
            <td class="mono">${formatNum(getProductNationalStock(p.id))}</td>
            <td><span class="badge ${p.aktif ? "badge-emerald" : "badge-danger"}">${p.aktif ? "Aktif" : "Nonaktif"}</span></td>
            <td>
              <div class="btn-group-inline">
                <button type="button" class="btn btn-sm btn-outline" data-edit-prod="${escapeHtml(p.id)}">Edit</button>
                <button type="button" class="btn btn-sm btn-danger-outline" data-toggle-prod="${escapeHtml(p.id)}">${p.aktif ? "Nonaktifkan" : "Aktifkan"}</button>
              </div>
            </td>
          </tr>
        `;
          })
          .join("")
      : '<tr><td colspan="8" style="text-align:center;color:var(--ink-muted);">Tidak ada produk ditemukan.</td></tr>';

    document
      .querySelectorAll("[data-edit-prod]")
      .forEach((b) =>
        b.addEventListener("click", () =>
          openProductModal(getProduct(b.dataset.editProd)),
        ),
      );
    document.querySelectorAll("[data-toggle-prod]").forEach((b) => {
      b.addEventListener("click", async () => {
        if (!requireOnline("ubah status produk")) return;
        const p = getProduct(b.dataset.toggleProd);
        if (!p) return;
        try {
          await apiFetch(`/api/products/${p.id}/status`, {
            method: "PATCH",
            body: JSON.stringify({ aktif: !p.aktif }),
          });
          showToast(
            `Produk "${p.nama}" ${!p.aktif ? "diaktifkan" : "dinonaktifkan"}.`,
          );
          await syncFromServer();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  }

  function syncProductDiscInputBounds() {
    const typeEl = document.getElementById("prodCompanyDiscType");
    const valEl = document.getElementById("prodCompanyDiscValue");
    if (typeEl.value === "percent") {
      valEl.max = "99";
      valEl.placeholder = "0 - 99";
    } else {
      valEl.removeAttribute("max");
      valEl.placeholder = "Nominal Rp / pcs";
    }
  }

  function updateProductDiscountPreview() {
    syncProductDiscInputBounds();
    const price = Number(document.getElementById("prodPriceInput").value) || 0;
    const coType = document.getElementById("prodCompanyDiscType").value;
    const coVal =
      Number(document.getElementById("prodCompanyDiscValue").value) || 0;
    const preview = document.getElementById("prodDiscountPreview");
    if (price <= 0) {
      preview.textContent =
        "Masukkan harga jual normal untuk melihat simulasi harga setoran per pcs.";
      return;
    }
    const parts = [`<strong>Normal:</strong> ${formatRp(price)}/pcs`];
    const coPct = coType === "percent" ? coVal : 0;
    const coNom = coType === "nominal" ? coVal : 0;
    const coDisc = calcDiscPerUnit(price, coPct, coNom);
    if (coDisc > 0) {
      const lbl = coType === "nominal" ? formatRp(coNom) : `${coPct}%`;
      parts.push(`<strong>Diskon/pcs (${lbl}):</strong> -${formatRp(coDisc)}`);
      parts.push(
        `<strong>Setoran Netto:</strong> ${formatRp(price - coDisc)}/pcs`,
      );
    } else if (coType === "nominal" && coNom >= price) {
      parts.push(
        '<span style="color:var(--color-error);">Potongan per pcs harus &lt; harga normal</span>',
      );
    } else {
      parts.push(`<strong>Setoran:</strong> ${formatRp(price)}/pcs`);
    }
    preview.innerHTML = parts.join(" &nbsp;&middot;&nbsp; ");
  }

  function openProductModal(prod = null) {
    if (!requireOnline("kelola produk")) return;
    document.getElementById("productFormError").hidden = true;
    document.getElementById("productModalTitle").textContent = prod
      ? "Edit Produk"
      : "Tambah Produk Baru";
    document.getElementById("productEditId").value = prod ? prod.id : "";
    document.getElementById("prodCodeInput").value = prod ? prod.kode : "";
    document.getElementById("prodUnitInput").value = prod
      ? prod.satuan
      : "botol";
    document.getElementById("prodNameInput").value = prod ? prod.nama : "";
    document.getElementById("prodPriceInput").value = prod
      ? prod.harga_jual
      : "";

    const hasCoNom = prod && Number(prod.diskon_perusahaan_nominal) > 0;
    document.getElementById("prodCompanyDiscType").value = hasCoNom
      ? "nominal"
      : "percent";
    document.getElementById("prodCompanyDiscValue").value = prod
      ? hasCoNom
        ? prod.diskon_perusahaan_nominal
        : prod.diskon_perusahaan_persen || 0
      : 0;

    updateProductDiscountPreview();
    document.getElementById("productModal").hidden = false;
  }

  function renderUsersView() {
    document.getElementById("adminUsersBody").innerHTML = state.users
      .map(
        (u) => `
      <tr>
        <td><strong>${escapeHtml(u.nama)}</strong></td>
        <td class="mono">${escapeHtml(u.username)}</td>
        <td class="mono">${u.email ? escapeHtml(u.email) : '<span style="color:var(--ink-muted)">Belum diatur</span>'}</td>
        <td><span class="badge ${u.peran === "admin" ? "badge-emerald" : "badge-neutral"}">${escapeHtml(String(u.peran || "").toUpperCase())}</span></td>
        <td><span class="badge ${u.aktif ? "badge-emerald" : "badge-danger"}">${u.aktif ? "Aktif" : "Nonaktif"}</span></td>
        <td><span class="badge ${u.sesi_aktif ? "badge-emerald" : "badge-neutral"}">${u.sesi_aktif ? "Sesi Aktif" : "Dicabut"}</span></td>
        <td>
          <div class="btn-group-inline">
            <button type="button" class="btn btn-sm btn-outline" data-edit-user="${escapeHtml(u.id)}">Edit</button>
            <button type="button" class="btn btn-sm btn-outline" data-reset-pw="${escapeHtml(u.id)}">${u.peran === "user" ? "Reset PIN" : "Reset Password"}</button>
            <button type="button" class="btn btn-sm btn-danger-outline" data-toggle-user="${escapeHtml(u.id)}">${u.aktif ? "Nonaktifkan" : "Aktifkan"}</button>
            ${u.id !== currentAdminUser?.id ? `<button type="button" class="btn btn-sm btn-danger" data-delete-user="${escapeHtml(u.id)}">Hapus</button>` : ""}
          </div>
        </td>
      </tr>
    `,
      )
      .join("");

    document
      .querySelectorAll("[data-edit-user]")
      .forEach((b) =>
        b.addEventListener("click", () =>
          openUserModal(state.users.find((u) => u.id === b.dataset.editUser)),
        ),
      );
    document.querySelectorAll("[data-reset-pw]").forEach((b) => {
      b.addEventListener("click", async () => {
        if (!requireOnline("reset PIN / password")) return;
        const targetUser = state.users.find((x) => x.id === b.dataset.resetPw);
        try {
          const res = await apiFetch(
            `/api/users/${b.dataset.resetPw}/reset-password`,
            { method: "POST", body: JSON.stringify({}) },
          );
          showToast(
            targetUser?.peran === "user"
              ? `PIN Sales ${targetUser.username} direset ke ${res.defaultPin || "1234"} & sesi lama dicabut.`
              : "Password direset (scrypt hash diperbarui) & sesi lama dicabut.",
          );
          await syncFromServer();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
    document.querySelectorAll("[data-toggle-user]").forEach((b) => {
      b.addEventListener("click", async () => {
        if (!requireOnline("ubah status akun")) return;
        const u = state.users.find((x) => x.id === b.dataset.toggleUser);
        if (!u) return;
        try {
          await apiFetch(`/api/users/${u.id}/status`, {
            method: "PATCH",
            body: JSON.stringify({ aktif: !u.aktif }),
          });
          showToast(
            `Akun ${u.username} ${!u.aktif ? "diaktifkan" : "dinonaktifkan & sesinya dicabut"}.`,
          );
          await syncFromServer();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
    document.querySelectorAll("[data-delete-user]").forEach((b) => {
      b.addEventListener("click", async () => {
        const u = state.users.find((x) => x.id === b.dataset.deleteUser);
        await deleteUserAccount(u);
      });
    });
  }

  async function deleteUserAccount(user) {
    if (!user) return;
    if (!requireOnline("hapus akun")) return;
    if (currentAdminUser && user.id === currentAdminUser.id) {
      showToast(
        "Tidak dapat menghapus akun Anda sendiri yang sedang login.",
        "error",
      );
      return;
    }
    const roleLabel = user.peran === "user" ? "Sales" : "Admin";
    const ok =
      typeof confirm === "function"
        ? confirm(
            `Hapus akun ${roleLabel} "${user.nama}" (${user.username})?\n\nSesi login akun ini akan langsung dicabut. Riwayat transaksi/mutasi yang sudah pernah dicatat tetap tersimpan rapi di laporan.`,
          )
        : true;
    if (!ok) return;
    try {
      const res = await apiFetch(`/api/users/${user.id}`, { method: "DELETE" });
      showToast(
        res.archived_history
          ? `Akun ${roleLabel} ${user.username} dihapus; riwayat transaksi tetap dipertahankan.`
          : `Akun ${roleLabel} ${user.username} berhasil dihapus permanen.`,
      );
      await syncFromServer();
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function syncUserCredentialFieldUi() {
    const editId = document.getElementById("userEditId")?.value || "";
    const role =
      document.getElementById("userRoleInput")?.value === "admin"
        ? "admin"
        : "user";
    const lbl = document.getElementById("userPasswordLabel");
    const inp = document.getElementById("userPasswordInput");
    const hint = document.getElementById("userPasswordHint");
    if (!inp) return;
    if (role === "user") {
      inp.type = "text";
      inp.classList.add("input-pin-masked");
      inp.value = inp.value.replace(/\D/g, "");
      inp.setAttribute("inputmode", "numeric");
      inp.setAttribute("minlength", "4");
      inp.setAttribute("pattern", "[0-9]*");
      if (lbl)
        lbl.textContent = editId
          ? "PIN Sales Baru (Opsional, Min. 4 Angka)"
          : "PIN Sales Awal (Min. 4 Angka) *";
      if (hint)
        hint.textContent =
          "Akun Sales wajib menggunakan PIN angka minimal 4 digit (hanya angka 0-9). Default reset: 1234.";
    } else {
      inp.type = "password";
      inp.classList.remove("input-pin-masked");
      inp.setAttribute("inputmode", "text");
      inp.setAttribute("minlength", "8");
      inp.removeAttribute("pattern");
      if (lbl)
        lbl.textContent = editId
          ? "Password Admin Baru (Opsional, Min. 8 Karakter)"
          : "Password Admin (Min. 8 Karakter) *";
      if (hint)
        hint.textContent =
          "Akun Admin wajib menggunakan password minimal 8 karakter.";
    }
  }

  function openUserModal(user = null) {
    if (!requireOnline("kelola akun")) return;
    document.getElementById("userFormError").hidden = true;
    document.getElementById("userModalTitle").textContent = user
      ? `Edit Akun, Username & ${user.peran === "user" ? "PIN" : "Password"}: ${user.username}`
      : "Buat Akun Pengguna Baru";
    document.getElementById("userEditId").value = user ? user.id : "";
    document.getElementById("userFullNameInput").value = user ? user.nama : "";
    document.getElementById("userUsernameInput").value = user
      ? user.username
      : "";
    const emailEl = document.getElementById("userEmailInput");
    if (emailEl) {
      emailEl.value = user
        ? user.email ||
          (String(user.username || "").includes("@") ? user.username : "")
        : "";
    }
    document.getElementById("userRoleInput").value = user ? user.peran : "user";
    document.getElementById("userPasswordInput").value = "";
    syncUserCredentialFieldUi();
    document.getElementById("userModal").hidden = false;
  }

  function renderDepositStatusCell(rec) {
    if (rec.status === "konflik_stok") {
      return '<span class="badge badge-danger">Konflik Stok</span>';
    }
    if (rec.setoran_diterima) {
      const who = rec.setoran_diterima_oleh
        ? `Oleh ${escapeHtml(rec.setoran_diterima_oleh)}`
        : "Terverifikasi";
      const when = rec.setoran_diterima_pada
        ? ` · ${formatDateTime(rec.setoran_diterima_pada)}`
        : "";
      const note = rec.catatan_setoran
        ? `<div style="font-size:0.7rem;color:var(--ink-secondary);margin-top:0.12rem;">Catatan: ${escapeHtml(rec.catatan_setoran)}</div>`
        : "";
      return `<span class="badge badge-emerald">Uang Diterima ✓</span><div style="font-size:0.7rem;color:var(--ink-muted);margin-top:0.15rem;">${who}${when}</div>${note}`;
    }
    const note = rec.catatan_setoran
      ? `<div style="font-size:0.7rem;color:var(--ink-muted);margin-top:0.12rem;">Catatan: ${escapeHtml(rec.catatan_setoran)}</div>`
      : "";
    return `<span class="badge badge-amber">Menunggu Setoran</span>${note}`;
  }

  function openVerifyDepositModal(kind, id) {
    if (!requireOnline("verifikasi setoran")) return;
    const isManual = kind === "manual";
    const rec = isManual
      ? (state.manualSales || []).find((m) => m.id === id)
      : state.transactions.find((t) => t.id === id);
    if (!rec) return;
    if (!isManual && rec.status === "konflik_stok") {
      showToast(
        "Konflik stok harus direkonsiliasi terlebih dahulu sebelum verifikasi setoran.",
        "warning",
      );
      return;
    }

    activeVerifyDeposit = { kind: isManual ? "manual" : "tx", id };
    const metaEl = document.getElementById("verifyDepositMeta");
    const storeOrBuyerLabel = isManual
      ? `<strong>Pembeli (Petani):</strong> ${escapeHtml(rec.nama_pembeli || "-")} (${escapeHtml(rec.telepon_pembeli || "-")})`
      : `<strong>Toko:</strong> ${escapeHtml(getStore(rec.toko_id)?.nama || rec.toko_nama || "-")}`;
    const currentStatus = rec.setoran_diterima
      ? `<span class="badge badge-emerald">Uang Diterima ✓</span> <small style="color:var(--ink-muted);">${escapeHtml(rec.setoran_diterima_oleh || "Admin")}${rec.setoran_diterima_pada ? ` · ${formatDateTime(rec.setoran_diterima_pada)}` : ""}</small>`
      : '<span class="badge badge-amber">Menunggu Verifikasi Uang Diterima</span>';

    metaEl.innerHTML = `
      <div><strong>Nomor Nota:</strong> <span class="mono">${escapeHtml(rec.nomor_nota)}</span> · <strong>Jenis:</strong> ${isManual ? "Penjualan Manual Petani" : "Setoran Stok Toko"}</div>
      <div><strong>Sales / Petugas:</strong> ${escapeHtml(rec.petugas || "-")} · ${storeOrBuyerLabel}</div>
      <div><strong>Nominal Setoran:</strong> <strong class="mono" style="color:var(--color-primary);">${formatRp(rec.total)}</strong> · <strong>Waktu:</strong> ${formatDateTime(rec.waktu_kejadian)}</div>
      <div style="margin-top:0.2rem;"><strong>Status Saat Ini:</strong> ${currentStatus}</div>
    `;

    document.getElementById("verifyDepositNote").value =
      rec.catatan_setoran || "";
    document.getElementById("verifyDepositError").hidden = true;
    document.getElementById("revertDepositBtn").hidden = !rec.setoran_diterima;
    document.getElementById("confirmVerifyDepositBtn").textContent =
      rec.setoran_diterima
        ? "Simpan Catatan Diterima ✓"
        : "Konfirmasi Uang Diterima ✓";
    document.getElementById("verifyDepositModal").hidden = false;
  }

  function renderTransactionsView() {
    const txPeriodEl = document.getElementById("txPeriodFilter");
    const periodMode = txPeriodEl?.value || "1m";
    const cutoffMs = getLastMonthCutoffMs();
    const periodBadge = document.getElementById("adminTxPeriodBadge");
    if (periodBadge) {
      periodBadge.textContent =
        periodMode === "all" ? "Semua Riwayat" : "1 Bulan Terakhir";
    }
    const rawTx = state.transactions || [];
    const rawManual = state.manualSales || [];
    const allTx = sortByReceiptDateDesc(
      periodMode === "all"
        ? rawTx
        : rawTx.filter((t) =>
            isWithinLastMonth(t.waktu_kejadian || t.dibuat_pada, cutoffMs),
          ),
    );
    const allManual = sortByReceiptDateDesc(
      periodMode === "all"
        ? rawManual
        : rawManual.filter((m) =>
            isWithinLastMonth(m.waktu_kejadian || m.dibuat_pada, cutoffMs),
          ),
    );
    const eligibleTx = allTx.filter((t) => t.status !== "konflik_stok");
    const pendingStore = eligibleTx.filter((t) => !t.setoran_diterima);
    const verifiedStore = eligibleTx.filter((t) => Boolean(t.setoran_diterima));
    const pendingManual = allManual.filter((m) => !m.setoran_diterima);
    const verifiedManual = allManual.filter((m) => Boolean(m.setoran_diterima));
    const sumTotal = (arr) =>
      arr.reduce((s, r) => s + (Number(r.total) || 0), 0);

    const pStoreAmt = sumTotal(pendingStore);
    const pManualAmt = sumTotal(pendingManual);
    const vTotalAmt = sumTotal(verifiedStore) + sumTotal(verifiedManual);
    const pTotalCount = pendingStore.length + pendingManual.length;
    const vTotalCount = verifiedStore.length + verifiedManual.length;

    const el = (id) => document.getElementById(id);
    if (el("txPendingStoreAmt"))
      el("txPendingStoreAmt").textContent = formatRp(pStoreAmt);
    if (el("txPendingStoreCount"))
      el("txPendingStoreCount").textContent =
        `${pendingStore.length} nota menunggu`;
    if (el("txPendingStoreCard"))
      el("txPendingStoreCard").classList.toggle(
        "is-alert",
        pendingStore.length > 0,
      );

    if (el("txPendingManualAmt"))
      el("txPendingManualAmt").textContent = formatRp(pManualAmt);
    if (el("txPendingManualCount"))
      el("txPendingManualCount").textContent =
        `${pendingManual.length} nota menunggu`;
    if (el("txPendingManualCard"))
      el("txPendingManualCard").classList.toggle(
        "is-alert",
        pendingManual.length > 0,
      );

    if (el("txPendingTotalAmt"))
      el("txPendingTotalAmt").textContent = formatRp(pStoreAmt + pManualAmt);
    if (el("txPendingTotalCount"))
      el("txPendingTotalCount").textContent = `${pTotalCount} tagihan menunggu`;
    if (el("txPendingTotalCard"))
      el("txPendingTotalCard").classList.toggle("is-alert", pTotalCount > 0);

    if (el("txVerifiedTotalAmt"))
      el("txVerifiedTotalAmt").textContent = formatRp(vTotalAmt);
    if (el("txVerifiedTotalCount"))
      el("txVerifiedTotalCount").textContent =
        `${vTotalCount} nota terverifikasi`;

    const txStoreF = document.getElementById("txStoreFilter");
    const prevStoreF = txStoreF.value || "all";
    const storeMap = new Map();
    state.stores.forEach((s) => storeMap.set(s.id, { id: s.id, nama: s.nama }));
    allTx.forEach((t) => {
      if (t.toko_id && !storeMap.has(t.toko_id)) {
        storeMap.set(t.toko_id, {
          id: t.toko_id,
          nama: t.toko_nama || t.toko_id,
        });
      }
    });
    txStoreF.innerHTML =
      '<option value="all">Semua Toko</option>' +
      Array.from(storeMap.values())
        .map(
          (s) =>
            `<option value="${escapeHtml(s.id)}">${escapeHtml(s.nama)}</option>`,
        )
        .join("");
    txStoreF.value = [...txStoreF.options].some((o) => o.value === prevStoreF)
      ? prevStoreF
      : "all";

    const statusF = document.getElementById("txStatusFilter").value;
    const depositF = document.getElementById("txDepositFilter")?.value || "all";
    let txList = allTx;
    if (txStoreF.value !== "all")
      txList = txList.filter((t) => t.toko_id === txStoreF.value);
    if (statusF !== "all") txList = txList.filter((t) => t.status === statusF);
    if (depositF === "pending")
      txList = txList.filter((t) => !t.setoran_diterima);
    else if (depositF === "diterima")
      txList = txList.filter((t) => Boolean(t.setoran_diterima));

    document.getElementById("adminTxBody").innerHTML = txList.length
      ? txList
          .map(
            (t) => `
          <tr class="ui-table-row">
            <td class="ui-table-cell font-medium mono">${escapeHtml(t.nomor_nota)}</td>
            <td class="ui-table-cell mono">${formatDateTime(t.waktu_kejadian, getStore(t.toko_id)?.zona_waktu)}</td>
            <td class="ui-table-cell">${escapeHtml(getStore(t.toko_id)?.nama || t.toko_nama || "-")}</td>
            <td class="ui-table-cell">${escapeHtml(t.petugas)}</td>
            <td class="ui-table-cell">${escapeHtml(t.nama_pembeli || "Umum")}</td>
            <td class="ui-table-cell"><span class="badge ${t.status === "selesai" ? "badge-emerald" : t.status === "konflik_stok" ? "badge-danger" : "badge-amber"}">${escapeHtml(t.status)}</span></td>
            <td class="ui-table-cell">${renderDepositStatusCell(t)}</td>
            <td class="ui-table-cell text-right mono"><strong>${formatRp(t.total)}</strong>${t.total_diskon > 0 ? `<div style="font-size:0.7rem;color:var(--color-success);font-weight:700;">Hemat ${formatRp(t.total_diskon)}</div>` : ""}</td>
            <td class="ui-table-cell text-right">
              <div style="display:flex;justify-content:flex-end;gap:0.35rem;flex-wrap:wrap;">
                <button type="button" class="btn btn-sm ${t.setoran_diterima ? "btn-outline" : "btn-primary"}" data-verify-tx="${escapeHtml(t.id)}" ${t.status === "konflik_stok" ? "disabled" : ""}>${t.setoran_diterima ? "Ubah / Batalkan" : "Verifikasi Terima"}</button>
                <button type="button" class="btn btn-sm btn-outline" data-reprint-tx="${escapeHtml(t.id)}">Cetak Salinan</button>
              </div>
            </td>
          </tr>
        `,
          )
          .join("")
      : '<tr class="ui-table-row"><td colspan="9" class="ui-table-empty">Tidak ada transaksi cocok.</td></tr>';

    const adminTxFooter = document.getElementById("adminTxFooter");
    if (adminTxFooter) {
      const txSum = txList.reduce((s, t) => s + (Number(t.total) || 0), 0);
      adminTxFooter.innerHTML = txList.length
        ? `<tr class="ui-table-row"><td colspan="7">Total (${txList.length} transaksi setoran)</td><td class="text-right mono">${formatRp(txSum)}</td><td></td></tr>`
        : "";
    }

    document.querySelectorAll("[data-verify-tx]").forEach((b) => {
      b.addEventListener("click", () =>
        openVerifyDepositModal("tx", b.dataset.verifyTx),
      );
    });
    document.querySelectorAll("[data-reprint-tx]").forEach((b) => {
      b.addEventListener("click", async () => {
        await openTransactionReceiptModal(b.dataset.reprintTx);
      });
    });

    const manualBody = document.getElementById("adminManualSalesBody");
    const manualFooter = document.getElementById("adminManualSalesFooter");
    if (manualBody) {
      const manDepositF =
        document.getElementById("manualDepositFilter")?.value || "all";
      let mList = allManual;
      if (manDepositF === "pending")
        mList = mList.filter((m) => !m.setoran_diterima);
      else if (manDepositF === "diterima")
        mList = mList.filter((m) => Boolean(m.setoran_diterima));
      manualBody.innerHTML = mList.length
        ? mList
            .map((m) => {
              const gratisQty = (m.items || []).reduce(
                (sum, it) => sum + (it.is_gratis ? Number(it.qty) || 0 : 0),
                0,
              );
              const discTotal = Number(
                m.total_diskon ??
                  (m.diskon_item || 0) + (m.diskon_nota_nominal || 0),
              );
              const discBadges = [];
              if (discTotal > 0)
                discBadges.push(
                  `<span class="badge badge-emerald">Hemat ${formatRp(discTotal)}</span>`,
                );
              if (gratisQty > 0)
                discBadges.push(
                  `<span class="badge badge-amber">Bonus ${formatNum(gratisQty)} Gratis</span>`,
                );
              return `
              <tr class="ui-table-row">
                <td class="ui-table-cell font-medium mono">${escapeHtml(m.nomor_nota)}</td>
                <td class="ui-table-cell mono">${formatDateTime(m.waktu_kejadian)}</td>
                <td class="ui-table-cell">${escapeHtml(m.petugas || "-")}</td>
                <td class="ui-table-cell"><strong>${escapeHtml(m.nama_pembeli)}</strong><div class="mono" style="font-size:0.75rem;color:var(--ink-muted);">${escapeHtml(m.telepon_pembeli)}</div></td>
                <td class="ui-table-cell" style="max-width:220px;font-size:0.8rem;white-space:normal;">${escapeHtml(m.alamat_pembeli)}${m.catatan ? `<div style="font-size:0.72rem;color:var(--ink-muted);">Catatan: ${escapeHtml(m.catatan)}</div>` : ""}</td>
                <td class="ui-table-cell">${discBadges.length ? discBadges.join(" ") : '<span style="color:var(--ink-muted);">-</span>'}</td>
                <td class="ui-table-cell">${renderDepositStatusCell(m)}</td>
                <td class="ui-table-cell text-right mono"><strong>${formatRp(m.total)}</strong></td>
                <td class="ui-table-cell text-right">
                  <div style="display:flex;justify-content:flex-end;gap:0.35rem;flex-wrap:wrap;">
                    <button type="button" class="btn btn-sm ${m.setoran_diterima ? "btn-outline" : "btn-primary"}" data-verify-manual="${escapeHtml(m.id)}">${m.setoran_diterima ? "Ubah / Batalkan" : "Verifikasi Terima"}</button>
                    <button type="button" class="btn btn-sm btn-outline" data-reprint-manual="${escapeHtml(m.id)}">Cetak Salinan</button>
                  </div>
                </td>
              </tr>
            `;
            })
            .join("")
        : '<tr class="ui-table-row"><td colspan="9" class="ui-table-empty">Belum ada transaksi penjualan petani manual.</td></tr>';

      if (manualFooter) {
        const manSum = mList.reduce((s, m) => s + (Number(m.total) || 0), 0);
        manualFooter.innerHTML = mList.length
          ? `<tr class="ui-table-row"><td colspan="7">Total (${mList.length} penjualan petani)</td><td class="text-right mono">${formatRp(manSum)}</td><td></td></tr>`
          : "";
      }

      manualBody.querySelectorAll("[data-verify-manual]").forEach((b) => {
        b.addEventListener("click", () =>
          openVerifyDepositModal("manual", b.dataset.verifyManual),
        );
      });
      manualBody.querySelectorAll("[data-reprint-manual]").forEach((b) => {
        b.addEventListener("click", async () => {
          await openManualReceiptModal(b.dataset.reprintManual);
        });
      });
    }
  }

  function updateAdminSaleHint() {
    const storeId = document.getElementById("adminSaleStore").value;
    const prodId = document.getElementById("adminSaleProduct").value;
    const prod = getProduct(prodId);
    const avail = getStock(storeId, prodId);
    const hint = document.getElementById("adminSaleStockHint");
    const modeSel = document.getElementById("adminSaleDiscountMode");
    const optAuto = modeSel.querySelector('option[value="auto"]');
    const optNormal = modeSel.querySelector('option[value="normal"]');

    const coPct = prod ? Number(prod.diskon_perusahaan_persen) || 0 : 0;
    const coNom = prod ? Number(prod.diskon_perusahaan_nominal) || 0 : 0;
    const coDisc = prod ? calcDiscPerUnit(prod.harga_jual, coPct, coNom) : 0;
    const hasCoRule = coDisc > 0;

    if (prod) {
      hint.textContent = `Harga normal: ${formatRp(prod.harga_jual)} · Stok toko: ${formatNum(avail)} unit${hasCoRule ? ` · Diskon tetap/pcs: ${formatRuleAmount(coPct, coNom).replace("-", "")} (Setoran ${formatRp(prod.harga_jual - coDisc)}/pcs)` : ""}`;
      if (optAuto) {
        optAuto.textContent = hasCoRule
          ? `Diskon Tetap Produk (${formatRuleAmount(coPct, coNom).replace("-", "")}/pcs)`
          : "Harga Normal / Pcs";
      }
      if (optNormal) {
        optNormal.disabled = !hasCoRule;
        if (modeSel.value === "normal" && !hasCoRule) modeSel.value = "auto";
      }
    } else {
      hint.textContent = "-";
    }

    const mode = modeSel.value;
    document.getElementById("adminSaleManualDiscWrap").hidden =
      mode !== "manual_percent";
    document.getElementById("adminSaleManualNomWrap").hidden =
      mode !== "manual_nominal";
    document.getElementById("adminSaleSpecialPriceWrap").hidden =
      mode !== "special_price";

    const previewEl = document.getElementById("adminSaleTotalPreview");
    if (!prod) {
      previewEl.textContent = "-";
      return;
    }
    const rawQty = document.getElementById("adminSaleQty").value.trim();
    const qty = /^\d+$/.test(rawQty) && Number(rawQty) > 0 ? Number(rawQty) : 1;
    let unitPrice = prod.harga_jual;
    let label = "Harga Normal / Pcs";
    if (mode === "special_price") {
      const sp = Number(document.getElementById("adminSaleSpecialPrice").value);
      if (Number.isInteger(sp) && sp > 0) {
        unitPrice = sp;
        label = sp < prod.harga_jual ? "Harga Khusus Admin" : "Harga Khusus";
      }
    } else if (mode === "manual_percent") {
      const rawPct = document
        .getElementById("adminSaleManualDiscPct")
        .value.trim();
      const pct = rawPct === "" ? 0 : Number(rawPct);
      if (Number.isInteger(pct) && pct >= 0 && pct <= 99) {
        unitPrice =
          pct > 0
            ? Math.max(1, Math.round((prod.harga_jual * (100 - pct)) / 100))
            : prod.harga_jual;
        label = pct > 0 ? `Custom Diskon (${pct}%/pcs)` : "Harga Normal (0%)";
      }
    } else if (mode === "manual_nominal") {
      const rawNom = document
        .getElementById("adminSaleManualDiscNom")
        .value.trim();
      const nom = rawNom === "" ? 0 : Number(rawNom);
      if (Number.isInteger(nom) && nom >= 0 && nom < prod.harga_jual) {
        unitPrice = nom > 0 ? prod.harga_jual - nom : prod.harga_jual;
        label =
          nom > 0
            ? `Custom Potongan (${formatRp(nom)}/pcs)`
            : "Harga Normal (Rp0)";
      } else if (rawNom !== "") {
        label = "Potongan melebihi harga normal";
      }
    } else if (mode === "auto" && coDisc > 0) {
      unitPrice = prod.harga_jual - coDisc;
      label = `Diskon Tetap Produk (${formatRuleAmount(coPct, coNom).replace("-", "")}/pcs)`;
    }
    const total = qty * unitPrice;
    const saved = Math.max(0, prod.harga_jual - unitPrice) * qty;
    previewEl.innerHTML = `<strong>Skema:</strong> ${escapeHtml(label)} · <strong>Setoran/Pcs:</strong> ${formatRp(unitPrice)} · <strong>Total Setoran (${qty}x):</strong> ${formatRp(total)}${saved > 0 ? ` <span style="color:var(--color-success);font-weight:700;">(Potongan ${formatRp(saved)})</span>` : ""}`;
  }

  function resetAdminSaleVerification() {
    const box = document.getElementById("adminSaleVerifyBox");
    const defAct = document.getElementById("adminSaleDefaultActions");
    const verAct = document.getElementById("adminSaleVerifyActions");
    if (box) box.hidden = true;
    if (defAct) defAct.hidden = false;
    if (verAct) verAct.hidden = true;
  }

  function openAdminSaleModal() {
    if (!requireOnline("catat penjualan admin")) return;
    const activeStores = state.stores.filter((s) => s.aktif);
    const activeProds = state.products.filter((p) => p.aktif);
    const storeSel = document.getElementById("adminSaleStore");
    const prodSel = document.getElementById("adminSaleProduct");
    storeSel.innerHTML = activeStores.length
      ? activeStores
          .map(
            (s) =>
              `<option value="${escapeHtml(s.id)}">${escapeHtml(s.nama)}</option>`,
          )
          .join("")
      : '<option value="">Tidak ada toko aktif</option>';
    prodSel.innerHTML = activeProds.length
      ? activeProds
          .map(
            (p) =>
              `<option value="${escapeHtml(p.id)}">${escapeHtml(p.nama)} (${formatRp(p.harga_jual)})</option>`,
          )
          .join("")
      : '<option value="">Tidak ada produk aktif</option>';
    document.getElementById("adminSaleBuyer").value = "";
    document.getElementById("adminSaleQty").value = "1";
    document.getElementById("adminSaleDiscountMode").value = "auto";
    document.getElementById("adminSaleManualDiscPct").value = "";
    document.getElementById("adminSaleManualDiscNom").value = "";
    document.getElementById("adminSaleSpecialPrice").value = "";
    document.getElementById("adminSaleFormError").hidden = true;
    resetAdminSaleVerification();
    updateAdminSaleHint();
    document.getElementById("adminSaleModal").hidden = false;
  }

  const AUDIT_ACTION_META = {
    "akses.ditolak": { label: "Akses Ditolak (403)", badge: "badge-danger" },
    "wilayah.tambah": { label: "Tambah Wilayah", badge: "badge-emerald" },
    "wilayah.ubah": { label: "Ubah Wilayah", badge: "badge-amber" },
    "wilayah.hapus": { label: "Hapus Wilayah", badge: "badge-danger" },
    "toko.tambah": { label: "Tambah Toko", badge: "badge-emerald" },
    "toko.ubah": { label: "Ubah Data Toko", badge: "badge-amber" },
    "toko.aktif": { label: "Aktifkan Toko", badge: "badge-emerald" },
    "toko.nonaktif": { label: "Nonaktifkan Toko", badge: "badge-danger" },
    "toko.tarik_stok": { label: "Tarik Stok Perusahaan", badge: "badge-amber" },
    "toko.hapus": { label: "Hapus Toko", badge: "badge-danger" },
    "produk.tambah": { label: "Tambah Produk", badge: "badge-emerald" },
    "produk.ubah": { label: "Ubah Produk", badge: "badge-amber" },
    "produk.ubah_harga": { label: "Ubah Harga Produk", badge: "badge-amber" },
    "produk.aktif": { label: "Aktifkan Produk", badge: "badge-emerald" },
    "produk.nonaktif": { label: "Nonaktifkan Produk", badge: "badge-danger" },
    "pengguna.tambah": { label: "Tambah Akun", badge: "badge-emerald" },
    "pengguna.ubah": { label: "Ubah Akun", badge: "badge-amber" },
    "pengguna.aktif": { label: "Aktifkan Akun", badge: "badge-emerald" },
    "pengguna.nonaktif": { label: "Nonaktifkan Akun", badge: "badge-danger" },
    "pengguna.reset_password": {
      label: "Reset Password",
      badge: "badge-amber",
    },
    "pengguna.hapus": { label: "Hapus Akun", badge: "badge-danger" },
    "restock.simpan": { label: "Simpan Stok Masuk", badge: "badge-emerald" },
    "setoran.verifikasi": {
      label: "Verifikasi Setoran Uang",
      badge: "badge-emerald",
    },
    "pengaturan.ubah": { label: "Ubah Pengaturan Nota", badge: "badge-amber" },
    "sinkronisasi.rekonsiliasi": {
      label: "Rekonsiliasi Konflik",
      badge: "badge-amber",
    },
    "integritas.audit": {
      label: "Cek Integritas Stok",
      badge: "badge-emerald",
    },
  };

  const AUDIT_FIELD_LABELS = {
    kode: "Kode SKU",
    nama: "Nama",
    satuan: "Satuan",
    harga_jual: "Harga Jual",
    diskon_perusahaan_persen: "Diskon Perusahaan (%)",
    diskon_perusahaan_nominal: "Potongan Perusahaan (Rp)",
    grosir_min_qty: "Min. Beli Grosir",
    grosir_diskon_persen: "Diskon Grosir (%)",
    grosir_diskon_nominal: "Potongan Grosir (Rp)",
    aktif: "Status",
    tipe: "Tipe Lokasi",
    alamat: "Alamat",
    nama_pic: "PIC",
    kontak_pic: "Kontak PIC",
    wilayah_id: "Wilayah",
    zona_waktu: "Zona Waktu",
    header_nota: "Header Nota",
    stok_tersisa: "Stok Tersisa",
    username: "Username",
    peran: "Peran",
    http_status: "Status HTTP",
    role: "Peran Peminta",
    aksi: "Endpoint",
    toko_id: "Lokasi",
    baris: "Jumlah Item",
    businessName: "Nama Usaha",
    businessAddress: "Alamat Usaha",
    businessPhone: "Telepon Usaha",
    defaultPaperWidth: "Lebar Kertas",
    footerLine1: "Catatan Kaki 1",
    footerLine2: "Catatan Kaki 2",
    status: "Status",
    catatan: "Catatan",
    pasangan_diperiksa: "Pasangan Diperiksa",
    selisih: "Selisih",
    password_reset: "Password",
  };

  function formatAuditValue(key, val) {
    if (val === null || val === undefined || val === "") return "—";
    if (key === "aktif") return val ? "Aktif" : "Nonaktif";
    if (
      key === "harga_jual" ||
      key === "diskon_perusahaan_nominal" ||
      key === "grosir_diskon_nominal"
    )
      return formatRp(Number(val) || 0);
    if (key === "diskon_perusahaan_persen" || key === "grosir_diskon_persen")
      return `${Number(val) || 0}%`;
    if (key === "grosir_min_qty")
      return Number(val) >= 2 ? `${formatNum(val)} unit` : "Nonaktif";
    if (key === "toko_id") return getStore(val)?.nama || String(val);
    if (key === "wilayah_id") return getRegionName(val);
    if (key === "peran" || key === "role")
      return val === "admin" ? "Admin" : "Sales / User";
    if (key === "tipe") return "Toko";
    if (key === "defaultPaperWidth") return `${val} mm`;
    if (key === "baris") return `${val} produk`;
    if (key === "stok_tersisa") return `${formatNum(val)} unit`;
    if (key === "password_reset") return val ? "Direset" : "—";
    if (typeof val === "boolean") return val ? "Ya" : "Tidak";
    return String(val);
  }

  function renderAuditDiffSummary(entry) {
    const oldObj =
      entry.nilai_lama && typeof entry.nilai_lama === "object"
        ? entry.nilai_lama
        : null;
    const newObj =
      entry.nilai_baru && typeof entry.nilai_baru === "object"
        ? entry.nilai_baru
        : null;
    if (!oldObj && !newObj) return "";

    const ignoredKeys = new Set(["id", "batch_id"]);
    const keys = [];
    const seen = new Set();
    [...Object.keys(oldObj || {}), ...Object.keys(newObj || {})].forEach(
      (k) => {
        if (!ignoredKeys.has(k) && !seen.has(k)) {
          seen.add(k);
          keys.push(k);
        }
      },
    );
    if (!keys.length) return "";

    const rows = [];
    if (oldObj && newObj) {
      const changed = keys.filter(
        (k) =>
          JSON.stringify(oldObj[k] ?? null) !==
          JSON.stringify(newObj[k] ?? null),
      );
      const targetKeys = changed.length ? changed : keys;
      targetKeys.forEach((k) => {
        const label = escapeHtml(AUDIT_FIELD_LABELS[k] || k);
        const newVal = escapeHtml(formatAuditValue(k, newObj[k]));
        if (!(k in oldObj)) {
          rows.push(
            `<div class="audit-change-row"><span class="audit-key">${label}</span><span class="audit-val">${newVal}</span></div>`,
          );
          return;
        }
        const oldVal = escapeHtml(formatAuditValue(k, oldObj[k]));
        if (oldVal === newVal) {
          rows.push(
            `<div class="audit-change-row"><span class="audit-key">${label}</span><span class="audit-val">${newVal}</span></div>`,
          );
        } else {
          rows.push(
            `<div class="audit-change-row"><span class="audit-key">${label}</span><span class="audit-vals"><del>${oldVal}</del> → <ins>${newVal}</ins></span></div>`,
          );
        }
      });
    } else {
      const srcObj = newObj || oldObj;
      keys.forEach((k) => {
        const label = escapeHtml(AUDIT_FIELD_LABELS[k] || k);
        const formatted = escapeHtml(formatAuditValue(k, srcObj[k]));
        rows.push(
          `<div class="audit-change-row"><span class="audit-key">${label}</span><span class="audit-val">${formatted}</span></div>`,
        );
      });
    }

    if (!rows.length) return "";
    const dangerClass = entry.aksi === "akses.ditolak" ? " is-danger" : "";
    return `<div class="audit-diff${dangerClass}">${rows.join("")}</div>`;
  }

  function sortMutationsChronoDesc(list) {
    return list.slice().sort((a, b) => {
      const ta = new Date(a.dibuat_pada || a.waktu_kejadian || 0).getTime();
      const tb = new Date(b.dibuat_pada || b.waktu_kejadian || 0).getTime();
      if (tb !== ta) return tb - ta;
      if (a.toko_id === b.toko_id && a.produk_id === b.produk_id) {
        return (Number(b.stok_sesudah) || 0) - (Number(a.stok_sesudah) || 0);
      }
      return 0;
    });
  }

  function renderAuditView() {
    const fStore = document.getElementById("mutasiFilterStore");
    const fProd = document.getElementById("mutasiFilterProduct");
    const prevStore = fStore.value || "all";
    const prevProd = fProd.value || "all";
    fStore.innerHTML =
      '<option value="all">Semua Lokasi</option>' +
      state.stores
        .map((s) => `<option value="${s.id}">${escapeHtml(s.nama)}</option>`)
        .join("");
    fProd.innerHTML =
      '<option value="all">Semua Produk</option>' +
      state.products
        .map(
          (p) =>
            `<option value="${p.id}">${escapeHtml(p.nama)} (${escapeHtml(p.kode)})</option>`,
        )
        .join("");
    fStore.value = [...fStore.options].some((o) => o.value === prevStore)
      ? prevStore
      : "all";
    fProd.value = [...fProd.options].some((o) => o.value === prevProd)
      ? prevProd
      : "all";

    const mutFilter = document.getElementById("mutasiFilterType").value;
    const storeId = fStore.value;
    const prodId = fProd.value;
    const fDate = document.getElementById("mutasiFilterDate").value;

    let mutList = sortMutationsChronoDesc(state.mutations || []);
    if (mutFilter === "masuk")
      mutList = mutList.filter((m) => m.jenis === "masuk");
    else if (mutFilter === "keluar_all")
      mutList = mutList.filter(
        (m) => m.jenis === "jual" || m.jenis === "keluar",
      );
    else if (mutFilter !== "all")
      mutList = mutList.filter((m) => m.jenis === mutFilter);
    if (storeId !== "all")
      mutList = mutList.filter((m) => m.toko_id === storeId);
    if (prodId !== "all")
      mutList = mutList.filter((m) => m.produk_id === prodId);
    if (fDate) {
      mutList = mutList.filter(
        (m) =>
          String(m.waktu_kejadian || m.dibuat_pada || "").slice(0, 10) ===
          fDate,
      );
    }

    let sumIn = 0;
    let sumOut = 0;
    mutList.forEach((m) => {
      const delta = Number(m.jumlah_perubahan) || 0;
      if (delta >= 0) sumIn += delta;
      else sumOut += Math.abs(delta);
    });
    const netDelta = sumIn - sumOut;

    const targetStores =
      storeId === "all"
        ? state.stores
        : state.stores.filter((s) => s.id === storeId);
    const targetProds =
      prodId === "all"
        ? state.products
        : state.products.filter((p) => p.id === prodId);
    let liveStock = 0;
    targetStores.forEach((s) => {
      targetProds.forEach((p) => {
        liveStock += getStock(s.id, p.id);
      });
    });

    const isFullScope = mutFilter === "all" && !fDate;
    const diff = liveStock - netDelta;
    const isMatched = isFullScope && diff === 0;
    const verifyClass = isFullScope
      ? isMatched
        ? "is-match"
        : "is-mismatch"
      : "";
    const verifyLabel = isFullScope
      ? "Verifikasi vs Stok Aktual"
      : "Stok Tercatat Saat Ini";
    const verifyValue = isFullScope
      ? isMatched
        ? `Akurat (${formatNum(liveStock)} unit)`
        : `Selisih ${diff > 0 ? `+${formatNum(diff)}` : formatNum(diff)}`
      : `${formatNum(liveStock)} unit`;

    document.getElementById("mutasiSummaryStrip").innerHTML = `
      <div class="mutasi-stat-card">
        <span>Total Stok Masuk</span>
        <strong style="color:var(--color-success);">+${formatNum(sumIn)} unit</strong>
      </div>
      <div class="mutasi-stat-card">
        <span>Total Terjual / Keluar</span>
        <strong style="color:var(--color-warning);">-${formatNum(sumOut)} unit</strong>
      </div>
      <div class="mutasi-stat-card">
        <span>Saldo Bersih Mutasi</span>
        <strong>${netDelta >= 0 ? formatNum(netDelta) : `-${formatNum(Math.abs(netDelta))}`} unit</strong>
      </div>
      <div class="mutasi-stat-card ${verifyClass}">
        <span>${verifyLabel}</span>
        <strong>${verifyValue}</strong>
      </div>
    `;

    document.getElementById("adminMutationBody").innerHTML = mutList.length
      ? mutList
          .map((m) => {
            const delta = Number(m.jumlah_perubahan) || 0;
            const sign = delta > 0 ? `+${formatNum(delta)}` : formatNum(delta);
            const isIn = m.jenis === "masuk";
            const jenisLabel = isIn
              ? "MASUK"
              : m.jenis === "jual"
                ? "TERJUAL"
                : m.jenis.toUpperCase();
            const badge = isIn
              ? "badge-emerald"
              : m.jenis === "jual"
                ? "badge-amber"
                : "badge-neutral";
            const deltaStyle =
              delta > 0
                ? "color:var(--color-success);"
                : "color:var(--color-error);";
            const prodObj = getProduct(m.produk_id);
            const prodName = prodObj?.nama || m.produk_nama || m.produk_id;
            const prodKode = prodObj?.kode || m.produk_kode || "";
            const storeName =
              getStore(m.toko_id)?.nama || m.toko_nama || m.toko_id;
            const refLabel = m.nomor_nota
              ? m.nomor_nota
              : m.batch_id
                ? `Batch #${String(m.batch_id).slice(-6)}`
                : "-";
            const cleanNote =
              m.catatan &&
              m.catatan !== `Nota ${m.nomor_nota}` &&
              m.catatan !== "Restock Admin"
                ? m.catatan
                : "";

            return `
            <tr class="ui-table-row">
              <td class="ui-table-cell mono" style="white-space:nowrap;">${formatDateTime(m.waktu_kejadian)}</td>
              <td class="ui-table-cell"><span class="badge ${badge}">${escapeHtml(jenisLabel)}</span></td>
              <td class="ui-table-cell">
                <strong>${escapeHtml(storeName)}</strong>
                <div style="font-size:0.78rem;color:var(--ink-secondary);">${escapeHtml(prodName)}${prodKode ? ` <span class="mono">(${escapeHtml(prodKode)})</span>` : ""}</div>
              </td>
              <td class="ui-table-cell text-right mono" style="color:var(--ink-muted);">${formatNum(m.stok_sebelum)}</td>
              <td class="ui-table-cell text-right mono" style="font-weight:800;${deltaStyle}">${sign}</td>
              <td class="ui-table-cell text-right mono" style="font-weight:800;">${formatNum(m.stok_sesudah)}</td>
              <td class="ui-table-cell">
                <div class="mono font-medium" style="font-size:0.75rem;">${escapeHtml(refLabel)}</div>
                <div style="font-size:0.74rem;color:var(--ink-muted);">${escapeHtml(m.pengguna || "-")}${cleanNote ? ` · ${escapeHtml(cleanNote)}` : ""}</div>
              </td>
            </tr>
          `;
          })
          .join("")
      : '<tr class="ui-table-row"><td colspan="7" class="ui-table-empty">Belum ada catatan mutasi cocok untuk filter ini.</td></tr>';

    const mutFooterEl = document.getElementById("adminMutationFooter");
    if (mutFooterEl) {
      const netSign =
        netDelta > 0
          ? `+${formatNum(netDelta)}`
          : netDelta < 0
            ? `-${formatNum(Math.abs(netDelta))}`
            : "0";
      mutFooterEl.innerHTML = mutList.length
        ? `<tr class="ui-table-row"><td colspan="4">Saldo Bersih (${mutList.length} mutasi)</td><td class="text-right mono">${netSign} unit</td><td colspan="2"></td></tr>`
        : "";
    }

    const audFilter = document.getElementById("auditFilterAction").value;
    let audList = state.auditLogs;
    if (audFilter !== "all")
      audList = audList.filter((a) => a.aksi.startsWith(audFilter));

    document.getElementById("adminAuditFeed").innerHTML = audList.length
      ? audList
          .map((a) => {
            const meta = AUDIT_ACTION_META[a.aksi] || {
              label: a.aksi,
              badge: "badge-neutral",
            };
            return `
            <li class="log-item">
              <div class="log-top">
                <span class="badge ${meta.badge}">${escapeHtml(meta.label)}</span>
                <span class="mono" style="font-size:0.74rem;color:var(--ink-muted);">${formatDateTime(a.waktu)}</span>
              </div>
              <div><strong>${escapeHtml(a.pengguna)}</strong> — ${escapeHtml(a.detail)}</div>
              ${renderAuditDiffSummary(a)}
            </li>
          `;
          })
          .join("")
      : '<li class="empty-note">Belum ada log audit.</li>';
  }

  function renderSettingsView() {
    const cfg = state.settings;
    document.getElementById("cfgBusinessName").value = cfg.businessName || "";
    document.getElementById("cfgBusinessAddress").value =
      cfg.businessAddress || "";
    document.getElementById("cfgBusinessPhone").value = cfg.businessPhone || "";
    document.getElementById("cfgDefaultPaper").value = String(
      cfg.defaultPaperWidth || 58,
    );
    document.getElementById("cfgFooterLine1").value = cfg.footerLine1 || "";
    document.getElementById("cfgFooterLine2").value = cfg.footerLine2 || "";
    renderSettingsPreview();
  }

  function renderSettingsPreview() {
    const cols =
      Number(document.getElementById("cfgDefaultPaper").value) === 80 ? 48 : 32;
    const eq = "=".repeat(cols);
    const dash = "-".repeat(cols);
    const wrap = (txt, max) => {
      const words = String(txt || "")
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      const out = [];
      let cur = "";
      words.forEach((w) => {
        if ((cur + " " + w).trim().length <= max) cur = (cur + " " + w).trim();
        else {
          if (cur) out.push(cur);
          cur = w.length > max ? w.slice(0, max) : w;
        }
      });
      if (cur) out.push(cur);
      return out.length ? out : [""];
    };
    const center = (txt) =>
      " ".repeat(
        Math.max(0, Math.floor((cols - txt.slice(0, cols).length) / 2)),
      ) + txt.slice(0, cols);
    const lr = (l, r) =>
      l + " ".repeat(Math.max(1, cols - l.length - r.length)) + r;
    const name = (
      document.getElementById("cfgBusinessName").value || "STOKKU"
    ).toUpperCase();
    const addr = document.getElementById("cfgBusinessAddress").value || "-";
    const phone = document.getElementById("cfgBusinessPhone").value || "-";
    const f1 = document.getElementById("cfgFooterLine1").value || "";
    const f2 = document.getElementById("cfgFooterLine2").value || "";

    document.getElementById("settingsReceiptPreview").textContent = [
      eq,
      ...wrap(name, cols).map(center),
      ...wrap(addr, cols).map(center),
      center("Telp " + phone),
      eq,
      "No     : INV-20261208-A07-0012",
      "Tanggal: 08/12/2026 14:32 WIB",
      "Petugas: Rina Kartika",
      "Penyetor: Umum",
      dash,
      "PK+ CTHI",
      lr("  2 x 150.000", "300.000"),
      dash,
      lr("TOTAL SETORAN", "Rp 300.000"),
      eq,
      center(f1),
      center(f2),
    ].join("\n");
  }

  async function openTransactionReceiptModal(txId) {
    activeReceiptTarget = {
      kind: "tx",
      id: txId,
      isCopy: true,
      isRecommended: false,
    };
    document.getElementById("receiptModalTitle").textContent =
      "Pratinjau Cetak Ulang Nota (SALINAN)";
    document.getElementById("receiptRecBanner").hidden = true;
    document.getElementById("printCopyBtn").textContent = "Cetak Salinan";
    await renderReceiptModal();
    document.getElementById("receiptModal").hidden = false;
  }

  async function openManualReceiptModal(manualId) {
    activeReceiptTarget = {
      kind: "manual",
      id: manualId,
      isCopy: true,
      isRecommended: false,
    };
    document.getElementById("receiptModalTitle").textContent =
      "Pratinjau Nota Penjualan Petani (SALINAN)";
    document.getElementById("receiptRecBanner").hidden = true;
    document.getElementById("printCopyBtn").textContent = "Cetak Salinan";
    await renderReceiptModal();
    document.getElementById("receiptModal").hidden = false;
  }

  async function openRestockReceiptModal(
    batchId,
    isCopy = false,
    isRecommended = false,
  ) {
    activeReceiptTarget = {
      kind: "restock",
      id: batchId,
      isCopy,
      isRecommended,
    };
    document.getElementById("receiptModalTitle").textContent = isRecommended
      ? "Stok Masuk Tersimpan — Cetak Nota ke Toko"
      : isCopy
        ? "Cetak Ulang Nota Stok Masuk (SALINAN)"
        : "Pratinjau Nota Stok Masuk Toko";
    document.getElementById("receiptRecBanner").hidden = !isRecommended;
    document.getElementById("printCopyBtn").textContent = isCopy
      ? "Cetak Salinan Nota Stok"
      : "Cetak Nota Stok Baru";
    await renderReceiptModal();
    document.getElementById("receiptModal").hidden = false;
  }

  let adminPrinterTransport =
    localStorage.getItem("stokku_admin_print_mode_v1") || "system_print";
  let adminPairedPrinter = (() => {
    try {
      const raw = localStorage.getItem("stokku_admin_paired_device_v1");
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  })();

  function saveAdminPairedPrinter(meta) {
    adminPairedPrinter = meta || null;
    try {
      if (adminPairedPrinter) {
        localStorage.setItem(
          "stokku_admin_paired_device_v1",
          JSON.stringify(adminPairedPrinter),
        );
        window.StokkuThermalPrinter?.setPairedDeviceMeta(adminPairedPrinter);
      } else {
        localStorage.removeItem("stokku_admin_paired_device_v1");
        window.StokkuThermalPrinter?.setPairedDeviceMeta(null);
      }
    } catch (_) {}
  }

  function updateAdminPairingBadge() {
    const badge = document.getElementById("adminPairedDeviceBadge");
    const unpairBtn = document.getElementById("adminUnpairPrinterBtn");
    const hw = window.StokkuThermalPrinter?.getHardwareStatus();
    if (badge) {
      if (adminPairedPrinter) {
        const isHw =
          adminPairedPrinter.transport === "web_bluetooth" ||
          adminPairedPrinter.transport === "web_serial";
        const live =
          (adminPairedPrinter.transport === "web_bluetooth" &&
            hw?.bleConnected) ||
          (adminPairedPrinter.transport === "web_serial" &&
            hw?.serialConnected);
        if (isHw && !live) {
          badge.className = "badge badge-amber";
          badge.textContent = `${adminPairedPrinter.name} (Belum Terhubung)`;
        } else if (isHw && live) {
          badge.className = "badge badge-emerald";
          badge.textContent = `${adminPairedPrinter.name} ✓`;
        } else {
          badge.className = "badge badge-emerald";
          badge.textContent = `${adminPairedPrinter.name} (OS/RawBT) ✓`;
        }
      } else {
        badge.className = "badge badge-neutral";
        badge.textContent = "Belum Pair Perangkat";
      }
    }
    if (unpairBtn) unpairBtn.hidden = !adminPairedPrinter;
  }

  async function renderReceiptModal() {
    if (!activeReceiptTarget.id) return;
    const modalBc = document.getElementById("receiptModalBreadcrumb");
    if (modalBc && window.StokkuBreadcrumb) {
      modalBc.hidden = false;
      const isRestock = activeReceiptTarget.kind === "restock";
      const isManual = activeReceiptTarget.kind === "manual";
      const targetView = isRestock ? "restock" : "transactions";
      const parentLabel = isRestock
        ? "Stok Masuk"
        : isManual
          ? "Penjualan Manual"
          : "Transaksi & Setoran";
      const recObj = isRestock
        ? (state.restockBatches || []).find(
            (b) => b.id === activeReceiptTarget.id,
          )
        : isManual
          ? (state.manualSales || []).find(
              (m) => m.id === activeReceiptTarget.id,
            )
          : (state.transactions || []).find(
              (t) => t.id === activeReceiptTarget.id,
            );
      const leafLabel =
        recObj?.nomor_nota || recObj?.kode_batch || activeReceiptTarget.id;
      window.StokkuBreadcrumb.render(
        modalBc,
        [
          {
            label: parentLabel,
            onClick: () => {
              document.getElementById("receiptModal").hidden = true;
              switchView(targetView);
            },
          },
          { label: leafLabel, current: true },
        ],
        { className: "ui-breadcrumb--sm" },
      );
    }
    document.querySelectorAll("#receiptModal .paper-btn").forEach((b) => {
      b.classList.toggle(
        "is-active",
        Number(b.dataset.paper) === state.paperWidth,
      );
    });
    const modeSel = document.getElementById("adminPrinterTransportSelect");
    if (modeSel) modeSel.value = adminPrinterTransport;
    const connBtn = document.getElementById("adminConnectPrinterBtn");
    if (connBtn) {
      connBtn.hidden = false;
      connBtn.textContent = adminPairedPrinter
        ? "Ganti / Hubungkan Ulang"
        : "Pair / Hubungkan RPP02N";
    }
    updateAdminPairingBadge();
    window.StokkuThermalPrinter?.applyPrintPageStyles(state.paperWidth);
    try {
      const endpoint =
        activeReceiptTarget.kind === "restock"
          ? `/api/restocks/batches/${encodeURIComponent(activeReceiptTarget.id)}/receipt?paper=${state.paperWidth}&copy=${activeReceiptTarget.isCopy}`
          : activeReceiptTarget.kind === "manual"
            ? `/api/manual-sales/${encodeURIComponent(activeReceiptTarget.id)}/receipt?paper=${state.paperWidth}&copy=${activeReceiptTarget.isCopy}`
            : `/api/transactions/${encodeURIComponent(activeReceiptTarget.id)}/receipt?paper=${state.paperWidth}&copy=true`;
      const data = await apiFetch(endpoint);
      document.getElementById("modalReceiptPre").textContent =
        data.receipt.text;
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  // --------------------------------------------------------------------------
  // 5. Event Bindings
  // --------------------------------------------------------------------------
  function bindEvents() {
    document
      .querySelectorAll("#adminNav .nav-item")
      .forEach((b) =>
        b.addEventListener("click", () => switchView(b.dataset.view)),
      );
    document.querySelectorAll("[data-jump]").forEach((b) =>
      b.addEventListener("click", () => {
        closeSidebarPopovers();
        switchView(b.dataset.jump);
      }),
    );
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
      ?.addEventListener("click", () => switchView("overview"));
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
        const shell = document.getElementById("adminShell");
        if (shell && !shell.hidden) {
          e.preventDefault();
          toggleSidebarShell();
        }
      }
    });

    ["adminLoginUsername", "adminLoginPassword"].forEach((id) => {
      document
        .getElementById(id)
        ?.addEventListener("input", () => setAdminLoginErrorState(""));
    });
    document
      .getElementById("adminLoginForm")
      .addEventListener("submit", async (e) => {
        e.preventDefault();
        await loginAdminWithCredentials(
          document.getElementById("adminLoginUsername").value,
          document.getElementById("adminLoginPassword").value,
        );
      });
    document
      .getElementById("adminForgotPasswordBtn")
      ?.addEventListener("click", () => {
        if (!window.StokkuForgotPassword) return;
        window.StokkuForgotPassword.open({
          scope: "admin",
          initialIdentifier:
            document.getElementById("adminLoginUsername")?.value || "",
          showToast,
          onSuccess: ({ username }) => {
            const uInp = document.getElementById("adminLoginUsername");
            const pInp = document.getElementById("adminLoginPassword");
            setAdminLoginErrorState("");
            if (uInp && username) uInp.value = username;
            if (pInp) {
              pInp.value = "";
              pInp.focus();
            }
          },
        });
      });
    document
      .getElementById("adminLogoutBtn")
      .addEventListener("click", logoutAdmin);
    document
      .getElementById("adminProfileNotifyNavBtn")
      ?.addEventListener("click", openAdminNotifications);
    document
      .getElementById("adminNavLockBtn")
      ?.addEventListener("click", () => {
        closeSidebarPopovers();
        lockAdminSessionForReauth(
          "Layar dikunci manual. Masukkan Password Admin untuk membuka kembali.",
        );
      });

    const adminUnlockForm = document.getElementById("adminUnlockForm");
    if (adminUnlockForm) {
      adminUnlockForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const pwInput = document.getElementById("adminUnlockPassword");
        const errEl = document.getElementById("adminUnlockError");
        const submitBtn = document.getElementById("adminUnlockSubmitBtn");
        const password = pwInput ? pwInput.value : "";
        if (errEl) errEl.hidden = true;
        if (!password) {
          if (errEl) {
            errEl.textContent = "Password Admin wajib diisi.";
            errEl.hidden = false;
          }
          return;
        }
        if (
          !currentAdminUser?.username ||
          currentAdminUser?.peran !== "admin"
        ) {
          showAdminLoginGate("Silakan login dengan akun Admin.");
          return;
        }
        const completeUnlock = async () => {
          saveAdminVerifier(currentAdminUser.username, password);
          setAdminScreenLocked(false);
          if (pwInput) pwInput.value = "";
          const lockModal = document.getElementById("adminLockModal");
          if (lockModal) lockModal.hidden = true;
          resetAdminInactivity();
          if (accessToken && isBrowserOnline()) {
            connectSse();
            await syncFromServer();
          }
        };
        const reloginStoredAdmin = async () => {
          const res = await apiFetch("/api/auth/login", {
            method: "POST",
            body: JSON.stringify({
              username: currentAdminUser.username,
              password,
            }),
          });
          if (res.user?.peran !== "admin" || !res.user?.aktif) {
            showAdminLoginGate("403 Forbidden: Akun bukan Admin aktif.");
            return;
          }
          accessToken = res.accessToken;
          refreshToken = res.refreshToken;
          currentAdminUser = res.user;
          saveAdminSession();
          await completeUnlock();
          showToast("Sesi Admin dibuka kembali.");
        };

        if (submitBtn) submitBtn.disabled = true;
        try {
          if (isBrowserOnline()) {
            if (!accessToken) {
              await reloginStoredAdmin();
            } else {
              try {
                await apiFetch("/api/auth/verify-pin", {
                  method: "POST",
                  body: JSON.stringify({ password }),
                });
                await completeUnlock();
              } catch (err) {
                if (err?.status === 403) {
                  showAdminLoginGate(err.message || "Sesi Admin dicabut.");
                } else if (err?.status === 401) {
                  const msg = String(err.message || "");
                  if (/token|kedaluwarsa|otentikasi|dicabut/i.test(msg)) {
                    await reloginStoredAdmin();
                  } else if (errEl) {
                    errEl.textContent = err.message || "Password Admin salah.";
                    errEl.hidden = false;
                  }
                } else {
                  const v = verifyAdminVerifier(
                    currentAdminUser.username,
                    password,
                  );
                  if (v.hasVerifier && v.valid) {
                    await completeUnlock();
                    showToast(
                      "Mode offline: layar dibuka menggunakan verifikasi lokal.",
                      "warning",
                    );
                  } else if (errEl) {
                    errEl.textContent =
                      err?.message || "Gagal memverifikasi Password Admin.";
                    errEl.hidden = false;
                  }
                }
              }
            }
          } else {
            const v = verifyAdminVerifier(currentAdminUser.username, password);
            if (!v.hasVerifier) {
              if (errEl) {
                errEl.textContent =
                  "Sedang offline dan belum ada verifikasi lokal. Hubungkan internet untuk membuka sesi.";
                errEl.hidden = false;
              }
            } else if (!v.valid) {
              if (errEl) {
                errEl.textContent = "Password Admin salah.";
                errEl.hidden = false;
              }
            } else {
              await completeUnlock();
              showToast(
                "Mode offline: layar dibuka menggunakan verifikasi lokal.",
                "warning",
              );
            }
          }
        } catch (err) {
          if (err?.status === 403) {
            showAdminLoginGate(err.message || "Sesi Admin dicabut.");
          } else if (errEl) {
            errEl.textContent = err?.message || "Password Admin salah.";
            errEl.hidden = false;
          }
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }
    const adminLockSwitchBtn = document.getElementById("adminLockSwitchBtn");
    if (adminLockSwitchBtn) {
      adminLockSwitchBtn.addEventListener("click", logoutAdmin);
    }

    if (typeof document.addEventListener === "function") {
      ["click", "keydown", "input", "touchstart"].forEach((ev) => {
        document.addEventListener(ev, resetAdminInactivity, { passive: true });
      });
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) checkAdminResumeLock();
      });
    }
    if (
      typeof window !== "undefined" &&
      typeof window.addEventListener === "function"
    ) {
      ["focus", "pageshow"].forEach((ev) => {
        window.addEventListener(ev, checkAdminResumeLock);
      });
    }

    window.addEventListener("resize", () => {
      applySidebarCollapsedState();
      if (window.innerWidth > 860) closeMobileSidebar();
      renderTopbarBreadcrumb();
    });
    window.addEventListener("online", async () => {
      if (currentAdminUser?.peran === "admin") {
        const exp = getTokenExpMs(accessToken);
        if (
          refreshToken &&
          (!accessToken || (exp > 0 && Date.now() >= exp - 60000))
        ) {
          await refreshAdminSession();
        }
        if (accessToken && !isAdminScreenLocked()) {
          connectSse();
          await syncFromServer();
        }
      }
      showToast("Koneksi internet tersambung kembali.");
      renderChrome();
    });
    window.addEventListener("offline", () => {
      if (sseSource) {
        sseSource.close();
        sseSource = null;
      }
      renderChrome();
      showToast(
        "Koneksi internet terputus. Fitur Admin memerlukan koneksi aktif.",
        "warning",
      );
    });

    ["storeSearchInput", "storeRegionFilter", "storeStatusFilter"].forEach(
      (id) => {
        document.getElementById(id).addEventListener("input", renderStoresView);
        document
          .getElementById(id)
          .addEventListener("change", renderStoresView);
      },
    );
    document
      .getElementById("openAddStoreBtn")
      .addEventListener("click", () => openStoreModal(null));

    document
      .getElementById("storeNameInput")
      .addEventListener("input", checkStoreDuplicateInline);
    document
      .getElementById("storeRegionInput")
      .addEventListener("input", () => {
        updateStoreRegionHint();
        checkStoreDuplicateInline();
      });
    document
      .getElementById("storeAddressInput")
      .addEventListener("input", checkStoreDuplicateInline);
    document.getElementById("storePhoneInput").addEventListener("blur", (e) => {
      const val = e.target.value.trim();
      if (!val) return;
      const check = validateAndNormalizePhone(val);
      if (check.ok) e.target.value = check.phone;
    });

    document
      .getElementById("detailEditStoreBtn")
      .addEventListener("click", () => {
        const store = getStore(activeDetailStoreId);
        document.getElementById("storeDetailModal").hidden = true;
        if (store) openStoreModal(store);
      });
    document
      .getElementById("detailWithdrawStockBtn")
      .addEventListener("click", () => {
        const store = getStore(activeDetailStoreId);
        document.getElementById("storeDetailModal").hidden = true;
        if (store) openWithdrawModal(store, { deleteAfter: false });
      });
    document
      .getElementById("detailToggleStoreBtn")
      .addEventListener("click", async () => {
        const store = getStore(activeDetailStoreId);
        if (store) await toggleStoreActive(store);
      });
    document
      .getElementById("detailDeleteStoreBtn")
      .addEventListener("click", async () => {
        const store = getStore(activeDetailStoreId);
        if (store) await deleteStore(store);
      });

    document
      .getElementById("withdrawFillAllBtn")
      .addEventListener("click", () => {
        document
          .querySelectorAll("#withdrawItemsList .withdraw-item-qty")
          .forEach((inp) => {
            inp.value = inp.dataset.maxQty || 0;
          });
        updateWithdrawSummary();
      });
    document
      .getElementById("withdrawClearAllBtn")
      .addEventListener("click", () => {
        document
          .querySelectorAll("#withdrawItemsList .withdraw-item-qty")
          .forEach((inp) => {
            inp.value = 0;
          });
        updateWithdrawSummary();
      });
    document
      .getElementById("confirmWithdrawOnlyBtn")
      .addEventListener("click", () =>
        submitStoreWithdraw({ deleteAfter: false }),
      );
    document
      .getElementById("confirmWithdrawAndDeleteBtn")
      .addEventListener("click", () =>
        submitStoreWithdraw({ deleteAfter: true }),
      );

    document
      .getElementById("storeForm")
      .addEventListener("submit", async (e) => {
        e.preventDefault();
        if (!requireOnline("simpan lokasi")) return;
        const editId = document.getElementById("storeEditId").value;
        const nama = normalizeStoreName(
          document.getElementById("storeNameInput").value,
        );
        const wilayahRaw = normalizeStoreName(
          document.getElementById("storeRegionInput").value,
        );
        const alamatRaw = normalizeStoreName(
          document.getElementById("storeAddressInput").value,
        );
        const nama_pic = normalizeStoreName(
          document.getElementById("storePicInput").value,
        );
        const rawPhone = document.getElementById("storePhoneInput").value;
        const errEl = document.getElementById("storeFormError");

        if (!nama) {
          errEl.textContent = "Nama toko wajib diisi.";
          errEl.hidden = false;
          return;
        }
        if (!wilayahRaw && !alamatRaw) {
          errEl.textContent =
            "Wilayah atau Alamat lengkap toko wajib diisi secara manual.";
          errEl.hidden = false;
          return;
        }
        const wilayah_nama =
          wilayahRaw || deriveManualRegionFromAddress(alamatRaw);
        const alamat = alamatRaw || wilayahRaw;
        if (!nama_pic) {
          errEl.textContent = "Nama PIC wajib diisi.";
          errEl.hidden = false;
          return;
        }
        const phoneCheck = validateAndNormalizePhone(rawPhone);
        if (!phoneCheck.ok) {
          errEl.textContent = phoneCheck.error;
          errEl.hidden = false;
          return;
        }
        if (checkStoreDuplicateInline()) return;

        const payload = {
          nama,
          tipe: document.getElementById("storeTypeInput").value,
          wilayah_nama,
          zona_waktu: document.getElementById("storeTzInput").value,
          alamat,
          nama_pic,
          kontak_pic: phoneCheck.phone,
          header_nota: document
            .getElementById("storeHeaderNotaInput")
            .value.trim(),
          expected_versi: Number(
            document.getElementById("storeEditVersion").value,
          ),
        };
        const prevStore = editId ? getStore(editId) : null;
        if (editId) {
          payload.aktif =
            document.getElementById("storeStatusInput").value === "true";
        }
        const saveStoreWithPrompts = async (flags = {}) => {
          const reqBody = {
            ...payload,
            ...(flags.confirmWithStock ? { confirm_with_stock: true } : {}),
            ...(flags.forceOverwrite ? { force_overwrite: true } : {}),
          };
          try {
            if (editId) {
              await apiFetch(`/api/stores/${editId}`, {
                method: "PATCH",
                body: JSON.stringify(reqBody),
              });
              const reactivated =
                prevStore && !prevStore.aktif && payload.aktif;
              showToast(
                flags.confirmWithStock
                  ? `Toko "${payload.nama}" dinonaktifkan (stok tetap tersimpan).`
                  : flags.forceOverwrite
                    ? `Perubahan terakhir pada "${payload.nama}" berhasil disimpan & dicatat di log audit.`
                    : reactivated
                      ? `Lokasi "${payload.nama}" diaktifkan kembali & dicatat di log audit.`
                      : `Lokasi "${payload.nama}" diperbarui & dicatat di log audit.`,
              );
            } else {
              await apiFetch("/api/stores", {
                method: "POST",
                body: JSON.stringify(reqBody),
              });
              showToast(
                `Lokasi "${payload.nama}" ditambahkan dengan stok awal 0.`,
              );
            }
            document.getElementById("storeModal").hidden = true;
            await syncFromServer();
          } catch (err) {
            if (err.status === 409 && err.data?.code === "VERSION_CONFLICT") {
              const verMsg =
                `Data toko "${payload.nama}" sudah berubah oleh Admin lain sejak form dibuka (sekarang v${err.data.currentVersion}).\n\n` +
                `Klik OK untuk menimpa dengan perubahan Anda (perubahan terakhir menang), atau Cancel untuk memuat data terbaru (v${err.data.currentVersion}).`;
              if (confirm(verMsg)) {
                await saveStoreWithPrompts({ ...flags, forceOverwrite: true });
                return;
              }
              if (err.data.currentStore) openStoreModal(err.data.currentStore);
              await syncFromServer();
              showToast(
                `Form dimuat ulang dengan data terbaru (v${err.data.currentVersion}).`,
                "warning",
              );
              return;
            }
            if (err.status === 409 && err.data?.remaining_stock !== undefined) {
              if (
                confirm(
                  `Peringatan: "${payload.nama}" masih memiliki ${formatNum(err.data.remaining_stock)} unit stok tersisa. Tetap nonaktifkan?`,
                )
              ) {
                await saveStoreWithPrompts({
                  ...flags,
                  confirmWithStock: true,
                });
                return;
              }
            }
            errEl.textContent = err.message;
            errEl.hidden = false;
          }
        };
        await saveStoreWithPrompts();
      });

    // Restock (F2)
    document.getElementById("restockStore").addEventListener("change", () => {
      renderRestockStoreCards();
      syncRestockLiveIndicators();
    });
    document
      .getElementById("restockStoreSearch")
      .addEventListener("input", renderRestockStoreCards);
    document
      .getElementById("restockRegionFilter")
      .addEventListener("change", renderRestockStoreCards);
    document
      .getElementById("restockProdSearch")
      .addEventListener("input", renderRestockCatalogGrid);
    document
      .getElementById("restockLowStockToggle")
      .addEventListener("click", () => {
        restockLowStockOnly = !restockLowStockOnly;
        renderRestockCatalogGrid();
      });
    document
      .getElementById("restockFillEmptyBtn")
      .addEventListener("click", () => {
        const storeId = document.getElementById("restockStore").value;
        const store = getStore(storeId);
        if (!store)
          return showToast("Pilih lokasi tujuan terlebih dahulu.", "error");
        const empties = state.products.filter(
          (p) => p.aktif && getStock(storeId, p.id) === 0,
        );
        if (!empties.length)
          return showToast(
            `Semua produk di "${store.nama}" sudah memiliki stok > 0.`,
          );
        empties.forEach((p) => addOrIncrementRestockProduct(p.id, 10));
        showToast(
          `Menambahkan +10 untuk ${empties.length} produk yang stoknya 0 di ${store.nama}.`,
        );
      });
    document
      .getElementById("clearRestockRowsBtn")
      .addEventListener("click", () => {
        document.getElementById("restockRows").innerHTML = "";
        document.getElementById("restockSummaryBox").hidden = true;
        document.getElementById("restockFormError").hidden = true;
        syncRestockLiveIndicators();
      });
    document.getElementById("restockNote").addEventListener("input", (e) => {
      document.getElementById("restockNoteCount").textContent =
        `${e.target.value.length} / 200`;
    });
    document
      .getElementById("addRestockRowBtn")
      .addEventListener("click", () => addRestockRow());
    document
      .getElementById("previewRestockBtn")
      .addEventListener("click", () => {
        const check = validateRestockForm();
        const box = document.getElementById("restockSummaryBox");
        if (!check.ok) {
          box.hidden = true;
          return;
        }
        box.innerHTML = `<strong>Konfirmasi Ringkasan Restock → ${escapeHtml(check.store.nama)}</strong> (${escapeHtml(check.tanggal)})<ul style="margin:0.4rem 0 0;padding-left:1.2rem;">${check.items.map((r) => `<li>${escapeHtml(getProduct(r.produk_id)?.nama || r.produk_id)}: <strong>+${formatNum(r.qty)}</strong></li>`).join("")}</ul>`;
        if (check.catatan) {
          const noteEl = document.createElement("div");
          noteEl.style.cssText =
            "margin-top:0.35rem;font-size:0.8rem;color:var(--ink-muted);";
          noteEl.textContent = `Catatan: ${check.catatan}`;
          box.appendChild(noteEl);
        }
        box.hidden = false;
      });

    function openRestockConfirmModal(check) {
      const mergedMap = new Map();
      for (const r of check.items) {
        mergedMap.set(r.produk_id, (mergedMap.get(r.produk_id) || 0) + r.qty);
      }
      const rows = Array.from(mergedMap.entries()).map(([prodId, qty]) => {
        const prod = getProduct(prodId);
        const curStock = getStock(check.toko_id, prodId);
        const coDisc = prod
          ? calcDiscPerUnit(
              prod.harga_jual,
              prod.diskon_perusahaan_persen,
              prod.diskon_perusahaan_nominal,
            )
          : 0;
        const unitNet = prod ? prod.harga_jual - coDisc : 0;
        return {
          prodId,
          prod,
          qty,
          curStock,
          afterStock: curStock + qty,
          unitNet,
          subtotal: qty * unitNet,
        };
      });
      const totalUnits = rows.reduce((s, r) => s + r.qty, 0);
      const totalValue = rows.reduce((s, r) => s + r.subtotal, 0);
      const hasLarge = rows.some((r) => r.qty >= 100000);

      pendingRestockDraft = {
        ...check,
        clientBatchId: uuid("batch"),
        hasLarge,
        mergedItems: rows.map((r) => ({ produk_id: r.prodId, qty: r.qty })),
      };

      document.getElementById("restockConfirmMeta").innerHTML = `
        <div><strong>Toko Tujuan:</strong> ${escapeHtml(check.store.nama)} &middot; <strong>Wilayah:</strong> ${escapeHtml(getRegionName(check.store.wilayah_id))}</div>
        <div><strong>PIC Toko:</strong> ${escapeHtml(check.store.nama_pic || "-")} &middot; <strong>Tanggal:</strong> ${escapeHtml(check.tanggal)}</div>
        ${check.catatan ? `<div><strong>Catatan:</strong> ${escapeHtml(check.catatan)}</div>` : ""}
      `;
      const warnEl = document.getElementById("restockConfirmWarn");
      const largeWrap = document.getElementById("restockLargeConfirmWrap");
      const largeCheck = document.getElementById("restockLargeConfirmCheck");
      if (hasLarge) {
        warnEl.textContent =
          "Perhatian: Kuantitas sangat besar (>= 100.000 unit). Periksa kembali angka sebelum menyimpan!";
        warnEl.hidden = false;
        if (largeWrap) largeWrap.hidden = false;
        if (largeCheck) largeCheck.checked = false;
      } else {
        warnEl.hidden = true;
        if (largeWrap) largeWrap.hidden = true;
        if (largeCheck) largeCheck.checked = false;
      }

      document.getElementById("restockConfirmItems").innerHTML = rows
        .map(
          (r) => `
        <div class="confirm-item-row">
          <div>
            <strong>${escapeHtml(r.prod?.nama || r.prodId)}</strong>
            <span class="mono" style="font-size:0.74rem;color:var(--ink-muted);"> (${escapeHtml(r.prod?.kode || "-")})</span>
            <div style="font-size:0.76rem;color:var(--ink-secondary);margin-top:0.15rem;">
              Stok saat ini: <b class="mono">${formatNum(r.curStock)}</b> &rarr; Tambah <b style="color:var(--color-success);">+${formatNum(r.qty)}</b> &rarr; Stok akhir: <b class="mono">${formatNum(r.afterStock)}</b>
            </div>
          </div>
          <div style="text-align:right;">
            <strong class="mono">+${formatNum(r.qty)} ${escapeHtml(r.prod?.satuan || "pcs")}</strong>
            <div style="font-size:0.72rem;color:var(--ink-muted);">${formatRp(r.subtotal)}</div>
          </div>
        </div>
      `,
        )
        .join("");

      document.getElementById("restockConfirmTotals").innerHTML = `
        <div class="confirm-totals-line"><span>Jumlah Produk Dipilih</span><span class="mono">${rows.length} SKU</span></div>
        <div class="confirm-totals-line"><span>Total Unit Masuk ke Toko</span><strong class="mono" style="color:var(--color-success);">+${formatNum(totalUnits)} unit</strong></div>
        <div class="confirm-totals-line is-grand"><span>Estimasi Nilai Setoran</span><span class="mono">${formatRp(totalValue)}</span></div>
      `;

      document.getElementById("restockConfirmError").hidden = true;
      const btn = document.getElementById("confirmSaveRestockBtn");
      btn.disabled = false;
      btn.textContent = "Ya, Simpan & Buka Nota";
      document.getElementById("restockConfirmModal").hidden = false;
    }

    let isSubmittingRestock = false;
    document.getElementById("restockForm").addEventListener("submit", (e) => {
      e.preventDefault();
      if (!requireOnline("input restock")) return;
      const check = validateRestockForm();
      if (!check.ok) return;
      openRestockConfirmModal(check);
    });

    document
      .getElementById("confirmSaveRestockBtn")
      .addEventListener("click", async () => {
        if (isSubmittingRestock || !pendingRestockDraft) return;
        if (!requireOnline("input restock")) return;
        const errConfirm = document.getElementById("restockConfirmError");
        const errForm = document.getElementById("restockFormError");
        const largeCheck = document.getElementById("restockLargeConfirmCheck");
        if (pendingRestockDraft.hasLarge && largeCheck && !largeCheck.checked) {
          errConfirm.textContent =
            "Centang kotak konfirmasi kuantitas besar (>= 100.000 unit) terlebih dahulu.";
          errConfirm.hidden = false;
          return;
        }
        const btn = document.getElementById("confirmSaveRestockBtn");
        isSubmittingRestock = true;
        btn.disabled = true;
        btn.textContent = "Menyimpan...";

        const draft = pendingRestockDraft;
        try {
          const saved = await apiFetch("/api/restocks", {
            method: "POST",
            body: JSON.stringify({
              client_batch_id: draft.clientBatchId,
              toko_id: draft.toko_id,
              tanggal: draft.tanggal,
              items: draft.mergedItems,
              catatan: draft.catatan,
              confirm_large: draft.hasLarge,
            }),
          });
          document.getElementById("restockConfirmModal").hidden = true;
          document.getElementById("restockNote").value = "";
          document.getElementById("restockNoteCount").textContent = "0 / 200";
          document.getElementById("restockDate").value = getTodayLocalIso();
          document.getElementById("restockSummaryBox").hidden = true;
          errForm.hidden = true;
          document.getElementById("restockRows").innerHTML = "";
          syncRestockLiveIndicators();
          pendingRestockDraft = null;

          showToast(
            `Stok masuk ke ${draft.store.nama} tersimpan (${draft.mergedItems.length} baris). Disarankan cetak nota.`,
          );
          await syncFromServer();
          await openRestockReceiptModal(saved.batch_id, false, true);
        } catch (err) {
          errConfirm.textContent = err.message;
          errConfirm.hidden = false;
          showToast(err.message, "error");
        } finally {
          isSubmittingRestock = false;
          btn.disabled = false;
          btn.textContent = "Ya, Simpan & Buka Nota";
        }
      });

    [
      "restockPeriodFilter",
      "restockFilterDate",
      "restockFilterStore",
      "restockFilterProduct",
    ].forEach((id) => {
      document
        .getElementById(id)
        ?.addEventListener("change", renderRestockView);
    });

    ["prodSearchInput", "prodStatusFilter"].forEach((id) => {
      document.getElementById(id).addEventListener("input", renderProductsView);
      document
        .getElementById(id)
        .addEventListener("change", renderProductsView);
    });
    document
      .getElementById("openAddProductBtn")
      .addEventListener("click", () => openProductModal(null));

    ["prodPriceInput", "prodCompanyDiscType", "prodCompanyDiscValue"].forEach(
      (id) => {
        document
          .getElementById(id)
          .addEventListener("input", updateProductDiscountPreview);
        document
          .getElementById(id)
          .addEventListener("change", updateProductDiscountPreview);
      },
    );

    document
      .getElementById("productForm")
      .addEventListener("submit", async (e) => {
        e.preventDefault();
        if (!requireOnline("simpan produk")) return;
        const editId = document.getElementById("productEditId").value;
        const coType = document.getElementById("prodCompanyDiscType").value;
        const coVal = Number(
          document.getElementById("prodCompanyDiscValue").value || 0,
        );
        const payload = {
          kode: document
            .getElementById("prodCodeInput")
            .value.trim()
            .toUpperCase(),
          satuan: document.getElementById("prodUnitInput").value.trim(),
          nama: document.getElementById("prodNameInput").value.trim(),
          harga_jual: Number(document.getElementById("prodPriceInput").value),
          diskon_perusahaan_persen: coType === "percent" ? coVal : 0,
          diskon_perusahaan_nominal: coType === "nominal" ? coVal : 0,
          grosir_min_qty: 0,
          grosir_diskon_persen: 0,
          grosir_diskon_nominal: 0,
        };
        const errEl = document.getElementById("productFormError");
        try {
          if (editId) {
            await apiFetch(`/api/products/${editId}`, {
              method: "PATCH",
              body: JSON.stringify(payload),
            });
            showToast(`Produk "${payload.nama}" diperbarui.`);
          } else {
            await apiFetch("/api/products", {
              method: "POST",
              body: JSON.stringify(payload),
            });
            showToast(`Produk "${payload.nama}" ditambahkan.`);
          }
          document.getElementById("productModal").hidden = true;
          await syncFromServer();
        } catch (err) {
          errEl.textContent = err.message;
          errEl.hidden = false;
        }
      });

    document
      .getElementById("openAddUserBtn")
      .addEventListener("click", () => openUserModal(null));
    document
      .getElementById("userRoleInput")
      .addEventListener("change", syncUserCredentialFieldUi);
    document
      .getElementById("userPasswordInput")
      .addEventListener("input", (e) => {
        if (document.getElementById("userRoleInput").value === "user") {
          e.target.value = e.target.value.replace(/\D/g, "");
        }
      });
    document
      .getElementById("userForm")
      .addEventListener("submit", async (e) => {
        e.preventDefault();
        if (!requireOnline("simpan akun")) return;
        const editId = document.getElementById("userEditId").value;
        const peran =
          document.getElementById("userRoleInput").value === "admin"
            ? "admin"
            : "user";
        const nama = document.getElementById("userFullNameInput").value.trim();
        const username = document
          .getElementById("userUsernameInput")
          .value.trim()
          .toLowerCase();
        const email = String(
          document.getElementById("userEmailInput")?.value || "",
        )
          .trim()
          .toLowerCase();
        const rawPw = document.getElementById("userPasswordInput").value;
        const errEl = document.getElementById("userFormError");
        errEl.hidden = true;

        if (!nama) {
          errEl.textContent = "Nama petugas wajib diisi.";
          errEl.hidden = false;
          return;
        }
        if (!username || /\s/.test(username)) {
          errEl.textContent =
            "Username wajib diisi dan tidak boleh mengandung spasi.";
          errEl.hidden = false;
          return;
        }
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          errEl.textContent =
            "Format email verifikasi tidak valid (contoh: nama@domain.com).";
          errEl.hidden = false;
          return;
        }

        if (!editId || rawPw.length > 0) {
          if (peran === "user" && !/^\d{4,}$/.test(rawPw)) {
            errEl.textContent =
              "PIN Sales wajib berupa angka minimal 4 digit (hanya angka 0-9).";
            errEl.hidden = false;
            return;
          }
          if (peran === "admin" && rawPw.length < 8) {
            errEl.textContent =
              "Password Admin minimal 8 karakter wajib diisi.";
            errEl.hidden = false;
            return;
          }
        }

        const payload = {
          nama,
          username,
          email: email || "",
          peran,
        };
        if (rawPw.length > 0 || !editId) payload.password = rawPw;

        try {
          if (editId) {
            await apiFetch(`/api/users/${editId}`, {
              method: "PATCH",
              body: JSON.stringify(payload),
            });
            showToast(
              payload.password
                ? `Akun & ${peran === "user" ? "PIN" : "password"} ${payload.username} diperbarui.`
                : `Akun ${payload.username} diperbarui.`,
            );
          } else {
            await apiFetch("/api/users", {
              method: "POST",
              body: JSON.stringify(payload),
            });
            showToast(`Akun ${payload.username} berhasil dibuat.`);
          }
          document.getElementById("userModal").hidden = true;
          await syncFromServer();
        } catch (err) {
          errEl.textContent = err.message;
          errEl.hidden = false;
        }
      });

    [
      "txPeriodFilter",
      "txStoreFilter",
      "txStatusFilter",
      "txDepositFilter",
      "manualDepositFilter",
    ].forEach((id) => {
      const elFilter = document.getElementById(id);
      if (elFilter) elFilter.addEventListener("change", renderTransactionsView);
    });

    async function submitVerifyDeposit(diterima) {
      if (!activeVerifyDeposit || !requireOnline("verifikasi setoran")) return;
      const errEl = document.getElementById("verifyDepositError");
      const confirmBtn = document.getElementById("confirmVerifyDepositBtn");
      const revertBtn = document.getElementById("revertDepositBtn");
      const note = document.getElementById("verifyDepositNote").value.trim();
      errEl.hidden = true;
      confirmBtn.disabled = true;
      revertBtn.disabled = true;
      try {
        const endpoint =
          activeVerifyDeposit.kind === "manual"
            ? `/api/manual-sales/${activeVerifyDeposit.id}/verify-deposit`
            : `/api/transactions/${activeVerifyDeposit.id}/verify-deposit`;
        const res = await apiFetch(endpoint, {
          method: "PATCH",
          body: JSON.stringify({ diterima, catatan: note }),
        });
        const saved = res.transaction || res.manualSale;
        document.getElementById("verifyDepositModal").hidden = true;
        showToast(
          diterima
            ? `Setoran nota ${saved?.nomor_nota || ""} diverifikasi diterima Admin.`
            : `Status terima setoran nota ${saved?.nomor_nota || ""} dibatalkan.`,
        );
        await syncFromServer();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.hidden = false;
      } finally {
        confirmBtn.disabled = false;
        revertBtn.disabled = false;
      }
    }

    document
      .getElementById("verifyDepositForm")
      .addEventListener("submit", async (e) => {
        e.preventDefault();
        await submitVerifyDeposit(true);
      });
    document
      .getElementById("revertDepositBtn")
      .addEventListener("click", async () => {
        await submitVerifyDeposit(false);
      });
    document
      .getElementById("openAdminSaleModalBtn")
      .addEventListener("click", openAdminSaleModal);
    ["adminSaleStore", "adminSaleProduct", "adminSaleDiscountMode"].forEach(
      (id) =>
        document.getElementById(id).addEventListener("change", () => {
          resetAdminSaleVerification();
          updateAdminSaleHint();
        }),
    );
    [
      "adminSaleBuyer",
      "adminSaleQty",
      "adminSaleManualDiscPct",
      "adminSaleManualDiscNom",
      "adminSaleSpecialPrice",
    ].forEach((id) =>
      document.getElementById(id).addEventListener("input", () => {
        resetAdminSaleVerification();
        updateAdminSaleHint();
      }),
    );

    function validateAdminSaleDraft() {
      const toko_id = document.getElementById("adminSaleStore").value;
      const produk_id = document.getElementById("adminSaleProduct").value;
      const prod = getProduct(produk_id);
      const store = getStore(toko_id);
      const nama_pembeli =
        document.getElementById("adminSaleBuyer").value.trim() ||
        store?.nama_pic ||
        "Umum";
      const rawQty = document.getElementById("adminSaleQty").value.trim();
      const qty = /^\d+$/.test(rawQty) ? Number(rawQty) : NaN;
      const mode = document.getElementById("adminSaleDiscountMode").value;
      const rawManualPct = document
        .getElementById("adminSaleManualDiscPct")
        .value.trim();
      const manualPct = rawManualPct === "" ? NaN : Number(rawManualPct);
      const rawManualNom = document
        .getElementById("adminSaleManualDiscNom")
        .value.trim();
      const manualNom = rawManualNom === "" ? NaN : Number(rawManualNom);
      const rawSpecial = document
        .getElementById("adminSaleSpecialPrice")
        .value.trim();
      const harga_khusus = rawSpecial ? Number(rawSpecial) : null;

      if (!toko_id || !produk_id || !prod || !store)
        return { ok: false, error: "Toko aktif dan produk wajib dipilih." };
      if (!Number.isInteger(qty) || qty <= 0)
        return { ok: false, error: "Kuantitas harus bilangan bulat > 0." };
      const avail = getStock(toko_id, produk_id);
      if (qty > avail)
        return {
          ok: false,
          error: `Stok "${prod.nama}" tidak mencukupi (tersisa ${avail} unit).`,
        };
      if (
        mode === "manual_percent" &&
        (!Number.isInteger(manualPct) || manualPct < 0 || manualPct > 99)
      ) {
        return {
          ok: false,
          error: "Custom diskon (%) harus bilangan bulat 0–99%.",
        };
      }
      if (
        mode === "manual_nominal" &&
        (!Number.isInteger(manualNom) ||
          manualNom < 0 ||
          manualNom >= prod.harga_jual)
      ) {
        return {
          ok: false,
          error: `Custom potongan (Rp) harus bilangan bulat 0 sampai < ${formatRp(prod.harga_jual)}.`,
        };
      }
      if (
        mode === "special_price" &&
        (!Number.isInteger(harga_khusus) || harga_khusus <= 0)
      ) {
        return {
          ok: false,
          error: "Harga khusus harus bilangan bulat positif (Rupiah).",
        };
      }

      const lineItem = { produk_id, qty };
      let unitPrice = prod.harga_jual;
      let schemeLabel = "Harga Normal / Pcs";
      if (mode === "normal") {
        lineItem.pakai_diskon_perusahaan = false;
      } else if (mode === "manual_percent") {
        lineItem.diskon_manual_persen = manualPct;
        unitPrice =
          manualPct > 0
            ? Math.max(
                1,
                Math.round((prod.harga_jual * (100 - manualPct)) / 100),
              )
            : prod.harga_jual;
        schemeLabel =
          manualPct > 0
            ? `Custom Diskon (${manualPct}%/pcs)`
            : "Harga Normal (0%)";
      } else if (mode === "manual_nominal") {
        lineItem.diskon_manual_nominal = manualNom;
        unitPrice =
          manualNom > 0
            ? Math.max(1, prod.harga_jual - manualNom)
            : prod.harga_jual;
        schemeLabel =
          manualNom > 0
            ? `Custom Potongan (${formatRp(manualNom)}/pcs)`
            : "Harga Normal (Rp0)";
      } else if (mode === "special_price") {
        lineItem.harga_khusus = harga_khusus;
        unitPrice = harga_khusus;
        schemeLabel = "Harga Khusus Admin";
      } else {
        const coDisc = calcDiscPerUnit(
          prod.harga_jual,
          prod.diskon_perusahaan_persen,
          prod.diskon_perusahaan_nominal,
        );
        if (coDisc > 0) {
          lineItem.pakai_diskon_perusahaan = true;
          unitPrice = prod.harga_jual - coDisc;
          schemeLabel = `Diskon Tetap Produk (${formatRuleAmount(prod.diskon_perusahaan_persen, prod.diskon_perusahaan_nominal).replace("-", "")}/pcs)`;
        }
      }

      const total = qty * unitPrice;
      const saved = Math.max(0, prod.harga_jual - unitPrice) * qty;
      return {
        ok: true,
        toko_id,
        nama_pembeli,
        store,
        prod,
        qty,
        unitPrice,
        total,
        saved,
        schemeLabel,
        lineItem,
      };
    }

    document.getElementById("adminSaleForm").addEventListener("submit", (e) => {
      e.preventDefault();
      if (!requireOnline("simpan transaksi admin")) return;
      const errEl = document.getElementById("adminSaleFormError");
      const v = validateAdminSaleDraft();
      if (!v.ok) {
        errEl.textContent = v.error;
        errEl.hidden = false;
        return;
      }
      errEl.hidden = true;
      const verifyBox = document.getElementById("adminSaleVerifyBox");
      verifyBox.innerHTML = `
        <strong style="display:block;color:var(--bg-forest);margin-bottom:0.25rem;">Verifikasi Sebelum Buat Nota:</strong>
        <div><strong>Toko:</strong> ${escapeHtml(v.store.nama)} &middot; <strong>Penyetor:</strong> ${escapeHtml(v.nama_pembeli)}</div>
        <div><strong>Produk:</strong> ${escapeHtml(v.prod.nama)} (${v.qty} ${escapeHtml(v.prod.satuan)} &times; ${formatRp(v.unitPrice)})</div>
        <div><strong>Skema:</strong> ${escapeHtml(v.schemeLabel)} &middot; <strong>Potongan:</strong> ${v.saved > 0 ? "-" + formatRp(v.saved) : "Rp 0"} &middot; <strong>Total Setoran:</strong> <strong style="color:var(--bg-forest);">${formatRp(v.total)}</strong></div>
      `;
      verifyBox.hidden = false;
      document.getElementById("adminSaleDefaultActions").hidden = true;
      document.getElementById("adminSaleVerifyActions").hidden = false;
    });

    document
      .getElementById("adminSaleVerifyCancelBtn")
      .addEventListener("click", resetAdminSaleVerification);
    document
      .getElementById("adminSaleVerifyConfirmBtn")
      .addEventListener("click", async () => {
        if (!requireOnline("simpan transaksi admin")) return;
        const errEl = document.getElementById("adminSaleFormError");
        const v = validateAdminSaleDraft();
        if (!v.ok) {
          errEl.textContent = v.error;
          errEl.hidden = false;
          resetAdminSaleVerification();
          return;
        }
        errEl.hidden = true;
        const confirmBtn = document.getElementById("adminSaleVerifyConfirmBtn");
        confirmBtn.disabled = true;
        confirmBtn.textContent = "Menyimpan...";
        try {
          const res = await apiFetch("/api/transactions", {
            method: "POST",
            body: JSON.stringify({
              id: uuid(),
              toko_id: v.toko_id,
              nama_pembeli: v.nama_pembeli,
              items: [v.lineItem],
            }),
          });
          if (
            res.transaction.total_diskon === undefined ||
            (v.saved > 0 && Number(res.transaction.total_diskon || 0) === 0)
          ) {
            showToast(
              "Peringatan: Server belum memotong diskon! Restart server (node server.js) lalu muat ulang.",
              "warning",
            );
          }
          document.getElementById("adminSaleModal").hidden = true;
          showToast(
            `Transaksi Admin ${res.transaction.nomor_nota} tersimpan (${formatRp(res.transaction.total)}).`,
          );
          await syncFromServer();
        } catch (err) {
          errEl.textContent = err.message;
          errEl.hidden = false;
        } finally {
          confirmBtn.disabled = false;
          confirmBtn.textContent = "Ya, Buat Nota Sekarang";
        }
      });
    [
      "mutasiFilterType",
      "mutasiFilterStore",
      "mutasiFilterProduct",
      "mutasiFilterDate",
      "auditFilterAction",
    ].forEach((id) => {
      document.getElementById(id).addEventListener("change", renderAuditView);
    });
    document
      .getElementById("resetMutasiFilterBtn")
      .addEventListener("click", () => {
        document.getElementById("mutasiFilterType").value = "all";
        document.getElementById("mutasiFilterStore").value = "all";
        document.getElementById("mutasiFilterProduct").value = "all";
        document.getElementById("mutasiFilterDate").value = "";
        renderAuditView();
      });
    document
      .getElementById("runIntegrityCheckBtn")
      .addEventListener("click", async () => {
        if (!requireOnline("audit integritas")) return;
        try {
          const report = await apiFetch("/api/admin/integrity-check", {
            method: "POST",
            body: JSON.stringify({}),
          });
          const box = document.getElementById("integrityResultBox");
          if (report.ok) {
            box.className = "integrity-box is-ok";
            box.innerHTML = `<strong>Audit Integritas Server Lulus (0 selisih):</strong> ${report.checkedPairs} pasangan (toko, produk) cocok dengan ${report.totalMutations} catatan mutasi stok (${formatDateTime(report.checkedAt)}).`;
          } else {
            box.className = "integrity-box is-warn";
            box.innerHTML = `<strong>Ditemukan ${report.discrepancies.length} selisih saldo!</strong>`;
          }
          await syncFromServer();
        } catch (err) {
          showToast(err.message, "error");
        }
      });

    [
      "cfgBusinessName",
      "cfgBusinessAddress",
      "cfgBusinessPhone",
      "cfgDefaultPaper",
      "cfgFooterLine1",
      "cfgFooterLine2",
    ].forEach((id) => {
      document
        .getElementById(id)
        .addEventListener("input", renderSettingsPreview);
      document
        .getElementById(id)
        .addEventListener("change", renderSettingsPreview);
    });
    document
      .getElementById("settingsForm")
      .addEventListener("submit", async (e) => {
        e.preventDefault();
        if (!requireOnline("simpan pengaturan global")) return;
        try {
          await apiFetch("/api/settings", {
            method: "PUT",
            body: JSON.stringify({
              businessName: document
                .getElementById("cfgBusinessName")
                .value.trim(),
              businessAddress: document
                .getElementById("cfgBusinessAddress")
                .value.trim(),
              businessPhone: document
                .getElementById("cfgBusinessPhone")
                .value.trim(),
              defaultPaperWidth: Number(
                document.getElementById("cfgDefaultPaper").value,
              ),
              footerLine1: document
                .getElementById("cfgFooterLine1")
                .value.trim(),
              footerLine2: document
                .getElementById("cfgFooterLine2")
                .value.trim(),
            }),
          });
          showToast(
            "Pengaturan profil usaha & header nota global disimpan di server.",
          );
          await syncFromServer();
        } catch (err) {
          showToast(err.message, "error");
        }
      });

    document
      .getElementById("adminChangePasswordForm")
      ?.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (!requireOnline("ganti password admin")) return;
        const errEl = document.getElementById("adminPwFormError");
        const oldPw = document.getElementById("adminOldPassword").value;
        const newPw = document.getElementById("adminNewPassword").value;
        errEl.hidden = true;
        if (!oldPw || newPw.length < 8) {
          errEl.textContent =
            "Password saat ini wajib diisi dan password baru minimal 8 karakter.";
          errEl.hidden = false;
          return;
        }
        try {
          const res = await apiFetch("/api/auth/change-password", {
            method: "POST",
            body: JSON.stringify({ oldPassword: oldPw, newPassword: newPw }),
          });
          if (res.accessToken) accessToken = res.accessToken;
          if (res.refreshToken) refreshToken = res.refreshToken;
          saveAdminSession();
          connectSse();
          e.target.reset();
          showToast(
            "Password Admin diperbarui. Sesi lama pada perangkat lain telah dicabut.",
          );
        } catch (err) {
          errEl.textContent = err.message || "Gagal memperbarui password.";
          errEl.hidden = false;
        }
      });

    document.querySelectorAll("#receiptModal .paper-btn").forEach((b) => {
      b.addEventListener("click", () => {
        state.paperWidth = Number(b.dataset.paper);
        renderReceiptModal();
      });
    });
    document
      .getElementById("adminPrinterTransportSelect")
      ?.addEventListener("change", (e) => {
        adminPrinterTransport = e.target.value;
        try {
          localStorage.setItem(
            "stokku_admin_print_mode_v1",
            adminPrinterTransport,
          );
        } catch (_) {}
        renderReceiptModal();
      });
    document
      .getElementById("adminConnectPrinterBtn")
      ?.addEventListener("click", async () => {
        if (!window.StokkuThermalPrinter) return;
        try {
          if (adminPrinterTransport === "web_bluetooth") {
            const r = await window.StokkuThermalPrinter.connectBluetoothPrinter(
              { printerName: "RPP02N Portable 58mm (Bluetooth / USB)" },
            );
            saveAdminPairedPrinter({
              id: r.id || null,
              name: r.name,
              transport: "web_bluetooth",
              pairedAt: r.pairedAt,
            });
            showToast(`Bluetooth BLE ter-pairing ke ${r.name}.`);
          } else if (adminPrinterTransport === "web_serial") {
            const r = await window.StokkuThermalPrinter.connectSerialPrinter({
              printerName: "RPP02N Portable 58mm (Bluetooth / USB)",
            });
            saveAdminPairedPrinter({
              name: r.name,
              vendorId: r.vendorId,
              productId: r.productId,
              baudRate: r.baudRate,
              transport: "web_serial",
              pairedAt: r.pairedAt,
            });
            showToast(`USB Serial ter-pairing (${r.name}).`);
          } else {
            saveAdminPairedPrinter({
              name: "RPP02N",
              transport: adminPrinterTransport,
              pairedAt: new Date().toISOString(),
            });
            showToast(
              `Pairing RPP02N disimpan untuk mode ${adminPrinterTransport === "rawbt" ? "RawBT Android" : "Driver OS 58mm"}.`,
            );
          }
          updateAdminPairingBadge();
        } catch (err) {
          if (err?.name !== "NotFoundError") {
            showToast(err.message || "Gagal menghubungkan RPP02N.", "error");
          }
        }
      });
    document
      .getElementById("adminUnpairPrinterBtn")
      ?.addEventListener("click", async () => {
        await window.StokkuThermalPrinter?.disconnectPrinter();
        saveAdminPairedPrinter(null);
        showToast("Pairing printer Admin dilepas.");
        updateAdminPairingBadge();
      });
    document
      .getElementById("printCopyBtn")
      .addEventListener("click", async () => {
        const label =
          activeReceiptTarget.kind === "restock"
            ? activeReceiptTarget.isCopy
              ? `Nota SALINAN Stok Masuk (${state.paperWidth}mm)`
              : `Nota Stok Masuk (${state.paperWidth}mm)`
            : `Nota SALINAN (${state.paperWidth}mm)`;
        const text =
          document.getElementById("modalReceiptPre").textContent || "";
        try {
          if (window.StokkuThermalPrinter) {
            await window.StokkuThermalPrinter.printReceipt(text, {
              printerName: "RPP02N Portable 58mm (Bluetooth / USB)",
              paperWidth: state.paperWidth,
              transportMode: adminPrinterTransport,
            });
          } else if (typeof window.print === "function") {
            window.print();
          }
          showToast(`${label} dikirim ke printer RPP02N.`);
        } catch (err) {
          showToast(err.message || "Gagal mencetak nota.", "error");
        }
      });
    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.getElementById(btn.dataset.closeModal).hidden = true;
      });
    });
    window.StokkuThermalPrinter?.onHardwareStatusChange?.((ev) => {
      updateAdminPairingBadge();
      if (
        ev?.type === "ble_disconnected" &&
        !document.getElementById("receiptModal").hidden
      ) {
        showToast("Koneksi Bluetooth BLE ke printer terputus.", "error");
      } else if (
        ev?.type === "serial_disconnected" &&
        !document.getElementById("receiptModal").hidden
      ) {
        showToast("Koneksi USB Serial ke printer terputus.", "error");
      }
    });
  }

  function renderAll() {
    if (!currentAdminUser || currentAdminUser.peran !== "admin") return;
    renderChrome();
    renderOverview();
    renderStoresView();
    if (
      !document.getElementById("storeDetailModal").hidden &&
      activeDetailStoreId
    ) {
      openStoreDetailModal(activeDetailStoreId);
    }
    renderRestockView();
    renderProductsView();
    renderUsersView();
    renderTransactionsView();
    renderAuditView();
    renderSettingsView();
  }

  async function boot() {
    bindEvents();
    if (adminPairedPrinter) {
      window.StokkuThermalPrinter?.autoReconnectPairedPrinter(
        adminPairedPrinter,
      ).then((r) => {
        const t = adminPairedPrinter?.transport;
        if (
          !r?.ok &&
          !r?.deviceAuthorized &&
          (t === "web_bluetooth" || t === "web_serial")
        ) {
          saveAdminPairedPrinter(null);
        }
        updateAdminPairingBadge();
      });
    }
    const saved = loadAdminSession();
    if (saved?.user?.peran === "admin") {
      accessToken = saved.accessToken || null;
      refreshToken = saved.refreshToken || null;
      currentAdminUser = saved.user;
      const lockedOnBoot = isAdminScreenLocked();

      const enterShellRespectingLock = (reasonMsg = "") => {
        showAdminDashboardShell();
        renderAll();
        if (lockedOnBoot || !accessToken) {
          lockAdminSessionForReauth(
            reasonMsg ||
              (lockedOnBoot
                ? "Layar Admin masih terkunci."
                : "Sesi token berakhir."),
            { clearTokens: !accessToken },
          );
        }
      };

      const tryRefreshBootSession = async () => {
        if (!refreshToken) {
          accessToken = null;
          saveAdminSession();
          enterShellRespectingLock("Sesi token berakhir.");
          return;
        }
        try {
          const ref = await apiFetch("/api/auth/refresh", {
            method: "POST",
            body: JSON.stringify({ refreshToken }),
          });
          if (ref.user?.peran === "admin" && ref.user?.aktif) {
            accessToken = ref.accessToken;
            refreshToken = ref.refreshToken;
            currentAdminUser = ref.user;
            saveAdminSession();
            showAdminDashboardShell();
            if (lockedOnBoot) {
              renderAll();
              lockAdminSessionForReauth("Layar Admin masih terkunci.");
            } else {
              connectSse();
              await syncFromServer();
            }
          } else {
            showAdminLoginGate("Akses ditolak: akun bukan Admin aktif.");
          }
        } catch (refErr) {
          if (refErr?.status === 403) {
            showAdminLoginGate(
              refErr.message || "Sesi Admin dicabut: akun dinonaktifkan.",
            );
          } else if (refErr?.status === 401) {
            accessToken = null;
            refreshToken = null;
            saveAdminSession();
            enterShellRespectingLock("Sesi token berakhir.");
          } else {
            enterShellRespectingLock();
          }
        }
      };

      if (!isBrowserOnline()) {
        enterShellRespectingLock();
      } else if (accessToken) {
        try {
          const me = await apiFetch("/api/auth/me");
          if (me.user?.peran !== "admin" || !me.user?.aktif) {
            showAdminLoginGate("Akses ditolak: akun bukan Admin aktif.");
          } else {
            currentAdminUser = me.user;
            saveAdminSession();
            showAdminDashboardShell();
            if (lockedOnBoot) {
              renderAll();
              lockAdminSessionForReauth("Layar Admin masih terkunci.");
            } else {
              connectSse();
              await syncFromServer();
            }
          }
        } catch (err) {
          if (err?.status === 403) {
            showAdminLoginGate(
              err.message || "Akses ditolak: akun Admin dinonaktifkan.",
            );
          } else if (err?.status === 401) {
            await tryRefreshBootSession();
          } else {
            enterShellRespectingLock();
          }
        }
      } else if (refreshToken) {
        await tryRefreshBootSession();
      } else {
        enterShellRespectingLock("Sesi token berakhir.");
      }
    } else {
      showAdminLoginGate("");
    }
    // Real-time token keep-alive & polling fallback every 30 seconds
    setInterval(async () => {
      if (
        !isBrowserOnline() ||
        currentAdminUser?.peran !== "admin" ||
        isAdminScreenLocked() ||
        !accessToken
      ) {
        return;
      }
      const exp = getTokenExpMs(accessToken);
      if (
        refreshToken &&
        (!accessToken || (exp > 0 && Date.now() >= exp - 120000))
      ) {
        await refreshAdminSession();
      }
      if (!sseSource || sseSource.readyState === 2) {
        connectSse();
        syncFromServer();
      }
    }, 30000);
  }

  boot();
})();
