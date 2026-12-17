-- Dating profiles, mutual matches, subscription entitlements and moderation.
create table if not exists public.tp_chat_dating_profiles (
  user_id bigint primary key references public.tp_chat_users(id) on delete cascade,
  date_of_birth date not null,
  gender text not null check (gender in ('woman','man','nonbinary','other')),
  interested_in text[] not null default '{}',
  intention text not null check (intention in ('friendship','casual_dating','serious_relationship','hookup','sugar_dating')),
  bio text not null default '' check (char_length(bio) <= 600),
  city_label text not null default '' check (char_length(city_label) <= 100),
  -- Coordinates are private server-side inputs only; never expose them to clients.
  latitude numeric(9,6),
  longitude numeric(9,6),
  photo_urls text[] not null default '{}',
  is_active boolean not null default true,
  is_moderated boolean not null default false,
  accepted_adult_terms_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tp_chat_dating_photos_max_five check (cardinality(photo_urls) <= 5),
  constraint tp_chat_dating_coordinates_pair check ((latitude is null) = (longitude is null)),
  constraint tp_chat_dating_latitude_range check (latitude is null or latitude between -90 and 90),
  constraint tp_chat_dating_longitude_range check (longitude is null or longitude between -180 and 180)
);

create table if not exists public.tp_chat_dating_likes (
  id bigserial primary key,
  from_user_id bigint not null references public.tp_chat_users(id) on delete cascade,
  to_user_id bigint not null references public.tp_chat_users(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint tp_chat_dating_no_self_like check (from_user_id <> to_user_id),
  constraint tp_chat_dating_like_unique unique(from_user_id,to_user_id)
);
create index if not exists tp_chat_dating_likes_to_idx on public.tp_chat_dating_likes(to_user_id,created_at desc);

create table if not exists public.tp_chat_dating_matches (
  id bigserial primary key,
  user_one_id bigint not null references public.tp_chat_users(id) on delete cascade,
  user_two_id bigint not null references public.tp_chat_users(id) on delete cascade,
  status text not null default 'active' check (status in ('active','blocked','closed')),
  created_at timestamptz not null default now(),
  constraint tp_chat_dating_match_pair_order check (user_one_id < user_two_id),
  constraint tp_chat_dating_match_unique unique(user_one_id,user_two_id)
);
create index if not exists tp_chat_dating_matches_user_one_idx on public.tp_chat_dating_matches(user_one_id,status);
create index if not exists tp_chat_dating_matches_user_two_idx on public.tp_chat_dating_matches(user_two_id,status);

create table if not exists public.tp_chat_dating_messages (
  id bigserial primary key,
  match_id bigint not null references public.tp_chat_dating_matches(id) on delete cascade,
  sender_id bigint not null references public.tp_chat_users(id) on delete cascade,
  content text not null check (char_length(content) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index if not exists tp_chat_dating_messages_match_created_idx on public.tp_chat_dating_messages(match_id,created_at,id);

create table if not exists public.tp_chat_dating_subscriptions (
  user_id bigint primary key references public.tp_chat_users(id) on delete cascade,
  email text not null,
  provider text not null default 'paystack' check (provider='paystack'),
  customer_code text,
  subscription_code text,
  plan_code text,
  status text not null default 'inactive' check (status in ('inactive','active','non_renewing','attention','cancelled','expired')),
  current_period_start timestamptz,
  current_period_end timestamptz,
  last_payment_reference text,
  updated_at timestamptz not null default now()
);
create index if not exists tp_chat_dating_subscriptions_email_idx on public.tp_chat_dating_subscriptions(lower(email));

create table if not exists public.tp_chat_dating_paystack_events (
  id bigserial primary key,
  event_key text not null unique,
  event_type text not null,
  processed_at timestamptz not null default now()
);

create table if not exists public.tp_chat_dating_blocks (
  blocker_id bigint not null references public.tp_chat_users(id) on delete cascade,
  blocked_id bigint not null references public.tp_chat_users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key(blocker_id,blocked_id),
  constraint tp_chat_dating_no_self_block check (blocker_id <> blocked_id)
);
create table if not exists public.tp_chat_dating_reports (
  id bigserial primary key,
  reporter_id bigint not null references public.tp_chat_users(id) on delete cascade,
  reported_user_id bigint not null references public.tp_chat_users(id) on delete cascade,
  reason text not null check (reason in ('underage','harassment','fake_profile','nonconsensual','other')),
  details text not null default '' check (char_length(details) <= 1000),
  status text not null default 'open' check (status in ('open','reviewing','resolved')),
  created_at timestamptz not null default now(),
  constraint tp_chat_dating_no_self_report check (reporter_id <> reported_user_id)
);

alter table public.tp_chat_dating_profiles enable row level security;
alter table public.tp_chat_dating_likes enable row level security;
alter table public.tp_chat_dating_matches enable row level security;
alter table public.tp_chat_dating_messages enable row level security;
alter table public.tp_chat_dating_subscriptions enable row level security;
alter table public.tp_chat_dating_paystack_events enable row level security;
alter table public.tp_chat_dating_blocks enable row level security;
alter table public.tp_chat_dating_reports enable row level security;
revoke all on public.tp_chat_dating_profiles,public.tp_chat_dating_likes,public.tp_chat_dating_matches,public.tp_chat_dating_messages,public.tp_chat_dating_subscriptions,public.tp_chat_dating_paystack_events,public.tp_chat_dating_blocks,public.tp_chat_dating_reports from anon,authenticated;
grant select,insert,update,delete on public.tp_chat_dating_profiles,public.tp_chat_dating_likes,public.tp_chat_dating_matches,public.tp_chat_dating_messages,public.tp_chat_dating_subscriptions,public.tp_chat_dating_paystack_events,public.tp_chat_dating_blocks,public.tp_chat_dating_reports to service_role;
grant usage,select on all sequences in schema public to service_role;
