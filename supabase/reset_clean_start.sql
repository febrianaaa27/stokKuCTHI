-- ============================================================================
-- StokKu — Reset Transaksi & Rapikan Akun (Supabase SQL Editor)
-- Jalankan sekali di Supabase Dashboard -> SQL Editor:
--   1) Menghapus semua riwayat transaksi, item, mutasi stok, log audit & antrean
--   2) Mengatur stok seluruh toko & produk menjadi 0 (siap input dari awal)
--   3) Menyisakan tepat 1 Admin (badar@gmail.com) dan 2 User/Sales (rina.sales, budi.sales)
-- ============================================================================

begin;

-- Sementara nonaktifkan trigger append-only (NFR-S7) khusus untuk reset bersih
alter table public.mutasi_stok disable trigger mutasi_stok_no_update_delete;
alter table public.log_audit disable trigger log_audit_no_update_delete;

truncate table
  public.antrean_sinkronisasi,
  public.analitik_event,
  public.mutasi_stok,
  public.transaksi_item,
  public.transaksi,
  public.log_audit;

update public.stok
set jumlah = 0,
    versi = 1,
    diperbarui_pada = now();

insert into public.stok (toko_id, produk_id, jumlah, versi)
select t.id, p.id, 0, 1
from public.toko t
cross join public.produk p
on conflict (toko_id, produk_id) do nothing;

-- Hapus semua akun lain lebih dulu (termasuk rafi.admin & dedi.old)
delete from public.pengguna
where id not in (
  '20000000-0000-4000-8000-000000000005',
  '20000000-0000-4000-8000-000000000002',
  '20000000-0000-4000-8000-000000000003'
);

-- Pastikan akun Admin tunggal berusername 'badar@gmail.com' dengan password awal 'admin123'
insert into public.pengguna (id, nama, username, password_hash, peran, aktif, token_version)
values ('20000000-0000-4000-8000-000000000005', 'Badar', 'badar@gmail.com', 'seed_pending_badar', 'admin', true, 1)
on conflict (id) do update
set nama = 'Badar',
    username = 'badar@gmail.com',
    password_hash = 'seed_pending_badar',
    peran = 'admin',
    aktif = true,
    token_version = 1,
    diperbarui_pada = now();

-- Pastikan hanya 2 akun User/Sales aktif
insert into public.pengguna (id, nama, username, password_hash, peran, aktif, token_version) values
  ('20000000-0000-4000-8000-000000000002', 'Rina Kartika', 'rina.sales', 'seed_pending_reset', 'user', true, 1),
  ('20000000-0000-4000-8000-000000000003', 'Budi Santoso', 'budi.sales', 'seed_pending_reset', 'user', true, 1)
on conflict (id) do update
set peran = 'user',
    aktif = true,
    diperbarui_pada = now();

-- Perbarui PIC Gudang Pusat jika masih bernama Rafi Pratama
update public.toko
set nama_pic = 'Badar',
    diperbarui_pada = now()
where id = '30000000-0000-4000-8000-000000000001'
  and nama_pic = 'Rafi Pratama';

-- Aktifkan kembali trigger append-only (NFR-S7)
alter table public.mutasi_stok enable trigger mutasi_stok_no_update_delete;
alter table public.log_audit enable trigger log_audit_no_update_delete;

commit;

-- Verifikasi akhir: seharusnya 1 admin (badar@gmail.com), 2 user, 0 transaksi, 0 disrepansi
select peran, username, aktif from public.pengguna order by peran, username;
select count(*) as total_transaksi from public.transaksi;
select count(*) as total_discrepancies from public.stokku_integrity_check();
