import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const dashboardUrl = new URL('../dashboard.html', import.meta.url);

test('dashboard exposes labeled partner invite actions and live feedback regions', async () => {
  const html = await readFile(dashboardUrl, 'utf8');
  const controller = await readFile(new URL('../src/dashboard-main.js', import.meta.url), 'utf8');

  assert.match(html, /<main\b[^>]*id="main"/);
  assert.match(html, /id="dashboard-status"[^>]*role="status"/);
  assert.match(html, /id="create-invite"[^>]*type="button"/);
  assert.match(html, /id="invite-code"[^>]*readonly/);
  assert.match(html, /<label[^>]*for="partner-code"/);
  assert.match(html, /id="partner-code"[^>]*maxlength="16"/);
  assert.match(html, /id="accept-invite"[^>]*type="submit"/);
  assert.match(html, /id="dashboard-sign-out"[^>]*type="button"/);
  assert.match(html, /id="booth-action-panel"[^>]*hidden/);
  assert.match(html, /id="create-booth"[^>]*type="button"/);
  assert.match(html, /src="\/src\/dashboard-main\.js"/);
  assert.match(controller, /boothActionPanel\.hidden = !isLinked/);
  assert.match(controller, /createBoothRoom\(client\)/);
  assert.match(controller, /getBoothErrorMessage\(error\)/);
});

test('Vite builds the dashboard as a production page alongside home and auth', async () => {
  const config = await readFile(new URL('../vite.config.js', import.meta.url), 'utf8');

  assert.match(config, /dashboard:\s*resolve\(projectRoot,\s*'dashboard\.html'\)/);
});
