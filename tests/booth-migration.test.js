import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const migrationPath = new URL(
  '../supabase/migrations/202612080001_booth_rooms.sql',
  import.meta.url,
);

function readMigration() {
  return existsSync(migrationPath) ? readFileSync(migrationPath, 'utf8') : '';
}

function requireMigration() {
  const migration = readMigration();
  assert.notEqual(migration, '', 'the booth room migration must exist');
  return migration;
}

test('booth room data has RLS, no direct client access, and one open room per pair', () => {
  const migration = requireMigration();

  assert.match(migration, /alter table public\.booth_rooms enable row level security/i);
  assert.match(
    migration,
    /revoke all on table public\.booth_rooms from public, anon, authenticated/i,
  );
  assert.match(
    migration,
    /create unique index booth_rooms_one_open_per_pair[\s\S]*?on public\.booth_rooms\s*\(pair_id\)[\s\S]*?where state in\s*\('waiting',\s*'connecting',\s*'active'\)/i,
  );
});

test('room RPCs use pinned security-definer functions and authenticated-only execution', () => {
  const migration = requireMigration();

  for (const [name, args] of [
    ['create_booth_room', ''],
    ['join_booth_room', 'p_code text'],
    ['set_booth_room_state', 'p_room_id uuid, p_state text'],
    ['close_booth_room', 'p_room_id uuid'],
    ['can_access_booth_room_topic', 'p_topic text'],
  ]) {
    const signature = new RegExp(
      `create or replace function public\\.${name}\\(${args.replaceAll(' ', '\\s+')}\\)[\\s\\S]*?security definer[\\s\\S]*?set search_path = ''`,
      'i',
    );
    assert.match(migration, signature, `${name} must pin its search_path`);
    assert.match(
      migration,
      new RegExp(`revoke all on function public\\.${name}\\([^)]*\\) from public, anon, authenticated`, 'i'),
      `${name} must not inherit public execution`,
    );
    assert.match(
      migration,
      new RegExp(`grant execute on function public\\.${name}\\([^)]*\\) to authenticated`, 'i'),
      `${name} must be callable by authenticated users`,
    );
  }

  for (const name of ['create_booth_room', 'join_booth_room', 'set_booth_room_state', 'close_booth_room']) {
    const body = migration.match(
      new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\$\\$;`, 'i'),
    )?.[0] ?? '';
    assert.match(body, /auth\.uid\(\)/i, `${name} must require an authenticated user`);
    assert.match(body, /partner_pair_members/i, `${name} must check pair membership`);
  }
});

test('room creation enforces expiry, random hexadecimal codes, and valid state changes', () => {
  const migration = requireMigration();
  const createRoom = migration.match(
    /create or replace function public\.create_booth_room\(\)[\s\S]*?\$\$;/i,
  )?.[0] ?? '';
  const setState = migration.match(
    /create or replace function public\.set_booth_room_state\([\s\S]*?\$\$;/i,
  )?.[0] ?? '';

  assert.match(migration, /state text not null[\s\S]*?check\s*\(state in\s*\('waiting',\s*'connecting',\s*'active',\s*'closed',\s*'expired'\)\)/i);
  assert.match(createRoom, /interval '10 minutes'/i);
  assert.match(createRoom, /gen_random_uuid/i);
  assert.match(migration, /\^\[A-F0-9\]\{8\}\$/i);
  assert.match(migration, /expires_at\s*<=\s*pg_catalog\.now\(\)/i);
  assert.match(
    setState,
    /waiting[\s\S]*?connecting[\s\S]*?connecting[\s\S]*?active[\s\S]*?active[\s\S]*?connecting/i,
  );
  assert.match(setState, /expired/i);
});

test('private Realtime policies limit access to booth broadcast and presence topics', () => {
  const migration = requireMigration();

  assert.match(
    migration,
    /create or replace function public\.can_access_booth_room_topic\(p_topic text\)[\s\S]*?booth:[\s\S]*?partner_pair_members/i,
  );
  assert.match(
    migration,
    /room\.state in\s*\('waiting',\s*'connecting',\s*'active',\s*'closed'\)/i,
    'closed rooms must retain private Realtime access until expiry so room-close broadcasts can reach the partner',
  );
  assert.match(
    migration,
    /create policy [\s\S]*?on realtime\.messages\s+for select[\s\S]*?can_access_booth_room_topic[\s\S]*?extension[\s\S]*?broadcast[\s\S]*?presence/i,
  );
  assert.match(
    migration,
    /create policy [\s\S]*?on realtime\.messages\s+for insert[\s\S]*?can_access_booth_room_topic[\s\S]*?extension[\s\S]*?broadcast[\s\S]*?presence/i,
  );
  assert.doesNotMatch(
    migration,
    /alter table realtime\.messages enable row level security/i,
    'the migration must not change Realtime table RLS ownership',
  );
});

test('Realtime topic UUID parsing uses valid schema-qualified function syntax', () => {
  const migration = requireMigration();
  const topicGuard = migration.match(
    /create or replace function public\.can_access_booth_room_topic\(p_topic text\)[\s\S]*?\$\$;/i,
  )?.[0] ?? '';

  assert.match(topicGuard, /pg_catalog\.substr\(p_topic,\s*7\)::uuid/i);
  assert.doesNotMatch(topicGuard, /pg_catalog\.substring\(p_topic\s+from\s+7\)/i);
});
