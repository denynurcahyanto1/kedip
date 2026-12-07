import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getPartnerErrorMessage,
  normalizePartnerInviteCode,
} from '../src/partner-dashboard-state.js';

test('normalizes invite codes without changing their value', () => {
  assert.equal(normalizePartnerInviteCode('  a1b2c3d4e5f60718 '), 'A1B2C3D4E5F60718');
});

test('rejects invite codes that are not sixteen hexadecimal characters', () => {
  assert.throws(() => normalizePartnerInviteCode('A1B2'), /16 karakter/);
  assert.throws(() => normalizePartnerInviteCode('A1B2C3D4E5F6071Z'), /16 karakter/);
});

test('explains how to enable partner actions when Supabase RPCs are missing', () => {
  assert.match(
    getPartnerErrorMessage({ code: 'PGRST202', message: 'RPC missing' }),
    /Jalankan migrasi partner_invites/,
  );
});

test('surfaces other backend errors instead of replacing them with a success-shaped fallback', () => {
  assert.equal(
    getPartnerErrorMessage({ message: 'Invite expired' }),
    'Invite expired',
  );
});
