-- Dating profile compatibility fields: lifestyle, love language and distance preference.
alter table public.tp_chat_dating_profiles
  add column if not exists education text not null default '',
  add column if not exists work text not null default '',
  add column if not exists pets text not null default 'no_preference',
  add column if not exists love_language text not null default '',
  add column if not exists distance_unit text not null default 'km',
  add column if not exists max_distance integer not null default 50;

alter table public.tp_chat_dating_profiles
  drop constraint if exists tp_chat_dating_profiles_distance_unit_check,
  add constraint tp_chat_dating_profiles_distance_unit_check check (distance_unit in ('km','mi')),
  drop constraint if exists tp_chat_dating_profiles_max_distance_check,
  add constraint tp_chat_dating_profiles_max_distance_check check (max_distance between 1 and 99999);
