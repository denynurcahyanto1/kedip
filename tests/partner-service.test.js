import assert from 'node:assert/strict';
import test from 'node:test';
import {
  acceptPartnerInvite,
  createPartnerInvite,
  getPartnerDashboard,
} from '../src/partner-service.js';

test('loads partner dashboard state from the authenticated RPC', async () => {
  const expected = {
    partner: { email: 'partner@example.com', linkedAt: '2026-11-23T10:00:00Z' },
    invite: null,
  };
  const calls = [];
  const client = {
    async rpc(name, args) {
      calls.push({ name, args });
      return { data: expected, error: null };
    },
  };

  assert.deepEqual(await getPartnerDashboard(client), expected);
  assert.deepEqual(calls, [{ name: 'get_partner_dashboard', args: undefined }]);
});

test('creates a partner invite and returns its code and expiry', async () => {
  const expected = { code: 'A1B2C3D4E5F60718', expiresAt: '2026-11-24T10:00:00Z' };
  const client = {
    async rpc(name, args) {
      assert.equal(name, 'create_partner_invite');
      assert.equal(args, undefined);
      return { data: expected, error: null };
    },
  };

  assert.deepEqual(await createPartnerInvite(client), expected);
});

test('accepts a partner invite with the entered code', async () => {
  const expected = {
    partnerId: 'partner-id',
    partnerEmail: 'partner@example.com',
    linkedAt: '2026-11-23T10:00:00Z',
  };
  const client = {
    async rpc(name, args) {
      assert.equal(name, 'accept_partner_invite');
      assert.deepEqual(args, { p_code: 'A1B2C3D4E5F60718' });
      return { data: expected, error: null };
    },
  };

  assert.deepEqual(await acceptPartnerInvite(client, 'A1B2C3D4E5F60718'), expected);
});

test('partner services surface backend errors', async () => {
  const client = {
    async rpc() {
      return { data: null, error: new Error('Invite expired') };
    },
  };

  await assert.rejects(getPartnerDashboard(client), /Invite expired/);
  await assert.rejects(createPartnerInvite(client), /Invite expired/);
  await assert.rejects(acceptPartnerInvite(client, 'A1B2C3D4E5F60718'), /Invite expired/);
});
