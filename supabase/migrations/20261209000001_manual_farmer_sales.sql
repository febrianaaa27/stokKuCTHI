-- ============================================================================
-- StokKu — Manual Direct Farmer Sales (Non-Stock, Buyer Info, Discount & Bonus Gratis)
-- ============================================================================

create table if not exists public.penjualan_manual (
  id uuid primary key default gen_random_uuid(),
  nomor_nota text not null unique,
  petugas_id uuid not null references public.pengguna(id),
  nama_pembeli text not null,
  alamat_pembeli text not null,
  telepon_pembeli text not null,
  catatan text not null default '',
  subtotal_normal integer not null check (subtotal_normal >= 0),
  diskon_item integer not null default 0 check (diskon_item >= 0),
  diskon_nota_tipe text not null default 'none' check (diskon_nota_tipe in ('none', 'persen', 'nominal')),
  diskon_nota_nilai integer not null default 0 check (diskon_nota_nilai >= 0),
  diskon_nota_nominal integer not null default 0 check (diskon_nota_nominal >= 0),
  nilai_gratis integer not null default 0 check (nilai_gratis >= 0),
  total integer not null check (total >= 0),
  waktu_kejadian timestamptz not null default now(),
  dibuat_pada timestamptz not null default now()
);

create index if not exists penjualan_manual_petugas_waktu_idx
  on public.penjualan_manual (petugas_id, waktu_kejadian desc);

create table if not exists public.penjualan_manual_item (
  id uuid primary key default gen_random_uuid(),
  penjualan_id uuid not null references public.penjualan_manual(id) on delete cascade,
  produk_id uuid not null references public.produk(id),
  nama_produk text not null,
  satuan text not null default 'pcs',
  harga_normal integer not null check (harga_normal > 0),
  harga_satuan integer not null check (harga_satuan >= 0),
  qty integer not null check (qty > 0),
  is_gratis boolean not null default false,
  diskon_persen integer not null default 0 check (diskon_persen between 0 and 100),
  diskon_nominal integer not null default 0 check (diskon_nominal >= 0),
  jenis_diskon text not null default 'normal',
  subtotal integer not null check (subtotal >= 0)
);

create index if not exists penjualan_manual_item_penjualan_id_idx
  on public.penjualan_manual_item (penjualan_id);
create index if not exists penjualan_manual_item_produk_id_idx
  on public.penjualan_manual_item (produk_id);

alter table public.penjualan_manual enable row level security;
alter table public.penjualan_manual_item enable row level security;

drop policy if exists penjualan_manual_owner_or_admin_select on public.penjualan_manual;
create policy penjualan_manual_owner_or_admin_select on public.penjualan_manual
  for select to authenticated
  using (petugas_id = (select auth.uid()) or (((select auth.jwt()) -> 'app_metadata' ->> 'peran') = 'admin'));

drop policy if exists penjualan_manual_item_owner_or_admin_select on public.penjualan_manual_item;
create policy penjualan_manual_item_owner_or_admin_select on public.penjualan_manual_item
  for select to authenticated
  using (
    exists (
      select 1 from public.penjualan_manual pm
      where pm.id = penjualan_id
        and (pm.petugas_id = (select auth.uid()) or (((select auth.jwt()) -> 'app_metadata' ->> 'peran') = 'admin'))
    )
  );
