/* ==========================================================================
   StokKu UI Toast — Base UI / shadcn/ui (base-nova) Imperative Toast Manager
   Provides Base UI Toast API:
   toast.add({ title, description, type, timeout, actionProps })
   toast.close(id) · toast.update(id, opts) · toast.promise(promise, handlers)
   Types: "success" | "info" | "warning" | "error" | "loading" | "default"
   ========================================================================== */

(function (globalScope) {
  "use strict";

  const DEFAULT_TIMEOUT_MS = 4500;
  const MAX_VISIBLE_TOASTS = 4;

  const ICONS = {
    success:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>',
    warning:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
    error:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/></svg>',
    loading:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>',
    close:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
  };

  let idSeq = 1;
  const activeToasts = new Map();

  function normalizeType(type) {
    const t = String(type || "default").toLowerCase();
    if (
      t === "success" ||
      t === "info" ||
      t === "warning" ||
      t === "error" ||
      t === "loading"
    ) {
      return t;
    }
    return "default";
  }

  function ensureViewport(customContainer) {
    if (customContainer) {
      customContainer.setAttribute("data-slot", "toast-viewport");
      if (
        customContainer.classList &&
        typeof customContainer.classList.add === "function"
      ) {
        customContainer.classList.add("ui-toaster");
      }
      return customContainer;
    }
    if (typeof document === "undefined") return null;
    let region = document.getElementById("toastRegion");
    if (!region) {
      region = document.querySelector?.('[data-slot="toast-viewport"]') || null;
    }
    if (!region && document.body) {
      region = document.createElement("div");
      region.id = "toastRegion";
      region.className = "toast-region ui-toaster";
      region.setAttribute("aria-live", "polite");
      document.body.appendChild(region);
    }
    if (region) {
      region.setAttribute("data-slot", "toast-viewport");
      if (region.classList && typeof region.classList.add === "function") {
        region.classList.add("ui-toaster");
      }
    }
    return region;
  }

  function clearTimer(entry) {
    if (entry?.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
  }

  function scheduleAutoClose(entry) {
    clearTimer(entry);
    if (!entry || entry.closed) return;
    if (entry.type === "loading" && entry.timeout === undefined) return;
    const delay =
      entry.timeout === 0 || entry.timeout === null
        ? null
        : Math.max(800, Number(entry.timeout ?? DEFAULT_TIMEOUT_MS));
    if (delay === null || !Number.isFinite(delay)) return;
    entry.timer = setTimeout(() => {
      close(entry.id);
    }, delay);
    if (typeof entry.timer?.unref === "function") {
      entry.timer.unref();
    }
  }

  function renderEntryContent(entry) {
    const { el, title, description, type, actionProps } = entry;
    el.innerHTML = "";
    el.className = "ui-toast toast";
    el.setAttribute("data-slot", "toast");
    el.setAttribute("data-type", type);
    el.setAttribute("data-toast-id", entry.id);
    el.setAttribute("role", type === "error" ? "alert" : "status");
    el.setAttribute("aria-live", type === "error" ? "assertive" : "polite");

    if (ICONS[type]) {
      const iconWrap = document.createElement("span");
      iconWrap.className = "ui-toast-icon";
      iconWrap.innerHTML = ICONS[type];
      el.appendChild(iconWrap);
    }

    const body = document.createElement("div");
    body.className = "ui-toast-body";

    if (title) {
      const titleEl = document.createElement("div");
      titleEl.className = "ui-toast-title";
      titleEl.setAttribute("data-slot", "toast-title");
      titleEl.textContent = String(title);
      body.appendChild(titleEl);
    }

    if (description) {
      const descEl = document.createElement("div");
      descEl.className = "ui-toast-description";
      descEl.setAttribute("data-slot", "toast-description");
      descEl.textContent = String(description);
      body.appendChild(descEl);
    }

    el.appendChild(body);

    const actions = document.createElement("div");
    actions.className = "ui-toast-actions";

    if (actionProps && (actionProps.children || actionProps.label)) {
      const actionBtn = document.createElement("button");
      actionBtn.type = "button";
      actionBtn.className = "ui-toast-action";
      actionBtn.setAttribute("data-slot", "toast-action");
      actionBtn.textContent = String(actionProps.children ?? actionProps.label);
      actionBtn.addEventListener("click", (ev) => {
        if (typeof actionProps.onClick === "function") {
          actionProps.onClick(ev, entry.id);
        }
        if (actionProps.closeOnClick !== false) {
          close(entry.id);
        }
      });
      actions.appendChild(actionBtn);
    }

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "ui-toast-close";
    closeBtn.setAttribute("data-slot", "toast-close");
    closeBtn.setAttribute("aria-label", "Tutup notifikasi");
    closeBtn.innerHTML = ICONS.close;
    closeBtn.addEventListener("click", () => close(entry.id));
    actions.appendChild(closeBtn);

    el.appendChild(actions);
  }

  function attachDismissBehaviors(entry) {
    const el = entry.el;
    let startX = null;
    let activePointerId = null;
    let curDx = 0;

    el.addEventListener("mouseenter", () => clearTimer(entry));
    el.addEventListener("mouseleave", () => scheduleAutoClose(entry));
    el.addEventListener("focusin", () => clearTimer(entry));
    el.addEventListener("focusout", () => scheduleAutoClose(entry));

    el.addEventListener("pointerdown", (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      startX = e.clientX ?? null;
      activePointerId = e.pointerId ?? null;
      curDx = 0;
      if (
        activePointerId !== null &&
        typeof el.setPointerCapture === "function"
      ) {
        try {
          el.setPointerCapture(activePointerId);
        } catch (_) {}
      }
    });
    const finishSwipe = (cancelled = false) => {
      if (startX === null) return;
      startX = null;
      activePointerId = null;
      if (!cancelled && curDx >= 72) {
        close(entry.id);
      } else if (el.style) {
        el.style.transform = "";
        el.style.opacity = "";
      }
      curDx = 0;
    };
    el.addEventListener("pointermove", (e) => {
      if (startX === null || e.clientX === undefined) return;
      if (
        activePointerId !== null &&
        e.pointerId !== undefined &&
        e.pointerId !== activePointerId
      ) {
        return;
      }
      if (
        e.pointerType === "mouse" &&
        e.buttons !== undefined &&
        e.buttons === 0
      ) {
        finishSwipe(true);
        return;
      }
      curDx = Math.max(0, e.clientX - startX);
      if (curDx > 6 && el.style) {
        el.style.transform = `translateX(${curDx}px)`;
        el.style.opacity = String(Math.max(0.25, 1 - curDx / 160));
      }
    });
    el.addEventListener("pointerup", () => finishSwipe(false));
    el.addEventListener("pointercancel", () => finishSwipe(true));
  }

  function add(opts = {}, container = null) {
    const viewport = ensureViewport(container);
    if (!viewport || typeof document === "undefined") return "";

    const options = typeof opts === "string" ? { title: opts } : opts || {};
    const id = String(options.id || `toast-${idSeq++}`);

    if (activeToasts.has(id)) {
      update(id, options);
      return id;
    }

    while (activeToasts.size >= MAX_VISIBLE_TOASTS) {
      const oldestId = activeToasts.keys().next().value;
      if (!oldestId) break;
      close(oldestId, { immediate: true });
    }

    const el = document.createElement("div");
    const entry = {
      id,
      el,
      title: options.title || "",
      description: options.description || "",
      type: normalizeType(options.type),
      timeout: options.timeout,
      actionProps: options.actionProps || null,
      timer: null,
      closed: false,
    };

    renderEntryContent(entry);
    attachDismissBehaviors(entry);
    viewport.appendChild(el);
    activeToasts.set(id, entry);
    scheduleAutoClose(entry);
    return id;
  }

  function update(id, opts = {}) {
    const entry = activeToasts.get(String(id));
    if (!entry || entry.closed) return false;
    if (opts.title !== undefined) entry.title = opts.title;
    if (opts.description !== undefined) entry.description = opts.description;
    if (opts.type !== undefined) entry.type = normalizeType(opts.type);
    if (opts.timeout !== undefined) entry.timeout = opts.timeout;
    if (opts.actionProps !== undefined) entry.actionProps = opts.actionProps;
    renderEntryContent(entry);
    scheduleAutoClose(entry);
    return true;
  }

  function close(id, { immediate = false } = {}) {
    if (id === undefined || id === null) {
      Array.from(activeToasts.keys()).forEach((k) => close(k, { immediate }));
      return;
    }
    const entry = activeToasts.get(String(id));
    if (!entry || entry.closed) return;
    entry.closed = true;
    clearTimer(entry);
    activeToasts.delete(entry.id);
    if (immediate || !entry.el?.setAttribute) {
      if (typeof entry.el?.remove === "function") entry.el.remove();
      return;
    }
    entry.el.setAttribute("data-closing", "true");
    const t = setTimeout(() => {
      if (typeof entry.el?.remove === "function") entry.el.remove();
    }, 160);
    if (typeof t?.unref === "function") t.unref();
  }

  function normalizeOutcome(val, fallbackTitle) {
    if (val && typeof val === "object") {
      return {
        title: val.title ?? fallbackTitle,
        description: val.description ?? "",
        actionProps: val.actionProps ?? null,
        timeout: val.timeout,
      };
    }
    return { title: String(val ?? fallbackTitle), description: "" };
  }

  function promise(taskPromise, messages = {}, container = null) {
    const loadingOpts = normalizeOutcome(
      messages.loading,
      "Memproses permintaan...",
    );
    const id = add(
      {
        ...loadingOpts,
        type: "loading",
        timeout: null,
      },
      container,
    );

    return Promise.resolve(taskPromise).then(
      (result) => {
        const raw =
          typeof messages.success === "function"
            ? messages.success(result)
            : messages.success;
        const okOpts = normalizeOutcome(raw, "Berhasil diproses");
        update(id, {
          ...okOpts,
          type: "success",
          timeout: okOpts.timeout ?? DEFAULT_TIMEOUT_MS,
        });
        return result;
      },
      (err) => {
        const raw =
          typeof messages.error === "function"
            ? messages.error(err)
            : messages.error;
        const errOpts = normalizeOutcome(
          raw,
          err?.message || "Terjadi kesalahan.",
        );
        update(id, {
          ...errOpts,
          type: "error",
          timeout: errOpts.timeout ?? DEFAULT_TIMEOUT_MS,
        });
        throw err;
      },
    );
  }

  /**
   * Maps concise showToast(msg, type, opts) calls cleanly onto shadcn Base UI Toast.
   */
  function show(msg, type = "success", extra = {}) {
    const normType = normalizeType(type);
    const defaultTitles = {
      success: "Berhasil",
      info: "Informasi",
      warning: "Perhatian",
      error: "Gagal",
      loading: "Memproses...",
      default: "Notifikasi",
    };
    const rawMsg = String(msg || "");
    const hasTitle = Boolean(extra && extra.title);
    const title = hasTitle
      ? extra.title
      : defaultTitles[normType] || "Notifikasi";
    const description =
      extra && extra.description !== undefined ? extra.description : rawMsg;

    return add({
      ...extra,
      title,
      description,
      type: normType,
    });
  }

  const toastApi = {
    add,
    update,
    close,
    promise,
    show,
    ICONS,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = toastApi;
  }
  globalScope.StokkuToast = toastApi;
  globalScope.toast = toastApi;
})(typeof window !== "undefined" ? window : globalThis);
