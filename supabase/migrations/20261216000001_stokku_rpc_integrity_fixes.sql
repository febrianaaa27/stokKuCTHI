-- ============================================================================
-- StokKu — RPC & Trigger Integrity Fixes (Follow-up Migration)
-- 0. Idempotently ensures prerequisite soft-delete & discount schema exists
--    if earlier feature migrations were not yet executed in SQL Editor.
-- 1. Fixes mutasi_stok.toko_id bug in stokku_record_sale (was inserting p_tx_id).
-- 2. Guards empty-string integer casts, clamps diskon_persen [0..99],
--    excludes soft-deleted stores/users, and records transaksi_item rows +
--    queue_id even on offline stock conflicts.
-- 3. Updates stokku_enforce_unique_store_per_region trigger function to ignore
--    soft-deleted stores (t.dihapus_pada is null).
-- ============================================================================

-- Prerequisite soft-delete columns & partial unique indexes (20261209000002/03)
alter table public.toko
  add column if not exists dihapus_pada timestamptz;

drop index if exists public.toko_wilayah_nama_unique_idx;
create unique index if not exists toko_wilayah_nama_unique_idx
  on public.toko (wilayah_id, lower(nama))
  where dihapus_pada is null;

alter table public.pengguna
  add column if not exists dihapus_pada timestamptz;

drop index if exists public.pengguna_username_lower_idx;
create unique index if not exists pengguna_username_lower_idx
  on public.pengguna (lower(username))
  where dihapus_pada is null;

-- Prerequisite discount columns referenced by stokku_record_sale (20261208000004)
alter table public.produk
  add column if not exists diskon_perusahaan_persen integer not null default 0 check (diskon_perusahaan_persen between 0 and 99),
  add column if not exists diskon_perusahaan_nominal integer not null default 0 check (diskon_perusahaan_nominal >= 0),
  add column if not exists grosir_min_qty integer not null default 0 check (grosir_min_qty = 0 or grosir_min_qty >= 2),
  add column if not exists grosir_diskon_persen integer not null default 0 check (grosir_diskon_persen between 0 and 99),
  add column if not exists grosir_diskon_nominal integer not null default 0 check (grosir_diskon_nominal >= 0);

alter table public.transaksi
  add column if not exists total_diskon integer not null default 0 check (total_diskon >= 0);

alter table public.transaksi_item
  add column if not exists harga_normal integer,
  add column if not exists diskon_persen integer not null default 0 check (diskon_persen between 0 and 99),
  add column if not exists diskon_nominal integer not null default 0 check (diskon_nominal >= 0),
  add column if not exists jenis_diskon text not null default 'normal';

create or replace function public.stokku_enforce_unique_store_per_region()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_region_nama text;
begin
  new.nama := btrim(regexp_replace(coalesce(new.nama, ''), '\s+', ' ', 'g'));

  if new.nama = '' then
    raise exception 'Nama toko wajib diisi (F1-AC1).' using errcode = '23514';
  end if;

  if new.dihapus_pada is null and exists (
    select 1
    from public.toko t
    where t.wilayah_id = new.wilayah_id
      and t.id <> new.id
      and t.dihapus_pada is null
      and lower(t.nama) = lower(new.nama)
  ) then
    select w.nama into v_region_nama from public.wilayah w where w.id = new.wilayah_id;
    raise exception 'Nama toko "%" sudah terdaftar di wilayah "%". Gunakan nama lain atau pilih wilayah berbeda.',
      new.nama, coalesce(v_region_nama, new.wilayah_id::text)
      using errcode = '23505';
  end if;

  return new;
end;
$$;

drop trigger if exists toko_unique_per_region_trg on public.toko;
create trigger toko_unique_per_region_trg
  before insert or update of nama, wilayah_id, dihapus_pada on public.toko
  for each row execute function public.stokku_enforce_unique_store_per_region();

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
  v_co_disc_pct integer;
  v_co_disc_nom integer;
  v_ws_min_qty integer;
  v_ws_disc_pct integer;
  v_ws_disc_nom integer;
  v_use_co_disc boolean;
  v_manual_pct integer;
  v_manual_nom integer;
  v_harga_khusus integer;
  v_queue_id uuid;
  v_is_conflict boolean := false;
  v_sisa integer;
  v_disc_unit integer;
  v_co_disc_unit integer;
  v_best_pct integer;
  v_disc_kind text;
  v_prod_nama text;
  v_prod_aktif boolean;
  v_cur_qty integer;
  v_total integer := 0;
  v_total_diskon integer := 0;
  v_conflict_msg text := null;
  v_total_toko integer := 0;
