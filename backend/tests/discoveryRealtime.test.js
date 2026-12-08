import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Types } from 'mongoose';
import { createTestApi } from './helpers/testApi.js';

const { io } = createRequire(new URL('../../frontend/package.json', import.meta.url))('socket.io-client');
const apiOptions = (token, method = 'GET', body) => ({ token, method, body });

test('discovery searches display fields and applies stable sorting and pagination', { timeout: 45000 }, async (t) => {
  const { database, request, registerVerified } = await createTestApi(t);
  const owner = (await registerVerified('requester')).body.user;
  const { accessToken } = (await registerVerified('viewer')).body;
  const student = new Types.ObjectId(owner._id);
  const createdAt = new Date();
  const rows = Array.from({ length: 7 }, (_, index) => ({
    student, category: index === 6 ? 'shop' : 'parcel', itemName: 'Parcel ' + index,
    pickupLocation: 'Main Gate', dropHostel: index === 5 ? 'LH-A' : 'MH-A PRIVATE-ROOM',
    status: index === 4 ? 'accepted' : 'pending', rewardAmount: index < 3 ? 20 : 15,
    createdAt
  }));
  rows[0].itemName = 'Parcel [special]';
  await database.collection('orders').insertMany(rows);
  const get = (qs) => request('/orders?' + qs, { token: accessToken });
  const params = 'search=requester&category=parcel&dropHostel=group_mh&minReward=18&sortBy=reward_desc&limit=2';
  const first = (await get(params)).body;
  const second = (await get(params + '&page=2')).body;
  assert.equal(first.total, 3);
  assert.equal(first.orders.length, 2);
  assert.equal(second.orders.length, 1);
  assert.equal(new Set([...first.orders, ...second.orders].map((row) => row._id)).size, 3);
  assert.deepEqual((await get(params + '&page=99')).body.orders, second.orders);
  assert.equal((await get('search=%5Bspecial%5D')).body.total, 1);
  assert.equal((await get('search=PRIVATE-ROOM')).body.total, 0);
  assert.equal((await get('dropHostel=LH-A')).body.total, 1);
  assert.equal((await get('sortBy=reward_asc')).body.orders[0].rewardAmount, 15);
  const newest = (await get('sortBy=newest')).body.orders.map(({ _id }) => _id);
  assert.deepEqual((await get('sortBy=oldest')).body.orders.map(({ _id }) => _id), [...newest].reverse());
  assert.equal((await get('search=' + 'a'.repeat(101))).status, 400);
  assert.ok(first.orders.every((row) => row.dropHostel === 'MH-A' && row.student.name === 'requester'));
  const collection = database.collection('orders');
  const index = { status: 1, createdAt: -1, _id: -1 };
  await collection.createIndex(index);
  const explained = await collection.find({ status: 'pending' }).sort({ createdAt: -1, _id: -1 })
    .hint(index).limit(2).explain('executionStats');
  assert.equal(explained.executionStats.nReturned, 2);
  assert.doesNotMatch(JSON.stringify(explained.queryPlanner.winningPlan), /"stage":"SORT"/);
});

