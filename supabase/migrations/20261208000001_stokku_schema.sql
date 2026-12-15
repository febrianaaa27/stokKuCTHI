-- ============================================================================
-- StokKu — Supabase PostgreSQL Schema, Indexes, Triggers, RLS & Atomic RPCs
-- Faithful to prd.md Bagian 7 & Supabase Postgres Best Practices
-- ============================================================================

-- 1. Tables
create table if not exists public.wilayah (
  id uuid primary key default gen_random_uuid(),
  nama text not null,
  aktif boolean not null default true,
  dibuat_pada timestamptz not null default now()
);

create unique index if not exists wilayah_nama_lower_idx
  on public.wilayah (lower(nama));

create table if not exists public.pengaturan (
  kunci text primary key,
  nilai jsonb not null,
  diperbarui_pada timestamptz not null default now()
);

create table if not exists public.pengguna (
  id uuid primary key default gen_random_uuid(),
  nama text not null,
  username text not null,
  password_hash text not null,
  peran text not null check (peran in ('admin', 'user')),
  aktif boolean not null default true,
  token_version integer not null default 1,
  dibuat_pada timestamptz not null default now(),
  diperbarui_pada timestamptz not null default now()
);

create unique index if not exists pengguna_username_lower_idx
  on public.pengguna (lower(username));

create table if not exists public.toko (
  id uuid primary key default gen_random_uuid(),
  nama text not null,
  tipe text not null default 'toko' check (tipe in ('toko', 'gudang')),
  alamat text not null,
  nama_pic text not null,
  kontak_pic text not null,
  wilayah_id uuid not null references public.wilayah(id),
  zona_waktu text not null default 'WIB' check (zona_waktu in ('WIB', 'WITA', 'WIT')),
  header_nota text not null default '',
  versi integer not null default 1,
  aktif boolean not null default true,
  dibuat_pada timestamptz not null default now(),
  diperbarui_pada timestamptz not null default now()
);

-- F1-AC2: Store name unique within a region + FK index
create unique index if not exists toko_wilayah_nama_unique_idx
  on public.toko (wilayah_id, lower(nama));
create index if not exists toko_wilayah_id_idx
  on public.toko (wilayah_id);

create table if not exists public.produk (
  id uuid primary key default gen_random_uuid(),
  kode text not null,
  nama text not null,
  satuan text not null default 'pcs',
  harga_jual integer not null check (harga_jual > 0),
  aktif boolean not null default true,
  dibuat_pada timestamptz not null default now(),
  diperbarui_pada timestamptz not null default now()
);

create unique index if not exists produk_kode_upper_idx
  on public.produk (upper(kode));

create table if not exists public.stok (
  toko_id uuid not null references public.toko(id),
  produk_id uuid not null references public.produk(id),
  jumlah integer not null default 0 check (jumlah >= 0),
  versi integer not null default 1,
  diperbarui_pada timestamptz not null default now(),
  primary key (toko_id, produk_id)
);

-- FK index on produk_id (toko_id is leading column of PK)
create index if not exists stok_produk_id_idx
  on public.stok (produk_id);

create table if not exists public.transaksi (
  id uuid primary key default gen_random_uuid(),
  nomor_nota text not null unique,
  toko_id uuid not null references public.toko(id),
  petugas_id uuid not null references public.pengguna(id),
  nama_pembeli text not null default 'Umum',
  total integer not null check (total >= 0),
  status text not null default 'selesai' check (status in ('selesai', 'konflik_stok', 'dibatalkan')),
  catatan_konflik text,
  total_stok_toko_saat_itu integer not null default 0,
  waktu_kejadian timestamptz not null default now(),
  disinkronkan_pada timestamptz not null default now()
);

-- PRD 7.9 required indexes
create index if not exists transaksi_petugas_waktu_idx
  on public.transaksi (petugas_id, waktu_kejadian desc);
create index if not exists transaksi_toko_waktu_idx
  on public.transaksi (toko_id, waktu_kejadian desc);

create table if not exists public.transaksi_item (
  id uuid primary key default gen_random_uuid(),
  transaksi_id uuid not null references public.transaksi(id) on delete cascade,
  produk_id uuid not null references public.produk(id),
  nama_produk text not null,
  harga_satuan integer not null check (harga_satuan > 0),
  qty integer not null check (qty > 0),
  subtotal integer not null check (subtotal >= 0),
  sisa_setelah integer not null default 0
);

create index if not exists transaksi_item_transaksi_id_idx
  on public.transaksi_item (transaksi_id);
