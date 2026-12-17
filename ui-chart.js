/* ==========================================================================
   StokKu UI Chart — Base UI / shadcn/ui (base-nova) Recharts-Faithful Runtime
   Provides ChartContainer, ChartConfig (--color-* CSS vars), BarChart
   (CartesianGrid vertical={false}, rounded top corners radius={4},
   accessibilityLayer, interactive ChartTooltip & ChartLegend), and shared
   1-Month Store Product Sales Analytics layout builder.
   ========================================================================== */

(function (globalScope) {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";

  // Palette rooted in user's shadcn ChartConfig colors (#2563eb, #60a5fa)
  const CHART_PALETTE = [
    "#2563eb",
    "#60a5fa",
    "#0ea5e9",
    "#10b981",
    "#f59e0b",
    "#6366f1",
    "#14b8a6",
    "#ec4899",
    "#8b5cf6",
    "#f97316",
  ];

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function sanitizeCssKey(key) {
    return (
      String(key || "series")
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, "-")
        .replace(/^-+|-+$/g, "") || "series"
    );
  }

  function sanitizeColor(color, fallback = "#2563eb") {
    const raw = String(color || "").trim();
    if (/^#[0-9a-fA-F]{3,8}$/.test(raw)) return raw;
    if (/^rgba?\([0-9.,\s%]+\)$/.test(raw)) return raw;
    if (/^hsla?\([0-9.,\s%deg]+\)$/.test(raw)) return raw;
    if (/^var\(--[a-zA-Z0-9_-]+\)$/.test(raw)) return raw;
    return fallback;
  }

  function formatNum(n) {
    return new Intl.NumberFormat("id-ID").format(Number(n) || 0);
  }

  function truncateLabel(text, maxLen = 14) {
    const s = String(text || "").trim();
    if (s.length <= maxLen) return s;
    return `${s.slice(0, Math.max(1, maxLen - 1))}…`;
  }

  function getLastMonthCutoffMs(refDate = new Date()) {
    const cutoff = new Date(refDate.getTime());
    cutoff.setMonth(cutoff.getMonth() - 1);
    cutoff.setHours(0, 0, 0, 0);
    return cutoff.getTime();
  }

  function isWithinLastMonth(iso, cutoffMs) {
    const ts = Date.parse(iso || "");
    return Number.isFinite(ts) && ts >= cutoffMs;
  }

  function niceAxisMax(rawMax) {
    const v = Math.max(1, Number(rawMax) || 1);
    if (v <= 4) return 4;
    const exp = Math.pow(10, Math.floor(Math.log10(v)));
    const frac = v / exp;
    let nice = 10;
    if (frac <= 1.2) nice = 1.2;
    else if (frac <= 1.5) nice = 1.5;
    else if (frac <= 2) nice = 2;
    else if (frac <= 2.5) nice = 2.5;
    else if (frac <= 3) nice = 3;
    else if (frac <= 4) nice = 4;
    else if (frac <= 5) nice = 5;
    else if (frac <= 6) nice = 6;
    else if (frac <= 8) nice = 8;
    return Math.ceil(nice * exp);
  }

  function buildTopRoundedRectPath(x, y, width, height, radius, roundBottom) {
    const w = Math.max(0, width);
    const h = Math.max(0, height);
    if (w <= 0 || h <= 0) return "";
    const r = Math.min(Number(radius) || 0, w / 2, h / 2);
    if (r <= 0.4) {
      return `M${x},${y} h${w} v${h} h-${w} Z`;
    }
    if (roundBottom) {
      return [
        `M${x + r},${y}`,
        `h${w - 2 * r}`,
        `a${r},${r} 0 0 1 ${r},${r}`,
        `v${h - 2 * r}`,
        `a${r},${r} 0 0 1 -${r},${r}`,
        `h-${w - 2 * r}`,
        `a${r},${r} 0 0 1 -${r},-${r}`,
        `v-${h - 2 * r}`,
        `a${r},${r} 0 0 1 ${r},-${r}`,
        "Z",
      ].join(" ");
    }
    return [
      `M${x + r},${y}`,
      `h${w - 2 * r}`,
      `a${r},${r} 0 0 1 ${r},${r}`,
      `v${h - r}`,
      `h-${w}`,
      `v-${h - r}`,
      `a${r},${r} 0 0 1 ${r},-${r}`,
      "Z",
    ].join(" ");
  }

  function createSvgEl(tag, attrs = {}) {
    if (typeof document === "undefined") return null;
    const el =
      typeof document.createElementNS === "function"
        ? document.createElementNS(SVG_NS, tag)
        : document.createElement(tag);
    Object.entries(attrs).forEach(([k, v]) => {
      if (v !== undefined && v !== null) el.setAttribute(k, String(v));
    });
    return el;
  }

  function resolveProductChartStyle(prodOrMeta, fallbackIdx = 0) {
    const fallback = CHART_PALETTE[fallbackIdx % CHART_PALETTE.length];
    const pc =
      globalScope.StokkuProductColors ||
      (typeof require === "function"
        ? (() => {
            try {
              return require("./ui-product-colors");
            } catch (_) {
              return null;
            }
          })()
        : null);
    if (!pc || !prodOrMeta) {
      return {
        fill: fallback,
        stroke: "",
        dotBg: fallback,
        dotBorder: "",
        stockFill: "#60a5fa",
      };
    }
    const theme = pc.resolveCapPresetByProduct(prodOrMeta);
    if (!theme || theme.isDefault) {
      return {
        fill: fallback,
        stroke: "",
        dotBg: fallback,
        dotBorder: "",
        stockFill: "#60a5fa",
      };
    }
    const isWhite = theme.key === "white" || theme.capHex === "#FFFFFF";
    return {
      fill: isWhite ? "#F1F5F9" : theme.barHex,
      stroke: isWhite ? "#94A3B8" : "",
      dotBg: theme.capHex,
      dotBorder: isWhite || theme.key === "yellow" ? theme.capRimHex : "",
      stockFill: theme.borderHex || "#60a5fa",
    };
  }

  function buildDotStyleAttr(color, borderColor) {
    const bg = sanitizeColor(color, "#2563eb");
    const bd = sanitizeColor(borderColor, "");
    return bd
      ? `background:${bg};border:1.5px solid ${bd};`
      : `background:${bg};`;
  }

  /**
   * Renders a shadcn ChartContainer + BarChart (CartesianGrid vertical={false},
   * Bar radius={4}, ChartConfig --color-* CSS variables, interactive tooltip).
   */
  function renderBarChart(container, options = {}) {
    if (!container || typeof document === "undefined") return null;
    const {
      data = [],
      config = {},
      dataKeys = [],
      categoryKey = "label",
      stacked = false,
      height = 225,
      radius = 4,
      valueSuffix = " unit",
      ariaLabel = "Grafik batang penjualan produk",
      emptyTitle = "Belum ada data penjualan",
      emptyDescription = "Belum ada produk terjual dalam 1 bulan terakhir.",
      onBarClick = null,
      activeCategoryId = null,
      idKey = "id",
      showLegend = true,
      tooltipBreakdownKey = null,
    } = options;

    container.innerHTML = "";
    const keys = (
      dataKeys.length ? dataKeys : Object.keys(config || {})
    ).filter((k) => config[k]);

    if (!data.length || !keys.length) {
      const emptyBox = document.createElement("div");
      emptyBox.className = "ui-chart-empty";
      emptyBox.innerHTML = `<div class="ui-chart-empty-title">${escapeHtml(emptyTitle)}</div><div class="ui-chart-empty-desc">${escapeHtml(emptyDescription)}</div>`;
      container.appendChild(emptyBox);
      return emptyBox;
    }

    const chartRoot = document.createElement("div");
    chartRoot.className = "ui-chart-container";
    chartRoot.setAttribute("data-slot", "chart");

    // Apply ChartConfig CSS custom properties (--color-<key>) verbatim like shadcn
    const safeKeyMap = new Map();
    keys.forEach((rawKey, idx) => {
      const safe = sanitizeCssKey(rawKey);
      const color = sanitizeColor(
        config[rawKey]?.color,
        CHART_PALETTE[idx % CHART_PALETTE.length],
      );
      safeKeyMap.set(rawKey, {
        safe,
        color,
        stroke: sanitizeColor(config[rawKey]?.stroke, ""),
        swatchBg: sanitizeColor(config[rawKey]?.swatchBg, color),
        swatchBorder: sanitizeColor(config[rawKey]?.swatchBorder, ""),
        label: config[rawKey]?.label || rawKey,
      });
      if (chartRoot.style) {
        if (typeof chartRoot.style.setProperty === "function") {
          chartRoot.style.setProperty(`--color-${safe}`, color);
        } else {
          chartRoot.style[`--color-${safe}`] = color;
        }
      }
    });

    // Compute Y domain cleanly across grouped or stacked bars
    let maxVal = 0;
    data.forEach((row) => {
      if (stacked) {
        const stackTotal = keys.reduce(
          (sum, k) => sum + Math.max(0, Number(row[k]) || 0),
          0,
        );
        if (stackTotal > maxVal) maxVal = stackTotal;
      } else {
        keys.forEach((k) => {
          const val = Math.max(0, Number(row[k]) || 0);
          if (val > maxVal) maxVal = val;
        });
      }
    });
    const yMax = niceAxisMax(maxVal);

    const minSlotWidth = stacked ? 74 : Math.max(66, keys.length * 26 + 24);
    const padLeft = 42;
    const padRight = 14;
    const padTop = 18;
    const padBottom = 38;
    const svgWidth = Math.max(
      540,
      data.length * minSlotWidth + padLeft + padRight,
    );
    const svgHeight = Math.max(195, Number(height) || 225);
    const plotWidth = svgWidth - padLeft - padRight;
    const plotHeight = svgHeight - padTop - padBottom;

    const scrollWrap = document.createElement("div");
    scrollWrap.className = "ui-chart-scroll";

    const svg = createSvgEl("svg", {
      class: "ui-chart-svg",
      viewBox: `0 0 ${svgWidth} ${svgHeight}`,
      role: "img",
      "aria-label": ariaLabel,
    });
    if (data.length > 7 && svg.style) {
      svg.style.minWidth = `${svgWidth}px`;
    }

    // 1. CartesianGrid (vertical={false} -> horizontal gridlines only!)
    const gridGroup = createSvgEl("g", { class: "ui-chart-grid" });
    const tickCount = 4;
    for (let i = 0; i <= tickCount; i += 1) {
      const ratio = i / tickCount;
      const tickVal = Math.round(yMax * ratio);
      const yPos = padTop + plotHeight - ratio * plotHeight;
      const line = createSvgEl("line", {
        x1: padLeft,
        y1: yPos.toFixed(2),
        x2: svgWidth - padRight,
        y2: yPos.toFixed(2),
        class: i === 0 ? "ui-chart-baseline" : "ui-chart-grid-line",
      });
      gridGroup.appendChild(line);

      const yLabel = createSvgEl("text", {
        x: padLeft - 7,
        y: (yPos + 3.5).toFixed(2),
        "text-anchor": "end",
        class: "ui-chart-axis-text ui-chart-axis-text--num",
      });
      yLabel.textContent = formatNum(tickVal);
      gridGroup.appendChild(yLabel);
    }
    svg.appendChild(gridGroup);

    // Tooltip host overlay inside ChartContainer
    const tooltip = document.createElement("div");
    tooltip.className = "ui-chart-tooltip";
    tooltip.setAttribute("role", "status");
    tooltip.hidden = true;

    const hideTooltip = () => {
      tooltip.hidden = true;
    };

    const showTooltipForRow = (row, slotCenterX) => {
      const titleText = String(row[categoryKey] || "-");
      const rawBreakdown =
        tooltipBreakdownKey && Array.isArray(row[tooltipBreakdownKey])
          ? row[tooltipBreakdownKey]
          : null;

      let rowsHtml = "";
      let totalUnits = 0;
      if (rawBreakdown && rawBreakdown.length) {
        rawBreakdown.forEach((item) => {
          totalUnits += Number(item.qty) || 0;
          rowsHtml += `
            <div class="ui-chart-tooltip-row">
              <span class="ui-chart-tooltip-key">
                <span class="ui-chart-tooltip-dot" style="${buildDotStyleAttr(item.dotBg || item.color || "#2563eb", item.dotBorder || "")}"></span>
                <span>${escapeHtml(item.label)}</span>
              </span>
              <span class="ui-chart-tooltip-val">${formatNum(item.qty)}${escapeHtml(valueSuffix)}</span>
            </div>
          `;
        });
      } else {
        keys.forEach((rawKey) => {
          const meta = safeKeyMap.get(rawKey);
          const val = Math.max(0, Number(row[rawKey]) || 0);
          totalUnits += val;
          const dotColor = row._barDot?.[rawKey] || meta.swatchBg;
          const dotBorder = row._barDotBorder?.[rawKey] || meta.swatchBorder;
          rowsHtml += `
            <div class="ui-chart-tooltip-row">
              <span class="ui-chart-tooltip-key">
                <span class="ui-chart-tooltip-dot" style="${buildDotStyleAttr(dotColor, dotBorder)}"></span>
                <span>${escapeHtml(meta.label)}</span>
              </span>
              <span class="ui-chart-tooltip-val">${formatNum(val)}${escapeHtml(valueSuffix)}</span>
            </div>
          `;
        });
      }

      const showTotalFooter =
        stacked || (rawBreakdown && rawBreakdown.length > 1);
      tooltip.innerHTML = `
        <div class="ui-chart-tooltip-title">${escapeHtml(titleText)}</div>
        <div class="ui-chart-tooltip-list">${rowsHtml || '<div class="ui-chart-tooltip-row"><span>Belum ada penjualan</span><span class="ui-chart-tooltip-val">0</span></div>'}</div>
        ${
          showTotalFooter
            ? `<div class="ui-chart-tooltip-total"><span>Total Terjual</span><span class="ui-chart-tooltip-val">${formatNum(row.totalSold ?? totalUnits)}${escapeHtml(valueSuffix)}</span></div>`
            : ""
        }
      `;
      tooltip.hidden = false;

      const pctX = Math.max(0.08, Math.min(0.92, slotCenterX / svgWidth));
      tooltip.style.top = "8px";
      if (pctX > 0.56) {
        tooltip.style.left = "auto";
        tooltip.style.right = `${Math.max(8, Math.round((1 - pctX) * 100) + 2)}%`;
      } else {
        tooltip.style.right = "auto";
        tooltip.style.left = `${Math.max(8, Math.round(pctX * 100) + 2)}%`;
      }
    };

    // 2. Bars & X-axis labels
    const slotWidth = plotWidth / data.length;
    const barsGroup = createSvgEl("g", { class: "ui-chart-bars" });

    data.forEach((row, idx) => {
      const slotX = padLeft + idx * slotWidth;
      const slotCenter = slotX + slotWidth / 2;
      const rowId = row[idKey] ?? row[categoryKey];
      const isSelected = activeCategoryId && rowId === activeCategoryId;

      const group = createSvgEl("g", {
        class: [
          "ui-chart-group",
          isSelected ? "is-active" : "",
          typeof onBarClick === "function" ? "is-clickable" : "",
        ]
          .filter(Boolean)
          .join(" "),
        tabindex: "0",
        role: typeof onBarClick === "function" ? "button" : "graphics-symbol",
        "aria-label": `${row[categoryKey] || ""}: ${keys
          .map((k) => `${safeKeyMap.get(k).label} ${row[k] || 0}`)
          .join(", ")}`,
      });

      const cursorBand = createSvgEl("rect", {
        x: (slotX + 3).toFixed(2),
        y: padTop,
        width: Math.max(12, slotWidth - 6).toFixed(2),
        height: plotHeight,
        rx: 6,
        class: "ui-chart-cursor-band",
      });
      group.appendChild(cursorBand);

      if (stacked) {
        const barW = Math.min(42, Math.max(18, slotWidth * 0.56));
        const barX = slotCenter - barW / 2;
        const nonZeroKeys = keys.filter((k) => (Number(row[k]) || 0) > 0);
        let currentTopY = padTop + plotHeight;

        nonZeroKeys.forEach((rawKey, sIdx) => {
          const val = Number(row[rawKey]) || 0;
          const segH = Math.max(2, (val / yMax) * plotHeight);
          const segY = currentTopY - segH;
          const isTopSeg = sIdx === nonZeroKeys.length - 1;
          const meta = safeKeyMap.get(rawKey);
          const d = buildTopRoundedRectPath(
            barX,
            segY,
            barW,
            segH,
            isTopSeg ? radius : 0,
            false,
          );
          const barStroke = sanitizeColor(
            row._barStroke?.[rawKey] || meta.stroke,
            "",
          );
          const customFill = sanitizeColor(row._barFill?.[rawKey], "");
          const fillExpr = customFill
            ? customFill
            : `var(--color-${meta.safe}, ${meta.color})`;
          const barEl = createSvgEl("path", {
            d,
            class: "ui-chart-bar",
            "data-series": meta.safe,
            style: `fill: ${fillExpr};${barStroke ? ` stroke: ${barStroke}; stroke-width: 1.25px;` : ""}`,
          });
          group.appendChild(barEl);
          currentTopY = segY;
        });

        const stackTotal = nonZeroKeys.reduce(
          (sum, k) => sum + (Number(row[k]) || 0),
          0,
        );
        if (stackTotal > 0) {
          const valTxt = createSvgEl("text", {
            x: slotCenter.toFixed(2),
            y: Math.max(11, currentTopY - 5).toFixed(2),
            "text-anchor": "middle",
            class: "ui-chart-value-label",
          });
          valTxt.textContent = formatNum(stackTotal);
          group.appendChild(valTxt);
        }
      } else {
        const groupPad = Math.max(8, slotWidth * 0.16);
        const usableW = Math.max(16, slotWidth - groupPad * 2);
        const gap = keys.length > 1 ? 4 : 0;
        const barW = Math.min(
          32,
          Math.max(10, (usableW - gap * (keys.length - 1)) / keys.length),
        );
        const totalBarsW = keys.length * barW + (keys.length - 1) * gap;
        const startX = slotCenter - totalBarsW / 2;

        keys.forEach((rawKey, kIdx) => {
          const val = Math.max(0, Number(row[rawKey]) || 0);
          const meta = safeKeyMap.get(rawKey);
          const barH = val > 0 ? Math.max(3, (val / yMax) * plotHeight) : 0;
          const bx = startX + kIdx * (barW + gap);
          const by = padTop + plotHeight - barH;
          if (barH > 0) {
            const d = buildTopRoundedRectPath(
              bx,
              by,
              barW,
              barH,
              radius,
              false,
            );
            const barStroke = sanitizeColor(
              row._barStroke?.[rawKey] || meta.stroke,
              "",
            );
            const customFill = sanitizeColor(row._barFill?.[rawKey], "");
            const fillExpr = customFill
              ? customFill
              : `var(--color-${meta.safe}, ${meta.color})`;
            const barEl = createSvgEl("path", {
              d,
              class: "ui-chart-bar",
              "data-series": meta.safe,
              style: `fill: ${fillExpr};${barStroke ? ` stroke: ${barStroke}; stroke-width: 1.25px;` : ""}`,
            });
            group.appendChild(barEl);
          }
          if (val > 0 && slotWidth >= 48) {
            const lbl = createSvgEl("text", {
              x: (bx + barW / 2).toFixed(2),
              y: Math.max(11, by - 4).toFixed(2),
              "text-anchor": "middle",
              class: "ui-chart-value-label",
            });
            lbl.textContent = formatNum(val);
            group.appendChild(lbl);
          }
        });
      }

      const xLabel = createSvgEl("text", {
        x: slotCenter.toFixed(2),
        y: (svgHeight - 14).toFixed(2),
        "text-anchor": "middle",
        class: "ui-chart-axis-text",
      });
      xLabel.textContent = truncateLabel(row[categoryKey], 12);
      group.appendChild(xLabel);

      const activate = () => showTooltipForRow(row, slotCenter);
      group.addEventListener("mouseenter", activate);
      group.addEventListener("focus", activate);
      group.addEventListener("click", () => {
        activate();
        if (typeof onBarClick === "function") onBarClick(row);
      });
      group.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          activate();
          if (typeof onBarClick === "function") onBarClick(row);
        }
      });

      barsGroup.appendChild(group);
    });

    svg.appendChild(barsGroup);
    svg.addEventListener("mouseleave", hideTooltip);
    scrollWrap.appendChild(svg);
    chartRoot.appendChild(scrollWrap);
    chartRoot.appendChild(tooltip);

    if (showLegend && keys.length) {
      const legend = document.createElement("div");
      legend.className = "ui-chart-legend";
      keys.forEach((rawKey) => {
        const meta = safeKeyMap.get(rawKey);
        const item = document.createElement("span");
        item.className = "ui-chart-legend-item";
        item.innerHTML = `<span class="ui-chart-legend-swatch" style="${buildDotStyleAttr(meta.swatchBg, meta.swatchBorder)}"></span><span>${escapeHtml(meta.label)}</span>`;
        legend.appendChild(item);
      });
      chartRoot.appendChild(legend);
    }

    container.appendChild(chartRoot);
    return chartRoot;
  }

  /**
   * Computes 1-month per-store per-product sold totals cleanly,
   * using server-provided aggregate when present or falling back to local transactions.
   */
  function aggregateMonthlyStoreSales({
    stores = [],
    products = [],
    stocks = {},
    transactions = [],
    mutations = [],
    storeMonthlyProductSales = null,
    storeAllTimeProductSales = null,
    period = "1m",
  } = {}) {
    const prodById = new Map((products || []).map((p) => [p.id, p]));
    const storeMap = new Map();

    (stores || []).forEach((s) => {
      storeMap.set(s.id, {
        store: s,
        productTotals: new Map(),
        totalSold: 0,
        totalStock: (products || []).reduce(
          (sum, p) => sum + (stocks?.[s.id]?.[p.id]?.jumlah ?? 0),
          0,
        ),
      });
    });

    const addSaleQty = (tokoId, produkId, qty, fallbackName = "") => {
      const q = Number(qty) || 0;
      if (!tokoId || !produkId || q <= 0) return;
      if (!storeMap.has(tokoId)) return; // respect filtered store scope (e.g. active stores / region filters)
      const entry = storeMap.get(tokoId);
      entry.productTotals.set(
        produkId,
        (entry.productTotals.get(produkId) || 0) + q,
      );
      entry.totalSold += q;
      if (!prodById.has(produkId) && fallbackName) {
        prodById.set(produkId, {
          id: produkId,
          nama: fallbackName,
          kode: "",
        });
      }
    };

    const serverMap =
      period === "all" ? storeAllTimeProductSales : storeMonthlyProductSales;
    const hasServerAgg =
      serverMap &&
      typeof serverMap === "object" &&
      Object.keys(serverMap).length > 0;

    if (hasServerAgg) {
      Object.entries(serverMap).forEach(([tokoId, prodObj]) => {
        if (!prodObj || typeof prodObj !== "object") return;
        Object.entries(prodObj).forEach(([pid, qty]) => {
          addSaleQty(tokoId, pid, qty);
        });
      });
    } else {
      const jualMutByTx = new Map();
      (mutations || []).forEach((m) => {
        if (!m || m.jenis !== "jual" || !m.transaksi_id) return;
        if (!jualMutByTx.has(m.transaksi_id)) {
          jualMutByTx.set(m.transaksi_id, []);
        }
        jualMutByTx.get(m.transaksi_id).push(m);
      });
      const cutoffMs = period === "all" ? null : getLastMonthCutoffMs();
      (transactions || []).forEach((t) => {
        if (!t || t.status === "konflik_stok" || !t.toko_id) return;
        if (
          cutoffMs !== null &&
          !isWithinLastMonth(t.waktu_kejadian || t.dibuat_pada, cutoffMs)
        ) {
          return;
        }
        const items = Array.isArray(t.items) && t.items.length ? t.items : null;
        if (items) {
          items.forEach((it) => {
            addSaleQty(t.toko_id, it?.produk_id, it?.qty, it?.nama_produk);
          });
        } else {
          (jualMutByTx.get(t.id) || []).forEach((m) => {
            addSaleQty(
              t.toko_id,
              m.produk_id,
              Math.abs(Number(m.jumlah_perubahan) || 0),
              m.produk_nama,
            );
          });
        }
      });
    }

    const globalProductTotals = new Map();
    const storeSummaries = [];

    storeMap.forEach((entry) => {
      const productsSold = [];
      entry.productTotals.forEach((qty, pid) => {
        const prod = prodById.get(pid) || { id: pid, nama: pid, kode: "" };
        productsSold.push({
          produk_id: pid,
          kode: prod.kode || "",
          nama: prod.nama || pid,
          qty,
          sisa: stocks?.[entry.store.id]?.[pid]?.jumlah ?? 0,
        });
        globalProductTotals.set(pid, (globalProductTotals.get(pid) || 0) + qty);
      });
      productsSold.sort(
        (a, b) => b.qty - a.qty || a.nama.localeCompare(b.nama),
      );
      const stockedProducts = (products || [])
        .map((p) => ({
          produk_id: p.id,
          kode: p.kode || "",
          nama: p.nama,
          sisa: stocks?.[entry.store.id]?.[p.id]?.jumlah ?? 0,
          qty: entry.productTotals.get(p.id) || 0,
        }))
        .filter((p) => p.sisa > 0)
        .sort((a, b) => b.sisa - a.sisa || a.nama.localeCompare(b.nama));
      storeSummaries.push({
        store: entry.store,
        totalSold: entry.totalSold,
        totalStock: entry.totalStock,
        productsSold,
        stockedProducts,
        productMap: entry.productTotals,
      });
    });

    storeSummaries.sort(
      (a, b) =>
        b.totalSold - a.totalSold ||
        b.totalStock - a.totalStock ||
        a.store.nama.localeCompare(b.store.nama),
    );

    const rankedProducts = Array.from(globalProductTotals.entries())
      .map(([pid, qty]) => {
        const p = prodById.get(pid) || { id: pid, nama: pid, kode: "" };
        return { produk_id: pid, kode: p.kode || "", nama: p.nama || pid, qty };
      })
      .sort((a, b) => b.qty - a.qty || a.nama.localeCompare(b.nama));

    return { storeSummaries, rankedProducts, prodById };
  }

  function getStoreChartProductRows(target, products = [], stocks = {}) {
    const storeId = target?.store?.id;
    const byId = new Map();
    (target?.productsSold || []).forEach((ps) => {
      byId.set(ps.produk_id, {
        produk_id: ps.produk_id,
        kode: ps.kode || "",
        nama: ps.nama,
        qty: ps.qty || 0,
        sisa: stocks?.[storeId]?.[ps.produk_id]?.jumlah ?? ps.sisa ?? 0,
      });
    });
    (products || []).forEach((p) => {
      const sisa = stocks?.[storeId]?.[p.id]?.jumlah ?? 0;
      if (!byId.has(p.id) && sisa > 0) {
        byId.set(p.id, {
          produk_id: p.id,
          kode: p.kode || "",
          nama: p.nama,
          qty: 0,
          sisa,
        });
      }
    });
    let rows = Array.from(byId.values()).sort(
      (a, b) =>
        b.qty - a.qty || b.sisa - a.sisa || a.nama.localeCompare(b.nama),
    );
    if (!rows.length && (products || []).length) {
      rows = products.slice(0, 6).map((p) => ({
        produk_id: p.id,
        kode: p.kode || "",
        nama: p.nama,
        qty: 0,
        sisa: stocks?.[storeId]?.[p.id]?.jumlah ?? 0,
      }));
    }
    return rows;
  }

  /**
   * Renders an attractive, responsive shadcn Bento Analytics Card showing
   * products sold (even before 1 full month) & current store stock across every store.
   */
  function renderStoreSalesAnalytics(mountEl, options = {}) {
    if (!mountEl || typeof document === "undefined") return;
    const {
      stores = [],
      products = [],
      stocks = {},
      transactions = [],
      mutations = [],
      storeMonthlyProductSales = null,
      storeAllTimeProductSales = null,
      selectedStoreId = "",
      mode = "board", // "board" (all stores + detail toggle) | "store-detail" (focused single store)
      title = "Penjualan Produk 1 Bulan di Setiap Toko",
      subtitle = "Menampilkan produk terjual & stok berjalan (termasuk data yang belum mencapai 1 bulan)",
      onSelectStore = null,
      onOpenStoreDetail = null,
    } = options;

    const activePeriod = mountEl.dataset.chartPeriod === "all" ? "all" : "1m";

    const { storeSummaries, rankedProducts, prodById } =
      aggregateMonthlyStoreSales({
        stores,
        products,
        stocks,
        transactions,
        mutations,
        storeMonthlyProductSales,
        storeAllTimeProductSales,
        period: activePeriod,
      });

    const totalSoldAll = storeSummaries.reduce((s, r) => s + r.totalSold, 0);
    const totalStockAll = storeSummaries.reduce((s, r) => s + r.totalStock, 0);
    const activeSellingStores = storeSummaries.filter((r) => r.totalSold > 0);
    const topStore = activeSellingStores[0] || storeSummaries[0] || null;
    const topProduct = rankedProducts[0] || null;

    if (mode === "store-detail") {
      const target =
        storeSummaries.find((s) => s.store.id === selectedStoreId) ||
        storeSummaries[0];
      if (!target) {
        mountEl.innerHTML = "";
        return;
      }
      const compareStock = mountEl.dataset.compareStock !== "0";
      const soldRows = target.productsSold;
      const mergedRows = getStoreChartProductRows(target, products, stocks);
      const chartRows = mergedRows.map((p, idx) => {
        const st = resolveProductChartStyle(
          prodById.get(p.produk_id) || p,
          idx,
        );
        return {
          id: p.produk_id,
          label: p.nama,
          terjual: p.qty,
          sisa: p.sisa,
          _barFill: { terjual: st.fill },
          _barStroke: { terjual: st.stroke },
          _barDot: { terjual: st.dotBg },
          _barDotBorder: { terjual: st.dotBorder },
        };
      });

      const chartConfig = compareStock
        ? {
            terjual: { label: "Terjual (Berjalan)", color: "#2563eb" },
            sisa: { label: "Sisa Stok", color: "#60a5fa" },
          }
        : {
            terjual: { label: "Terjual (Berjalan)", color: "#2563eb" },
          };

      const chipsList = soldRows.length ? soldRows : mergedRows;
      mountEl.innerHTML = `
        <div class="ui-chart-card ui-chart-card--compact">
          <div class="ui-chart-card-head">
            <div>
              <div class="ui-chart-card-title-row">
                <h3 class="ui-chart-card-title">Produk Terjual &amp; Stok — ${escapeHtml(target.store.nama)}</h3>
                <span class="badge badge-emerald">${formatNum(target.totalSold)} terjual · ${formatNum(target.totalStock)} sisa stok</span>
              </div>
              <p class="ui-chart-card-sub">Data berjalan periode s.d. 1 bulan dibandingkan dengan sisa stok toko saat ini</p>
            </div>
            <div class="ui-chart-tabs" role="tablist" aria-label="Tampilan grafik toko">
              <button type="button" class="ui-chart-tab ${compareStock ? "is-active" : ""}" data-chart-compare="1">Terjual vs Stok</button>
              <button type="button" class="ui-chart-tab ${!compareStock ? "is-active" : ""}" data-chart-compare="0">Terjual Saja</button>
            </div>
          </div>
          <div class="ui-chart-stage" data-chart-mount></div>
          ${
            chipsList.length
              ? `<div class="ui-chart-prod-chips" style="margin-top:0.65rem;">${chipsList
                  .map((p, i) => {
                    const st = resolveProductChartStyle(
                      prodById.get(p.produk_id) || p,
                      i,
                    );
                    return `<span class="ui-chart-prod-chip"><span class="ui-chart-tooltip-dot" style="${buildDotStyleAttr(st.dotBg, st.dotBorder)}"></span><span class="ui-chart-prod-chip-name">${escapeHtml(p.nama)}</span><span class="ui-chart-prod-chip-qty">${soldRows.length ? `${formatNum(p.qty)} terjual` : `stok ${formatNum(p.sisa)}`}</span></span>`;
                  })
                  .join("")}</div>`
              : ""
          }
        </div>
      `;

      const chartMount = mountEl.querySelector("[data-chart-mount]");
      renderBarChart(chartMount, {
        data: chartRows,
        config: chartConfig,
        dataKeys: compareStock ? ["terjual", "sisa"] : ["terjual"],
        categoryKey: "label",
        height: 205,
        radius: 4,
        emptyTitle: `Belum ada produk di ${target.store.nama}`,
        emptyDescription:
          "Tambahkan master produk atau lakukan restock untuk melihat grafik produk toko.",
      });

      mountEl.querySelectorAll("[data-chart-compare]").forEach((btn) => {
        btn.addEventListener("click", () => {
          mountEl.dataset.compareStock = btn.dataset.chartCompare;
          renderStoreSalesAnalytics(mountEl, options);
        });
      });
      return;
    }

    // "board" mode: Interactive Semua Toko vs Detail 1 Toko bento layout
    const activeTab =
      mountEl.dataset.chartTab === "detail" && storeSummaries.length
        ? "detail"
        : "all";
    const propSelValid =
      selectedStoreId &&
      storeSummaries.some((s) => s.store.id === selectedStoreId)
        ? selectedStoreId
        : "";
    if (propSelValid && mountEl.dataset.lastSelectedProp !== propSelValid) {
      mountEl.dataset.focusedStoreId = propSelValid;
    }
    mountEl.dataset.lastSelectedProp = propSelValid;
    const focusedStoreId =
      mountEl.dataset.focusedStoreId &&
      storeSummaries.some((s) => s.store.id === mountEl.dataset.focusedStoreId)
        ? mountEl.dataset.focusedStoreId
        : propSelValid || storeSummaries[0]?.store.id || "";

    mountEl.innerHTML = `
      <section class="ui-chart-card" aria-label="${escapeHtml(title)}">
        <div class="ui-chart-card-head">
          <div>
            <div class="ui-chart-card-title-row">
              <h2 class="ui-chart-card-title">${escapeHtml(title)}</h2>
              <span class="badge badge-emerald">${activePeriod === "all" ? "Semua Periode" : "1 Bln / Berjalan"}</span>
            </div>
            <p class="ui-chart-card-sub">${escapeHtml(subtitle)}</p>
          </div>
          <div class="ui-chart-controls">
            <div class="ui-chart-tabs" role="tablist" aria-label="Periode Data Grafik">
              <button type="button" class="ui-chart-tab ${activePeriod === "1m" ? "is-active" : ""}" data-board-period="1m">1 Bln / Berjalan</button>
              <button type="button" class="ui-chart-tab ${activePeriod === "all" ? "is-active" : ""}" data-board-period="all">Semua</button>
            </div>
            <div class="ui-chart-tabs" role="tablist" aria-label="Mode Grafik Penjualan Toko">
              <button type="button" class="ui-chart-tab ${activeTab === "all" ? "is-active" : ""}" data-board-tab="all">Semua Toko (${storeSummaries.length})</button>
              <button type="button" class="ui-chart-tab ${activeTab === "detail" ? "is-active" : ""}" data-board-tab="detail">Per Produk Toko</button>
            </div>
          </div>
        </div>

        <div class="ui-chart-kpi-row">
          <div class="ui-chart-kpi">
            <span class="ui-chart-kpi-label">${totalSoldAll > 0 ? "Total Terjual" : "Total Stok Toko"}</span>
            <strong class="ui-chart-kpi-val">${formatNum(totalSoldAll > 0 ? totalSoldAll : totalStockAll)} unit</strong>
            <span class="ui-chart-kpi-foot">${totalSoldAll > 0 ? `${activeSellingStores.length} dari ${storeSummaries.length} toko terjual` : `${formatNum(totalSoldAll)} terjual · data berjalan`}</span>
          </div>
          <div class="ui-chart-kpi">
            <span class="ui-chart-kpi-label">Jenis Produk Terjual</span>
            <strong class="ui-chart-kpi-val">${formatNum(rankedProducts.length)} SKU</strong>
            <span class="ui-chart-kpi-foot">${totalStockAll > 0 ? `${formatNum(totalStockAll)} total unit tersedia` : "Akumulasi semua toko"}</span>
          </div>
          <div class="ui-chart-kpi">
            <span class="ui-chart-kpi-label">${totalSoldAll > 0 ? "Toko Teraktif" : "Toko Stok Terbanyak"}</span>
            <strong class="ui-chart-kpi-val">${escapeHtml(topStore ? topStore.store.nama : "-")}</strong>
            <span class="ui-chart-kpi-foot">${topStore ? (topStore.totalSold > 0 ? `${formatNum(topStore.totalSold)} unit terjual` : `${formatNum(topStore.totalStock)} unit stok tersedia`) : "Belum ada toko"}</span>
          </div>
          <div class="ui-chart-kpi">
            <span class="ui-chart-kpi-label">Produk Terlaris</span>
            <strong class="ui-chart-kpi-val">${escapeHtml(topProduct ? topProduct.nama : "-")}</strong>
            <span class="ui-chart-kpi-foot">${topProduct ? `${formatNum(topProduct.qty)} unit keluar` : "Belum ada penjualan tercatat"}</span>
          </div>
        </div>

        <div class="ui-chart-bento">
          <div class="ui-chart-stage" data-board-chart></div>
          <div class="ui-chart-aside" data-board-aside></div>
        </div>
      </section>
    `;

    const stageEl = mountEl.querySelector("[data-board-chart]");
    const asideEl = mountEl.querySelector("[data-board-aside]");

    if (activeTab === "all") {
      if (totalSoldAll > 0) {
        // Build product series config across all stores (up to 12 distinct product colors + "Lainnya")
        const styleByProdId = new Map();
        rankedProducts.forEach((p, idx) => {
          styleByProdId.set(
            p.produk_id,
            resolveProductChartStyle(prodById.get(p.produk_id) || p, idx),
          );
        });

        const topProducts = rankedProducts.slice(0, 12);
        const hasOther = rankedProducts.length > 12;
        const topIds = new Set(topProducts.map((p) => p.produk_id));
        const allConfig = {};
        const allKeys = [];

        topProducts.forEach((p, idx) => {
          const key = `prod_${idx}`;
          const st = styleByProdId.get(p.produk_id);
          allConfig[key] = {
            label: p.nama,
            color: st.fill,
            stroke: st.stroke,
            swatchBg: st.dotBg,
            swatchBorder: st.dotBorder,
            produkId: p.produk_id,
          };
          allKeys.push(key);
        });
        if (hasOther) {
          allConfig.prod_other = { label: "Produk Lainnya", color: "#94a3b8" };
          allKeys.push("prod_other");
        }

        const chartRows = storeSummaries.map((s) => {
          const breakdown = s.productsSold.length
            ? s.productsSold.map((ps) => {
                const st =
                  styleByProdId.get(ps.produk_id) ||
                  resolveProductChartStyle(ps, 0);
                return {
                  label: ps.nama,
                  qty: ps.qty,
                  color: st.fill,
                  dotBg: st.dotBg,
                  dotBorder: st.dotBorder,
                };
              })
            : [
                {
                  label: "Sisa Stok Tersedia",
                  qty: s.totalStock,
                  color: "#60a5fa",
                },
              ];
          const row = {
            id: s.store.id,
            label: s.store.nama,
            totalSold: s.totalSold,
            breakdown,
          };
          topProducts.forEach((tp, idx) => {
            row[`prod_${idx}`] = s.productMap.get(tp.produk_id) || 0;
          });
          if (hasOther) {
            let otherSum = 0;
            s.productsSold.forEach((ps) => {
              if (!topIds.has(ps.produk_id)) otherSum += ps.qty;
            });
            row.prod_other = otherSum;
          }
          return row;
        });

        renderBarChart(stageEl, {
          data: chartRows,
          config: allConfig,
          dataKeys: allKeys,
          categoryKey: "label",
          stacked: true,
          height: 235,
          radius: 4,
          tooltipBreakdownKey: "breakdown",
          activeCategoryId: focusedStoreId,
          emptyTitle: "Belum ada toko terdaftar",
          emptyDescription:
            "Tambahkan toko aktif untuk melihat grafik penjualan & stok toko.",
          onBarClick: (row) => {
            mountEl.dataset.focusedStoreId = row.id;
            if (typeof onSelectStore === "function") onSelectStore(row.id);
          },
        });

        const maxStoreQty = Math.max(1, topStore ? topStore.totalSold : 1);
        asideEl.innerHTML = `
          <div class="ui-chart-aside-head">
            <span>Rincian Produk per Toko</span>
            <span class="badge badge-neutral">${storeSummaries.length} toko</span>
          </div>
          ${
            storeSummaries.length
              ? storeSummaries
                  .map((s) => {
                    const pct = Math.round((s.totalSold / maxStoreQty) * 100);
                    const isSel = s.store.id === focusedStoreId;
                    return `
                      <button type="button" class="ui-chart-store-item ${isSel ? "is-selected" : ""}" data-pick-chart-store="${escapeHtml(s.store.id)}">
                        <div class="ui-chart-store-top">
                          <span class="ui-chart-store-name">${escapeHtml(s.store.nama)}</span>
                          <span class="ui-chart-store-qty">${formatNum(s.totalSold)} unit</span>
                        </div>
                        <div class="ui-chart-meter"><div class="ui-chart-meter-fill" style="width:${pct}%"></div></div>
                        <div class="ui-chart-prod-chips">
                          ${
                            s.productsSold.length
                              ? s.productsSold
                                  .map((ps) => {
                                    const st =
                                      styleByProdId.get(ps.produk_id) ||
                                      resolveProductChartStyle(ps, 0);
                                    return `<span class="ui-chart-prod-chip"><span class="ui-chart-tooltip-dot" style="${buildDotStyleAttr(st.dotBg, st.dotBorder)}"></span><span class="ui-chart-prod-chip-name">${escapeHtml(ps.nama)}</span><span class="ui-chart-prod-chip-qty">${formatNum(ps.qty)}</span></span>`;
                                  })
                                  .join("")
                              : `<span style="font-size:0.72rem;color:var(--ink-muted);">Belum terjual · Sisa stok ${formatNum(s.totalStock)} unit</span>`
                          }
                        </div>
                      </button>
                    `;
                  })
                  .join("")
              : '<div class="empty-note">Belum ada toko terdaftar.</div>'
          }
        `;
      } else {
        // Early period / before sales exist: still plot every store's live Terjual (0) vs Stok Tersedia!
        const earlyRows = storeSummaries.map((s) => ({
          id: s.store.id,
          label: s.store.nama,
          terjual: 0,
          stok: s.totalStock,
          totalSold: 0,
          breakdown: s.stockedProducts.length
            ? [
                {
                  label: "Terjual (Berjalan)",
                  qty: 0,
                  color: "#2563eb",
                },
                ...s.stockedProducts.slice(0, 6).map((sp, spIdx) => {
                  const st = resolveProductChartStyle(
                    prodById.get(sp.produk_id) || sp,
                    spIdx,
                  );
                  return {
                    label: `Stok: ${sp.nama}`,
                    qty: sp.sisa,
                    color: st.fill,
                    dotBg: st.dotBg,
                    dotBorder: st.dotBorder,
                  };
                }),
              ]
            : [
                { label: "Terjual (Berjalan)", qty: 0, color: "#2563eb" },
                { label: "Stok Tersedia", qty: s.totalStock, color: "#60a5fa" },
              ],
        }));

        renderBarChart(stageEl, {
          data: earlyRows,
          config: {
            terjual: { label: "Terjual (Berjalan)", color: "#2563eb" },
            stok: { label: "Stok Tersedia", color: "#60a5fa" },
          },
          dataKeys: ["terjual", "stok"],
          categoryKey: "label",
          stacked: false,
          height: 235,
          radius: 4,
          tooltipBreakdownKey: "breakdown",
          activeCategoryId: focusedStoreId,
          emptyTitle: "Belum ada toko terdaftar",
          emptyDescription:
            "Tambahkan toko aktif untuk menampilkan grafik stok & penjualan.",
          onBarClick: (row) => {
            mountEl.dataset.focusedStoreId = row.id;
            if (typeof onSelectStore === "function") onSelectStore(row.id);
          },
        });

        const maxStock = Math.max(
          1,
          ...storeSummaries.map((s) => s.totalStock || 0),
        );
        asideEl.innerHTML = `
          <div class="ui-chart-aside-head">
            <span>Stok &amp; Penjualan Berjalan</span>
            <span class="badge badge-neutral">${storeSummaries.length} toko</span>
          </div>
          ${
            storeSummaries.length
              ? storeSummaries
                  .map((s) => {
                    const pct = Math.round((s.totalStock / maxStock) * 100);
                    const isSel = s.store.id === focusedStoreId;
                    return `
                      <button type="button" class="ui-chart-store-item ${isSel ? "is-selected" : ""}" data-pick-chart-store="${escapeHtml(s.store.id)}">
                        <div class="ui-chart-store-top">
                          <span class="ui-chart-store-name">${escapeHtml(s.store.nama)}</span>
                          <span class="ui-chart-store-qty">0 terjual · ${formatNum(s.totalStock)} stok</span>
                        </div>
                        <div class="ui-chart-meter"><div class="ui-chart-meter-fill" style="width:${pct}%"></div></div>
                        <div class="ui-chart-prod-chips">
                          ${
                            s.stockedProducts.length
                              ? s.stockedProducts
                                  .slice(0, 6)
                                  .map((sp, spIdx) => {
                                    const st = resolveProductChartStyle(
                                      prodById.get(sp.produk_id) || sp,
                                      spIdx,
                                    );
                                    return `<span class="ui-chart-prod-chip"><span class="ui-chart-tooltip-dot" style="${buildDotStyleAttr(st.dotBg, st.dotBorder)}"></span><span class="ui-chart-prod-chip-name">${escapeHtml(sp.nama)}</span><span class="ui-chart-prod-chip-qty">stok ${formatNum(sp.sisa)}</span></span>`;
                                  })
                                  .join("")
                              : '<span style="font-size:0.72rem;color:var(--ink-muted);">Belum ada stok di toko ini</span>'
                          }
                        </div>
                      </button>
                    `;
                  })
                  .join("")
              : '<div class="empty-note">Belum ada toko terdaftar.</div>'
          }
        `;
      }
    } else {
      const target =
        storeSummaries.find((s) => s.store.id === focusedStoreId) ||
        storeSummaries[0];
      const mergedRows = getStoreChartProductRows(target, products, stocks);
      const detailRows = mergedRows.map((ps, idx) => {
        const st = resolveProductChartStyle(
          prodById.get(ps.produk_id) || ps,
          idx,
        );
        return {
          id: ps.produk_id,
          label: ps.nama,
          terjual: ps.qty,
          sisa: ps.sisa,
          _barFill: { terjual: st.fill },
          _barStroke: { terjual: st.stroke },
          _barDot: { terjual: st.dotBg },
          _barDotBorder: { terjual: st.dotBorder },
        };
      });
      renderBarChart(stageEl, {
        data: detailRows,
        config: {
          terjual: { label: "Terjual (Berjalan)", color: "#2563eb" },
          sisa: { label: "Sisa Stok", color: "#60a5fa" },
        },
        dataKeys: ["terjual", "sisa"],
        categoryKey: "label",
        stacked: false,
        height: 235,
        radius: 4,
        emptyTitle: `Belum ada produk di ${target?.store?.nama || "toko ini"}`,
        emptyDescription:
          "Tambahkan produk atau pilih toko lain di panel kanan.",
      });

      const listRows = target?.productsSold?.length
        ? target.productsSold
        : mergedRows;
      const maxBarMetric = Math.max(
        1,
        ...storeSummaries.map((s) =>
          totalSoldAll > 0 ? s.totalSold : s.totalStock,
        ),
      );
      asideEl.innerHTML = `
        <div class="ui-chart-aside-head">
          <span>Pilih Toko (${storeSummaries.length})</span>
          <div style="display:flex;align-items:center;gap:0.35rem;">
            <span class="badge badge-emerald">${target ? `${formatNum(target.totalSold)} terjual · ${formatNum(target.totalStock)} stok` : "0 unit"}</span>
            ${
              target && typeof onOpenStoreDetail === "function"
                ? `<button type="button" class="btn btn-sm btn-outline" style="padding:0.2rem 0.45rem;font-size:0.7rem;" data-open-store-modal="${escapeHtml(target.store.id)}">Detail Toko</button>`
                : ""
            }
          </div>
        </div>
        ${
          listRows.length
            ? `<div style="display:flex;flex-direction:column;gap:0.35rem;padding-bottom:0.45rem;border-bottom:1px dashed var(--color-border);">
                ${listRows
                  .slice(0, 8)
                  .map((ps, idx) => {
                    const st = resolveProductChartStyle(
                      prodById.get(ps.produk_id) || ps,
                      idx,
                    );
                    return `
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;font-size:0.76rem;background:var(--color-surface);border:1px solid var(--color-border);border-radius:8px;padding:0.42rem 0.58rem;">
                    <span style="display:inline-flex;align-items:center;gap:0.35rem;min-width:0;">
                      <strong class="mono" style="color:#1d4ed8;">#${idx + 1}</strong>
                      <span class="ui-chart-tooltip-dot" style="${buildDotStyleAttr(st.dotBg, st.dotBorder)}"></span>
                      <span style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(ps.nama)}</span>
                    </span>
                    <span class="mono" style="white-space:nowrap;"><strong>${formatNum(ps.qty)} terjual</strong> · <small style="color:var(--ink-muted);">Sisa ${formatNum(ps.sisa)}</small></span>
                  </div>
                `;
                  })
                  .join("")}
              </div>`
            : ""
        }
        ${storeSummaries
          .map((s) => {
            const metricVal = totalSoldAll > 0 ? s.totalSold : s.totalStock;
            const pct = Math.round((metricVal / maxBarMetric) * 100);
            const isSel = target && s.store.id === target.store.id;
            return `
              <button type="button" class="ui-chart-store-item ${isSel ? "is-selected" : ""}" data-pick-chart-store="${escapeHtml(s.store.id)}">
                <div class="ui-chart-store-top">
                  <span class="ui-chart-store-name">${escapeHtml(s.store.nama)}</span>
                  <span class="ui-chart-store-qty">${formatNum(s.totalSold)} terjual · ${formatNum(s.totalStock)} stok</span>
                </div>
                <div class="ui-chart-meter"><div class="ui-chart-meter-fill" style="width:${pct}%"></div></div>
              </button>
            `;
          })
          .join("")}
      `;
    }

    mountEl.querySelectorAll("[data-board-period]").forEach((btn) => {
      btn.addEventListener("click", () => {
        mountEl.dataset.chartPeriod = btn.dataset.boardPeriod;
        renderStoreSalesAnalytics(mountEl, options);
      });
    });

    mountEl.querySelectorAll("[data-board-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        mountEl.dataset.chartTab = btn.dataset.boardTab;
        renderStoreSalesAnalytics(mountEl, options);
      });
    });

    mountEl.querySelectorAll("[data-pick-chart-store]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sid = btn.dataset.pickChartStore;
        mountEl.dataset.focusedStoreId = sid;
        if (typeof onSelectStore === "function") {
          onSelectStore(sid);
        } else {
          renderStoreSalesAnalytics(mountEl, options);
        }
      });
    });

    mountEl.querySelectorAll("[data-open-store-modal]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (typeof onOpenStoreDetail === "function") {
          onOpenStoreDetail(btn.dataset.openStoreModal);
        }
      });
    });
  }

  const api = {
    CHART_PALETTE,
    renderBarChart,
    aggregateMonthlyStoreSales,
    renderStoreSalesAnalytics,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  globalScope.StokkuChart = api;
})(typeof window !== "undefined" ? window : globalThis);
