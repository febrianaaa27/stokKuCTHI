# -*- coding: utf-8 -*-
"""Generator dokumen SWOT Marketing Produk CTHI (docx)."""
from docx import Document
from docx.shared import Pt, Cm, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml.ns import qn
from docx.oxml import OxmlElement

GREEN = RGBColor(0x1B, 0x5E, 0x20)

doc = Document()
sec = doc.sections[0]
sec.page_width, sec.page_height = Cm(21), Cm(29.7)
sec.left_margin = sec.right_margin = Cm(2.2)
sec.top_margin = sec.bottom_margin = Cm(2.2)

st = doc.styles["Normal"]
st.font.name = "Calibri"
st.font.size = Pt(11)
st.element.rPr.rFonts.set(qn("w:eastAsia"), "Calibri")
st.paragraph_format.space_after = Pt(6)
st.paragraph_format.line_spacing = 1.15
for name, size in (("Heading 1", 18), ("Heading 2", 14), ("Heading 3", 12)):
    h = doc.styles[name]
    h.font.name = "Calibri"
    h.font.size = Pt(size)
    h.font.bold = True
    h.font.color.rgb = GREEN
    h.element.rPr.rFonts.set(qn("w:eastAsia"), "Calibri")


# ---------- helpers ----------
def shade(cell, hex_color):
    tcPr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), hex_color)
    tcPr.append(shd)


def para(text="", bold=False, italic=False, size=None, align=None, color=None, style=None):
    p = doc.add_paragraph(style=style)
    r = p.add_run(text)
    r.bold, r.italic = bold, italic
    if size:
        r.font.size = Pt(size)
    if color:
        r.font.color.rgb = color
    if align:
        p.alignment = align
    return p


def bullets(items, style="List Bullet"):
    for it in items:
        doc.add_paragraph(it, style=style)


def numbered(items):
    bullets(items, "List Number")


def table(headers, rows, widths=None, header_fill="1B5E20", font=10):
    t = doc.add_table(rows=1, cols=len(headers))
    t.style = "Table Grid"
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    for i, h in enumerate(headers):
        c = t.rows[0].cells[i]
        c.text = ""
        r = c.paragraphs[0].add_run(h)
        r.bold = True
        r.font.size = Pt(font)
        r.font.color.rgb = RGBColor(255, 255, 255)
        shade(c, header_fill)
    for row in rows:
        cells = t.add_row().cells
        for i, v in enumerate(row):
            cells[i].text = ""
            r = cells[i].paragraphs[0].add_run(str(v))
            r.font.size = Pt(font)
    if widths:
        for row in t.rows:
            for i, w in enumerate(widths):
                row.cells[i].width = Cm(w)
    doc.add_paragraph()
    return t


def kv_table(pairs, font=10):
    t = doc.add_table(rows=0, cols=2)
    t.style = "Table Grid"
    for k, v in pairs:
        cells = t.add_row().cells
        cells[0].text = ""
        r = cells[0].paragraphs[0].add_run(k)
        r.bold = True
        r.font.size = Pt(font)
        shade(cells[0], "E8F5E9")
        cells[1].text = ""
        r2 = cells[1].paragraphs[0].add_run(v)
        r2.font.size = Pt(font)
        cells[0].width, cells[1].width = Cm(4.2), Cm(12.4)
    doc.add_paragraph()


def swot_matrix(S, W, O, T):
    t = doc.add_table(rows=2, cols=2)
    t.style = "Table Grid"
    spec = [
        (0, 0, "STRENGTHS (Kekuatan)", "C8E6C9", S),
        (0, 1, "WEAKNESSES (Kelemahan)", "FFCDD2", W),
        (1, 0, "OPPORTUNITIES (Peluang)", "BBDEFB", O),
        (1, 1, "THREATS (Ancaman)", "FFE0B2", T),
    ]
    for ri, ci, title, fill, items in spec:
        c = t.cell(ri, ci)
        shade(c, fill)
        c.text = ""
        p = c.paragraphs[0]
        r = p.add_run(title)
        r.bold = True
        r.font.size = Pt(10.5)
        for it in items:
            q = c.add_paragraph()
            q.paragraph_format.space_after = Pt(2)
            q.paragraph_format.left_indent = Cm(0.3)
            rr = q.add_run("• " + it)
            rr.font.size = Pt(9.5)
        c.width = Cm(8.3)
    doc.add_paragraph()


def tows(so, wo, st_, wt):
    table(
        ["Strategi", "Rumusan strategi pemasaran"],
        [
            ["SO (Strength–Opportunity)\nMemanfaatkan kekuatan untuk menangkap peluang", so],
            ["WO (Weakness–Opportunity)\nMenutup kelemahan dengan memanfaatkan peluang", wo],
            ["ST (Strength–Threat)\nMemakai kekuatan untuk menghadapi ancaman", st_],
            ["WT (Weakness–Threat)\nMeminimalkan kelemahan & menghindari ancaman", wt],
        ],
        widths=[5.2, 11.4],
    )


def page_break():
    doc.add_page_break()


# ---------- DATA PRODUK ----------
P = []

P.append(dict(
    no=1, nama="PK+ CTHI", url="https://cthiofficial.vercel.app/produk/pk-cthi",
    tagline="Fungisida – Bakterisida – Akarisida untuk sterilisasi media tanam",
    kategori="Perlindungan tanaman (pengendali penyakit jamur & bakteri, sterilisasi lahan)",
    harga="Rp 150.000 (satu pilihan kemasan; volume tidak tertulis di halaman)",
    deskripsi="PK+ (PK For Plant) adalah formulasi fungisida dan bakterisida untuk mencegah dan mengendalikan penyakit akibat jamur dan bakteri patogen. Dipakai terutama sebagai sterilisasi lahan saat pengolahan tanah, serta penyemprotan daun dan pengocoran akar.",
    manfaat=[
        "Mencegah layu Fusarium dan layu bakteri pada bawang merah, cabai, tomat, melon, dll.",
        "Mencegah meluasnya spora jamur dan bakteri patogen berbahaya.",
        "Membunuh jamur dan bakteri berbahaya di media tanam.",
    ],
    dosis=[
        "Sterilisasi lahan: 50–60 ml/tangki 16 L, disemprot saat pengolahan lahan.",
        "Semprot daun: 25 ml/tangki 16 L.",
        "Kocor (penyakit akar): 5 ml/liter.",
    ],
    target="Petani hortikultura bernilai tinggi (bawang merah, cabai, tomat, melon) yang pernah/rawan terserang layu Fusarium & layu bakteri.",
    S=[
        "Tiga fungsi sekaligus (fungisida, bakterisida, akarisida) – proposisi nilai 'satu produk banyak masalah'.",
        "Menyasar masalah yang sangat spesifik dan menyakitkan petani: layu Fusarium & layu bakteri.",
        "Tiga metode aplikasi (semprot lahan, semprot daun, kocor) – fleksibel untuk berbagai fase tanam.",
        "Aturan pakai & dosis jelas per metode, memudahkan edukasi.",
        "Komoditas sasaran bernilai ekonomi tinggi, sehingga petani lebih bersedia membayar.",
        "Didukung konsultasi tim CTHI dan label 'Produk Resmi CTHI'.",
    ],
    W=[
        "Volume/ukuran kemasan tidak dicantumkan di halaman, sehingga biaya per tangki/per hektar tidak bisa dihitung calon pembeli.",
        "Hanya satu pilihan kemasan – tidak ada opsi trial (kecil) maupun hemat (besar).",
        "Tautan 'Pesan produk' memakai redirect YouTube ke tautan pendek Shopee – terkesan tidak langsung dan rawan putus.",
        "Tidak tampak testimoni video/hasil uji lapang di halaman produk (berbeda dengan Amino Booster).",
        "Komposisi/bahan aktif dan informasi legalitas (mis. izin edar) tidak terlihat di halaman – berpotensi menurunkan kepercayaan.",
        "Hanya 3 foto produk.",
    ],
    O=[
        "Daerah sentra bawang merah/cabai (mis. Probolinggo & Jawa Timur) rutin menghadapi serangan layu dan busuk akar.",
        "Tren sterilisasi lahan sebelum tanam sebagai tindakan preventif – peluang edukasi 'cegah lebih murah dari obati'.",
        "Bundling 'Paket Anti Layu' bersama Trichoderma CTHI dan M23 CTHI (preventif + biologis + kuratif).",
        "Konten video demonstrasi sterilisasi lahan di TikTok/YouTube/Facebook yang sudah dimiliki CTHI.",
        "Kerja sama dengan kelompok tani/gapoktan dan demplot musim tanam.",
    ],
    T=[
        "Fungisida/bakterisida kimia sintetis yang murah dan mudah ditemui di toko pertanian.",
        "Produk biologis/organik pesaing dengan klaim serupa dan harga lebih rendah.",
        "Regulasi pestisida (pendaftaran/izin edar) yang makin ketat dan bisa memengaruhi kanal online.",
        "Salah aplikasi (dosis/waktu) atau cuaca ekstrem membuat hasil tidak terlihat – produk disalahkan.",
        "Ketergantungan petani pada kebiasaan lama dan harga termurah.",
    ],
    so="Kemas 'Paket Sterilisasi Lahan Anti Layu' (PK+ + Trichoderma + M23) untuk bawang merah/cabai, dipromosikan lewat video demonstrasi dan demplot sebelum musim tanam.",
    wo="Cantumkan volume kemasan, hitungan biaya per tangki/1.000 m², dan tambah ukuran kecil untuk uji coba; ganti tautan pesan dengan tautan Shopee/WhatsApp langsung.",
    st_="Jadikan layanan konsultasi CTHI sebagai pembeda: sertakan jadwal aplikasi & panduan dosis agar hasil terlihat dan tidak kalah dari fungisida sintetis murah.",
    wt="Lengkapi halaman dengan informasi komposisi/legalitas dan 2–3 testimoni petani agar kepercayaan naik dan risiko keraguan terhadap klaim berkurang.",
    rekom=[
        "Product: tambah varian kemasan (mis. kecil untuk trial, besar untuk hemat) dan informasikan volume.",
        "Price: tampilkan 'biaya per tangki' dan 'biaya per 1.000 m²'; paket bundling dengan diskon 10–15%.",
        "Place: tautan Shopee langsung + tombol WhatsApp; kerja sama toko tani mitra di sentra bawang.",
        "Promotion: video 'sebelum–sesudah' sterilisasi lahan, edukasi layu Fusarium, testimoni petani.",
    ],
))

P.append(dict(
    no=2, nama="M23 CTHI", url="https://cthiofficial.vercel.app/produk/m23-cthi",
    tagline="Fungisida & bakterisida nabati organik cair, kontak sistemik",
    kategori="Perlindungan tanaman (fungisida/bakterisida nabati)",
    harga="500 ml: Rp 230.000 | 1 Liter: Rp 350.000 (hemat ±24% per ml pada ukuran 1 L)",
    deskripsi="Cairan pekat coklat tua kehitaman beraroma segar yang dapat diemulsikan dan bekerja ganda: kontak dan sistemik. Digunakan untuk mencegah dan mengobati tanaman terinfeksi jamur patogen.",
    manfaat=[
        "Mencegah dan mengobati tanaman yang terinfeksi jamur patogen.",
        "Mencegah dan mengobati mboler pada bawang merah serta embun bulu.",
        "Memulihkan kesehatan tanaman pasca terinfeksi.",
    ],
    dosis=[
        "Pencegahan: 25–35 ml/tangki 16 L, 2× seminggu.",
        "Pemberantasan: 50–60 ml/tangki 16 L, 3–4 hari berturut-turut; boleh dicampur pupuk dan insektisida.",
        "Estimasi biaya (perhitungan analisis): kemasan 500 ml ≈ Rp 11.500–16.100 per tangki (pencegahan) dan Rp 23.000–27.600 (pemberantasan); kemasan 1 L ≈ Rp 8.750–12.250 dan Rp 17.500–21.000.",
    ],
    target="Petani bawang merah, cabai, dan sayuran lain yang menghadapi mboler, embun bulu, dan penyakit jamur; petani yang mengutamakan produk nabati/organik.",
    S=[
        "Kerja ganda (kontak + sistemik) – lebih meyakinkan dibanding fungisida kontak biasa.",
        "Bersifat nabati/organik – sesuai positioning ramah lingkungan CTHI.",
        "Fungsi preventif sekaligus kuratif, plus pemulihan pasca sakit.",
        "Menyebut masalah lokal yang sangat dikenal petani bawang ('mboler', embun bulu).",
        "Dua ukuran kemasan dan sudah ada tautan pembelian Shopee serta WhatsApp per ukuran.",
        "Dapat dicampur pupuk dan insektisida – menghemat tenaga dan waktu semprot.",
        "Ciri fisik produk (warna, aroma) mudah diingat dan dijadikan materi konten.",
    ],
    W=[
        "Harga per liter relatif tinggi (Rp 350.000–460.000/L) dibanding produk CTHI lain; biaya per tangki pada fase pemberantasan cukup besar.",
        "Biaya pemberantasan 3–4 hari berturut-turut dapat dirasa berat oleh petani kecil.",
        "Halaman tidak menampilkan testimoni/bukti uji lapang maupun spektrum jamur/patogen yang dikendalikan.",
        "Bahan aktif/komposisi nabati dan informasi legalitas tidak terlihat.",
        "Kedua ukuran memakai tautan Shopee yang sama – pelanggan harus memilih ukuran ulang di marketplace.",
        "Nama 'M23' kurang deskriptif – tidak langsung menjelaskan fungsi.",
    ],
    O=[
        "Musim hujan/kelembapan tinggi meningkatkan serangan embun bulu dan mboler – momentum penjualan.",
        "Permintaan produk organik/ramah lingkungan dan residu rendah pada komoditas ekspor/segar.",
        "Program 'langganan' atau paket musiman untuk petani yang butuh semprot rutin 2× seminggu.",
        "Kolaborasi konten dengan petani bawang (before-after) dan edukasi lewat komunitas Facebook CTHI.",
        "Potensi cross-sell dengan Fixsya (perata/perekat) untuk memaksimalkan efek semprot.",
    ],
    T=[
        "Fungisida kimia sintetis lebih murah dan efeknya terlihat cepat.",
        "Produk nabati/hayati kompetitor dengan klaim serupa.",
        "Persepsi 'produk organik kerjanya lambat' sehingga petani menyerah di tengah aplikasi.",
        "Kenaikan harga bahan baku nabati atau biaya kirim cairan.",
        "Ulasan negatif marketplace bila aplikasi tidak sesuai anjuran.",
    ],
    so="Pasarkan M23 sebagai 'fungisida nabati kontak-sistemik untuk mboler & embun bulu' pada awal musim hujan, dengan konten edukasi dan paket langganan musiman.",
    wo="Tampilkan simulasi biaya per tangki dan per 1.000 m², tambahkan testimoni/uji lapang, serta buat tautan terpisah per ukuran agar harga & pilihan jelas.",
    st_="Bangun diferensiasi 'organik + sistemik + pemulihan' dan tekankan total biaya perlindungan (hasil panen terselamatkan), bukan harga per liter.",
    wt="Sediakan panduan jadwal semprot dan layanan konsultasi via WhatsApp untuk menghindari salah aplikasi dan ulasan negatif; tawarkan sachet/ukuran kecil bagi petani kecil.",
    rekom=[
        "Product: pertimbangkan ukuran kecil (250 ml) sebagai produk 'coba dulu'.",
        "Price: dorong ukuran 1 L sebagai 'pilihan hemat' dan buat paket 'pencegahan 1 bulan'.",
        "Place: Shopee resmi + WhatsApp + distribusi lewat kelompok tani.",
        "Promotion: kampanye musim hujan 'Selamatkan Bawang dari Mboler', video demo aplikasi dosis pencegahan vs pemberantasan.",
    ],
))