begin
  if exists (select 1 from public.transaksi where id = p_tx_id) then
    return jsonb_build_object('tx_id', p_tx_id, 'deduplicated', true);
  end if;

  select peran into v_user_peran
  from public.pengguna
  where id = p_petugas_id and aktif = true and dihapus_pada is null;
  if v_user_peran is null then
    raise exception 'Akun petugas tidak aktif atau tidak ditemukan';
  end if;

  select aktif into v_store_aktif
  from public.toko
  where id = p_toko_id and dihapus_pada is null;
  if v_store_aktif is not true then
    raise exception 'Toko sumber tidak aktif atau tidak ditemukan';
  end if;

  perform 1 from public.stok s
  where s.toko_id = p_toko_id
    and s.produk_id in (select (elem->>'produk_id')::uuid from jsonb_array_elements(p_items) elem)
  order by s.produk_id
  for update;

  for v_item in select * from jsonb_array_elements(p_items) order by (value->>'produk_id') loop
    v_prod_id := (v_item->>'produk_id')::uuid;
    v_qty := nullif(btrim(coalesce(v_item->>'qty', '')), '')::integer;
    if v_qty is null or v_qty <= 0 then
      raise exception 'Kuantitas produk harus > 0';
    end if;

    select nama, harga_jual, diskon_perusahaan_persen, diskon_perusahaan_nominal,
           grosir_min_qty, grosir_diskon_persen, grosir_diskon_nominal, aktif
    into v_prod_nama, v_master_price, v_co_disc_pct, v_co_disc_nom,
         v_ws_min_qty, v_ws_disc_pct, v_ws_disc_nom, v_prod_aktif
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

    v_harga_khusus := nullif(btrim(coalesce(v_item->>'harga_khusus', '')), '')::integer;
    v_manual_pct := nullif(btrim(coalesce(v_item->>'diskon_manual_persen', '')), '')::integer;
    v_manual_nom := nullif(btrim(coalesce(v_item->>'diskon_manual_nominal', '')), '')::integer;

    if v_user_peran = 'admin' and v_harga_khusus is not null and v_harga_khusus > 0 then
      v_price := v_harga_khusus;
    elsif v_manual_pct is not null and v_manual_pct between 0 and 99 then
      v_price := greatest(1, round((v_master_price::numeric * (100 - v_manual_pct)) / 100.0)::integer);
    elsif v_manual_nom is not null and v_manual_nom >= 0 then
      v_manual_nom := least(greatest(0, v_master_price - 1), v_manual_nom);
      v_price := greatest(1, v_master_price - v_manual_nom);
    else
      v_use_co_disc := coalesce(nullif(btrim(coalesce(v_item->>'pakai_diskon_perusahaan', '')), '')::boolean, true);
      v_co_disc_unit := 0;
      if v_use_co_disc then
        if coalesce(v_co_disc_nom, 0) > 0 and v_co_disc_nom < v_master_price then
          v_co_disc_unit := v_co_disc_nom;
        elsif coalesce(v_co_disc_pct, 0) > 0 then
          v_co_disc_unit := least(v_master_price - 1, round((v_master_price::numeric * v_co_disc_pct) / 100.0)::integer);
        end if;
      end if;

      v_disc_unit := v_co_disc_unit;
      v_price := greatest(1, v_master_price - v_disc_unit);
    end if;

    v_total := v_total + (v_qty * v_price);
    v_total_diskon := v_total_diskon + greatest(0, v_master_price - v_price) * v_qty;
  end loop;

  v_is_conflict := (v_conflict_msg is not null and p_allow_offline_conflict);
  select coalesce(sum(jumlah), 0) into v_total_toko from public.stok where toko_id = p_toko_id;

  insert into public.transaksi (
    id, nomor_nota, toko_id, petugas_id, nama_pembeli, total, total_diskon,
    status, catatan_konflik, total_stok_toko_saat_itu, waktu_kejadian, disinkronkan_pada
  ) values (
    p_tx_id, p_nomor_nota, p_toko_id, p_petugas_id,
    coalesce(nullif(trim(p_nama_pembeli), ''), 'Umum'),
    v_total, v_total_diskon,
    case when v_is_conflict then 'konflik_stok' else 'selesai' end,
    case when v_is_conflict then v_conflict_msg else null end,
    v_total_toko, p_waktu, now()
  );

  for v_item in select * from jsonb_array_elements(p_items) order by (value->>'produk_id') loop
    v_prod_id := (v_item->>'produk_id')::uuid;
    v_qty := nullif(btrim(coalesce(v_item->>'qty', '')), '')::integer;
    select nama, harga_jual, diskon_perusahaan_persen, diskon_perusahaan_nominal,
           grosir_min_qty, grosir_diskon_persen, grosir_diskon_nominal
    into v_prod_nama, v_master_price, v_co_disc_pct, v_co_disc_nom,
         v_ws_min_qty, v_ws_disc_pct, v_ws_disc_nom
    from public.produk where id = v_prod_id;

    v_harga_khusus := nullif(btrim(coalesce(v_item->>'harga_khusus', '')), '')::integer;
    v_manual_pct := nullif(btrim(coalesce(v_item->>'diskon_manual_persen', '')), '')::integer;
    v_manual_nom := nullif(btrim(coalesce(v_item->>'diskon_manual_nominal', '')), '')::integer;

    if v_user_peran = 'admin' and v_harga_khusus is not null and v_harga_khusus > 0 then
      v_price := v_harga_khusus;
      v_best_pct := case when v_price < v_master_price and v_master_price > 0
        then least(99, greatest(0, round(((v_master_price - v_price)::numeric / v_master_price) * 100.0)::integer))
        else 0 end;
      v_disc_kind := case when v_price < v_master_price then 'khusus' else 'normal' end;
    elsif v_manual_pct is not null and v_manual_pct between 0 and 99 then
      v_best_pct := v_manual_pct;
      v_price := greatest(1, round((v_master_price::numeric * (100 - v_best_pct)) / 100.0)::integer);
      v_disc_kind := case when v_best_pct > 0 then 'manual_perusahaan' else 'normal' end;
    elsif v_manual_nom is not null and v_manual_nom >= 0 then
      v_manual_nom := least(greatest(0, v_master_price - 1), v_manual_nom);
      v_price := greatest(1, v_master_price - v_manual_nom);
      v_best_pct := case when v_manual_nom > 0 and v_master_price > 0
        then least(99, greatest(0, round((v_manual_nom::numeric / v_master_price) * 100.0)::integer))
        else 0 end;
      v_disc_kind := case when v_manual_nom > 0 then 'manual_nominal' else 'normal' end;
    else
      v_use_co_disc := coalesce(nullif(btrim(coalesce(v_item->>'pakai_diskon_perusahaan', '')), '')::boolean, true);
      v_co_disc_unit := 0;
      if v_use_co_disc then
        if coalesce(v_co_disc_nom, 0) > 0 and v_co_disc_nom < v_master_price then
          v_co_disc_unit := v_co_disc_nom;
        elsif coalesce(v_co_disc_pct, 0) > 0 then
          v_co_disc_unit := least(v_master_price - 1, round((v_master_price::numeric * v_co_disc_pct) / 100.0)::integer);
        end if;
      end if;

      if v_co_disc_unit > 0 then
        v_price := greatest(1, v_master_price - v_co_disc_unit);
        v_best_pct := case when v_master_price > 0
          then least(99, greatest(0, round((v_co_disc_unit::numeric / v_master_price) * 100.0)::integer))
          else 0 end;
        v_disc_kind := 'perusahaan';
      else
        v_price := v_master_price;
        v_best_pct := 0;
        v_disc_kind := 'normal';
      end if;
    end if;

    select jumlah into v_cur_qty from public.stok where toko_id = p_toko_id and produk_id = v_prod_id;
    v_cur_qty := coalesce(v_cur_qty, 0);

    if not v_is_conflict then
      update public.stok
      set jumlah = v_cur_qty - v_qty, versi = versi + 1, diperbarui_pada = now()
      where toko_id = p_toko_id and produk_id = v_prod_id;

      insert into public.mutasi_stok (
        toko_id, produk_id, jenis, jumlah_perubahan, stok_sebelum, stok_sesudah,
        transaksi_id, pengguna_id, catatan, waktu_kejadian, dibuat_pada
      ) values (
        p_toko_id, v_prod_id, 'jual', -v_qty, v_cur_qty, v_cur_qty - v_qty,
        p_tx_id, p_petugas_id, format('Nota %s', p_nomor_nota), p_waktu, now()
      );
      v_sisa := v_cur_qty - v_qty;
    else
      v_sisa := v_cur_qty;
    end if;

    insert into public.transaksi_item (
      transaksi_id, produk_id, nama_produk, harga_normal, harga_satuan,
      diskon_persen, diskon_nominal, jenis_diskon, qty, subtotal, sisa_setelah
    ) values (
      p_tx_id, v_prod_id, v_prod_nama, v_master_price, v_price,
      v_best_pct, greatest(0, v_master_price - v_price) * v_qty, v_disc_kind,
      v_qty, v_qty * v_price, v_sisa
    );
  end loop;

  if v_is_conflict then
    insert into public.antrean_sinkronisasi (tx_id, petugas_id, label, status, waktu_kejadian)
    values (p_tx_id, p_petugas_id, format('Konflik Offline %s — %s', p_nomor_nota, v_conflict_msg), 'konflik_stok', p_waktu)
    returning id into v_queue_id;

    return jsonb_build_object('tx_id', p_tx_id, 'queue_id', v_queue_id, 'conflict', true, 'detail', v_conflict_msg, 'total', v_total, 'total_diskon', v_total_diskon);
  end if;

  select coalesce(sum(jumlah), 0) into v_total_toko from public.stok where toko_id = p_toko_id;
  update public.transaksi set total_stok_toko_saat_itu = v_total_toko where id = p_tx_id;

  return jsonb_build_object('tx_id', p_tx_id, 'conflict', false, 'total', v_total, 'total_diskon', v_total_diskon);
end;
$$;
