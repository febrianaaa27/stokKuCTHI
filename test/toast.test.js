"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function createFakeToastDom() {
  const byId = new Map();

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
      id: "",
      type: "",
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
        if (k === "id") {
          node.id = String(v);
          byId.set(node.id, node);
        }
      },
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      hasAttribute: (k) => attrs.has(k),
      appendChild: (child) => {
        child.parentNode = node;
        node.children.push(child);
        if (child.id) byId.set(child.id, child);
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

  const body = makeNode("body");
  const viewport = makeNode("div");
  viewport.setAttribute("id", "toastRegion");
  body.appendChild(viewport);

  const documentMock = {
    body,
    getElementById: (id) => byId.get(id) || null,
    querySelector: (sel) => body.querySelector(sel),
    createElement: (tag) => makeNode(tag),
  };

  return { document: documentMock, viewport };
}

function loadToastRuntime() {
  const code = fs.readFileSync(
    path.join(__dirname, "..", "ui-toast.js"),
    "utf8",
  );
  const { document, viewport } = createFakeToastDom();
  const windowObj = { document };
  windowObj.window = windowObj;
  const ctx = vm.createContext({
    window: windowObj,
    globalThis: windowObj,
    document,
    setTimeout,
    clearTimeout,
    Promise,
    Array,
    Object,
    Set,
    Map,
    String,
    Number,
    Boolean,
  });
  vm.runInContext(code, ctx);
  return { toast: windowObj.StokkuToast, viewport };
}

