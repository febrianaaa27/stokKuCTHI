-- ============================================================================
-- StokKu F1-AC3: Auto-initialize stock (0) for all products when store is added
-- and for all stores when a new product is added.
-- ============================================================================

create or replace function public.stokku_init_stocks_for_new_store()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  insert into public.stok (toko_id, produk_id, jumlah, versi, diperbarui_pada)
  select new.id, p.id, 0, 1, now()
  from public.produk p
  on conflict (toko_id, produk_id) do nothing;

  return new;
end;
$$;

drop trigger if exists toko_init_stocks_trg on public.toko;
create trigger toko_init_stocks_trg
  after insert on public.toko
  for each row execute function public.stokku_init_stocks_for_new_store();

create or replace function public.stokku_init_stocks_for_new_product()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  insert into public.stok (toko_id, produk_id, jumlah, versi, diperbarui_pada)
  select t.id, new.id, 0, 1, now()
  from public.toko t
  on conflict (toko_id, produk_id) do nothing;

  return new;
end;
$$;

drop trigger if exists produk_init_stocks_trg on public.produk;
create trigger produk_init_stocks_trg
  after insert on public.produk
  for each row execute function public.stokku_init_stocks_for_new_product();

-- Backfill any existing store-product pairs missing from public.stok with 0
insert into public.stok (toko_id, produk_id, jumlah, versi, diperbarui_pada)
select t.id, p.id, 0, 1, now()
from public.toko t
cross join public.produk p
on conflict (toko_id, produk_id) do nothing;
