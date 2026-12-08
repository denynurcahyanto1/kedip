function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

function assertFiniteNumber(value, name) {
  if (!Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number.`);
  }
}

function isVideoReady(video) {
  return Boolean(
    video
    && video.readyState >= 2
    && Number.isFinite(video.videoWidth)
    && video.videoWidth > 0
    && Number.isFinite(video.videoHeight)
    && video.videoHeight > 0,
  );
}

function waitForVideoFrame(video) {
  if (typeof video.requestVideoFrameCallback === 'function') {
    return new Promise((resolve) => video.requestVideoFrameCallback(() => resolve()));
  }

  if (typeof globalThis.requestAnimationFrame !== 'function') {
    return Promise.reject(new Error('Browser ini tidak mendukung pengambilan frame video.'));
  }

  return new Promise((resolve) => globalThis.requestAnimationFrame(resolve));
}

function drawVideoCover(context, video, x, y, width, height) {
  const scale = Math.max(width / video.videoWidth, height / video.videoHeight);
  const drawnWidth = video.videoWidth * scale;
  const drawnHeight = video.videoHeight * scale;
  const drawnX = x + (width - drawnWidth) / 2;
  const drawnY = y + (height - drawnHeight) / 2;

  context.save();
  context.beginPath();
  context.rect(x, y, width, height);
  context.clip();
  context.drawImage(video, drawnX, drawnY, drawnWidth, drawnHeight);
  context.restore();
}

export function calculateClockOffset(samples) {
  if (!Array.isArray(samples) || samples.length === 0) {
    throw new Error('Diperlukan sampel waktu untuk menyinkronkan bilik.');
  }

  const measured = samples.map(({ t0, t1, t2, t3 }) => {
    for (const [name, value] of Object.entries({ t0, t1, t2, t3 })) {
      assertFiniteNumber(value, name);
    }

    const roundTripMs = (t3 - t0) - (t2 - t1);
    if (roundTripMs < 0) {
      throw new RangeError('Sampel waktu memiliki round-trip yang tidak valid.');
    }

    return {
      roundTripMs,
      offsetMs: ((t1 - t0) + (t2 - t3)) / 2,
    };
  });

  const lowLatencyOffsets = measured
    .sort((a, b) => a.roundTripMs - b.roundTripMs)
    .slice(0, Math.min(3, measured.length))
    .map(({ offsetMs }) => offsetMs);

  return median(lowLatencyOffsets);
}

export function createShotSchedule(startAtMs, count = 4, spacingMs = 2000) {
  assertFiniteNumber(startAtMs, 'startAtMs');
  assertFiniteNumber(spacingMs, 'spacingMs');
  if (!Number.isInteger(count) || count < 1 || spacingMs <= 0) {
    throw new RangeError('Jumlah foto dan jarak waktunya harus lebih dari nol.');
  }
  return Array.from({ length: count }, (_, index) => startAtMs + index * spacingMs);
}

export function calculateCaptureSkewMs(localCapturedAtMs, peerCapturedAtMs, peerOffsetMs) {
  assertFiniteNumber(localCapturedAtMs, 'localCapturedAtMs');
  assertFiniteNumber(peerCapturedAtMs, 'peerCapturedAtMs');
  assertFiniteNumber(peerOffsetMs, 'peerOffsetMs');
  return Math.abs(localCapturedAtMs - (peerCapturedAtMs - peerOffsetMs));
}

export async function captureCompositeFrame(localVideo, remoteVideo, { width, height }) {
  if (!isVideoReady(localVideo) || !isVideoReady(remoteVideo)) {
    throw new Error('Video pasangan belum siap untuk diambil.');
  }
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw new RangeError('Ukuran hasil foto tidak valid.');
  }
  if (!globalThis.document?.createElement) {
    throw new Error('Canvas tidak tersedia di browser ini.');
  }

  await Promise.all([waitForVideoFrame(localVideo), waitForVideoFrame(remoteVideo)]);
  if (!isVideoReady(localVideo) || !isVideoReady(remoteVideo)) {
    throw new Error('Video pasangan belum siap untuk diambil.');
  }

  const canvas = globalThis.document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('Canvas tidak bisa menyiapkan foto bilik.');
  }

  context.fillStyle = '#fff4ea';
  context.fillRect(0, 0, width, height);
  const gutter = Math.max(2, Math.round(width * 0.008));
  const frameWidth = (width - gutter) / 2;
  drawVideoCover(context, localVideo, 0, 0, frameWidth, height);
  drawVideoCover(context, remoteVideo, frameWidth + gutter, 0, frameWidth, height);
  const capturedAtMs = globalThis.performance?.now?.() ?? Date.now();
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) {
        resolve(result);
      } else {
        reject(new Error('Browser tidak bisa membuat pratinjau foto.'));
      }
    }, 'image/png');
  });

  return { blob, capturedAtMs };
}