P.append(dict(
    no=3, nama="AMINO BOOSTER CTHI", url="https://cthiofficial.vercel.app/produk/amino-booster",
    tagline="Pupuk cair organik alami pembesar & pelebat buah dan umbi",
    kategori="Nutrisi tanaman – fase generatif (pembungaan, pembuahan, pembesaran umbi)",
    harga="Rp 150.000 (satu pilihan kemasan; volume tidak tertulis, dosis memakai satuan 'tutup jerigen')",
    deskripsi="Pupuk cair organik untuk fase generatif yang merangsang pembentukan bunga/buah/umbi, mencegah kerontokan, memperbesar dan mempercantik hasil panen. Cocok untuk bawang merah/putih, kentang, wortel, cabai, tomat, pepaya, semangka, melon, timun, kubis, dll.",
    manfaat=[
        "Merangsang pertumbuhan generatif & menghambat vegetatif; merangsang terbentuknya bunga/buah/umbi.",
        "Mencegah kerontokan bunga & buah; mencegah pecah umbi & buah.",
        "Memperbesar umbi & buah; umbi bawang merah keras dengan warna merah cerah.",
        "Memperbaiki rendemen dan memaksimalkan hasil panen.",
    ],
    dosis=["50 ml (5 tutup jerigen) per tangki 16 L, disemprot ke seluruh bagian tanaman pagi/sore pada fase generatif."],
    target="Petani bawang merah, cabai, tomat, buah-buahan semusim, dan umbi-umbian yang mengejar ukuran, warna, dan bobot hasil panen.",
    S=[
        "Manfaat sangat konkret & terukur secara visual (umbi lebih besar, warna merah cerah, tidak pecah) – mudah dibuktikan.",
        "Cakupan komoditas luas (umbi, buah, sayuran) – pasar sasaran besar.",
        "Dosis sederhana dan mudah dihafal (50 ml/tangki 16 L).",
        "Satu-satunya produk dengan video testimoni YouTube di halaman – bukti sosial kuat.",
        "Harga relatif terjangkau (Rp 150.000) dan tersedia tautan Shopee singkat.",
        "Memiliki foto produk cukup (4 foto) dan artikel terkait (SOP budidaya bawang merah).",
    ],
    W=[
        "Volume kemasan tidak ditulis; dosis memakai 'tutup jerigen' sehingga membingungkan jika ukuran tutup berbeda.",
        "Hanya satu varian kemasan.",
        "Nama 'Amino Booster' dan 'Amino Plant' mirip – berpotensi membingungkan pelanggan.",
        "Artikel terkait di halaman (mis. 'Dasar-Dasar Kecerdasan Buatan untuk Pemula') tidak relevan dengan produk.",
        "Klaim hasil (rendemen, ukuran) belum didukung data uji lapang/angka peningkatan hasil.",
        "Hanya satu video testimoni.",
    ],
    O=[
        "Petani sangat peduli kualitas dan penampilan umbi/buah karena berpengaruh langsung pada harga jual.",
        "Siklus pembesaran umbi/buah berulang tiap musim – potensi pembelian ulang (repeat order).",
        "Konten before-after dan perbandingan 'dengan vs tanpa' di media sosial.",
        "Bundling dengan Kasil/Potassil (penguat tanaman) menjadi paket 'Panen Maksimal'.",
        "Ekspansi ke petani buah (melon, semangka) dan hobiis cabai/tanaman buah pot.",
    ],
    T=[
        "Banyak pupuk booster/ZPT pesaing dengan klaim serupa dan harga bersaing.",
        "Pupuk kimia generatif (mis. MKP/KNO3) yang sudah dipercaya petani.",
        "Hasil bergantung pada cuaca dan perawatan, sehingga mudah dituding tidak efektif.",
        "Produk tiruan/penjual tidak resmi di marketplace.",
        "Perubahan harga/ongkir yang menekan margin kemasan cair.",
    ],
    so="Jadikan Amino Booster 'produk andalan generatif' dengan kampanye hasil panen (umbi keras & merah cerah) berbasis testimoni video dan paket 'Panen Maksimal' bersama Kasil/Potassil.",
    wo="Cantumkan volume dan konversi dosis dalam ml/sendok takar, tambah beberapa testimoni dan data hasil uji; rapikan artikel terkait agar relevan.",
    st_="Gunakan bukti visual (foto/video hasil panen) dan label resmi CTHI untuk melawan produk booster pesaing dan produk tiruan.",
    wt="Perjelas perbedaan Amino Booster (generatif) vs Amino Plant (vegetatif/nutrisi) lewat tabel perbandingan agar tidak tertukar dan mengurangi keluhan salah pakai.",
    rekom=[
        "Product: sertakan gelas/tutup takar standar; jelaskan perbedaan dengan Amino Plant.",
        "Price: paket 2 botol (hemat) untuk 1 musim; bundling dengan Kasil/Potassil.",
        "Place: Shopee + WhatsApp + demplot di sentra bawang merah.",
        "Promotion: kumpulkan testimoni video baru tiap panen, kompetisi foto 'umbi terbesar', konten edukasi fase generatif.",
    ],
))

P.append(dict(
    no=4, nama="Amino Plant CTHI", url="https://cthiofficial.vercel.app/produk/amino-plant-cthi",
    tagline="Pupuk organik cair alami – nutrisi & vitamin penyubur tanaman buah",
    kategori="Nutrisi tanaman – pupuk organik cair + asam amino (pertumbuhan umum)",
    harga="Rp 150.000 / 1 Liter (berat bersih 1000 ml)",
    deskripsi="Pupuk cair organik plus asam amino yang telah dipecah melalui proses metabolisme menjadi molekul kecil sebagai bahan dasar biosintesis tanaman. Mengandung sumber mineral, asam amino, asam nukleat, senyawa aktif fisiologis, polisakarida, serta unsur hara makro-mikro terutama NPK.",
    manfaat=[
        "Menyediakan unsur hara mikro dan makro, terutama NPK.",
        "Mempercepat pertumbuhan tanaman.",
        "Sumber mineral, asam amino, asam nukleat, senyawa aktif fisiologis dan polisakarida.",
    ],
    dosis=[
        "Semprot daun: 5 ml/liter air, pagi dan sore.",
        "Kocor media tanam: 10 ml/liter air, seminggu sekali.",
        "Estimasi biaya (perhitungan analisis): ±Rp 750 per liter air semprot; ±Rp 12.000 per tangki 16 L (80 ml).",
    ],
    target="Petani sayuran/buah dan hobiis tanaman yang membutuhkan nutrisi dasar pertumbuhan secara rutin.",
    S=[
        "Kemasan 1 liter dengan harga Rp 150.000 – biaya per liter air sangat terjangkau (±Rp 750).",
        "Dua metode aplikasi (semprot dan kocor) dengan dosis jelas.",
        "Berbahan organik dengan asam amino – selaras dengan citra ramah lingkungan.",
        "Cocok untuk fase vegetatif dan nutrisi umum sehingga pemakaiannya rutin (pembelian berulang).",
        "Volume bersih tertulis jelas (1.000 ml).",
        "Tautan Shopee langsung dengan foto produk.",
    ],
    W=[
        "Klaim 'penyubur tanaman buah' dan manfaat masih umum; kurang spesifik dan tanpa data kuantitatif.",
        "Kandungan NPK tidak dicantumkan dalam angka (%), sehingga sulit dibandingkan dengan pupuk lain.",
        "Terdapat salah ketik pada deskripsi (mis. 'gisiologis', 'MANFAAAT') yang dapat menurunkan kesan profesional.",
        "Tidak ada testimoni atau bukti hasil di halaman.",
        "Mirip namanya dengan Amino Booster – risiko tertukar.",
        "Satu varian kemasan.",
    ],
    O=[
        "Pasar pupuk organik cair dan tanaman hias/buah pot tumbuh pesat di marketplace.",
        "Produk 'pintu masuk' (entry product) murah untuk mengenalkan merek CTHI ke pelanggan baru.",
        "Paket nutrisi bertahap: Amino Plant (vegetatif) → Amino Booster (generatif).",
        "Konten edukasi jadwal pemupukan mingguan.",
        "Kemitraan dengan petani kecil dan komunitas tani muda.",
    ],
    T=[
        "Persaingan sangat padat: banyak pupuk organik cair dengan harga murah.",
        "Pupuk NPK kimia yang efeknya terlihat cepat.",
        "Perang harga di marketplace dan produk tiruan.",
        "Persepsi 'pupuk organik hasilnya lambat'.",
        "Penurunan daya beli petani saat harga komoditas jatuh.",
    ],
    so="Posisikan sebagai pupuk 'dasar rutin' berbiaya sangat rendah per tangki dan sebagai tahap 1 paket nutrisi bertahap bersama Amino Booster.",
    wo="Perbaiki deskripsi (kandungan NPK, tata bahasa), tambahkan testimoni dan foto hasil; buat tabel perbedaan Amino Plant vs Amino Booster.",
    st_="Tonjolkan perhitungan biaya per tangki dan konsultasi gratis CTHI untuk melawan perang harga produk generik.",
    wt="Hindari bersaing murni di harga; bangun nilai lewat paket nutrisi, edukasi, dan komunitas.",
    rekom=[
        "Product: rapikan nama dan deskripsi; sertakan kandungan hara.",
        "Price: paket hemat 2 liter; bundling dengan Amino Booster.",
        "Place: Shopee + marketplace lain; reseller kios tani.",
        "Promotion: kalender pemupukan mingguan, konten 'cara dosis yang benar', testimoni pengguna.",
    ],
))

