import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Types } from 'mongoose';
import { createTestApi } from './helpers/testApi.js';

async function register(request, name) {
  const response = await request('/auth/register', {
    method: 'POST',
    body: { name, email: name + '@vitstudent.ac.in', password: 'test-password-only' }
  });
  assert.equal(response.status, 201);
  return { id: Types.ObjectId.createFromHexString(response.body.user._id), token: response.body.accessToken };
}

async function walletFixture(t) {
  const { request, database } = await createTestApi(t);
  const owner = await register(request, 'requester');
  const partner = await register(request, 'partner');
  const as = (user, path, options = {}) => request(path, { ...options, token: user.token });
  const post = (user, path, body, key) => as(user, path, { method: 'POST', body, key });
  const action = (user, id, path, body) => as(user, '/orders/' + id + '/' + path, { method: 'PUT', body });
  const balance = async (user) => (await as(user, '/profile/me')).body.user.walletBalance;
  const deposit = (user, amount, key) => post(user, '/profile/wallet/deposit', { amount }, key);
  const orderInput = (rewardAmount) => ({
    category: 'parcel', itemName: 'Wallet fixture', pickupLocation: 'Main Gate',
    dropHostel: 'MH-A', rewardAmount, expectedTime: new Date(Date.now() + 3600000).toISOString()
  });
  const create = (body, key) => post(owner, '/orders', body, key);
  const readOrder = async (id) => (await as(owner, '/orders/' + id)).body.order;
  const ledger = database.collection('transactions');
  const denyLedgerType = (type) => database.db.command({
    collMod: 'transactions', validator: type ? { type: { $ne: type } } : {}
  });

  return { database, owner, partner, as, post, action, balance, deposit, orderInput, create, readOrder, ledger, denyLedgerType };
}

test('wallet retries deduplicate top-ups and orders, and concurrent reservations cannot overdraw', { timeout: 40000 }, async (t) => {
  const { database, owner, partner, as, balance, deposit, orderInput, create, ledger } = await walletFixture(t);
  const key = randomUUID();
  const repeated = await Promise.all([deposit(owner, '0.10', key), deposit(owner, 0.1, key)]);
  assert.deepEqual(repeated.map(({ status }) => status), [200, 200]);
  assert.deepEqual(repeated.map(({ body }) => body.replayed).sort(), [false, true]);
  assert.equal((await deposit(owner, 0.2, key)).status, 409);
  assert.equal((await deposit(owner, '0.20')).status, 200);
  assert.equal(await balance(owner), 0.3);
  assert.equal(await ledger.countDocuments({ user: owner.id, type: 'deposit' }), 2);
  assert.equal(await deposit(owner, 1, null).then(({ status }) => status), 400);
  for (const amount of [0, -1, '1.001', [2], true, '1e2', 10000.01]) {
    assert.equal((await deposit(owner, amount)).status, 400);
  }
  assert.equal((await create(orderInput('10.005'))).status, 400);
  assert.equal((await create(orderInput('25.00'))).status, 400);
  assert.equal(await database.collection('orders').countDocuments(), 0);

  assert.equal((await deposit(owner, '29.70')).status, 200);
  const input = orderInput('20.01');
  const createKey = randomUUID();
  const attempts = await Promise.all([create(input, createKey), create(input, createKey)]);
  assert.deepEqual(attempts.map(({ status }) => status), [201, 201]);
  assert.equal(attempts[0].body.order._id, attempts[1].body.order._id);
  assert.deepEqual(attempts.slice(0, 2).map(({ body }) => body.replayed).sort(), [false, true]);
  assert.equal((await create({ ...input, rewardAmount: '20.02' }, createKey)).status, 409);
  assert.equal(await balance(owner), 9.99);
  assert.equal(await database.collection('orders').countDocuments(), 1);
  assert.equal(await ledger.countDocuments({ user: owner.id, type: 'reward_payment' }), 1);

  assert.equal((await deposit(owner, '20.01')).status, 200);
  const competing = await Promise.all([create(input), create(input)]);
  assert.deepEqual(competing.map(({ status }) => status).sort(), [201, 400]);
  assert.equal(await database.collection('orders').countDocuments(), 2);
  assert.equal(await balance(owner), 9.99);
  const totals = await ledger.aggregate([
    { $match: { user: owner.id } }, { $group: { _id: null, total: { $sum: '$amountExact' } } }
  ]).toArray();
  assert.equal(Number(totals[0].total.toString()), 9.99);

  const depositFor = await as(partner, '/profile/wallet/deposit', {
    method: 'POST', body: { amount: '0.01', userId: owner.id.toString() }
  });
  assert.equal(depositFor.status, 200);
  assert.equal(await balance(partner), 0.01);
  assert.equal(await balance(owner), 9.99);
});

