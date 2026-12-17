"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const { StokKuDB } = require("./lib/db");
const { handleApiRequest } = require("./lib/routes");
const { SupabaseAdapter } = require("./lib/supabase-store");

const HOST = "127.0.0.1";
const PORT = Number(process.env.PORT) || 5173;
const ROOT = __dirname;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
};

// Dev-only live reload: browser auto-refreshes when a frontend file changes or the server restarts (node --watch).
const LIVE_RELOAD_PATH = "/__livereload";
const LIVE_RELOAD_SCRIPT_PATH = "/__livereload.js";
const LIVE_RELOAD_SCRIPT = `(function(){var had=false;function c(){var es=new EventSource("${LIVE_RELOAD_PATH}");es.onopen=function(){if(had)location.reload();};es.addEventListener("reload",function(){location.reload();});es.onerror=function(){had=true;es.close();setTimeout(c,700);};}c();})();`;
const LIVE_RELOAD_SNIPPET = `<script src="${LIVE_RELOAD_SCRIPT_PATH}"></script>`;

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
};

// Strict static file allowlist (root web assets only; never serve backend, DB, env, docs, or tests)
const ALLOWED_STATIC_FILES = new Set([
  "index.html",
  "dashboard.html",
  "admin.html",
  "styles.css",
  "dashboard.css",
  "admin.css",
  "ui-breadcrumb.css",
  "ui-chart.css",
  "ui-dropdown-menu.css",
  "ui-forgot-password.css",
  "ui-login.css",
  "ui-product-colors.css",
  "ui-select.css",
  "ui-table.css",
  "ui-toast.css",
  "app.js",
  "dashboard.js",
  "admin.js",
  "thermal-printer.js",
  "ui-breadcrumb.js",
  "ui-chart.js",
  "ui-dropdown-menu.js",
  "ui-forgot-password.js",
  "ui-product-colors.js",
  "ui-select.js",
  "ui-toast.js",
  "favicon.ico",
]);