test('order events, persistent unread notices and chat cursors recover across reconnects', { timeout: 55000 }, async (t) => {
  const { request, registerVerified, url } = await createTestApi(t);
  const owner = (await registerVerified('owner')).body.accessToken;
  const partner = (await registerVerified('partner')).body.accessToken;
  const clients = [];
  t.after(() => clients.forEach((socket) => socket.disconnect()));
  const open = async (token) => {
    const socket = io(url, { auth: { token }, autoConnect: false, reconnection: false, transports: ['websocket'] });
    clients.push(socket);
    const ready = once(socket, 'realtime_ready', { signal: AbortSignal.timeout(7500) });
    socket.connect();
    await ready;
    return socket;
  };
  const ownerSocket = await open(owner);
  let partnerSocket = await open(partner);
  const waitFor = (socket, event) => once(socket, event, { signal: AbortSignal.timeout(7500) });
  const as = (token, path, method, body) => request(path, apiOptions(token, method, body));
  const create = () => as(owner, '/orders', 'POST', {
    category: 'restaurant', itemName: 'Swiggy Order - private contents', pickupLocation: '1A Gate, east side',
    specialInstructions: 'Meet by the pillar', dropHostel: 'MH-A', rewardAmount: 10,
    expectedTime: new Date(Date.now() + 3600000).toISOString()
  });
  assert.equal((await as(owner, '/profile/wallet/deposit', 'POST', { amount: 30 })).status, 200);

  const posted = waitFor(partnerSocket, 'order_created');
  const order = (await create()).body.order;
  const [event] = await posted;
  assert.equal(event.id, order._id);
  assert.equal(event.itemName, 'Swiggy Order');
  const path = '/orders/' + order._id;
  const preview = (await as(partner, path)).body.order;
  assert.equal(preview.itemName, 'Swiggy Order');
  assert.equal(preview.pickupLocation, '1A Gate, east side');
  assert.equal(preview.specialInstructions, undefined);
  assert.equal((await as(partner, '/orders')).body.orders[0].itemName, 'Swiggy Order');
  const action = (token, name, data) => as(token, '/orders/' + order._id + '/' + name, 'PUT', data);
  const orderEvent = (status) => async (perform) => {
    const changed = waitFor(ownerSocket, 'order_status_change');
    assert.equal((await perform()).status, 200);
    assert.equal((await changed)[0].status, status);
  };
  await orderEvent('accepted')(() => action(partner, 'accept'));
  const assigned = (await as(partner, path)).body.order;
  assert.equal(assigned.itemName, 'Swiggy Order - private contents');
  assert.equal(assigned.specialInstructions, 'Meet by the pillar');
  await orderEvent('picked_up')(() => action(partner, 'pickup'));
  const join = (socket) => socket.timeout(3500).emitWithAck('join_room', order._id);
  assert.equal((await join(ownerSocket)).success, true);
  assert.equal((await join(partnerSocket)).success, true);
  const chat = '/chat/' + order._id;
  const send = (index) => as(owner, chat, 'POST', { content: 'Message ' + index, clientMessageId: 'message-id-test-' + index });
  const instant = waitFor(partnerSocket, 'new_message');
  const first = await send(0);
  assert.equal(first.status, 201);
  assert.equal((await instant)[0]._id, first.body.message._id);
  assert.equal((await send(0)).status, 200);

  partnerSocket.disconnect();
  for (let index = 1; index <= 5; index++) assert.equal((await send(index)).status, 201);
  partnerSocket = await open(partner);
  assert.equal((await join(partnerSocket)).success, true);
  const backlog = (await as(partner, chat + '?after=' + first.body.message._id + '&limit=2')).body;
  assert.deepEqual(backlog.messages.map(({ content }) => content), ['Message 1', 'Message 2']);
  assert.equal(backlog.hasMore, true);
  const newest = (await as(partner, chat + '?limit=3')).body;
  assert.deepEqual(newest.messages.map(({ content }) => content), ['Message 3', 'Message 4', 'Message 5']);
  const previous = (await as(partner, chat + '?limit=3&before=' + newest.messages[0]._id)).body;
  assert.deepEqual(previous.messages.map(({ content }) => content), ['Message 0', 'Message 1', 'Message 2']);
  assert.equal(previous.hasMore, false);

  const detail = (await as(owner, '/orders/' + order._id)).body.order;
  await orderEvent('delivered')(() => action(partner, 'deliver', { otp: detail.otp }));
  const other = (await create()).body.order;
  const cancelled = waitFor(partnerSocket, 'order_cancelled');
  assert.equal((await as(owner, '/orders/' + other._id + '/cancel', 'PUT')).status, 200);
  assert.equal((await cancelled)[0].orderId, other._id);
  const ownerInbox = (await as(owner, '/notifications')).body;
  const partnerInbox = (await as(partner, '/notifications')).body;
  assert.equal(ownerInbox.unreadCount, 6);
  assert.equal(partnerInbox.unreadCount, 3);
  assert.ok(partnerInbox.notifications.every((n) => n.order === order._id));
  assert.equal((await as(owner, '/notifications/read', 'PUT')).status, 200);
  assert.equal((await as(owner, '/notifications')).body.unreadCount, 0);
  assert.equal((await as(partner, '/notifications')).body.unreadCount, 3);
});

