begin;

create table public.partner_pairs (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  created_at timestamptz not null default pg_catalog.now()
);

create table public.partner_pair_members (
  pair_id uuid not null references public.partner_pairs (id) on delete cascade,
  user_id uuid not null unique references auth.users (id) on delete cascade,
  created_at timestamptz not null default pg_catalog.now(),
  primary key (pair_id, user_id)
);

create table public.partner_invites (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  inviter_id uuid not null references auth.users (id) on delete cascade,
  code text not null unique,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'expired')),
  created_at timestamptz not null default pg_catalog.now(),
  expires_at timestamptz not null,
  accepted_by uuid references auth.users (id) on delete set null,
  accepted_at timestamptz,
  check (status <> 'accepted' or accepted_at is not null),
  check (status = 'accepted' or (accepted_by is null and accepted_at is null))
);

create unique index partner_invites_one_pending_per_inviter
  on public.partner_invites (inviter_id)
  where status = 'pending';

alter table public.partner_pairs enable row level security;
alter table public.partner_pair_members enable row level security;
alter table public.partner_invites enable row level security;

revoke all on table public.partner_pairs from public, anon, authenticated;
revoke all on table public.partner_pair_members from public, anon, authenticated;
revoke all on table public.partner_invites from public, anon, authenticated;

create or replace function public.cleanup_orphaned_partner_pair()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (
    select pg_catalog.count(*)
    from public.partner_pair_members as member
    where member.pair_id = old.pair_id
  ) < 2 then
    delete from public.partner_pairs as pair
    where pair.id = old.pair_id;
  end if;
  return old;
end;
$$;

revoke all on function public.cleanup_orphaned_partner_pair() from public, anon, authenticated;

create trigger partner_pair_cleanup_after_member_delete
after delete on public.partner_pair_members
for each row
execute function public.cleanup_orphaned_partner_pair();

create or replace function public.get_partner_dashboard()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_result jsonb;
begin
  if v_user_id is null then
    raise exception using errcode = '28000', message = 'Kamu harus masuk terlebih dahulu.';
  end if;

  select pg_catalog.jsonb_build_object(
    'partner', (
      select pg_catalog.jsonb_build_object(
        'id', member.user_id,
        'email', account.email,
        'linkedAt', pair.created_at
      )
      from public.partner_pair_members as me
      join public.partner_pair_members as member
        on member.pair_id = me.pair_id
       and member.user_id <> v_user_id
      join public.partner_pairs as pair on pair.id = me.pair_id
      join auth.users as account on account.id = member.user_id
      where me.user_id = v_user_id
      limit 1
    ),
    'invite', (
      select pg_catalog.jsonb_build_object(
        'code', invite.code,
        'expiresAt', invite.expires_at
      )
      from public.partner_invites as invite
      where invite.inviter_id = v_user_id
        and invite.status = 'pending'
        and invite.expires_at > pg_catalog.now()
      order by invite.created_at desc
      limit 1
    )
  )
  into v_result;

  return v_result;
end;
$$;

create or replace function public.create_partner_invite()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_code text;
  v_expires_at timestamptz;
  v_attempt integer;
begin
  if v_user_id is null then
    raise exception using errcode = '28000', message = 'Kamu harus masuk terlebih dahulu.';
  end if;

  perform 1
  from auth.users as account
  where account.id = v_user_id
  for update;

  if exists (
    select 1
    from public.partner_pair_members as member
    where member.user_id = v_user_id
  ) then
    raise exception using errcode = '23514', message = 'Akun ini sudah terhubung dengan pasangan.';
  end if;

  update public.partner_invites as invite
  set status = 'expired'
  where invite.inviter_id = v_user_id
    and invite.status = 'pending'
    and invite.expires_at <= pg_catalog.now();

  select invite.code, invite.expires_at
  into v_code, v_expires_at
  from public.partner_invites as invite
  where invite.inviter_id = v_user_id
    and invite.status = 'pending'
    and invite.expires_at > pg_catalog.now()
  limit 1;

  if found then
    return pg_catalog.jsonb_build_object('code', v_code, 'expiresAt', v_expires_at);
  end if;

  for v_attempt in 1..5 loop
    v_code := pg_catalog.upper(
      pg_catalog.substr(
        pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', ''),
        1,
        16
      )
    );
    v_expires_at := pg_catalog.now() + interval '24 hours';

    begin
      insert into public.partner_invites (inviter_id, code, expires_at)
      values (v_user_id, v_code, v_expires_at);
      return pg_catalog.jsonb_build_object('code', v_code, 'expiresAt', v_expires_at);
    exception when unique_violation then
      if v_attempt = 5 then
        raise exception using errcode = 'P0001', message = 'Kode undangan belum bisa dibuat. Coba lagi.';
      end if;
    end;
  end loop;

  raise exception using errcode = 'P0001', message = 'Kode undangan belum bisa dibuat. Coba lagi.';
