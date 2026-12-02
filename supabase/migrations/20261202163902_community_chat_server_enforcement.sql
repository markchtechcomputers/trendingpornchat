-- Community social chat: indexes, server-only table access and channel-admin guard.
create index if not exists tp_chat_friend_requests_recipient_status_idx on public.tp_chat_friend_requests(recipient_id,status,created_at desc);
create index if not exists tp_chat_friend_requests_requester_status_idx on public.tp_chat_friend_requests(requester_id,status,created_at desc);
create unique index if not exists tp_chat_friend_requests_pending_pair_uidx on public.tp_chat_friend_requests(least(requester_id,recipient_id),greatest(requester_id,recipient_id)) where status='pending';
create unique index if not exists tp_chat_friend_requests_accepted_pair_uidx on public.tp_chat_friend_requests(least(requester_id,recipient_id),greatest(requester_id,recipient_id)) where status='accepted';
create index if not exists tp_chat_direct_messages_friendship_created_idx on public.tp_chat_direct_messages(friendship_id,created_at,id);
create index if not exists tp_chat_channels_active_created_idx on public.tp_chat_channels(is_archived,created_at desc);
create index if not exists tp_chat_channel_messages_channel_created_idx on public.tp_chat_channel_messages(channel_id,created_at,id);
create index if not exists tp_chat_call_signals_recipient_created_idx on public.tp_chat_call_signals(recipient_id,created_at,id);
create or replace function public.tp_chat_guard_channel_admin() returns trigger language plpgsql security invoker set search_path=public as $$
declare creator_role text;
begin
 if tg_op='DELETE' then select role into creator_role from public.tp_chat_users where id=old.created_by; if creator_role is distinct from 'admin' then raise exception 'Channel management requires an active administrator'; end if; return old; end if;
 select role into creator_role from public.tp_chat_users where id=new.created_by; if creator_role is distinct from 'admin' then raise exception 'Only administrators may create or manage community channels'; end if;
 if tg_op='UPDATE' and new.created_by<>old.created_by then raise exception 'Channel creator cannot be reassigned'; end if; return new;
end; $$;
drop trigger if exists tp_chat_channels_admin_guard on public.tp_chat_channels;
create trigger tp_chat_channels_admin_guard before insert or update or delete on public.tp_chat_channels for each row execute function public.tp_chat_guard_channel_admin();
revoke all on table public.tp_chat_friend_requests,public.tp_chat_direct_messages,public.tp_chat_channels,public.tp_chat_channel_members,public.tp_chat_channel_messages,public.tp_chat_call_signals from anon,authenticated;
grant select,insert,update,delete on table public.tp_chat_friend_requests,public.tp_chat_direct_messages,public.tp_chat_channels,public.tp_chat_channel_members,public.tp_chat_channel_messages,public.tp_chat_call_signals to service_role;
do $$ begin if exists(select 1 from pg_publication where pubname='supabase_realtime') then
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='tp_chat_friend_requests') then alter publication supabase_realtime add table public.tp_chat_friend_requests; end if;
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='tp_chat_direct_messages') then alter publication supabase_realtime add table public.tp_chat_direct_messages; end if;
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='tp_chat_channels') then alter publication supabase_realtime add table public.tp_chat_channels; end if;
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='tp_chat_channel_members') then alter publication supabase_realtime add table public.tp_chat_channel_members; end if;
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='tp_chat_channel_messages') then alter publication supabase_realtime add table public.tp_chat_channel_messages; end if;
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='tp_chat_call_signals') then alter publication supabase_realtime add table public.tp_chat_call_signals; end if;
end if; end; $$;