create index if not exists transaksi_item_produk_id_idx
  on public.transaksi_item (produk_id);

create table if not exists public.mutasi_stok (
  id uuid primary key default gen_random_uuid(),
  toko_id uuid not null references public.toko(id),
  produk_id uuid not null references public.produk(id),
  jenis text not null check (jenis in ('masuk', 'keluar', 'jual', 'koreksi', 'pembatalan')),
  jumlah_perubahan integer not null,
  stok_sebelum integer not null,
  stok_sesudah integer not null,
  batch_id uuid,
  transaksi_id uuid references public.transaksi(id),
  pengguna_id uuid not null references public.pengguna(id),
  catatan text not null default '',
  waktu_kejadian timestamptz not null default now(),
  dibuat_pada timestamptz not null default now()
);

-- PRD 7.9 + FK indexes
create index if not exists mutasi_stok_toko_produk_dibuat_idx
  on public.mutasi_stok (toko_id, produk_id, dibuat_pada desc);
create index if not exists mutasi_stok_produk_id_idx
  on public.mutasi_stok (produk_id);
create index if not exists mutasi_stok_transaksi_id_idx
  on public.mutasi_stok (transaksi_id);
create index if not exists mutasi_stok_pengguna_id_idx
  on public.mutasi_stok (pengguna_id);
create index if not exists mutasi_stok_batch_id_idx
  on public.mutasi_stok (batch_id) where batch_id is not null;

create table if not exists public.log_audit (
  id uuid primary key default gen_random_uuid(),
  pengguna_id uuid references public.pengguna(id),
  pengguna_nama text not null default '',
  aksi text not null,
  entitas text not null,
  entitas_id text,
  nilai_lama jsonb,
  nilai_baru jsonb,
  detail text not null default '',
  dibuat_pada timestamptz not null default now()
);

create index if not exists log_audit_pengguna_id_idx
  on public.log_audit (pengguna_id);
create index if not exists log_audit_dibuat_pada_idx
  on public.log_audit (dibuat_pada desc);

create table if not exists public.antrean_sinkronisasi (
  id uuid primary key default gen_random_uuid(),
  tx_id uuid references public.transaksi(id),
  petugas_id uuid references public.pengguna(id),
  label text not null,
  status text not null default 'menunggu' check (status in ('menunggu', 'berhasil', 'konflik_stok')),
  catatan_rekonsiliasi text,
  waktu_kejadian timestamptz not null default now()
);

create index if not exists antrean_sinkronisasi_tx_id_idx
  on public.antrean_sinkronisasi (tx_id);
create index if not exists antrean_sinkronisasi_petugas_id_idx
  on public.antrean_sinkronisasi (petugas_id);

create table if not exists public.analitik_event (
  id uuid primary key default gen_random_uuid(),
  event text not null check (event in ('tx_created', 'print_success', 'print_failed', 'sync_pending')),
  role text not null,
  toko_id uuid references public.toko(id),
  duration_ms integer,
  paper_width integer,
  dibuat_pada timestamptz not null default now()
);

create index if not exists analitik_event_toko_id_idx
  on public.analitik_event (toko_id);

-- 2. Append-Only Integrity Enforcement (NFR-S7 & PRD 7.9)
create or replace function public.stokku_prevent_append_only_tamper()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Tabel % bersifat append-only dan tidak dapat diubah atau dihapus (PRD NFR-S7)', tg_table_name;
end;
$$;

drop trigger if exists mutasi_stok_no_update_delete on public.mutasi_stok;
create trigger mutasi_stok_no_update_delete
  before update or delete on public.mutasi_stok
  for each row execute function public.stokku_prevent_append_only_tamper();

drop trigger if exists log_audit_no_update_delete on public.log_audit;
create trigger log_audit_no_update_delete
  before update or delete on public.log_audit
  for each row execute function public.stokku_prevent_append_only_tamper();

-- Revoke UPDATE & DELETE from non-admin Postgres roles (PRD 7.9)
revoke update, delete on public.mutasi_stok, public.log_audit from anon, authenticated;

-- 3. Row-Level Security (RLS) on all public tables
alter table public.wilayah enable row level security;
alter table public.pengaturan enable row level security;
alter table public.pengguna enable row level security;
alter table public.toko enable row level security;
alter table public.produk enable row level security;
alter table public.stok enable row level security;
alter table public.transaksi enable row level security;
alter table public.transaksi_item enable row level security;
alter table public.mutasi_stok enable row level security;
alter table public.log_audit enable row level security;
alter table public.antrean_sinkronisasi enable row level security;
alter table public.analitik_event enable row level security;

