/* ==========================================================================
   StokKu UI DropdownMenu & Avatar — Base UI / shadcn/ui (base-nova) Runtime
   Provides primitives matching DropdownMenuAvatar:
   DropdownMenu > DropdownMenuTrigger (ghost icon rounded-full button + Avatar
   > AvatarImage + AvatarFallback) > DropdownMenuContent (align="end") >
   DropdownMenuGroup > DropdownMenuItem (Lucide icons) + DropdownMenuSeparator
   ========================================================================== */

(function (globalScope) {
  "use strict";

  const ICONS = {
    "badge-check":
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z"/><path d="m9 12 2 2 4-4"/></svg>',
    "credit-card":
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="20" height="14" x="2" y="5" rx="2"/><line x1="2" x2="22" y1="10" y2="10"/></svg>',
    bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>',
    "log-out":
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
    "arrow-right-left":
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/></svg>',
  };

  const openMenus = new Set();
  let globalBound = false;

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function sanitizeAvatarSrc(src) {
    const val = String(src || "").trim();
    if (!val) return "";
    if (
      /^\/[^/]/.test(val) ||
      /^[a-z0-9_./-]+\.(png|jpg|jpeg|svg|webp)$/i.test(val) ||
      /^data:image\/(png|jpeg|svg\+xml|webp);base64,/i.test(val)
    ) {
      return val;
    }
    return "";
  }

  function sanitizeHref(href) {
    const val = String(href || "").trim();
    if (!val) return "";
    if (/^(\/(?!\/)|[a-z0-9_./-]+\.html([?#].*)?)$/i.test(val)) return val;
    return "";
  }

  function closeMenuEntry(entry, { restoreFocus = false } = {}) {
    if (!entry) return;
    const { trigger, content } = entry;
    if (content) content.hidden = true;
    if (trigger && typeof trigger.setAttribute === "function") {
      trigger.setAttribute("aria-expanded", "false");
    }
    openMenus.delete(entry);
    if (restoreFocus && trigger && typeof trigger.focus === "function") {
      trigger.focus();
    }
  }

  function closeAllMenus(exceptEntry = null) {
    Array.from(openMenus).forEach((entry) => {
      if (entry !== exceptEntry) closeMenuEntry(entry);
    });
  }

  function bindGlobalHandlers() {
    if (globalBound || typeof document === "undefined") return;
    globalBound = true;
    if (typeof document.addEventListener === "function") {
      document.addEventListener("click", (e) => {
        if (!openMenus.size) return;
        Array.from(openMenus).forEach((entry) => {
          const { root } = entry;
          if (root && typeof root.contains === "function" && e?.target) {
            if (root.contains(e.target)) return;
          }
          closeMenuEntry(entry);
        });
      });
      document.addEventListener("keydown", (e) => {
        if (!openMenus.size) return;
        if (e.key === "Escape") {
          e.preventDefault();
          const last = Array.from(openMenus).pop();
          closeAllMenus();
          if (last?.trigger && typeof last.trigger.focus === "function") {
            last.trigger.focus();
          }
        }
      });
    }
  }

  function getFocusableItems(contentEl) {
    if (!contentEl || typeof contentEl.querySelectorAll !== "function") {
      return [];
    }
    return Array.from(contentEl.querySelectorAll('[role="menuitem"]')).filter(
      (el) => !el.disabled && !el.hidden,
    );
  }

  function attachDropdownKeyboard(entry) {
    const { trigger, content } = entry;
    if (!trigger || !content) return;

    content.addEventListener("keydown", (e) => {
      const items = getFocusableItems(content);
      if (!items.length) return;
      const curIdx = items.indexOf(
        typeof document !== "undefined" ? document.activeElement : null,
      );
      if (e.key === "ArrowDown") {
        e.preventDefault();
        const next = items[(curIdx + 1) % items.length];
        if (next && typeof next.focus === "function") next.focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const prev = items[(curIdx - 1 + items.length) % items.length];
        if (prev && typeof prev.focus === "function") prev.focus();
      } else if (e.key === "Home") {
        e.preventDefault();
        if (typeof items[0].focus === "function") items[0].focus();
      } else if (e.key === "End") {
        e.preventDefault();
        if (typeof items[items.length - 1].focus === "function") {
          items[items.length - 1].focus();
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        closeMenuEntry(entry, { restoreFocus: true });
      }
    });

    trigger.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (content.hidden) {
          closeAllMenus(entry);
          content.hidden = false;
          trigger.setAttribute("aria-expanded", "true");
          openMenus.add(entry);
        }
        const first = getFocusableItems(content)[0];
        if (first && typeof first.focus === "function") first.focus();
      }
    });
  }

  function mountAvatarMenu(hostEl, options = {}) {
    if (!hostEl || typeof document === "undefined") return null;
    bindGlobalHandlers();

    const {
      idPrefix = "profileDropdown",
      initials = "US",
      avatarSrc = "",
      name = "Pengguna",
      subtitle = "@-",
      roleBadge = "USER",
      roleBadgeClass = "badge badge-emerald",
      align = "end",
      alertCount = 0,
      groups = [],
      onOpen = null,
    } = options;

    Array.from(openMenus).forEach((prevEntry) => {
      if (
        !prevEntry?.root?.isConnected ||
        (typeof hostEl.contains === "function" &&
          hostEl.contains(prevEntry.root))
      ) {
        openMenus.delete(prevEntry);
      }
    });
    hostEl.innerHTML = "";
    const root = document.createElement("div");
    root.className = "ui-dropdown";
    root.setAttribute("data-slot", "dropdown-menu");

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.id = `${idPrefix}Btn`;
    trigger.className = "ui-btn-icon-round";
    trigger.setAttribute("data-slot", "dropdown-menu-trigger");
    trigger.setAttribute("aria-haspopup", "menu");
    trigger.setAttribute("aria-expanded", "false");
    trigger.setAttribute("aria-label", `Menu profil ${name}`);
    trigger.title = `${name} (${subtitle})`;

    const avatar = document.createElement("span");
    avatar.className = "ui-avatar";
    avatar.setAttribute("data-slot", "avatar");

    const safeSrc = sanitizeAvatarSrc(avatarSrc);
    if (safeSrc) {
      const img = document.createElement("img");
      img.className = "ui-avatar-image";
      img.setAttribute("data-slot", "avatar-image");
      img.src = safeSrc;
      img.alt = name;
      img.addEventListener("error", () => {
        img.hidden = true;
      });
      avatar.appendChild(img);
    }

    const fallback = document.createElement("span");
    fallback.className = "ui-avatar-fallback";
    fallback.setAttribute("data-slot", "avatar-fallback");
    fallback.id = `${idPrefix}Fallback`;
    fallback.textContent = initials || "US";
    avatar.appendChild(fallback);
    trigger.appendChild(avatar);

    if (Number(alertCount) > 0) {
      const dot = document.createElement("span");
      dot.className = "ui-avatar-dot";
      dot.setAttribute("aria-hidden", "true");
      trigger.appendChild(dot);
    }

    const content = document.createElement("div");
    content.id = `${idPrefix}Menu`;
    content.className = "ui-dropdown-content";
    content.setAttribute("data-slot", "dropdown-menu-content");
    content.setAttribute("data-align", align === "start" ? "start" : "end");
    content.setAttribute("role", "menu");
    content.hidden = true;

    const header = document.createElement("div");
    header.className = "ui-dropdown-header";
    header.innerHTML = `
      <div class="ui-dropdown-header-meta">
        <strong>${escapeHtml(name)}</strong>
        <small>${escapeHtml(subtitle)}</small>
      </div>
      <span class="${escapeHtml(roleBadgeClass)}">${escapeHtml(roleBadge)}</span>
    `;
    content.appendChild(header);

    const entry = { root, trigger, content };

    groups.forEach((groupItems) => {
      if (!Array.isArray(groupItems) || !groupItems.length) return;
      const sep = document.createElement("div");
      sep.className = "ui-dropdown-separator";
      sep.setAttribute("data-slot", "dropdown-menu-separator");
      sep.setAttribute("role", "separator");
      content.appendChild(sep);

      const groupEl = document.createElement("div");
      groupEl.className = "ui-dropdown-group";
      groupEl.setAttribute("data-slot", "dropdown-menu-group");
      groupEl.setAttribute("role", "group");

      groupItems.forEach((item) => {
        const safeHref = item.href ? sanitizeHref(item.href) : "";
        const itemEl = document.createElement(safeHref ? "a" : "button");
        if (!safeHref) itemEl.type = "button";
        else itemEl.href = safeHref;
        if (item.id) itemEl.id = item.id;
        itemEl.className = [
          "ui-dropdown-item",
          item.destructive ? "is-destructive" : "",
        ]
          .filter(Boolean)
          .join(" ");
        itemEl.setAttribute("data-slot", "dropdown-menu-item");
        itemEl.setAttribute("role", "menuitem");

        const iconSvg = ICONS[item.icon] || "";
        const badgeHtml =
          item.badge !== undefined && item.badge !== null && item.badge !== ""
            ? `<span class="ui-dropdown-item-badge ${item.badgeAlert ? "is-alert" : ""}">${escapeHtml(item.badge)}</span>`
            : "";

        itemEl.innerHTML = `${iconSvg}<span class="ui-dropdown-item-label">${escapeHtml(item.label)}</span>${badgeHtml}`;
        itemEl.addEventListener("click", (ev) => {
          closeMenuEntry(entry);
          if (typeof item.onSelect === "function") {
            item.onSelect(ev);
          }
        });
        groupEl.appendChild(itemEl);
      });

      content.appendChild(groupEl);
    });

    trigger.addEventListener("click", (e) => {
      if (typeof e.stopPropagation === "function") e.stopPropagation();
      const willOpen = content.hidden;
      closeAllMenus(entry);
      if (willOpen) {
        if (typeof onOpen === "function") onOpen();
        content.hidden = false;
        trigger.setAttribute("aria-expanded", "true");
        openMenus.add(entry);
      } else {
        closeMenuEntry(entry);
      }
    });

    attachDropdownKeyboard(entry);
    root.appendChild(trigger);
    root.appendChild(content);
    hostEl.appendChild(root);

    return {
      root,
      trigger,
      content,
      close: () => closeMenuEntry(entry),
      open: () => {
        closeAllMenus(entry);
        content.hidden = false;
        trigger.setAttribute("aria-expanded", "true");
        openMenus.add(entry);
      },
    };
  }

  const api = {
    ICONS,
    mountAvatarMenu,
    closeAllMenus,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  globalScope.StokkuDropdownMenu = api;
})(typeof window !== "undefined" ? window : globalThis);
