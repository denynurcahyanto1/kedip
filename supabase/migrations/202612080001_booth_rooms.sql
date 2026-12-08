begin;

create table public.booth_rooms (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  pair_id uuid not null references public.partner_pairs (id) on delete cascade,
  room_code text not null unique check (room_code ~ '^[A-F0-9]{8}$'),
  created_by uuid not null references auth.users (id) on delete cascade,
  state text not null default 'waiting'
    check (state in ('waiting', 'connecting', 'active', 'closed', 'expired')),
  created_at timestamptz not null default pg_catalog.now(),
  expires_at timestamptz not null,
  closed_at timestamptz
);

create unique index booth_rooms_one_open_per_pair
  on public.booth_rooms (pair_id)
  where state in ('waiting', 'connecting', 'active');

alter table public.booth_rooms enable row level security;
revoke all on table public.booth_rooms from public, anon, authenticated;

create or replace function public.create_booth_room()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_pair_id uuid;
  v_partner_id uuid;
  v_member_count integer;
  v_room public.booth_rooms%rowtype;
  v_room_code text;
  v_attempt integer;
begin
  if v_user_id is null then
    raise exception using errcode = '28000', message = 'Kamu harus masuk terlebih dahulu.';
  end if;

  select pair.id
  into v_pair_id
  from public.partner_pair_members as member
  join public.partner_pairs as pair on pair.id = member.pair_id
  where member.user_id = v_user_id
  for update of pair;

  if not found then
    raise exception using errcode = '23514', message = 'Hubungkan pasangan sebelum membuat bilik.';
  end if;

  select pg_catalog.count(*)
  into v_member_count
  from public.partner_pair_members as member
  where member.pair_id = v_pair_id;

  if v_member_count <> 2 then
    raise exception using errcode = '23514', message = 'Pasangan Kedip tidak valid.';
  end if;

  select member.user_id
  into v_partner_id
  from public.partner_pair_members as member
  where member.pair_id = v_pair_id
    and member.user_id <> v_user_id
  limit 1;

  update public.booth_rooms as room
  set state = 'expired'
  where room.pair_id = v_pair_id
    and room.state in ('waiting', 'connecting', 'active')
    and room.expires_at <= pg_catalog.now();

  select room.*
  into v_room
  from public.booth_rooms as room
  where room.pair_id = v_pair_id
    and room.state in ('waiting', 'connecting', 'active')
    and room.expires_at > pg_catalog.now()
  for update;

  if found then
    return pg_catalog.jsonb_build_object(
      'roomId', v_room.id,
      'code', v_room.room_code,
      'expiresAt', v_room.expires_at,
      'state', v_room.state,
      'createdBy', v_room.created_by,
      'partnerId', v_partner_id
    );
  end if;

  for v_attempt in 1..5 loop
    v_room_code := pg_catalog.upper(
      pg_catalog.substr(
        pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', ''),
        1,
        8
      )
    );

    begin
      insert into public.booth_rooms (
        pair_id,
        room_code,
        created_by,
        state,
        expires_at
      )
      values (
        v_pair_id,
        v_room_code,
        v_user_id,
        'waiting',
        pg_catalog.now() + interval '10 minutes'
      )
      returning * into v_room;

      return pg_catalog.jsonb_build_object(
        'roomId', v_room.id,
        'code', v_room.room_code,
        'expiresAt', v_room.expires_at,
        'state', v_room.state,
        'createdBy', v_room.created_by,
        'partnerId', v_partner_id
      );
    exception when unique_violation then
      if v_attempt = 5 then
        raise exception using errcode = 'P0001', message = 'Bilik belum bisa dibuat. Coba lagi.';
      end if;
    end;
  end loop;

  raise exception using errcode = 'P0001', message = 'Bilik belum bisa dibuat. Coba lagi.';
end;
$$;