-- Helper predicates using app_metadata (never user_metadata, never auth.role())
drop policy if exists wilayah_read_auth on public.wilayah;
create policy wilayah_read_auth on public.wilayah
  for select to authenticated
  using (aktif = true or (((select auth.jwt()) -> 'app_metadata' ->> 'peran') = 'admin'));

drop policy if exists wilayah_admin_write on public.wilayah;
create policy wilayah_admin_write on public.wilayah
  for all to authenticated
  using (((select auth.jwt()) -> 'app_metadata' ->> 'peran') = 'admin')
  with check (((select auth.jwt()) -> 'app_metadata' ->> 'peran') = 'admin');

drop policy if exists pengaturan_read_auth on public.pengaturan;
create policy pengaturan_read_auth on public.pengaturan
  for select to authenticated using (true);

drop policy if exists pengaturan_admin_write on public.pengaturan;
create policy pengaturan_admin_write on public.pengaturan
  for all to authenticated
  using (((select auth.jwt()) -> 'app_metadata' ->> 'peran') = 'admin')
  with check (((select auth.jwt()) -> 'app_metadata' ->> 'peran') = 'admin');

drop policy if exists pengguna_self_or_admin_select on public.pengguna;
create policy pengguna_self_or_admin_select on public.pengguna
  for select to authenticated
  using (id = (select auth.uid()) or (((select auth.jwt()) -> 'app_metadata' ->> 'peran') = 'admin'));

drop policy if exists pengguna_admin_write on public.pengguna;
create policy pengguna_admin_write on public.pengguna
  for all to authenticated
  using (((select auth.jwt()) -> 'app_metadata' ->> 'peran') = 'admin')
  with check (((select auth.jwt()) -> 'app_metadata' ->> 'peran') = 'admin');

drop policy if exists toko_read_auth on public.toko;
create policy toko_read_auth on public.toko
  for select to authenticated
  using (aktif = true or (((select auth.jwt()) -> 'app_metadata' ->> 'peran') = 'admin'));

drop policy if exists toko_admin_write on public.toko;
create policy toko_admin_write on public.toko
  for all to authenticated
  using (((select auth.jwt()) -> 'app_metadata' ->> 'peran') = 'admin')
  with check (((select auth.jwt()) -> 'app_metadata' ->> 'peran') = 'admin');

drop policy if exists produk_read_auth on public.produk;
create policy produk_read_auth on public.produk
  for select to authenticated
  using (aktif = true or (((select auth.jwt()) -> 'app_metadata' ->> 'peran') = 'admin'));

drop policy if exists produk_admin_write on public.produk;
create policy produk_admin_write on public.produk
  for all to authenticated
  using (((select auth.jwt()) -> 'app_metadata' ->> 'peran') = 'admin')
  with check (((select auth.jwt()) -> 'app_metadata' ->> 'peran') = 'admin');

drop policy if exists stok_read_auth on public.stok;
create policy stok_read_auth on public.stok
  for select to authenticated
  using (
    exists (
      select 1 from public.toko t
      where t.id = toko_id
        and (t.aktif = true or (((select auth.jwt()) -> 'app_metadata' ->> 'peran') = 'admin'))
    )
  );

drop policy if exists transaksi_owner_or_admin_select on public.transaksi;
create policy transaksi_owner_or_admin_select on public.transaksi
  for select to authenticated
  using (petugas_id = (select auth.uid()) or (((select auth.jwt()) -> 'app_metadata' ->> 'peran') = 'admin'));

drop policy if exists transaksi_item_owner_or_admin_select on public.transaksi_item;
create policy transaksi_item_owner_or_admin_select on public.transaksi_item
  for select to authenticated
  using (
    exists (
      select 1 from public.transaksi tr
      where tr.id = transaksi_id
        and (tr.petugas_id = (select auth.uid()) or (((select auth.jwt()) -> 'app_metadata' ->> 'peran') = 'admin'))
    )
  );

drop policy if exists mutasi_owner_or_admin_select on public.mutasi_stok;
create policy mutasi_owner_or_admin_select on public.mutasi_stok
  for select to authenticated
  using (
    (pengguna_id = (select auth.uid()) and jenis in ('keluar', 'jual'))
    or (((select auth.jwt()) -> 'app_metadata' ->> 'peran') = 'admin')
  );

