"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function createFakeDropdownDom() {
  const docListeners = new Map();
  let activeElement = null;

  function makeNode(tag) {
    const attrs = new Map();
    const listeners = new Map();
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
      disabled: false,
      id: "",
      type: "",
      src: "",
      alt: "",
      href: "",
      title: "",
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
      contains: (other) => {
        if (other === node) return true;
        return node.children.some((c) => c.contains && c.contains(other));
      },
      focus: () => {
        activeElement = node;
      },
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatchEvent: (ev) => {
        const event = {
          preventDefault: () => {},
          stopPropagation: () => {},
          target: node,
          currentTarget: node,
          ...ev,
        };
        for (const fn of listeners.get(event.type) || []) fn(event);
      },
      click: () => node.dispatchEvent({ type: "click" }),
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
        if (_innerHTML === "") node.children = [];
      },
      querySelector: (sel) => node.querySelectorAll(sel)[0] || null,
      querySelectorAll: (sel) => {
        const out = [];
        const match = (n) => {
          if (sel.startsWith("[") && sel.endsWith("]")) {
            const inner = sel.slice(1, -1);
            const eq = inner.indexOf("=");
            if (eq === -1) return n.hasAttribute(inner);
            const attrName = inner.slice(0, eq);
            const attrVal = inner.slice(eq + 1).replace(/^["']|["']$/g, "");
            return n.getAttribute(attrName) === attrVal;
          }
          if (sel.startsWith(".")) return n.classList.contains(sel.slice(1));
          return n.tagName.toLowerCase() === sel.toLowerCase();
        };
        const walk = (cur) => {
          for (const c of cur.children) {
            if (match(c)) out.push(c);
            walk(c);
          }
        };
        walk(node);
        return out;
      },
    };
    return node;
  }

  const documentMock = {
    createElement: (tag) => makeNode(tag),
    get activeElement() {
      return activeElement;
    },
    addEventListener: (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent: (ev) => {
      for (const fn of docListeners.get(ev.type) || []) fn(ev);
    },
  };

  return {
    document: documentMock,
    makeNode,
    getActiveElement: () => activeElement,
  };
}

function loadDropdownRuntime() {
  const code = fs.readFileSync(
    path.join(__dirname, "..", "ui-dropdown-menu.js"),
    "utf8",
  );
  const dom = createFakeDropdownDom();
  const windowObj = { document: dom.document };
  windowObj.window = windowObj;
  const ctx = vm.createContext({
    window: windowObj,
    globalThis: windowObj,
    document: dom.document,
    Array,
    Object,
    Set,
    Map,
    String,
    Number,
    Boolean,
    RegExp,
  });
  vm.runInContext(code, ctx);
  return { api: windowObj.StokkuDropdownMenu, dom };
}