test('failed ledger writes roll back deposit, reservation, delivery, and cancellation', { timeout: 40000 }, async (t) => {
  const { database, owner, partner, as, action, balance, deposit, orderInput, create, readOrder, ledger, denyLedgerType } = await walletFixture(t);
  assert.equal((await deposit(owner, '100.05')).status, 200);

  await denyLedgerType('deposit');
  const depositKey = randomUUID();
  assert.equal((await deposit(owner, '0.01', depositKey)).status, 500);
  assert.equal(await balance(owner), 100.05);
  await denyLedgerType(null);
  assert.equal((await deposit(owner, '0.01', depositKey)).body.walletBalance, 100.06);

  await denyLedgerType('reward_payment');
  const input = orderInput('20.03');
  const createKey = randomUUID();
  assert.equal((await create(input, createKey)).status, 500);
  assert.equal(await balance(owner), 100.06);
  assert.equal(await database.collection('orders').countDocuments(), 0);
  assert.equal(await ledger.countDocuments({ type: 'reward_payment' }), 0);
  await denyLedgerType(null);

  const created = await create(input, createKey);
  assert.equal(created.status, 201);
  const id = created.body.order._id;
  assert.equal(await balance(owner), 80.03);
  assert.equal((await action(partner, id, 'accept')).status, 200);
  assert.equal((await action(partner, id, 'pickup')).status, 200);
  const { otp } = await readOrder(id);

  await denyLedgerType('reward_received');
  assert.equal((await action(partner, id, 'deliver', { otp })).status, 500);
  const pickedUp = await readOrder(id);
  assert.equal(pickedUp.status, 'picked_up');
  assert.equal(pickedUp.otp, otp);
  const unchangedPartner = (await as(partner, '/profile/me')).body.user;
  assert.equal(unchangedPartner.walletBalance, 0);
  assert.equal(unchangedPartner.totalDeliveries, 0);
  await denyLedgerType(null);

  const deliveries = await Promise.all([
    action(partner, id, 'deliver', { otp }), action(partner, id, 'complete', { otp })
  ]);
  assert.deepEqual(deliveries.map(({ status }) => status), [200, 200]);
  assert.deepEqual(deliveries.map(({ body }) => body.replayed).sort(), [false, true]);
  assert.equal(await balance(partner), 20.03);
  assert.equal(await ledger.countDocuments({ type: 'reward_received' }), 1);

  const cancelledId = (await create(orderInput(10))).body.order._id;
  await denyLedgerType('deposit_refund');
  assert.equal((await action(owner, cancelledId, 'cancel')).status, 500);
  assert.equal((await readOrder(cancelledId)).status, 'pending');
  assert.equal(await balance(owner), 70.03);
  await denyLedgerType(null);

  const cancellations = await Promise.all([
    action(owner, cancelledId, 'cancel'), action(owner, cancelledId, 'cancel')
  ]);
  assert.deepEqual(cancellations.map(({ status }) => status), [200, 200]);
  assert.deepEqual(cancellations.map(({ body }) => body.replayed).sort(), [false, true]);
  assert.equal(await balance(owner), 80.03);
  assert.equal(await ledger.countDocuments({ type: 'deposit_refund' }), 1);
});