function createRequestHandler({
  dbPath,
  enableSupabase = true,
  devLiveReload = false,
  emailSender = null,
  resetCooldownMs,
} = {}) {
  const db = new StokKuDB(dbPath);
  const supabase = enableSupabase ? new SupabaseAdapter() : null;
  db.supabase = supabase;

  let readyPromise = null;
  async function ensureReady() {
    if (!supabase) return { connected: false };
    if (readyPromise) return readyPromise;
    const pending = (async () => {
      try {
        const status = await supabase.init();
        if (status.connected) {
          try {
            await supabase.hydrateDb(db);
            console.log("  [StokKu] Supabase PostgreSQL connected & synced.");
          } catch (err) {
            console.warn("  [StokKu] Supabase sync skipped:", err.message);
            readyPromise = null;
          }
        } else {
          console.warn(
            `  [StokKu] Running on local JSON store (${status.reason}): ${status.message}`,
          );
          if (status.reason && status.reason !== "no_credentials") {
            readyPromise = null;
          }
        }
        return status;
      } catch (err) {
        readyPromise = null;
        throw err;
      }
    })();
    readyPromise = pending;
    return pending;
  }

  const liveClients = new Set();
  let reloadTimer = null;
  let devWatcher = null;
  if (devLiveReload) {
    try {
      devWatcher = fs.watch(ROOT, (_evt, filename) => {
        if (!filename || !/\.(html|css|js)$/i.test(filename)) return;
        clearTimeout(reloadTimer);
        reloadTimer = setTimeout(() => {
          for (const client of liveClients)
            client.write("event: reload\ndata: now\n\n");
        }, 150);
      });
    } catch (_) {}
  }

  const handleRequest = async (req, res) => {
    const urlPath = (req.url || "/").split("?")[0];

    if (devLiveReload && urlPath === LIVE_RELOAD_PATH) {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
      });
      res.write(": connected\n\n");
      liveClients.add(res);
      req.on("close", () => liveClients.delete(res));
      return;
    }

    if (devLiveReload && urlPath === LIVE_RELOAD_SCRIPT_PATH) {
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        "Content-Type": "application/javascript; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(LIVE_RELOAD_SCRIPT);
      return;
    }

    // Route all /api and /api/* requests through the REST API handler
    if (urlPath === "/api" || urlPath.startsWith("/api/")) {
      return await handleApiRequest(req, res, db, {
        emailSender,
        resetCooldownMs,
      });
    }

    let decodedUrlPath;
    try {
      decodedUrlPath = decodeURIComponent(urlPath);
    } catch (_) {
      res.writeHead(400, {
        ...SECURITY_HEADERS,
        "Content-Type": "text/plain; charset=utf-8",
      });
      res.end("400 Bad Request");
      return;
    }

    const relPath =
      decodedUrlPath === "/"
        ? "dashboard.html"
        : decodedUrlPath === "/admin"
          ? "admin.html"
          : decodedUrlPath.replace(/^\/+/, "");
    const filePath = path.resolve(ROOT, relPath);
    const relFromRoot = path.relative(ROOT, filePath).replace(/\\/g, "/");
    const relKey = relFromRoot.toLowerCase();

    // Allow only resolved files directly inside ROOT that appear on the explicit web-asset allowlist
    if (
      !relFromRoot ||
      relFromRoot.startsWith("..") ||
      path.isAbsolute(relFromRoot) ||
      !filePath.startsWith(ROOT + path.sep) ||
      !ALLOWED_STATIC_FILES.has(relKey)
    ) {
      res.writeHead(403, {
        ...SECURITY_HEADERS,
        "Content-Type": "text/plain; charset=utf-8",
      });
      res.end("403 Forbidden");
      return;
    }

    try {
      const content = await fs.promises.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      let body = content;
      if (devLiveReload && ext === ".html") {
        body = Buffer.from(
          content
            .toString("utf8")
            .replace(/<\/body>/i, `${LIVE_RELOAD_SNIPPET}</body>`),
          "utf8",
        );
      }
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
        "Cache-Control": "no-store",
      });
      res.end(body);
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(err.code === "ENOENT" ? 404 : 500, {
          ...SECURITY_HEADERS,
          "Content-Type": "text/plain; charset=utf-8",
        });
      }
      if (!res.writableEnded) {
        res.end(
          err.code === "ENOENT" ? "404 Not Found" : "500 Internal Server Error",
        );
      }
    }
  };

  const cleanup = () => {
    clearTimeout(reloadTimer);
    if (devWatcher) {
      try {
        devWatcher.close();
      } catch (_) {}
      devWatcher = null;
    }
    for (const client of liveClients) {
      try {
        client.end();
      } catch (_) {}
    }
    liveClients.clear();
  };

  return { handleRequest, ensureReady, db, supabase, cleanup };
}

function createAppServer(options = {}) {
  const { handleRequest, ensureReady, db, supabase, cleanup } =
    createRequestHandler(options);
  const server = http.createServer(handleRequest);
  server.on("close", cleanup);
  return { server, ensureReady, db, supabase };
}

let vercelRuntime = null;
async function vercelHandler(req, res) {
  if (!vercelRuntime) {
    vercelRuntime = createRequestHandler({
      enableSupabase: true,
      devLiveReload: false,
    });
  }
  await vercelRuntime.ensureReady();
  return vercelRuntime.handleRequest(req, res);
}

if (require.main === module) {
  (async () => {
    const devLiveReload =
      process.env.STOKKU_DEV === "1" || process.argv.includes("--dev");
    const { server, ensureReady } = createAppServer({ devLiveReload });
    await ensureReady();

    const shutdown = () => {
      try {
        server.closeAllConnections?.();
      } catch (_) {}
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 500).unref();
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);

    server.on("error", (err) => {
      if (err && err.code === "EADDRINUSE") {
        console.error(
          `\n  [StokKu] Port ${PORT} sudah digunakan oleh proses lain (${HOST}:${PORT}).`,
        );
        console.error(
          "  Tutup instance server / 'npm run dev' lain yang masih berjalan, atau pakai PORT lain.\n",
        );
        process.exit(1);
      }
      throw err;
    });

    server.listen(PORT, HOST, () => {
      console.log(
        `\n  StokKu server (Dashboard Sales + Admin Login + REST API) running at:\n  http://localhost:${PORT}\n`,
      );
      if (devLiveReload)
        console.log(
          "  [Dev] Auto-restart (node --watch) & browser live-reload aktif.\n",
        );
    });
  })();
}

vercelHandler.createAppServer = createAppServer;
vercelHandler.createRequestHandler = createRequestHandler;
module.exports = vercelHandler;
