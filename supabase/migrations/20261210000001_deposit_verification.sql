-- Deposit / cash-receipt verification by Admin for store deposits and manual farmer sales
alter table public.transaksi
  add column if not exists setoran_diterima boolean not null default false,
  add column if not exists setoran_diterima_pada timestamptz,
  add column if not exists setoran_diterima_oleh_id uuid references public.pengguna(id),
  add column if not exists setoran_diterima_oleh text,
  add column if not exists catatan_setoran text not null default '';

alter table public.penjualan_manual
  add column if not exists setoran_diterima boolean not null default false,
  add column if not exists setoran_diterima_pada timestamptz,
  add column if not exists setoran_diterima_oleh_id uuid references public.pengguna(id),
  add column if not exists setoran_diterima_oleh text,
  add column if not exists catatan_setoran text not null default '';

create index if not exists idx_transaksi_setoran_diterima
  on public.transaksi (setoran_diterima, waktu_kejadian desc);

create index if not exists idx_penjualan_manual_setoran_diterima
  on public.penjualan_manual (setoran_diterima, waktu_kejadian desc);
