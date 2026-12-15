-- ============================================================================
-- StokKu F1-AC2: Normalize store names and enforce uniqueness per region
-- ============================================================================

update public.toko
set nama = btrim(regexp_replace(nama, '\s+', ' ', 'g'))
where nama <> btrim(regexp_replace(nama, '\s+', ' ', 'g'));

drop index if exists public.toko_wilayah_nama_unique_idx;
create unique index toko_wilayah_nama_unique_idx
  on public.toko (wilayah_id, lower(nama));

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

  if exists (
    select 1
    from public.toko t
    where t.wilayah_id = new.wilayah_id
      and t.id <> new.id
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
  before insert or update of nama, wilayah_id on public.toko
  for each row execute function public.stokku_enforce_unique_store_per_region();
