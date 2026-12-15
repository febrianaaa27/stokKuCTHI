"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function createFakeLoginDom(role) {
  const isSales = role === "user";
  const nodes = new Map();

  function makeNode(id, tag = "div") {
    const attrs = new Map();
    const listeners = new Map();
    const classSet = new Set();
    const node = {
      id,
      tagName: tag.toUpperCase(),
      value: "",
      hidden: id === (isSales ? "salesLoginError" : "adminLoginError"),
      textContent: "",
      disabled: false,
      focused: false,
      classList: {
        add: (...c) => c.forEach((x) => classSet.add(x)),
        remove: (...c) => c.forEach((x) => classSet.delete(x)),
        contains: (c) => classSet.has(c),
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      removeAttribute: (k) => attrs.delete(k),
      hasAttribute: (k) => attrs.has(k),
      focus: () => {
        node.focused = true;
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
          ...ev,
        };
        for (const fn of listeners.get(event.type) || []) fn(event);
      },
    };
    nodes.set(id, node);
    return node;
  }

  if (isSales) {
    makeNode("salesAuthGate", "main");
    makeNode("salesShell", "div").hidden = true;
    makeNode("salesEntryForm", "form");
    makeNode("salesUsernameField", "div");
    makeNode("salesPinField", "div");
    makeNode("salesUsernameInput", "input");
    makeNode("salesPinInput", "input");
    makeNode("salesLoginError", "div");
    makeNode("salesLoginBtn", "button");
  } else {
    makeNode("adminLoginScreen", "main");
    makeNode("adminShell", "div").hidden = true;
    makeNode("adminLoginForm", "form");
    makeNode("adminUsernameField", "div");
    makeNode("adminPasswordField", "div");
    makeNode("adminLoginUsername", "input");
    makeNode("adminLoginPassword", "input");
    makeNode("adminLoginError", "div");
    makeNode("adminLoginBtn", "button");
  }

  return {
    getEl: (id) => nodes.get(id) || null,
  };
}

function testHtmlLogin01Composition(fileName, ids) {
  const html = fs.readFileSync(path.join(__dirname, "..", fileName), "utf8");
  assert.ok(
    html.includes('href="ui-login.css'),
    `${fileName} links ui-login.css`,
  );
  assert.ok(
    html.includes("ui-login-screen"),
    `${fileName} uses ui-login-screen`,
  );
  assert.ok(html.includes('data-slot="card"'), `${fileName} uses shadcn Card`);
  assert.ok(
    html.includes('data-slot="card-header"'),
    `${fileName} uses CardHeader`,
  );
  assert.ok(
    html.includes('data-slot="card-title"'),
    `${fileName} uses CardTitle`,
  );
  assert.ok(
    html.includes('data-slot="card-description"'),
    `${fileName} uses CardDescription`,
  );
  assert.ok(
    html.includes('data-slot="card-content"'),
    `${fileName} uses CardContent`,
  );
  assert.ok(
    html.includes('data-slot="field-group"'),
    `${fileName} uses FieldGroup`,
  );
  assert.ok(html.includes('data-slot="field"'), `${fileName} uses Field`);
  assert.ok(
    html.includes('data-slot="field-label"'),
    `${fileName} uses FieldLabel`,
  );
  assert.ok(html.includes('data-slot="input"'), `${fileName} uses Input`);
  assert.ok(html.includes('data-slot="button"'), `${fileName} uses Button`);
  assert.ok(
    html.includes('data-slot="field-description"'),
    `${fileName} uses FieldDescription`,
  );
  assert.ok(
    html.includes('data-slot="field-error"'),
    `${fileName} uses FieldError`,
  );
  ids.forEach((id) => {
    assert.ok(html.includes(`id="${id}"`), `${fileName} preserves id="${id}"`);
  });
}