test('security deposits roll back with the ledger and preserve legacy wallet values', { timeout: 40000 }, async (t) => {
  const { database, owner, as, post, balance, denyLedgerType, ledger } = await walletFixture(t);
  const verify = '/profile/partner/verify';
  const refund = '/profile/partner/refund';
  assert.equal((await post(owner, verify, {})).status, 400);
  await database.collection('users').updateOne({ _id: owner.id }, { $set: { walletBalance: 500.015 } });
  assert.equal(await balance(owner), 500.015);
  const verifyKey = randomUUID();
  await ledger.createIndex({ type: 1 });
  await denyLedgerType('security_deposit');
  assert.equal((await post(owner, verify, {}, verifyKey)).status, 500);
  assert.equal(await balance(owner), 500.015);
  assert.equal((await as(owner, '/profile/me')).body.user.isVerifiedPartner, false);
  await denyLedgerType(null);

  const verifications = await Promise.all([post(owner, verify, {}, verifyKey), post(owner, verify, {}, verifyKey)]);
  assert.deepEqual(verifications.map(({ status }) => status), [200, 200]);
  assert.equal(await balance(owner), 0.015);
  assert.equal(await ledger.countDocuments({ type: 'security_deposit' }), 1);

  const refundKey = randomUUID();
  await denyLedgerType('deposit_refund');
  assert.equal((await post(owner, refund, {}, refundKey)).status, 500);
  assert.equal(await balance(owner), 0.015);
  assert.equal((await as(owner, '/profile/me')).body.user.isVerifiedPartner, true);
  await denyLedgerType(null);

  const refunds = await Promise.all([post(owner, refund, {}, refundKey), post(owner, refund, {}, refundKey)]);
  assert.deepEqual(refunds.map(({ status }) => status), [200, 200]);
  assert.equal(await balance(owner), 500.015);
  assert.equal((await post(owner, refund, {})).status, 409);
  assert.equal(await ledger.countDocuments({ type: 'deposit_refund' }), 1);
  await database.collection('users').updateOne({ _id: owner.id }, {
    $set: { isVerifiedPartner: true, securityDepositPaid: true }
  });
  assert.equal((await post(owner, refund, {})).status, 409);
  assert.equal(await balance(owner), 500.015);
});

test('an active legacy order with no reservation cannot issue a refund', { timeout: 40000 }, async (t) => {
  const { database, owner, action, balance, deposit, orderInput, create, readOrder, ledger } = await walletFixture(t);
  assert.equal((await deposit(owner, 20)).status, 200);
  const id = (await create(orderInput(10))).body.order._id;
  await ledger.deleteOne({ order: Types.ObjectId.createFromHexString(id), type: 'reward_payment' });
  assert.equal((await action(owner, id, 'cancel')).status, 409);
  assert.equal((await readOrder(id)).status, 'pending');
  assert.equal(await balance(owner), 10);
  assert.equal(await database.collection('transactions').countDocuments({ type: 'deposit_refund' }), 0);
});

test('standalone MongoDB refuses wallet writes without changing balances', {
  timeout: 40000,
  skip: !process.env.GATE2HOSTEL_TEST_STANDALONE_URI
}, async (t) => {
  const { request, database } = await createTestApi(t, process.env.GATE2HOSTEL_TEST_STANDALONE_URI);
  const user = await register(request, 'standalone_user');
  const deposit = await request('/profile/wallet/deposit', { method: 'POST', body: { amount: 20 }, token: user.token });
  assert.equal(deposit.status, 503);
  assert.match(deposit.body.message, /requires? a MongoDB replica set or sharded cluster/);
  assert.equal((await request('/profile/me', { token: user.token })).body.user.walletBalance, 0);
  assert.equal(await database.collection('transactions').countDocuments(), 0);
});