end;
$$;

create or replace function public.accept_partner_invite(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_inviter_id uuid;
  v_invite_id uuid;
  v_pair_id uuid;
  v_linked_at timestamptz;
  v_partner_email text;
  v_normalized_code text := pg_catalog.upper(pg_catalog.btrim(p_code));
begin
  if v_user_id is null then
    raise exception using errcode = '28000', message = 'Kamu harus masuk terlebih dahulu.';
  end if;

  if v_normalized_code is null or pg_catalog.length(v_normalized_code) <> 16 then
    raise exception using errcode = '22023', message = 'Masukkan kode undangan 16 karakter.';
  end if;

  select invite.id, invite.inviter_id
  into v_invite_id, v_inviter_id
  from public.partner_invites as invite
  where invite.code = v_normalized_code
    and invite.status = 'pending'
    and invite.expires_at > pg_catalog.now();

  if not found then
    raise exception using errcode = '22023', message = 'Kode undangan tidak valid atau kedaluwarsa.';
  end if;

  if v_inviter_id = v_user_id then
    raise exception using errcode = '22023', message = 'Kode undangan tidak bisa digunakan oleh pembuatnya.';
  end if;

  perform account.id
  from auth.users as account
  where account.id in (v_user_id, v_inviter_id)
  order by account.id
  for update;

  select invite.id
  into v_invite_id
  from public.partner_invites as invite
  where invite.id = v_invite_id
    and invite.status = 'pending'
    and invite.expires_at > pg_catalog.now()
  for update;

  if not found then
    raise exception using errcode = '22023', message = 'Kode undangan tidak valid atau kedaluwarsa.';
  end if;

  if exists (
    select 1
    from public.partner_pair_members as member
    where member.user_id in (v_user_id, v_inviter_id)
  ) then
    raise exception using errcode = '23514', message = 'Salah satu akun sudah terhubung dengan pasangan.';
  end if;

  begin
    insert into public.partner_pairs default values
    returning id, created_at into v_pair_id, v_linked_at;

    insert into public.partner_pair_members (pair_id, user_id)
    values (v_pair_id, v_user_id), (v_pair_id, v_inviter_id);
  exception when unique_violation then
    raise exception using errcode = '23514', message = 'Salah satu akun sudah terhubung dengan pasangan.';
  end;

  update public.partner_invites as invite
  set status = 'accepted',
      accepted_by = v_user_id,
      accepted_at = pg_catalog.now()
  where invite.id = v_invite_id;

  update public.partner_invites as invite
  set status = 'expired'
  where invite.inviter_id in (v_user_id, v_inviter_id)
    and invite.status = 'pending';

  select account.email
  into v_partner_email
  from auth.users as account
  where account.id = v_inviter_id;

  return pg_catalog.jsonb_build_object(
    'partnerId', v_inviter_id,
    'partnerEmail', v_partner_email,
    'linkedAt', v_linked_at
  );
end;
$$;

revoke all on function public.get_partner_dashboard() from public, anon, authenticated;
revoke all on function public.create_partner_invite() from public, anon, authenticated;
revoke all on function public.accept_partner_invite(text) from public, anon, authenticated;

grant execute on function public.get_partner_dashboard() to authenticated;
grant execute on function public.create_partner_invite() to authenticated;
grant execute on function public.accept_partner_invite(text) to authenticated;

commit;
