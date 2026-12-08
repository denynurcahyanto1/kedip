import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const migration = readFileSync(
  new URL('../supabase/migrations/202611230001_partner_invites.sql', import.meta.url),
  'utf8',
);

test('partner data is unavailable through direct anonymous or authenticated table access', () => {
  for (const table of ['partner_pairs', 'partner_pair_members', 'partner_invites']) {
    assert.match(migration, new RegExp(`alter table public\\.${table} enable row level security`, 'i'));
    assert.match(
      migration,
      new RegExp(`revoke all on table public\\.${table} from (?:public, )?anon, authenticated`, 'i'),
    );
  }
});

test('each account can belong to at most one partner pair', () => {
  assert.match(
    migration,
    /create table public\.partner_pair_members[\s\S]*?user_id uuid not null unique references auth\.users/i,
  );
});

test('deleting a user removes the incomplete partner pair', () => {
  assert.match(
    migration,
    /create or replace function public\.cleanup_orphaned_partner_pair\(\)[\s\S]*?count\(\*\)[\s\S]*?< 2[\s\S]*?delete from public\.partner_pairs/i,
  );
  assert.match(
    migration,
    /after delete on public\.partner_pair_members[\s\S]*?execute function public\.cleanup_orphaned_partner_pair\(\)/i,
  );
});

test('partner RPC functions run with a pinned search path and authenticated-only execution', () => {
  for (const functionName of [
    'get_partner_dashboard',
    'create_partner_invite',
    'accept_partner_invite',
  ]) {
    const functionDefinition = new RegExp(
      `create or replace function public\\.${functionName}\\([\\s\\S]*?security definer[\\s\\S]*?set search_path = ''`,
      'i',
    );
    assert.match(migration, functionDefinition);
    assert.match(
      migration,
      new RegExp(`revoke all on function public\\.${functionName}\\([^)]*\\) from public, anon, authenticated`, 'i'),
    );
    assert.match(
      migration,
      new RegExp(`grant execute on function public\\.${functionName}\\([^)]*\\) to authenticated`, 'i'),
    );
  }
});