P.append(dict(
    no=5, nama="SPP CTHI (Sitro Pine Plus)", url="https://cthiofficial.vercel.app/produk/spp-cthi",
    tagline="Pestisida/insektisida nabati organik ramah lingkungan",
    kategori="Perlindungan tanaman (insektisida nabati)",
    harga="500 ml: Rp 235.000 | 1 Liter: Rp 375.000 (hemat ±20% per ml pada ukuran 1 L)",
    deskripsi="Pestisida/insektisida yang memberantas dan mengendalikan hama pada tanaman hortikultura, pangan, dan perkebunan. Dibuat dari formulasi bahan alami, tidak menghasilkan residu, dan diklaim tidak berbahaya bagi manusia dan tanaman.",
    manfaat=[
        "Ampuh dan cepat memberantas serta mengendalikan hama.",
        "Terbuat dari bahan alami; tidak berbahaya bagi manusia dan tanaman.",
        "Tidak menghasilkan residu – ramah lingkungan; harga terjangkau.",
        "Hama sasaran: ulat grayak, larva lalat Grandong, wereng, kutu, thrips (gurem), ngengat, dll.",
    ],
    dosis=[
        "Pencegahan: 40–50 ml/tangki 16 L, 2× seminggu.",
        "Pemberantasan: 50–60 ml/tangki 16 L, 3–4 hari berturut-turut; bisa dicampur pupuk daun dan fungisida.",
        "Waktu aplikasi fleksibel: pagi, sore, atau malam.",
        "Estimasi biaya (perhitungan analisis): 500 ml ≈ Rp 18.800–23.500 (pencegahan) dan Rp 23.500–28.200 (pemberantasan) per tangki; 1 L ≈ Rp 15.000–18.750 dan Rp 18.750–22.500.",
        "Pelanggan diwajibkan bergabung dengan komunitas CTHI (Facebook/WhatsApp via voucher di kemasan) untuk pendampingan.",
    ],
    target="Petani hortikultura, pangan, dan perkebunan yang menghadapi hama ulat, wereng, kutu, dan thrips, serta petani yang ingin mengurangi insektisida sintetis.",
    S=[
        "Spektrum hama luas dan daftar hama sasaran yang jelas (ulat grayak, wereng, thrips, kutu, ngengat).",
        "Klaim kuat: bahan alami, tanpa residu, aman bagi manusia dan tanaman.",
        "Waktu aplikasi fleksibel (pagi/sore/malam) dan bisa dicampur pupuk daun & fungisida.",
        "Dua ukuran kemasan dengan diskon volume; paling banyak foto (8 foto) di antara produk CTHI.",
        "Sistem pendampingan: voucher di kemasan menghubungkan pembeli ke admin/komunitas – membangun loyalitas dan data pelanggan.",
        "Cakupan komoditas luas (hortikultura, pangan, perkebunan) – pasar besar.",
    ],
    W=[
        "Harga per liter tertinggi di portofolio (Rp 375.000–470.000/L); biaya per tangki lebih mahal dari insektisida sintetis umum.",
        "Frekuensi semprot tinggi (2× seminggu / 3–4 hari berturut-turut) membuat biaya musiman besar.",
        "Kewajiban bergabung komunitas dapat dianggap menyulitkan sebagian pembeli.",
        "Halaman tidak menampilkan testimoni/bukti efikasi atau komposisi bahan aktif/legalitas.",
        "Artikel terkait ('Dasar-Dasar Kecerdasan Buatan untuk Pemula') tidak relevan.",
        "Klaim 'ampuh dan cepat' tanpa data uji dapat dipertanyakan.",
    ],
    O=[
        "Ledakan hama musiman (ulat grayak, thrips, wereng) menciptakan permintaan mendadak yang tinggi.",
        "Resistensi hama terhadap insektisida kimia mendorong petani mencari alternatif nabati.",
        "Tren pertanian ramah lingkungan dan tuntutan residu rendah dari pembeli hasil panen.",
        "Program 'komunitas' CTHI dapat dikembangkan menjadi layanan langganan/konsultasi berbayar.",
        "Bundling dengan Fixsya (penembus-perekat) untuk meningkatkan efektivitas semprot.",
    ],
    T=[
        "Insektisida kimia murah dengan efek 'knock-down' cepat.",
        "Banyak insektisida nabati pesaing di marketplace.",
        "Regulasi dan pengawasan pestisida yang ketat; klaim 'tanpa residu' harus bisa dipertanggungjawabkan.",
        "Efikasi sangat bergantung pada waktu dan dosis – hama bisa terlanjur parah sehingga produk dianggap gagal.",
        "Isu kepercayaan terhadap klaim 'alami' di pasar.",
    ],
    so="Luncurkan kampanye 'Siaga Hama Musiman' berbasis daftar hama sasaran, dengan paket komunitas (konsultasi gratis via voucher) saat peak serangan ulat/thrips.",
    wo="Tambah bukti efikasi (foto sebelum–sesudah, video), dan ubah 'kewajiban' bergabung komunitas menjadi benefit ('garansi pendampingan + panduan dosis').",
    st_="Positioning 'aman & tanpa residu' untuk petani yang menjual ke pasar modern/ekspor; sertakan legalitas dan hasil uji untuk menjawab keraguan klaim.",
    wt="Sediakan paket pencegahan hemat (1 L) dan panduan jadwal semprot agar biaya musiman tetap rasional dan kegagalan akibat telat aplikasi menurun.",
    rekom=[
        "Product: ukuran 250 ml (trial) dan 1 L+ (hemat); sertakan alat takar.",
        "Price: tampilkan biaya per tangki; diskon paket pencegahan & loyalitas.",
        "Place: Shopee + WhatsApp + kios tani; kanal komunitas Facebook.",
        "Promotion: konten 'kenali hama & solusinya', kuis hama, testimoni, edukasi waktu semprot malam hari.",
    ],
))

P.append(dict(
    no=6, nama="Trichoderma CTHI (Trichoderma Cair)", url="https://cthiofficial.vercel.app/produk/trichoderma-cthi",
    tagline="Fungisida cair organik nabati – agen hayati pengendali jamur patogen & layu Fusarium",
    kategori="Perlindungan tanaman & pupuk biologis (agen hayati Trichoderma sp.)",
    harga="Rp 100.000 / 1 Liter (berat bersih 1000 ml)",
    deskripsi="Trichoderma cair berisi jamur Trichoderma sp., mikroorganisme fungsional yang dikenal sebagai pupuk biologis tanah dan biofungisida. Bersifat antagonis terhadap jamur patogen seperti Fusarium oxysporum, Rhizoctonia solani, dan Sclerotium rolfsii.",
    manfaat=[
        "Menghambat jamur patogen tanah (Fusarium oxysporum, Rhizoctonia solani, Sclerotium rolfsii, dll.).",
        "Mencegah mboler pada bawang merah, busuk batang, busuk akar, layu Fusarium, busuk buah/umbi.",
        "Mencegah akar putih pada pohon karet; berfungsi sebagai pupuk biologis tanah.",
    ],
    dosis=[
        "Semprot: 5 ml/liter air.",
        "Kocor sekitar akar: 10 ml/liter air.",
        "Simpan di tempat sejuk/suhu ruang.",
        "Estimasi biaya (perhitungan analisis): ±Rp 500 per liter air semprot atau ±Rp 8.000 per tangki 16 L (80 ml).",
    ],
    target="Petani bawang merah, cabai, tomat, karet, dan hortikultura lain yang ingin pencegahan penyakit tanah berbiaya rendah.",
    S=[
        "Harga paling terjangkau di kategori perlindungan tanaman (Rp 100.000/L; ±Rp 8.000 per tangki).",
        "Agen hayati yang dikenal luas dan dipercaya petani/penyuluh; narasi ilmiah kuat (daftar patogen sasaran).",
        "Cakupan manfaat luas: pencegahan layu, busuk akar/batang, mboler, serta fungsi pupuk biologis.",
        "Fleksibel: dapat disemprot maupun dikocor; aturan pakai sederhana.",
        "Mendukung citra organik/ramah lingkungan dan melengkapi PK+ serta M23.",
        "Tautan Shopee langsung dan volume jelas (1 L).",
    ],
    W=[
        "Produk hayati bersifat preventif – hasil tidak instan terlihat sehingga sulit dibuktikan.",
        "Syarat penyimpanan (sejuk/suhu ruang) dan daya hidup mikroba tidak dijelaskan (masa kedaluwarsa, jumlah populasi spora/CFU).",
        "Tidak ada testimoni/video bukti di halaman.",
        "Nama patogen pada deskripsi ada kesalahan penulisan (mis. 'Sclerotium rilfisil', 'Rigdiforus') yang menurunkan kredibilitas ilmiah.",
        "Satu varian kemasan.",
        "Harga rendah dapat memunculkan persepsi 'kurang kuat' dibanding fungisida premium.",
    ],
    O=[
        "Peningkatan kesadaran petani tentang kesehatan tanah dan agen hayati.",
        "Layu Fusarium dan mboler masalah rutin di sentra bawang merah & cabai – permintaan berulang.",
        "Produk 'pintu masuk' murah untuk mengarahkan petani ke M23 dan PK+.",
        "Pasar perkebunan karet (akar putih) dan komoditas lain.",
        "Kerja sama dengan program pertanian ramah lingkungan/penyuluh.",
    ],
    T=[
        "Banyak Trichoderma (cair/padat) dari pesaing, bahkan produksi mandiri kelompok tani.",
        "Kualitas mikroba rentan turun karena penyimpanan/pengiriman yang panas.",
        "Fungisida kimia memberi hasil yang lebih cepat terlihat.",
        "Harga pesaing sangat rendah.",
        "Klaim keras tanpa bukti rentan memicu ulasan negatif.",
    ],
    so="Dorong Trichoderma sebagai 'produk dasar sehat tanah' dalam paket Anti Layu bersama PK+ dan M23, dengan edukasi pencegahan sejak olah lahan.",
    wo="Perbaiki ejaan nama patogen, tambahkan info populasi mikroba, masa simpan, serta testimoni sebelum–sesudah untuk membuktikan manfaat preventif.",
    st_="Bangun diferensiasi lewat kualitas, konsultasi, dan paket program tanam; pakai edukasi untuk melawan produksi mandiri dan produk murah.",
    wt="Pastikan pengemasan & pengiriman menjaga kualitas mikroba; tampilkan tanggal produksi/kedaluwarsa agar kepercayaan terjaga.",
    rekom=[
        "Product: info kedaluwarsa & populasi mikroba; varian padat/ukuran kecil.",
        "Price: bundling 'Anti Layu' dan paket langganan musim tanam.",
        "Place: Shopee + distribusi lokal agar tidak lama di perjalanan.",
        "Promotion: konten edukasi 'tanah sehat', demo aplikasi kocor, studi kasus petani bawang.",
    ],
))

P.append(dict(
    no=7, nama="FIXSYA CTHI", url="https://cthiofficial.vercel.app/produk/fixsya-cthi",
    tagline="Penembus, perata, dan perekat untuk pestisida, fungisida, herbisida, dan pupuk",
    kategori="Adjuvant / pelengkap semprot",
    harga="250 ml: Rp 50.000 | 500 ml: Rp 100.000 (harga per ml sama, Rp 200/ml)",
    deskripsi="Bahan penembus dan perata yang larut dalam air untuk membantu menembus dan meratakan larutan semprot pestisida, fungisida, dan herbisida pada permukaan daun/bagian tanaman agar bekerja maksimal.",
    manfaat=[
        "Dapat digunakan pada semua jenis tanaman.",
        "Dapat dicampur dengan semua jenis pestisida, fungisida, dan herbisida.",
        "Memaksimalkan kinerja pestisida/fungisida/herbisida tanpa efek samping berkelanjutan.",
        "Dapat diaplikasikan pagi atau sore hari.",
    ],
    dosis=[
        "Cara pencampuran: isi tangki dengan air dan hidupkan pengaduk → tambahkan FIXSYA → tambahkan pestisida/fungisida/herbisida sesuai label.",
        "Dosis per tangki tidak dicantumkan pada halaman produk (disarankan dilengkapi).",
    ],
    target="Semua pengguna pestisida/fungisida/herbisida/pupuk daun: petani hortikultura, pangan, perkebunan; serta pengguna produk CTHI lain.",
    S=[
        "Pelengkap yang bisa dipakai bersama semua produk semprot – pasar sangat luas dan bersifat 'wajib dipakai bersama'.",
        "Harga masuk rendah (mulai Rp 50.000) – mudah dicoba (impulse buy).",
        "Dapat dicampur dengan semua jenis pestisida, fungisida, herbisida; semua jenis tanaman.",
        "Langkah pencampuran jelas dan ada dua ukuran kemasan.",
        "Menjadi pelengkap alami (cross-sell) untuk M23, SPP, dan PK+ CTHI.",
        "Menjanjikan peningkatan efektivitas semprot tanpa mengubah kebiasaan petani.",
    ],
    W=[
        "Dosis per tangki tidak tertulis – kelemahan serius karena petani bertanya 'berapa ml?'.",
        "Harga per ml sama untuk 250 ml dan 500 ml – tidak ada insentif membeli ukuran besar.",
        "Manfaat sulit terlihat langsung; petani sulit menilai perbedaan tanpa pembanding.",
        "Tidak ada testimoni, foto sebelum–sesudah, ataupun komposisi.",
        "Edukasi mengenai konsep adjuvant (penembus/perata/perekat) masih terbatas di halaman.",
        "Hanya 3 foto produk.",
    ],
    O=[
        "Penggunaan pestisida sangat tinggi – setiap penyemprotan adalah peluang pemakaian adjuvant.",
        "Pasar pelengkap (perekat/perata) umum dan dikenal petani, sehingga edukasi mudah.",
        "Cross-sell otomatis di keranjang Shopee saat membeli M23/SPP/PK+.",
        "Paket 'Semprot Efektif': Fixsya + fungisida/insektisida CTHI.",
        "Edukasi 'hemat pestisida' – lebih sedikit pestisida terbuang saat hujan/tercuci.",
    ],
    T=[
        "Banyak merek perekat/perata murah dan sudah mapan di toko tani.",
        "Petani menganggap adjuvant 'tidak perlu' atau memakai sabun/deterjen sebagai pengganti.",
        "Persaingan harga ketat dan margin tipis.",
        "Kualitas dibandingkan secara langsung dengan merek lama yang sudah dipercaya.",
    ],
    so="Posisikan Fixsya sebagai pelengkap wajib setiap semprot dan tawarkan 'add-on' pada setiap pembelian M23, SPP, PK+ (cross-sell) dengan paket hemat.",
    wo="Cantumkan dosis per tangki, tambahkan potongan harga untuk 500 ml, dan sediakan video demonstrasi 'air menyebar merata di daun'.",
    st_="Gunakan demonstrasi visual (daun dengan/tanpa Fixsya) untuk membedakan dari perekat murah dan sabun deterjen.",
    wt="Pastikan informasi dosis & uji kecocokan jelas; hindari persaingan harga murni dengan menekankan manfaat 'hemat pestisida'.",
    rekom=[
        "Product: tulis dosis/tangki; pertimbangkan sachet kecil.",
        "Price: insentif ukuran 500 ml; bundling add-on murah.",
        "Place: tombol 'tambah ke paket' di halaman M23/SPP/PK+; Shopee.",
        "Promotion: video demo daun, edukasi 'kenapa semprotan tercuci hujan', testimoni petani.",
    ],
))

