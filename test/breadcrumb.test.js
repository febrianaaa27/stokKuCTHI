"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function createFakeDom() {
  const listeners = new Map();
  let activeElement = null;

  function makeNode(tag) {
    const attrs = new Map();
    const nodeListeners = new Map();
    const classSet = new Set();
    let _text = "";
    let _innerHTML = "";
    const node = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      children: [],
      parentNode: null,
      style: {},
      dataset: {},
      hidden: false,
      id: "",
      type: "",
      href: "",
      title: "",
      isConnected: true,
      get className() {
        return Array.from(classSet).join(" ");
      },
      set className(val) {
        classSet.clear();
        String(val || "")
          .split(/\s+/)
          .filter(Boolean)
          .forEach((c) => classSet.add(c));
      },
      classList: {
        add: (...c) => c.forEach((x) => classSet.add(x)),
        remove: (...c) => c.forEach((x) => classSet.delete(x)),
        toggle: (c, f) => {
          if (f === undefined) {
            if (classSet.has(c)) {
              classSet.delete(c);
              return false;
            }
            classSet.add(c);
            return true;
          }
          if (f) classSet.add(c);
          else classSet.delete(c);
          return Boolean(f);
        },
        contains: (c) => classSet.has(c),
      },
      setAttribute: (k, v) => {
        attrs.set(k, String(v));
        if (k === "id") node.id = String(v);
      },
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      hasAttribute: (k) => attrs.has(k),
      appendChild: (child) => {
        child.parentNode = node;
        node.children.push(child);
        return child;
      },
      remove: () => {
        if (node.parentNode) {
          node.parentNode.children = node.parentNode.children.filter(
            (c) => c !== node,
          );
          node.parentNode = null;
        }
      },
      contains: (other) => {
        if (other === node) return true;
        return node.children.some((c) => c.contains && c.contains(other));
      },
      closest: (sel) => {
        if (sel === "[dir='rtl']") {
          let cur = node;
          while (cur) {
            if (cur.getAttribute && cur.getAttribute("dir") === "rtl")
              return cur;
            cur = cur.parentNode;
          }
        }
        return null;
      },
      getBoundingClientRect: () => ({
        left: 40,
        right: 140,
        top: 20,
        bottom: 48,
        width: 100,
        height: 28,
      }),
      focus: () => {
        activeElement = node;
      },
      addEventListener: (type, fn) => {
        if (!nodeListeners.has(type)) nodeListeners.set(type, []);
        nodeListeners.get(type).push(fn);
      },
      dispatchEvent: (ev) => {
        for (const fn of nodeListeners.get(ev.type) || []) fn(ev);
      },
      click: () => {
        for (const fn of nodeListeners.get("click") || []) {
          fn({
            type: "click",
            target: node,
            currentTarget: node,
            preventDefault: () => {},
            stopPropagation: () => {},
          });
        }
      },
      get firstChild() {
        return node.children[0] || null;
      },
      get textContent() {
        if (node.children.length) {
          return _text + node.children.map((c) => c.textContent).join("");
        }
        return _text;
      },
      set textContent(v) {
        node.children = [];
        _text = String(v ?? "");
      },
      get innerHTML() {
        return _innerHTML;
      },
      set innerHTML(v) {
        _innerHTML = String(v ?? "");
        if (_innerHTML === "") {
          node.children = [];
          _text = "";
        } else if (_innerHTML.includes("<svg")) {
          const svgNode = makeNode("svg");
          node.children = [svgNode];
        }
      },
      querySelectorAll: (sel) => {
        const out = [];
        const match = (n) => {
          if (sel.startsWith("[data-slot=")) {
            const val = sel.match(/\[data-slot=["']?([^"'\]]+)["']?\]/)?.[1];
            return n.getAttribute("data-slot") === val;
          }
          if (sel.startsWith(".")) return n.classList.contains(sel.slice(1));
          return n.tagName.toLowerCase() === sel.toLowerCase();
        };
        const walk = (n) => {
          for (const c of n.children) {
            if (match(c)) out.push(c);
            walk(c);
          }
        };
        walk(node);
        return out;
      },
      querySelector: (sel) => node.querySelectorAll(sel)[0] || null,
    };
    return node;
  }

  const body = makeNode("body");
  const document = {
    body,
    documentElement: { dir: "ltr" },
    get activeElement() {
      return activeElement;
    },
    createElement: (tag) => makeNode(tag),
    getElementById: (id) => {
      const walk = (n) => {
        if (n.id === id) return n;
        for (const c of n.children) {
          const found = walk(c);
          if (found) return found;
        }
        return null;
      };
      return walk(body);
    },
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent: (ev) => {
      for (const fn of listeners.get(ev.type) || []) fn(ev);
    },
  };

  return { document, body };
}

