-- One-time Paystack identity verification for Dating profiles.
alter table public.tp_chat_dating_profiles
  add column if not exists is_verified boolean not null default false,
  add column if not exists verified_at timestamptz;
create table if not exists public.tp_chat_dating_verification (
  user_id bigint primary key references public.tp_chat_users(id) on delete cascade,
  email text not null,
  payment_reference text not null unique,
  amount integer not null check (amount=10000),
  currency text not null check (currency='KES'),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  reviewed_by bigint references public.tp_chat_users(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists tp_chat_dating_verification_status_idx on public.tp_chat_dating_verification(status,created_at);
alter table public.tp_chat_dating_verification enable row level security;
revoke all on public.tp_chat_dating_verification from anon,authenticated;
grant select,insert,update,delete on public.tp_chat_dating_verification to service_role;