P.append(dict(
    no=8, nama="POTASSIL CTHI (Potassium Silikat)", url="https://cthiofficial.vercel.app/produk/potassil-cthi",
    tagline="Pupuk cair nutrisi mikro & makro – penguat daun dan batang, dapat menaikkan pH",
    kategori="Nutrisi tanaman / penguat tanaman (silika)",
    harga="Rp 100.000 / 1.000 ml (K2SiO3)",
    deskripsi="Potassil (Potassium Silica) adalah pupuk hara mikro-makro dari CTHI yang memperkuat dinding sel, memproteksi tanaman dari hama dan penyakit, mencegah dehidrasi dan stres lingkungan, serta menaikkan pH tanah.",
    manfaat=[
        "Mempertebal dan memperkuat dinding sel – tanaman kuat dan kokoh.",
        "Memproteksi dari serangan hama dan penyakit; mencegah dehidrasi dan stres lingkungan.",
        "Meningkatkan fotosintesis dan penyerapan hara; meningkatkan kualitas dan kuantitas panen.",
        "Menaikkan pH tanah.",
    ],
    dosis=[
        "Menguatkan tanaman: 20 ml (2 tutup) per 16 L air, disemprot.",
        "Menaikkan pH tanah: 20 ml per 20 L air, dikocor ke sekitar akar.",
        "Perhatian: simpan di tempat sejuk, jauhkan dari anak, kocok sebelum pakai.",
        "Estimasi biaya (perhitungan analisis): ±Rp 2.000 per tangki.",
    ],
    target="Petani yang menginginkan tanaman kokoh, tahan hama-penyakit dan stres, serta yang berlahan masam (pH rendah).",
    S=[
        "Dua fungsi: penguat tanaman dan penaik pH tanah – fungsi pH menjadi pembeda dari Kasil.",
        "Biaya aplikasi sangat murah (±Rp 2.000/tangki) – mudah diterima petani.",
        "Silika mendapat perhatian meningkat di pertanian modern sebagai 'perisai' tanaman.",
        "Dosis sederhana (2 tutup/16 L) dan petunjuk keamanan penyimpanan jelas.",
        "Harga Rp 100.000/L dan tautan Shopee tersedia; volume tertulis di judul marketplace.",
        "Melengkapi produk perlindungan CTHI (mengurangi serangan hama/penyakit secara preventif).",
    ],
    W=[
        "Konsep silika kurang dikenal petani tradisional sehingga perlu banyak edukasi.",
        "Manfaat bersifat jangka panjang/preventif – sulit terlihat cepat.",
        "Harga 2× Kasil dengan manfaat dasar serupa – perlu justifikasi nilai tambah (pH).",
        "Tidak ada testimoni, data uji, atau kandungan hara dalam angka.",
        "Hanya satu kemasan.",
        "Klaim 'nutrisi mikro dan makro' kurang spesifik.",
    ],
    O=[
        "Meningkatnya minat pada penguat tanaman untuk menghadapi cuaca ekstrem dan serangan hama.",
        "Banyak lahan masam di Indonesia yang butuh koreksi pH.",
        "Paket 'Tanaman Kokoh' bersama Kasil dan Amino Plant.",
        "Edukasi silika lewat video/infografik dan komunitas.",
        "Potensi untuk tanaman padi, hortikultura, dan tanaman hias.",
    ],
    T=[
        "Produk silika/penguat kompetitor dan kapur pertanian (dolomit) sebagai koreksi pH yang lebih murah.",
        "Petani menilai silika 'tidak wajib'.",
        "Risiko pengendapan/penyimpanan jika tidak dikocok – keluhan kualitas.",
        "Kebingungan antara Potassil dan Kasil.",
    ],
    so="Jadikan Potassil sebagai 'penguat + penaik pH' dalam paket 'Tanaman Kokoh', ditargetkan ke petani lahan masam dengan edukasi silika.",
    wo="Tambahkan testimoni dan data uji (mis. pengaruh terhadap pH dan ketahanan), serta jelaskan manfaat tambahan dibanding Kasil.",
    st_="Edukasi hemat biaya (±Rp 2.000/tangki) untuk menjawab alternatif murah seperti dolomit dan produk silika lain.",
    wt="Buat tabel perbandingan Potassil vs Kasil dan petunjuk 'kocok sebelum pakai' agar tidak ada kebingungan dan keluhan kualitas.",
    rekom=[
        "Product: jelaskan kandungan; sediakan sendok/gelas takar.",
        "Price: paket Potassil + Kasil; diskon pembelian rutin.",
        "Place: Shopee + komunitas tani + kios lokal.",
        "Promotion: infografik 'apa itu silika', uji pH sederhana, testimoni 'tanaman tidak rebah'.",
    ],
))

P.append(dict(
    no=9, nama="KASIL CTHI (Kalsium Silikat)", url="https://cthiofficial.vercel.app/produk/kasil-cthi",
    tagline="Pupuk hara mikro-makro penguat & penegak daun serta batang (CaSiO3)",
    kategori="Nutrisi tanaman / penguat tanaman (silika-kalsium)",
    harga="Rp 50.000 / 1.000 ml",
    deskripsi="KASIL (Kalsium Silikat) adalah pupuk penguat daun dan batang yang menebalkan dinding sel dan memproteksi tanaman dari hama, penyakit, dehidrasi, dan stres lingkungan.",
    manfaat=[
        "Mempertebal dan memperkuat dinding sel – tanaman kuat dan kokoh.",
        "Memproteksi dari serangan hama dan penyakit; mencegah dehidrasi dan stres.",
        "Meningkatkan fotosintesis, penyerapan hara, serta kualitas dan kuantitas panen.",
    ],
    dosis=[
        "20 ml KASIL per 20 L air, disemprot ke seluruh bagian tanaman pagi/sore.",
        "Jangan dicampur dengan pestisida/fungisida bersifat asam.",
        "Estimasi biaya (perhitungan analisis): ±Rp 1.000 per 20 L larutan.",
    ],
    target="Petani yang ingin penguat tanaman berbiaya sangat rendah; cocok sebagai produk pemula.",
    S=[
        "Harga termurah di portofolio (Rp 50.000/L) dan biaya aplikasi hanya ±Rp 1.000 per 20 L.",
        "Manfaat jelas: tanaman kokoh, tahan hama-penyakit, hasil lebih baik.",
        "Dosis sederhana dan satu langkah (semprot).",
        "Peringatan pencampuran jelas (hindari pestisida bersifat asam).",
        "Produk 'pintu masuk' ideal untuk mencoba merek CTHI.",
        "Melengkapi Potassil, Amino Booster, dan Amino Plant dalam paket nutrisi.",
    ],
    W=[
        "Harga sangat rendah dapat mengesankan produk kurang bernilai.",
        "Margin per unit kecil – perlu volume atau bundling untuk keuntungan.",
        "Manfaat sulit dilihat secara cepat; tidak ada testimoni atau data uji.",
        "Keterbatasan pencampuran (tidak dengan produk asam) bisa membingungkan.",
        "Kemiripan dengan Potassil menimbulkan kebingungan.",
        "Hanya 3 foto dan satu kemasan.",
    ],
    O=[
        "Menjadi produk akuisisi pelanggan baru yang murah lalu di-upsell ke produk lain.",
        "Meningkatnya permintaan penguat tanaman menghadapi cuaca ekstrem dan serangan hama.",
        "Bundling dengan Amino Booster/Potassil sebagai 'Paket Panen Maksimal'.",
        "Edukasi silika-kalsium melalui media sosial dan komunitas.",
        "Penjualan grosir untuk kelompok tani.",
    ],
    T=[
        "Banyak produk kalsium/silika pesaing dengan harga rendah.",
        "Persepsi 'murah = kurang manjur'.",
        "Salah campur dengan produk asam yang membuat hasil buruk dan keluhan.",
        "Kenaikan biaya logistik menggerus margin produk murah.",
    ],
    so="Gunakan Kasil sebagai produk pemantik/tester (low-barrier) dan tawarkan upsell ke Potassil, Amino Booster, dan Amino Plant.",
    wo="Tambahkan testimoni dan data uji; kemas paket 'Kasil + Amino Booster' agar nilai transaksi naik.",
    st_="Tonjolkan 'biaya hanya Rp 1.000 per tangki' dan kualitas konsultasi CTHI untuk melawan produk generik.",
    wt="Beri panduan jelas pencampuran dan tabel Kasil vs Potassil agar tidak salah pakai serta jaga margin lewat paket.",
    rekom=[
        "Product: tambah panduan kompatibilitas pencampuran; pertimbangkan paket 5 L untuk kelompok tani.",
        "Price: paket 'starter' (Kasil + Amino Plant) dan diskon volume.",
        "Place: Shopee, kelompok tani, dan reseller lokal.",
        "Promotion: konten 'rahasia batang kokoh', demo tanaman rebah vs kokoh, testimoni.",
    ],
))

# =========================================================
# DATA TAMBAHAN DARI KANAL YOUTUBE
# =========================================================
YTU = "https://www.youtube.com/watch?v="
YSU = "https://www.youtube.com/shorts/"

# kumpulan testimoni: (judul, produk, petani/lokasi/komoditas, hasil, views, url)
TESTI = {
    "D7tmcRorgDA": ("Hanya menggunakan 2 produk ini petani tembakau sukses raup keuntungan berlipat", "Amino Plant + SPP", "Pak Haji Robbani; tembakau 70 HST", "Daun mencapai ±1 hasta (±45 cm), 25–30 daun/tanaman, hijau dari bawah sampai atas, aroma tembakau alami terjaga.", "119.484 (608 like, 207 komentar)", YTU),
    "-yZWXMeVpc0": ("Tips & trik merawat tembakau hingga subur, daun tebal, berserat, lebar", "Amino Plant + SPP", "Pak Haji Robbani; Desa Rawan, Krejengan, Probolinggo; tembakau 45 HST", "Daun tebal, lebar, dan berurat jelas.", "32.909 (169 like)", YTU),
    "pkChfbRlK1I": ("Tembakau umur sebulan stuck dan sembuh", "SPP + kapur gamping", "Bapak Imron; Karang Geger; tembakau tumpang sari cabai 30 HST", "Kutu putih terkendali dan tunas pulih dalam ±2 hari setelah kapur + SPP.", "14.705 (47 like)", YTU),
    "NoOOBtY4OZc": ("Sempat gagal panen kini sukses tanam bawang merah", "Amino Plant + SPP", "Pak Hasan; Karang Pranti, Pajarakan; bawang merah Biru Lancor (1.800 m²)", "Sebelumnya hanya 6 kuintal dari 220 kg bibit; kini target ±2 ton dan biaya input lebih ringan.", "2.445", YTU),
    "oZnmBMZsVi4": ("Anti gurem: petani sukses tanam bawang merah di musim kemarau", "SPP + M23 + HR Repellen", "Pak Supri; Sebaung, Gending, Probolinggo; bawang merah musim kemarau tanpa kelambu", "Gurem dan ngengat terkendali tanpa kelambu. (Komentar: ada perdebatan dosis SPP 20 ml vs 75–100 ml.)", "2.773 (16 komentar)", YTU),
    "19eZ2DuVhvs": ("Tanam bawang merah tanpa gurem dengan SPP", "SPP", "Pak Nur Kholis; Jorongan, Leces; bawang merah Tajuk (1,5 kuintal bibit)", "SPP 50 cc/tangki dengan rotasi 2 hari SPP–1 hari kimia; lahan bebas gurem dan grandong meski dekat tanaman jagung.", "820", YTU),
    "mVnYJ-uj4Qc": ("Bawang merah layu Fusarium/pucuk kuning? Pakai fungisida ini", "M23 + Amino Booster + kapur", "Pak Zainul Arifin; Karangren, Probolinggo; bawang merah Biru Batu (pH tanah 5)", "M23 50–60 ml/16 L selama 3–4 hari berturut-turut menyembuhkan mboler; daun lebih hijau dan kokoh.", "800", YTU),
    "fvwvuDUYYdA": ("Solusi tepat mengatasi mboler/ngolar/layu Fusarium", "M23 + kapur (+ Fixsya)", "Mas Ucen (Zainul Abidin); Karangpranti/Karang Geger; bawang merah ±7.700 m² (56 HST)", "Mboler berhenti setelah 3 hari hujan; diklaim lebih baik dari fungisida kimia Kocide 77.", "3.202", YTU),
    "xlLWD1Pw8Jw": ("Rahasia sukses petani bawang: 180 kg bibit jadi hingga 4 ton", "Amino Booster + Trichoderma", "Pak Cacing Hermanto; Sumber Wetan, Kedupok, Probolinggo; bawang merah", "180 kg bibit menghasilkan hingga 4 ton (memakai >20 L Amino Booster).", "1.248", YTU),
    "jQTYL3AFPaY": ("Sekali panen bawang merah omset 20 juta++ berkat Amino Booster", "Amino Booster", "Petani bawang merah", "Omzet sekali panen >Rp 20 juta (11 komentar, termasuk diskusi 300 kg bibit → 8 ton).", "1.300", YTU),
    "J-zOkM89ppc": ("Sempat putus asa karena kerdil, kini bawang merah bisa mentol", "Amino Booster + MgSO4 + kapur", "Pak Fadurahman (Pak Kor) & Mas Fikri; Pondok Kelor, Paiton; bawang Tajuk (pH 4–4,5)", "Tanaman kerdil/pucuk kuning pulih dan umbi 'mentol' pada 45–47 HST setelah pengapuran + Amino Booster.", "670", YTU),
    "vkTe2rNDpIM": ("Bensu mix Amino Booster perekat Atom", "Amino Booster (campuran)", "Mas Imam; Bojonegoro; bawang merah 45 HST", "Campuran Amino Booster 50 ml + Bensu 50 ml + MKP + fungisida + perekat. Komentar utama: menanyakan harga Amino Booster.", "4.160 (11 komentar)", YTU),
    "2lRSbSrYhnk": ("Pesona 16x panen, kualitas tetap lebat (Short)", "Amino Booster + Kasil", "Petani cabai merah besar (CMB)", "16 kali panen dengan buah padat, tebal, mengkilap (grade premium).", "2.000", YSU),
    "7ZM9z_Hbk5E": ("Pembesar buah cabai merah besar (Short)", "Amino Booster + Kasil + SPP", "Petani cabai merah besar (CMB)", "Pulih dari hampir gagal panen hingga panen ke-19.", "1.900", YSU),
    "J-qxEkC8lPI": ("Testimoni langsung petani: lalat buah & kutu kebul hilang", "SPP + Amino Booster + Kasil + Fixsya", "Petani cabai (panen ke-19)", "Kutu kebul dan lalat buah hilang; buah tetap mengkilap dan berat.", "94", YTU),
    "sOsYb4ZNIBg": ("Testimoni AP, M23, Tricho: review lahan tembakau (Short)", "Amino Plant + M23 + Trichoderma", "Petani tembakau 2 bulan", "Tembakau layu/kerdil disemprot 4× lalu menyusul tanaman sehat.", "1.391", YSU),
    "X1YXDDmELTE": ("Beda pupuk Amino Plant vs pupuk kimia untuk tembakau (Short)", "Amino Plant", "Petani tembakau", "Plot Amino Plant (10 hari lebih muda) berdaun lebih lebar, hijau segar, tanpa kuning di daun bawah dibanding plot pupuk kimia.", "1.205 (5 komentar)", YSU),
    "7kvm6vBghCs": ("Mengobati layu Fusarium tembakau dengan M23 dan Trichoderma (Short)", "M23 + Trichoderma", "Petani tembakau", "Layu Fusarium teratasi dengan kombinasi M23 + Trichoderma.", "1.295 (6 komentar)", YSU),
    "8zmcbm-krwc": ("Sidak lahan Bpk Ribut komoditas bawang merah (Short)", "M23 + SPP + Amino Booster", "Bapak Ribut; Kec. Kanigaran; bawang merah", "Kunjungan lahan petani pengguna tiga produk CTHI.", "1.460 (3 komentar)", YSU),
}

