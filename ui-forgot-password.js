/* ==========================================================================
   StokKu Shared Forgot Password / PIN Flow (Email OTP Verification)
   Reused cleanly across Sales Login (dashboard.html) & Admin Login (admin.html)
   ========================================================================== */

(function (globalScope) {
  "use strict";

  const MODAL_ID = "stokkuForgotPasswordModal";
  const COOLDOWN_SECONDS = 45;
  const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  let state = {
    scope: "admin",
    step: "request",
    email: "",
    apiBaseUrl: "",
    onSuccess: null,
    showToast: null,
    cooldownLeft: 0,
    cooldownTimer: null,
    submitting: false,
  };

  function notify(msg, type = "info") {
    if (typeof state.showToast === "function") {
      state.showToast(msg, type);
      return;
    }
    const toastApi = globalScope.StokkuToast;
    if (toastApi && typeof toastApi.add === "function") {
      toastApi.add({
        title: msg,
        type:
          type === "error"
            ? "error"
            : type === "warning"
              ? "warning"
              : "success",
      });
    }
  }

  function clearCooldownTimer() {
    if (state.cooldownTimer) {
      clearInterval(state.cooldownTimer);
      state.cooldownTimer = null;
    }
  }

  function startCooldown(seconds = COOLDOWN_SECONDS) {
    clearCooldownTimer();
    state.cooldownLeft = Math.max(0, Number(seconds) || 0);
    updateResendUi();
    if (state.cooldownLeft <= 0) return;
    state.cooldownTimer = setInterval(() => {
      state.cooldownLeft = Math.max(0, state.cooldownLeft - 1);
      updateResendUi();
      if (state.cooldownLeft <= 0) {
        clearCooldownTimer();
      }
    }, 1000);
  }

  function updateResendUi() {
    const resendBtn = document.getElementById("fpResendBtn");
    if (!resendBtn) return;
    if (state.cooldownLeft > 0) {
      resendBtn.disabled = true;
      resendBtn.textContent = `Kirim ulang (${state.cooldownLeft}d)`;
    } else {
      resendBtn.disabled = state.submitting;
      resendBtn.textContent = "Kirim ulang kode";
    }
  }

  function showError(msg) {
    const el = document.getElementById("fpFormError");
    if (!el) return;
    if (!msg) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.textContent = msg;
    el.hidden = false;
  }

  function setLoading(busy) {
    state.submitting = Boolean(busy);
    const submitBtn = document.getElementById("fpSubmitBtn");
    if (submitBtn) {
      submitBtn.disabled = busy;
      if (state.step === "request") {
        submitBtn.textContent = busy
          ? "Mengirim Kode..."
          : "Kirim Kode Verifikasi";
      } else {
        submitBtn.textContent = busy
          ? "Memverifikasi..."
          : state.scope === "user"
            ? "Simpan PIN Baru"
            : "Simpan Password Baru";
      }
    }
    updateResendUi();
  }

  function configureSecretFields({ preserveValues = false } = {}) {
    const isSales = state.scope === "user";
    const secretLabel = document.getElementById("fpNewSecretLabel");
    const secretInput = document.getElementById("fpNewSecretInput");
    const secretHint = document.getElementById("fpNewSecretHint");
    const confirmLabel = document.getElementById("fpConfirmSecretLabel");
    const confirmInput = document.getElementById("fpConfirmSecretInput");
    if (!secretInput || !confirmInput) return;

    if (!preserveValues) {
      secretInput.value = "";
      confirmInput.value = "";
    }

    [secretInput, confirmInput].forEach((inp) => {
      if (isSales) {
        inp.type = "text";
        inp.classList.add("input-pin-masked");
        inp.setAttribute("inputmode", "numeric");
        inp.setAttribute("pattern", "[0-9]*");
        inp.setAttribute("minlength", "4");
        inp.setAttribute("autocomplete", "off");
      } else {
        inp.type = "password";
        inp.classList.remove("input-pin-masked");
        inp.setAttribute("inputmode", "text");
        inp.removeAttribute("pattern");
        inp.setAttribute("minlength", "8");
        inp.setAttribute("autocomplete", "new-password");
      }
    });

    if (secretLabel) {
      secretLabel.textContent = isSales
        ? "PIN Sales Baru (Angka Min. 4 Digit) *"
        : "Password Admin Baru (Min. 8 Karakter) *";
    }
    if (confirmLabel) {
      confirmLabel.textContent = isSales
        ? "Ulangi PIN Sales Baru *"
        : "Ulangi Password Admin Baru *";
    }
    if (secretHint) {
      secretHint.textContent = isSales
        ? "Gunakan PIN angka minimal 4 digit (hanya 0-9)."
        : "Gunakan password minimal 8 karakter.";
    }
    secretInput.placeholder = isSales
      ? "Masukkan PIN baru (angka)"
      : "Minimal 8 karakter";
    confirmInput.placeholder = isSales
      ? "Ketik ulang PIN baru"
      : "Ketik ulang password baru";
  }

  function syncModalUi() {
    const isSales = state.scope === "user";
    const titleEl = document.getElementById("fpModalTitle");
    const stepBadge = document.getElementById("fpStepBadge");
    const descEl = document.getElementById("fpModalDesc");
    const reqWrap = document.getElementById("fpStepRequest");
    const verWrap = document.getElementById("fpStepVerify");
    const emailDisplay = document.getElementById("fpTargetEmailDisplay");

    if (titleEl) {
      titleEl.textContent = isSales ? "Lupa PIN Sales" : "Lupa Password Admin";
    }
    if (stepBadge) {
      stepBadge.textContent =
        state.step === "request"
          ? "Langkah 1 dari 2 · Verifikasi Email"
          : "Langkah 2 dari 2 · Masukkan Kode OTP";
    }
    if (descEl) {
      descEl.textContent =
        state.step === "request"
          ? isSales
            ? "Masukkan email terdaftar milik akun Sales Anda untuk menerima kode OTP 6 digit."
            : "Masukkan email terdaftar akun Admin Anda untuk menerima kode OTP 6 digit."
          : isSales
            ? "Periksa kotak masuk atau folder spam email Anda, lalu masukkan kode OTP 6 digit dan PIN Sales baru."
            : "Periksa kotak masuk atau folder spam email Anda, lalu masukkan kode OTP 6 digit dan password Admin baru.";
    }
    if (reqWrap) reqWrap.hidden = state.step !== "request";
    if (verWrap) verWrap.hidden = state.step !== "verify";
    if (emailDisplay) emailDisplay.textContent = state.email;

    showError("");
    setLoading(false);
  }

  async function apiPost(path, payload) {
    const res = await fetch(`${state.apiBaseUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  async function sendOtpRequest(email, { isResend = false } = {}) {
    const epoch = ++state.requestEpoch;
    const data = await apiPost("/api/auth/forgot-password", {
      email,
      scope: state.scope,
    });
    if (epoch !== state.requestEpoch) return;
    state.email = email;
    state.step = "verify";
    configureSecretFields({ preserveValues: isResend });
    syncModalUi();
    startCooldown(COOLDOWN_SECONDS);
    notify(
      data.message || "Kode verifikasi 6 digit telah dikirim ke email Anda.",
      "info",
    );
    const otpInp = document.getElementById("fpOtpInput");
    if (otpInp) {
      if (!isResend) otpInp.value = "";
      otpInp.focus();
    }
  }

  async function handleFormSubmit(e) {
    e.preventDefault();
    if (state.submitting) return;
    showError("");

    if (state.step === "request") {
      const email = String(document.getElementById("fpEmailInput")?.value || "")
        .trim()
        .toLowerCase();
      if (!email || !EMAIL_REGEX.test(email)) {
        showError(
          "Masukkan alamat email yang valid (contoh: nama@domain.com).",
        );
        document.getElementById("fpEmailInput")?.focus();
        return;
      }
      setLoading(true);
      try {
        await sendOtpRequest(email);
      } catch (err) {
        showError(err.message || "Gagal mengirim kode verifikasi.");
      } finally {
        setLoading(false);
      }
      return;
    }

    const code = String(
      document.getElementById("fpOtpInput")?.value || "",
    ).trim();
    const newSecret = String(
      document.getElementById("fpNewSecretInput")?.value || "",
    );
    const confirmSecret = String(
      document.getElementById("fpConfirmSecretInput")?.value || "",
    );

    if (!/^\d{6}$/.test(code)) {
      showError("Masukkan 6 digit kode verifikasi OTP dari email Anda.");
      document.getElementById("fpOtpInput")?.focus();
      return;
    }
    if (state.scope === "user") {
      if (!/^\d{4,}$/.test(newSecret)) {
        showError("PIN Sales baru wajib berupa angka minimal 4 digit.");
        document.getElementById("fpNewSecretInput")?.focus();
        return;
      }
    } else if (newSecret.length < 8) {
      showError("Password Admin baru minimal 8 karakter.");
      document.getElementById("fpNewSecretInput")?.focus();
      return;
    }
    if (newSecret !== confirmSecret) {
      showError(
        state.scope === "user"
          ? "Konfirmasi PIN baru tidak cocok."
          : "Konfirmasi password baru tidak cocok.",
      );
      document.getElementById("fpConfirmSecretInput")?.focus();
      return;
    }

    const verifyEpoch = ++state.requestEpoch;
    setLoading(true);
    try {
      const data = await apiPost("/api/auth/reset-password-email", {
        email: state.email,
        code,
        newPassword: newSecret,
        scope: state.scope,
      });
      if (verifyEpoch !== state.requestEpoch) return;
      closeModal();
      notify(data.message || "Kredensial berhasil diperbarui.", "success");
      if (typeof state.onSuccess === "function") {
        state.onSuccess({
          username: data.username || "",
          email: state.email,
          role: data.role || state.scope,
        });
      }
    } catch (err) {
      if (verifyEpoch !== state.requestEpoch) return;
      showError(err.message || "Gagal memverifikasi kode OTP.");
    } finally {
      if (verifyEpoch === state.requestEpoch) setLoading(false);
    }
  }

  function ensureModal() {
    let modal = document.getElementById(MODAL_ID);
    if (modal) return modal;

    modal = document.createElement("div");
    modal.id = MODAL_ID;
    modal.className = "modal-backdrop";
    modal.hidden = true;
    modal.innerHTML = `
      <div class="modal-card fp-modal-card" role="dialog" aria-modal="true" aria-labelledby="fpModalTitle">
        <div class="modal-head">
          <div>
            <span class="fp-step-badge" id="fpStepBadge">Langkah 1 dari 2 · Verifikasi Email</span>
            <h2 id="fpModalTitle">Lupa Password</h2>
          </div>
          <button type="button" class="modal-close" id="fpCloseBtn" aria-label="Tutup dialog">&times;</button>
        </div>
        <p class="fp-desc" id="fpModalDesc"></p>
        <form id="fpForm" class="stack-form" novalidate>
          <div id="fpStepRequest">
            <div class="field">
              <label for="fpEmailInput">Alamat Email Terdaftar *</label>
              <input
                type="email"
                id="fpEmailInput"
                class="input"
                placeholder="nama@email.com"
                autocomplete="email"
                required
              />
            </div>
          </div>

          <div id="fpStepVerify" hidden>
            <div class="fp-email-pill">
              <span>Dikirim ke <strong id="fpTargetEmailDisplay"></strong></span>
              <button type="button" class="fp-inline-link" id="fpChangeEmailBtn">Ganti Email</button>
            </div>

            <div class="field">
              <label for="fpOtpInput">Kode Verifikasi OTP (6 Angka) *</label>
              <input
                type="text"
                id="fpOtpInput"
                class="input fp-otp-input"
                inputmode="numeric"
                pattern="[0-9]*"
                maxlength="6"
                placeholder="000000"
                autocomplete="one-time-code"
              />
              <div class="fp-resend-row">
                <span>Berlaku 15 menit</span>
                <button type="button" class="fp-inline-link" id="fpResendBtn">Kirim ulang kode</button>
              </div>
            </div>

            <div class="field">
              <label for="fpNewSecretInput" id="fpNewSecretLabel">Password Baru *</label>
              <input type="password" id="fpNewSecretInput" class="input" />
              <small id="fpNewSecretHint" style="font-size:0.73rem;color:var(--ink-muted)"></small>
            </div>

            <div class="field">
              <label for="fpConfirmSecretInput" id="fpConfirmSecretLabel">Ulangi Password Baru *</label>
              <input type="password" id="fpConfirmSecretInput" class="input" />
            </div>
          </div>

          <div class="form-error" id="fpFormError" hidden></div>

          <div class="modal-actions">
            <button type="button" class="btn btn-outline" id="fpCancelBtn">Batal</button>
            <button type="submit" class="btn btn-primary" id="fpSubmitBtn">Kirim Kode Verifikasi</button>
          </div>
        </form>
      </div>
    `;
    document.body.appendChild(modal);

    document
      .getElementById("fpCloseBtn")
      ?.addEventListener("click", closeModal);
    document
      .getElementById("fpCancelBtn")
      ?.addEventListener("click", closeModal);
    modal.addEventListener("click", (e) => {
      if (e.target === modal) closeModal();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !modal.hidden) closeModal();
    });

    document.getElementById("fpOtpInput")?.addEventListener("input", (e) => {
      e.target.value = e.target.value.replace(/\D/g, "").slice(0, 6);
    });
    ["fpNewSecretInput", "fpConfirmSecretInput"].forEach((id) => {
      document.getElementById(id)?.addEventListener("input", (e) => {
        if (state.scope === "user") {
          e.target.value = e.target.value.replace(/\D/g, "");
        }
      });
    });

    document
      .getElementById("fpChangeEmailBtn")
      ?.addEventListener("click", () => {
        if (state.submitting) return;
        state.step = "request";
        syncModalUi();
        const inp = document.getElementById("fpEmailInput");
        if (inp) {
          inp.value = state.email;
          inp.focus();
        }
      });

    document
      .getElementById("fpResendBtn")
      ?.addEventListener("click", async () => {
        if (state.submitting || state.cooldownLeft > 0 || !state.email) return;
        showError("");
        setLoading(true);
        try {
          await sendOtpRequest(state.email, { isResend: true });
        } catch (err) {
          showError(err.message || "Gagal mengirim ulang kode.");
        } finally {
          setLoading(false);
        }
      });

    document
      .getElementById("fpForm")
      ?.addEventListener("submit", handleFormSubmit);
    return modal;
  }

  function closeModal() {
    state.requestEpoch = (state.requestEpoch || 0) + 1;
    clearCooldownTimer();
    const modal = document.getElementById(MODAL_ID);
    if (modal) modal.hidden = true;
    state.submitting = false;
  }

  function open({
    scope = "admin",
    initialIdentifier = "",
    apiBaseUrl = "",
    onSuccess = null,
    showToast = null,
  } = {}) {
    const modal = ensureModal();
    clearCooldownTimer();
    const trimmed = String(initialIdentifier || "")
      .trim()
      .toLowerCase();
    state.scope = scope === "user" ? "user" : "admin";
    state.step = "request";
    state.email = EMAIL_REGEX.test(trimmed) ? trimmed : "";
    state.apiBaseUrl = String(apiBaseUrl || "");
    state.onSuccess = onSuccess;
    state.showToast = showToast;
    state.cooldownLeft = 0;
    state.submitting = false;

    const emailInp = document.getElementById("fpEmailInput");
    if (emailInp) emailInp.value = state.email;

    configureSecretFields();
    syncModalUi();
    modal.hidden = false;
    setTimeout(() => {
      document.getElementById("fpEmailInput")?.focus();
    }, 30);
  }

  globalScope.StokkuForgotPassword = {
    open,
    close: closeModal,
  };
})(typeof window !== "undefined" ? window : globalThis);
