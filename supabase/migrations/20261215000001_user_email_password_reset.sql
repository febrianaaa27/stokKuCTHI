-- ============================================================================
-- StokKu — Registered User Email & Email-Based Password/PIN Reset Support
-- ============================================================================

alter table public.pengguna
  add column if not exists email text,
  add column if not exists dihapus_pada timestamptz;

-- Backfill email from existing usernames that are already valid email addresses
update public.pengguna
set email = lower(trim(username))
where email is null
  and dihapus_pada is null
  and password_hash is distinct from 'deleted_account'
  and username !~* '__deleted_[0-9a-f-]{4,}$'
  and username ~* '^[^\s@]+@[^\s@]+\.[^\s@]+$';

-- Unique active user email (case-insensitive, excluding soft-deleted rows & nulls)
drop index if exists public.pengguna_email_lower_idx;
create unique index if not exists pengguna_email_lower_idx
  on public.pengguna (lower(email))
  where dihapus_pada is null and email is not null;

-- Time-limited single-use email OTP reset tokens (backend/service-role managed)
create table if not exists public.reset_password_tokens (
  id uuid primary key default gen_random_uuid(),
  pengguna_id uuid not null references public.pengguna(id) on delete cascade,
  email text not null,
  peran text not null check (peran in ('admin', 'user')),
  salt text not null,
  otp_hash text not null,
  attempts integer not null default 0 check (attempts >= 0),
  expires_at timestamptz not null,
  used_at timestamptz,
  dibuat_pada timestamptz not null default now()
);

create index if not exists reset_password_tokens_email_idx
  on public.reset_password_tokens (lower(email), expires_at desc)
  where used_at is null;

create index if not exists reset_password_tokens_user_idx
  on public.reset_password_tokens (pengguna_id, dibuat_pada desc);

alter table public.reset_password_tokens enable row level security;

-- Deny direct client-role access so only trusted backend service_role reads/writes OTP hashes
drop policy if exists reset_password_tokens_deny_all on public.reset_password_tokens;
create policy reset_password_tokens_deny_all on public.reset_password_tokens
  for all to anon, authenticated
  using (false)
  with check (false);

revoke all on table public.reset_password_tokens from anon, authenticated;