YT = {
    1: dict(
        materi=[
            "Short 'Maksimalkan olah lahan dengan PK Plus CTHI untuk sterilisasi tanah' – bahan aktif disebut kalium permanganat + minyak daun sirih; mensterilkan tanah sebelum tanam, mematikan bakteri patogen, alga, spora jamur (Colletotrichum, Alternaria) dan mengusir nematoda. Aplikasi tunggal, tidak dicampur pestisida/pupuk lain. (" + YSU + "sYeadY4hFk4)",
            "Video dosis: sterilisasi lahan 50–60 ml/tangki 16 L (1 tutup botol CTHI = 10 ml). (" + YTU + "Ro8u1Gm-khI)",
            "Klarifikasi admin CTHI di kolom komentar: M23 untuk jamur/bakteri patogen saat tanaman sudah ada; PK+ untuk sterilisasi lahan agar sehat kembali setelah budidaya sebelumnya terserang penyakit.",
        ],
        testi=[],
        catatan="Pada penelusuran kanal tidak ditemukan video testimoni khusus PK+; PK+ lebih sering muncul sebagai materi edukasi. Ini peluang untuk membuat testimoni sterilisasi lahan.",
    ),
    2: dict(
        materi=[
            "Video 'Pembahasan lengkap penyebab layu Fusarium pada bawang merah dan solusinya' (±10 ribu tayangan, 21 komentar). Petani menanyakan efektivitas M23 untuk kresek/blas padi dan embun bulu bawang merah. (" + YTU + "Tn0HofKi_xI)",
            "Short 'Sedia M23 sebelum terserang penyakit' (1.473 tayangan). (" + YSU + "98TJwtZMWvo)",
            "Video dosis: pencegahan 30–40 ml, pemberantasan 50–60 ml per tangki 16 L. (" + YTU + "Ro8u1Gm-khI)",
        ],
        testi=["mVnYJ-uj4Qc", "fvwvuDUYYdA", "7kvm6vBghCs", "8zmcbm-krwc", "oZnmBMZsVi4"],
        catatan="Komentar penonton didominasi pertanyaan harga dan kecocokan untuk komoditas lain (padi, embun bulu).",
    ),
    3: dict(
        materi=[
            "Short 'Apa beda Amino Plant dan Amino Booster' – Amino Booster untuk fase generatif (pembesar umbi dan buah). Komposisi yang disebut: asam amino esensial, giberelin, enzim papain/bromelin/amilase, etilen, fosfor (P), kalium (K), Lactobacillus, dan mikroba fotosintetik. Dosis semprot 2–3 ml/L (±50 ml/16 L), kocor 7–10 ml/L pagi atau sore. (" + YSU + "SeSkCVt5KY8)",
        ],
        testi=["xlLWD1Pw8Jw", "jQTYL3AFPaY", "J-zOkM89ppc", "vkTe2rNDpIM", "2lRSbSrYhnk", "7ZM9z_Hbk5E", "J-qxEkC8lPI"],
        catatan="Komentar sering menanyakan harga Amino Booster; produk ini punya testimoni paling banyak pada komoditas bawang merah dan cabai.",
    ),
    4: dict(
        materi=[
            "Short 'Bagaimana Amino Plant membantu memupuk tanaman' – biostimulan kaya asam amino (triptofan, glutamin) yang melewati tahap sintesis nitrogen yang lambat; merangsang pembelahan sel, akar, dan tunas; menambah klorofil dan ketebalan daun; membantu pemulihan dari stres panas/kekeringan/banjir; menyuburkan mikroba tanah. Dosis di Short: semprot 1–2 ml/L, kocor 3–5 ml/L. (" + YSU + "a6ldwur0mmY)",
            "Video dosis: semprot 5 ml/L, kocor 10 ml/L (berbeda dari Short di atas). (" + YTU + "Ro8u1Gm-khI)",
        ],
        testi=["D7tmcRorgDA", "-yZWXMeVpc0", "X1YXDDmELTE", "sOsYb4ZNIBg", "NoOOBtY4OZc"],
        catatan="Video testimoni tembakau Pak Haji Robbani (±119 ribu tayangan) adalah konten berkinerja terbaik kanal; penonton banyak bertanya varietas, pupuk dasar, dan jadwal semprot.",
    ),
    5: dict(
        materi=[
            "Uji laboratorium 'Perbedaan dosis SPP terhadap aktivitas ulat grayak' (R&D CTHI, Fatimah): 30, 60, dan 90 ml per 16 L pada 20 ulat grayak selama 3 hari. Semua dosis mencapai kematian 100% pada hari ke-3; dosis 90 ml paling cepat. Disarankan memakai air sumur, bukan air kemasan/PDAM (sesuai keterangan video). Dosis label yang dianjurkan 60 ml/16 L. (" + YTU + "hkbqTpcfFrg)",
            "Short 'Dua produk baru andalan: Fixsya dan New SPP Pangan'. (" + YSU + "e0TNHcGQzoI)",
            "Video dosis: pencegahan 30–40 ml, pemberantasan 50–60 ml per tangki 16 L. (" + YTU + "Ro8u1Gm-khI)",
            "Video 'Tips & trik berantas hama thrips, kutu kebul, dan lalat buah' dan 'Waspada gurem meresahkan petani' (lihat tabel materi edukasi).",
        ],
        testi=["D7tmcRorgDA", "-yZWXMeVpc0", "pkChfbRlK1I", "NoOOBtY4OZc", "oZnmBMZsVi4", "19eZ2DuVhvs", "J-qxEkC8lPI"],
        catatan="Ada diskusi kritis di komentar soal dosis efektif untuk gurem (20 ml vs 75–100 ml/tangki) – menunjukkan perlunya standar dosis per hama.",
    ),
    6: dict(
        materi=[
            "Short 'Trichoderma: fungisida alami agen hayati' – formulasi cair dengan spora aktif berkerapatan tinggi yang siap pakai (dibanding bentuk bubuk yang dorman); mengkolonisasi zona akar, menekan Fusarium oxysporum, mengurai bahan organik, dan merangsang pertumbuhan akar. (" + YSU + "XbQhU5H6I0k)",
            "Video dosis: semprot 5 ml/L, kocor 10 ml/L. (" + YTU + "Ro8u1Gm-khI)",
        ],
        testi=["7kvm6vBghCs", "sOsYb4ZNIBg", "xlLWD1Pw8Jw"],
        catatan="Trichoderma jarang berdiri sendiri dalam testimoni; hampir selalu dipakai bersama M23, Amino Plant, atau Amino Booster – cocok dikomunikasikan sebagai paket.",
    ),
    7: dict(
        materi=[
            "Video 'Perekat, penembus, perata – FIXSYA full organik' (2.766 tayangan): bahan yang disebut minyak sawit, patchoulol, kolofonium; ramah lingkungan, tanpa residu berbahaya. Demo pada daun talas yang menolak air: larutan Fixsya menembus, merata, dan menempel dalam sekali semprot. Kemasan 250 ml dan 500 ml. (" + YTU + "1rGZo3DIbjg)",
            "Short 'Maksimalkan pemberian obat-obatan pertanian dengan Fixsya' (1.512 tayangan). (" + YSU + "-ymoxNdJ3EU)",
            "Video pendahulu 'Adjustic 800 USC' – demo daun talas oleh R&D CTHI. Dosis perekat/penembus/perata 1 ml/L (video dosis). (" + YTU + "leAa6l45vuA)",
            "Video peringatan: jangan memakai perekat bila (1) hama/patogen sudah kebal terhadap obat yang dipakai, (2) pestisida/fungisida bersifat asam (menempel lama membuat daun menguning), atau (3) obat sama persis dengan petani sekitar. (" + YTU + "ivzIPMImDKQ)",
            "Video 'Waspada memakai sabun cuci piring sebagai surfaktan/adjuvan' – edukasi pembeda terhadap solusi 'rumahan'. (" + YTU + "Zqp9VVQTrEo)",
        ],
        testi=["J-qxEkC8lPI"],
        catatan="Dosis 1 ml/L (±16 ml per tangki 16 L ≈ Rp 3.200 per tangki dengan harga Rp 200/ml) hanya tercantum di YouTube, tidak di halaman produk.",
    ),
    8: dict(
        materi=[
            "Short 'Potassil bisa menaikkan pH tanah dan memupuk tanaman' – pH produk ±11 (basa), menaikkan pH tanah masam bila dikocor, menegakkan batang dan daun, memberi hara makro-mikro. Dosis: semprot 20 ml/16 L 1–2×/minggu; kocor 2 ml/L. (" + YSU + "rfvx_1Xcbbc)",
            "Tutorial 'Mengubah silika menjadi silikat larut air' (R&D CTHI): silika/pasir kuarsa tidak larut air; Potassil (K2SiO3) unsur haranya lebih lengkap, Kasil lebih terjangkau; keduanya menegakkan daun/batang dan menaikkan pH tanah masam lewat kocor. (" + YTU + "NoBVyNBBKZA)",
            "Video 'Mana lebih baik, silika atau silikat? Hati-hati, salah aplikasi bisa merusak tanaman' – katalog produk dan tautan toko. (" + YTU + "yXa4C-xJENE)",
        ],
        testi=[],
        catatan="Belum ditemukan testimoni khusus Potassil; konten masih bersifat edukasi.",
    ),
    9: dict(
        materi=[
            "Tutorial silika vs silikat dan perbandingan Potassil–Kasil (lihat Potassil). Kasil diposisikan sebagai pilihan lebih terjangkau. (" + YTU + "NoBVyNBBKZA)",
            "Video 'Mana lebih baik silika atau silikat' memuat katalog produk CTHI. (" + YTU + "yXa4C-xJENE)",
        ],
        testi=["2lRSbSrYhnk", "7ZM9z_Hbk5E", "J-qxEkC8lPI"],
        catatan="Kasil muncul dalam testimoni cabai bersama Amino Booster dan SPP (panen ke-16 hingga ke-19) – bahan paket 'Panen Maksimal'.",
    ),
}

# ---- revisi SWOT berdasarkan temuan YouTube ----
def _drop(lst, start):
    return [x for x in lst if not x.startswith(start)]

# PK+
P[0]["W"] = _drop(P[0]["W"], "Tidak tampak testimoni") + [
    "Belum ada testimoni petani khusus PK+ yang ditemukan di kanal YouTube; materi masih edukasi.",
    "Informasi penting (bahan aktif kalium permanganat + minyak daun sirih, aplikasi tunggal tidak dicampur) hanya ada di YouTube, tidak di halaman produk.",
]
P[0]["S"].append("Materi edukasi di YouTube menjelaskan cara kerja, patogen sasaran, dan perbedaan PK+ dengan M23.")
# M23
P[1]["W"] = _drop(P[1]["W"], "Halaman tidak menampilkan testimoni") + [
    "Testimoni petani sudah ada di YouTube, tetapi belum ditautkan/disematkan pada halaman produk.",
    "Penonton masih sering menanyakan harga dan kecocokan untuk komoditas lain (padi, embun bulu) – informasi kurang tersedia di halaman.",
]
P[1]["S"].append("Bukti lapang di YouTube: testimoni mboler/Fusarium bawang merah dan tembakau (Pak Zainul Arifin, Mas Ucen, dll.).")
# Amino Booster
P[2]["W"] = _drop(P[2]["W"], "Hanya satu video testimoni") + [
    "Banyak testimoni di YouTube, tetapi di halaman produk hanya satu yang disematkan.",
    "Komposisi dan dosis kocor (7–10 ml/L) hanya disebut di YouTube, bukan di halaman produk.",
]
P[2]["S"].append("Produk dengan testimoni paling beragam (bawang merah, cabai) dan hasil kuantitatif (mis. 180 kg bibit → hingga 4 ton).")
# Amino Plant
P[3]["W"] = _drop(P[3]["W"], "Tidak ada testimoni atau bukti hasil") + [
    "Dosis tidak konsisten: halaman web 5 ml/L (semprot) dan 10 ml/L (kocor), sedangkan Short YouTube menyebut 1–2 ml/L dan 3–5 ml/L.",
]
P[3]["S"].append("Testimoni tembakau Pak Haji Robbani (±119 ribu tayangan) adalah konten berkinerja terbaik kanal – bukti sosial sangat kuat.")
P[3]["O"].append("Segmen tembakau (Probolinggo) terbukti responsif; potensi menambah tembakau sebagai target pasar utama.")
# SPP
P[4]["W"] = _drop(P[4]["W"], "Halaman tidak menampilkan testimoni") + [
    "Bukti efikasi (uji lab ulat grayak, testimoni) ada di YouTube, namun belum ditautkan di halaman produk.",
    "Dosis pencegahan berbeda: halaman web 40–50 ml/16 L, video dosis YouTube 30–40 ml/16 L.",
]
P[4]["S"].append("Didukung uji laboratorium R&D CTHI (100% mortalitas ulat grayak hari ke-3) dan testimoni tembakau/bawang merah/cabai.")
# Trichoderma
P[5]["W"] = _drop(P[5]["W"], "Tidak ada testimoni/video bukti") + [
    "Testimoni Trichoderma hampir selalu bersama produk lain, sehingga kontribusi spesifiknya sulit dibuktikan.",
]
P[5]["S"].append("Keunggulan formulasi cair berspora aktif berkerapatan tinggi dijelaskan di YouTube (dibanding bubuk dorman).")
# Fixsya
P[6]["W"] = _drop(P[6]["W"], "Tidak ada testimoni, foto") + [
    "Hanya 1 testimoni langsung (bersama produk lain); bukti utama berupa demo daun talas.",
]
P[6]["W"] = [w.replace("Dosis per tangki tidak tertulis – kelemahan serius karena petani bertanya 'berapa ml?'.", "Dosis tidak tertulis di halaman produk; dosis 1 ml/L hanya ada di video YouTube.") for w in P[6]["W"]]
P[6]["dosis"][1] = "Dosis tidak dicantumkan di halaman produk; menurut video dosis YouTube: 1 ml/L air (±16 ml per tangki 16 L ≈ Rp 3.200)."
P[6]["S"].append("Demo daun talas yang menolak air memberi bukti visual yang mudah dipahami; dilengkapi video edukasi anti-sabun cuci piring dan peringatan penggunaan.")
P[6]["T"].append("Perekat bisa merugikan bila dipakai bersama pestisida bersifat asam atau obat yang membuat hama kebal (peringatan R&D CTHI) – risiko keluhan jika salah pakai.")
# Potassil
P[7]["W"] = _drop(P[7]["W"], "Tidak ada testimoni, data uji") + [
    "Belum ada testimoni khusus Potassil di kanal; konten masih edukasi.",
    "Dosis kocor tidak konsisten: web 20 ml/20 L (±1 ml/L), YouTube 2 ml/L.",
]
P[7]["S"].append("Edukasi silika vs silikat dari R&D CTHI menjadi pembeda ilmiah dan membantu mendidik pasar.")
# Kasil
P[8]["W"] = _drop(P[8]["W"], "Manfaat sulit dilihat secara cepat") + [
    "Manfaat sulit dilihat cepat; testimoni Kasil hanya muncul sebagai bagian dari kombinasi dengan Amino Booster/SPP.",
]
P[8]["S"].append("Terbukti dalam testimoni cabai bersama Amino Booster (panen ke-16 hingga ke-19).")

