import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getBoothMediaErrorMessage,
  requestBoothMedia,
  stopBoothMedia,
} from '../src/booth-media.js';

test('requests audio and video only through the supplied media device API', async () => {
  const stream = { id: 'camera-stream' };
  let constraints;
  const mediaDevices = {
    async getUserMedia(value) {
      constraints = value;
      return stream;
    },
  };

  assert.equal(await requestBoothMedia(mediaDevices), stream);
  assert.deepEqual(constraints, { video: true, audio: true });
});

test('maps denied permission, missing devices, and unsupported media APIs to actionable messages', async () => {
  const permissionError = Object.assign(new Error(), { name: 'NotAllowedError' });
  const missingDeviceError = Object.assign(new Error(), { name: 'NotFoundError' });

  await assert.rejects(requestBoothMedia({
    async getUserMedia() {
      throw permissionError;
    },
  }), permissionError);
  assert.match(getBoothMediaErrorMessage(permissionError), /izin kamera dan mikrofon/i);
  assert.match(getBoothMediaErrorMessage(missingDeviceError), /kamera atau mikrofon tidak ditemukan/i);
  assert.match(getBoothMediaErrorMessage({ name: 'NotSupportedError' }), /tidak mendukung akses kamera/i);
  await assert.rejects(requestBoothMedia({}), /tidak mendukung akses kamera/i);
});

test('stops every track when leaving the booth', () => {
  const stopped = [];
  const stream = {
    getTracks() {
      return [
        { stop: () => stopped.push('video') },
        { stop: () => stopped.push('audio') },
      ];
    },
  };

  stopBoothMedia(stream);
  assert.deepEqual(stopped, ['video', 'audio']);
});