async function runTests() {
  let passed = 0;
  function test(name, fn) {
    fn();
    passed++;
    console.log(`  PASS: ${name}`);
  }

  console.log("\nRunning StokKu shadcn/ui DropdownMenuAvatar Tests...\n");

  test("mountAvatarMenu renders shadcn Avatar + Trigger + align=end Content + Groups + Separator", () => {
    const { api, dom } = loadDropdownRuntime();
    const host = dom.makeNode("div");
    let selectedAction = null;

    api.mountAvatarMenu(host, {
      idPrefix: "profileDemo",
      initials: "RF",
      avatarSrc: "javascript:alert(1)", // must be sanitized out
      name: "Rafi",
      subtitle: "@rafi",
      roleBadge: "SALES",
      align: "end",
      alertCount: 2,
      groups: [
        [
          {
            id: "actAccount",
            icon: "badge-check",
            label: "Akun & PIN",
            onSelect: () => {
              selectedAction = "account";
            },
          },
          {
            id: "actBilling",
            icon: "credit-card",
            label: "Setoran & Riwayat",
            onSelect: () => {
              selectedAction = "billing";
            },
          },
          {
            id: "actBell",
            icon: "bell",
            label: "Notifikasi",
            badge: 2,
            badgeAlert: true,
            onSelect: () => {
              selectedAction = "bell";
            },
          },
        ],
        [
          {
            id: "actLogout",
            icon: "log-out",
            label: "Keluar",
            destructive: true,
            onSelect: () => {
              selectedAction = "logout";
            },
          },
        ],
      ],
    });

    const trigger = host.querySelector('[data-slot="dropdown-menu-trigger"]');
    const avatar = host.querySelector('[data-slot="avatar"]');
    const fallback = host.querySelector('[data-slot="avatar-fallback"]');
    const content = host.querySelector('[data-slot="dropdown-menu-content"]');

    assert.ok(trigger.classList.contains("ui-btn-icon-round"));
    assert.strictEqual(trigger.getAttribute("aria-haspopup"), "menu");
    assert.strictEqual(trigger.getAttribute("aria-expanded"), "false");
    assert.ok(avatar);
    assert.strictEqual(fallback.textContent, "RF");
    assert.strictEqual(
      host.querySelector('[data-slot="avatar-image"]'),
      null,
      "Unsafe javascript: avatar image src must be blocked",
    );
    assert.strictEqual(content.getAttribute("data-align"), "end");
    assert.strictEqual(content.hidden, true);
    assert.strictEqual(
      content.querySelectorAll('[data-slot="dropdown-menu-group"]').length,
      2,
    );
    assert.strictEqual(
      content.querySelectorAll('[data-slot="dropdown-menu-separator"]').length,
      2,
    );
    assert.strictEqual(
      content.querySelectorAll('[data-slot="dropdown-menu-item"]').length,
      4,
    );

    // Clicking profile icon opens dropdown
    trigger.click();
    assert.strictEqual(content.hidden, false);
    assert.strictEqual(trigger.getAttribute("aria-expanded"), "true");

    // Clicking menu item invokes action and closes dropdown
    const items = content.querySelectorAll('[data-slot="dropdown-menu-item"]');
    assert.ok(items[0].innerHTML.includes("Akun &amp; PIN"));
    items[2].click();
    assert.strictEqual(selectedAction, "bell");
    assert.strictEqual(content.hidden, true);
    assert.strictEqual(trigger.getAttribute("aria-expanded"), "false");
  });

  test("DropdownMenu closes on Escape (restoring trigger focus) and click-outside", () => {
    const { api, dom } = loadDropdownRuntime();
    const host = dom.makeNode("div");
    api.mountAvatarMenu(host, {
      idPrefix: "escTest",
      initials: "AD",
      avatarSrc: "/avatar-test.png",
      name: "Admin",
      groups: [[{ icon: "log-out", label: "Sign Out", onSelect: () => {} }]],
    });

    const trigger = host.querySelector('[data-slot="dropdown-menu-trigger"]');
    const content = host.querySelector('[data-slot="dropdown-menu-content"]');
    const img = host.querySelector('[data-slot="avatar-image"]');
    assert.ok(img, "Valid relative avatarSrc should mount AvatarImage");
    img.dispatchEvent({ type: "error" });
    assert.strictEqual(img.hidden, true, "Broken AvatarImage hides cleanly");

    trigger.click();
    assert.strictEqual(content.hidden, false);

    dom.document.dispatchEvent({
      type: "keydown",
      key: "Escape",
      preventDefault: () => {},
    });
    assert.strictEqual(content.hidden, true);
    assert.strictEqual(dom.getActiveElement(), trigger);

    // Re-open then click outside
    trigger.click();
    assert.strictEqual(content.hidden, false);
    dom.document.dispatchEvent({ type: "click", target: dom.makeNode("div") });
    assert.strictEqual(content.hidden, true);
  });

  test("dashboard.html, admin.html, and server.js integrate ui-dropdown-menu and topbar profile mounts", () => {
    const dashHtml = fs.readFileSync(
      path.join(__dirname, "..", "dashboard.html"),
      "utf8",
    );
    const adminHtml = fs.readFileSync(
      path.join(__dirname, "..", "admin.html"),
      "utf8",
    );
    const serverJs = fs.readFileSync(
      path.join(__dirname, "..", "server.js"),
      "utf8",
    );

    [dashHtml, adminHtml].forEach((html) => {
      assert.ok(html.includes("ui-dropdown-menu.css"));
      assert.ok(html.includes("ui-dropdown-menu.js"));
      assert.ok(html.includes('id="topbarProfileMount"'));
      assert.ok(html.includes('data-slot="avatar"'));
      assert.ok(html.includes('data-slot="dropdown-menu-group"'));
      assert.ok(html.includes('data-slot="dropdown-menu-item"'));
      assert.ok(html.includes('data-slot="dropdown-menu-separator"'));
    });

    assert.ok(serverJs.includes('"ui-dropdown-menu.css"'));
    assert.ok(serverJs.includes('"ui-dropdown-menu.js"'));
  });

  test("sanitizeHref rejects protocol-relative URLs and remount cleans up open menus", () => {
    const { api, dom } = loadDropdownRuntime();
    const host = dom.makeNode("div");
    const inst = api.mountAvatarMenu(host, {
      groups: [[{ label: "Bad Link", href: "//evil.example.com" }]],
    });
    const item = host.querySelector('[data-slot="dropdown-menu-item"]');
    assert.strictEqual(item.tagName, "BUTTON");
    assert.ok(!item.href);

    inst.open();
    // Remount into same host replaces DOM and cleans old entry cleanly
    api.mountAvatarMenu(host, {
      groups: [[{ label: "Fresh Link", href: "admin.html" }]],
    });
    const freshItem = host.querySelector('[data-slot="dropdown-menu-item"]');
    assert.strictEqual(freshItem.tagName, "A");
    assert.strictEqual(freshItem.href, "admin.html");
    dom.document.dispatchEvent({
      type: "keydown",
      key: "Escape",
      preventDefault: () => {},
    });
    assert.strictEqual(dom.getActiveElement(), null);
  });

  console.log(`\nAll ${passed} shadcn/ui DropdownMenuAvatar tests passed!\n`);
}

runTests().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