# =========================================================
# COVER
# =========================================================
for _ in range(5):
    doc.add_paragraph()
para("MATERI ANALISIS SWOT MARKETING", bold=True, size=26, align=WD_ALIGN_PARAGRAPH.CENTER, color=GREEN)
para("Produk-produk CV. Clinic Tanaman Hortikultura Indonesia (CTHI)", bold=True, size=16, align=WD_ALIGN_PARAGRAPH.CENTER)
para("Rincian SWOT, Strategi TOWS, dan Rekomendasi Pemasaran untuk 9 Produk", size=13, align=WD_ALIGN_PARAGRAPH.CENTER)
doc.add_paragraph()
para("Sumber data produk: https://cthiofficial.vercel.app/produk", italic=True, align=WD_ALIGN_PARAGRAPH.CENTER)
para("Data diambil dari situs dan kanal YouTube CTHI pada 10 Desember 2026", italic=True, align=WD_ALIGN_PARAGRAPH.CENTER)
para("Kanal YouTube: https://www.youtube.com/@cthi-clinictanamanhortikul4853", italic=True, align=WD_ALIGN_PARAGRAPH.CENTER)
page_break()

# DAFTAR ISI
doc.add_heading("Daftar Isi", level=1)
toc = [
    "Bab 1  Pendahuluan",
    "Bab 2  Dasar Teori: SWOT dalam Pemasaran",
    "Bab 3  Profil dan SWOT Merek CTHI",
    "Bab 4  Ringkasan Portofolio 9 Produk",
]
toc += [f"Bab 5.{p['no']}  SWOT {p['nama']}" for p in P]
toc += [
    "Bab 6  Analisis Lintas Produk dan Prioritas Strategi",
    "Bab 7  Materi dan Testimoni dari Kanal YouTube CTHI",
    "Bab 8  Rencana Aksi Pemasaran 90 Hari",
    "Bab 9  Catatan dan Keterbatasan",
]
for t_ in toc:
    doc.add_paragraph(t_)
page_break()

# BAB 1
doc.add_heading("Bab 1  Pendahuluan", level=1)
para("Dokumen ini disusun sebagai materi pembelajaran dan acuan kerja analisis SWOT dalam konteks pemasaran (marketing) untuk seluruh produk yang ditampilkan pada katalog resmi CTHI. Setiap produk dianalisis secara terpisah dan rinci: profil, manfaat dan dosis, matriks SWOT, strategi TOWS, serta rekomendasi bauran pemasaran (4P).")
doc.add_heading("1.1 Tujuan", level=2)
bullets([
    "Memberikan pemahaman dasar tentang SWOT dan penerapannya pada pemasaran produk pertanian.",
    "Menyajikan analisis SWOT rinci untuk masing-masing dari 9 produk CTHI.",
    "Merumuskan strategi pemasaran praktis (SO, WO, ST, WT) dan prioritas tindakan.",
])
doc.add_heading("1.2 Sumber dan Metode", level=2)
para("Informasi produk (nama, harga, ukuran, manfaat, dosis, tautan pembelian) bersumber dari halaman katalog dan halaman detail produk di situs resmi CTHI. Materi tambahan (komposisi, cara kerja, uji lab, dosis praktis, dan testimoni petani) bersumber dari kanal YouTube resmi CTHI dan dirangkum di Bab 7 serta subbab 'g' pada setiap produk.")
para("Analisis kekuatan dan kelemahan (faktor internal) disimpulkan dari isi situs dan kanal YouTube tersebut; peluang dan ancaman (faktor eksternal) disusun berdasarkan pengetahuan umum tentang pasar input pertanian hortikultura di Indonesia. Poin-poin tersebut merupakan hasil analisis dan sebaiknya divalidasi dengan data penjualan, survei petani, dan kondisi pasar terbaru.")
doc.add_heading("1.3 Daftar Produk yang Dianalisis", level=2)
table(
    ["No", "Produk", "Kategori", "Harga"],
    [[p["no"], p["nama"], p["kategori"].split(" (")[0], p["harga"].split(" (")[0]] for p in P],
    widths=[1.0, 5.0, 5.0, 5.6],
)
page_break()

# BAB 2
doc.add_heading("Bab 2  Dasar Teori: SWOT dalam Pemasaran", level=1)
doc.add_heading("2.1 Pengertian SWOT", level=2)
para("SWOT adalah kerangka analisis strategis yang mengidentifikasi empat unsur: Strengths (kekuatan), Weaknesses (kelemahan), Opportunities (peluang), dan Threats (ancaman). Kekuatan dan kelemahan adalah faktor internal yang dapat dikendalikan perusahaan, sedangkan peluang dan ancaman adalah faktor eksternal di luar kendali perusahaan.")
table(
    ["Unsur", "Sifat", "Pertanyaan pemandu dalam pemasaran produk"],
    [
        ["Strengths (Kekuatan)", "Internal, positif", "Apa keunggulan produk? Apa yang membuatnya dipilih pelanggan? Aset merek apa yang dimiliki (harga, kualitas, layanan, komunitas)?"],
        ["Weaknesses (Kelemahan)", "Internal, negatif", "Apa yang kurang pada produk, informasi, harga, kemasan, distribusi, atau bukti? Apa yang dikeluhkan/ditanyakan pelanggan?"],
        ["Opportunities (Peluang)", "Eksternal, positif", "Tren pasar, musim tanam, kebutuhan petani, kanal digital, kemitraan apa yang dapat dimanfaatkan?"],
        ["Threats (Ancaman)", "Eksternal, negatif", "Pesaing, regulasi, cuaca, perubahan harga, perilaku petani apa yang dapat merugikan?"],
    ],
    widths=[4.0, 3.2, 9.4],
)
doc.add_heading("2.2 Matriks TOWS (Strategi dari SWOT)", level=2)
para("Setelah keempat unsur diidentifikasi, hubungkan antar-unsur untuk menghasilkan strategi:")
table(
    ["", "Opportunities (O)", "Threats (T)"],
    [
        ["Strengths (S)", "Strategi SO: gunakan kekuatan untuk menangkap peluang (agresif/tumbuh).", "Strategi ST: gunakan kekuatan untuk menghadapi ancaman (diversifikasi/diferensiasi)."],
        ["Weaknesses (W)", "Strategi WO: perbaiki kelemahan dengan memanfaatkan peluang (perbaikan).", "Strategi WT: minimalkan kelemahan dan hindari ancaman (bertahan)."],
    ],
    widths=[3.2, 6.7, 6.7],
)
doc.add_heading("2.3 Keterkaitan SWOT dengan Pemasaran", level=2)
bullets([
    "STP (Segmentasi, Targeting, Positioning): SWOT membantu memilih segmen petani dan posisi merek (mis. 'ramah lingkungan & didampingi klinik tanaman').",
    "Bauran pemasaran 4P (Product, Price, Place, Promotion): setiap temuan SWOT dikonversi menjadi tindakan pada keempat aspek.",
    "Pengembangan proposisi nilai: kekuatan dipakai untuk pesan utama; kelemahan menjadi daftar perbaikan.",
    "Evaluasi portofolio: membandingkan produk untuk menentukan produk andalan, produk pintu masuk, dan produk pelengkap.",
])
doc.add_heading("2.4 Langkah Membuat SWOT Marketing", level=2)
numbered([
    "Kumpulkan data produk (fitur, harga, kemasan, bukti, kanal penjualan) dan data pasar (pesaing, musim, regulasi).",
    "Daftarkan kekuatan dan kelemahan internal secara jujur dari sudut pandang pelanggan.",
    "Daftarkan peluang dan ancaman eksternal yang relevan dengan segmen sasaran.",
    "Beri prioritas pada poin yang paling berdampak pada penjualan.",
    "Susun strategi TOWS (SO, WO, ST, WT).",
    "Terjemahkan ke rencana aksi 4P dengan target, penanggung jawab, dan waktu; lakukan evaluasi berkala.",
])
page_break()

# BAB 3
doc.add_heading("Bab 3  Profil dan SWOT Merek CTHI", level=1)
doc.add_heading("3.1 Profil Singkat", level=2)
kv_table([
    ("Nama badan usaha", "CV. Clinic Tanaman Hortikultura Indonesia (CTHI)"),
    ("Berdiri", "6 Juli 2023, oleh Achmad Syahuri (Direktur Utama CTHI / Formulator Pertanian)"),
    ("Tagline", "Klinik & Pendampingan Hortikultura; \"Bersama CTHI Petani Sejahtera\"; \"Alam terjaga, petani berdaya\""),
    ("Visi", "Mewujudkan pertanian ramah lingkungan, terpadu, dan modern."),
    ("Misi", "Penyuluhan & pendidikan pertanian terpadu; meningkatkan nilai tambah dan daya saing komoditas; meningkatkan kesejahteraan petani; menciptakan produk obat nabati dan pupuk organik terjangkau berbasis lingkungan."),
    ("Layanan", "Konsultasi, diagnosa tanaman, pendampingan budidaya ramah lingkungan, penyaluran hasil panen, dan penjualan produk."),
    ("Lokasi", "Perum Pajarakan Land Blok M No. 23, Sukokerto, Pajarakan, Kab. Probolinggo 67281"),
    ("Kontak", "WhatsApp/telepon 081130700607 | cvclinic28@gmail.com"),
    ("Media sosial & komunitas", "TikTok @cthi_official.id, YouTube CTHI – Clinic Tanaman Hortikultura, Facebook, Instagram @cthiofficial.id, Grup Facebook Komunitas CTHI"),
    ("Kanal penjualan", "Situs resmi (katalog) yang mengarahkan ke Shopee dan WhatsApp"),
])
doc.add_heading("3.2 Matriks SWOT Merek", level=2)
swot_matrix(
    S=[
        "Positioning jelas: klinik & pendampingan hortikultura, ramah lingkungan.",
        "Portofolio lengkap: perlindungan (fungisida, insektisida), nutrisi, agen hayati, adjuvant, penguat tanaman.",
        "Formulator/pendiri berlatar pertanian – kredibilitas teknis.",
        "Layanan konsultasi dan komunitas (Facebook/WhatsApp) sebagai nilai tambah.",
        "Kehadiran digital aktif (TikTok, YouTube, Facebook, Instagram, Shopee, situs).",
        "Kanal YouTube berpengaruh: ±7,86 ribu pelanggan, ±1.134 video, ±3,28 juta total tayangan, playlist testimoni petani ±95 video.",
        "Tim R&D (Fatimah) melakukan uji dan demo ilmiah yang dipublikasikan sebagai edukasi.",
        "Harga bervariasi dari Rp 50.000 hingga Rp 375.000 – mencakup entry-level hingga premium.",
        "Lokasi dekat sentra hortikultura (Probolinggo).",
    ],
    W=[
        "Informasi produk belum seragam (volume, dosis, komposisi, legalitas tidak selalu tercantum).",
        "Bukti sosial (testimoni/uji lapang) kuat di YouTube tetapi belum terhubung ke halaman produk dan marketplace.",
        "Konten kanal YouTube didominasi update harga pasar harian (±350 dari 487 video), sehingga video produk tertimbun.",
        "Dosis dan informasi produk belum konsisten antara situs dan video.",
        "Ketergantungan pada satu marketplace (Shopee) dan satu nomor WhatsApp.",
        "Beberapa salah ketik dan konten artikel terkait yang tidak relevan.",
        "Nama produk mirip (Amino Booster vs Amino Plant, Potassil vs Kasil).",
        "Merek relatif baru (sejak 2023) dengan tim kecil.",
    ],
    O=[
        "Tren pertanian organik/ramah lingkungan dan residu rendah.",
        "Sentra bawang merah/cabai dengan masalah penyakit dan hama berulang.",
        "Digitalisasi petani (media sosial, marketplace, WhatsApp).",
        "Bundling dan program langganan musiman.",
        "Kemitraan dengan kelompok tani, penyuluh, dan instansi pertanian.",
    ],
    T=[
        "Pesaing pestisida/pupuk kimia murah dan merek besar yang sudah mapan.",
        "Regulasi pestisida dan pengawasan klaim produk.",
        "Perubahan cuaca/iklim dan fluktuasi harga komoditas yang menekan daya beli.",
        "Produk tiruan dan persaingan harga di marketplace.",
        "Perubahan kebijakan/algoritma/biaya marketplace.",
    ],
)
tows(
    so="Perkuat positioning 'Klinik Tanaman + Produk Organik' dengan paket solusi per komoditas (bawang merah, cabai) yang menggabungkan produk perlindungan, nutrisi, dan konsultasi.",
    wo="Standarkan template halaman produk (volume, dosis, komposisi, legalitas, testimoni, biaya per tangki) dan rapikan penamaan serta ejaan.",
    st_="Gunakan layanan pendampingan dan komunitas sebagai pembeda untuk menghadapi pesaing murah; bangun testimoni dan data hasil uji.",
    wt="Diversifikasi kanal (Tokopedia/TikTok Shop, reseller kios tani, WhatsApp Business) dan siapkan prosedur pemeriksaan legalitas klaim.",
)
page_break()

