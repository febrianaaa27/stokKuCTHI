-- ============================================================================
-- StokKu — User/Sales Soft-Delete Archival Support (Preserves Append-Only FK)
-- ============================================================================

alter table public.pengguna
  add column if not exists dihapus_pada timestamptz;

drop index if exists public.pengguna_username_lower_idx;
create unique index if not exists pengguna_username_lower_idx
  on public.pengguna (lower(username))
  where dihapus_pada is null;

create index if not exists pengguna_active_not_deleted_idx
  on public.pengguna (aktif)
  where dihapus_pada is null;

drop policy if exists pengguna_self_or_admin_select on public.pengguna;
create policy pengguna_self_or_admin_select on public.pengguna
  for select to authenticated
  using (
    (id = (select auth.uid()) and dihapus_pada is null)
    or (((select auth.jwt()) -> 'app_metadata' ->> 'peran') = 'admin')
  );
