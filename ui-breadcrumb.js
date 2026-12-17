/* ==========================================================================
   StokKu UI Breadcrumb — Base UI / shadcn/ui (base-nova) Component Runtime
   Provides declarative & imperative primitives:
   Breadcrumb, BreadcrumbList, BreadcrumbItem, BreadcrumbLink,
   BreadcrumbPage, BreadcrumbSeparator, BreadcrumbEllipsis + DropdownMenu
   ========================================================================== */

(function (globalScope) {
  "use strict";

  const CHEVRON_RIGHT_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';
  const CHEVRON_DOWN_SVG =
    '<svg class="ui-breadcrumb-trigger-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  const ELLIPSIS_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/></svg>';
  const CHECK_SVG =
    '<svg class="ui-breadcrumb-menu-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

  let portalRoot = null;
  let activeMenuState = null; // { trigger, menuEl }
  let globalListenersBound = false;
  let uidCounter = 1;

  function ensurePortalRoot() {
    if (typeof document === "undefined" || !document.body) return null;
    if (portalRoot && portalRoot.isConnected) return portalRoot;
    portalRoot = document.getElementById("uiBreadcrumbPortalRoot");
    if (!portalRoot) {
      portalRoot = document.createElement("div");
      portalRoot.id = "uiBreadcrumbPortalRoot";
      document.body.appendChild(portalRoot);
    }
    return portalRoot;
  }

  function closeMenu({ restoreFocus = false } = {}) {
    if (!activeMenuState) return;
    const { trigger, menuEl } = activeMenuState;
    if (menuEl) {
      menuEl.hidden = true;
      if (typeof menuEl.remove === "function") menuEl.remove();
    }
    if (trigger && typeof trigger.setAttribute === "function") {
      trigger.setAttribute("aria-expanded", "false");
    }
    activeMenuState = null;
    if (restoreFocus && trigger && typeof trigger.focus === "function") {
      trigger.focus();
    }
  }

  function bindGlobalListeners() {
    if (globalListenersBound || typeof document === "undefined") return;
    globalListenersBound = true;
    document.addEventListener("pointerdown", (e) => {
      if (!activeMenuState) return;
      const { trigger, menuEl } = activeMenuState;
      if (
        (trigger && trigger.contains && trigger.contains(e.target)) ||
        (menuEl && menuEl.contains && menuEl.contains(e.target))
      ) {
        return;
      }
      closeMenu();
    });
    document.addEventListener("keydown", (e) => {
      if (!activeMenuState) return;
      if (e.key === "Escape") {
        e.preventDefault();
        closeMenu({ restoreFocus: true });
      }
    });
    if (typeof globalScope.addEventListener === "function") {
      globalScope.addEventListener("resize", () => closeMenu());
      globalScope.addEventListener(
        "scroll",
        (e) => {
          if (!activeMenuState) return;
          if (Date.now() - (activeMenuState.openedAt || 0) < 150) return;
          if (
            activeMenuState.menuEl &&
            typeof activeMenuState.menuEl.contains === "function" &&
            e?.target &&
            activeMenuState.menuEl.contains(e.target)
          ) {
            return;
          }
          closeMenu();
        },
        true,
      );
    }
  }

  function positionMenu(trigger, menuEl) {
    if (
      !trigger ||
      !menuEl ||
      typeof trigger.getBoundingClientRect !== "function"
    )
      return;
    const rect = trigger.getBoundingClientRect();
    const vw = globalScope.innerWidth || 1024;
    const vh = globalScope.innerHeight || 768;
    const isRtl =
      (trigger.closest && trigger.closest("[dir='rtl']")) ||
      (typeof document !== "undefined" &&
        document.documentElement?.dir === "rtl");

    menuEl.style.visibility = "hidden";
    menuEl.hidden = false;
    const mRect = menuEl.getBoundingClientRect();
    const width = Math.max(mRect.width || 200, 196);
    const height = mRect.height || 160;

    let top = rect.bottom + 6;
    if (top + height > vh - 8 && rect.top - height - 6 >= 8) {
      top = rect.top - height - 6;
    }
    let left = isRtl ? rect.right - width : rect.left;
    if (left + width > vw - 8) left = Math.max(8, vw - width - 8);
    if (left < 8) left = 8;

    menuEl.style.top = `${Math.round(top)}px`;
    menuEl.style.left = `${Math.round(left)}px`;
    menuEl.style.visibility = "visible";
  }

  function openDropdownMenu(trigger, menuItems, menuLabel) {
    if (!Array.isArray(menuItems) || !menuItems.length) return;
    if (activeMenuState && activeMenuState.trigger === trigger) {
      closeMenu({ restoreFocus: true });
      return;
    }
    closeMenu();
    bindGlobalListeners();

    const root = ensurePortalRoot();
    if (!root) return;

    const menuEl = document.createElement("div");
    menuEl.className = "ui-breadcrumb-menu";
    menuEl.setAttribute("role", "menu");
    menuEl.id = `ui-bc-menu-${uidCounter++}`;
    trigger.setAttribute("aria-controls", menuEl.id);

    if (menuLabel) {
      const lbl = document.createElement("div");
      lbl.className = "ui-breadcrumb-menu-label";
      lbl.textContent = menuLabel;
      menuEl.appendChild(lbl);
    }

    const itemButtons = [];
    menuItems.forEach((mi) => {
      const el = document.createElement(mi.href ? "a" : "button");
      if (!mi.href) el.type = "button";
      else el.href = mi.href;
      el.className = `ui-breadcrumb-menu-item${mi.active ? " is-active" : ""}`;
      el.setAttribute("role", "menuitem");
      if (mi.active) el.setAttribute("aria-current", "page");

      const txt = document.createElement("span");
      txt.textContent = mi.label || "";
      el.appendChild(txt);

      if (mi.active) {
        const iconWrap = document.createElement("span");
        iconWrap.innerHTML = CHECK_SVG;
        if (iconWrap.firstChild) el.appendChild(iconWrap.firstChild);
      }

      el.addEventListener("click", (ev) => {
        if (typeof mi.onSelect === "function") {
          if (!mi.href) ev.preventDefault();
          closeMenu();
          mi.onSelect(mi, ev);
        } else {
          closeMenu();
        }
      });

      menuEl.appendChild(el);
      itemButtons.push(el);
    });

    menuEl.addEventListener("keydown", (e) => {
      if (!itemButtons.length) return;
      const curIdx = itemButtons.indexOf(document.activeElement);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        itemButtons[(curIdx + 1) % itemButtons.length]?.focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        itemButtons[
          (curIdx - 1 + itemButtons.length) % itemButtons.length
        ]?.focus();
      } else if (e.key === "Home") {
        e.preventDefault();
        itemButtons[0]?.focus();
      } else if (e.key === "End") {
        e.preventDefault();
        itemButtons[itemButtons.length - 1]?.focus();
      }
    });

    root.appendChild(menuEl);
    trigger.setAttribute("aria-expanded", "true");
    activeMenuState = { trigger, menuEl, openedAt: Date.now() };
    positionMenu(trigger, menuEl);

    const activeBtn =
      itemButtons.find((b) => b.classList.contains("is-active")) ||
      itemButtons[0];
    if (activeBtn && typeof activeBtn.focus === "function") {
      activeBtn.focus();
    }
  }

  // ---- shadcn/ui Breadcrumb Composition Primitives ----

  function Breadcrumb(props = {}) {
    const nav = document.createElement("nav");
    nav.setAttribute("aria-label", props.ariaLabel || "breadcrumb");
    nav.setAttribute("data-slot", "breadcrumb");
    nav.className = ["ui-breadcrumb", props.className || ""]
      .filter(Boolean)
      .join(" ");
    if (props.dir) nav.setAttribute("dir", props.dir);
    return nav;
  }

  function BreadcrumbList(props = {}) {
    const ol = document.createElement("ol");
    ol.setAttribute("data-slot", "breadcrumb-list");
    ol.className = ["ui-breadcrumb-list", props.className || ""]
      .filter(Boolean)
      .join(" ");
    return ol;
  }

  function BreadcrumbItem(props = {}) {
    const li = document.createElement("li");
    li.setAttribute("data-slot", "breadcrumb-item");
    li.className = ["ui-breadcrumb-item", props.className || ""]
      .filter(Boolean)
      .join(" ");
    return li;
  }

  function BreadcrumbLink(props = {}) {
    const hasHref = typeof props.href === "string" && props.href.length > 0;
    const tag = props.tag || (hasHref ? "a" : "button");
    const el = document.createElement(tag);
    if (tag === "button") el.type = "button";
    if (hasHref) el.href = props.href;
    if (props.id) el.id = props.id;
    el.setAttribute("data-slot", "breadcrumb-link");
    el.className = ["ui-breadcrumb-link", props.className || ""]
      .filter(Boolean)
      .join(" ");
    el.textContent = props.label || props.text || "";
    if (props.title) el.title = props.title;
    if (typeof props.onClick === "function") {
      el.addEventListener("click", (e) => props.onClick(e));
    }
    return el;
  }

  function BreadcrumbPage(props = {}) {
    const span = document.createElement("span");
    span.setAttribute("role", "link");
    span.setAttribute("aria-disabled", "true");
    span.setAttribute("aria-current", "page");
    span.setAttribute("data-slot", "breadcrumb-page");
    if (props.id) span.id = props.id;
    span.className = ["ui-breadcrumb-page", props.className || ""]
      .filter(Boolean)
      .join(" ");
    span.textContent = props.label || props.text || "";
    if (props.title) span.title = props.title;
    return span;
  }

  function BreadcrumbSeparator(props = {}) {
    const li = document.createElement("li");
    li.setAttribute("role", "presentation");
    li.setAttribute("aria-hidden", "true");
    li.setAttribute("data-slot", "breadcrumb-separator");
    li.className = ["ui-breadcrumb-separator", props.className || ""]
      .filter(Boolean)
      .join(" ");
    if (props.children instanceof Object && props.children.nodeType) {
      li.appendChild(props.children);
    } else if (typeof props.children === "string" && props.children.trim()) {
      li.textContent = props.children;
    } else {
      li.innerHTML = CHEVRON_RIGHT_SVG;
    }
    return li;
  }

  function BreadcrumbEllipsis(props = {}) {
    const interactive =
      Array.isArray(props.menuItems) && props.menuItems.length > 0;
    const el = document.createElement(interactive ? "button" : "span");
    if (interactive) {
      el.type = "button";
      el.setAttribute("aria-haspopup", "menu");
      el.setAttribute("aria-expanded", "false");
      el.setAttribute(
        "aria-label",
        props.srLabel || "Lihat jalur navigasi tersembunyi",
      );
      el.title = props.srLabel || "Lainnya";
    } else {
      el.setAttribute("role", "presentation");
      el.setAttribute("aria-hidden", "true");
    }
    el.setAttribute("data-slot", "breadcrumb-ellipsis");
    el.className = [
      "ui-breadcrumb-ellipsis",
      interactive ? "ui-breadcrumb-ellipsis-btn" : "",
      props.className || "",
    ]
      .filter(Boolean)
      .join(" ");
    el.innerHTML = ELLIPSIS_SVG;
    const srSpan = document.createElement("span");
    srSpan.className = "sr-only";
    srSpan.textContent = props.srLabel || "Lainnya";
    el.appendChild(srSpan);
    if (interactive) {
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        openDropdownMenu(el, props.menuItems, props.menuLabel || "Navigasi");
      });
    }
    return el;
  }

  function BreadcrumbDropdown(props = {}) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = ["ui-breadcrumb-dropdown-trigger", props.className || ""]
      .filter(Boolean)
      .join(" ");
    btn.setAttribute("data-slot", "breadcrumb-link");
    btn.setAttribute("aria-haspopup", "menu");
    btn.setAttribute("aria-expanded", "false");
    if (props.id) btn.id = props.id;
    if (props.title) btn.title = props.title;

    const labelSpan = document.createElement("span");
    labelSpan.textContent = props.label || "";
    btn.appendChild(labelSpan);

    const iconWrap = document.createElement("span");
    iconWrap.innerHTML = CHEVRON_DOWN_SVG;
    if (iconWrap.firstChild) btn.appendChild(iconWrap.firstChild);

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openDropdownMenu(
        btn,
        props.menuItems || [],
        props.menuLabel || props.label || "Menu",
      );
    });
    return btn;
  }

  function collapseItemsIfNeeded(items, options = {}) {
    const maxItems = Number(options.maxItems) || 0;
    if (!maxItems || items.length <= maxItems || items.length <= 2) {
      return items.map((it) => ({ ...it, _type: "node" }));
    }
    const itemsBefore = Math.max(1, Number(options.itemsBeforeCollapse) || 1);
    const itemsAfter = Math.max(1, Number(options.itemsAfterCollapse) || 1);
    if (itemsBefore + itemsAfter >= items.length) {
      return items.map((it) => ({ ...it, _type: "node" }));
    }

    const head = items
      .slice(0, itemsBefore)
      .map((it) => ({ ...it, _type: "node" }));
    const collapsed = items.slice(itemsBefore, items.length - itemsAfter);
    const tail = items
      .slice(items.length - itemsAfter)
      .map((it) => ({ ...it, _type: "node" }));

    const menuItems = [];
    const seenLabels = new Set();
    const pushUnique = (entry) => {
      const key = `${entry.label || ""}::${entry.href || ""}`;
      if (seenLabels.has(key)) return;
      seenLabels.add(key);
      menuItems.push(entry);
    };
    collapsed.forEach((c) => {
      if (Array.isArray(c.menuItems) && c.menuItems.length) {
        c.menuItems.forEach((m) => pushUnique(m));
      } else {
        pushUnique({
          label: c.label,
          href: c.href,
          active: Boolean(c.current),
          onSelect: c.onClick,
        });
      }
    });

    return [
      ...head,
      {
        _type: "ellipsis",
        srLabel: options.ellipsisLabel || "Jalur navigasi lainnya",
        menuLabel: options.ellipsisMenuLabel || "Jalur Navigasi",
        menuItems,
      },
      ...tail,
    ];
  }

  /**
   * Render a complete shadcn/ui Breadcrumb tree into an existing <nav> or container element.
   */
  function render(targetEl, items = [], options = {}) {
    if (!targetEl) return null;
    closeMenu();

    let nav = targetEl;
    if (targetEl.tagName !== "NAV") {
      targetEl.innerHTML = "";
      nav = Breadcrumb({
        ariaLabel: options.ariaLabel,
        className: options.className,
        dir: options.dir,
      });
      targetEl.appendChild(nav);
    } else {
      nav.innerHTML = "";
      nav.setAttribute("aria-label", options.ariaLabel || "breadcrumb");
      nav.setAttribute("data-slot", "breadcrumb");
      nav.className = ["ui-breadcrumb", options.className || ""]
        .filter(Boolean)
        .join(" ");
      if (options.dir) nav.setAttribute("dir", options.dir);
    }

    const list = BreadcrumbList({ className: options.listClassName });
    const normalized = collapseItemsIfNeeded(items, options);

    normalized.forEach((entry, idx) => {
      if (idx > 0) {
        list.appendChild(BreadcrumbSeparator({ children: options.separator }));
      }
      const li = BreadcrumbItem();
      if (entry._type === "ellipsis") {
        li.appendChild(BreadcrumbEllipsis(entry));
      } else if (
        Array.isArray(entry.menuItems) &&
        entry.menuItems.length > 0 &&
        !entry.current
      ) {
        li.appendChild(BreadcrumbDropdown(entry));
      } else if (entry.current || idx === normalized.length - 1) {
        li.appendChild(BreadcrumbPage(entry));
      } else {
        li.appendChild(BreadcrumbLink(entry));
      }
      list.appendChild(li);
    });

    nav.appendChild(list);
    return nav;
  }

  const api = {
    Breadcrumb,
    BreadcrumbList,
    BreadcrumbItem,
    BreadcrumbLink,
    BreadcrumbPage,
    BreadcrumbSeparator,
    BreadcrumbEllipsis,
    BreadcrumbDropdown,
    render,
    closeMenu,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  globalScope.StokkuBreadcrumb = api;
})(typeof window !== "undefined" ? window : globalThis);