drop policy if exists log_audit_admin_select on public.log_audit;
create policy log_audit_admin_select on public.log_audit
  for select to authenticated
  using (((select auth.jwt()) -> 'app_metadata' ->> 'peran') = 'admin');

drop policy if exists antrean_owner_or_admin_select on public.antrean_sinkronisasi;
create policy antrean_owner_or_admin_select on public.antrean_sinkronisasi
  for select to authenticated
  using (petugas_id = (select auth.uid()) or (((select auth.jwt()) -> 'app_metadata' ->> 'peran') = 'admin'));

drop policy if exists analitik_insert_auth on public.analitik_event;
create policy analitik_insert_auth on public.analitik_event
  for insert to authenticated with check (true);

drop policy if exists analitik_admin_select on public.analitik_event;
create policy analitik_admin_select on public.analitik_event
  for select to authenticated
  using (((select auth.jwt()) -> 'app_metadata' ->> 'peran') = 'admin');

-- 4. Atomic Transactional RPCs (PRD 7.9 & NFR-R4)
create or replace function public.stokku_restock_batch(
  p_batch_id uuid,
  p_toko_id uuid,
  p_pengguna_id uuid,
  p_items jsonb,
  p_catatan text default 'Restock Admin',
  p_waktu timestamptz default now()
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_store_aktif boolean;
  v_store_nama text;
  v_user_nama text;
  v_user_peran text;
  v_item jsonb;
  v_prod_id uuid;
  v_qty integer;
  v_prod_aktif boolean;
  v_before integer;
  v_after integer;
begin
  select peran, nama into v_user_peran, v_user_nama
  from public.pengguna where id = p_pengguna_id and aktif = true;
  if v_user_peran is distinct from 'admin' then
    raise exception '403 Forbidden: hanya Admin aktif yang dapat melakukan restock';
  end if;

  if exists (select 1 from public.mutasi_stok where batch_id = p_batch_id) then
    return jsonb_build_object('batch_id', p_batch_id, 'deduplicated', true);
  end if;

  select aktif, nama into v_store_aktif, v_store_nama
  from public.toko where id = p_toko_id;
  if v_store_aktif is not true then
    raise exception 'Lokasi tujuan nonaktif atau tidak ditemukan';
  end if;

  for v_item in select * from jsonb_array_elements(p_items) order by (value->>'produk_id') loop
    v_prod_id := (v_item->>'produk_id')::uuid;
    v_qty := (v_item->>'qty')::integer;
    if v_qty is null or v_qty <= 0 then
      raise exception 'Kuantitas restock harus > 0';
    end if;

    select aktif into v_prod_aktif from public.produk where id = v_prod_id;
    if v_prod_aktif is not true then
      raise exception 'Produk % nonaktif atau tidak ditemukan', v_prod_id;
    end if;

    insert into public.stok (toko_id, produk_id, jumlah, versi, diperbarui_pada)
    values (p_toko_id, v_prod_id, 0, 1, now())
    on conflict (toko_id, produk_id) do nothing;

    select jumlah into v_before from public.stok
    where toko_id = p_toko_id and produk_id = v_prod_id
    for update;

    v_after := v_before + v_qty;
    update public.stok
    set jumlah = v_after, versi = versi + 1, diperbarui_pada = now()
    where toko_id = p_toko_id and produk_id = v_prod_id;

    insert into public.mutasi_stok (
      toko_id, produk_id, jenis, jumlah_perubahan, stok_sebelum, stok_sesudah,
      batch_id, pengguna_id, catatan, waktu_kejadian, dibuat_pada
    ) values (
      p_toko_id, v_prod_id, 'masuk', v_qty, v_before, v_after,
      p_batch_id, p_pengguna_id, coalesce(nullif(p_catatan, ''), 'Restock Admin'), p_waktu, now()
    );
  end loop;

  insert into public.log_audit (pengguna_id, pengguna_nama, aksi, entitas, entitas_id, nilai_baru, detail)
  values (
    p_pengguna_id, v_user_nama, 'restock.simpan', 'mutasi_stok', p_batch_id::text,
    jsonb_build_object('batch_id', p_batch_id, 'toko_id', p_toko_id, 'baris', jsonb_array_length(p_items)),
    format('Restock ke %s', v_store_nama)
  );

  return jsonb_build_object('batch_id', p_batch_id, 'deduplicated', false);
end;
$$;

create or replace function public.stokku_stock_out(
  p_toko_id uuid,
  p_produk_id uuid,
  p_pengguna_id uuid,
  p_qty integer,
  p_catatan text default 'Pengambilan',
  p_expected_versi integer default null,
  p_waktu timestamptz default now()
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_cur integer;
  v_ver integer;
begin
  if p_qty is null or p_qty <= 0 then
    raise exception 'Kuantitas harus > 0';
  end if;

  select s.jumlah, s.versi into v_cur, v_ver
  from public.stok s
  join public.toko t on t.id = s.toko_id and t.aktif = true
  join public.produk p on p.id = s.produk_id and p.aktif = true
  where s.toko_id = p_toko_id and s.produk_id = p_produk_id
  for update of s;

  if v_cur is null then
    raise exception 'Toko atau produk tidak aktif / tidak ditemukan';
  end if;
  if p_expected_versi is not null and v_ver <> p_expected_versi then
    raise exception 'STALE_VERSION: stok berubah';
  end if;
  if p_qty > v_cur then
    raise exception 'Stok tersisa %', v_cur;
  end if;

  update public.stok
  set jumlah = v_cur - p_qty, versi = versi + 1, diperbarui_pada = now()
  where toko_id = p_toko_id and produk_id = p_produk_id;

  insert into public.mutasi_stok (
    toko_id, produk_id, jenis, jumlah_perubahan, stok_sebelum, stok_sesudah,
    pengguna_id, catatan, waktu_kejadian, dibuat_pada
  ) values (
    p_toko_id, p_produk_id, 'keluar', -p_qty, v_cur, v_cur - p_qty,
    p_pengguna_id, coalesce(p_catatan, 'Pengambilan'), p_waktu, now()
  );

  return jsonb_build_object('stok_sebelum', v_cur, 'stok_sesudah', v_cur - p_qty, 'versi', v_ver + 1);
end;
$$;

create or replace function public.stokku_integrity_check()
returns table (
  toko_id uuid,
  produk_id uuid,
  stok_jumlah integer,
  mutasi_sum bigint
)
language sql
security invoker
set search_path = ''
as $$
  select
    s.toko_id,
    s.produk_id,
    s.jumlah as stok_jumlah,
    coalesce(sum(m.jumlah_perubahan), 0) as mutasi_sum
  from public.stok s
  left join public.mutasi_stok m
    on m.toko_id = s.toko_id and m.produk_id = s.produk_id
  group by s.toko_id, s.produk_id, s.jumlah
  having s.jumlah < 0 or s.jumlah <> coalesce(sum(m.jumlah_perubahan), 0);
$$;

create or replace function public.stokku_record_sale(
  p_tx_id uuid,
  p_nomor_nota text,
  p_toko_id uuid,
  p_petugas_id uuid,
  p_nama_pembeli text,
  p_items jsonb,
  p_waktu timestamptz default now(),
  p_allow_offline_conflict boolean default false
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_peran text;
  v_store_aktif boolean;
  v_item jsonb;
  v_prod_id uuid;
  v_qty integer;
  v_price integer;
  v_master_price integer;
  v_prod_nama text;
  v_prod_aktif boolean;
  v_cur_qty integer;
  v_total integer := 0;
  v_conflict_msg text := null;
  v_total_toko integer := 0;
begin
  if exists (select 1 from public.transaksi where id = p_tx_id) then
    return jsonb_build_object('tx_id', p_tx_id, 'deduplicated', true);
  end if;

  select peran into v_user_peran from public.pengguna where id = p_petugas_id and aktif = true;
  if v_user_peran is null then
    raise exception 'Akun petugas tidak aktif atau tidak ditemukan';
  end if;

  select aktif into v_store_aktif from public.toko where id = p_toko_id;
  if v_store_aktif is not true then
    raise exception 'Toko sumber tidak aktif atau tidak ditemukan';
  end if;

  -- Lock stock rows in deterministic produk_id order to prevent deadlocks
  perform 1 from public.stok s
  where s.toko_id = p_toko_id
    and s.produk_id in (select (elem->>'produk_id')::uuid from jsonb_array_elements(p_items) elem)
  order by s.produk_id
  for update;

  for v_item in select * from jsonb_array_elements(p_items) order by (value->>'produk_id') loop
    v_prod_id := (v_item->>'produk_id')::uuid;
    v_qty := (v_item->>'qty')::integer;
    if v_qty is null or v_qty <= 0 then
      raise exception 'Kuantitas produk harus > 0';
    end if;

    select nama, harga_jual, aktif into v_prod_nama, v_master_price, v_prod_aktif
    from public.produk where id = v_prod_id;
    if v_prod_aktif is not true then
      raise exception 'Produk % tidak aktif atau tidak ditemukan', v_prod_id;
    end if;

    select jumlah into v_cur_qty from public.stok
    where toko_id = p_toko_id and produk_id = v_prod_id;
    v_cur_qty := coalesce(v_cur_qty, 0);

    if v_qty > v_cur_qty then
      v_conflict_msg := format('%s: stok tersisa %s, diminta %s', v_prod_nama, v_cur_qty, v_qty);
      if not p_allow_offline_conflict then
        raise exception 'Stok tidak mencukupi (%)', v_conflict_msg;
      end if;
    end if;

    -- F4-AC2: User price locked to master product price
    v_price := case
      when v_user_peran = 'admin' and (v_item->>'harga_khusus') is not null and (v_item->>'harga_khusus')::integer > 0
        then (v_item->>'harga_khusus')::integer
      else v_master_price
    end;
    v_total := v_total + (v_qty * v_price);
  end loop;

  if v_conflict_msg is not null and p_allow_offline_conflict then
    select coalesce(sum(jumlah), 0) into v_total_toko from public.stok where toko_id = p_toko_id;
    insert into public.transaksi (
      id, nomor_nota, toko_id, petugas_id, nama_pembeli, total, status, catatan_konflik,
      total_stok_toko_saat_itu, waktu_kejadian, disinkronkan_pada
    ) values (
      p_tx_id, p_nomor_nota, p_toko_id, p_petugas_id,
      coalesce(nullif(trim(p_nama_pembeli), ''), 'Umum'),
      v_total, 'konflik_stok', v_conflict_msg, v_total_toko, p_waktu, now()
    );
    insert into public.antrean_sinkronisasi (tx_id, petugas_id, label, status, waktu_kejadian)
    values (p_tx_id, p_petugas_id, format('Konflik Offline %s — %s', p_nomor_nota, v_conflict_msg), 'konflik_stok', p_waktu);

    return jsonb_build_object('tx_id', p_tx_id, 'conflict', true, 'detail', v_conflict_msg);
  end if;

  insert into public.transaksi (
    id, nomor_nota, toko_id, petugas_id, nama_pembeli, total, status, waktu_kejadian, disinkronkan_pada
  ) values (
    p_tx_id, p_nomor_nota, p_toko_id, p_petugas_id,
    coalesce(nullif(trim(p_nama_pembeli), ''), 'Umum'),
    v_total, 'selesai', p_waktu, now()
  );

  for v_item in select * from jsonb_array_elements(p_items) order by (value->>'produk_id') loop
    v_prod_id := (v_item->>'produk_id')::uuid;
    v_qty := (v_item->>'qty')::integer;
    select nama, harga_jual into v_prod_nama, v_master_price from public.produk where id = v_prod_id;
    v_price := case
      when v_user_peran = 'admin' and (v_item->>'harga_khusus') is not null and (v_item->>'harga_khusus')::integer > 0
        then (v_item->>'harga_khusus')::integer
      else v_master_price
    end;

    select jumlah into v_cur_qty from public.stok where toko_id = p_toko_id and produk_id = v_prod_id;

    update public.stok
    set jumlah = v_cur_qty - v_qty, versi = versi + 1, diperbarui_pada = now()
    where toko_id = p_toko_id and produk_id = v_prod_id;

    insert into public.transaksi_item (transaksi_id, produk_id, nama_produk, harga_satuan, qty, subtotal, sisa_setelah)
    values (p_tx_id, v_prod_id, v_prod_nama, v_price, v_qty, v_qty * v_price, v_cur_qty - v_qty);

    insert into public.mutasi_stok (
      toko_id, produk_id, jenis, jumlah_perubahan, stok_sebelum, stok_sesudah,
      transaksi_id, pengguna_id, catatan, waktu_kejadian, dibuat_pada
    ) values (
      p_toko_id, v_prod_id, 'jual', -v_qty, v_cur_qty, v_cur_qty - v_qty,
      p_tx_id, p_petugas_id, format('Nota %s', p_nomor_nota), p_waktu, now()
    );
  end loop;

  select coalesce(sum(jumlah), 0) into v_total_toko from public.stok where toko_id = p_toko_id;
  update public.transaksi set total_stok_toko_saat_itu = v_total_toko where id = p_tx_id;

  return jsonb_build_object('tx_id', p_tx_id, 'conflict', false, 'total', v_total);
end;
$$;
