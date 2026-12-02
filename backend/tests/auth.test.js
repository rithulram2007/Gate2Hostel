import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { clearRefreshTokenCookie, sendRefreshTokenCookie } from '../utils/jwt.js';

const mongoUri = 'mongodb://127.0.0.1:27017/gate2hostel_auth_test_' + randomUUID().replaceAll('-', '');
const accessSecret = randomUUID();

async function freePort() {
  const reservation = createServer();
  reservation.listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const { port } = reservation.address();
  await new Promise((resolve) => reservation.close(resolve));
  return port;
}

test('auth keeps the same user ID through login, order permissions, refresh and logout', { timeout: 25000 }, async (t) => {
  const database = await mongoose.createConnection(mongoUri, { serverSelectionTimeoutMS: 3000 }).asPromise();
  let child;
  t.after(async () => {
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      const closed = once(child, 'close');
      child.kill();
      await closed;
    }
    try {
      await database.dropDatabase();
    } finally {
      await database.close();
    }
  });

  const port = await freePort();
  child = spawn(process.execPath, ['server.js'], {
    cwd: new URL('../', import.meta.url),
    env: {
      ...process.env,
      PORT: String(port),
      MONGO_URI: mongoUri,
      NODE_ENV: 'test',
      ALLOW_TEST_MOCKS: 'true',
      JWT_ACCESS_SECRET: accessSecret,
      JWT_REFRESH_SECRET: randomUUID()
    },
    stdio: 'ignore'
  });

  async function request(path, { method = 'GET', body, token, cookie } = {}) {
    const response = await fetch(`http://127.0.0.1:${port}/api${path}`, {
      method,
      headers: {
        ...(body && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(cookie && { Cookie: cookie })
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(3000)
    });
    return {
      status: response.status,
      cookie: response.headers.get('set-cookie'),
      body: await response.json()
    };
  }

  let health;
  for (let attempt = 0; attempt < 60; attempt++) {
    health = await request('/health').catch(() => null);
    if (health?.status === 200 || child.exitCode !== null) break;
    await delay(100);
  }
  assert.equal(health?.status, 200, 'local test API should start');

  const post = (path, body, options) => request(path, { method: 'POST', body, ...options });
  const register = (name) => post('/auth/register', {
    name, email: `${name}@vitstudent.ac.in`, password: 'test-password-only'
  });

  const student = await register('requester');
  const partner = await register('partner');
  const other = await register('other');
  for (const user of [student, partner, other]) {
    assert.equal(user.status, 201);
    assert.match(user.body.user._id, /^[a-f0-9]{24}$/);
    assert.equal(user.body.user._id, user.body.user.id);
  }
  const studentId = student.body.user._id;
  const partnerId = partner.body.user._id;
  assert.equal((await post('/profile/wallet/deposit', { amount: 100 }, { token: student.body.accessToken })).status, 200);
  const created = await post('/orders', {
    category: 'parcel', itemName: 'Regression parcel', pickupLocation: 'Main Gate',
    dropHostel: 'MH-A', rewardAmount: 20, expectedTime: new Date(Date.now() + 3600000).toISOString()
  }, { token: student.body.accessToken });
  assert.equal(created.status, 201);
  const orderId = created.body.order._id;
  assert.equal((await request(`/orders/${orderId}/accept`, {
    method: 'PUT', token: partner.body.accessToken
  })).status, 200);

  const wrong = await post('/auth/login', { email: 'requester@vitstudent.ac.in', password: 'wrong' });
  assert.equal(wrong.status, 401);
  const login = async (email) => post('/auth/login', { email, password: 'test-password-only' });
  const studentLogin = await login('requester@vitstudent.ac.in');
  const partnerLogin = await login('partner@vitstudent.ac.in');
  assert.equal(studentLogin.status, 200);
  assert.equal(partnerLogin.status, 200);
  assert.equal(studentLogin.body.user._id, studentId);
  assert.equal(partnerLogin.body.user._id, partnerId);

  const studentAuth = { token: studentLogin.body.accessToken };
  const partnerAuth = { token: partnerLogin.body.accessToken };
  const history = await request('/orders/history', studentAuth);
  const deliveries = await request('/orders/history', partnerAuth);
  assert.equal(history.body.orders[0].student._id, studentId);
  assert.equal(deliveries.body.orders[0].partner._id, partnerId);
  const ownerOrder = await request(`/orders/${orderId}`, studentAuth);
  const partnerOrder = await request(`/orders/${orderId}`, partnerAuth);
  assert.match(ownerOrder.body.order.otp, /^\d{6}$/);
  assert.equal(partnerOrder.body.order.otp, undefined);
  assert.equal((await post(`/chat/${orderId}`, { content: 'At the gate' }, partnerAuth)).status, 201);
  assert.equal((await request(`/chat/${orderId}`, studentAuth)).body.messages.length, 1);
  assert.equal((await request(`/chat/${orderId}`, { token: other.body.accessToken })).status, 403);

  const google = await post('/auth/google', { idToken: 'mock_token_google_test' });
  assert.equal(google.status, 200);
  assert.equal((await request('/profile/me', { token: google.body.accessToken })).body.user._id, google.body.user._id);

  const cookie = studentLogin.cookie.split(';', 1)[0];
  assert.match(studentLogin.cookie, /HttpOnly/i);
  const expired = jwt.sign({ id: studentId }, accessSecret, { expiresIn: -1 });
  assert.equal((await request('/profile/me', { token: expired })).status, 401);
  const refreshed = await post('/auth/refresh', {}, { cookie });
  assert.equal(refreshed.status, 200);
  assert.equal((await request('/profile/me', { token: refreshed.body.accessToken })).body.user._id, studentId);

  const logout = await post('/auth/logout', {}, { cookie });
  assert.equal(logout.status, 200);
  assert.match(logout.cookie, /^refreshToken=;/);
  assert.match(logout.cookie, /SameSite=Lax/i);
  assert.equal((await post('/auth/refresh', {}, { cookie: logout.cookie.split(';', 1)[0] })).status, 401);
});

test('logout clears the production cookie with the same attributes used to set it', (t) => {
  const previousMode = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  t.after(() => {
    if (previousMode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousMode;
  });

  const res = { cookie: t.mock.fn(), clearCookie: t.mock.fn() };
  sendRefreshTokenCookie(res, 'test-token');
  clearRefreshTokenCookie(res);
  const [setName, , { maxAge, ...setOptions }] = res.cookie.mock.calls[0].arguments;
  assert.ok(maxAge > 0);
  assert.deepEqual(setOptions, { httpOnly: true, secure: true, sameSite: 'none' });
  assert.deepEqual(res.clearCookie.mock.calls[0].arguments, [setName, setOptions]);
});
