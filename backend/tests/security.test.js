import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import mongoose from 'mongoose';
import { createTestApi } from './helpers/testApi.js';

const { io } = createRequire(new URL('../../frontend/package.json', import.meta.url))('socket.io-client');
const password = 'test-password-only';
const newPassword = 'replacement-password';
const cookieOf = (response) => response.cookie?.split(';', 1)[0];

test('mailbox ownership and password reset require real, expiring, single-use emailed links', { timeout: 45000 }, async (t) => {
  const { request, database, mailbox } = await createTestApi(t);
  const post = (path, body, options) => request(path, { method: 'POST', body, ...options });
  const email = 'ownership@vitstudent.ac.in';
  const signIn = (pass) => post('/auth/login', { email, password: pass });
  const registration = await post('/auth/register', { name: 'Ownership', email, password: 'preclaimed-password' });
  assert.equal(registration.status, 202);
  assert.equal(registration.body.accessToken, undefined);
  assert.equal(registration.cookie, null);
  const users = database.collection('users');
  const original = await users.findOne({ email });
  assert.equal(original.password, undefined);
  assert.equal((await signIn('preclaimed-password')).status, 401);

  const expired = await mailbox.receive(email, 'verify-email');
  assert.notEqual(original.emailVerificationToken, expired);
  await users.updateOne({ email }, { $set: { emailVerificationExpires: new Date(0) } });
  assert.equal((await post('/auth/verify-email', { token: expired, password })).status, 400);
  assert.equal((await post('/auth/resend-verification', { email })).status, 202);
  const verify = await mailbox.receive(email, 'verify-email');
  const confirmations = await Promise.all([1, 2].map(() => post('/auth/verify-email', { token: verify, password })));
  assert.deepEqual(confirmations.map(({ status }) => status).sort(), [200, 400]);

  const first = await signIn(password);
  const second = await signIn(password);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal((await signIn('preclaimed-password')).status, 401);

  assert.equal((await post('/auth/forgot-password', { email })).status, 202);
  const oldReset = await mailbox.receive(email, 'reset-password');
  await users.updateOne({ email }, { $set: { resetPasswordExpire: new Date(0) } });
  assert.equal((await post('/auth/reset-password', { token: oldReset, password: newPassword })).status, 400);
  assert.equal((await post('/auth/forgot-password', { email })).status, 202);
  const reset = await mailbox.receive(email, 'reset-password');
  const changes = await Promise.all([1, 2].map(() => post('/auth/reset-password', { token: reset, password: newPassword })));
  assert.deepEqual(changes.map(({ status }) => status).sort(), [200, 400]);
  for (const response of [first, second]) {
    assert.equal((await request('/profile/me', { token: response.body.accessToken })).status, 401);
    assert.equal((await post('/auth/refresh', {}, { cookie: cookieOf(response) })).status, 401);
  }
  assert.equal((await signIn(password)).status, 401);
  assert.equal((await signIn(newPassword)).status, 200);
});

test('refresh rotation rejects replay and logout revokes only the targeted session', { timeout: 40000 }, async (t) => {
  const { request, registerVerified } = await createTestApi(t);
  const first = await registerVerified('sessions');
  const post = (path, body, options) => request(path, { method: 'POST', body, ...options });
  const other = await post('/auth/login', { email: 'sessions@vitstudent.ac.in', password });
  const old = cookieOf(first);
  const rotated = await post('/auth/refresh', {}, { cookie: old });
  assert.equal(rotated.status, 200);
  assert.notEqual(cookieOf(rotated), old);
  assert.equal((await post('/auth/refresh', {}, { cookie: old })).status, 401);
  assert.equal((await post('/auth/refresh', {}, { cookie: cookieOf(rotated) })).status, 401);
  assert.equal((await request('/profile/me', { token: rotated.body.accessToken })).status, 401);
  assert.equal((await request('/profile/me', { token: other.body.accessToken })).status, 200);
  assert.equal((await post('/auth/logout', {}, { cookie: cookieOf(other) })).status, 200);
  assert.equal((await post('/auth/refresh', {}, { cookie: cookieOf(other) })).status, 401);
  assert.equal((await request('/profile/me', { token: other.body.accessToken })).status, 401);
});