# BAB 4
doc.add_heading("Bab 4  Ringkasan Portofolio 9 Produk", level=1)
para("Tabel berikut merangkum seluruh produk beserta fungsi, harga, dan peran strategis masing-masing dalam portofolio. Kolom 'estimasi biaya per tangki' dihitung dari harga dan dosis yang tertera di situs (hanya untuk produk yang volumenya jelas).")
table(
    ["No", "Produk", "Fungsi utama", "Harga", "Estimasi biaya per tangki 16 L", "Peran strategis"],
    [
        [1, "PK+ CTHI", "Fungisida–bakterisida–akarisida; sterilisasi lahan", "Rp 150.000", "Tidak dapat dihitung (volume tak tertulis)", "Produk solusi (masalah layu)"],
        [2, "M23 CTHI", "Fungisida/bakterisida nabati kontak-sistemik", "500 ml Rp 230.000; 1 L Rp 350.000", "±Rp 8.750–27.600 (tergantung ukuran & fase)", "Produk unggulan perlindungan"],
        [3, "Amino Booster", "Pupuk generatif: besar & lebat buah/umbi", "Rp 150.000", "Tidak dapat dihitung (volume tak tertulis)", "Produk unggulan hasil panen"],
        [4, "Amino Plant", "Pupuk organik cair + asam amino", "Rp 150.000 / 1 L", "±Rp 12.000", "Produk nutrisi dasar rutin"],
        [5, "SPP CTHI", "Insektisida nabati (hama ulat, thrips, wereng, dll.)", "500 ml Rp 235.000; 1 L Rp 375.000", "±Rp 15.000–28.200", "Produk unggulan perlindungan"],
        [6, "Trichoderma CTHI", "Agen hayati/fungisida organik", "Rp 100.000 / 1 L", "±Rp 8.000", "Produk pintu masuk preventif"],
        [7, "FIXSYA CTHI", "Penembus, perata, perekat (adjuvant)", "250 ml Rp 50.000; 500 ml Rp 100.000", "±Rp 3.200 (dosis 1 ml/L dari YouTube)", "Produk pelengkap/add-on"],
        [8, "POTASSIL CTHI", "Potassium silikat: penguat & penaik pH", "Rp 100.000 / 1 L", "±Rp 2.000", "Produk penguat tanaman"],
        [9, "KASIL CTHI", "Kalsium silikat: penguat daun & batang", "Rp 50.000 / 1 L", "±Rp 1.000 per 20 L", "Produk pintu masuk (harga termurah)"],
    ],
    widths=[0.9, 2.6, 3.6, 3.0, 3.4, 3.1],
    font=9,
)
doc.add_heading("4.1 Peta Harga", level=2)
para("Rentang harga katalog sangat lebar: Kasil Rp 50.000 (termurah) sampai SPP 1 L Rp 375.000 (termahal). Struktur ini memungkinkan strategi tangga produk (product ladder): pelanggan baru masuk lewat produk murah (Kasil, Fixsya 250 ml, Trichoderma, Potassil), lalu naik ke produk solusi (PK+, Amino Booster, M23, SPP).")
doc.add_heading("4.2 Kelompok Produk", level=2)
table(
    ["Kelompok", "Produk", "Logika pemasaran"],
    [
        ["Perlindungan penyakit", "PK+, M23, Trichoderma", "Paket 'Anti Layu / Anti Penyakit Jamur': preventif (Trichoderma) – sterilisasi (PK+) – kuratif (M23)."],
        ["Perlindungan hama", "SPP", "Produk solusi hama musiman; dipadukan dengan Fixsya."],
        ["Nutrisi & hasil panen", "Amino Plant, Amino Booster", "Paket nutrisi bertahap: vegetatif → generatif."],
        ["Penguat tanaman", "Potassil, Kasil", "Paket 'Tanaman Kokoh' – proteksi fisik dari hama, penyakit, dan stres."],
        ["Pelengkap semprot", "Fixsya", "Add-on untuk meningkatkan efektivitas semua produk semprot."],
    ],
    widths=[3.6, 4.4, 8.6],
)
page_break()

# BAB 5
doc.add_heading("Bab 5  Analisis SWOT per Produk", level=1)
para("Setiap subbab berisi: profil produk, manfaat dan aturan pakai, matriks SWOT, strategi TOWS, dan rekomendasi bauran pemasaran 4P.")
for i, p in enumerate(P):
    if i > 0:
        page_break()
    doc.add_heading(f"5.{p['no']}  {p['nama']}", level=2)
    para(p["tagline"], italic=True)
    doc.add_heading("a. Profil Produk", level=3)
    kv_table([
        ("Nama produk", p["nama"]),
        ("Kategori", p["kategori"]),
        ("Harga / kemasan", p["harga"]),
        ("Segmen sasaran", p["target"]),
        ("Halaman produk", p["url"]),
    ])
    para(p["deskripsi"])
    doc.add_heading("b. Manfaat Utama", level=3)
    bullets(p["manfaat"])
    doc.add_heading("c. Aturan Pakai dan Informasi Biaya", level=3)
    bullets(p["dosis"])
    doc.add_heading("d. Matriks SWOT", level=3)
    swot_matrix(p["S"], p["W"], p["O"], p["T"])
    doc.add_heading("e. Strategi TOWS", level=3)
    tows(p["so"], p["wo"], p["st_"], p["wt"])
    doc.add_heading("f. Rekomendasi Bauran Pemasaran (4P)", level=3)
    bullets(p["rekom"])
    y = YT[p["no"]]
    doc.add_heading("g. Materi dan Testimoni dari Kanal YouTube CTHI", level=3)
    para("Materi produk:", bold=True)
    bullets(y["materi"])
    para("Testimoni petani:", bold=True)
    if y["testi"]:
        table(
            ["Produk dipakai", "Petani / lokasi / komoditas", "Hasil yang disebutkan", "Tayangan", "Tautan"],
            [[TESTI[k][1], TESTI[k][2], TESTI[k][3], TESTI[k][4], TESTI[k][5] + k] for k in y["testi"]],
            widths=[2.6, 3.6, 5.0, 1.8, 3.6],
            font=8,
        )
    else:
        para("Tidak ditemukan testimoni khusus produk ini pada penelusuran kanal.", italic=True)
    para("Catatan: " + y["catatan"], italic=True)
page_break()

# BAB 6
doc.add_heading("Bab 6  Analisis Lintas Produk dan Prioritas Strategi", level=1)
doc.add_heading("6.1 Temuan Umum dari 9 Produk", level=2)
table(
    ["Aspek", "Temuan", "Dampak pemasaran"],
    [
        ["Kelengkapan informasi", "Volume kemasan tidak tertulis pada PK+ dan Amino Booster; dosis Fixsya tidak tertulis.", "Calon pembeli tidak bisa menghitung biaya dan keputusan beli tertunda."],
        ["Bukti sosial", "Di situs hanya Amino Booster yang menyematkan video testimoni; padahal kanal YouTube memiliki puluhan testimoni petani (playlist testimoni ±95 video).", "Bukti sudah tersedia tetapi belum dimanfaatkan pada halaman produk dan marketplace – peluang besar tanpa biaya produksi baru."],
        ["Konsistensi dosis", "Beberapa dosis berbeda antara situs dan YouTube (SPP, Amino Plant, Potassil); Fixsya tidak punya dosis di situs.", "Risiko salah pakai, keluhan, dan hilangnya kepercayaan; perlu satu sumber kebenaran."],
        ["Struktur harga", "Fixsya tidak ada diskon volume; M23 dan SPP memberi diskon ±20–24% pada 1 L.", "Perlu konsistensi insentif ukuran besar."],
        ["Kanal pembelian", "PK+ memakai tautan redirect YouTube; M23 memakai satu tautan Shopee yang sama untuk dua ukuran.", "Alur pembelian perlu diseragamkan (tautan langsung per ukuran) dan dicek berkala."],
        ["Penamaan", "Amino Booster vs Amino Plant, Potassil vs Kasil mirip.", "Risiko salah beli dan salah pakai; perlu tabel perbandingan."],
        ["Kualitas konten", "Salah ketik dan artikel terkait tidak relevan (topik AI pada produk SPP dan Amino Booster).", "Menurunkan kredibilitas halaman."],
        ["Keunggulan", "Dosis, manfaat, dan aturan pakai umumnya jelas; layanan konsultasi dan komunitas.", "Dapat dijadikan pembeda utama."],
    ],
    widths=[3.2, 7.2, 6.2],
)
doc.add_heading("6.2 Matriks Portofolio (Peran Produk)", level=2)
table(
    ["Peran", "Produk", "Strategi"],
    [
        ["Produk unggulan (hero)", "M23, SPP, Amino Booster", "Investasi promosi terbesar, testimoni, kampanye musiman."],
        ["Produk solusi", "PK+", "Edukasi dan bundling pemecahan masalah layu."],
        ["Produk pintu masuk", "Kasil, Trichoderma, Potassil, Fixsya 250 ml", "Menarik pelanggan baru, lalu upsell."],
        ["Produk rutin (repeat)", "Amino Plant, Kasil", "Langganan dan paket hemat."],
        ["Produk add-on", "Fixsya", "Cross-sell di setiap pembelian produk semprot."],
    ],
    widths=[4.0, 5.6, 7.0],
)
doc.add_heading("6.3 Ide Paket (Bundling) Prioritas", level=2)
table(
    ["Paket", "Isi", "Target & manfaat"],
    [
        ["Paket Anti Layu", "Trichoderma + PK+ + M23", "Petani bawang merah/cabai; pencegahan, sterilisasi, dan pengobatan layu serta mboler."],
        ["Paket Siaga Hama", "SPP + Fixsya", "Petani yang menghadapi ulat, thrips, wereng; efektivitas semprot lebih baik."],
        ["Paket Panen Maksimal", "Amino Booster + Kasil/Potassil", "Fase generatif; umbi/buah besar dan kokoh."],
        ["Paket Nutrisi Starter", "Amino Plant + Kasil", "Pelanggan baru, biaya rendah, pemakaian rutin."],
        ["Paket Tanaman Kokoh", "Potassil + Kasil", "Perlindungan dari cuaca ekstrem, hama, dan penyakit."],
    ],
    widths=[3.8, 5.2, 7.6],
)
doc.add_heading("6.4 Strategi Prioritas (Ringkasan)", level=2)
numbered([
    "Standarkan seluruh halaman produk (volume, dosis, komposisi, legalitas, biaya per tangki, testimoni, tautan beli langsung) dan seragamkan dosis dengan video YouTube.",
    "Sematkan testimoni dan video edukasi YouTube yang sudah ada pada halaman produk serta deskripsi Shopee.",
    "Kumpulkan testimoni video dan data hasil untuk produk unggulan (M23, SPP, PK+, Trichoderma).",
    "Luncurkan paket bundling musiman dengan komunikasi berbasis masalah petani.",
    "Aktifkan kanal tambahan (TikTok Shop/Tokopedia, reseller lokal) dan rapikan pengelolaan WhatsApp.",
    "Perkuat edukasi: tabel perbandingan produk mirip, panduan jadwal aplikasi, kalender tanam.",
    "Pantau legalitas klaim (izin edar/pendaftaran) agar komunikasi pemasaran aman.",
])
page_break()

