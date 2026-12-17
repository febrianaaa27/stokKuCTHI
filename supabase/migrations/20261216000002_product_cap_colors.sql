-- ============================================================================
-- StokKu — Product Bottle/Jerigen Cap Color Support
-- Reference: https://cthiofficial.vercel.app/produk
-- Safe & idempotent: backend also falls back to pengaturan + SKU auto-detection
-- if this migration has not been applied yet.
-- ============================================================================

alter table public.produk
  add column if not exists warna_tutup text;

update public.produk
set warna_tutup = case upper(kode)
  when 'PK-CTHI' then 'red'
  when 'M23-500ML' then 'cobalt'
  when 'M23-1L' then 'cobalt'
  when 'TRD-1L' then 'navy'
  when 'FXS-250ML' then 'leaf-green'
  when 'FXS-500ML' then 'leaf-green'
  when 'SPP-500ML' then 'pine-green'
  when 'SPP-1L' then 'pine-green'
  when 'KSL-1L' then 'forest-green'
  when 'AMB-CTHI' then 'yellow'
  when 'AMP-1L' then 'white'
  when 'PTS-CTHI' then 'black'
  else warna_tutup
end
where warna_tutup is null
  and upper(kode) in (
    'PK-CTHI',
    'M23-500ML',
    'M23-1L',
    'TRD-1L',
    'FXS-250ML',
    'FXS-500ML',
    'SPP-500ML',
    'SPP-1L',
    'KSL-1L',
    'AMB-CTHI',
    'AMP-1L',
    'PTS-CTHI'
  );
