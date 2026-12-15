-- ============================================================================
-- StokKu — Store Soft-Delete Archival Support (Preserves Append-Only FK History)
-- ============================================================================

alter table public.toko
  add column if not exists dihapus_pada timestamptz;

-- Allow recreating store names in a region once the previous store is deleted
drop index if exists public.toko_wilayah_nama_unique_idx;
create unique index if not exists toko_wilayah_nama_unique_idx
  on public.toko (wilayah_id, lower(nama))
  where dihapus_pada is null;

create index if not exists toko_active_not_deleted_idx
  on public.toko (aktif)
  where dihapus_pada is null;

drop policy if exists toko_read_auth on public.toko;
create policy toko_read_auth on public.toko
  for select to authenticated
  using (
    (aktif = true and dihapus_pada is null)
    or (((select auth.jwt()) -> 'app_metadata' ->> 'peran') = 'admin')
  );
