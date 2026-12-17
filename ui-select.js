(function () {
  "use strict";

  const CHEVRON_SVG =
    '<svg class="ui-select-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  const CHECK_SVG =
    '<svg class="ui-select-item-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

  const nativeSelectValueDesc =
    typeof HTMLSelectElement !== "undefined"
      ? Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")
      : null;
  const nativeSelectIdxDesc =
    typeof HTMLSelectElement !== "undefined"
      ? Object.getOwnPropertyDescriptor(
          HTMLSelectElement.prototype,
          "selectedIndex",
        )
      : null;

  let uidCounter = 1;
  let portalRoot = null;
  let openMenu = null; // { wrapper, select, trigger, content, viewport, items, highlightedIndex }
  let typeaheadBuf = "";
  let typeaheadTimer = null;
  const instances = new WeakMap();

  function ensurePortalRoot() {
    if (portalRoot && portalRoot.isConnected) return portalRoot;
    portalRoot = document.getElementById("uiSelectPortalRoot");
    if (!portalRoot) {
      portalRoot = document.createElement("div");
      portalRoot.id = "uiSelectPortalRoot";
      document.body.appendChild(portalRoot);
    }
    return portalRoot;
  }

  function isSkippedSelect(sel) {
    if (!sel || sel.tagName !== "SELECT") return true;
    if (sel.multiple || Number(sel.size) > 1) return true;
    if (
      sel.dataset.nativeSelect === "true" ||
      sel.classList.contains("sr-only")
    )
      return true;
    return false;
  }

  function resolveSizeClasses(sel, wrapper) {
    wrapper.classList.remove(
      "ui-select--sm",
      "ui-select--compact",
      "ui-select--unit",
    );
    if (sel.classList.contains("input-unit-select")) {
      wrapper.classList.add("ui-select--unit");
    } else if (sel.classList.contains("cart-disc-select")) {
      wrapper.classList.add("ui-select--compact");
    } else if (sel.classList.contains("input-sm")) {
      wrapper.classList.add("ui-select--sm");
    }
  }

  function getSelectedOptionText(sel) {
    const idx = sel.selectedIndex;
    const opt = idx >= 0 ? sel.options[idx] : sel.options[0];
    if (!opt)
      return {
        text: sel.getAttribute("placeholder") || "Pilih...",
        isPlaceholder: true,
      };
    const isEmpty = opt.value === "";
    return {
      text:
        opt.textContent.trim() || sel.getAttribute("placeholder") || "Pilih...",
      isPlaceholder: isEmpty && /^--|^pilih/i.test(opt.textContent.trim()),
    };
  }

  function syncTriggerState(instance) {
    const { select, wrapper, trigger, valueEl } = instance;
    resolveSizeClasses(select, wrapper);

    const { text, isPlaceholder } = getSelectedOptionText(select);
    valueEl.textContent = text;
    if (isPlaceholder) valueEl.setAttribute("data-placeholder", "true");
    else valueEl.removeAttribute("data-placeholder");

    const disabled = Boolean(select.disabled);
    trigger.disabled = disabled;
    if (disabled) trigger.setAttribute("data-disabled", "true");
    else trigger.removeAttribute("data-disabled");

    const invalid = select.getAttribute("aria-invalid") === "true";
    if (invalid) trigger.setAttribute("aria-invalid", "true");
    else trigger.removeAttribute("aria-invalid");

    const ariaLabel = select.getAttribute("aria-label");
    if (ariaLabel) {
      trigger.setAttribute("aria-label", ariaLabel);
    } else if (
      select.id &&
      typeof document !== "undefined" &&
      typeof document.querySelector === "function"
    ) {
      const safeId =
        typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape(select.id)
          : String(select.id).replace(/"/g, '\\"');
      const lbl = document.querySelector(`label[for="${safeId}"]`);
      if (lbl) {
        if (!lbl.id) lbl.id = `ui-lbl-${select.id}`;
        trigger.setAttribute("aria-labelledby", lbl.id);
      }
    }
  }

  function closeCurrentSelect({ restoreFocus = false } = {}) {
    if (!openMenu) return;
    const { content, trigger } = openMenu;
    content.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    openMenu = null;
    if (restoreFocus && typeof trigger.focus === "function") {
      trigger.focus();
    }
  }

  function positionContent(instance) {
    const { trigger, content } = instance;
    const rect = trigger.getBoundingClientRect();
    const vw =
      window.innerWidth || document.documentElement.clientWidth || 1024;
    const vh =
      window.innerHeight || document.documentElement.clientHeight || 768;
    const dir = getComputedStyle(trigger).direction || "ltr";

    const minW = Math.max(rect.width, 165);
    const maxW = Math.max(minW, Math.min(vw - 16, 440));
    content.style.minWidth = `${Math.round(minW)}px`;
    content.style.maxWidth = `${Math.round(maxW)}px`;

    // Measure content naturally off-viewport height
    content.style.visibility = "hidden";
    content.hidden = false;
    const contentRect = content.getBoundingClientRect();
    const spaceBelow = vh - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    const openUp =
      spaceBelow < Math.min(contentRect.height, 220) && spaceAbove > spaceBelow;

    let top = openUp
      ? Math.max(8, rect.top - contentRect.height - 4)
      : rect.bottom + 4;
    if (!openUp && top + contentRect.height > vh - 8) {
      top = Math.max(8, vh - contentRect.height - 8);
    }

    let left = dir === "rtl" ? rect.right - contentRect.width : rect.left;
    if (left + contentRect.width > vw - 8)
      left = Math.max(8, vw - contentRect.width - 8);
    if (left < 8) left = 8;

    content.style.top = `${Math.round(top)}px`;
    content.style.left = `${Math.round(left)}px`;
    content.style.visibility = "";
  }

  function buildOptionItems(instance) {
    const { select, viewport } = instance;
    viewport.innerHTML = "";
    const selectableEls = [];
    let optIndex = 0;

    const appendOptionEl = (opt, container) => {
      const idx = optIndex++;
      const item = document.createElement("div");
      item.className = "ui-select-item";
      item.setAttribute("role", "option");
      item.dataset.value = opt.value;
      item.dataset.index = String(idx);
      const isSelected = idx === select.selectedIndex;
      item.setAttribute("aria-selected", String(isSelected));
      if (opt.disabled) item.setAttribute("data-disabled", "true");

      const textSpan = document.createElement("span");
      textSpan.className = "ui-select-item-text";
      textSpan.textContent = opt.textContent.trim();
      item.appendChild(textSpan);
      item.insertAdjacentHTML("beforeend", CHECK_SVG);

      if (!opt.disabled) {
        item.addEventListener("mouseenter", () => {
          if (openMenu && openMenu.select === select) {
            setHighlightedIndex(openMenu.items.indexOf(item));
          }
        });
        item.addEventListener("click", (e) => {
          e.stopPropagation();
          commitSelection(instance, opt.value);
        });
        selectableEls.push(item);
      }
      container.appendChild(item);
    };

    const children = Array.from(select.children);
    let groupCount = 0;
    children.forEach((child) => {
      if (child.tagName === "OPTGROUP") {
        if (groupCount > 0) {
          const sep = document.createElement("div");
          sep.className = "ui-select-separator";
          viewport.appendChild(sep);
        }
        groupCount++;
        const grp = document.createElement("div");
        grp.className = "ui-select-group";
        grp.setAttribute("role", "group");
        if (child.label) {
          const lbl = document.createElement("div");
          lbl.className = "ui-select-label";
          lbl.textContent = child.label;
          grp.appendChild(lbl);
        }
        Array.from(child.children).forEach((opt) => {
          if (opt.tagName === "OPTION") appendOptionEl(opt, grp);
        });
        viewport.appendChild(grp);
      } else if (child.tagName === "OPTION") {
        appendOptionEl(child, viewport);
      }
    });

    if (!optIndex) {
      const empty = document.createElement("div");
      empty.className = "ui-select-empty";
      empty.textContent = "Tidak ada pilihan";
      viewport.appendChild(empty);
    }

    return selectableEls;
  }

  function setHighlightedIndex(idx) {
    if (!openMenu || !openMenu.items.length) return;
    const clamped = Math.max(0, Math.min(idx, openMenu.items.length - 1));
    openMenu.items.forEach((el, i) => {
      if (i === clamped) el.setAttribute("data-highlighted", "true");
      else el.removeAttribute("data-highlighted");
    });
    openMenu.highlightedIndex = clamped;
    const activeEl = openMenu.items[clamped];
    if (activeEl && typeof activeEl.scrollIntoView === "function") {
      activeEl.scrollIntoView({ block: "nearest" });
    }
  }

  function commitSelection(instance, value) {
    const { select } = instance;
    const prevValue = select.value;
    if (nativeSelectValueDesc?.set)
      nativeSelectValueDesc.set.call(select, value);
    else select.value = value;
    syncTriggerState(instance);
    closeCurrentSelect({ restoreFocus: true });
    if (prevValue !== select.value) {
      select.dispatchEvent(new Event("input", { bubbles: true }));
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }

  function openSelect(instance, highlightLast = false) {
    const { select, trigger, content, viewport } = instance;
    if (select.disabled) return;
    if (openMenu && openMenu.select === select) {
      closeCurrentSelect();
      return;
    }
    closeCurrentSelect();

    ensurePortalRoot();
    if (content.parentElement !== portalRoot) {
      portalRoot.appendChild(content);
    }

    const items = buildOptionItems(instance);
    trigger.setAttribute("aria-expanded", "true");
    openMenu = {
      ...instance,
      items,
      highlightedIndex: -1,
      openedAt: Date.now(),
    };
    positionContent(instance);

    if (items.length) {
      let initialIdx = items.findIndex(
        (el) => el.getAttribute("aria-selected") === "true",
      );
      if (initialIdx < 0) initialIdx = highlightLast ? items.length - 1 : 0;
      setHighlightedIndex(initialIdx);
    }
    if (typeof content.focus === "function") {
      content.focus({ preventScroll: true });
    }
    viewport.scrollTop = viewport.scrollTop; // keep scroll valid
  }

  function handleMenuKeyDown(e) {
    if (!openMenu) return;
    const { items, highlightedIndex } = openMenu;
    if (e.key === "Escape") {
      e.preventDefault();
      closeCurrentSelect({ restoreFocus: true });
      return;
    }
    if (e.key === "Tab") {
      closeCurrentSelect();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (items.length)
        setHighlightedIndex((highlightedIndex + 1) % items.length);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (items.length)
        setHighlightedIndex(
          (highlightedIndex - 1 + items.length) % items.length,
        );
      return;
    }
    if (e.key === "Home") {
      e.preventDefault();
      if (items.length) setHighlightedIndex(0);
      return;
    }
    if (e.key === "End") {
      e.preventDefault();
      if (items.length) setHighlightedIndex(items.length - 1);
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const targetItem = items[highlightedIndex];
      if (targetItem) commitSelection(openMenu, targetItem.dataset.value);
      return;
    }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      typeaheadBuf += e.key.toLowerCase();
      clearTimeout(typeaheadTimer);
      typeaheadTimer = setTimeout(() => {
        typeaheadBuf = "";
      }, 450);
      const matchIdx = items.findIndex((el) =>
        el
          .querySelector(".ui-select-item-text")
          ?.textContent.trim()
          .toLowerCase()
          .startsWith(typeaheadBuf),
      );
      if (matchIdx >= 0) setHighlightedIndex(matchIdx);
    }
  }

  function enhanceSelect(sel) {
    if (isSkippedSelect(sel) || instances.has(sel)) {
      if (instances.has(sel)) syncTriggerState(instances.get(sel));
      return instances.get(sel) || null;
    }

    const wrapper = document.createElement("div");
    wrapper.className = "ui-select";
    const parent = sel.parentNode;
    if (!parent) return null;
    parent.insertBefore(wrapper, sel);
    wrapper.appendChild(sel);

    sel.classList.add("ui-select-native");
    sel.tabIndex = -1;
    sel.setAttribute("aria-hidden", "true");

    const listboxId = `ui-select-list-${uidCounter++}`;
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "ui-select-trigger";
    trigger.setAttribute("role", "combobox");
    trigger.setAttribute("aria-haspopup", "listbox");
    trigger.setAttribute("aria-expanded", "false");
    trigger.setAttribute("aria-controls", listboxId);

    const valueEl = document.createElement("span");
    valueEl.className = "ui-select-value";
    trigger.appendChild(valueEl);
    trigger.insertAdjacentHTML("beforeend", CHEVRON_SVG);
    wrapper.appendChild(trigger);

    const content = document.createElement("div");
    content.className = "ui-select-content";
    content.id = listboxId;
    content.setAttribute("role", "listbox");
    content.tabIndex = -1;
    content.hidden = true;

    const viewport = document.createElement("div");
    viewport.className = "ui-select-viewport";
    content.appendChild(viewport);

    const instance = {
      select: sel,
      wrapper,
      trigger,
      valueEl,
      content,
      viewport,
    };
    instances.set(sel, instance);

    if (nativeSelectValueDesc) {
      Object.defineProperty(sel, "value", {
        configurable: true,
        get() {
          return nativeSelectValueDesc.get.call(sel);
        },
        set(val) {
          nativeSelectValueDesc.set.call(sel, val);
          syncTriggerState(instance);
        },
      });
    }
    if (nativeSelectIdxDesc) {
      Object.defineProperty(sel, "selectedIndex", {
        configurable: true,
        get() {
          return nativeSelectIdxDesc.get.call(sel);
        },
        set(val) {
          nativeSelectIdxDesc.set.call(sel, val);
          syncTriggerState(instance);
        },
      });
    }

    trigger.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openSelect(instance);
    });
    trigger.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openSelect(instance, false);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        openSelect(instance, true);
      }
    });
    content.addEventListener("keydown", handleMenuKeyDown);

    sel.addEventListener("change", () => syncTriggerState(instance));
    sel.addEventListener("input", () => syncTriggerState(instance));
    sel.addEventListener("focus", () => {
      if (typeof trigger.focus === "function") trigger.focus();
    });

    if (typeof MutationObserver !== "undefined") {
      const selObs = new MutationObserver(() => {
        syncTriggerState(instance);
        if (openMenu && openMenu.select === sel) {
          openMenu.items = buildOptionItems(instance);
          positionContent(instance);
        }
      });
      selObs.observe(sel, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["disabled", "aria-invalid", "aria-label", "class"],
      });
    }

    syncTriggerState(instance);
    return instance;
  }

  function enhanceAll(root = document) {
    if (!root || typeof root.querySelectorAll !== "function") return;
    root.querySelectorAll("select").forEach((sel) => enhanceSelect(sel));
  }

  let initialized = false;
  function initGlobalListeners() {
    if (initialized) return;
    initialized = true;

    document.addEventListener("click", (e) => {
      const lbl =
        e.target && typeof e.target.closest === "function"
          ? e.target.closest("label[for]")
          : null;
      if (lbl) {
        const forId = lbl.getAttribute("for");
        const target = forId ? document.getElementById(forId) : null;
        if (target && instances.has(target)) {
          e.preventDefault();
          closeCurrentSelect();
          const inst = instances.get(target);
          if (typeof inst.trigger.focus === "function") inst.trigger.focus();
          return;
        }
      }
      if (!openMenu) return;
      if (
        openMenu.content.contains(e.target) ||
        openMenu.trigger.contains(e.target)
      )
        return;
      closeCurrentSelect();
    });

    window.addEventListener("resize", () => {
      if (openMenu) positionContent(openMenu);
    });

    window.addEventListener(
      "scroll",
      (e) => {
        if (!openMenu) return;
        if (Date.now() - openMenu.openedAt < 150) return;
        if (openMenu.content.contains(e.target)) return;
        closeCurrentSelect();
      },
      true,
    );

    document.addEventListener("reset", (e) => {
      const form = e.target;
      if (!form || form.tagName !== "FORM") return;
      setTimeout(() => {
        form.querySelectorAll("select").forEach((sel) => {
          const inst = instances.get(sel);
          if (inst) syncTriggerState(inst);
        });
      }, 0);
    });

    if (typeof MutationObserver !== "undefined" && document.body) {
      const bodyObs = new MutationObserver((mutations) => {
        for (const m of mutations) {
          m.addedNodes.forEach((node) => {
            if (!node || node.nodeType !== 1) return;
            if (node.tagName === "SELECT") {
              enhanceSelect(node);
            } else if (typeof node.querySelectorAll === "function") {
              node
                .querySelectorAll("select")
                .forEach((sel) => enhanceSelect(sel));
            }
          });
          m.removedNodes.forEach((node) => {
            if (!node || node.nodeType !== 1 || !openMenu) return;
            if (
              node === openMenu.wrapper ||
              (typeof node.contains === "function" &&
                node.contains(openMenu.select))
            ) {
              closeCurrentSelect();
            }
          });
        }
      });
      bodyObs.observe(document.body, { childList: true, subtree: true });
    }
  }

  function bootUiSelect() {
    if (!document.body) return;
    ensurePortalRoot();
    initGlobalListeners();
    enhanceAll(document);
  }

  if (typeof window !== "undefined") {
    window.StokKuSelect = {
      enhanceSelect,
      enhanceAll,
      closeCurrentSelect,
      syncTriggerState,
      bootUiSelect,
    };
  }

  if (typeof document !== "undefined") {
    if (document.body) bootUiSelect();
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", bootUiSelect);
    }
  }
})();
