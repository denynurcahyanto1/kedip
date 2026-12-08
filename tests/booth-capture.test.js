import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateCaptureSkewMs,
  calculateClockOffset,
  captureCompositeFrame,
  createShotSchedule,
} from '../src/booth-capture.js';

test('estimates peer clock offset from low-round-trip samples', () => {
  const samples = [
    { t0: 0, t1: 110, t2: 120, t3: 30 },
    { t0: 100, t1: 210, t2: 220, t3: 130 },
    { t0: 0, t1: 180, t2: 190, t3: 100 },
    { t0: 50, t1: 162, t2: 172, t3: 82 },
  ];

  assert.equal(calculateClockOffset(samples), 100);
  assert.throws(() => calculateClockOffset([]), /sampel waktu/i);
});

test('schedules four shots at exact two-second intervals', () => {
  assert.deepEqual(createShotSchedule(5000), [5000, 7000, 9000, 11000]);
  assert.deepEqual(createShotSchedule(1000, 3, 500), [1000, 1500, 2000]);
});

test('converts peer timestamps before measuring capture skew', () => {
  assert.equal(calculateCaptureSkewMs(1000, 1399, 100), 299);
  assert.equal(calculateCaptureSkewMs(1000, 1401, 100), 301);
});

test('composes both ready video feeds into a temporary local Blob', async (t) => {
  const draws = [];
  const originalDocument = globalThis.document;
  globalThis.document = {
    createElement(tagName) {
      assert.equal(tagName, 'canvas');
      return {
        width: 0,
        height: 0,
        getContext(contextType) {
          assert.equal(contextType, '2d');
          return {
            beginPath() {},
            clip() {},
            drawImage: (...args) => draws.push(args),
            fillRect() {},
            rect() {},
            restore() {},
            save() {},
          };
        },
        toBlob(callback, type) {
          callback(new Blob(['frame'], { type }));
        },
      };
    },
  };
  t.after(() => {
    if (originalDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = originalDocument;
    }
  });

  const makeVideo = (id) => ({
    id,
    readyState: 2,
    videoWidth: 640,
    videoHeight: 480,
    requestVideoFrameCallback(callback) {
      callback(performance.now(), {});
    },
  });

  const result = await captureCompositeFrame(makeVideo('local'), makeVideo('remote'), {
    width: 960,
    height: 540,
  });

  assert.equal(result.blob.type, 'image/png');
  assert.equal(result.blob.size, 5);
  assert.equal(typeof result.capturedAtMs, 'number');
  assert.equal(draws.length, 2);
  assert.deepEqual(draws.map(([video]) => video.id), ['local', 'remote']);
});

test('rejects composite capture if either video feed is not ready', async (t) => {
  const originalDocument = globalThis.document;
  globalThis.document = { createElement: () => { throw new Error('canvas should not be created'); } };
  t.after(() => {
    if (originalDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = originalDocument;
    }
  });

  const readyVideo = { readyState: 2, videoWidth: 640, videoHeight: 480 };
  const waitingVideo = { readyState: 1, videoWidth: 0, videoHeight: 0 };

  await assert.rejects(
    captureCompositeFrame(readyVideo, waitingVideo, { width: 960, height: 540 }),
    /video pasangan belum siap/i,
  );
});
