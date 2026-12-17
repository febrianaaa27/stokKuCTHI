/* ==========================================================================
   StokKu Landing Page — Interactive Frontend Logic
   100% Client-Side Simulation faithful to prd.md
   ========================================================================== */

(function () {
  "use strict";

  // --------------------------------------------------------------------------
  // 1. i18n Dictionary (Indonesian default per PRD + English switch)
  // --------------------------------------------------------------------------
  const I18N = {
    id: {
      skip_link: "Langsung ke konten utama",
      brand_sub: "Android POS & Kontrol Stok",
      nav_demo: "Simulasi Nota",
      nav_rbac: "Kontrol Akses",
      nav_offline: "Mode Offline",
      nav_features: "Fitur F1–F5",
      nav_roadmap: "Roadmap",
      nav_cta: "Ajukan Pilot",
      hero_pill: "Android 8.0+ · Bluetooth 58mm/80mm · Offline-First",
      hero_title: "Satu sumber kebenaran stok untuk semua toko mitra.",
      hero_lead:
        "Pantau stok puluhan toko mitra secara real-time, kunci penambahan stok khusus Admin, catat penjualan lapangan, dan cetak nota termal lengkap dengan <strong>sisa stok terkini</strong> dalam kurang dari 5 detik.",
      hero_cta_primary: "Uji Simulasi Nota & Stok",
      hero_cta_secondary: "Lihat Matriks RBAC",
      metric_print: "Cetak nota Bluetooth hingga 10 produk",
      metric_sync: "Sinkronisasi stok lintas perangkat",
      metric_rbac: "Staf dilarang tambah stok di server (403)",
      hero_badge_store: "TOKO AKTIF",
      hero_pos_role: "Petugas: Rina (User)",
      stock_left: "Sisa",
      hero_total_label: "Total Pembayaran",
      hero_simulate_btn: "Simulasi Jual +1",
      hero_guard_note:
        "Tombol +Restock disembunyikan & ditolak server untuk akun User",
      prob_kicker: "MASALAH LAPANGAN & SOLUSI",
      prob_title: "Mengganti catatan manual yang rentan selisih dan manipulasi",
      prob_1_pain: "Masalah: Siapa pun bisa ubah angka stok",
      prob_1_title: "Kunci Penambahan Stok di Server",
      prob_1_desc:
        "Hanya Admin yang boleh input stok masuk ke toko terdaftar. Staf lapangan hanya mengurangi stok lewat transaksi keluar atau penjualan, dengan validasi atomik di server.",
      prob_2_pain: "Masalah: Selisih toko sulit dilacak",
      prob_2_title: "Log Mutasi Append-Only & Audit",
      prob_2_desc:
        "Setiap perubahan stok (<code>MASUK</code>, <code>KELUAR</code>, <code>JUAL</code>) mencatat pelaku, waktu, stok sebelum-sesudah, dan alasan — tanpa fitur edit atau hapus, bahkan untuk Admin.",
      prob_3_pain: "Masalah: Nota terpisah & sinyal toko lemah",
      prob_3_title: "Nota Termal Sisa Stok + Mode Offline",
      prob_3_desc:
        "Pembeli menerima nota Bluetooth 58mm/80mm berisi rincian transaksi dan sisa stok terkini. Saat sinyal hilang, antrean lokal tetap mencatat penjualan dan mencetak struk.",
      lab_kicker: "SIMULASI INTERAKTIF F3 · F4 · F5",
      lab_title: "Uji alur penjualan, validasi stok & pemformat nota termal",
      lab_subtitle:
        "Satu modul pemformat menghasilkan pratinjau layar dan perintah ESC/POS secara identik. Ubah jumlah produk, ganti lebar kertas 58mm vs 80mm, atau aktifkan penanda <code>SALINAN</code>.",
      lab_reset: "Reset Simulasi",
      lab_store_label: "Lokasi Stok Sumber",
      lab_buyer_label: "Nama Pembeli (opsional)",
      lab_buyer_placeholder: "Kosongkan untuk cetak 'Umum'",
      lab_catalog_title: "Daftar Produk Toko",
      lab_total_store_stock: "Total stok lokasi:",
      lab_save_btn: "Simpan Transaksi & Buat Nota",
      lab_log_title:
        "Log Mutasi Stok Terkini (<code>mutasi_stok</code> · Append-Only)",
      badge_immutable: "Tidak bisa diedit/dihapus",
      lab_copy_toggle: "Cetak Ulang (SALINAN)",
      lab_fault_toggle: "Simulasi Printer Terputus",
      fault_title: "Printer tidak terhubung",
      fault_desc:
        "Transaksi tetap aman tersimpan. Sambungkan kembali printer Bluetooth default atau pilih perangkat lain.",
      fault_retry: "Coba Lagi",
      fault_switch: "Pilih Printer Lain",
      lab_print_btn: "Simulasi Cetak Nota (< 5 dtk)",
      rbac_kicker: "BAGIAN 2 · KONTROL AKSES SERVER-SIDE (RBAC)",
      rbac_title:
        "Bukan sekadar menyembunyikan tombol — hak akses ditegakkan di server",
      rbac_subtitle:
        "Setiap request memeriksa peran dari token JWT. Percobaan akun User memanggil endpoint Admin langsung dibalas <code>403 Forbidden</code> dan dicatat permanen di <code>log_audit</code>.",
      role_admin: "Mode Admin",
      role_user: "Mode User (Staf/Sales)",
      th_function: "Fungsi Sistem",
      th_test: "Uji Endpoint",
      audit_console_title: "Simulasi Respon Server & <code>log_audit</code>",
      audit_immutable: "Append-Only",
      audit_default_msg:
        'Klik tombol "Uji" di samping fungsi tabel untuk melihat bagaimana server menegakkan hak akses token Admin vs User.',
      rbac_rules_title: "Aturan Penegakan Wajib:",
      rbac_rule_1:
        "Satu akun memiliki tepat satu peran; ubah peran hanya oleh Admin.",
      rbac_rule_2:
        "Minimal satu Admin aktif harus ada; Admin terakhir tak bisa dinonaktifkan.",
      rbac_rule_3:
        "Menonaktifkan User langsung mencabut refresh token dan mengakhiri sesi.",
      flows_title: "Tiga Alur Kerja Kritis & Titik Validasi",
      flows_sub: "Sesuai Bagian 4 PRD",
      flow_1_title: "Restock oleh Admin",
      flow_1_desc:
        "Wajib online agar stok pusat tidak bercabang. Semua baris produk disimpan secara atomik atau ditolak seluruhnya; idempoten via UUID batch.",
      flow_1_res: "Hasil: entri MASUK per produk",
      flow_2_title: "Update Stok Keluar di Toko",
      flow_2_desc:
        "Validasi <code>stok &gt;= jumlah</code> berjalan instan di HP lalu diulang secara atomik bersyarat di server agar dua petugas bersamaan tidak membuat stok negatif.",
      flow_2_res: "Hasil: entri KELUAR + nama petugas",
      flow_3_title: "Penjualan & Cetak Nota",
      flow_3_desc:
        "Stok dikurangi saat transaksi disimpan sebelum proses cetak dimulai. Jika printer Bluetooth gagal, transaksi tetap aman dan dapat dicetak ulang.",
      flow_3_res: "Hasil: entri JUAL + nomor nota unik",
      off_kicker: "BAGIAN 6 · KETAHANAN OFFLINE & KEAMANAN DATA",
      off_title: "Sinyal lemah di toko tak menghentikan penjualan",
      off_lead:
        "Salinan stok lokal disimpan terenkripsi dengan <strong>SQLCipher</strong> dan kunci di <strong>Android Keystore</strong>. Penjualan, stok keluar, dan cetak nota Bluetooth tetap berjalan normal — dan otomatis tersinkronisasi saat internet kembali.",
      nfr_1_t: "Antrean Offline Cerdas",
      nfr_1_d:
        "Menampung hingga 500 transaksi atau 7 hari dengan UUID & kode perangkat agar nomor nota tidak bentrok.",
      nfr_2_t: "Tanpa Stok Negatif",
      nfr_2_d:
        "Jika stok server sudah terpakai perangkat lain, transaksi ditandai <em>Konflik Stok</em> dan masuk daftar <em>Perlu Tindakan</em> untuk Admin.",
      nfr_3_t: "Push WebSocket + Fallback",
      nfr_3_d:
        "Update antar perangkat ≤ 5 detik via WebSocket, otomatis beralih ke polling 30 detik bila koneksi terputus.",
      nfr_4_t: "Keamanan Sesi & Hash",
      nfr_4_d:
        "TLS 1.2+, password Argon2/Bcrypt, batas 5x gagal login / 15 menit, serta pembaruan token sesi otomatis.",
      sim_queue_label: "ANTREAN SINKRONISASI PERANGKAT A07",
      sim_sync_now: "Sambung & Sinkronkan",
      sim_reset_queue: "Ulangi Skenario",
      sim_offline_allowed:
        "Bisa Offline: Lihat stok, Stok keluar, Penjualan, Cetak Bluetooth.",
      sim_online_only:
        "Wajib Online: Restock Admin, Kelola toko & master produk.",
      feat_kicker: "BAGIAN 3 & 7 · SPESIFIKASI MVP & MODEL DATA",
      feat_title: "Lima fitur terfokus dengan integritas relasional penuh",
      f1_title: "Manajemen Toko & Wilayah",
      f1_desc:
        "Tambah, edit, nonaktifkan, dan aktifkan kembali toko mitra terdaftar. Nama toko unik per wilayah, kontak PIC ternormalisasi, plus cek versi data saat dua Admin mengedit bersamaan.",
      f2_title: "Manajemen Stok Masuk",
      f2_desc:
        "Restock banyak produk sekaligus dalam satu transaksi atomik ke toko terdaftar. Dilengkapi ringkasan konfirmasi, pencegahan salah ketik kuantitas >100.000, dan idempotensi UUID.",
      f3_title: "Cek Stok & Stok Keluar",
      f3_desc:
        "Cari produk berdasarkan nama atau kode SKU, lihat penanda stok 0, dan catat stok keluar dengan penolakan instan bila melebihi sisa stok saat ini.",
      f4_title: "Penjualan ke Individu",
      f4_desc:
        "Hitung subtotal otomatis, gabungkan produk duplikat, simpan harga satuan permanen di baris transaksi, dan simpan draf keranjang lokal hingga 24 jam bila aplikasi tertutup.",
      f5_title: "Cetak Nota Termal & Cetak Ulang Terkontrol",
      f5_desc:
        "Mendukung printer SPP (RFCOMM), pemformatan rata-kanan rupiah tanpa kata terpotong, penggantian karakter non-ASCII, tombol Cetak Uji, serta penanda <code>*** SALINAN ***</code> dengan timestamp stok historis saat dicetak ulang.",
      spec_perf_title: "Target Performa & Kapasitas Awal",
      spec_p1_k: "Buka daftar toko (cache lokal)",
      spec_p1_v: "&lt; 1 detik",
      spec_p2_k: "Muat stok toko (hingga 500 produk)",
      spec_p2_v: "&lt; 2 dtk online / &lt; 1 dtk cache",
      spec_p3_k: "Simpan transaksi jaringan 3G",
      spec_p3_v: "&lt; 2 detik",
      spec_p4_k: "Kapasitas awal &amp; uptime server",
      spec_p4_v: "200 toko · 2.000 produk · 99,5%",
      spec_p5_k: "Target perangkat &amp; ergonomi lapangan",
      spec_schema_title: "7 Entitas Inti Relasional (PostgreSQL + UUID)",
      sch_1: "admin / user · sesi dicabut instan",
      sch_2: "toko terdaftar · zona waktu",
      sch_3: "SKU unik · harga bulat rupiah",
      sch_4: "CHECK jumlah ≥ 0 · kolom versi",
      sch_5: "salinan harga historis · nomor nota",
      sch_6: "append-only · masuk / keluar / jual",
      sch_7: "append-only · nilai lama &amp; baru JSON",
      road_kicker: "BAGIAN 8 · PRIORITAS PENGEMBANGAN & TARGET KEBERHASILAN",
      road_title: "Rilis bertahap mulai dari MVP teruji di 3–5 toko pilot",
      mvp_title: "Fondasi Kontrol & Transaksi Lapangan",
      mvp_1: "Login & RBAC server-side (Admin vs User)",
      mvp_2: "Manajemen toko & wilayah (F1)",
      mvp_3: "Master produk, harga & stok masuk atomik (F2)",
      mvp_4: "Stok real-time & stok keluar tervalidasi (F3)",
      mvp_5: "Penjualan individu & cetak nota 58/80mm (F4–F5)",
      mvp_6: "Mode offline, antrean konflik & log append-only",
      p2_title: "Rekonsiliasi & Otomasi Operasional",
      p2_1: "Koreksi stok & stock opname resmi oleh Admin",
      p2_2: "Pembatalan (void) & retur transaksi lintas hari",
      p2_3: "Ekspor laporan penjualan & stok (CSV / PDF)",
      p2_4: "Notifikasi stok minimum & transfer antartoko",
      p2_5: "Logo bitmap nota, printer BLE, scan barcode & impor CSV",
      p3_title: "Pembayaran Digital & Multi-Platform",
      p3_1: "Integrasi pembayaran digital (QRIS) & multi-metode",
      p3_2: "Aplikasi iOS (bergantung dukungan printer Bluetooth)",
      p3_3: "Kebijakan retensi data log minimal 2 tahun",
      kpi_1: "Akurasi stok sistem vs fisik saat opname bulanan",
      kpi_2: "Toko aktif bertransaksi dalam 60 hari pasca rilis",
      kpi_3: "Median catat penjualan 3 produk sampai simpan",
      kpi_4: "Transaksi offline tersinkron dalam 5 menit saat online",
      pilot_kicker: "PILOT IMPLEMENTASI (3–5 TOKO)",
      pilot_title: "Siap mengunci baseline akurasi stok di toko mitra Anda?",
      pilot_desc:
        "Berdasarkan panduan PRD StokKu, peluncuran dimulai dengan uji coba di 3–5 toko bersama perangkat printer termal 58mm/80mm yang dipakai tim lapangan untuk memverifikasi metrik akurasi sebelum skala penuh ke 200 toko.",
      open_q_title: "Hal yang dikonfirmasi sebelum desain final:",
      open_q_1:
        "Model printer termal Bluetooth & lebar kertas utama (58mm / 80mm)",
      open_q_2: "Cakupan lihat stok User (semua toko aktif vs toko penugasan)",
      open_q_3: "Kebutuhan kolom uang diterima & kembalian pada nota tunai",
      form_title: "Buat Ringkasan Rencana Pilot",
      form_company: "Nama Usaha / Distributor",
      form_stores: "Jumlah Toko Pilot",
      form_paper: "Lebar Kertas Nota",
      form_contact: "Kontak PIC / WhatsApp",
      form_submit: "Hasilkan Checklist Kesiapan Pilot",
      footer_sub:
        "Disusun dari PRD StokKu — Aplikasi Manajemen Stok dan Penjualan (8 Des 2026)",
    },
    en: {
      skip_link: "Skip to main content",
      brand_sub: "Android POS & Stock Control",
      nav_demo: "Receipt Lab",
      nav_rbac: "Access Control",
      nav_offline: "Offline Mode",
      nav_features: "Features F1–F5",
      nav_roadmap: "Roadmap",
      nav_cta: "Start Pilot",
      hero_pill: "Android 8.0+ · Bluetooth 58mm/80mm · Offline-First",
      hero_title: "One source of stock truth across every partner store.",
      hero_lead:
        "Track multi-store inventory in real time, lock restocking to Admins only, record field sales, and print thermal receipts with <strong>live remaining stock</strong> in under 5 seconds.",
      hero_cta_primary: "Try Receipt & Stock Lab",
      hero_cta_secondary: "Inspect RBAC Matrix",
      metric_print: "Bluetooth thermal print for up to 10 items",
      metric_sync: "Cross-device stock synchronization",
      metric_rbac: "Staff blocked from adding stock on server (403)",
      hero_badge_store: "ACTIVE STORE",
      hero_pos_role: "Cashier: Rina (User)",
      stock_left: "Left",
      hero_total_label: "Total Payment",
      hero_simulate_btn: "Simulate Sale +1",
      hero_guard_note:
        "+Restock button hidden & blocked server-side for User accounts",
      prob_kicker: "FIELD CHALLENGES & SOLUTION",
      prob_title:
        "Replacing manual logs prone to shrinkage and unrecorded edits",
      prob_1_pain: "Pain: Anyone can alter stock figures",
      prob_1_title: "Server-Enforced Restock Lock",
      prob_1_desc:
        "Only Admins can add stock into registered stores. Field staff can only deduct stock through stock-out or sales transactions validated atomically on the server.",
      prob_2_pain: "Pain: Discrepancies are hard to trace",
      prob_2_title: "Append-Only Mutation & Audit Logs",
      prob_2_desc:
        "Every stock movement (<code>MASUK</code>, <code>KELUAR</code>, <code>JUAL</code>) records actor, timestamp, before-after counts, and reason — with zero edit or delete capabilities, even for Admins.",
      prob_3_pain: "Pain: Receipts lack stock & poor store signal",
      prob_3_title: "Stock-Aware Receipts + Offline Queue",
      prob_3_desc:
        "Buyers receive 58mm/80mm Bluetooth receipts displaying live remaining stock. When signal drops, encrypted local storage records sales and keeps thermal printing working.",
      lab_kicker: "INTERACTIVE DEMO F3 · F4 · F5",
      lab_title: "Test sales validation, stock deduction & thermal formatting",
      lab_subtitle:
        "One shared formatter generates both screen preview and ESC/POS output identically. Adjust item quantities, switch 58mm vs 80mm paper width, or toggle <code>SALINAN</code> reprint mode.",
      lab_reset: "Reset Demo",
      lab_store_label: "Source Stock Location",
      lab_buyer_label: "Buyer Name (optional)",
      lab_buyer_placeholder: "Leave blank to print 'Umum'",
      lab_catalog_title: "Store Product Catalog",
      lab_total_store_stock: "Total location stock:",
      lab_save_btn: "Save Sale & Generate Receipt",
      lab_log_title:
        "Live Stock Mutations (<code>mutasi_stok</code> · Append-Only)",
      badge_immutable: "Immutable / No Delete",
      lab_copy_toggle: "Reprint Mode (SALINAN)",
      lab_fault_toggle: "Simulate Printer Disconnected",
      fault_title: "Printer disconnected",
      fault_desc:
        "Your transaction remains safely saved. Reconnect the default Bluetooth printer or pick another paired device.",
      fault_retry: "Retry Print",
      fault_switch: "Switch Printer",
      lab_print_btn: "Simulate Print (< 5 sec)",
      rbac_kicker: "SECTION 2 · SERVER-SIDE ACCESS CONTROL (RBAC)",
      rbac_title:
        "Beyond hiding UI buttons — permissions enforced on the server",
      rbac_subtitle:
        "Every API call verifies the role from the JWT token. Attempts by User staff to invoke Admin endpoints receive <code>403 Forbidden</code> and are permanently written to <code>log_audit</code>.",
      role_admin: "Admin Mode",
      role_user: "User Mode (Staff/Sales)",
      th_function: "System Function",
      th_test: "Test Endpoint",
      audit_console_title: "Live Server Response & <code>log_audit</code>",
      audit_immutable: "Append-Only",
      audit_default_msg:
        'Click any "Test" button in the matrix to see how the server enforces Admin vs User token permissions.',
      rbac_rules_title: "Mandatory Enforcement Rules:",
      rbac_rule_1:
        "Each account holds exactly one role; role changes require Admin.",
      rbac_rule_2:
        "At least one active Admin must always remain; last Admin cannot be deactivated.",
      rbac_rule_3:
        "Deactivating a User immediately revokes refresh tokens and ends active sessions.",
      flows_title: "Three Critical User Flows & Validation Gates",
      flows_sub: "Per PRD Section 4",
      flow_1_title: "Admin Restock",
      flow_1_desc:
        "Requires online connection to prevent central stock divergence. All line items commit atomically or roll back together; idempotent via batch UUID.",
      flow_1_res: "Result: MASUK entry per product",
      flow_2_title: "Store Stock-Out Update",
      flow_2_desc:
        "Validates <code>stock &gt;= qty</code> locally for instant feedback, then atomically re-validates on server so concurrent staff never cause negative stock.",
      flow_2_res: "Result: KELUAR entry + staff name",
      flow_3_title: "Individual Sale & Receipt Print",
      flow_3_desc:
        "Stock deducts upon saving before printing starts. If the Bluetooth printer fails, the transaction stays intact and can be reprinted anytime.",
      flow_3_res: "Result: JUAL entry + unique invoice no.",
      off_kicker: "SECTION 6 · OFFLINE RESILIENCE & DATA SECURITY",
      off_title: "Weak store signal never halts field sales",
      off_lead:
        "Local stock snapshots are encrypted using <strong>SQLCipher</strong> with keys in <strong>Android Keystore</strong>. Sales, stock-out, and Bluetooth printing run offline and sync automatically once connected.",
      nfr_1_t: "Smart Offline Queue",
      nfr_1_d:
        "Holds up to 500 transactions or 7 days with UUIDs and device codes so offline invoice numbers never collide.",
      nfr_2_t: "Zero Negative Stock",
      nfr_2_d:
        "If server stock was depleted by another device, the item is flagged <em>Konflik Stok</em> under <em>Perlu Tindakan</em> for Admin reconciliation.",
      nfr_3_t: "WebSocket Push + Fallback",
      nfr_3_d:
        "Cross-device updates within ≤ 5 seconds via WebSocket, automatically falling back to 30-second polling.",
      nfr_4_t: "Session & Hash Hardening",
      nfr_4_d:
        "TLS 1.2+, Argon2/Bcrypt hashing, 5-attempt / 15-min login rate limit, and 10-min auto screen lock.",
      sim_queue_label: "DEVICE A07 SYNC QUEUE",
      sim_sync_now: "Reconnect & Sync",
      sim_reset_queue: "Reset Scenario",
      sim_offline_allowed:
        "Allowed Offline: View stock, Stock-out, Sales, Bluetooth print.",
      sim_online_only:
        "Online Only: Admin restock, Manage stores & product catalog.",
      feat_kicker: "SECTIONS 3 & 7 · MVP CAPABILITIES & DATA MODEL",
      feat_title: "Five focused modules backed by relational integrity",
      f1_title: "Store & Region Management",
      f1_desc:
        "Create, edit, deactivate, and reactivate registered partner stores. Enforces unique store names per region, normalized PIC contacts, and optimistic version checks.",
      f2_title: "Inbound Stock (Restock)",
      f2_desc:
        "Batch restock multiple products atomically into a registered store. Includes confirmation summary, >100,000 typo safeguard, and UUID idempotency.",
      f3_title: "Stock Check & Stock-Out",
      f3_desc:
        "Search products by name or SKU code, highlight zero-stock items, and record stock-out with instant rejection when exceeding current availability.",
      f4_title: "Sales to Individuals",
      f4_desc:
        "Auto-calculates subtotals, merges duplicate line items, freezes historical unit prices on receipt lines, and preserves local cart drafts for 24 hours.",
      f5_title: "Thermal Printing & Controlled Reprints",
      f5_desc:
        "Supports SPP (RFCOMM) printers, word-boundary wrapping without split words, non-ASCII fallback, Test Print button, and <code>*** SALINAN ***</code> stamp with historical stock time.",
      spec_perf_title: "Performance Targets & Initial Capacity",
      spec_p1_k: "Open store list (local cache)",
      spec_p1_v: "&lt; 1 second",
      spec_p2_k: "Load store stock (up to 500 items)",
      spec_p2_v: "&lt; 2s online / &lt; 1s cache",
      spec_p3_k: "Save sale on 3G network",
      spec_p3_v: "&lt; 2 seconds",
      spec_p4_k: "Initial capacity &amp; server uptime",
      spec_p4_v: "200 stores · 2,000 products · 99.5%",
      spec_p5_k: "Device target &amp; field ergonomics",
      spec_schema_title: "7 Relational Core Tables (PostgreSQL + UUID)",
      sch_1: "admin / user · instant session revocation",
      sch_2: "partner stores · timezone",
      sch_3: "unique SKU · integer Rupiah price",
      sch_4: "CHECK qty ≥ 0 · version column",
      sch_5: "frozen unit price copy · invoice no.",
      sch_6: "append-only · masuk / keluar / jual",
      sch_7: "append-only · old &amp; new JSON values",
      road_kicker: "SECTION 8 · DEVELOPMENT PRIORITY & SUCCESS KPIs",
      road_title: "Phased rollout starting with a 3–5 store field pilot",
      mvp_title: "Core Access Control & Field Transactions",
      mvp_1: "Login & server-side RBAC (Admin vs User)",
      mvp_2: "Store & region management (F1)",
      mvp_3: "Product master, pricing & atomic restock (F2)",
      mvp_4: "Real-time stock view & validated stock-out (F3)",
      mvp_5: "Individual sales & 58/80mm thermal receipts (F4–F5)",
      mvp_6: "Offline queue, conflict flags & append-only logs",
      p2_title: "Reconciliation & Operational Automation",
      p2_1: "Official Admin stock adjustments & stock opname",
      p2_2: "Cross-day transaction void & returns",
      p2_3: "Sales & inventory report export (CSV / PDF)",
      p2_4: "Low-stock alerts & inter-store stock transfers",
      p2_5: "Bitmap receipt logo, BLE printers, barcode scan & CSV import",
      p3_title: "Digital Payments & Multi-Platform",
      p3_1: "Digital payment integration (QRIS) & payment methods",
      p3_2: "iOS app (subject to Bluetooth printer support)",
      p3_3: "Minimum 2-year transaction & log retention policy",
      kpi_1: "System vs physical stock accuracy during monthly opname",
      kpi_2: "Active stores recording transactions within 60 days of launch",
      kpi_3: "Median time to record and save a 3-item sale",
      kpi_4: "Offline transactions synced within 5 minutes of reconnecting",
      pilot_kicker: "PILOT ROLLOUT (3–5 STORES)",
      pilot_title:
        "Ready to baseline stock accuracy across your partner stores?",
      pilot_desc:
        "Following the StokKu PRD rollout plan, launch begins with a 3–5 store pilot using your field team's 58mm/80mm thermal printers to lock accuracy benchmarks before scaling to 200 stores.",
      open_q_title: "Pre-final design confirmation checklist:",
      open_q_1:
        "Field thermal printer models & primary paper width (58mm / 80mm)",
      open_q_2:
        "User stock visibility scope (all active stores vs assigned stores)",
      open_q_3: "Whether cash receipts need cash-received & change lines",
      form_title: "Generate Pilot Readiness Summary",
      form_company: "Business / Distributor Name",
      form_stores: "Number of Pilot Stores",
      form_paper: "Receipt Paper Width",
      form_contact: "PIC Contact / WhatsApp",
      form_submit: "Generate Pilot Readiness Checklist",
      footer_sub:
        "Built from PRD StokKu — Stock & Sales Management App (Dec 8, 2026)",
    },
  };

  // --------------------------------------------------------------------------
  // 2. Shared Thermal Receipt Formatter (PRD Section 5.1, 5.3, 5.4)
  // --------------------------------------------------------------------------
  function formatRupiahNumber(val) {
    return new Intl.NumberFormat("id-ID", {
      maximumFractionDigits: 0,
    }).format(Math.round(val));
  }

  function sanitizeAscii(str) {
    // PRD 5.2: Replace non-ASCII characters with '?' so CP437 output never corrupts
    return String(str).replace(/[^\x20-\x7E]/g, "?");
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function centerLine(text, width) {
    const clean = sanitizeAscii(text).trim();
    if (clean.length >= width) return clean.slice(0, width);
    const padLeft = Math.floor((width - clean.length) / 2);
    return " ".repeat(padLeft) + clean;
  }

  function lrLine(left, right, width) {
    const l = sanitizeAscii(left);
    const r = sanitizeAscii(right);
    const gap = width - l.length - r.length;
    if (gap >= 1) {
      return l + " ".repeat(gap) + r;
    }
    const maxL = Math.max(1, width - r.length - 1);
    return l.slice(0, maxL) + " " + r;
  }

  function wrapWords(text, width) {
    const clean = sanitizeAscii(text).trim();
    if (!clean) return [""];
    const words = clean.split(/\s+/);
    const lines = [];
    let current = "";
    for (const word of words) {
      if (!current) {
        current = word.length > width ? word.slice(0, width) : word;
      } else if (current.length + 1 + word.length <= width) {
        current += " " + word;
      } else {
        lines.push(current);
        current = word.length > width ? word.slice(0, width) : word;
      }
    }
    if (current) lines.push(current);
    return lines;
  }

  function formatThermalReceipt(tx, widthCols, isCopy) {
    const eqLine = "=".repeat(widthCols);
    const dashLine = "-".repeat(widthCols);
    const lines = [];

    if (isCopy) {
      lines.push(centerLine("*** SALINAN ***", widthCols));
    }

    lines.push(eqLine);
    lines.push(centerLine(tx.storeHeader, widthCols));
    for (const addrLine of wrapWords(tx.storeAddress, widthCols)) {
      lines.push(centerLine(addrLine, widthCols));
    }
    lines.push(centerLine(tx.storePhone, widthCols));
    lines.push(eqLine);

    lines.push(sanitizeAscii("No     : " + tx.invoiceNo).slice(0, widthCols));
    lines.push(sanitizeAscii("Tanggal: " + tx.timestamp).slice(0, widthCols));
    lines.push(sanitizeAscii("Petugas: " + tx.staff).slice(0, widthCols));
    lines.push(
      sanitizeAscii("Pembeli: " + (tx.buyer.trim() || "Umum")).slice(
        0,
        widthCols,
      ),
    );
    lines.push(dashLine);

    for (const item of tx.items) {
      const qtyPrice = `${item.qty} x ${formatRupiahNumber(item.price)}`;
      const subStr = formatRupiahNumber(item.qty * item.price);

      if (widthCols >= 48) {
        // 80mm layout: product + qty x price + subtotal can fit cleanly
        const leftPart = `${item.name} (${qtyPrice})`;
        if (leftPart.length + 1 + subStr.length <= widthCols) {
          lines.push(lrLine(leftPart, subStr, widthCols));
        } else {
          for (const w of wrapWords(item.name, widthCols)) lines.push(w);
          lines.push(lrLine("  " + qtyPrice, subStr, widthCols));
        }
      } else {
        // 58mm (32 col) layout matching Section 5.4 mockup
        for (const w of wrapWords(item.name, widthCols)) lines.push(w);
        lines.push(lrLine("  " + qtyPrice, subStr, widthCols));
      }
    }

    lines.push(dashLine);
    lines.push(
      lrLine("TOTAL BAYAR", "Rp " + formatRupiahNumber(tx.total), widthCols),
    );
    lines.push(eqLine);
    lines.push("SISA STOK TERKINI");
    if (isCopy) {
      lines.push(sanitizeAscii(`Stok per ${tx.timestamp}`).slice(0, widthCols));
    }

    for (const item of tx.items) {
      const remLabel = sanitizeAscii(item.name).slice(0, widthCols - 6);
      lines.push(lrLine(remLabel, String(item.stockAfter), widthCols));
    }
    lines.push(
      lrLine(
        "Total stok toko",
        formatRupiahNumber(tx.storeTotalAfter),
        widthCols,
      ),
    );
    lines.push(dashLine);
    lines.push(centerLine("Terima kasih", widthCols));
    lines.push(centerLine("Simpan nota sebagai bukti", widthCols));

    return lines.join("\n");
  }

  // --------------------------------------------------------------------------
  // 3. Hero Live Preview State
  // --------------------------------------------------------------------------
  const heroState = {
    seq: 12,
    stocks: { pk: 48, m23: 31, fixsya: 12 },
    storeTotal: 1240,
  };

  const heroReceiptPre = document.getElementById("heroReceiptPre");
  const heroThermalPaper = document.getElementById("heroThermalPaper");
  const heroConnLabel = document.getElementById("heroConnLabel");
  const heroReceiptNo = document.getElementById("heroReceiptNo");
  const heroDemoSaleBtn = document.getElementById("heroDemoSaleBtn");

  function renderHero() {
    const seqStr = String(heroState.seq).padStart(4, "0");
    const inv = `INV-20261208-A07-${seqStr}`;
    heroReceiptNo.textContent = inv;

    document.querySelector('[data-hero-stock="pk"]').textContent =
      heroState.stocks.pk;
    document.querySelector('[data-hero-stock="m23"]').textContent =
      heroState.stocks.m23;
    document.querySelector('[data-hero-stock="fixsya"]').textContent =
      heroState.stocks.fixsya;

    const tx = {
      storeHeader: "CV.CLINIC TANAMAN HORTIKULTURA INDONESIA",
      storeAddress:
        "Perum Pajarakan Land Blok M, No 23, Desa Sukokerto Kec, Pajarakan, Kab, Probolinggo, 67281",
      storePhone: "Telp 0812-0000-0000",
      invoiceNo: inv,
      timestamp: "08/12/2026 14:32",
      staff: "Rina",
      buyer: "Umum",
      items: [
        {
          name: "PK+ CTHI",
          qty: 2,
          price: 150000,
          stockAfter: heroState.stocks.pk,
        },
        {
          name: "M23 CTHI 500ml",
          qty: 1,
          price: 230000,
          stockAfter: heroState.stocks.m23,
        },
        {
          name: "FIXSYA CTHI 250ml",
          qty: 3,
          price: 50000,
          stockAfter: heroState.stocks.fixsya,
        },
      ],
      total: 680000,
      storeTotalAfter: heroState.storeTotal,
    };

    heroReceiptPre.textContent = formatThermalReceipt(tx, 32, false);
  }

  heroDemoSaleBtn.addEventListener("click", () => {
    if (heroState.stocks.pk <= 40) {
      // Reset hero mini-loop gracefully after a few clicks
      heroState.stocks = { pk: 48, m23: 31, fixsya: 12 };
      heroState.storeTotal = 1240;
      heroState.seq = 12;
    } else {
      heroState.stocks.pk -= 1;
      heroState.storeTotal -= 1;
      heroState.seq += 1;
    }
    heroThermalPaper.classList.remove("is-printing");
    void heroThermalPaper.offsetWidth;
    heroThermalPaper.classList.add("is-printing");
    renderHero();
  });

  // --------------------------------------------------------------------------
  // 4. Interactive Demo Lab (F3 / F4 / F5)
  // --------------------------------------------------------------------------
  function getInitialStores() {
    return {
      sejahtera: {
        name: "TOKO SEJAHTERA JAYA",
        address: "Jl. Merdeka No. 12, Bandung",
        phone: "Telp 0812-0000-0000",
        tz: "WIB",
        otherStockCount: 1149,
        products: [
          {
            id: "p1",
            sku: "PK-CTHI",
            name: "PK+ CTHI",
            price: 150000,
            stock: 48,
          },
          {
            id: "p2",
            sku: "M23-500ML",
            name: "M23 CTHI 500ml",
            price: 230000,
            stock: 31,
          },
          {
            id: "p3",
            sku: "FXS-250ML",
            name: "FIXSYA CTHI 250ml",
            price: 50000,
            stock: 12,
          },
          {
            id: "p4",
            sku: "PTS-CTHI",
            name: "POTASSIL CTHI",
            price: 100000,
            stock: 0,
          },
        ],
      },
      mekar: {
        name: "TOKO MEKAR SARI",
        address: "Jl. Jend. Amir Machmud 88, Cimahi",
        phone: "Telp 0813-2200-1144",
        tz: "WIB",
        otherStockCount: 640,
        products: [
          {
            id: "p1",
            sku: "PK-CTHI",
            name: "PK+ CTHI",
            price: 150000,
            stock: 22,
          },
          {
            id: "p2",
            sku: "M23-500ML",
            name: "M23 CTHI 500ml",
            price: 230000,
            stock: 19,
          },
          {
            id: "p3",
            sku: "FXS-250ML",
            name: "FIXSYA CTHI 250ml",
            price: 50000,
            stock: 25,
          },
          {
            id: "p4",
            sku: "PTS-CTHI",
            name: "POTASSIL CTHI",
            price: 100000,
            stock: 14,
          },
        ],
      },
    };
  }

  function getDefaultSavedReceipt() {
    return {
      storeHeader: "CV.CLINIC TANAMAN HORTIKULTURA INDONESIA",
      storeAddress:
        "Perum Pajarakan Land Blok M, No 23, Desa Sukokerto Kec, Pajarakan, Kab, Probolinggo, 67281",
      storePhone: "Telp 0812-0000-0000",
      invoiceNo: "INV-20261208-A07-0012",
      timestamp: "08/12/2026 14:32",
      staff: "Rina",
      buyer: "Umum",
      items: [
        { name: "PK+ CTHI", qty: 2, price: 150000, stockAfter: 48 },
        { name: "M23 CTHI 500ml", qty: 1, price: 230000, stockAfter: 31 },
        { name: "FIXSYA CTHI 250ml", qty: 3, price: 50000, stockAfter: 12 },
      ],
      total: 680000,
      storeTotalAfter: 1240,
    };
  }

  const state = {
    lang: "id",
    stores: getInitialStores(),
    activeStoreKey: "sejahtera",
    cart: { p1: 1, p2: 1, p3: 0, p4: 0 },
    seq: 13,
    paperCols: 32,
    isCopy: false,
    printerFault: false,
    savedReceipt: getDefaultSavedReceipt(),
    mutations: [
      {
        type: "JUAL",
        desc: "PK+ CTHI (-2), M23 500ml (-1), FIXSYA 250ml (-3)",
        meta: "Rina · 14:32 · INV-0012",
      },
      {
        type: "MASUK",
        desc: "Restock Toko Sejahtera Jaya (+50 PK+, +32 M23 500ml)",
        meta: "Admin Budi · 09:10 · Atomik",
      },
    ],
    activeRole: "admin",
    auditLogs: [
      {
        denied: false,
        title: "restock.simpan · Admin Budi",
        detail: "200 OK · Batch #b94a · +50 PK+ CTHI",
      },
      {
        denied: true,
        title: "akses.ditolak · User Rina -> POST /restock",
        detail: "403 Forbidden · Token peran 'user' ditolak server",
      },
    ],
  };

  const labStoreSelect = document.getElementById("labStoreSelect");
  const labBuyerInput = document.getElementById("labBuyerInput");
  const labProductList = document.getElementById("labProductList");
  const labStoreTotalStock = document.getElementById("labStoreTotalStock");
  const labErrorBanner = document.getElementById("labErrorBanner");
  const labCartMeta = document.getElementById("labCartMeta");
  const labCartTotal = document.getElementById("labCartTotal");
  const labSaveTxBtn = document.getElementById("labSaveTxBtn");
  const labMutationRows = document.getElementById("labMutationRows");
  const labReceiptPre = document.getElementById("labReceiptPre");
  const labThermalPaper = document.getElementById("labThermalPaper");
  const labCopyToggle = document.getElementById("labCopyToggle");
  const labPrinterFaultToggle = document.getElementById(
    "labPrinterFaultToggle",
  );
  const printerFaultBox = document.getElementById("printerFaultBox");
  const printerStatusDot = document.getElementById("printerStatusDot");
  const printerStatusText = document.getElementById("printerStatusText");
  const escposMeta = document.getElementById("escposMeta");
  const triggerPrintBtn = document.getElementById("triggerPrintBtn");
  const retryPrintBtn = document.getElementById("retryPrintBtn");
  const switchPrinterBtn = document.getElementById("switchPrinterBtn");
  const resetLabBtn = document.getElementById("resetLabBtn");

  function computeStoreTotal(store) {
    const productSum = store.products.reduce((acc, p) => acc + p.stock, 0);
    return store.otherStockCount + productSum;
  }

  function showLabError(msg) {
    if (!msg) {
      labErrorBanner.hidden = true;
      labErrorBanner.textContent = "";
    } else {
      labErrorBanner.hidden = false;
      labErrorBanner.textContent = msg;
    }
  }

  function renderLab() {
    const store = state.stores[state.activeStoreKey];
    labStoreTotalStock.textContent = formatRupiahNumber(
      computeStoreTotal(store),
    );

    labProductList.innerHTML = "";
    let totalQty = 0;
    let totalItems = 0;
    let totalAmount = 0;
    let hasOverLimit = false;

    store.products.forEach((prod) => {
      const qty = state.cart[prod.id] || 0;
      const exceeds = qty > prod.stock;
      if (exceeds) hasOverLimit = true;
      if (qty > 0) {
        totalItems += 1;
        totalQty += qty;
        totalAmount += qty * prod.price;
      }

      const row = document.createElement("div");
      row.className = "lab-product-row";
      if (exceeds) row.classList.add("has-error");
      if (prod.stock === 0) row.classList.add("is-empty");

      const stockLabel =
        prod.stock === 0
          ? state.lang === "en"
            ? "Stock: 0 (Empty)"
            : "Stok: 0 (Habis)"
          : `${state.lang === "en" ? "Stock" : "Sisa"}: ${prod.stock}`;

      row.innerHTML = `
        <div class="prod-info">
          <strong>${prod.name}</strong>
          <div class="prod-meta">
            <span class="mono-num">${prod.sku}</span>
            <span>Rp ${formatRupiahNumber(prod.price)}</span>
            <span class="stock-tag ${prod.stock === 0 ? "is-zero" : ""}">${stockLabel}</span>
          </div>
        </div>
        <div class="stepper" role="group" aria-label="Jumlah ${prod.name}">
          <button type="button" data-action="dec" data-id="${prod.id}" ${qty <= 0 ? "disabled" : ""} aria-label="Kurangi ${prod.name}">−</button>
          <span>${qty}</span>
          <button type="button" data-action="inc" data-id="${prod.id}" aria-label="Tambah ${prod.name}">+</button>
        </div>
        <div class="row-subtotal">Rp ${formatRupiahNumber(qty * prod.price)}</div>
      `;

      labProductList.appendChild(row);
    });

    const unitWord = state.lang === "en" ? "units" : "unit";
    labCartMeta.textContent = `${totalItems} item · ${totalQty} ${unitWord}`;
    labCartTotal.textContent = "Rp " + formatRupiahNumber(totalAmount);

    labSaveTxBtn.disabled = totalQty === 0 || hasOverLimit;
    if (hasOverLimit) {
      showLabError(
        state.lang === "en"
          ? "One or more items exceed remaining stock. Adjust quantity to continue."
          : "Kuantitas melebihi sisa stok saat ini. Kurangi jumlah untuk menyimpan.",
      );
    }

    // Render mutation rows
    labMutationRows.innerHTML = "";
    state.mutations.slice(0, 5).forEach((m) => {
      const div = document.createElement("div");
      div.className = "mut-row";
      div.innerHTML = `
        <div>
          <span class="mut-type ${m.type === "MASUK" ? "is-masuk" : "is-jual"}">${m.type}</span>
          <span> ${m.desc}</span>
        </div>
        <span>${m.meta}</span>
      `;
      labMutationRows.appendChild(div);
    });

    renderReceiptInspector();
  }

  function renderReceiptInspector() {
    labReceiptPre.textContent = formatThermalReceipt(
      state.savedReceipt,
      state.paperCols,
      state.isCopy,
    );
    const colText =
      state.paperCols === 32
        ? "32 kol · 58mm (384 dot)"
        : "48 kol · 80mm (576 dot)";
    escposMeta.textContent = `${colText} · ESC @ / ESC a / ESC E · 3 feed`;

    printerFaultBox.hidden = !state.printerFault;
    if (state.printerFault) {
      printerStatusDot.className = "status-indicator is-error";
      printerStatusText.textContent =
        state.lang === "en"
          ? "Bluetooth SPP error · Printer not connected"
          : "Bluetooth SPP terputus · Printer tidak merespon";
    } else {
      printerStatusDot.className = "status-indicator is-ready";
      printerStatusText.textContent =
        state.lang === "en"
          ? "Bluetooth Classic SPP ready · 203 dpi · ASCII/CP437"
          : "Bluetooth Classic SPP siap · 203 dpi · ASCII/CP437";
    }
  }

  labProductList.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    const id = btn.dataset.id;
    const action = btn.dataset.action;
    const store = state.stores[state.activeStoreKey];
    const prod = store.products.find((p) => p.id === id);
    if (!prod) return;

    const current = state.cart[id] || 0;
    if (action === "inc") {
      if (current + 1 > prod.stock) {
        showLabError(
          state.lang === "en"
            ? `Remaining stock is ${prod.stock} for ${prod.name} (F3-AC5 validation).`
            : `Stok tersisa ${prod.stock} untuk ${prod.name} (validasi F3-AC5).`,
        );
        return;
      }
      state.cart[id] = current + 1;
      showLabError("");
    } else if (action === "dec" && current > 0) {
      state.cart[id] = current - 1;
      showLabError("");
    }
    renderLab();
  });

  labStoreSelect.addEventListener("change", () => {
    state.activeStoreKey = labStoreSelect.value;
    showLabError("");
    renderLab();
  });

  labSaveTxBtn.addEventListener("click", () => {
    const store = state.stores[state.activeStoreKey];
    const chosen = store.products.filter((p) => (state.cart[p.id] || 0) > 0);
    if (chosen.length === 0) return;

    // Atomic check
    for (const p of chosen) {
      if (state.cart[p.id] > p.stock) {
        showLabError(`Stok tersisa ${p.stock} untuk ${p.name}`);
        renderLab();
        return;
      }
    }

    // Deduct stock atomically
    let total = 0;
    const receiptItems = [];
    const mutSummaries = [];

    for (const p of chosen) {
      const qty = state.cart[p.id];
      p.stock -= qty;
      total += qty * p.price;
      receiptItems.push({
        name: p.name,
        qty,
        price: p.price,
        stockAfter: p.stock,
      });
      mutSummaries.push(`${p.name} (-${qty})`);
      state.cart[p.id] = 0;
    }

    const now = new Date();
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    const invNo = `INV-20261208-A07-${String(state.seq).padStart(4, "0")}`;
    state.seq += 1;

    state.savedReceipt = {
      storeHeader: store.name,
      storeAddress: store.address,
      storePhone: store.phone,
      invoiceNo: invNo,
      timestamp: `08/12/2026 ${hh}:${mm}`,
      staff: "Rina",
      buyer: labBuyerInput.value.trim() || "Umum",
      items: receiptItems,
      total,
      storeTotalAfter: computeStoreTotal(store),
    };

    state.mutations.unshift({
      type: "JUAL",
      desc: mutSummaries.join(", "),
      meta: `Rina · ${hh}:${mm} · ${invNo.slice(-8)}`,
    });

    showLabError("");
    triggerReceiptFeedAnimation();
    renderLab();
  });

  document.querySelectorAll(".paper-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document
        .querySelectorAll(".paper-btn")
        .forEach((b) => b.classList.remove("is-active"));
      btn.classList.add("is-active");
      state.paperCols = Number(btn.dataset.paper);
      renderReceiptInspector();
    });
  });

  labCopyToggle.addEventListener("change", () => {
    state.isCopy = labCopyToggle.checked;
    renderReceiptInspector();
  });

  labPrinterFaultToggle.addEventListener("change", () => {
    state.printerFault = labPrinterFaultToggle.checked;
    renderReceiptInspector();
  });

  function triggerReceiptFeedAnimation() {
    labThermalPaper.classList.remove("is-printing");
    void labThermalPaper.offsetWidth;
    labThermalPaper.classList.add("is-printing");
  }

  function simulatePrintSequence() {
    if (state.printerFault) {
      printerFaultBox.hidden = false;
      printerStatusDot.className = "status-indicator is-error";
      printerStatusText.textContent =
        state.lang === "en"
          ? "Print halted: Bluetooth printer not responding (tx still saved)"
          : "Gagal cetak: printer tidak merespon (transaksi tetap aman tersimpan)";
      return;
    }

    triggerPrintBtn.disabled = true;
    printerStatusDot.className = "status-indicator is-busy";
    printerStatusText.textContent =
      state.lang === "en"
        ? "Connecting RFCOMM SPP -> sending 512B chunks..."
        : "Menghubungkan RFCOMM SPP -> mengirim potongan 512 byte...";

    setTimeout(() => {
      triggerReceiptFeedAnimation();
      printerStatusDot.className = "status-indicator is-ready";
      printerStatusText.textContent =
        state.lang === "en"
          ? "Printed in 1.4s (< 5s SLA) · Ready"
          : "Nota keluar dalam 1,4 detik (< 5 dtk) · Siap";
      triggerPrintBtn.disabled = false;
    }, 550);
  }

  triggerPrintBtn.addEventListener("click", simulatePrintSequence);

  retryPrintBtn.addEventListener("click", () => {
    state.printerFault = false;
    labPrinterFaultToggle.checked = false;
    renderReceiptInspector();
    simulatePrintSequence();
  });

  switchPrinterBtn.addEventListener("click", () => {
    state.printerFault = false;
    labPrinterFaultToggle.checked = false;
    renderReceiptInspector();
    printerStatusText.textContent =
      state.lang === "en"
        ? "Switched to paired printer: RPP02N-Thermal (58/80mm)"
        : "Beralih ke printer terpasang: RPP02N-Thermal (SPP)";
  });

  resetLabBtn.addEventListener("click", () => {
    state.stores = getInitialStores();
    state.activeStoreKey = "sejahtera";
    labStoreSelect.value = "sejahtera";
    labBuyerInput.value = "";
    state.cart = { p1: 1, p2: 1, p3: 0, p4: 0 };
    state.seq = 13;
    state.isCopy = false;
    labCopyToggle.checked = false;
    state.printerFault = false;
    labPrinterFaultToggle.checked = false;
    state.savedReceipt = getDefaultSavedReceipt();
    showLabError("");
    renderLab();
  });

  // --------------------------------------------------------------------------
  // 5. RBAC Interactive Matrix & Audit Log Simulator (Section 2)
  // --------------------------------------------------------------------------
  const RBAC_MATRIX = [
    {
      id: "users",
      nameId: "Kelola akun User (buat, nonaktifkan, reset)",
      nameEn: "Manage User accounts (create, deactivate, reset)",
      noteId: "Nonaktif langsung mencabut refresh token",
      noteEn: "Deactivation immediately revokes refresh token",
      admin: true,
      user: false,
      endpoint: "POST /api/users/deactivate",
    },
    {
      id: "stores",
      nameId: "Tambah, edit & nonaktifkan toko",
      nameEn: "Create, edit & deactivate partner stores",
      noteId: "Toko nonaktif disembunyikan dari User",
      noteEn: "Inactive stores hidden from User list",
      admin: true,
      user: false,
      endpoint: "POST /api/stores",
    },
    {
      id: "products",
      nameId: "Kelola master produk & atur harga jual",
      nameEn: "Manage master products & selling prices",
      noteId: "Satu harga jual per produk di MVP",
      noteEn: "Single selling price per product in MVP",
      admin: true,
      user: false,
      endpoint: "PATCH /api/products/price",
    },
    {
      id: "restock",
      nameId: "Input stok masuk (restock ke toko)",
      nameEn: "Add inbound stock (restock store)",
      noteId: "Wajib online · ditolak server untuk User",
      noteEn: "Online only · rejected server-side for User",
      admin: true,
      user: false,
      endpoint: "POST /api/restock",
    },
    {
      id: "stockout",
      nameId: "Catat stok keluar di toko",
      nameEn: "Record store stock-out",
      noteId: "Tidak boleh melebihi sisa stok (stok >= qty)",
      noteEn: "Cannot exceed available stock (stock >= qty)",
      admin: true,
      user: true,
      endpoint: "POST /api/stock-out",
    },
    {
      id: "sale",
      nameId: "Catat penjualan ke individu & cetak nota",
      nameEn: "Record individual sale & print receipt",
      noteId: "Cetak ulang ditandai *** SALINAN ***",
      noteEn: "Reprints stamped with *** SALINAN ***",
      admin: true,
      user: true,
      endpoint: "POST /api/sales",
    },
    {
      id: "audit",
      nameId: "Lihat log stok masuk & log mutasi lengkap",
      nameEn: "View inbound logs & full mutation audit trail",
      noteId: "Bersifat append-only (tanpa edit/hapus)",
      noteEn: "Append-only (no update or delete)",
      admin: true,
      user: false,
      endpoint: "GET /api/audit-logs",
    },
  ];

  const rbacTableBody = document.getElementById("rbacTableBody");
  const activeRoleBadge = document.getElementById("activeRoleBadge");
  const endpointResponseBox = document.getElementById("endpointResponseBox");
  const endpointResponseText = document.getElementById("endpointResponseText");
  const auditStreamList = document.getElementById("auditStreamList");

  function renderRbac() {
    activeRoleBadge.textContent = `ROLE TOKEN: ${state.activeRole}`;
    rbacTableBody.innerHTML = "";

    RBAC_MATRIX.forEach((row) => {
      const tr = document.createElement("tr");
      const name = state.lang === "en" ? row.nameEn : row.nameId;
      const note = state.lang === "en" ? row.noteEn : row.noteId;
      const yesLabel = state.lang === "en" ? "Yes" : "Ya";
      const noLabel = state.lang === "en" ? "No" : "Tidak";
      const testLabel = state.lang === "en" ? "Test" : "Uji";

      tr.innerHTML = `
        <td>
          <strong>${name}</strong>
          <span class="rbac-fn-note">${note}</span>
        </td>
        <td><span class="perm-pill ${row.admin ? "is-yes" : "is-no"}">${row.admin ? yesLabel : noLabel}</span></td>
        <td><span class="perm-pill ${row.user ? "is-yes" : "is-no"}">${row.user ? yesLabel : noLabel}</span></td>
        <td><button type="button" class="test-endpoint-btn" data-rbac-id="${row.id}">${testLabel}</button></td>
      `;
      rbacTableBody.appendChild(tr);
    });

    auditStreamList.innerHTML = "";
    state.auditLogs.slice(0, 4).forEach((entry) => {
      const div = document.createElement("div");
      div.className = "audit-entry" + (entry.denied ? " is-denied" : "");
      div.innerHTML = `<strong>${entry.title}</strong><small>${entry.detail}</small>`;
      auditStreamList.appendChild(div);
    });
  }

  document.querySelectorAll(".role-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document
        .querySelectorAll(".role-btn")
        .forEach((b) => b.classList.remove("is-active"));
      btn.classList.add("is-active");
      state.activeRole = btn.dataset.role;
      renderRbac();
    });
  });

  rbacTableBody.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-rbac-id]");
    if (!btn) return;
    const item = RBAC_MATRIX.find((r) => r.id === btn.dataset.rbacId);
    if (!item) return;

    const allowed = state.activeRole === "admin" ? item.admin : item.user;
    const badgeEl = endpointResponseBox.querySelector(".http-code");

    if (allowed) {
      badgeEl.className = "http-code is-200";
      badgeEl.textContent = "200 OK";
      endpointResponseText.textContent =
        state.lang === "en"
          ? `Server verified token role '${state.activeRole}' for ${item.endpoint}. Operation committed atomically.`
          : `Server memverifikasi token peran '${state.activeRole}' untuk ${item.endpoint}. Operasi diproses atomik.`;
      state.auditLogs.unshift({
        denied: false,
        title: `${item.id}.eksekusi · ${state.activeRole}`,
        detail: `200 OK · ${item.endpoint}`,
      });
    } else {
      badgeEl.className = "http-code is-403";
      badgeEl.textContent = "403 Forbidden";
      endpointResponseText.textContent =
        state.lang === "en"
          ? `Access denied by server: User token cannot call ${item.endpoint}. Incident appended to log_audit.`
          : `Akses ditolak server: token peran 'user' tidak boleh memanggil ${item.endpoint}. Percobaan dicatat ke log_audit.`;
      state.auditLogs.unshift({
        denied: true,
        title: `akses.ditolak · user -> ${item.endpoint}`,
        detail: "403 Forbidden · Dicatat ke log_audit (append-only)",
      });
    }

    renderRbac();
  });

  // --------------------------------------------------------------------------
  // 6. Pilot Checklist Form (Section 8.1 & 8.4)
  // --------------------------------------------------------------------------
  const pilotForm = document.getElementById("pilotForm");
  const pilotResult = document.getElementById("pilotResult");

  pilotForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const company = document.getElementById("pilotCompany").value.trim();
    const stores = Number(document.getElementById("pilotStores").value);
    const paper = document.getElementById("pilotPaper").value;
    const rawPhone = document.getElementById("pilotPhone").value.trim();

    // Normalize phone per F1 edge case
    const normalizedPhone = rawPhone.replace(/[^\d+]/g, "");

    if (!company || !stores || stores < 1 || normalizedPhone.length < 9) {
      pilotResult.hidden = false;
      pilotResult.classList.add("is-error");
      pilotResult.textContent =
        state.lang === "en"
          ? "Please provide a valid distributor name, store count (1–200), and PIC phone number."
          : "Mohon isi nama usaha, jumlah toko (1–200), dan nomor kontak PIC yang valid.";
      return;
    }

    const safeCompany = escapeHtml(company);
    const safePaper = escapeHtml(paper);
    const safePhone = escapeHtml(normalizedPhone);

    pilotResult.hidden = false;
    pilotResult.classList.remove("is-error");
    pilotResult.innerHTML =
      state.lang === "en"
        ? `<strong>Pilot Plan Ready — ${safeCompany}</strong><br/>
           Scope: <b>${stores} stores</b> · Paper spec: <b>${safePaper}</b> · PIC: <code>${safePhone}</code>.<br/>
           Next step per PRD Section 8.1: run Test Print on field Bluetooth printers and baseline ≥98% stock opname accuracy.`
        : `<strong>Ringkasan Pilot Siap — ${safeCompany}</strong><br/>
           Cakupan: <b>${stores} toko</b> · Lebar kertas: <b>${safePaper}</b> · Kontak PIC ternormalisasi: <code>${safePhone}</code>.<br/>
           Langkah berikutnya sesuai Bagian 8.1 PRD: jalankan Cetak Uji pada printer Bluetooth lapangan dan kunci baseline akurasi opname ≥ 98%.`;
  });

  // --------------------------------------------------------------------------
  // 8. Language Switcher & Mobile Nav Drawer
  // --------------------------------------------------------------------------
  function applyLanguage(lang) {
    state.lang = lang;
    document.documentElement.lang = lang;
    const dict = I18N[lang];
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const key = el.dataset.i18n;
      if (dict[key]) {
        el.innerHTML = dict[key];
      }
    });
    if (dict.lab_buyer_placeholder) {
      labBuyerInput.placeholder = dict.lab_buyer_placeholder;
    }

    document.querySelectorAll(".lang-btn").forEach((b) => {
      b.classList.toggle("is-active", b.dataset.lang === lang);
    });

    // Update dynamic widgets in active language
    heroConnLabel.textContent =
      lang === "en" ? "Online · Push 2s" : "Online · Push 2 dtk";

    renderHero();
    renderLab();
    renderRbac();
  }

  document.querySelectorAll(".lang-btn").forEach((btn) => {
    btn.addEventListener("click", () => applyLanguage(btn.dataset.lang));
  });

  const mobileMenuBtn = document.getElementById("mobileMenuBtn");
  const mobileNavDrawer = document.getElementById("mobileNavDrawer");

  mobileMenuBtn.addEventListener("click", () => {
    const isHidden = mobileNavDrawer.hidden;
    mobileNavDrawer.hidden = !isHidden;
    mobileMenuBtn.setAttribute("aria-expanded", String(isHidden));
  });

  mobileNavDrawer.querySelectorAll("a").forEach((link) => {
    link.addEventListener("click", () => {
      mobileNavDrawer.hidden = true;
      mobileMenuBtn.setAttribute("aria-expanded", "false");
    });
  });

  // --------------------------------------------------------------------------
  // Initial Render
  // --------------------------------------------------------------------------
  applyLanguage("id");
})();
