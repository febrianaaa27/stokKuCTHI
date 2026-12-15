PRD StokKu - Aplikasi Manajemen Stok dan
Penjualan
Dec 8, 2026 · rafi
StokKu adalah aplikasi Android untuk memantau stok di banyak toko mitra, mencatat stok
keluar dan penjualan ke individu, serta mencetak nota termal yang memuat sisa stok
terkini. Kontrol akses menjadi inti produk: hanya Admin yang boleh menambah stok,
sedangkan staf lapangan hanya mengurangi stok lewat transaksi.
1. Ringkasan Eksekutif & Tujuan Produk
Masalah. Stok tersebar di banyak toko dan gudang pusat. Pencatatan manual membuat
selisih stok sulit dilacak, dan siapa pun bisa mengubah angka stok tanpa jejak.
Tujuan produk.
Satu sumber kebenaran untuk stok per toko dan gudang pusat, selalu terbaru.
Setiap perubahan stok tercatat di log mutasi: siapa, kapan, berapa, alasannya.
Penambahan stok hanya bisa dilakukan Admin; staf tidak bisa mengubah stok di luar
transaksi keluar atau penjualan.
Nota termal tercetak langsung dari ponsel dalam kurang dari 5 detik, lengkap dengan
sisa stok.
Tetap bisa dipakai di toko dengan sinyal lemah (mode offline).
Ruang lingkup MVP. Manajemen toko, stok masuk (Admin), stok keluar di toko, penjualan
ke individu, cetak nota Bluetooth 58mm/80mm, log mutasi, login berbasis peran.
Di luar lingkup MVP. Pembayaran digital, integrasi akuntansi, retur dan pembatalan
transaksi lintas hari, transfer stok antartoko, laporan lanjutan, aplikasi iOS.
Asumsi yang dipakai dokumen ini (konfirmasi sebelum desain final):
Item Asumsi Alasan
Nama
aplikasi
StokKu Contoh dari brief; mudah diganti
Platform Android (native atau crossplatform)
Dukungan Bluetooth Classic ke
printer termal paling andal di
Android; Web Bluetooth di iOS
terbatas
1 / 23
2. Matriks Hak Akses (RBAC)
Admin memegang seluruh pengelolaan data master dan satu-satunya hak menambah
stok. User hanya bisa mengurangi stok melalui stok keluar dan penjualan. Hak akses
ditegakkan di server (bukan hanya menyembunyikan tombol di aplikasi).
Item Asumsi Alasan
Pembayaran Dicatat sebagai tunai; tanpa
integrasi payment gateway
Brief tidak menyebut pembayaran
digital
Harga Satu harga jual per produk, dapat
diubah Admin
Menyederhanakan MVP
Gudang
pusat
Diperlakukan sebagai lokasi stok
bertipe "Gudang"
Admin dapat input stok ke toko
maupun gudang
Fungsi Admin User
(Staf/Sales)
Catatan
Login dan ganti password sendiri Ya Ya
Kelola akun User (buat,
nonaktifkan, reset password)
Ya Tidak
Tambah toko baru Ya Tidak
Edit dan nonaktifkan toko Ya Tidak
Lihat daftar toko aktif Ya Ya Toko nonaktif
disembunyikan dari User
Kelola master produk (tambah,
edit, nonaktifkan, atur harga)
Ya Tidak
Lihat stok per toko dan gudang Ya Ya
Input stok masuk
(restock/alokasi)
Ya Tidak Hanya Admin; ditolak
server untuk User
Koreksi stok manual (stock
opname)
Ya Tidak Wajib alasan; tercatat di
log (Fase 2)
Catat stok keluar di toko Ya Ya Tidak boleh melebihi sisa
stok
Catat penjualan ke individu Ya Ya Stok berkurang otomatis
2 / 23
Aturan penegakan.
Satu akun memiliki tepat satu peran; perubahan peran hanya oleh Admin.
Setiap request ke server memeriksa peran dari token, bukan dari parameter yang
dikirim aplikasi.
Percobaan User memanggil fungsi khusus Admin dibalas 403 dan dicatat di log audit.
Minimal satu Admin aktif harus selalu ada; Admin terakhir tidak bisa dinonaktifkan.
3. Spesifikasi Fitur & User Stories
Lima fitur utama di bawah ini masing-masing memuat user story, acceptance criteria (AC),
ringkasan alur, dan edge cases. Alur lengkap tiga skenario utama ada di bagian 4.
F1. Manajemen Toko (khusus Admin)
User story. Sebagai Admin, saya ingin menambah, mengubah, dan menonaktifkan toko
mitra agar daftar toko yang dilihat staf selalu akurat.
Acceptance criteria.
F1-AC1: Form tambah toko berisi nama toko (wajib), alamat (wajib), nama PIC (wajib),
nomor kontak PIC (wajib, format telepon valid), kategori/wilayah (wajib, pilih dari
daftar yang dikelola Admin).
F1-AC2: Nama toko harus unik dalam satu wilayah; duplikat ditolak dengan pesan jelas.
F1-AC3: Toko baru langsung muncul di daftar toko User tanpa menunggu proses
manual, dengan stok awal 0 untuk semua produk.
F1-AC4: Admin dapat mengedit semua field toko; perubahan tercatat di log audit
(siapa, kapan, nilai lama dan baru).
Fungsi Admin User
(Staf/Sales)
Catatan
Cetak dan cetak ulang nota Ya Ya Cetak ulang diberi tanda
SALINAN
Lihat riwayat transaksi Semua Hanya milik
sendiri
Lihat log stok masuk Ya Tidak
Lihat log mutasi stok lengkap Ya Tidak
Atur profil usaha dan header nota Ya Tidak
3 / 23
F1-AC5: Menonaktifkan toko menyembunyikannya dari daftar User dan menutup
transaksi baru di toko itu; riwayat dan stok tetap tersimpan.
F1-AC6: Toko nonaktif dapat diaktifkan kembali oleh Admin.
F1-AC7: Daftar toko dapat dicari berdasarkan nama dan disaring berdasarkan wilayah
dan status.
Alur ringkas. Admin buka menu Toko, ketuk Tambah, isi form, Simpan, toko muncul di
daftar. Edit dan nonaktifkan lewat detail toko.
Edge cases.
Menonaktifkan toko yang masih memiliki stok: sistem menampilkan peringatan berisi
total stok tersisa dan meminta konfirmasi; stok tidak dihapus.
Dua Admin mengedit toko yang sama: perubahan terakhir menang, tetapi aplikasi
memberi tahu bila data berubah sejak dibuka (cek versi data).
Nomor kontak berformat tidak lazim (kode negara, spasi): dinormalisasi sebelum
disimpan.
Wilayah dihapus saat masih dipakai toko: tidak boleh; hanya bisa dinonaktifkan.
F2. Manajemen Stok Masuk (khusus Admin)
User story. Sebagai Admin, saya ingin menambah stok ke toko tertentu atau ke gudang
pusat dan melihat riwayatnya agar stok bertambah hanya lewat jalur yang terkontrol dan
bisa diaudit.
Acceptance criteria.
F2-AC1: Form restock berisi lokasi tujuan (toko atau gudang, wajib), tanggal (default
hari ini), daftar produk dengan kuantitas (bilangan bulat > 0), dan catatan (opsional,
maks 200 karakter).
F2-AC2: Satu restock dapat memuat banyak produk sekaligus; semua baris disimpan
atau tidak sama sekali (atomik).
F2-AC3: Setelah disimpan, stok lokasi tujuan bertambah sebesar kuantitas dan satu
entri muncul di log mutasi bertipe MASUK untuk tiap produk.
F2-AC4: Riwayat stok masuk menampilkan tanggal dan jam, lokasi, produk, jumlah,
nama Admin penginput, dan catatan; dapat difilter berdasarkan tanggal, lokasi, dan
produk.
F2-AC5: Entri riwayat tidak dapat diedit atau dihapus. Kesalahan input dikoreksi
dengan entri koreksi baru (Fase 2) yang tercatat sebagai entri tersendiri.
F2-AC6: Fitur dan menu stok masuk tidak tampil untuk User, dan endpoint-nya
menolak token User (403).
4 / 23
F2-AC7: Sebelum menyimpan, aplikasi menampilkan ringkasan (lokasi, produk, jumlah)
untuk dikonfirmasi.
Alur ringkas. Admin pilih Stok Masuk, pilih lokasi, tambah baris produk dan jumlah, tinjau
ringkasan, Simpan, stok bertambah dan masuk riwayat.
Edge cases.
Kuantitas 0, negatif, atau desimal: ditolak di form dan di server.
Tap Simpan dua kali atau koneksi putus saat menyimpan: setiap restock membawa ID
unik dari klien sehingga pengiriman ulang tidak menggandakan stok (idempotensi).
Produk yang dinonaktifkan: tidak bisa dipilih untuk restock baru.
Lokasi tujuan dinonaktifkan di tengah pengisian: simpan ditolak dengan pesan jelas.
Kuantitas sangat besar (di atas batas wajar, misalnya 100.000): meminta konfirmasi
tambahan untuk mencegah salah ketik.
F3. Cek Stok & Update Stok Keluar di Toko (User dan Admin)
User story. Sebagai staf lapangan, saya ingin melihat sisa stok di tiap toko dan mencatat
stok yang keluar agar angka stok selalu sesuai kondisi di lapangan.
Acceptance criteria.
F3-AC1: Daftar toko menampilkan nama, wilayah, dan ringkasan total stok; dapat dicari
dan difilter per wilayah.
F3-AC2: Detail toko menampilkan daftar produk dengan sisa stok, dapat dicari
berdasarkan nama atau kode produk; produk stok 0 diberi penanda.
F3-AC3: Angka stok mencerminkan perubahan terbaru dari perangkat lain dalam
maksimal 5 detik saat online; saat offline aplikasi menampilkan penanda "data terakhir
diperbarui pukul ...".
F3-AC4: Form stok keluar berisi toko (terisi dari konteks), produk, kuantitas (bilangan
bulat > 0), jenis keluar (Pengambilan/Penjualan di toko), dan catatan opsional.
F3-AC5: Sistem menolak kuantitas yang melebihi sisa stok saat ini dengan pesan "Stok
tersisa X"; validasi dijalankan di aplikasi dan diulang di server.
F3-AC6: Setelah disimpan, stok berkurang sebesar kuantitas dan satu entri KELUAR
tercatat di log mutasi dengan nama petugas dan waktu.
F3-AC7: User tidak memiliki cara lain untuk mengubah stok (tidak ada tombol edit
angka stok).
Alur ringkas. Pilih toko, lihat stok, ketuk Stok Keluar pada produk, isi jumlah, Simpan, stok
berkurang dan sisa stok baru tampil.
Edge cases.
5 / 23
Dua petugas mengeluarkan produk yang sama bersamaan dan stok hanya cukup
untuk satu: server memproses berurutan; permintaan kedua ditolak dengan sisa stok
terbaru.
Stok keluar dicatat offline lalu sinkron saat stok di server sudah berkurang: lihat
aturan konflik di bagian 6; transaksi yang ditolak ditandai Perlu Tindakan, tidak hilang
diam-diam.
Pengguna salah toko: stok keluar tidak bisa dibatalkan oleh User; Admin membuat
koreksi (Fase 2). Konfirmasi ringkasan sebelum simpan mengurangi risiko ini.
Produk dinonaktifkan Admin saat form terbuka: simpan ditolak dan daftar diperbarui.
F4. Penjualan Produk ke Individu (User dan Admin)
User story. Sebagai staf lapangan, saya ingin mencatat penjualan langsung ke pembeli
perorangan agar stok berkurang otomatis dan nota langsung bisa diberikan.
Acceptance criteria.
F4-AC1: Transaksi berisi lokasi stok sumber (default: toko/gudang aktif petugas),
nama pembeli (opsional), satu atau lebih baris produk (produk, kuantitas, harga
satuan), dan total pembayaran.
F4-AC2: Harga satuan terisi dari master produk; User tidak dapat mengubahnya
(Admin dapat memberi harga khusus, tercatat di transaksi).
F4-AC3: Subtotal per baris dan total dihitung otomatis; total ditampilkan jelas sebelum
menyimpan.
F4-AC4: Kuantitas per baris tidak boleh melebihi sisa stok; baris yang melebihi
ditandai merah dan tombol Selesai dinonaktifkan.
F4-AC5: Saat transaksi disimpan, semua baris menjadi satu transaksi atomik: stok
berkurang untuk semua baris atau tidak sama sekali, dan nomor nota unik dibuat.
F4-AC6: Setelah selesai, layar sukses menawarkan Cetak Nota dan Transaksi Baru.
F4-AC7: Transaksi yang sudah disimpan tidak dapat diedit oleh User; pembatalan
(void) hanya oleh Admin dengan alasan, dan mengembalikan stok lewat entri log (Fase
2).
F4-AC8: Nama pembeli opsional; bila kosong nota mencetak "Umum".
Alur ringkas. Transaksi Baru, tambah produk dan jumlah, periksa total, Selesai, nota siap
dicetak.
Edge cases.
Keranjang kosong: tombol Selesai nonaktif.
Produk yang sama ditambahkan dua kali: digabung menjadi satu baris dengan
kuantitas dijumlahkan.
6 / 23
Harga produk berubah saat transaksi sedang diisi: harga yang dipakai adalah harga
saat transaksi disimpan; harga tersimpan permanen di baris transaksi sehingga
perubahan harga berikutnya tidak mengubah nota lama.
Aplikasi tertutup di tengah pengisian: keranjang tersimpan sebagai draf lokal selama
24 jam.
Nomor nota di mode offline: format mencakup kode perangkat agar tidak bentrok saat
sinkronisasi (contoh: INV-20261208-A07-0012).
F5. Cetak Nota Termal(User dan Admin)
User story. Sebagai staf lapangan, saya ingin mencetak nota di printer termal Bluetooth
setelah transaksi agar pembeli menerima bukti dan toko melihat sisa stok terkini.
Acceptance criteria.
F5-AC1: Nota memuat header usaha/toko, nomor nota, tanggal dan jam, nama petugas,
daftar produk (nama, qty, harga, subtotal), total pembayaran, dan ringkasan sisa stok
terkini setelah transaksi.
F5-AC2: Pengguna dapat memasangkan satu printer Bluetooth default dan memilih
lebar kertas 58mm atau 80mm; pilihan diingat per perangkat.
F5-AC3: Nota tercetak rapi tanpa kata terpotong: nama produk panjang dibungkus ke
baris berikutnya sesuai lebar karakter kertas.
F5-AC4: Jika printer tidak terhubung, aplikasi menampilkan pesan jelas dengan
tombol Coba Lagi dan Pilih Printer Lain; transaksi tetap tersimpan.
F5-AC5: Cetak ulang dari riwayat transaksi tersedia dan menandai nota dengan teks
SALINAN; ringkasan sisa stok pada cetak ulang memakai stok saat transaksi itu
terjadi, diberi label waktunya.
F5-AC6: Pratinjau teks nota ditampilkan di layar sebelum cetak.
F5-AC7: Waktu dari ketukan Cetak sampai nota keluar maksimal 5 detik untuk nota
hingga 10 baris produk (printer sudah terhubung).
Alur ringkas. Selesai transaksi, ketuk Cetak Nota, aplikasi terhubung ke printer default,
kirim data, nota keluar.
Edge cases.
Izin Bluetooth belum diberikan (Android 12 ke atas memerlukan izin
BLUETOOTH_CONNECT): aplikasi menjelaskan alasan dan membuka dialog izin.
Kertas habis atau penutup printer terbuka: ditampilkan sebagai kegagalan cetak bila
printer melaporkan statusnya; bila tidak, pengguna dapat langsung Cetak Ulang.
Printer mati di tengah cetak: nota dapat dicetak ulang penuh; tidak ada cetak
sebagian yang dianggap berhasil.
7 / 23
Ringkasan sisa stok sangat panjang (banyak produk): hanya produk yang ada di
transaksi yang dicetak, ditambah total stok toko; daftar lengkap tersedia lewat tombol
Cetak Sisa Stok terpisah (Fase 2).
Karakter non-ASCII (emoji, aksara khusus) pada nama produk: diganti karakter
pengganti agar cetak tidak rusak.
4. Alur Kerja Utama (User Flows)
Tiga alur di bawah ini adalah jalur kritis produk. Setiap alur menunjukkan titik validasi dan
hasil yang harus tercatat di log mutasi stok.
4.1 Restock oleh Admin
Data yang tidak valid mengembalikan Admin ke form; hanya data valid yang sampai ke
server.
Prasyarat: pengguna login sebagai Admin; lokasi tujuan dan produk berstatus aktif.
Server menyimpan seluruh baris restock dalam satu transaksi database dan menolak
token User.
Hasil: stok lokasi bertambah dan satu entri MASUK per produk muncul di log mutasi.
alur restock oleh Admin · 5 langkah, 1 keputusan
8 / 23
4.2 Update Stok Keluar di Toko
Jumlah yang melebihi sisa stok tidak pernah sampai ke penyimpanan; pengguna diminta
mengoreksi jumlah.
Prasyarat: User atau Admin login; toko berstatus aktif.
Pemeriksaan sisa stok berjalan di aplikasi untuk umpan balik cepat, lalu diulang di
server sebagai sumber kebenaran.
Hasil: stok berkurang dan satu entri KELUAR tercatat dengan nama petugas dan
waktu.
alur stok keluar di toko · 5 langkah, 1 keputusan
9 / 23
4.3 Penjualan ke Individu dan Cetak Nota
Stok berkurang saat transaksi disimpan, sebelum pencetakan; kegagalan printer hanya
memunculkan opsi coba lagi atau cetak dari riwayat.
Semua baris produk disimpan dalam satu transaksi; nomor nota dibuat saat simpan.
Gagal cetak tidak membatalkan transaksi; nota dapat dicetak ulang dari riwayat.
Saat offline, transaksi masuk antrean sinkronisasi dan nota tetap bisa dicetak dari data
lokal (bagian 6).
5. Spesifikasi Teknis Cetak Termal
Nota dicetak sebagai teks polos lewat perintah ESC/POS ke printer termal Bluetooth. Satu
modul pemformat nota menghasilkan daftar baris dari data transaksi dan lebar kertas;
hasil yang sama dipakai untuk pratinjau di layar dan untuk dikirim ke printer, sehingga
tampilan dan cetakan tidak berbeda.
5.1 Lebar kertas dan kolom
Nilai di bawah adalah nilai umum untuk printer 203 dpi dan harus diverifikasi pada model
printer yang dipakai tim.
alur penjualan ke individu dan cetak nota · 9 langkah, 2 keputusan
10 / 23
5.2 Koneksi dan perintah
Koneksi: Bluetooth Classic profil SPP (RFCOMM, UUID 00001101-0000-1000-8000-
00805F9B34FB). Printer BLE murni didukung di Fase 2.
Izin Android: BLUETOOTH_CONNECT dan BLUETOOTH_SCAN di Android 12 ke atas;
BLUETOOTH dan BLUETOOTH_ADMIN plus izin lokasi di Android 11 ke bawah.
Pairing: pengguna memilih printer dari daftar perangkat terpasang; printer default dan
lebar kertas disimpan per perangkat.
Perintah: inisialisasi (ESC @), perataan (ESC a), cetak tebal (ESC E), pengumpanan
baris, dan potong kertas (GS V) hanya bila printer mendukung.
Pengiriman: data dikirim per potongan (misalnya 512 byte) dengan jeda singkat agar
buffer printer tidak meluap; waktu tunggu 10 detik, lalu tampilkan error.
Encoding: ASCII/CP437. Karakter di luar rentang diganti tanda tanya agar cetakan
tidak rusak.
Uji cetak: tombol Cetak Uji di pengaturan printer untuk memeriksa koneksi dan lebar
kolom.
5.3 Aturan tata letak
Judul toko di tengah dan tebal; alamat dan telepon di tengah.
Nama produk di baris sendiri; bila lebih dari lebar kolom, dibungkus pada batas kata ke
baris berikutnya.
Baris detail: kuantitas x harga di kiri, subtotal rata kanan pada kolom terakhir.
Angka memakai pemisah ribuan titik (format id-ID), tanpa desimal; total diawali "Rp".
Tanggal dan jam dalam format dd/MM/yyyy HH:mm, zona waktu lokasi transaksi (WIB,
WITA, atau WIT). Server menyimpan UTC.
Blok Sisa Stok Terkini memuat produk yang ada di transaksi dengan stok sesudah
transaksi, ditambah total stok toko.
Parameter Kertas 58mm Kertas 80mm
Area cetak efektif sekitar 48 mm (384 dot) sekitar 72 mm (576 dot)
Kolom teks, font normal 32 karakter 48 karakter
Kolom teks, font kecil 42 karakter 64 karakter
Kolom yang dipakai StokKu 32 48
Garis pemisah 32 karakter "=" atau "-" 48 karakter "=" atau "-"
11 / 23
Cetak ulang diberi baris *** SALINAN *** di atas dan keterangan "Stok per <waktu
transaksi>" pada blok sisa stok.
Pengumpanan 3 baris kosong di akhir agar nota mudah disobek.
5.4 Mockup nota 58mm (32 kolom)
================================
TOKO SEJAHTERA JAYA
Jl. Merdeka No. 12, Bandung
Telp 0812-0000-0000
================================
No : INV-20261208-A07-0012
Tanggal: 08/12/2026 14:32
Petugas: Rina
Pembeli: Umum
--------------------------------
Beras Premium 5kg
2 x 68.000 136.000
Minyak Goreng 2L
1 x 38.000 38.000
Gula Pasir 1kg
3 x 17.500 52.500
--------------------------------
TOTAL BAYAR Rp 226.500
================================
SISA STOK TERKINI
Beras Premium 5kg 48
Minyak Goreng 2L 31
Gula Pasir 1kg 12
Total stok toko 1.240
--------------------------------
Terima kasih
Simpan nota sebagai bukti
Nama toko, alamat, produk, dan angka di atas hanya contoh. Untuk 80mm, tata letak sama
dengan lebar 48 kolom: nama produk dan kuantitas x harga dapat berada dalam satu baris,
sedangkan blok sisa stok tidak berubah.
6. Kebutuhan Non-Fungsional
Server adalah sumber kebenaran stok; aplikasi menyimpan salinan lokal agar tetap bisa
dipakai saat sinyal lemah.
12 / 23
6.1 Keamanan data
NFR-S1: Seluruh lalu lintas memakai TLS 1.2 atau lebih baru; tidak ada data stok atau
transaksi yang dikirim lewat HTTP biasa.
NFR-S2: Login memakai username dan password; password disimpan sebagai hash
(argon2 atau bcrypt), tidak pernah dalam bentuk asli.
NFR-S3: Sesi memakai access token berumur pendek (maksimal 15 menit) dan refresh
token yang dapat dicabut; menonaktifkan User langsung mencabut sesinya.
NFR-S4: Otorisasi peran diperiksa di server pada setiap endpoint (lihat bagian 2);
aplikasi tidak dipercaya untuk menegakkan hak akses.
NFR-S5: Basis data lokal di ponsel dienkripsi (misalnya SQLCipher) dan kuncinya
disimpan di Android Keystore.
NFR-S6: Pembatasan percobaan login (maksimal 5 gagal per 15 menit per akun) dan
kunci layar otomatis setelah 10 menit tidak aktif.
NFR-S7: Log mutasi stok dan log audit bersifat tambah-saja (append-only): tidak ada
fitur edit atau hapus, termasuk untuk Admin.
NFR-S8: Cadangan basis data harian dengan retensi minimal 30 hari; uji pemulihan
minimal sekali per kuartal.
6.2 Sinkronisasi real-time
NFR-R1: Perubahan stok dari satu perangkat tampil di perangkat lain yang online
dalam waktu paling lama 5 detik, lewat koneksi push (WebSocket atau layanan
realtime setara).
NFR-R2: Bila koneksi push putus, aplikasi beralih ke polling tiap 30 detik dan
menampilkan status koneksi.
NFR-R3: Setiap baris stok memiliki nomor versi; penyimpanan yang memakai versi
usang ditolak dan data dimuat ulang sebelum dicoba lagi.
NFR-R4: Pengurangan stok di server dilakukan dengan satu operasi atomik bersyarat
(stok >= jumlah), sehingga dua permintaan bersamaan tidak membuat stok negatif.
6.3 Mode offline
Aplikasi menyimpan data toko, produk, dan stok terakhir di penyimpanan lokal. Fungsi
yang dapat berjalan tanpa sinyal:
Fungsi Offline Keterangan
Lihat daftar toko dan stok Ya Menampilkan waktu pembaruan terakhir
Catat stok keluar Ya Masuk antrean sinkronisasi
13 / 23
Aturan sinkronisasi:
Setiap transaksi offline membawa ID unik (UUID) dan waktu kejadian; server
memprosesnya berurutan menurut waktu kejadian dan mengabaikan pengiriman
ganda.
Antrean dikirim otomatis saat koneksi kembali; pengguna melihat jumlah transaksi
tertunda dan statusnya (Menunggu, Berhasil, Perlu Tindakan).
Bila stok di server tidak cukup untuk transaksi offline (misalnya stok sudah dipakai
perangkat lain), server tidak membuat stok negatif. Transaksi ditandai Konflik Stok
dan Admin melihatnya di daftar Perlu Tindakan untuk rekonsiliasi. Nota yang sudah
tercetak tetap sah; Admin memutuskan koreksinya.
Batas antrean: 500 transaksi atau 7 hari; di atas itu aplikasi meminta pengguna
menyambung ke internet sebelum membuat transaksi baru.
6.4 Performa dan kompatibilitas
Fungsi Offline Keterangan
Penjualan ke individu Ya Antrean sinkronisasi; stok lokal berkurang
langsung
Cetak dan cetak ulang nota Ya Printer Bluetooth tidak memerlukan internet;
nomor nota memuat kode perangkat
Restock oleh Admin Tidak Harus online agar stok pusat tidak bercabang
Kelola toko dan produk Tidak Harus online
Login pertama kali Tidak Login ulang offline diizinkan selama refresh token
masih berlaku
Aspek Target
Buka daftar toko (data lokal) di bawah 1 detik
Muat daftar stok satu toko (hingga 500
produk)
di bawah 2 detik online, di bawah 1 detik dari
cache
Simpan transaksi (online) di bawah 2 detik pada jaringan 3G
Ketuk Cetak sampai nota keluar di bawah 5 detik untuk 10 baris produk
Kapasitas awal 200 toko, 2.000 produk, 50 pengguna aktif
bersamaan
Ketersediaan server 99,5% per bulan
14 / 23
6.5 Observabilitas
Pelaporan crash dan error jaringan otomatis, tanpa data pribadi pembeli.
Event analitik untuk metrik keberhasilan di bagian 8 (transaksi dibuat, cetak berhasil
atau gagal, sinkronisasi tertunda).
7. Rancangan Entitas Data
Skema di bawah ini bersifat logis dan dapat diterapkan pada basis data relasional
(misalnya PostgreSQL); developer menyesuaikan tipe dan indeks. Aturan umum: semua ID
berupa UUID, semua waktu disimpan dalam UTC, nilai uang disimpan sebagai bilangan
bulat rupiah, dan data master tidak dihapus fisik melainkan dinonaktifkan lewat kolom
aktif.
7.1 Relasi antartabel
Aspek Target
Perangkat Android 8.0 (API 26) ke atas, RAM 2 GB, layar
5 inci
Ukuran target sentuh minimal 48 dp; teks minimal 14 sp
Bahasa Indonesia
relasi antartabel · 7 tabel utama
15 / 23
Stok per produk per toko ada di tabel stok; setiap perubahannya mengalir lewat transaksi
atau restock dan selalu meninggalkan satu baris di log mutasi stok.
7.2 Tabel pengguna
Kolom Tipe Keterangan
id UUID, PK
nama teks Tampil di nota sebagai petugas
username teks, unik
password_hash teks argon2 atau bcrypt
peran enum: admin, user Satu peran per akun
aktif boolean Nonaktif langsung mencabut sesi
dibuat_pada, diperbarui_pada timestamp
16 / 23
7.3 Tabel toko (termasuk gudang pusat)
Tabel pendukung wilayah memuat id, nama, dan aktif. Header usaha global disimpan di
tabel pengaturan (pasangan kunci dan nilai).
7.4 Tabel produk
Kolom Tipe Keterangan
id UUID, PK
nama teks Unik dalam satu wilayah
tipe enum: toko,
gudang
Gudang pusat adalah lokasi bertipe
gudang
alamat teks
nama_pic, kontak_pic teks
wilayah_id UUID, FK ke
wilayah
Kategori/wilayah dikelola Admin
zona_waktu teks Contoh: Asia/Jakarta, dipakai untuk jam
di nota
header_nota teks, opsional Bila kosong memakai header usaha
global
aktif boolean
dibuat_pada,
diperbarui_pada
timestamp
Kolom Tipe Keterangan
id UUID, PK
kode teks, unik SKU atau kode internal
nama teks
satuan teks pcs, kg, liter, dan seterusnya
harga_jual integer Rupiah; harga yang berlaku untuk transaksi
baru
aktif boolean
17 / 23
7.5 Tabel stok
7.6 Tabel transaksi dan transaksi_item
Kolom Tipe Keterangan
dibuat_pada,
diperbarui_pada
timestamp
Kolom Tipe Keterangan
toko_id UUID, FK Bagian dari PK
produk_id UUID, FK Bagian dari PK
jumlah integer CHECK jumlah >= 0
versi integer Naik 1 setiap perubahan; dipakai untuk deteksi data
usang
diperbarui_pada timestamp
Kolom Tipe Keterangan
transaksi.id UUID, PK Dibuat di aplikasi agar
pengiriman ulang aman
(idempotensi)
nomor_nota teks, unik Format INV-yyyyMMddkodePerangkat-urutan
toko_id UUID, FK Lokasi stok sumber
petugas_id UUID, FK ke pengguna
nama_pembeli teks, opsional Kosong dicetak sebagai Umum
total integer Rupiah
status enum: selesai,
konflik_stok, dibatalkan
konflik_stok dari sinkronisasi
offline; dibatalkan Fase 2
waktu_kejadian timestamp Waktu di perangkat saat
transaksi dibuat
disinkronkan_pada timestamp Waktu diterima server
item.id, item.transaksi_id UUID
18 / 23
7.7 Tabel mutasi_stok (log mutasi, append-only)
7.8 Tabel log_audit
Kolom Tipe Keterangan
item.produk_id UUID, FK
item.nama_produk,
item.harga_satuan
teks, integer Salinan saat transaksi, tidak
berubah walau master produk
berubah
item.qty, item.subtotal integer
Kolom Tipe Keterangan
id UUID, PK
toko_id, produk_id UUID, FK
jenis enum: masuk, keluar, jual,
koreksi, pembatalan
masuk hanya dari Admin; koreksi
dan pembatalan Fase 2
jumlah_perubahan integer Positif menambah, negatif
mengurangi
stok_sebelum,
stok_sesudah
integer Memudahkan audit dan
rekonsiliasi
batch_id UUID Mengelompokkan baris satu
restock; riwayat stok masuk
adalah kueri jenis = masuk per
batch
transaksi_id UUID, FK, opsional Terisi untuk jenis jual
pengguna_id UUID, FK Siapa yang menginput
catatan teks, opsional Maksimal 200 karakter
waktu_kejadian,
dibuat_pada
timestamp
Kolom Tipe Keterangan
id UUID, PK
19 / 23
7.9 Aturan integritas
Perubahan stok dan penulisan log mutasi terjadi dalam satu transaksi basis data; salah
satunya gagal berarti keduanya dibatalkan.
Akun basis data aplikasi tidak memiliki hak UPDATE atau DELETE pada mutasi_stok
dan log_audit.
Pekerjaan malam hari memeriksa bahwa stok.jumlah sama dengan jumlah semua
mutasi per toko dan produk; selisih dilaporkan ke Admin.
Indeks minimal: stok (toko_id, produk_id), mutasi_stok (toko_id, produk_id,
dibuat_pada), transaksi (petugas_id, waktu_kejadian), transaksi (toko_id,
waktu_kejadian).
8. Metrik Keberhasilan dan Prioritas Pengembangan
8.1 Metrik keberhasilan
Target di bawah adalah usulan awal; tetapkan baseline pada pilot di 3 sampai 5 toko
sebelum dikunci.
Kolom Tipe Keterangan
pengguna_id UUID, FK
aksi teks Contoh: toko.ubah, produk.ubah_harga,
akses.ditolak
entitas, entitas_id teks, UUID
nilai_lama, nilai_baru JSON
dibuat_pada timestamp
Metrik Definisi Target Sumber data
Akurasi stok Item dengan selisih stok
sistem vs hitung fisik
saat opname
98% item atau lebih
sesuai
Hasil opname
bulanan
Adopsi toko Toko dengan minimal 1
transaksi atau stok
keluar per minggu
80% toko aktif dalam
60 hari setelah
peluncuran
Log mutasi stok
20 / 23
8.2 Prioritas pengembangan: MVP dan Fase 2
Metrik Definisi Target Sumber data
Kecepatan
pencatatan
Median waktu dari
Transaksi Baru sampai
Simpan, 3 produk
60 detik atau kurang Event analitik
Keberhasilan
cetak
Cetak berhasil pada
percobaan pertama
98% atau lebih Event cetak
berhasil dan gagal
Kecepatan
cetak
P95 waktu dari ketuk
Cetak sampai nota
keluar
5 detik atau kurang Event analitik
Pelanggaran
akses
User berhasil menambah
stok di luar transaksi
keluar
0 kejadian; semua
percobaan tercatat
Log audit
Kesehatan
sinkronisasi
Transaksi offline
tersinkron tanpa konflik
dalam 5 menit setelah
online
99% atau lebih Log sinkronisasi
Stabilitas Sesi bebas crash 99,5% atau lebih Pelaporan crash
Kemampuan Fase Catatan
Login, peran Admin dan User, RBAC
server-side
MVP Dasar seluruh fitur
Manajemen toko dan wilayah MVP F1
Master produk dan harga (Admin) MVP Pendukung F2 sampai F4
Stok masuk dan riwayatnya (Admin) MVP F2
Daftar toko dan stok real-time MVP F3
Stok keluar dengan validasi MVP F3
Penjualan ke individu MVP F4
Cetak nota Bluetooth 58mm dan 80mm,
cetak ulang
MVP F5
Log mutasi stok dan log audit MVP Dasar audit
21 / 23
8.3 Risiko
Keragaman printer termal murah: perintah dan lebar kolom bisa berbeda. Mitigasi:
daftar printer yang diuji, tombol Cetak Uji, dan pilihan lebar kertas manual.
Disiplin input di lapangan: stok keluar tidak dicatat membuat angka melenceng.
Mitigasi: pelatihan singkat, opname rutin, dan metrik adopsi per toko.
Konflik stok dari transaksi offline: ditangani lewat status Konflik Stok dan rekonsiliasi
Admin; frekuensinya dipantau lewat metrik sinkronisasi.
Kesalahan pemilihan toko oleh User: dikurangi dengan konfirmasi ringkasan dan nama
toko yang jelas di header form; koreksi oleh Admin di Fase 2.
Kemampuan Fase Catatan
Mode offline: stok keluar, penjualan,
cetak
MVP Bagian 6.3
Koreksi stok dan stock opname (Admin) Fase
2
Menggantikan kebutuhan edit manual
Pembatalan transaksi dan retur (Admin) Fase
2
Memakai jenis mutasi pembatalan
Laporan penjualan dan stok per toko,
ekspor CSV atau PDF
Fase
2
Notifikasi stok minimum dan konflik
stok
Fase
2
Notifikasi konflik dasar masuk MVP
lewat daftar Perlu Tindakan
Transfer stok antartoko Fase
2
Logo bitmap di nota dan printer BLE Fase
2
Pindai barcode untuk memilih produk Fase
2
Impor produk massal lewat CSV Fase
2
Pembayaran digital (QRIS) dan metode
bayar
Fase
3
Perlu keputusan bisnis dan regulasi
Versi iOS Fase
3
Bergantung pada dukungan printer
Bluetooth
22 / 23
8.4 Pertanyaan terbuka
Konfirmasi nama aplikasi dan platform final (dokumen ini mengasumsikan StokKu dan
Android).
Model printer termal yang dipakai dan lebar kertas yang paling umum di lapangan.
Boleh atau tidak stok sementara negatif pada transaksi offline yang konflik (usulan:
tidak boleh; ditandai untuk rekonsiliasi).
Apakah User dapat melihat stok semua toko, atau hanya toko yang ditugaskan
kepadanya (dokumen ini mengasumsikan semua toko aktif).
Apakah harga jual berbeda per toko atau per pembeli, dan apakah nota perlu memuat
pajak.
Bagaimana pembayaran dicatat (tunai saja atau perlu metode lain) dan apakah perlu
kolom uang diterima dan kembalian.
Kebijakan retensi data transaksi dan log (usulan: minimal 2 tahun).
23 / 23
