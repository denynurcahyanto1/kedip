export function getBoothMediaErrorMessage(error) {
  switch (error?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Izin kamera dan mikrofon belum diberikan. Izinkan akses perangkat di browser, lalu coba lagi.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'Kamera atau mikrofon tidak ditemukan. Sambungkan perangkat lalu coba lagi.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'Kamera atau mikrofon sedang dipakai aplikasi lain. Tutup aplikasi tersebut lalu coba lagi.';
    case 'NotSupportedError':
      return 'Browser ini tidak mendukung akses kamera. Buka Kedip dengan browser versi terbaru.';
    default:
      return 'Kamera dan mikrofon belum bisa diakses. Periksa izin perangkat lalu coba lagi.';
  }
}

export async function requestBoothMedia(mediaDevices = globalThis.navigator?.mediaDevices) {
  if (typeof mediaDevices?.getUserMedia !== 'function') {
    const error = new Error(getBoothMediaErrorMessage({ name: 'NotSupportedError' }));
    error.name = 'NotSupportedError';
    throw error;
  }

  return mediaDevices.getUserMedia({ video: true, audio: true });
}

export function stopBoothMedia(stream) {
  if (!stream) {
    return;
  }
  for (const track of stream.getTracks()) {
    track.stop();
  }
}
