import assert from 'node:assert/strict';
import test from 'node:test';
import { getAuthNavigation } from '../src/auth-navigation.js';

test('authenticated sessions navigate to the dashboard once', () => {
  assert.deepEqual(
    getAuthNavigation({ user: { id: 'user-id' } }, false),
    { destination: '/dashboard.html', redirecting: true },
  );
  assert.deepEqual(
    getAuthNavigation({ user: { id: 'user-id' } }, true),
    { destination: null, redirecting: true },
  );
});

test('authenticated sessions return only to a booth route with a valid room code', () => {
  assert.deepEqual(
    getAuthNavigation({ user: { id: 'user-id' } }, false, '/booth.html?code=ab12cdEF'),
    { destination: '/booth.html?code=AB12CDEF', redirecting: true },
  );
  assert.deepEqual(
    getAuthNavigation({ user: { id: 'user-id' } }, false, '/booth.html?code=bad'),
    { destination: '/dashboard.html', redirecting: true },
  );
  assert.deepEqual(
    getAuthNavigation({ user: { id: 'user-id' } }, false, 'https://example.com/booth.html?code=AB12CDEF'),
    { destination: '/dashboard.html', redirecting: true },
  );
});

test('missing sessions stay on the authentication page', () => {
  assert.deepEqual(
    getAuthNavigation(null, false),
    { destination: null, redirecting: false },
  );
});

test('signing out resets redirect state so a later login can navigate again', () => {
  const signedIn = getAuthNavigation({ user: { id: 'first-user' } }, false);
  const signedOut = getAuthNavigation(null, signedIn.redirecting);
  const signedInAgain = getAuthNavigation({ user: { id: 'second-user' } }, signedOut.redirecting);

  assert.deepEqual(signedOut, { destination: null, redirecting: false });
  assert.deepEqual(signedInAgain, { destination: '/dashboard.html', redirecting: true });
});
