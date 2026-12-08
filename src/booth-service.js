async function callBoothRpc(client, name, args) {
  const { data, error } = await client.rpc(name, args);
  if (error) {
    throw error;
  }
  return data;
}

export function normalizeBoothRoomCode(code) {
  if (typeof code !== 'string') {
    throw new Error('Masukkan kode bilik 8 karakter.');
  }

  const normalized = code.trim().toUpperCase();
  if (!/^[A-F0-9]{8}$/.test(normalized)) {
    throw new Error('Masukkan kode bilik 8 karakter.');
  }
  return normalized;
}

export function getBoothErrorMessage(error) {
  const message = typeof error?.message === 'string' ? error.message : '';
  if (
    error?.code === 'PGRST202'
    || /could not find the function|schema cache|relation .* does not exist/i.test(message)
  ) {
    return 'Fitur bilik foto belum aktif di Supabase. Jalankan migrasi 202612080001_booth_rooms.sql dan aktifkan Realtime privat, lalu muat ulang halaman.';
  }
  return message || 'Terjadi kesalahan. Coba lagi.';
}

export function createBoothRoom(client) {
  return callBoothRpc(client, 'create_booth_room');
}

export function joinBoothRoom(client, code) {
  return callBoothRpc(client, 'join_booth_room', {
    p_code: normalizeBoothRoomCode(code),
  });
}

export function setBoothRoomState(client, roomId, state) {
  return callBoothRpc(client, 'set_booth_room_state', {
    p_room_id: roomId,
    p_state: state,
  });
}

export function closeBoothRoom(client, roomId) {
  return callBoothRpc(client, 'close_booth_room', { p_room_id: roomId });
}
