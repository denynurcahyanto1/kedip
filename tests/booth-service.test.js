import assert from 'node:assert/strict';
import test from 'node:test';
import {
  closeBoothRoom,
  createBoothRoom,
  getBoothErrorMessage,
  joinBoothRoom,
  normalizeBoothRoomCode,
  setBoothRoomState,
} from '../src/booth-service.js';

function createClient(result) {
  const calls = [];
  return {
    calls,
    async rpc(name, args) {
      calls.push({ name, args });
      return result;
    },
  };
}

test('normalizes room codes and rejects anything other than eight hexadecimal characters', () => {
  assert.equal(normalizeBoothRoomCode(' ab12cdEF '), 'AB12CDEF');
  assert.throws(() => normalizeBoothRoomCode('1234567'), /8 karakter/);
  assert.throws(() => normalizeBoothRoomCode('1234567G'), /8 karakter/);
});

test('room actions call the authenticated RPCs and return their data', async () => {
  const room = { roomId: 'room-id', code: 'AB12CDEF', state: 'waiting' };
  const client = createClient({ data: room, error: null });

  assert.equal(await createBoothRoom(client), room);
  assert.equal(await joinBoothRoom(client, ' ab12cdef '), room);
  assert.equal(await setBoothRoomState(client, 'room-id', 'connecting'), room);
  assert.equal(await closeBoothRoom(client, 'room-id'), room);
  assert.deepEqual(client.calls, [
    { name: 'create_booth_room', args: undefined },
    { name: 'join_booth_room', args: { p_code: 'AB12CDEF' } },
    { name: 'set_booth_room_state', args: { p_room_id: 'room-id', p_state: 'connecting' } },
    { name: 'close_booth_room', args: { p_room_id: 'room-id' } },
  ]);
});

test('room actions propagate Supabase errors instead of returning fallback data', async () => {
  const backendError = new Error('RPC unavailable');
  const client = createClient({ data: null, error: backendError });

  await assert.rejects(createBoothRoom(client), backendError);
  await assert.rejects(joinBoothRoom(client, 'AB12CDEF'), backendError);
  await assert.rejects(setBoothRoomState(client, 'room-id', 'active'), backendError);
  await assert.rejects(closeBoothRoom(client, 'room-id'), backendError);
});

test('booth setup errors point to the booth migration and preserve backend details', () => {
  assert.match(
    getBoothErrorMessage({ code: 'PGRST202', message: 'Could not find the function' }),
    /202612080001_booth_rooms\.sql/,
  );
  assert.equal(
    getBoothErrorMessage({ message: 'Room has expired.' }),
    'Room has expired.',
  );
});