async function runTests() {
  let passed = 0;
  async function test(name, fn) {
    await fn();
    passed++;
    console.log(`  PASS: ${name}`);
  }

  console.log("\nRunning StokKu shadcn/ui Base UI Toast Tests...\n");

  await test("toast.add renders all Base UI types (success, info, warning, error, loading) and closes cleanly", async () => {
    const { toast, viewport } = loadToastRuntime();
    const types = ["success", "info", "warning", "error", "loading"];

    // 4 visible limit trims oldest cleanly when adding 5th
    const ids = types.map((type, idx) =>
      toast.add({
        title: `Judul ${idx}`,
        description: `Deskripsi ${type}`,
        type,
      }),
    );

    assert.strictEqual(viewport.getAttribute("data-slot"), "toast-viewport");
    assert.strictEqual(viewport.children.length, 4);
    const lastToast = viewport.children[viewport.children.length - 1];
    assert.strictEqual(lastToast.getAttribute("data-slot"), "toast");
    assert.strictEqual(lastToast.getAttribute("data-type"), "loading");
    assert.strictEqual(
      lastToast.querySelector('[data-slot="toast-title"]').textContent,
      "Judul 4",
    );
    assert.strictEqual(
      lastToast.querySelector('[data-slot="toast-description"]').textContent,
      "Deskripsi loading",
    );

    const errToast = viewport.querySelector('[data-type="error"]');
    assert.ok(errToast);
    assert.strictEqual(errToast.getAttribute("role"), "alert");

    toast.close(ids[4]);
    await new Promise((r) => setTimeout(r, 180));
    assert.strictEqual(viewport.children.length, 3);
  });

  await test("actionProps renders action button, triggers onClick, and dismisses toast", async () => {
    const { toast, viewport } = loadToastRuntime();
    let undone = false;
    const id = toast.add({
      title: "Event created",
      actionProps: {
        children: "Undo",
        onClick: () => {
          undone = true;
          toast.close(id);
        },
      },
    });

    const el = viewport.querySelector(`[data-toast-id="${id}"]`);
    const actionBtn = el.querySelector('[data-slot="toast-action"]');
    assert.strictEqual(actionBtn.textContent, "Undo");
    actionBtn.click();
    assert.strictEqual(undone, true);
    await new Promise((r) => setTimeout(r, 180));
    assert.strictEqual(viewport.children.length, 0);
  });

  await test("toast.promise updates single toast from loading to success and error states", async () => {
    const { toast, viewport } = loadToastRuntime();

    let resolveTask;
    const p1 = new Promise((res) => {
      resolveTask = res;
    });
    const tracked1 = toast.promise(p1, {
      loading: "Menyimpan data...",
      success: (val) => ({
        title: "Tersimpan",
        description: `Nota ${val.nota}`,
      }),
      error: "Gagal menyimpan",
    });

    assert.strictEqual(viewport.children.length, 1);
    assert.strictEqual(
      viewport.children[0].getAttribute("data-type"),
      "loading",
    );
    resolveTask({ nota: "INV-001" });
    await tracked1;

    assert.strictEqual(viewport.children.length, 1);
    assert.strictEqual(
      viewport.children[0].getAttribute("data-type"),
      "success",
    );
    assert.strictEqual(
      viewport.children[0].querySelector('[data-slot="toast-title"]')
        .textContent,
      "Tersimpan",
    );
    assert.strictEqual(
      viewport.children[0].querySelector('[data-slot="toast-description"]')
        .textContent,
      "Nota INV-001",
    );

    const p2 = Promise.reject(new Error("Koneksi putus"));
    await assert.rejects(
      () =>
        toast.promise(p2, {
          loading: "Menghubungkan...",
          success: "OK",
          error: (err) => `Gagal: ${err.message}`,
        }),
      /Koneksi putus/,
    );
    const errEl = viewport.querySelector('[data-type="error"]');
    assert.ok(errEl);
    assert.strictEqual(
      errEl.querySelector('[data-slot="toast-title"]').textContent,
      "Gagal: Koneksi putus",
    );
  });

  await test("toast.show and swipe-right dismiss work seamlessly", async () => {
    const { toast, viewport } = loadToastRuntime();
    toast.show("2 produk stok tinggal ≤ 2 di Toko Agro.", "warning", {
      title: "Notifikasi Stok & Setoran",
      actionProps: { children: "Lihat Stok", onClick: () => {} },
    });
    const el = viewport.children[0];
    assert.strictEqual(el.getAttribute("data-type"), "warning");
    assert.strictEqual(
      el.querySelector('[data-slot="toast-title"]').textContent,
      "Notifikasi Stok & Setoran",
    );
    assert.ok(
      el
        .querySelector('[data-slot="toast-description"]')
        .textContent.includes("2 produk stok tinggal"),
    );

    // Swipe right > 72px dismisses toast
    el.dispatchEvent({ type: "pointerdown", button: 0, clientX: 20 });
    el.dispatchEvent({ type: "pointermove", clientX: 110 });
    el.dispatchEvent({ type: "pointerup" });
    await new Promise((r) => setTimeout(r, 180));
    assert.strictEqual(viewport.children.length, 0);

    // pointercancel never dismisses toast
    toast.show("Tetap tampil saat cancel", "info");
    const cancelEl = viewport.children[0];
    cancelEl.dispatchEvent({ type: "pointerdown", button: 0, clientX: 10 });
    cancelEl.dispatchEvent({ type: "pointermove", clientX: 120 });
    cancelEl.dispatchEvent({ type: "pointercancel" });
    await new Promise((r) => setTimeout(r, 40));
    assert.strictEqual(viewport.children.length, 1);
    assert.strictEqual(cancelEl.style.transform, "");
  });

  await test("dashboard.html, admin.html, and server.js integrate ui-toast assets and viewport", () => {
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
      assert.ok(html.includes("ui-toast.css"));
      assert.ok(html.includes("ui-toast.js"));
      assert.ok(html.includes('data-slot="toast-viewport"'));
      assert.ok(html.includes('id="toastRegion"'));
    });
    assert.ok(serverJs.includes('"ui-toast.css"'));
    assert.ok(serverJs.includes('"ui-toast.js"'));
  });

  console.log(`\nAll ${passed} shadcn/ui Toast tests passed!\n`);
}

runTests().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