function loadBreadcrumbModule() {
  const { document, body } = createFakeDom();
  const windowObj = {
    document,
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener: () => {},
  };
  const mod = { exports: {} };
  const code = fs.readFileSync(
    path.join(__dirname, "..", "ui-breadcrumb.js"),
    "utf8",
  );
  const ctx = vm.createContext({
    window: windowObj,
    globalThis: windowObj,
    document,
    module: mod,
    exports: mod.exports,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Math,
  });
  vm.runInContext(code, ctx);
  return { api: mod.exports, document, body, windowObj };
}

async function runTests() {
  let passed = 0;
  async function test(name, fn) {
    await fn();
    passed++;
    console.log(`  PASS: ${name}`);
  }

  console.log("\nRunning StokKu shadcn/ui Breadcrumb Tests...\n");

  await test("Composition primitives render exact shadcn/ui slots and ARIA attributes", async () => {
    const { api } = loadBreadcrumbModule();
    const nav = api.Breadcrumb({ dir: "rtl" });
    const list = api.BreadcrumbList();
    const item1 = api.BreadcrumbItem();
    item1.appendChild(api.BreadcrumbLink({ label: "Home", href: "/" }));
    const sep = api.BreadcrumbSeparator({ children: "/" });
    const item2 = api.BreadcrumbItem();
    item2.appendChild(api.BreadcrumbPage({ label: "Breadcrumb" }));
    list.appendChild(item1);
    list.appendChild(sep);
    list.appendChild(item2);
    nav.appendChild(list);

    assert.strictEqual(nav.getAttribute("data-slot"), "breadcrumb");
    assert.strictEqual(nav.getAttribute("aria-label"), "breadcrumb");
    assert.strictEqual(nav.getAttribute("dir"), "rtl");
    assert.strictEqual(list.getAttribute("data-slot"), "breadcrumb-list");
    assert.strictEqual(sep.getAttribute("role"), "presentation");
    assert.strictEqual(sep.getAttribute("aria-hidden"), "true");
    assert.strictEqual(sep.textContent, "/");

    const page = item2.querySelector("[data-slot='breadcrumb-page']");
    assert.strictEqual(page.getAttribute("role"), "link");
    assert.strictEqual(page.getAttribute("aria-disabled"), "true");
    assert.strictEqual(page.getAttribute("aria-current"), "page");
    assert.strictEqual(page.textContent, "Breadcrumb");
  });

  await test("Dropdown BreadcrumbItem opens portal menu, marks active item, navigates, and closes on Escape", async () => {
    const { api, document, body } = loadBreadcrumbModule();
    const host = document.createElement("nav");
    body.appendChild(host);

    let jumpedTo = null;
    api.render(host, [
      {
        label: "StokKu POS",
        onClick: () => {
          jumpedTo = "home";
        },
      },
      {
        label: "Platform Kasir",
        menuLabel: "Platform Kasir",
        menuItems: [
          {
            label: "Beranda Staf",
            active: false,
            onSelect: () => {
              jumpedTo = "home";
            },
          },
          {
            label: "Stok Terjual",
            active: true,
            onSelect: () => {
              jumpedTo = "sales";
            },
          },
        ],
      },
      { label: "Stok Terjual", current: true },
    ]);

    const trigger = host.querySelector(".ui-breadcrumb-dropdown-trigger");
    assert.ok(trigger, "Dropdown trigger must exist");
    assert.strictEqual(trigger.getAttribute("aria-expanded"), "false");

    trigger.click();
    assert.strictEqual(trigger.getAttribute("aria-expanded"), "true");

    const portal = document.getElementById("uiBreadcrumbPortalRoot");
    assert.ok(portal, "Floating portal root must be mounted on body");
    const menuItems = portal.querySelectorAll(".ui-breadcrumb-menu-item");
    assert.strictEqual(menuItems.length, 2);
    assert.strictEqual(menuItems[1].getAttribute("aria-current"), "page");

    // Click first menu item to navigate
    menuItems[0].click();
    assert.strictEqual(jumpedTo, "home");
    assert.strictEqual(trigger.getAttribute("aria-expanded"), "false");

    // Reopen and verify Escape closes and restores focus
    trigger.click();
    assert.strictEqual(trigger.getAttribute("aria-expanded"), "true");
    document.dispatchEvent({
      type: "keydown",
      key: "Escape",
      preventDefault: () => {},
    });
    assert.strictEqual(trigger.getAttribute("aria-expanded"), "false");
    assert.strictEqual(document.activeElement, trigger);
  });

  await test("Collapsed mode renders BreadcrumbEllipsis with deduplicated collapsed path items", async () => {
    const { api, document, body } = loadBreadcrumbModule();
    const host = document.createElement("nav");
    body.appendChild(host);

    let visited = null;
    api.render(
      host,
      [
        {
          label: "StokKu POS",
          onClick: () => {
            visited = "root";
          },
        },
        {
          label: "Platform Kasir",
          menuItems: [
            {
              label: "Beranda Staf",
              onSelect: () => {
                visited = "home";
              },
            },
            {
              label: "Keluarkan Stok",
              onSelect: () => {
                visited = "sales";
              },
            },
          ],
        },
        {
          label: "Keluarkan Stok",
          onClick: () => {
            visited = "sales";
          },
        },
        { label: "Toko Makmur", current: true },
      ],
      {
        maxItems: 2,
        itemsBeforeCollapse: 1,
        itemsAfterCollapse: 1,
      },
    );

    const ellipsis = host.querySelector("[data-slot='breadcrumb-ellipsis']");
    assert.ok(ellipsis, "BreadcrumbEllipsis must render when collapsed");
    const visibleItems = host.querySelectorAll("[data-slot='breadcrumb-item']");
    assert.strictEqual(visibleItems.length, 3, "Root + Ellipsis + CurrentPage");

    ellipsis.click();
    const portal = document.getElementById("uiBreadcrumbPortalRoot");
    const menuItems = portal.querySelectorAll(".ui-breadcrumb-menu-item");
    assert.strictEqual(
      menuItems.length,
      2,
      "Duplicate 'Keluarkan Stok' must be deduplicated",
    );
    menuItems[1].click();
    assert.strictEqual(visited, "sales");
  });

  await test("dashboard.html and admin.html both include ui-breadcrumb CSS/JS and shadcn breadcrumb navs", async () => {
    const dashHtml = fs.readFileSync(
      path.join(__dirname, "..", "dashboard.html"),
      "utf8",
    );
    const adminHtml = fs.readFileSync(
      path.join(__dirname, "..", "admin.html"),
      "utf8",
    );

    assert.ok(
      dashHtml.includes("ui-breadcrumb.css"),
      "dashboard.html must link ui-breadcrumb.css",
    );
    assert.ok(
      dashHtml.includes("ui-breadcrumb.js"),
      "dashboard.html must load ui-breadcrumb.js",
    );
    assert.ok(
      dashHtml.includes('id="staffBreadcrumbNav"'),
      "dashboard.html must have staffBreadcrumbNav",
    );
    assert.ok(
      dashHtml.includes('id="receiptModalBreadcrumb"'),
      "dashboard.html must have receiptModalBreadcrumb",
    );
    assert.ok(
      !dashHtml.includes("breadcrumb-nav"),
      "dashboard.html must not use legacy breadcrumb-nav",
    );

    assert.ok(
      adminHtml.includes("ui-breadcrumb.css"),
      "admin.html must link ui-breadcrumb.css",
    );
    assert.ok(
      adminHtml.includes("ui-breadcrumb.js"),
      "admin.html must load ui-breadcrumb.js",
    );
    assert.ok(
      adminHtml.includes('id="adminBreadcrumbNav"'),
      "admin.html must have adminBreadcrumbNav",
    );
    assert.ok(
      adminHtml.includes('id="storeDetailBreadcrumb"'),
      "admin.html must have storeDetailBreadcrumb",
    );
    assert.ok(
      adminHtml.includes('id="withdrawModalBreadcrumb"'),
      "admin.html must have withdrawModalBreadcrumb",
    );
    assert.ok(
      adminHtml.includes('id="receiptModalBreadcrumb"'),
      "admin.html must have receiptModalBreadcrumb",
    );
    assert.ok(
      !adminHtml.includes("breadcrumb-nav"),
      "admin.html must not use legacy breadcrumb-nav",
    );
  });

  console.log(`\nAll ${passed} shadcn/ui breadcrumb tests passed!\n`);
}

runTests().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
