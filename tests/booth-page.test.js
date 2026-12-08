import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('booth page provides labeled room controls, camera previews, status, countdown, and strip output', async () => {
  const html = await readFile(new URL('../booth.html', import.meta.url), 'utf8');

  assert.match(html, /<html lang="id">/);
  assert.match(html, /<title>[^<]+Bilik[^<]*<\/title>/i);
  assert.match(html, /<main\b[^>]*id="main"/);
  assert.match(html, /id="booth-status"[^>]*role="status"/);
  assert.match(html, /<label[^>]*for="room-code"/);
  assert.match(html, /id="room-code"[^>]*maxlength="8"/);
  assert.match(html, /id="start-camera"[^>]*type="button"/);
  assert.match(html, /id="microphone-toggle"[^>]*type="button"/);
  assert.match(html, /<video[^>]*id="local-video"[^>]*width="640"[^>]*height="480"[^>]*playsinline/i);
  assert.match(html, /<video[^>]*id="remote-video"[^>]*width="640"[^>]*height="480"[^>]*playsinline/i);
  assert.match(html, /id="booth-countdown"[^>]*aria-live="assertive"/);
  assert.match(html, /id="booth-strip"[^>]*aria-live="polite"/);
  assert.match(html, /id="start-capture"[^>]*type="button"/);
  assert.match(html, /hanya tersimpan di halaman ini/i);
});

test('Vite registers the booth as a production page and loads its controller', async () => {
  const [config, html] = await Promise.all([
    readFile(new URL('../vite.config.js', import.meta.url), 'utf8'),
    readFile(new URL('../booth.html', import.meta.url), 'utf8'),
  ]);

  assert.match(config, /booth:\s*resolve\(projectRoot,\s*'booth\.html'\)/);
  assert.match(html, /src="\/src\/booth-main\.js"/);
});

test('closing a booth notifies the other peer only after server confirmation', async () => {
  const [html, controller] = await Promise.all([
    readFile(new URL('../booth.html', import.meta.url), 'utf8'),
    readFile(new URL('../src/booth-main.js', import.meta.url), 'utf8'),
  ]);

  assert.match(html, /class="booth-controls"[^>]*role="group"/);
  assert.match(controller, /sendRoomClosed\(\)/);
  const peerCloseHandler = controller.match(/if \(message\.type === 'room-closed'\) \{([\s\S]*?)\n  \}/);
  assert.ok(peerCloseHandler);
  assert.match(peerCloseHandler[1], /activeRoom\.state = 'closed'/);
  assert.match(peerCloseHandler[1], /stopLocalSession/);
  const closeRoomHandler = controller.match(/async function closeRoom\(\) \{([\s\S]*?)\n\}/);
  assert.ok(closeRoomHandler);
  const closeSignal = closeRoomHandler[1].indexOf('sendRoomClosed()');
  const closeRpc = closeRoomHandler[1].indexOf('await closeBoothRoom(');
  const localStop = closeRoomHandler[1].indexOf('await stopLocalSession()');
  assert.notEqual(closeSignal, -1);
  assert.notEqual(closeRpc, -1);
  assert.notEqual(localStop, -1);
  assert.ok(closeRpc < closeSignal && closeSignal < localStop);
  assert.match(
    closeRoomHandler[1],
    /if \(!roomError\) \{\s*try \{\s*await boothSession\?\.sendRoomClosed\(\);/,
  );
  assert.match(
    controller,
    /status\.setAttribute\('aria-live', tone === 'error' \? 'assertive' : 'polite'\)/,
  );
});

test('capture cannot start while another room action is busy', async () => {
  const controller = await readFile(new URL('../src/booth-main.js', import.meta.url), 'utf8');
  const captureHandler = controller.match(/function startCapture\(\) \{([\s\S]*?)\n\}/);

  assert.ok(captureHandler);
  assert.match(captureHandler[1], /if \(busy \|\| captureRunning\)/);
});

test('secondary booth controls use a high-contrast plum boundary', async () => {
  const styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
  const secondaryButtonStyles = styles.match(/\.booth-secondary-button\s*\{([^}]+)\}/);

  assert.ok(secondaryButtonStyles);
  assert.match(secondaryButtonStyles[1], /border:\s*2px solid var\(--plum\)/);
});

test('four paired shots render as one vertical photobooth strip on mobile and desktop', async () => {
  const [controller, styles] = await Promise.all([
    readFile(new URL('../src/booth-main.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
  ]);
  const stripStyles = styles.match(/\.booth-strip\s*\{([^}]+)\}/);
  const frameStyles = styles.match(/\.booth-strip img\s*\{([^}]+)\}/);
  const mobileStripStyles = styles.match(
    /@media \(max-width: 760px\)\s*\{[\s\S]*?\.booth-strip\s*\{([^}]+)\}/,
  );

  assert.match(controller, /width:\s*1280,\s*height:\s*480/);
  assert.match(controller, /image\.width = 1280;/);
  assert.match(controller, /image\.height = 480;/);
  assert.ok(stripStyles);
  assert.match(stripStyles[1], /grid-template-columns:\s*1fr/);
  assert.ok(frameStyles);
  assert.match(frameStyles[1], /height:\s*auto/);
  assert.match(frameStyles[1], /aspect-ratio:\s*8\s*\/\s*3/);
  assert.ok(mobileStripStyles);
  assert.match(mobileStripStyles[1], /grid-template-columns:\s*1fr/);
});
