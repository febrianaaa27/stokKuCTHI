-- ============================================================================
-- StokKu — Idempotent Seed Data (Deterministic UUIDs, PRD Section 5.4 & 7)
-- Ledger-consistent: SUM(mutasi_stok.jumlah_perubahan) === stok.jumlah
-- ============================================================================

insert into public.pengaturan (kunci, nilai) values
  ('global', '{"businessName":"CV.CLINIC TANAMAN HORTIKULTURA INDONESIA","businessAddress":"Perum Pajarakan Land Blok M, No 23, Desa Sukokerto Kec, Pajarakan, Kab, Probolinggo, 67281","businessPhone":"0812-0000-0000","footerLine1":"Terima kasih","footerLine2":"Simpan nota sebagai bukti","defaultPaperWidth":58}'::jsonb)
on conflict (kunci) do nothing;

insert into public.wilayah (id, nama, aktif) values
  ('10000000-0000-4000-8000-000000000002', 'Bandung Raya', true),
  ('10000000-0000-4000-8000-000000000003', 'Jabodetabek', true)
on conflict (id) do nothing;

-- 1 Admin (badar@gmail.com) + 2 User/Sales (rina.sales, budi.sales)
insert into public.pengguna (id, nama, username, password_hash, peran, aktif) values
  ('20000000-0000-4000-8000-000000000005', 'Badar', 'badar@gmail.com', 'seed_pending_badar', 'admin', true),
  ('20000000-0000-4000-8000-000000000002', 'Rina Kartika', 'rina.sales', 'seed_pending_reset', 'user', true),
  ('20000000-0000-4000-8000-000000000003', 'Budi Santoso', 'budi.sales', 'seed_pending_reset', 'user', true)
on conflict (id) do nothing;

insert into public.toko (id, nama, tipe, alamat, nama_pic, kontak_pic, wilayah_id, zona_waktu, aktif) values
  ('30000000-0000-4000-8000-000000000002', 'Toko Sejahtera Jaya', 'toko', 'Jl. Merdeka No. 12, Bandung', 'Rina Kartika', '0812-0000-0000', '10000000-0000-4000-8000-000000000002', 'WIB', true),
  ('30000000-0000-4000-8000-000000000003', 'Toko Makmur Sentosa', 'toko', 'Jl. Margonda Raya No. 88, Depok', 'Budi Santoso', '0813-8877-6655', '10000000-0000-4000-8000-000000000003', 'WIB', true),
  ('30000000-0000-4000-8000-000000000004', 'Toko Cabang Lama (Nonaktif)', 'toko', 'Jl. Asia Afrika No. 90, Bandung', 'Dedi Kurnia', '0815-9900-1122', '10000000-0000-4000-8000-000000000002', 'WIB', false)
on conflict (id) do nothing;

insert into public.produk (id, kode, nama, satuan, harga_jual, aktif) values
  ('40000000-0000-4000-8000-000000000001', 'PK-CTHI', 'PK+ CTHI', 'botol', 150000, true),
  ('40000000-0000-4000-8000-000000000002', 'M23-500ML', 'M23 CTHI 500ml', 'botol', 230000, true),
  ('40000000-0000-4000-8000-000000000003', 'M23-1L', 'M23 CTHI 1 Liter', 'botol', 350000, true),
  ('40000000-0000-4000-8000-000000000004', 'FXS-250ML', 'FIXSYA CTHI 250ml', 'botol', 50000, true),
  ('40000000-0000-4000-8000-000000000005', 'FXS-500ML', 'FIXSYA CTHI 500ml', 'botol', 100000, true),
  ('40000000-0000-4000-8000-000000000006', 'PTS-CTHI', 'POTASSIL CTHI', 'botol', 100000, true),
  ('40000000-0000-4000-8000-000000000007', 'KSL-1L', 'KASIL CTHI 1000ml', 'botol', 50000, true),
  ('40000000-0000-4000-8000-000000000008', 'AMP-1L', 'Amino Plant CTHI 1000ml', 'botol', 149981, true),
  ('40000000-0000-4000-8000-000000000009', 'TRD-1L', 'Trichoderma CTHI 1000ml', 'botol', 100000, true),
  ('40000000-0000-4000-8000-000000000010', 'SPP-500ML', 'SPP CTHI 500ml', 'botol', 235000, true),
  ('40000000-0000-4000-8000-000000000011', 'SPP-1L', 'SPP CTHI 1 Liter', 'botol', 375000, true),
  ('40000000-0000-4000-8000-000000000012', 'AMB-CTHI', 'AMINO BOOSTER CTHI', 'jerigen', 150000, true)
on conflict (id) do nothing;

-- Initialize clean 0 stock balances (no demo transactions or mutations)
insert into public.stok (toko_id, produk_id, jumlah, versi)
select t.id, p.id, 0, 1
from public.toko t
cross join public.produk p
on conflict (toko_id, produk_id) do nothing;