test('participant privacy applies to order previews, profiles, chat and reassigned sockets', { timeout: 45000 }, async (t) => {
  const { request, database, registerVerified, url } = await createTestApi(t);
  const owner = await registerVerified('owner', { phone: '1234567890', roomNumber: 'SecretRoom', hostel: 'PrivateHostel', block: 'B' });
  const partner = await registerVerified('partner');
  const replacement = await registerVerified('replacement');
  const admin = await registerVerified('admin');
  await database.collection('users').updateOne({ _id: new mongoose.Types.ObjectId(admin.body.user._id) }, { $set: { role: 'admin' } });
  const as = (user, path, method = 'GET', body) => request(path, { token: user.body.accessToken, method, body });
  assert.equal((await as(owner, '/admin/analytics')).status, 403);
  assert.equal((await as(admin, '/admin/analytics')).status, 200);
  assert.equal((await as(owner, '/profile/update', 'PUT', { role: 'admin' })).status, 400);
  assert.equal((await as(owner, '/profile/wallet/deposit', 'POST', { amount: 50 })).status, 200);
  const created = await as(owner, '/orders', 'POST', {
    category: 'parcel', itemName: 'Parcel', pickupLocation: 'Main Gate', dropHostel: 'MH-A SecretRoom',
    specialInstructions: 'Keep at private door', rewardAmount: 10, expectedTime: new Date(Date.now() + 60000).toISOString()
  });
  assert.equal(created.status, 201);
  const id = created.body.order._id;
  const path = '/orders/' + id;
  await database.collection('orders').updateOne({ _id: new mongoose.Types.ObjectId(id) }, {
    $set: { attachmentMedia: 'private-fixture.png' }
  });
  for (const result of [
    (await as(partner, '/orders')).body.orders[0],
    (await as(partner, path)).body.order,
    (await as(partner, '/profile/public/' + owner.body.user._id)).body.profile
  ]) {
    assert.ok(result);
    assert.doesNotMatch(JSON.stringify(result), /1234567890|SecretRoom|PrivateHostel|owner@vitstudent|private door|private-fixture|hasPrivateAttachment/);
  }
  assert.equal((await as(partner, path + '/attachment')).status, 403);

  assert.equal((await as(partner, path + '/accept', 'PUT')).status, 200);
  const privateOrder = (await as(partner, path)).body.order;
  assert.equal(privateOrder.hasPrivateAttachment, true);
  assert.equal(privateOrder.attachmentMedia, undefined);
  assert.equal((await as(partner, path + '/attachment')).status, 503);
  assert.equal(privateOrder.student.phone, '1234567890');
  assert.equal(privateOrder.student.roomNumber, 'SecretRoom');
  assert.equal((await as(admin, path)).status, 403);

  const clients = [];
  t.after(() => clients.forEach((socket) => socket.disconnect()));
  const connect = (user) => new Promise((resolve, reject) => {
    const socket = io(url, { auth: { token: user.body.accessToken }, transports: ['websocket'], reconnection: false, timeout: 3500 });
    clients.push(socket);
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
  const [studentSocket, oldSocket, newSocket] = await Promise.all([connect(owner), connect(partner), connect(replacement)]);
  const join = (socket) => socket.timeout(3000).emitWithAck('join_room', id);
  assert.deepEqual(await join(oldSocket), { success: true });
  assert.deepEqual(await join(studentSocket), { success: true });
  assert.deepEqual(await join(newSocket), { success: false });
  const chat = '/chat/' + id;
  assert.equal((await as(partner, chat, 'POST', { content: 'Old private conversation' })).status, 201);
  assert.equal((await as(admin, chat)).status, 403);

  assert.equal((await as(partner, path + '/cancel', 'PUT')).status, 200);
  assert.equal((await as(replacement, path + '/accept', 'PUT')).status, 200);
  assert.deepEqual(await join(oldSocket), { success: false });
  assert.equal((await as(partner, chat)).status, 403);
  assert.equal((await as(partner, path)).status, 403);
  assert.equal((await as(partner, path + '/attachment')).status, 403);
  assert.equal((await as(replacement, chat)).body.messages.length, 0);

  assert.deepEqual(await join(studentSocket), { success: true });
  assert.deepEqual(await join(newSocket), { success: true });
  let oldEvents = 0;
  oldSocket.on('new_message', () => oldEvents++);
  oldSocket.on('user_typing', () => oldEvents++);
  const received = new Promise((resolve) => newSocket.once('new_message', resolve));
  assert.equal((await as(owner, chat, 'POST', { content: 'Current private conversation' })).status, 201);
  const message = await Promise.race([received, delay(3000)]);
  assert.equal(message?.content, 'Current private conversation');
  oldSocket.emit('typing_start', { roomId: id });
  await delay(200);
  assert.equal(oldEvents, 0);
});

test('upload validation and origin checks reject unsafe requests', { timeout: 40000 }, async (t) => {
  const { request, registerVerified } = await createTestApi(t);
  const login = await registerVerified('uploads');
  const token = login.body.accessToken;
  const file = (type, bytes) => {
    const form = new FormData();
    form.append('photo', new Blob([bytes], { type }), 'photo');
    return form;
  };
  const upload = (body, authorization = token) => request('/profile/photo', {
    method: 'POST', body, token: authorization
  });
  assert.equal((await upload(file('image/svg+xml', '<svg/>'))).status, 400);
  assert.equal((await upload(file('image/png', 'not an image'))).status, 400);
  assert.equal((await upload(file('image/png', new Uint8Array(5 * 1024 * 1024 + 1)))).status, 413);
  assert.equal((await upload(file('image/png', 'not an image'), null)).status, 401);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF3sAAAAASUVORK5CYII=', 'base64');
  assert.equal((await upload(file('image/png', png))).status, 200);
  const validCookie = cookieOf(login);
  const blocked = await request('/auth/logout', { method: 'POST', cookie: validCookie, origin: 'https://unrelated.example' });
  assert.equal(blocked.status, 403);
  assert.equal((await request('/profile/me', { token })).status, 200);
  assert.equal((await request('/auth/logout', { method: 'POST', cookie: validCookie, origin: 'http://localhost:5173' })).status, 200);
  assert.equal((await request('/profile/me', { token })).status, 401);
});
