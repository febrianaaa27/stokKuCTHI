"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const {
  normalizeCapColorInput,
  inferCapPresetKeyFromProduct,
  resolveCapPresetByProduct,
} = require("../ui-product-colors");

const IS_SERVERLESS_READONLY = Boolean(
  process.env.VERCEL ||
  process.env.VERCEL_ENV ||
  process.env.AWS_LAMBDA_FUNCTION_NAME,
);
const DATA_DIR = IS_SERVERLESS_READONLY
  ? path.join(os.tmpdir(), "stokku-data")
  : path.join(__dirname, "..", "data");
const DEFAULT_DB_PATH = path.join(DATA_DIR, "db.json");

const MAX_CREDENTIAL_LENGTH = 128;

function hashPassword(password, saltHex) {
  const salt = saltHex || crypto.randomBytes(16).toString("hex");
  const derived = crypto
    .scryptSync(String(password).slice(0, MAX_CREDENTIAL_LENGTH), salt, 64)
    .toString("hex");
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (typeof password !== "string" && typeof password !== "number")
    return false;
  const secret = String(password);
  if (!secret || secret.length > MAX_CREDENTIAL_LENGTH) return false;
  if (
    !storedHash ||
    typeof storedHash !== "string" ||
    !storedHash.includes(":")
  )
    return false;
  const [salt, expectedHex] = storedHash.split(":");
  if (!salt || !expectedHex) return false;
  const expectedBuf = Buffer.from(expectedHex, "hex");
  const actualBuf = crypto.scryptSync(secret, salt, 64);
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function validateCredentialForRole(role, rawSecret) {
  const secret = String(rawSecret ?? "");
  if (secret.length > MAX_CREDENTIAL_LENGTH) {
    return {
      ok: false,
      error: `Kredensial maksimal ${MAX_CREDENTIAL_LENGTH} karakter.`,
    };
  }
  if (role === "user") {
    if (!/^\d{4,}$/.test(secret)) {
      return {
        ok: false,
        error:
          "PIN Sales wajib berupa angka minimal 4 digit (hanya angka 0-9).",
      };
    }
    return { ok: true, value: secret };
  }
  if (secret.length < 8) {
    return {
      ok: false,
      error: "Password Admin minimal 8 karakter wajib diisi.",
    };
  }
  return { ok: true, value: secret };
}

function uuid() {
  return crypto.randomUUID();
}

const EMAIL_PATTERN =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

function normalizeEmail(raw) {
  const cleaned = String(raw ?? "")
    .trim()
    .toLowerCase();
  return cleaned || null;
}

function validateAndNormalizeEmail(raw, { required = false } = {}) {
  const cleaned = normalizeEmail(raw);
  if (!cleaned) {
    return required
      ? { ok: false, error: "Alamat email wajib diisi." }
      : { ok: true, value: null };
  }
  if (
    cleaned.length > 190 ||
    /\s/.test(cleaned) ||
    !EMAIL_PATTERN.test(cleaned)
  ) {
    return {
      ok: false,
      error: "Format alamat email tidak valid (contoh: nama@domain.com).",
    };
  }
  return { ok: true, value: cleaned };
}

function inferUserEmail(user) {
  if (!user || typeof user !== "object") return null;
  if (user.email) {
    const check = validateAndNormalizeEmail(user.email, { required: false });
    if (check.ok && check.value) return check.value;
  }
  const uCheck = validateAndNormalizeEmail(user.username, { required: false });
  return uCheck.ok && uCheck.value ? uCheck.value : null;
}

function normalizeStoreName(raw) {
  return String(raw || "")
    .trim()
    .replace(/\s+/g, " ");
}

function validateAndNormalizePhone(raw) {
  const stripped = String(raw || "")
    .trim()
    .replace(/[\s().\-\u2010-\u2015]+/g, "");
  if (!stripped || !/^\+?\d+$/.test(stripped)) {
    return {
      ok: false,
      error:
        "Nomor kontak PIC harus berupa angka telepon yang valid (contoh: 0812-3456-7890 atau +62 812-3456-7890).",
    };
  }
  let normalized = stripped;
  if (/^(?:\+62|0062)0*/.test(normalized)) {
    normalized = "0" + normalized.replace(/^(?:\+62|0062)0*/, "");
  } else if (/^620*\d{8,}$/.test(normalized)) {
    normalized = "0" + normalized.replace(/^620*/, "");
  } else if (normalized.startsWith("00") && normalized.length >= 10) {
    normalized = "+" + normalized.slice(2);
  }

  const valid =
    /^0[1-9]\d{7,13}$/.test(normalized) || /^\+[1-9]\d{7,14}$/.test(normalized);
  if (!valid) {
    return {
      ok: false,
      error:
        "Format nomor kontak PIC tidak valid. Gunakan 9–15 digit nomor telepon Indonesia (08xx / 02xx) atau kode negara (+xx).",
    };
  }
  return { ok: true, phone: normalized };
}

function normalizePhone(raw) {
  const res = validateAndNormalizePhone(raw);
  if (res.ok) return res.phone;
  return String(raw || "")
    .trim()
    .replace(/[^\d+]/g, "");
}

function normalizeProductDiscounts(raw = {}, hargaJual = 0) {
  const coPct =
    raw.diskon_perusahaan_persen === undefined ||
    raw.diskon_perusahaan_persen === "" ||
    raw.diskon_perusahaan_persen === null
      ? 0
      : Number(raw.diskon_perusahaan_persen);
  const coNom =
    raw.diskon_perusahaan_nominal === undefined ||
    raw.diskon_perusahaan_nominal === "" ||
    raw.diskon_perusahaan_nominal === null
      ? 0
      : Number(raw.diskon_perusahaan_nominal);
  const wsMin =
    raw.grosir_min_qty === undefined ||
    raw.grosir_min_qty === "" ||
    raw.grosir_min_qty === null
      ? 0
      : Number(raw.grosir_min_qty);
  const wsPct =
    raw.grosir_diskon_persen === undefined ||
    raw.grosir_diskon_persen === "" ||
    raw.grosir_diskon_persen === null
      ? 0
      : Number(raw.grosir_diskon_persen);
  const wsNom =
    raw.grosir_diskon_nominal === undefined ||
    raw.grosir_diskon_nominal === "" ||
    raw.grosir_diskon_nominal === null
      ? 0
      : Number(raw.grosir_diskon_nominal);

  if (!Number.isInteger(coPct) || coPct < 0 || coPct > 99) {
    return {
      ok: false,
      error:
        "Diskon perusahaan penjualan manual (%) harus bilangan bulat 0–99%.",
    };
  }
  if (
    !Number.isInteger(coNom) ||
    coNom < 0 ||
    (hargaJual > 0 && coNom >= hargaJual)
  ) {
    return {
      ok: false,
      error:
        "Potongan diskon perusahaan (Rp) harus bilangan bulat >= 0 dan lebih kecil dari harga jual.",
    };
  }
  if (!Number.isInteger(wsMin) || wsMin < 0) {
    return {
      ok: false,
      error:
        "Minimal beli grosir harus bilangan bulat >= 0 (isi 0 jika nonaktif, atau >= 2).",
    };
  }
  if (wsMin === 1) {
    return {
      ok: false,
      error:
        "Minimal beli grosir untuk pembelian banyak minimal 2 unit (atau 0 untuk nonaktif).",
    };
  }
  if (!Number.isInteger(wsPct) || wsPct < 0 || wsPct > 99) {
    return {
      ok: false,
      error: "Diskon grosir (%) harus bilangan bulat 0–99%.",
    };
  }
  if (
    !Number.isInteger(wsNom) ||
    wsNom < 0 ||
    (hargaJual > 0 && wsNom >= hargaJual)
  ) {
    return {
      ok: false,
      error:
        "Potongan grosir (Rp) harus bilangan bulat >= 0 dan lebih kecil dari harga jual.",
    };
  }
  const hasWholesaleDisc = wsPct > 0 || wsNom > 0;
  if (hasWholesaleDisc && wsMin < 2) {
    return {
      ok: false,
      error:
        "Isi minimal beli grosir (>= 2 unit) untuk mengaktifkan diskon grosir.",
    };
  }
  if (wsMin >= 2 && !hasWholesaleDisc) {
    return {
      ok: false,
      error:
        "Isi persentase (%) atau potongan (Rp) diskon grosir jika minimal beli grosir aktif.",
    };
  }
  return {
    ok: true,
    diskon_perusahaan_persen: coPct,
    diskon_perusahaan_nominal: coNom,
    grosir_min_qty: wsMin,
    grosir_diskon_persen: wsPct,
    grosir_diskon_nominal: wsNom,
  };
}

function calcProductDiscAmount(hargaNormal, pct, nom) {
  if (nom > 0 && nom < hargaNormal) return nom;
  if (pct > 0)
    return Math.min(hargaNormal - 1, Math.round((hargaNormal * pct) / 100));
  return 0;
}

function calculateProductLinePricing(product, options = {}) {
  const qty = Math.max(1, Number(options.qty) || 1);
  const isAdmin = Boolean(options.isAdmin);
  const hargaNormal = Number(product.harga_jual) || 0;
  const rawSpecial = options.harga_khusus;
  const rawManualPct = options.diskon_manual_persen;
  const rawManualNom = options.diskon_manual_nominal;

  // F4-AC2: Direct unit price override (harga_khusus) remains Admin-only
  if (
    isAdmin &&
    rawSpecial !== undefined &&
    rawSpecial !== null &&
    rawSpecial !== "" &&
    Number.isInteger(Number(rawSpecial)) &&
    Number(rawSpecial) > 0
  ) {
    const unitPrice = Number(rawSpecial);
    const pct =
      unitPrice < hargaNormal
        ? Math.round(((hargaNormal - unitPrice) / hargaNormal) * 100)
        : 0;
    return {
      harga_normal: hargaNormal,
      harga_satuan: unitPrice,
      diskon_persen: pct,
      diskon_nominal_per_unit: Math.max(0, hargaNormal - unitPrice),
      jenis_diskon: unitPrice < hargaNormal ? "khusus" : "normal",
    };
  }

  // Custom manual discount (%) — usable by both Sales and Admin
  if (
    rawManualPct !== undefined &&
    rawManualPct !== null &&
    rawManualPct !== ""
  ) {
    const pct = Number(rawManualPct);
    const unitPrice =
      pct > 0
        ? Math.max(1, Math.round((hargaNormal * (100 - pct)) / 100))
        : hargaNormal;
    return {
      harga_normal: hargaNormal,
      harga_satuan: unitPrice,
      diskon_persen: pct,
      diskon_nominal_per_unit: Math.max(0, hargaNormal - unitPrice),
      jenis_diskon: pct > 0 ? "manual_perusahaan" : "normal",
    };
  }

  // Custom manual discount (Rp/unit) — usable by both Sales and Admin
  if (
    rawManualNom !== undefined &&
    rawManualNom !== null &&
    rawManualNom !== ""
  ) {
    const nom = Math.max(0, Number(rawManualNom) || 0);
    const discPerUnit = Math.min(Math.max(0, hargaNormal - 1), nom);
    const unitPrice = Math.max(1, hargaNormal - discPerUnit);
    const pct =
      discPerUnit > 0 && hargaNormal > 0
        ? Math.round((discPerUnit / hargaNormal) * 100)
        : 0;
    return {
      harga_normal: hargaNormal,
      harga_satuan: unitPrice,
      diskon_persen: pct,
      diskon_nominal_per_unit: discPerUnit,
      jenis_diskon: discPerUnit > 0 ? "manual_nominal" : "normal",
    };
  }

  const coPct = Number(product.diskon_perusahaan_persen) || 0;
  const coNom = Number(product.diskon_perusahaan_nominal) || 0;
  const applyFixedPerPcs = options.pakai_diskon_perusahaan !== false;
  const appliedDiscUnit = applyFixedPerPcs
    ? calcProductDiscAmount(hargaNormal, coPct, coNom)
    : 0;
  const appliedPct =
    appliedDiscUnit > 0
      ? coNom > 0 && hargaNormal > 0
        ? Math.round((appliedDiscUnit / hargaNormal) * 100)
        : coPct
      : 0;
  const jenisDiskon = appliedDiscUnit > 0 ? "perusahaan" : "normal";

  const unitPrice =
    appliedDiscUnit > 0
      ? Math.max(1, hargaNormal - appliedDiscUnit)
      : hargaNormal;
  return {
    harga_normal: hargaNormal,
    harga_satuan: unitPrice,
    diskon_persen: appliedPct,
    diskon_nominal_per_unit: appliedDiscUnit,
    jenis_diskon: jenisDiskon,
  };
}

function createSeedDatabase() {
  const now = new Date();
  const fmt = (minsAgo) =>
    new Date(now.getTime() - minsAgo * 60000).toISOString();
  const defaultPassHash = hashPassword("1234");
  const badarPassHash = hashPassword("admin123");

  const stores = [
    {
      id: "store-sejahtera",
      nama: "Toko Sejahtera Jaya",
      tipe: "toko",
      alamat: "Jl. Merdeka No. 12, Bandung",
      nama_pic: "Rina Kartika",
      kontak_pic: "0812-0000-0000",
      wilayah_id: "reg-bdg",
      zona_waktu: "WIB",
      header_nota: "",
      versi: 1,
      aktif: true,
      dibuat_pada: fmt(1900),
      diperbarui_pada: fmt(1900),
    },
    {
      id: "store-makmur",
      nama: "Toko Makmur Sentosa",
      tipe: "toko",
      alamat: "Jl. Margonda Raya No. 88, Depok",
      nama_pic: "Budi Santoso",
      kontak_pic: "0813-8877-6655",
      wilayah_id: "reg-jkt",
      zona_waktu: "WIB",
      header_nota: "",
      versi: 1,
      aktif: true,
      dibuat_pada: fmt(1800),
      diperbarui_pada: fmt(1800),
    },
    {
      id: "store-lama",
      nama: "Toko Cabang Lama (Nonaktif)",
      tipe: "toko",
      alamat: "Jl. Asia Afrika No. 90, Bandung",
      nama_pic: "Dedi Kurnia",
      kontak_pic: "0815-9900-1122",
      wilayah_id: "reg-bdg",
      zona_waktu: "WIB",
      header_nota: "",
      versi: 1,
      aktif: false,
      dibuat_pada: fmt(1700),
      diperbarui_pada: fmt(600),
    },
  ];

  const products = [
    {
      id: "prod-pk",
      kode: "PK-CTHI",
      nama: "PK+ CTHI",
      satuan: "botol",
      harga_jual: 150000,
      diskon_perusahaan_persen: 0,
      diskon_perusahaan_nominal: 0,
      grosir_min_qty: 0,
      grosir_diskon_persen: 0,
      grosir_diskon_nominal: 0,
      aktif: true,
    },
    {
      id: "prod-m23-500",
      kode: "M23-500ML",
      nama: "M23 CTHI 500ml",
      satuan: "botol",
      harga_jual: 230000,
      diskon_perusahaan_persen: 0,
      diskon_perusahaan_nominal: 0,
      grosir_min_qty: 0,
      grosir_diskon_persen: 0,
      grosir_diskon_nominal: 0,
      aktif: true,
    },
    {
      id: "prod-m23-1l",
      kode: "M23-1L",
      nama: "M23 CTHI 1 Liter",
      satuan: "botol",
      harga_jual: 350000,
      diskon_perusahaan_persen: 0,
      diskon_perusahaan_nominal: 0,
      grosir_min_qty: 0,
      grosir_diskon_persen: 0,
      grosir_diskon_nominal: 0,
      aktif: true,
    },
    {
      id: "prod-fixsya-250",
      kode: "FXS-250ML",
      nama: "FIXSYA CTHI 250ml",
      satuan: "botol",
      harga_jual: 50000,
      diskon_perusahaan_persen: 0,
      diskon_perusahaan_nominal: 0,
      grosir_min_qty: 0,
      grosir_diskon_persen: 0,
      grosir_diskon_nominal: 0,
      aktif: true,
    },
    {
      id: "prod-fixsya-500",
      kode: "FXS-500ML",
      nama: "FIXSYA CTHI 500ml",
      satuan: "botol",
      harga_jual: 100000,
      diskon_perusahaan_persen: 0,
      diskon_perusahaan_nominal: 0,
      grosir_min_qty: 0,
      grosir_diskon_persen: 0,
      grosir_diskon_nominal: 0,
      aktif: true,
    },
    {
      id: "prod-potassil",
      kode: "PTS-CTHI",
      nama: "POTASSIL CTHI",
      satuan: "botol",
      harga_jual: 100000,
      diskon_perusahaan_persen: 0,
      diskon_perusahaan_nominal: 0,
      grosir_min_qty: 0,
      grosir_diskon_persen: 0,
      grosir_diskon_nominal: 0,
      aktif: true,
    },
    {
      id: "prod-kasil",
      kode: "KSL-1L",
      nama: "KASIL CTHI 1000ml",
      satuan: "botol",
      harga_jual: 50000,
      diskon_perusahaan_persen: 0,
      diskon_perusahaan_nominal: 0,
      grosir_min_qty: 0,
      grosir_diskon_persen: 0,
      grosir_diskon_nominal: 0,
      aktif: true,
    },
    {
      id: "prod-amino-plant",
      kode: "AMP-1L",
      nama: "Amino Plant CTHI 1000ml",
      satuan: "botol",
      harga_jual: 149981,
      diskon_perusahaan_persen: 0,
      diskon_perusahaan_nominal: 0,
      grosir_min_qty: 0,
      grosir_diskon_persen: 0,
      grosir_diskon_nominal: 0,
      aktif: true,
    },
    {
      id: "prod-trichoderma",
      kode: "TRD-1L",
      nama: "Trichoderma CTHI 1000ml",
      satuan: "botol",
      harga_jual: 100000,
      diskon_perusahaan_persen: 0,
      diskon_perusahaan_nominal: 0,
      grosir_min_qty: 0,
      grosir_diskon_persen: 0,
      grosir_diskon_nominal: 0,
      aktif: true,
    },
    {
      id: "prod-spp-500",
      kode: "SPP-500ML",
      nama: "SPP CTHI 500ml",
      satuan: "botol",
      harga_jual: 235000,
      diskon_perusahaan_persen: 0,
      diskon_perusahaan_nominal: 0,
      grosir_min_qty: 0,
      grosir_diskon_persen: 0,
      grosir_diskon_nominal: 0,
      aktif: true,
    },
    {
      id: "prod-spp-1l",
      kode: "SPP-1L",
      nama: "SPP CTHI 1 Liter",
      satuan: "botol",
      harga_jual: 375000,
      diskon_perusahaan_persen: 0,
      diskon_perusahaan_nominal: 0,
      grosir_min_qty: 0,
      grosir_diskon_persen: 0,
      grosir_diskon_nominal: 0,
      aktif: true,
    },
    {
      id: "prod-amino-booster",
      kode: "AMB-CTHI",
      nama: "AMINO BOOSTER CTHI",
      satuan: "jerigen",
      harga_jual: 150000,
      diskon_perusahaan_persen: 0,
      diskon_perusahaan_nominal: 0,
      grosir_min_qty: 0,
      grosir_diskon_persen: 0,
      grosir_diskon_nominal: 0,
      aktif: true,
    },
  ].map((p) => ({
    ...p,
    warna_tutup: p.warna_tutup || inferCapPresetKeyFromProduct(p) || "",
  }));

  const stocks = {};
  stores.forEach((s) => {
    stocks[s.id] = {};
    products.forEach((p) => {
      stocks[s.id][p.id] = { jumlah: 0, versi: 1, diperbarui_pada: fmt(60) };
    });
  });

  const mutations = [];

  return {
    receiptSeq: 1,
    manualReceiptSeq: 1,
    settings: {
      businessName: "CV.CLINIC TANAMAN HORTIKULTURA INDONESIA",
      businessAddress:
        "Perum Pajarakan Land Blok M, No 23, Desa Sukokerto Kec, Pajarakan, Kab, Probolinggo, 67281",
      businessPhone: "0812-0000-0000",
      footerLine1: "Terima kasih",
      footerLine2: "Simpan nota sebagai bukti",
      defaultPaperWidth: 58,
    },
    users: [
      {
        id: "20000000-0000-4000-8000-000000000005",
        nama: "Badar",
        username: "badar@gmail.com",
        email: "badar@gmail.com",
        password_hash: badarPassHash,
        peran: "admin",
        aktif: true,
        token_version: 1,
        dibuat_pada: fmt(2450),
        diperbarui_pada: fmt(2450),
      },
      {
        id: "usr-rina",
        nama: "Rina Kartika",
        username: "rina.sales",
        email: null,
        password_hash: defaultPassHash,
        peran: "user",
        aktif: true,
        token_version: 1,
        dibuat_pada: fmt(2400),
        diperbarui_pada: fmt(2400),
      },
      {
        id: "usr-budi",
        nama: "Budi Santoso",
        username: "budi.sales",
        email: null,
        password_hash: defaultPassHash,
        peran: "user",
        aktif: true,
        token_version: 1,
        dibuat_pada: fmt(2300),
        diperbarui_pada: fmt(2300),
      },
    ],
    deletedUsers: [],
    regions: [
      { id: "reg-bdg", nama: "Bandung Raya", aktif: true },
      { id: "reg-jkt", nama: "Jabodetabek", aktif: true },
    ],
    stores,
    deletedStores: [],
    products,
    stocks,
    transactions: [],
    manualSales: [],
    mutations,
    auditLogs: [],
    offlineQueue: [],
    analyticsEvents: [],
    idempotencyKeys: {},
    passwordResetTokens: [],
  };
}

class StokKuDB {
  constructor(dbPath = DEFAULT_DB_PATH) {
    this.dbPath = dbPath;
    this.data = this._load();
  }

  _load() {
    try {
      if (fs.existsSync(this.dbPath)) {
        const raw = fs.readFileSync(this.dbPath, "utf8");
        const parsed = JSON.parse(raw);
        if (
          parsed &&
          Array.isArray(parsed.stores) &&
          Array.isArray(parsed.products)
        ) {
          if (!Array.isArray(parsed.analyticsEvents))
            parsed.analyticsEvents = [];
          if (!Array.isArray(parsed.passwordResetTokens))
            parsed.passwordResetTokens = [];
          if (!Array.isArray(parsed.deletedStores)) parsed.deletedStores = [];
          if (!Array.isArray(parsed.deletedUsers)) parsed.deletedUsers = [];
          if (!Array.isArray(parsed.transactions)) parsed.transactions = [];
          if (!Array.isArray(parsed.manualSales)) parsed.manualSales = [];
          if (Array.isArray(parsed.users)) {
            parsed.users = parsed.users.map((u) => ({
              ...u,
              email: inferUserEmail(u),
            }));
          }
          const withDepositDefaults = (rec) => ({
            setoran_diterima: false,
            setoran_diterima_pada: null,
            setoran_diterima_oleh_id: null,
            setoran_diterima_oleh: null,
            catatan_setoran: "",
            ...rec,
            setoran_diterima: Boolean(rec.setoran_diterima),
            setoran_diterima_pada: rec.setoran_diterima_pada || null,
            setoran_diterima_oleh_id: rec.setoran_diterima_oleh_id || null,
            setoran_diterima_oleh: rec.setoran_diterima_oleh || null,
            catatan_setoran: String(rec.catatan_setoran || ""),
          });
          parsed.transactions = parsed.transactions.map(withDepositDefaults);
          parsed.manualSales = parsed.manualSales.map(withDepositDefaults);
          if (
            !Number.isInteger(parsed.manualReceiptSeq) ||
            parsed.manualReceiptSeq < 1
          ) {
            parsed.manualReceiptSeq = parsed.manualSales.length + 1;
          }
          parsed.products = parsed.products.map((p) => ({
            diskon_perusahaan_persen: 0,
            diskon_perusahaan_nominal: 0,
            grosir_min_qty: 0,
            grosir_diskon_persen: 0,
            grosir_diskon_nominal: 0,
            ...p,
            warna_tutup: p.warna_tutup || inferCapPresetKeyFromProduct(p) || "",
          }));
          return parsed;
        }
      }
    } catch (_) {}
    const seeded = createSeedDatabase();
    this._write(seeded);
    return seeded;
  }

  _write(payload) {
    const dir = path.dirname(this.dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmpPath = `${this.dbPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), "utf8");
    fs.renameSync(tmpPath, this.dbPath);
  }

  save() {
    this._write(this.data);
  }

  reset() {
    this.data = createSeedDatabase();
    this.save();
    return this.data;
  }

  getStock(storeId, productId) {
    return this.data.stocks[storeId]?.[productId]?.jumlah ?? 0;
  }

  getStockEntry(storeId, productId) {
    return this.data.stocks[storeId]?.[productId] || { jumlah: 0, versi: 1 };
  }

  getStoreTotalStock(storeId) {
    const map = this.data.stocks[storeId] || {};
    return Object.values(map).reduce((sum, e) => sum + (e.jumlah || 0), 0);
  }

  appendAudit({
    pengguna_id,
    pengguna,
    aksi,
    entitas,
    entitas_id = null,
    nilai_lama = null,
    nilai_baru = null,
    detail = "",
  }) {
    const now = new Date().toISOString();
    const entry = {
      id: uuid("aud"),
      pengguna_id,
      pengguna,
      aksi,
      entitas,
      entitas_id,
      nilai_lama,
      nilai_baru,
      detail,
      waktu: now,
      dibuat_pada: now,
    };
    this.data.auditLogs.unshift(entry);
    if (this.supabase?.isConnected()) {
      this.supabase.appendAudit(entry);
    }
    return entry;
  }

  getReceiptStockSnapshot(tx) {
    if (Array.isArray(tx.sisa_stok_produk) && tx.sisa_stok_produk.length) {
      return tx.sisa_stok_produk;
    }
    const storeStocks = this.data.stocks[tx.toko_id] || {};
    const map = new Map();
    Object.entries(storeStocks).forEach(([prodId, entry]) => {
      map.set(prodId, Number(entry?.jumlah) || 0);
    });

    const txTime = new Date(
      tx.disinkronkan_pada || tx.waktu_kejadian || 0,
    ).getTime();
    const mutsForStore = (this.data.mutations || [])
      .filter((m) => m.toko_id === tx.toko_id)
      .slice()
      .sort((a, b) => {
        const ta = new Date(a.dibuat_pada || a.waktu_kejadian || 0).getTime();
        const tb = new Date(b.dibuat_pada || b.waktu_kejadian || 0).getTime();
        if (tb !== ta) return tb - ta;
        if (a.produk_id === b.produk_id)
          return (Number(b.stok_sesudah) || 0) - (Number(a.stok_sesudah) || 0);
        return 0;
      });

    const ownTxMutIdx = mutsForStore.findIndex((m) => m.transaksi_id === tx.id);
    for (let i = 0; i < mutsForStore.length; i++) {
      const m = mutsForStore[i];
      const mTime = new Date(m.dibuat_pada || m.waktu_kejadian || 0).getTime();
      const isAfter =
        ownTxMutIdx >= 0
          ? i < ownTxMutIdx && m.transaksi_id !== tx.id
          : mTime > txTime && m.transaksi_id !== tx.id;
      if (!isAfter) break;
      const curVal = map.get(m.produk_id) ?? 0;
      map.set(
        m.produk_id,
        Math.max(0, curVal - (Number(m.jumlah_perubahan) || 0)),
      );
    }

    const soldMap = new Map();
    const rows = [];
    (tx.items || []).forEach((it) => {
      if (it.produk_id) {
        soldMap.set(it.produk_id, Number(it.sisa_setelah) || 0);
        map.set(it.produk_id, Number(it.sisa_setelah) || 0);
      }
      rows.push({
        produk_id: it.produk_id,
        nama_produk: it.nama_produk,
        sisa: Number(it.sisa_setelah) || 0,
      });
    });

    this.data.products
      .filter((p) => !soldMap.has(p.id) && (map.get(p.id) || 0) > 0)
      .forEach((p) => {
        rows.push({
          produk_id: p.id,
          nama_produk: p.nama,
          sisa: map.get(p.id) || 0,
        });
      });

    return rows;
  }

  formatReceipt(tx, cols = 32, isCopy = false) {
    const store =
      this.data.stores.find((s) => s.id === tx.toko_id) ||
      (this.data.deletedStores || []).find((s) => s.id === tx.toko_id);
    const cfg = this.data.settings;
    const eq = "=".repeat(cols);
    const dash = "-".repeat(cols);
    const numFmt = new Intl.NumberFormat("id-ID");
    const toAscii = (text) => String(text || "").replace(/[^\x20-\x7E]/g, "?");

    const wrap = (text, max) => {
      const clean = toAscii(text);
      if (clean.length <= max) return [clean];
      const words = clean.split(" ");
      const out = [];
      let cur = "";
      words.forEach((w) => {
        if ((cur + " " + w).trim().length <= max) {
          cur = (cur + " " + w).trim();
        } else {
          if (cur) {
            out.push(cur);
            cur = "";
          }
          if (w.length > max) {
            for (let i = 0; i < w.length; i += max) {
              const part = w.slice(i, i + max);
              if (i + max < w.length) out.push(part);
              else cur = part;
            }
          } else {
            cur = w;
          }
        }
      });
      if (cur) out.push(cur);
      return out;
    };
    const center = (txt) => {
      const c = toAscii(txt).slice(0, cols);
      return " ".repeat(Math.max(0, Math.floor((cols - c.length) / 2))) + c;
    };
    const lr = (l, r) => {
      const rs = toAscii(r).slice(0, cols - 2);
      const ls = toAscii(l).slice(0, Math.max(1, cols - rs.length - 1));
      return ls + " ".repeat(Math.max(1, cols - ls.length - rs.length)) + rs;
    };
    const tzHours =
      store?.zona_waktu === "WIT" ? 9 : store?.zona_waktu === "WITA" ? 8 : 7;
    const dt = (iso) => {
      const base = new Date(iso);
      const d = new Date(base.getTime() + tzHours * 3600000);
      const p = (n) => String(n).padStart(2, "0");
      return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
    };

    const hasCustomHeader = Boolean(
      store?.header_nota && String(store.header_nota).trim(),
    );
    const headerTitle = toAscii(
      store?.header_nota || cfg.businessName || store?.nama,
    ).toUpperCase();
    const headerAddress = hasCustomHeader
      ? store?.alamat || cfg.businessAddress
      : cfg.businessAddress || store?.alamat;
    const headerPhone = hasCustomHeader
      ? store?.kontak_pic || cfg.businessPhone
      : cfg.businessPhone || store?.kontak_pic;
    const lines = [];
    if (isCopy) lines.push(center("*** SALINAN ***"));
    lines.push(eq);
    wrap(headerTitle, cols).forEach((l) => lines.push(center(l)));
    wrap(headerAddress, cols).forEach((l) => lines.push(center(l)));
    lines.push(center("Telp " + headerPhone));
    lines.push(eq);
    const ownerName =
      tx.nama_pembeli && tx.nama_pembeli !== "Umum"
        ? tx.nama_pembeli
        : store?.nama_pic || tx.nama_pembeli || "Umum";
    const storeLabel = store?.nama || tx.toko_nama || "";
    wrap(`No     : ${tx.nomor_nota}`, cols).forEach((l) => lines.push(l));
    wrap(
      `Tanggal: ${dt(tx.waktu_kejadian)} ${store?.zona_waktu || "WIB"}`,
      cols,
    ).forEach((l) => lines.push(l));
    wrap(`Petugas: ${tx.petugas}`, cols).forEach((l) => lines.push(l));
    wrap(`Pemilik: ${ownerName}`, cols).forEach((l) => lines.push(l));
    if (storeLabel)
      wrap(`Toko   : ${storeLabel}`, cols).forEach((l) => lines.push(l));
    lines.push(dash);
    tx.items.forEach((it) => {
      const leftD = `${it.qty} x ${numFmt.format(it.harga_satuan)}`;
      const rightS = numFmt.format(it.subtotal);
      const prodName = toAscii(it.nama_produk);
      if (
        cols >= 48 &&
        prodName.length + leftD.length + rightS.length + 4 <= cols
      ) {
        lines.push(lr(`${prodName} (${leftD})`, rightS));
      } else {
        wrap(prodName, cols).forEach((w) => lines.push(w));
        lines.push(lr("  " + leftD, rightS));
      }
      const lineDisc =
        Number(it.diskon_nominal || 0) ||
        (it.harga_normal && it.harga_normal > it.harga_satuan
          ? (it.harga_normal - it.harga_satuan) * it.qty
          : 0);
      if (lineDisc > 0) {
        const tag =
          it.jenis_diskon === "grosir"
            ? "Grosir"
            : it.jenis_diskon === "perusahaan" ||
                it.jenis_diskon === "manual_perusahaan" ||
                it.jenis_diskon === "manual_nominal"
              ? "Prsh"
              : "Khusus";
        const pctStr = it.diskon_persen ? ` ${it.diskon_persen}%` : "";
        lines.push(lr(`  Disc ${tag}${pctStr}`, `-${numFmt.format(lineDisc)}`));
      }
    });
    const totalDiskon =
      Number(tx.total_diskon || 0) ||
      tx.items.reduce(
        (s, it) =>
          s +
          (Number(it.diskon_nominal || 0) ||
            (it.harga_normal && it.harga_normal > it.harga_satuan
              ? (it.harga_normal - it.harga_satuan) * it.qty
              : 0)),
        0,
      );
    lines.push(dash);
    if (totalDiskon > 0) {
      lines.push(lr("TOTAL HEMAT", "Rp " + numFmt.format(totalDiskon)));
    }
    lines.push(lr("TOTAL SETORAN", "Rp " + numFmt.format(tx.total)));
    lines.push(eq);
    lines.push(
      toAscii(
        isCopy
          ? `SISA STOK (per ${dt(tx.waktu_kejadian)})`
          : "SISA STOK PRODUK DI TOKO",
      ),
    );
    this.getReceiptStockSnapshot(tx).forEach((entry) => {
      const qtyStr = numFmt.format(entry.sisa);
      const nameMax = Math.max(8, cols - qtyStr.length - 1);
      const nameLines = wrap(entry.nama_produk, nameMax);
      nameLines.slice(0, -1).forEach((l) => lines.push(l));
      lines.push(lr(nameLines[nameLines.length - 1] || "", qtyStr));
    });
    lines.push(dash);
    lines.push(
      lr("Total stok toko", numFmt.format(tx.total_stok_toko_saat_itu)),
    );
    lines.push(dash);
    lines.push(center(cfg.footerLine1 || "Terima kasih"));
    lines.push(center(cfg.footerLine2 || "Simpan nota sebagai bukti"));
    lines.push("");
    lines.push("");
    lines.push("");
    return {
      paperWidth: cols === 48 ? 80 : 58,
      columns: cols,
      lines,
      text: lines.join("\n"),
    };
  }

  formatManualSaleReceipt(sale, cols = 32, isCopy = false) {
    const cfg = this.data.settings;
    const eq = "=".repeat(cols);
    const dash = "-".repeat(cols);
    const numFmt = new Intl.NumberFormat("id-ID");
    const toAscii = (text) => String(text || "").replace(/[^\x20-\x7E]/g, "?");

    const wrap = (text, max) => {
      const clean = toAscii(text);
      if (clean.length <= max) return [clean];
      const words = clean.split(" ");
      const out = [];
      let cur = "";
      words.forEach((w) => {
        if ((cur + " " + w).trim().length <= max) {
          cur = (cur + " " + w).trim();
        } else {
          if (cur) {
            out.push(cur);
            cur = "";
          }
          if (w.length > max) {
            for (let i = 0; i < w.length; i += max) {
              const part = w.slice(i, i + max);
              if (i + max < w.length) out.push(part);
              else cur = part;
            }
          } else {
            cur = w;
          }
        }
      });
      if (cur) out.push(cur);
      return out;
    };
    const center = (txt) => {
      const c = toAscii(txt).slice(0, cols);
      return " ".repeat(Math.max(0, Math.floor((cols - c.length) / 2))) + c;
    };
    const lr = (l, r) => {
      const rs = toAscii(r).slice(0, cols - 2);
      const ls = toAscii(l).slice(0, Math.max(1, cols - rs.length - 1));
      return ls + " ".repeat(Math.max(1, cols - ls.length - rs.length)) + rs;
    };
    const dt = (iso) => {
      const base = new Date(iso);
      const d = new Date(base.getTime() + 7 * 3600000);
      const p = (n) => String(n).padStart(2, "0");
      return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
    };

    const headerTitle = toAscii(
      cfg.businessName || "CV.CLINIC TANAMAN HORTIKULTURA INDONESIA",
    ).toUpperCase();
    const lines = [];
    if (isCopy) lines.push(center("*** SALINAN ***"));
    lines.push(eq);
    wrap(headerTitle, cols).forEach((l) => lines.push(center(l)));
    wrap(cfg.businessAddress, cols).forEach((l) => lines.push(center(l)));
    lines.push(center("Telp " + (cfg.businessPhone || "-")), eq);
    lines.push(center("NOTA PENJUALAN PETANI"));
    lines.push(dash);
    wrap(`No     : ${sale.nomor_nota}`, cols).forEach((l) => lines.push(l));
    wrap(`Tanggal: ${dt(sale.waktu_kejadian)} WIB`, cols).forEach((l) =>
      lines.push(l),
    );
    wrap(`Sales  : ${sale.petugas || "-"}`, cols).forEach((l) => lines.push(l));
    wrap(`Pembeli: ${sale.nama_pembeli || "-"}`, cols).forEach((l) =>
      lines.push(l),
    );
    wrap(`Alamat : ${sale.alamat_pembeli || "-"}`, cols).forEach((l) =>
      lines.push(l),
    );
    wrap(`Telp   : ${sale.telepon_pembeli || "-"}`, cols).forEach((l) =>
      lines.push(l),
    );
    if (sale.catatan)
      wrap(`Catatan: ${sale.catatan}`, cols).forEach((l) => lines.push(l));
    lines.push(dash);

    (sale.items || []).forEach((it) => {
      const prodName = toAscii(it.nama_produk);
      if (it.is_gratis) {
        const leftD = `${it.qty} x GRATIS`;
        if (cols >= 48 && prodName.length + leftD.length + 5 <= cols) {
          lines.push(lr(`${prodName} (${leftD})`, "0"));
        } else {
          wrap(prodName, cols).forEach((w) => lines.push(w));
          lines.push(lr("  " + leftD, "0"));
        }
        lines.push(
          lr(
            "  Bonus Gratis",
            numFmt.format(
              (Number(it.harga_normal) || 0) * (Number(it.qty) || 0),
            ),
          ),
        );
        return;
      }

      const leftD = `${it.qty} x ${numFmt.format(it.harga_satuan)}`;
      const rightS = numFmt.format(it.subtotal);
      if (
        cols >= 48 &&
        prodName.length + leftD.length + rightS.length + 4 <= cols
      ) {
        lines.push(lr(`${prodName} (${leftD})`, rightS));
      } else {
        wrap(prodName, cols).forEach((w) => lines.push(w));
        lines.push(lr("  " + leftD, rightS));
      }
      const lineDisc = Number(it.diskon_nominal || 0);
      if (lineDisc > 0) {
        const pctStr = it.diskon_persen ? ` ${it.diskon_persen}%` : "";
        lines.push(lr(`  Disc${pctStr}`, `-${numFmt.format(lineDisc)}`));
      }
    });

    lines.push(dash);
    const totalPaidDisc =
      (Number(sale.diskon_item) || 0) + (Number(sale.diskon_nota_nominal) || 0);
    const nilaiGratis = Number(sale.nilai_gratis) || 0;
    if (totalPaidDisc > 0 || nilaiGratis > 0) {
      lines.push(
        lr("SUBTOTAL NORMAL", "Rp " + numFmt.format(sale.subtotal_normal)),
      );
    }
    if ((Number(sale.diskon_item) || 0) > 0) {
      lines.push(lr("DISKON PRODUK", "-Rp " + numFmt.format(sale.diskon_item)));
    }
    if ((Number(sale.diskon_nota_nominal) || 0) > 0) {
      const notaTag =
        sale.diskon_nota_tipe === "persen" && sale.diskon_nota_nilai
          ? `DISKON NOTA ${sale.diskon_nota_nilai}%`
          : "DISKON NOTA";
      lines.push(lr(notaTag, "-Rp " + numFmt.format(sale.diskon_nota_nominal)));
    }
    if (nilaiGratis > 0) {
      lines.push(lr("BONUS GRATIS", "-Rp " + numFmt.format(nilaiGratis)));
    }
    lines.push(lr("TOTAL BAYAR", "Rp " + numFmt.format(sale.total)));
    lines.push(eq);
    lines.push(center("Penjualan Langsung (Non-Stok)"));
    lines.push(center(cfg.footerLine1 || "Terima kasih"));
    lines.push(center(cfg.footerLine2 || "Simpan nota sebagai bukti"));
    lines.push("", "", "");

    return {
      paperWidth: cols === 48 ? 80 : 58,
      columns: cols,
      lines,
      text: lines.join("\n"),
    };
  }

  formatRestockReceipt(batch, cols = 32, isCopy = false) {
    const store =
      this.data.stores.find((s) => s.id === batch.toko_id) ||
      (this.data.deletedStores || []).find((s) => s.id === batch.toko_id);
    const cfg = this.data.settings;
    const eq = "=".repeat(cols);
    const dash = "-".repeat(cols);
    const numFmt = new Intl.NumberFormat("id-ID");
    const toAscii = (text) => String(text || "").replace(/[^\x20-\x7E]/g, "?");

    const wrap = (text, max) => {
      const clean = toAscii(text);
      if (clean.length <= max) return [clean];
      const words = clean.split(" ");
      const out = [];
      let cur = "";
      words.forEach((w) => {
        if ((cur + " " + w).trim().length <= max) {
          cur = (cur + " " + w).trim();
        } else {
          if (cur) {
            out.push(cur);
            cur = "";
          }
          if (w.length > max) {
            for (let i = 0; i < w.length; i += max) {
              const part = w.slice(i, i + max);
              if (i + max < w.length) out.push(part);
              else cur = part;
            }
          } else {
            cur = w;
          }
        }
      });
      if (cur) out.push(cur);
      return out;
    };
    const center = (txt) => {
      const c = toAscii(txt).slice(0, cols);
      return " ".repeat(Math.max(0, Math.floor((cols - c.length) / 2))) + c;
    };
    const lr = (l, r) => {
      const rs = toAscii(r).slice(0, cols - 2);
      const ls = toAscii(l).slice(0, Math.max(1, cols - rs.length - 1));
      return ls + " ".repeat(Math.max(1, cols - ls.length - rs.length)) + rs;
    };
    const tzHours =
      store?.zona_waktu === "WIT" ? 9 : store?.zona_waktu === "WITA" ? 8 : 7;
    const dt = (iso) => {
      const base = new Date(iso);
      const d = new Date(base.getTime() + tzHours * 3600000);
      const p = (n) => String(n).padStart(2, "0");
      return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
    };

    const hasCustomHeader = Boolean(
      store?.header_nota && String(store.header_nota).trim(),
    );
    const headerTitle = toAscii(
      store?.header_nota || cfg.businessName || store?.nama,
    ).toUpperCase();
    const headerAddress = hasCustomHeader
      ? store?.alamat || cfg.businessAddress
      : cfg.businessAddress || store?.alamat;
    const headerPhone = hasCustomHeader
      ? store?.kontak_pic || cfg.businessPhone
      : cfg.businessPhone || store?.kontak_pic;
    const lines = [];
    if (isCopy) lines.push(center("*** SALINAN ***"));
    lines.push(eq);
    wrap(headerTitle, cols).forEach((l) => lines.push(center(l)));
    wrap(headerAddress, cols).forEach((l) => lines.push(center(l)));
    lines.push(center("Telp " + headerPhone), eq);
    lines.push(center("NOTA STOK MASUK TOKO"));
    lines.push(dash);
    wrap(`Batch  : ${batch.batch_id}`, cols).forEach((l) => lines.push(l));
    wrap(
      `Tanggal: ${dt(batch.waktu_kejadian)} ${store?.zona_waktu || "WIB"}`,
      cols,
    ).forEach((l) => lines.push(l));
    wrap(`Admin  : ${batch.pengguna || "-"}`, cols).forEach((l) =>
      lines.push(l),
    );
    wrap(`Tujuan : ${store?.nama || batch.toko_id}`, cols).forEach((l) =>
      lines.push(l),
    );
    wrap(`PIC    : ${store?.nama_pic || "-"}`, cols).forEach((l) =>
      lines.push(l),
    );
    if (batch.catatan)
      wrap(`Catatan: ${batch.catatan}`, cols).forEach((l) => lines.push(l));
    lines.push(dash);

    let totalUnits = 0;
    let totalValue = 0;
    batch.items.forEach((it) => {
      totalUnits += Number(it.qty) || 0;
      totalValue += Number(it.subtotal) || 0;
      const prodLabel = `${it.nama_produk}${it.kode ? ` (${it.kode})` : ""}`;
      const leftD = `+${numFmt.format(it.qty)} x ${numFmt.format(it.harga_netto)}`;
      const rightS = numFmt.format(it.subtotal);
      if (
        cols >= 48 &&
        prodLabel.length + leftD.length + rightS.length + 4 <= cols
      ) {
        lines.push(lr(`${prodLabel} (${leftD})`, rightS));
      } else {
        wrap(prodLabel, cols).forEach((w) => lines.push(w));
        lines.push(lr("  " + leftD, rightS));
      }
      lines.push(
        lr(
          "  Stok Toko",
          `${numFmt.format(it.stok_sebelum)} -> ${numFmt.format(it.stok_sesudah)}`,
        ),
      );
    });

    lines.push(dash);
    lines.push(lr("TOTAL UNIT MASUK", `+${numFmt.format(totalUnits)} pcs`));
    lines.push(lr("NILAI STOK MASUK", "Rp " + numFmt.format(totalValue)));
    lines.push(lr("Total stok toko", numFmt.format(batch.total_toko)));
    lines.push(eq);
    lines.push(center("Bukti kirim stok baru ke toko"));
    lines.push(center("Simpan sebagai arsip toko"));
    lines.push("", "", "");

    return {
      paperWidth: cols === 48 ? 80 : 58,
      columns: cols,
      lines,
      text: lines.join("\n"),
    };
  }
}

module.exports = {
  StokKuDB,
  hashPassword,
  verifyPassword,
  validateCredentialForRole,
  uuid,
  normalizePhone,
  normalizeStoreName,
  validateAndNormalizePhone,
  normalizeEmail,
  validateAndNormalizeEmail,
  inferUserEmail,
  normalizeProductDiscounts,
  normalizeCapColorInput,
  inferCapPresetKeyFromProduct,
  resolveCapPresetByProduct,
  calculateProductLinePricing,
  createSeedDatabase,
};
