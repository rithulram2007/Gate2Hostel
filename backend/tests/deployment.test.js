import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createTestApi } from './helpers/testApi.js';
import { seedDemo } from './helpers/seedDemo.js';

const { io } = createRequire(new URL('../../frontend/package.json', import.meta.url))('socket.io-client');

test('bundled production serves deep links and supports the verified campus workflow', { timeout: 55000 }, async (t) => {
  const fixture = await createTestApi(t, undefined, { serveFrontend: true, production: true });
  const { request, url } = fixture;
  const page = await fetch(url + '/reset-password', { headers: { Accept: 'text/html' } });
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /connect-src 'self' ws:\/\/127\.0\.0\.1:/);
  const html = await page.text();
  const script = html.match(/src="(\/assets\/[^" ]+\.js)"/)[1];
  assert.match((await fetch(url + script)).headers.get('content-type'), /javascript/);
  assert.equal((await fetch(url + '/assets/missing.js')).status, 404);
  assert.equal((await request('/does-not-exist')).status, 404);
  assert.equal((await request('/health', { origin: 'https://foreign.invalid' })).status, 403);

  const { student, partner, admin, active, complaint } = await seedDemo(fixture);
  const login = await request('/auth/login', { method: 'POST', origin: url,
    body: { email: partner.user.email, password: 'test-password-only' } });
  assert.equal(login.status, 200);
  assert.match(login.cookie, /; HttpOnly/i);
  assert.match(login.cookie, /; Secure/i);
  assert.match(login.cookie, /; SameSite=Lax/i);
  const refresh = await request('/auth/refresh', { method: 'POST', origin: url, cookie: login.cookie.split(';')[0] });
  assert.equal(refresh.status, 200);

  const socket = io(url, { auth: { token: refresh.body.accessToken }, transports: ['websocket'],
    extraHeaders: { Origin: url }, autoConnect: false, reconnection: false });
  t.after(() => socket.disconnect());
  const ready = once(socket, 'realtime_ready', { signal: AbortSignal.timeout(6000) });
  socket.connect();
  await ready;
  assert.equal((await socket.timeout(3000).emitWithAck('join_room', active)).success, true);
  const message = once(socket, 'new_message', { signal: AbortSignal.timeout(6000) });
  assert.equal((await request('/chat/' + active, { method: 'POST', token: student.accessToken,
    body: { content: 'Production smoke check.' } })).status, 201);
  assert.equal((await message)[0].content, 'Production smoke check.');
  assert.deepEqual((await request('/transactions/earnings', { token: refresh.body.accessToken })).body, { total: '25', count: 1 });
  assert.equal((await request('/admin/analytics', { token: student.accessToken })).status, 403);

  const adminLogin = await request('/auth/login', { method: 'POST',
    body: { email: admin.user.email, password: 'test-password-only' } });
  assert.equal(adminLogin.status, 200);
  assert.equal((await request('/admin/analytics', { token: adminLogin.body.accessToken })).status, 200);
  assert.equal((await request('/complaints/' + complaint, { method: 'PUT', token: adminLogin.body.accessToken,
    body: { status: 'resolved', adminNotes: 'Demo resolution.' } })).status, 200);
  const logout = await request('/auth/logout', { method: 'POST', origin: url,
    cookie: refresh.cookie.split(';')[0], token: refresh.body.accessToken });
  assert.match(logout.cookie, /; Secure; SameSite=Lax/i);
  assert.equal((await request('/profile/me', { token: refresh.body.accessToken })).status, 401);
});