test('a partial inbox write retries after settlement without duplicate notifications or credits', { timeout: 55000 }, async (t) => {
  const { database, request, registerVerified } = await createTestApi(t);
  const owner = (await registerVerified('retryowner')).body;
  const partner = (await registerVerified('retrypartner')).body;
  const as = (account, route, method, body) => request(route, apiOptions(account.accessToken, method, body));
  const partnerId = new Types.ObjectId(partner.user._id);
  assert.equal((await as(owner, '/profile/wallet/deposit', 'POST', { amount: 40 })).status, 200);
  const created = await as(owner, '/orders', 'POST', { category: 'parcel', itemName: 'Notification retry',
    pickupLocation: 'Gate', dropHostel: 'MH-A', rewardAmount: 10.25,
    expectedTime: new Date(Date.now() + 3600000).toISOString() });
  assert.equal(created.status, 201);
  const id = created.body.order._id;
  const route = '/orders/' + id;
  assert.equal((await as(partner, route + '/accept', 'PUT')).status, 200);
  assert.equal((await as(partner, route + '/pickup', 'PUT')).status, 200);
  const { otp } = (await as(owner, route)).body.order;

  await database.db.command({ collMod: 'notifications', validator: {
    $or: [{ recipient: { $ne: partnerId } }, { title: { $ne: 'Order delivered' } }]
  } });
  const deliver = () => as(partner, route + '/deliver', 'PUT', { otp });
  const delivered = await deliver();
  assert.equal(delivered.status, 200);
  assert.equal(delivered.body.walletBalance, 10.25);
  assert.equal(delivered.body.order.status, 'delivered');
  assert.equal('notificationOutbox' in delivered.body.order, false);

  const notices = database.collection('notifications');
  const event = { order: new Types.ObjectId(id), title: 'Order delivered' };
  assert.equal(await notices.countDocuments(event), 1);
  assert.equal((await as(owner, '/notifications/read', 'PUT')).status, 200);
  const orders = database.collection('orders');
  const pending = { _id: event.order, 'notificationOutbox.action': 'delivered' };
  assert.equal(await orders.countDocuments(pending), 1);

  await database.db.command({ collMod: 'notifications', validator: {} });
  const deadline = Date.now() + 14000;
  while (await orders.countDocuments(pending) && Date.now() < deadline) await delay(100);
  assert.equal(await orders.countDocuments(pending), 0);
  assert.equal(await notices.countDocuments(event), 2);
  assert.equal(await notices.countDocuments({ ...event, recipient: partnerId, isRead: false }), 1);
  assert.equal(await notices.countDocuments({ ...event, recipient: new Types.ObjectId(owner.user._id), isRead: true }), 1);

  assert.equal((await deliver()).body.replayed, true);
  assert.equal(await notices.countDocuments(event), 2);
  const transactions = database.collection('transactions');
  assert.equal(await transactions.countDocuments({ user: partnerId, order: event.order, type: 'reward_received' }), 1);
  await transactions.insertMany([
    { user: partnerId, type: 'reward_received', status: 'success', amount: 0.1 },
    { user: partnerId, type: 'reward_received', status: 'success', amount: 0.2 },
    { user: partnerId, type: 'reward_received', status: 'failed', amount: 500 },
    { user: partnerId, type: 'deposit_refund', status: 'success', amount: 100 }
  ]);
  assert.deepEqual((await as(partner, '/transactions/earnings')).body, { total: '10.55', count: 3 });
  assert.deepEqual((await as(owner, '/transactions/earnings')).body, { total: '0', count: 0 });
  assert.equal((await request('/transactions/earnings')).status, 401);
});
