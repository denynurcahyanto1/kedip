export function normalizePartnerInviteCode(value) {
  const code = String(value ?? '').trim().toUpperCase();
  if (!/^[A-F0-9]{16}$/.test(code)) {
    throw new Error('Masukkan kode undangan 16 karakter.');
  }
  return code;
}

export function getPartnerErrorMessage(error) {
  const message = typeof error?.message === 'string' ? error.message : '';
  if (
    error?.code === 'PGRST202'
    || error?.code === '42P01'
    || /could not find the function|schema cache|relation .* does not exist/i.test(message)
  ) {
    return 'Fitur pasangan belum aktif di Supabase. Jalankan migrasi partner_invites, lalu muat ulang halaman.';
  }
  return message || 'Terjadi kesalahan. Coba lagi.';
}
