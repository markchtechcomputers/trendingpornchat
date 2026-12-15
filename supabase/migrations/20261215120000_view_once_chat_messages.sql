-- Per-recipient one-time message receipts for direct and channel conversations.
create table if not exists public.tp_chat_message_views (
  id bigserial primary key,
  message_kind text not null check (message_kind in ('direct','channel')),
  message_id bigint not null,
  user_id bigint not null references public.tp_chat_users(id) on delete cascade,
  viewed_at timestamptz not null default now(),
  constraint tp_chat_message_views_unique unique(message_kind,message_id,user_id)
);
create index if not exists tp_chat_message_views_user_lookup_idx
  on public.tp_chat_message_views(user_id,message_kind,message_id);
alter table public.tp_chat_message_views enable row level security;
revoke all on table public.tp_chat_message_views from anon, authenticated;
grant select,insert on table public.tp_chat_message_views to service_role;
