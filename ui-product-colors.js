/* ==========================================================================
   StokKu UI Product Cap Colors
   Official CTHI bottle / jerigen cap color palette referenced from
   https://cthiofficial.vercel.app/produk, shared across Sales POS grids,
   Admin Restock & Product Management, and backend normalization.
   ========================================================================== */

(function (globalScope) {
  "use strict";

  const CAP_COLOR_PRESETS = Object.freeze([
    {
      key: "red",
      label: "Merah",
      sampleProducts: "PK+ CTHI",
      capHex: "#DC2626",
      barHex: "#C82820",
      capRimHex: "#991B1B",
      bgHex: "#FEF2F2",
      hoverBgHex: "#FEE2E2",
      borderHex: "#FCA5A5",
      pillBgHex: "#FEE2E2",
      pillFgHex: "#991B1B",
      pillBorderHex: "#FCA5A5",
      shadowHex: "rgba(220, 38, 38, 0.14)",
    },
    {
      key: "cobalt",
      label: "Biru",
      sampleProducts: "M23 CTHI (500ml & 1L)",
      capHex: "#2563EB",
      barHex: "#2563EB",
      capRimHex: "#1D4ED8",
      bgHex: "#EFF6FF",
      hoverBgHex: "#DBEAFE",
      borderHex: "#93C5FD",
      pillBgHex: "#DBEAFE",
      pillFgHex: "#1D4ED8",
      pillBorderHex: "#93C5FD",
      shadowHex: "rgba(37, 99, 235, 0.14)",
    },
    {
      key: "navy",
      label: "Biru Navy",
      sampleProducts: "Trichoderma CTHI 1000ml",
      capHex: "#1E3A8A",
      barHex: "#1E3A8A",
      capRimHex: "#172554",
      bgHex: "#EEF2FF",
      hoverBgHex: "#E0E7FF",
      borderHex: "#A5B4FC",
      pillBgHex: "#E0E7FF",
      pillFgHex: "#1E3A8A",
      pillBorderHex: "#818CF8",
      shadowHex: "rgba(30, 58, 138, 0.15)",
    },
    {
      key: "leaf-green",
      label: "Hijau Cerah",
      sampleProducts: "FIXSYA CTHI (250ml & 500ml)",
      capHex: "#00B136",
      barHex: "#009B2D",
      capRimHex: "#15803D",
      bgHex: "#F0FDF4",
      hoverBgHex: "#DCFCE7",
      borderHex: "#86EFAC",
      pillBgHex: "#DCFCE7",
      pillFgHex: "#166534",
      pillBorderHex: "#4ADE80",
      shadowHex: "rgba(22, 163, 74, 0.14)",
    },
    {
      key: "pine-green",
      label: "Hijau Pinus",
      sampleProducts: "SPP CTHI (500ml & 1L)",
      capHex: "#0C7B59",
      barHex: "#047857",
      capRimHex: "#064E3B",
      bgHex: "#ECFDF5",
      hoverBgHex: "#D1FAE5",
      borderHex: "#6EE7B7",
      pillBgHex: "#D1FAE5",
      pillFgHex: "#065F46",
      pillBorderHex: "#34D399",
      shadowHex: "rgba(4, 120, 87, 0.14)",
    },
    {
      key: "forest-green",
      label: "Hijau Tua",
      sampleProducts: "KASIL CTHI 1000ml",
      capHex: "#166534",
      barHex: "#166534",
      capRimHex: "#14532D",
      bgHex: "#F3FAF2",
      hoverBgHex: "#E2F4DF",
      borderHex: "#9ED19B",
      pillBgHex: "#DCFCE7",
      pillFgHex: "#14532D",
      pillBorderHex: "#86EFAC",
      shadowHex: "rgba(22, 101, 52, 0.14)",
    },
    {
      key: "yellow",
      label: "Kuning",
      sampleProducts: "AMINO BOOSTER CTHI",
      capHex: "#FACC15",
      barHex: "#EAB308",
      capRimHex: "#A16207",
      bgHex: "#FEFCE8",
      hoverBgHex: "#FEF9C3",
      borderHex: "#FDE047",
      pillBgHex: "#FEF08A",
      pillFgHex: "#854D0E",
      pillBorderHex: "#EAB308",
      shadowHex: "rgba(234, 179, 8, 0.16)",
    },
    {
      key: "white",
      label: "Putih",
      sampleProducts: "Amino Plant CTHI 1000ml",
      capHex: "#FFFFFF",
      barHex: "#CBD5E1",
      capRimHex: "#64748B",
      bgHex: "#FFFFFF",
      hoverBgHex: "#F8FAFC",
      borderHex: "#CBD5E1",
      pillBgHex: "#F8FAFC",
      pillFgHex: "#334155",
      pillBorderHex: "#94A3B8",
      shadowHex: "rgba(100, 116, 139, 0.12)",
    },
    {
      key: "black",
      label: "Hitam",
      sampleProducts: "POTASSIL CTHI",
      capHex: "#18181B",
      barHex: "#18181B",
      capRimHex: "#09090B",
      bgHex: "#F4F4F5",
      hoverBgHex: "#E4E4E7",
      borderHex: "#A1A1AA",
      pillBgHex: "#E4E4E7",
      pillFgHex: "#18181B",
      pillBorderHex: "#71717A",
      shadowHex: "rgba(24, 24, 27, 0.14)",
    },
    {
      key: "orange",
      label: "Oranye",
      sampleProducts: "",
      capHex: "#EA580C",
      barHex: "#EA580C",
      capRimHex: "#9A3412",
      bgHex: "#FFF7ED",
      hoverBgHex: "#FFEDD5",
      borderHex: "#FDBA74",
      pillBgHex: "#FFEDD5",
      pillFgHex: "#9A3412",
      pillBorderHex: "#FB923C",
      shadowHex: "rgba(234, 88, 12, 0.14)",
    },
    {
      key: "purple",
      label: "Ungu",
      sampleProducts: "",
      capHex: "#7C3AED",
      barHex: "#7C3AED",
      capRimHex: "#5B21B6",
      bgHex: "#F5F3FF",
      hoverBgHex: "#EDE9FE",
      borderHex: "#C4B5FD",
      pillBgHex: "#EDE9FE",
      pillFgHex: "#5B21B6",
      pillBorderHex: "#A78BFA",
      shadowHex: "rgba(124, 58, 237, 0.14)",
    },
    {
      key: "teal",
      label: "Toska",
      sampleProducts: "",
      capHex: "#0D9488",
      barHex: "#0D9488",
      capRimHex: "#115E59",
      bgHex: "#F0FDFA",
      hoverBgHex: "#CCFBF1",
      borderHex: "#5EEAD4",
      pillBgHex: "#CCFBF1",
      pillFgHex: "#115E59",
      pillBorderHex: "#2DD4BF",
      shadowHex: "rgba(13, 148, 136, 0.14)",
    },
  ]);

  const PRESET_MAP = new Map(CAP_COLOR_PRESETS.map((p) => [p.key, p]));

  const DEFAULT_NEUTRAL_THEME = Object.freeze({
    key: "default",
    label: "Standar",
    capHex: "#64748B",
    barHex: "#94A3B8",
    capRimHex: "#475569",
    bgHex: "#FFFFFF",
    hoverBgHex: "#EFF6FF",
    borderHex: "#CBD5E1",
    pillBgHex: "#F1F5F9",
    pillFgHex: "#334155",
    pillBorderHex: "#CBD5E1",
    shadowHex: "rgba(15, 23, 42, 0.08)",
    isDefault: true,
  });

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function normalizeHexColor(raw) {
    const val = String(raw || "").trim();
    const m3 = val.match(/^#([0-9a-f]{3})$/i);
    if (m3) {
      const [r, g, b] = m3[1].toUpperCase().split("");
      return `#${r}${r}${g}${g}${b}${b}`;
    }
    const m6 = val.match(/^#([0-9a-f]{6})$/i);
    if (m6) return `#${m6[1].toUpperCase()}`;
    return "";
  }

  function hexToRgb(hex) {
    const h = normalizeHexColor(hex);
    if (!h) return { r: 100, g: 116, b: 139 };
    return {
      r: parseInt(h.slice(1, 3), 16),
      g: parseInt(h.slice(3, 5), 16),
      b: parseInt(h.slice(5, 7), 16),
    };
  }

  function mixHex(hexA, hexB, weightB) {
    const a = hexToRgb(hexA);
    const b = hexToRgb(hexB);
    const w = Math.max(0, Math.min(1, Number(weightB) || 0));
    const lerp = (x, y) => Math.round(x + (y - x) * w);
    const toHex = (n) =>
      Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0");
    return `#${toHex(lerp(a.r, b.r))}${toHex(lerp(a.g, b.g))}${toHex(lerp(a.b, b.b))}`.toUpperCase();
  }

  function isLightHex(hex) {
    const { r, g, b } = hexToRgb(hex);
    const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return luma > 0.72;
  }

  function buildCustomHexTheme(hex) {
    const clean = normalizeHexColor(hex);
    if (!clean) return DEFAULT_NEUTRAL_THEME;
    const { r, g, b } = hexToRgb(clean);
    const light = isLightHex(clean);
    return {
      key: clean,
      label: `Custom (${clean})`,
      sampleProducts: "",
      capHex: clean,
      barHex: light ? mixHex(clean, "#475569", 0.3) : clean,
      capRimHex: light ? "#64748B" : mixHex(clean, "#0F172A", 0.25),
      bgHex: mixHex(clean, "#FFFFFF", 0.91),
      hoverBgHex: mixHex(clean, "#FFFFFF", 0.84),
      borderHex: mixHex(clean, "#FFFFFF", 0.62),
      pillBgHex: mixHex(clean, "#FFFFFF", 0.86),
      pillFgHex: light ? "#1E293B" : mixHex(clean, "#0F172A", 0.35),
      pillBorderHex: mixHex(clean, "#FFFFFF", 0.55),
      shadowHex: `rgba(${r}, ${g}, ${b}, 0.14)`,
      isDefault: false,
    };
  }

  function inferCapPresetKeyFromProduct(prod = {}) {
    const kode = String(prod?.kode || "")
      .trim()
      .toUpperCase();
    const nama = String(prod?.nama || "")
      .trim()
      .toLowerCase();

    if (/^PK\b|^PK-/.test(kode) || /\bpk\+|\bpk\b/.test(nama)) return "red";
    if (/^M23\b|^M23-/.test(kode) || /\bm23\b/.test(nama)) return "cobalt";
    if (/^TRD\b|^TRD-/.test(kode) || nama.includes("trichoderma"))
      return "navy";
    if (/^AMB\b|^AMB-/.test(kode) || nama.includes("amino booster"))
      return "yellow";
    if (/^AMP\b|^AMP-/.test(kode) || nama.includes("amino plant"))
      return "white";
    if (/^FXS\b|^FXS-/.test(kode) || nama.includes("fixsya"))
      return "leaf-green";
    if (/^SPP\b|^SPP-/.test(kode) || /\bspp\b/.test(nama)) return "pine-green";
    if (/^KSL\b|^KSL-/.test(kode) || /\bkasil\b/.test(nama))
      return "forest-green";
    if (/^PTS\b|^PTS-/.test(kode) || nama.includes("potassil")) return "black";
    return "";
  }

  function normalizeCapColorInput(raw) {
    if (raw === undefined || raw === null) return { ok: true, value: "" };
    const trimmed = String(raw).trim();
    if (!trimmed || trimmed.toLowerCase() === "auto") {
      return { ok: true, value: "" };
    }
    const lower = trimmed.toLowerCase();
    if (PRESET_MAP.has(lower)) {
      return { ok: true, value: lower };
    }
    const matchedByLabel = CAP_COLOR_PRESETS.find(
      (p) => p.label.toLowerCase() === lower,
    );
    if (matchedByLabel) {
      return { ok: true, value: matchedByLabel.key };
    }
    const hex = normalizeHexColor(trimmed);
    if (hex) {
      return { ok: true, value: hex };
    }
    return {
      ok: false,
      error:
        "Warna tutup produk tidak valid. Pilih preset tutup CTHI atau kode hex #RRGGBB.",
    };
  }

  function resolveCapPresetByProduct(prod = {}) {
    const explicitRaw = prod?.warna_tutup ?? prod?.cap_color ?? "";
    const parsed = normalizeCapColorInput(explicitRaw);
    const effective =
      parsed.ok && parsed.value
        ? parsed.value
        : inferCapPresetFromExplicitOrMeta(prod);

    if (!effective) return DEFAULT_NEUTRAL_THEME;
    if (PRESET_MAP.has(effective)) {
      return { ...PRESET_MAP.get(effective), isDefault: false };
    }
    if (effective.startsWith("#")) {
      return buildCustomHexTheme(effective);
    }
    return DEFAULT_NEUTRAL_THEME;
  }

  function inferCapPresetFromExplicitOrMeta(prod = {}) {
    return inferCapPresetKeyFromProduct(prod);
  }

  function buildCapCssVars(theme) {
    const t = theme || DEFAULT_NEUTRAL_THEME;
    if (t.isDefault) return "";
    return [
      `--prod-cap-bar:${t.barHex}`,
      `--prod-cap-swatch:${t.capHex}`,
      `--prod-cap-rim:${t.capRimHex}`,
      `--prod-cap-bg:${t.bgHex}`,
      `--prod-cap-hover:${t.hoverBgHex}`,
      `--prod-cap-border:${t.borderHex}`,
      `--prod-cap-pill-bg:${t.pillBgHex}`,
      `--prod-cap-pill-fg:${t.pillFgHex}`,
      `--prod-cap-pill-border:${t.pillBorderHex}`,
      `--prod-cap-shadow:${t.shadowHex}`,
    ].join(";");
  }

  function renderCapBadgeHtml(prodOrTheme, variant = "pill") {
    const theme =
      prodOrTheme && typeof prodOrTheme === "object" && "barHex" in prodOrTheme
        ? prodOrTheme
        : resolveCapPresetByProduct(prodOrTheme || {});
    if (theme.isDefault) return "";
    if (variant === "dot") {
      return `<span class="prod-cap-dot is-inline" style="background:${escapeHtml(theme.capHex)};border-color:${escapeHtml(theme.capRimHex)};" title="${escapeHtml(theme.label)}" aria-hidden="true"></span>`;
    }
    const extraCls =
      variant === "table"
        ? " is-table"
        : variant === "compact"
          ? " is-compact"
          : "";
    return `<span class="prod-cap-pill${extraCls}" style="background:${escapeHtml(theme.pillBgHex)};color:${escapeHtml(theme.pillFgHex)};border-color:${escapeHtml(theme.pillBorderHex)};"><span class="prod-cap-dot" style="background:${escapeHtml(theme.capHex)};border-color:${escapeHtml(theme.capRimHex)};" aria-hidden="true"></span><span>${escapeHtml(theme.label)}</span></span>`;
  }

  const api = {
    CAP_COLOR_PRESETS,
    DEFAULT_NEUTRAL_THEME,
    normalizeHexColor,
    normalizeCapColorInput,
    inferCapPresetKeyFromProduct,
    resolveCapPresetByProduct,
    buildCapCssVars,
    renderCapBadgeHtml,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  globalScope.StokkuProductColors = api;
})(typeof window !== "undefined" ? window : globalThis);