function runTests() {
  console.log("\nRunning StokKu shadcn/ui login-01 Tests...\n");

  let passed = 0;
  function test(name, fn) {
    fn();
    passed++;
    console.log(`  PASS: ${name}`);
  }

  test("dashboard.html Sales login implements shadcn login-01 Card & Field slots and numeric PIN keypad", () => {
    testHtmlLogin01Composition("dashboard.html", [
      "salesAuthGate",
      "salesAuthTitle",
      "salesEntryForm",
      "salesUsernameField",
      "salesPinField",
      "salesUsernameInput",
      "salesPinInput",
      "salesForgotPinBtn",
      "salesLoginError",
      "salesLoginBtn",
    ]);
    const dashHtml = fs.readFileSync(
      path.join(__dirname, "..", "dashboard.html"),
      "utf8",
    );
    assert.ok(dashHtml.includes('inputmode="numeric"'));
    assert.ok(dashHtml.includes('pattern="[0-9]*"'));
  });

  test("admin.html Admin login implements shadcn login-01 Card & Field slots", () => {
    testHtmlLogin01Composition("admin.html", [
      "adminLoginScreen",
      "adminLoginTitle",
      "adminLoginForm",
      "adminUsernameField",
      "adminPasswordField",
      "adminLoginUsername",
      "adminLoginPassword",
      "adminForgotPasswordBtn",
      "adminLoginError",
      "adminLoginBtn",
    ]);
  });

  test("server.js allowlists ui-login.css and next-app includes shadcn login-01 block", () => {
    const serverJs = fs.readFileSync(
      path.join(__dirname, "..", "server.js"),
      "utf8",
    );
    assert.ok(serverJs.includes('"ui-login.css"'));
    assert.ok(
      fs.existsSync(
        path.join(__dirname, "..", "next-app", "app", "login", "page.tsx"),
      ),
    );
    assert.ok(
      fs.existsSync(
        path.join(__dirname, "..", "next-app", "components", "login-form.tsx"),
      ),
    );
    const nextLogin = fs.readFileSync(
      path.join(__dirname, "..", "next-app", "components", "login-form.tsx"),
      "utf8",
    );
    assert.ok(nextLogin.includes("CardHeader"));
    assert.ok(nextLogin.includes("FieldGroup"));
  });

  test("dashboard.js and admin.js sync data-invalid & aria-invalid on login validation errors", () => {
    const dashJs = fs.readFileSync(
      path.join(__dirname, "..", "dashboard.js"),
      "utf8",
    );
    const adminJs = fs.readFileSync(
      path.join(__dirname, "..", "admin.js"),
      "utf8",
    );

    const salesDom = createFakeLoginDom("user");
    const salesMatch = dashJs.match(
      /function setSalesLoginErrorState[\s\S]*?\n\s{2}\}/,
    );
    assert.ok(salesMatch, "setSalesLoginErrorState exists in dashboard.js");
    vm.runInNewContext(
      `${salesMatch[0]}; setSalesLoginErrorState("PIN salah", "pin");`,
      {
        document: { getElementById: (id) => salesDom.getEl(id) },
      },
    );
    assert.strictEqual(salesDom.getEl("salesLoginError").hidden, false);
    assert.strictEqual(
      salesDom.getEl("salesPinField").getAttribute("data-invalid"),
      "true",
    );
    assert.strictEqual(
      salesDom.getEl("salesPinInput").getAttribute("aria-invalid"),
      "true",
    );
    assert.strictEqual(
      salesDom.getEl("salesUsernameField").getAttribute("data-invalid"),
      null,
    );

    const adminDom = createFakeLoginDom("admin");
    const adminMatch = adminJs.match(
      /function setAdminLoginErrorState[\s\S]*?\n\s{2}\}/,
    );
    assert.ok(adminMatch, "setAdminLoginErrorState exists in admin.js");
    vm.runInNewContext(
      `${adminMatch[0]}; setAdminLoginErrorState("Password wajib", "password");`,
      {
        document: { getElementById: (id) => adminDom.getEl(id) },
      },
    );
    assert.strictEqual(adminDom.getEl("adminLoginError").hidden, false);
    assert.strictEqual(
      adminDom.getEl("adminPasswordField").getAttribute("data-invalid"),
      "true",
    );
    assert.strictEqual(
      adminDom.getEl("adminLoginPassword").getAttribute("aria-invalid"),
      "true",
    );
  });

  console.log(`\nAll ${passed} shadcn/ui login-01 tests passed!\n`);
}

runTests();