create or replace function public.join_booth_room(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_code text := pg_catalog.upper(pg_catalog.btrim(p_code));
  v_room public.booth_rooms%rowtype;
  v_partner_id uuid;
begin
  if v_user_id is null then
    raise exception using errcode = '28000', message = 'Kamu harus masuk terlebih dahulu.';
  end if;

  if v_code is null or v_code !~ '^[A-F0-9]{8}$' then
    raise exception using errcode = '22023', message = 'Masukkan kode bilik 8 karakter.';
  end if;

  select room.*
  into v_room
  from public.booth_rooms as room
  where room.room_code = v_code;

  if not found then
    raise exception using errcode = '22023', message = 'Kode bilik tidak valid atau kedaluwarsa.';
  end if;

  if v_room.expires_at <= pg_catalog.now()
    or v_room.state not in ('waiting', 'connecting', 'active')
  then
    raise exception using errcode = '22023', message = 'Kode bilik tidak valid atau kedaluwarsa.';
  end if;

  if not exists (
    select 1
    from public.partner_pair_members as member
    where member.pair_id = v_room.pair_id
      and member.user_id = v_user_id
  ) then
    raise exception using errcode = '42501', message = 'Bilik ini hanya untuk pasangan Kedip yang terhubung.';
  end if;

  select member.user_id
  into v_partner_id
  from public.partner_pair_members as member
  where member.pair_id = v_room.pair_id
    and member.user_id <> v_user_id
  limit 1;

  if not found then
    raise exception using errcode = '23514', message = 'Pasangan Kedip tidak valid.';
  end if;

  return pg_catalog.jsonb_build_object(
    'roomId', v_room.id,
    'code', v_room.room_code,
    'expiresAt', v_room.expires_at,
    'state', v_room.state,
    'createdBy', v_room.created_by,
    'partnerId', v_partner_id
  );
end;
$$;

create or replace function public.set_booth_room_state(p_room_id uuid, p_state text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_room public.booth_rooms%rowtype;
  v_partner_id uuid;
begin
  if v_user_id is null then
    raise exception using errcode = '28000', message = 'Kamu harus masuk terlebih dahulu.';
  end if;

  if p_state not in ('connecting', 'active') then
    raise exception using errcode = '22023', message = 'Status bilik tidak valid.';
  end if;

  select room.*
  into v_room
  from public.booth_rooms as room
  where room.id = p_room_id
  for update;

  if not found then
    raise exception using errcode = '22023', message = 'Bilik tidak ditemukan.';
  end if;

  if not exists (
    select 1
    from public.partner_pair_members as member
    where member.pair_id = v_room.pair_id
      and member.user_id = v_user_id
  ) then
    raise exception using errcode = '42501', message = 'Kamu tidak punya akses ke bilik ini.';
  end if;

  if v_room.expires_at <= pg_catalog.now() or v_room.state in ('closed', 'expired') then
    raise exception using errcode = '22023', message = 'Bilik sudah kedaluwarsa atau ditutup.';
  end if;

  if not (
    (v_room.state = 'waiting' and p_state = 'connecting')
    or (v_room.state = 'connecting' and p_state = 'active')
    or (v_room.state = 'active' and p_state = 'connecting')
  ) then
    raise exception using errcode = '22023', message = 'Perubahan status bilik tidak diizinkan.';
  end if;

  update public.booth_rooms as room
  set state = p_state
  where room.id = v_room.id
  returning * into v_room;

  select member.user_id
  into v_partner_id
  from public.partner_pair_members as member
  where member.pair_id = v_room.pair_id
    and member.user_id <> v_user_id
  limit 1;

  return pg_catalog.jsonb_build_object(
    'roomId', v_room.id,
    'code', v_room.room_code,
    'expiresAt', v_room.expires_at,
    'state', v_room.state,
    'createdBy', v_room.created_by,
    'partnerId', v_partner_id
  );
end;
$$;

create or replace function public.close_booth_room(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_room public.booth_rooms%rowtype;
  v_partner_id uuid;
begin
  if v_user_id is null then
    raise exception using errcode = '28000', message = 'Kamu harus masuk terlebih dahulu.';
  end if;

  select room.*
  into v_room
  from public.booth_rooms as room
  where room.id = p_room_id
  for update;

  if not found then
    raise exception using errcode = '22023', message = 'Bilik tidak ditemukan.';
  end if;

  if not exists (
    select 1
    from public.partner_pair_members as member
    where member.pair_id = v_room.pair_id
      and member.user_id = v_user_id
  ) then
    raise exception using errcode = '42501', message = 'Kamu tidak punya akses ke bilik ini.';
  end if;

  if v_room.state not in ('closed', 'expired') then
    if v_room.expires_at <= pg_catalog.now() then
      v_room.state := 'expired';
    else
      v_room.state := 'closed';
      v_room.closed_at := pg_catalog.now();
    end if;

    update public.booth_rooms as room
    set state = v_room.state,
        closed_at = v_room.closed_at
    where room.id = v_room.id
    returning * into v_room;
  end if;

  select member.user_id
  into v_partner_id
  from public.partner_pair_members as member
  where member.pair_id = v_room.pair_id
    and member.user_id <> v_user_id
  limit 1;

  return pg_catalog.jsonb_build_object(
    'roomId', v_room.id,
    'code', v_room.room_code,
    'expiresAt', v_room.expires_at,
    'state', v_room.state,
    'createdBy', v_room.created_by,
    'partnerId', v_partner_id
  );
end;
$$;

create or replace function public.can_access_booth_room_topic(p_topic text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_room_id uuid;
begin
  if v_user_id is null
    or p_topic is null
    or p_topic !~ '^booth:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  then
    return false;
  end if;

  v_room_id := pg_catalog.substring(p_topic from 7)::uuid;

  return exists (
    select 1
    from public.booth_rooms as room
    join public.partner_pair_members as member on member.pair_id = room.pair_id
    where room.id = v_room_id
      and member.user_id = v_user_id
      and room.state in ('waiting', 'connecting', 'active', 'closed')
      and room.expires_at > pg_catalog.now()
  );
end;
$$;

revoke all on function public.create_booth_room() from public, anon, authenticated;
revoke all on function public.join_booth_room(text) from public, anon, authenticated;
revoke all on function public.set_booth_room_state(uuid, text) from public, anon, authenticated;
revoke all on function public.close_booth_room(uuid) from public, anon, authenticated;
revoke all on function public.can_access_booth_room_topic(text) from public, anon, authenticated;

grant execute on function public.create_booth_room() to authenticated;
grant execute on function public.join_booth_room(text) to authenticated;
grant execute on function public.set_booth_room_state(uuid, text) to authenticated;
grant execute on function public.close_booth_room(uuid) to authenticated;
grant execute on function public.can_access_booth_room_topic(text) to authenticated;

create policy "booth members can read private room messages"
on realtime.messages
for select
to authenticated
using (
  public.can_access_booth_room_topic(realtime.topic())
  and realtime.messages.extension in ('broadcast', 'presence')
);

create policy "booth members can send private room messages"
on realtime.messages
for insert
to authenticated
with check (
  public.can_access_booth_room_topic(realtime.topic())
  and realtime.messages.extension in ('broadcast', 'presence')
);

commit;