# BAB 7 (YOUTUBE)
doc.add_heading("Bab 7  Materi dan Testimoni dari Kanal YouTube CTHI", level=1)
para("Bab ini merangkum materi produk, edukasi, dan testimoni petani dari kanal YouTube resmi CTHI sebagai pelengkap data situs. Seluruh klaim berasal dari video, deskripsi, transkrip, dan komentar yang dapat diakses saat pengambilan data.")
doc.add_heading("7.1 Profil Kanal", level=2)
kv_table([
    ("Nama kanal", "CTHI-Clinic Tanaman Hortikultura Indonesia"),
    ("Tautan", "https://www.youtube.com/@cthi-clinictanamanhortikul4853"),
    ("Deskripsi kanal", "\"Menuju pertanian yg tangguh dan sehat\""),
    ("Pelanggan", "±7,86 ribu"),
    ("Total video / tayangan", "±1.134 video; ±3.278.094 total tayangan"),
    ("Struktur konten", "487 video panjang, 556 Shorts, 35 daftar putar. Sekitar 350+ video panjang adalah update harga pasar harian (bawang merah, cabai, tomat, tembakau); sekitar 130 video lain berisi panduan produk, edukasi budidaya, dan testimoni petani."),
    ("Daftar putar penting", "'Dosis Aturan Pakai Produk CTHI' (11 video); 'Short Promotion Product' (27 Shorts); 'Testimoni Petani terhadap Penggunaan Produk CTHI' (±95 video); serta 8 daftar putar testimoni per komoditas."),
    ("Konsultasi & kontak (dari deskripsi video)", "Admin 081130700607; konsultan bapak Syahuri; toko resmi di Shopee untuk SPP, M23, Amino Plant, Amino Booster, PK+, Trichoderma, Fixsya, Kasil, Potassil, dan HR Repellen."),
])
doc.add_heading("7.2 Panduan Dosis Praktis (Video 'Dosis Aturan Pakai Produk CTHI')", level=2)
para("Video panduan dosis (" + YTU + "Ro8u1Gm-khI, ±2,2 ribu tayangan) memakai ukuran tutup botol CTHI: 1 tutup = 10 ml.")
table(
    ["Produk", "Dosis di video dosis YouTube"],
    [
        ["SPP dan M23", "Pencegahan 30–40 ml/tangki 16 L; pengendalian/pemberantasan 50–60 ml/tangki 16 L."],
        ["Amino Plant, Amino Booster, Trichoderma", "Semprot 5 ml/L; kocor 10 ml/L."],
        ["PK+", "Sterilisasi lahan 50–60 ml/tangki 16 L."],
        ["Perekat/penembus/perata (Fixsya/Adjustic)", "1 ml/L air."],
    ],
    widths=[6.0, 10.6],
)
doc.add_heading("7.3 Perbandingan Dosis: Situs vs YouTube", level=2)
para("Beberapa angka dosis tidak sama antar-sumber. Ini perlu diseragamkan karena memengaruhi hasil dan kepercayaan petani.")
table(
    ["Produk", "Situs", "YouTube", "Status"],
    [
        ["M23", "Pencegahan 25–35 ml; pemberantasan 50–60 ml/16 L", "Pencegahan 30–40 ml; pemberantasan 50–60 ml/16 L", "Sedikit berbeda (pencegahan)"],
        ["SPP", "Pencegahan 40–50 ml; pemberantasan 50–60 ml/16 L", "Pencegahan 30–40 ml; pemberantasan 50–60 ml/16 L", "Berbeda (pencegahan)"],
        ["Amino Plant", "Semprot 5 ml/L; kocor 10 ml/L", "Video dosis: 5 dan 10 ml/L; Short produk: semprot 1–2 ml/L, kocor 3–5 ml/L", "Tidak konsisten antar-video"],
        ["Amino Booster", "50 ml/16 L (semprot)", "Semprot 2–3 ml/L (±50 ml/16 L); kocor 7–10 ml/L", "Konsisten; kocor hanya di YouTube"],
        ["Potassil", "Semprot 20 ml/16 L; pH tanah 20 ml/20 L (kocor)", "Semprot 20 ml/16 L; kocor 2 ml/L", "Berbeda (kocor)"],
        ["Fixsya", "Dosis tidak tertulis", "1 ml/L", "Hanya di YouTube"],
        ["PK+", "Lahan 50–60 ml/16 L; daun 25 ml/16 L; kocor 5 ml/L", "Sama; ditambah 'aplikasi tunggal, jangan dicampur'", "Konsisten; catatan keselamatan hanya di YouTube"],
        ["Trichoderma", "Semprot 5 ml/L; kocor 10 ml/L", "Sama", "Konsisten"],
    ],
    widths=[2.6, 5.0, 5.6, 3.4],
    font=9,
)
doc.add_heading("7.4 Rekap Testimoni Petani", level=2)
para("Berikut testimoni yang berhasil dirangkum dari kanal. Hasil panen dan klaim adalah pernyataan petani/video dan dapat dipengaruhi faktor musim, varietas, dan perawatan lain.")
table(
    ["No", "Produk dipakai", "Petani / lokasi / komoditas", "Hasil yang disebutkan", "Tayangan", "Tautan"],
    [[i + 1, v[1], v[2], v[3], v[4], v[5] + k] for i, (k, v) in enumerate(TESTI.items())],
    widths=[0.8, 2.4, 3.4, 4.6, 1.8, 3.6],
    font=8,
)
doc.add_heading("7.5 Materi Edukasi Pilihan", level=2)
table(
    ["Topik", "Judul video (ringkas)", "Tayangan", "Tautan"],
    [
        ["Bawang merah – Fusarium/mboler", "Cara mengobati layu Fusarium pada bawang merah", "3 rb", YTU + "CAlwjLvFaLU"],
        ["Bawang merah – Fusarium/mboler", "Cegah bawang merah dari layu Fusarium/mboler", "1,4 rb", YTU + "5v5t0V9GHq4"],
        ["Bawang merah – Fusarium/mboler", "Panen sukses meski awalnya gagal akibat mboler/Fusarium & pH asam", "607", YTU + "JmWv7Cz_YWM"],
        ["Bawang merah – umbi", "Cara cepat membesarkan umbi dan warna merah cerah", "1,4 rb", YTU + "2_GiDU60RuA"],
        ["Bawang merah – umbi", "Rahasia umbi bawang merah super dan cepat berkembang", "2,7 rb", YTU + "BYkD-Tgs9i4"],
        ["Bawang merah – umbi", "Solusi umbi pucat kembali merah merona", "1 rb", YTU + "ou-ovfvd70E"],
        ["Bawang merah – hama", "Mengantisipasi ledakan hama thrips/gurem", "6,5 rb", YTU + "C0QheHZVmyI"],
        ["Bawang merah – hama", "Tanam bawang merah tanpa gurem atau ulat", "2 rb", YTU + "-S7M96mm9sk"],
        ["Bawang merah – bibit", "Bibit bawang merah dipeges atau tidak dipeges", "39 rb", YTU + "VuZ1oIxbSaE"],
        ["Bawang merah – usaha tani", "Pembahasan usaha tani bawang merah hemat biaya", "1,8 rb", YTU + "8LO21xhkH2Q"],
        ["Tembakau", "Menanam tembakau di musim kemarau/basah bebas penyakit", "13 rb", YTU + "qsP3K53UFts"],
        ["Tembakau", "Solusi tembakau kerdil pucuk kuning (kapur & organik)", "3 rb", YTU + "I0GPUaI6MCU"],
        ["Tembakau", "Tips daun tembakau tebal, berat, lebar", "732", YTU + "XFKbkWjWnKA"],
        ["Cabai", "Rahasia panen cabai merah premium", "778", YTU + "3T71OzmHIbU"],
        ["Cabai", "Tips mengatasi keriting daun cabai merah besar", "218", YTU + "zxqJHd2AGrw"],
        ["Cabai", "Ingin cabai merah besar dan panen melimpah", "1,1 rb", YTU + "QFZ7HBqFiIw"],
        ["Tomat", "Kunci sukses budidaya tomat", "226", YTU + "eNSIPWp8f0g"],
        ["Jagung", "Rahasia tongkol jagung lebih besar", "1,1 rb", YTU + "GCxnFqFn9QM"],
        ["Hama umum", "Pestisida ampuh pembasmi walang sangit, tungau, thrips", "212", YTU + "zMkY3qHDxsM"],
        ["Pencampuran obat", "Hati-hati mencampur obat pertanian sembarangan", "368", YTU + "2xG0eRVoofo"],
        ["Adjuvan", "Peringatan memakai perekat bila pestisida bersifat asam", "411", YTU + "ivzIPMImDKQ"],
        ["Silika/silikat", "Tutorial mengubah silika menjadi silikat larut air", "667", YTU + "NoBVyNBBKZA"],
    ],
    widths=[3.3, 7.0, 1.5, 4.8],
    font=8,
)
doc.add_heading("7.6 Temuan Pemasaran dari Kanal YouTube", level=2)
bullets([
    "Komoditas paling responsif: tembakau (video Pak Haji Robbani ±119 ribu tayangan), bawang merah, dan cabai. Tembakau perlu dimasukkan sebagai segmen sasaran utama Amino Plant dan SPP.",
    "Pertanyaan berulang di komentar: harga produk, dosis, jadwal semprot, varietas, dan kecocokan produk untuk komoditas lain (padi, embun bulu). Ini harus dijawab di halaman produk dan FAQ.",
    "Produk hampir selalu dipakai dalam kombinasi (Amino Plant + SPP; Amino Booster + Kasil + SPP; M23 + Trichoderma) – dasar kuat untuk bundling.",
    "Edukasi R&D (uji laboratorium, demo daun talas, silika vs silikat, peringatan pencampuran) membangun otoritas 'klinik tanaman' dan menjadi pembeda dari pesaing.",
    "Video harga pasar harian menarik audiens petani tetapi menenggelamkan video produk; perlu daftar putar dan sematan yang menonjolkan produk.",
    "Ada kritik/diskusi dosis di komentar (SPP untuk gurem) dan variasi dosis antar-video – risiko reputasi bila tidak diklarifikasi.",
])
doc.add_heading("7.7 SWOT Kanal YouTube sebagai Aset Pemasaran", level=2)
swot_matrix(
    S=["±7,86 ribu pelanggan dan ±3,28 juta tayangan.", "Banyak testimoni petani nyata dengan lokasi dan komoditas jelas.", "Edukasi ilmiah oleh tim R&D (uji lab, demo).", "Daftar putar dosis dan testimoni sudah tertata.", "Konten harga harian menjaga lalu lintas rutin."],
    W=["Video produk tenggelam oleh 350+ video harga.", "Dosis antar-video tidak selalu konsisten.", "Banyak video produk berpenayangan rendah (puluhan hingga ratusan).", "Testimoni belum terhubung langsung ke halaman produk/marketplace.", "Judul terkadang panjang dan kurang konsisten untuk SEO."],
    O=["Sematkan testimoni ke halaman produk dan Shopee.", "Ubah video terbaik (tembakau 119 rb) menjadi kampanye iklan/Shorts.", "Buat seri 'Paket' (Anti Layu, Siaga Hama, Panen Maksimal).", "Tambah komoditas lain (padi, melon, semangka, jagung) dengan testimoni.", "Tautkan deskripsi video ke tautan Shopee dan WhatsApp dengan UTM untuk melacak konversi."],
    T=["Algoritma YouTube mendorong konten berpenayangan tinggi, bukan produk.", "Kritik dosis di komentar dapat merusak citra.", "Pesaing membuat konten edukasi serupa.", "Klaim hasil panen yang dilebih-lebihkan berisiko jika tidak ada bukti dan izin edar."],
)
page_break()

# BAB 8 (rencana aksi)
doc.add_heading("Bab 8  Rencana Aksi Pemasaran 90 Hari", level=1)
table(
    ["Periode", "Fokus", "Aksi utama", "Indikator keberhasilan"],
    [
        ["Hari 1–30\n(Fondasi)", "Perbaiki konten & bukti", "Lengkapi data produk; seragamkan dosis web vs YouTube; sematkan testimoni YouTube yang sudah ada; perbaiki ejaan; susun tabel perbandingan produk mirip; perbaiki tautan beli.", "100% halaman produk lengkap; ≥ 5 testimoni baru; tautan beli berfungsi."],
        ["Hari 31–60\n(Aktivasi)", "Bundling & konten", "Luncurkan 3 paket utama; produksi video demo (sterilisasi, semprot hama, generatif); kampanye musiman.", "Penjualan paket ≥ 20% dari total; peningkatan klik ke Shopee/WhatsApp."],
        ["Hari 61–90\n(Ekspansi)", "Kanal & loyalitas", "Buka kanal tambahan/reseller; program langganan & referral komunitas; demplot bersama kelompok tani.", "Repeat order meningkat; anggota komunitas bertambah; 1–2 demplot berjalan."],
    ],
    widths=[2.6, 3.0, 6.4, 4.6],
)
doc.add_heading("8.1 Indikator Kinerja (KPI) yang Disarankan", level=2)
bullets([
    "Jumlah kunjungan halaman produk dan klik tombol 'Pesan produk' / 'Tanya via WhatsApp'.",
    "Rasio konversi (pesan WhatsApp → pembelian).",
    "Jumlah pesanan, nilai rata-rata pesanan (AOV), dan persentase pembelian paket.",
    "Repeat order rate dan jumlah anggota komunitas aktif.",
    "Jumlah testimoni/ulasan baru dan rating marketplace.",
    "Pertumbuhan pengikut dan view konten edukasi.",
])
page_break()

# BAB 8
doc.add_heading("Bab 9  Catatan dan Keterbatasan", level=1)
bullets([
    "Informasi produk diambil dari situs resmi CTHI dan kanal YouTube CTHI pada 10 Desember 2026; harga, ukuran, ketersediaan, dan jumlah tayangan dapat berubah sewaktu-waktu.",
    "Materi YouTube dirangkum dari deskripsi, transkrip, dan komentar video yang dapat diakses; judul beberapa video tampil dalam terjemahan otomatis (Inggris) dan klaim (komposisi, hasil panen, uji lab) adalah klaim narasumber/CTHI yang belum diverifikasi independen. Disarankan membuka tautan sumber untuk memastikan.",
    "Estimasi biaya per tangki adalah hasil hitungan analisis dari harga dan dosis yang tertera, bukan data resmi perusahaan; produk yang volumenya tidak tertulis tidak dihitung.",
    "Poin kelemahan dan ancaman ditulis dari sudut pandang analisis pemasaran; 'tidak terlihat di halaman' berarti informasi tidak ditemukan pada halaman situs, bukan berarti produk tidak memilikinya.",
    "Peluang dan ancaman bersifat umum dan perlu divalidasi dengan riset pasar, data penjualan, serta kondisi lapangan.",
    "Klaim agronomis (efektivitas, tanpa residu, aman) adalah klaim dari situs CTHI dan belum diverifikasi secara independen; komunikasi pemasaran sebaiknya selaras dengan izin edar dan regulasi yang berlaku.",
])

# footer page numbers
def add_page_number(section):
    p = section.footer.paragraphs[0]
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = p.add_run("SWOT Marketing Produk CTHI  |  Halaman ")
    run.font.size = Pt(9)
    r = p.add_run()
    r.font.size = Pt(9)
    for t_, txt in (("begin", None), (None, "PAGE"), ("end", None)):
        if t_:
            el = OxmlElement("w:fldChar")
            el.set(qn("w:fldCharType"), t_)
        else:
            el = OxmlElement("w:instrText")
            el.set(qn("xml:space"), "preserve")
            el.text = txt
        r._r.append(el)


add_page_number(sec)

out = r"d:\Project\StokkuCTHI\docs\SWOT_Marketing_Produk_CTHI.docx"
doc.save(out)
print("saved", out)
