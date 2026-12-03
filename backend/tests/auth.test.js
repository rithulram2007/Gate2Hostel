import assert from 'node:assert/strict';
import { test } from 'node:test';
import jwt from 'jsonwebtoken';
import { clearRefreshTokenCookie, sendRefreshTokenCookie } from '../utils/jwt.js';

import { createTestApi } from './helpers/testApi.js';

test('auth keeps the same user ID through login, order permissions, refresh and logout', { timeout: 25000 }, async (t) => {
  const { request, accessSecret, registerVerified } = await createTestApi(t);
  const post = (path, body, options) => request(path, { method: 'POST', body, ...options });
  const register = registerVerified;

  const student = await register('requester');
  const partner = await register('partner');
  const other = await register('other');
  for (const user of [student, partner, other]) {
    assert.equal(user.status, 200);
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
  assert.equal(ownerOrder.body.order.otp, undefined);
  assert.equal(partnerOrder.body.order.otp, undefined);
  assert.equal((await post(`/chat/${orderId}`, { content: 'At the gate' }, partnerAuth)).status, 201);
  assert.equal((await request(`/chat/${orderId}`, studentAuth)).body.messages.length, 1);
  assert.equal((await request(`/chat/${orderId}`, { token: other.body.accessToken })).status, 403);

  assert.equal((await post('/auth/google', { idToken: 'mock_token_google_test' })).status, 400);

  const cookie = studentLogin.cookie.split(';', 1)[0];
  assert.match(studentLogin.cookie, /HttpOnly/i);
  const { iat, exp, ...claims } = jwt.decode(studentLogin.body.accessToken);
  const expired = jwt.sign(claims, accessSecret, { expiresIn: -1 });
  assert.equal((await request('/profile/me', { token: expired })).status, 401);
  const refreshed = await post('/auth/refresh', {}, { cookie });
  assert.equal(refreshed.status, 200);
  assert.equal((await request('/profile/me', { token: refreshed.body.accessToken })).body.user._id, studentId);

  const rotatedCookie = refreshed.cookie.split(';', 1)[0];
  assert.notEqual(rotatedCookie, cookie);
  const logout = await post('/auth/logout', {}, { cookie: rotatedCookie });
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
  const cookieToken = jwt.sign({ exp: Math.floor(Date.now() / 1000) + 3600 }, 'synthetic-test-secret');
  sendRefreshTokenCookie(res, cookieToken);
  clearRefreshTokenCookie(res);
  const [setName, , { expires, ...setOptions }] = res.cookie.mock.calls[0].arguments;
  assert.ok(expires > new Date());
  assert.deepEqual(setOptions, { httpOnly: true, secure: true, sameSite: 'none' });
  assert.deepEqual(res.clearCookie.mock.calls[0].arguments, [setName, setOptions]);
});
