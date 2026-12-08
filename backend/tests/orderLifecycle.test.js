import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Types } from 'mongoose';
import { createTestApi } from './helpers/testApi.js';

async function setup(t) {
  const { database, request, registerVerified } = await createTestApi(t);
  const register = async (name) => {
    const response = await registerVerified(name);
    return { id: response.body.user._id, token: response.body.accessToken };
  };
  const owner = await register('requester');
  const partner = await register('partner');
  const other = await register('other');

  const as = (user, path, method = 'GET', body) => request(path, { method, body, token: user.token });
  const action = (user, id, name, body) => as(user, '/orders/' + id + '/' + name, 'PUT', body);
  const details = (user, id) => as(user, '/orders/' + id);
  const create = async () => {
    const response = await as(owner, '/orders', 'POST', {
      category: 'parcel', itemName: 'Order lifecycle fixture', pickupLocation: 'Main Gate',
      dropHostel: 'MH-A', rewardAmount: 20, expectedTime: new Date(Date.now() + 3600000).toISOString()
    });
    assert.equal(response.status, 201);
    assert.equal(response.body.order.status, 'pending');
    assert.equal(response.body.order.otp, undefined);
    return response.body.order._id;
  };
  assert.equal((await as(owner, '/profile/wallet/deposit', 'POST', { amount: 200 })).status, 200);
  return { database, owner, partner, other, as, action, details, create };
}

test('only one partner accepts and each lifecycle action checks state and ownership', { timeout: 30000 }, async (t) => {
  const { database, owner, partner, other, as, action, details, create } = await setup(t);
  const id = await create();
  const orders = database.collection('orders');
  const orderId = Types.ObjectId.createFromHexString(id);
  const pending = await orders.findOne({ _id: orderId });
  assert.equal(pending.otp, undefined);
  assert.equal(pending.otpSentAt, undefined);
  assert.equal((await action(owner, id, 'accept')).status, 403);

  const candidates = [partner, other];
  const raced = await Promise.all(candidates.map((candidate) => action(candidate, id, 'accept')));
  assert.deepEqual(raced.map(({ status }) => status).sort(), [200, 409]);
  const winningIndex = raced.findIndex(({ status }) => status === 200);
  const winner = candidates[winningIndex];
  const unassigned = candidates[1 - winningIndex];
  assert.equal(raced[winningIndex].body.order.partner, winner.id);
  assert.equal((await details(owner, id)).body.order.otp, undefined);

  assert.equal((await action(winner, id, 'deliver', { otp: '123456' })).status, 409);
  assert.equal((await action(owner, id, 'pickup')).status, 403);
  assert.equal((await action(unassigned, id, 'pickup')).status, 403);
  const pickup = await action(winner, id, 'pickup');
  assert.equal(pickup.status, 200);
  assert.equal(pickup.body.order.status, 'picked_up');
  assert.equal(pickup.body.order.otp, undefined);
  assert.ok(Date.parse(pickup.body.order.otpExpiresAt) > Date.now());
  assert.equal((await action(winner, id, 'pickup')).status, 409);
  assert.equal((await action(owner, id, 'cancel')).status, 409);
  assert.equal((await action(winner, id, 'cancel')).status, 409);
  assert.equal((await action(unassigned, id, 'cancel')).status, 403);
  assert.equal((await action(unassigned, id, 'deliver', { otp: '123456' })).status, 403);

  const previous = (await details(owner, id)).body.order.otp;
  assert.match(previous, /^\d{6}$/);
  assert.equal((await details(winner, id)).body.order.otp, undefined);
  assert.equal((await details(unassigned, id)).status, 403);
  assert.equal((await action(winner, id, 'otp/renew')).status, 403);
  assert.equal((await action(owner, id, 'otp/renew')).status, 409);

  await orders.updateOne({ _id: orderId }, { $set: { otpSentAt: new Date(Date.now() - 31 * 60000), otpAttempts: 3 } });
  assert.equal((await action(winner, id, 'deliver', { otp: previous })).status, 409);
  assert.equal((await orders.findOne({ _id: orderId })).otpAttempts, 3);
  assert.equal((await details(owner, id)).body.order.otp, undefined);

  const renewals = await Promise.all([action(owner, id, 'otp/renew'), action(owner, id, 'otp/renew')]);
  assert.deepEqual(renewals.map(({ status }) => status).sort(), [200, 409]);
  const fresh = renewals.find(({ status }) => status === 200).body.order;
  assert.match(fresh.otp, /^\d{6}$/);
  assert.notEqual(fresh.otp, previous);
  assert.equal(fresh.otpAttempts, 0);
  assert.equal((await action(winner, id, 'deliver', { otp: previous })).status, 400);

  const deliveries = await Promise.all([action(winner, id, 'deliver', { otp: fresh.otp }), action(winner, id, 'complete', { otp: fresh.otp })]);
  assert.deepEqual(deliveries.map(({ status }) => status), [200, 200]);
  assert.deepEqual(deliveries.map(({ body }) => body.replayed).sort(), [false, true]);
  const delivered = (await details(owner, id)).body.order;
  assert.equal(delivered.status, 'delivered');
  assert.equal(delivered.otp, undefined);
  assert.equal(await database.collection('transactions').countDocuments({ order: orderId, type: 'reward_received' }), 1);
  assert.equal((await as(winner, '/profile/me')).body.user.walletBalance, 20);
  assert.equal((await as(owner, '/reviews/' + id, 'POST', { rating: 5 })).status, 201);
});

test('parallel wrong codes are counted once each and capped across delivery endpoints', { timeout: 30000 }, async (t) => {
  const { owner, partner, action, details, create } = await setup(t);
  const id = await create();
  assert.equal((await action(partner, id, 'accept')).status, 200);
  assert.equal((await action(partner, id, 'pickup')).status, 200);
  const { otp } = (await details(owner, id)).body.order;
  const wrong = otp === '123456' ? '654321' : '123456';
  const tries = await Promise.all(Array.from({ length: 6 }, (_, index) => (
    action(partner, id, index % 2 ? 'deliver' : 'complete', { otp: wrong })
  )));
  assert.deepEqual(tries.map(({ status }) => status), Array(6).fill(400));
  assert.deepEqual(tries.map(({ body }) => body.message).sort(), [
    'Delivery code locked. The requester can renew it once it expires.',
    'Delivery code locked. The requester can renew it once it expires.',
    ...[1, 2, 3, 4].map((remaining) => 'Invalid delivery code. Attempts remaining: ' + remaining + '.')
  ]);
  assert.equal((await details(partner, id)).body.order.otpAttempts, 5);
  assert.equal((await action(owner, id, 'otp/renew')).status, 409);
});

test('only active-code failures count toward the account cooldown, with independent order and partner counters', { timeout: 30000 }, async (t) => {
  const { owner, partner, other, action, details, create } = await setup(t);
  const active = async (assignee) => {
    const id = await create();
    assert.equal((await action(assignee, id, 'accept')).status, 200);
    assert.equal((await action(assignee, id, 'deliver', { otp: '123456' })).status, 409);
    assert.equal((await action(assignee, id, 'pickup')).status, 200);
    const { otp } = (await details(owner, id)).body.order;
    return { id, otp, wrong: otp === '123456' ? '654321' : '123456' };
  };
  const first = await active(partner);
  const second = await active(partner);
  const third = await active(partner);
  const otherPartnerOrder = await active(other);
  const fail = (order) => action(partner, order.id, 'deliver', { otp: order.wrong });
  const verify = (account, order) => action(account, order.id, 'complete', { otp: order.otp });

  assert.equal((await verify(other, first)).status, 403);
  for (let index = 0; index < 4; index++) assert.equal((await fail(first)).status, 400);
  assert.equal((await details(partner, second.id)).body.order.otpAttempts, 0);
  assert.equal((await verify(partner, second)).status, 200);
  assert.equal((await fail(third)).status, 400);
  assert.equal((await details(partner, first.id)).body.order.otpAttempts, 4);
  const blocked = await verify(partner, third);
  assert.equal(blocked.status, 429);
  assert.match(blocked.body.message, /incorrect delivery codes on this account/);
  assert.ok(Number(blocked.retryAfter) > 0 && Number(blocked.retryAfter) <= 900);
  assert.equal((await details(partner, third.id)).body.order.otpAttempts, 1);
  assert.equal((await verify(partner, second)).body.replayed, true);
  assert.equal((await verify(other, otherPartnerOrder)).status, 200);
});

test('a fresh order can be verified on the first attempt after five successful handoffs', { timeout: 30000 }, async (t) => {
  const { database, owner, partner, as, action, details, create } = await setup(t);
  for (let index = 0; index < 6; index++) {
    const id = await create();
    assert.equal((await action(partner, id, 'accept')).status, 200);
    assert.equal((await action(partner, id, 'pickup')).status, 200);
    const { otp, otpAttempts } = (await details(owner, id)).body.order;
    assert.match(otp, /^\d{6}$/);
    assert.equal(otpAttempts, 0);
    const response = await action(partner, id, index % 2 ? 'deliver' : 'complete', { otp });
    assert.equal(response.status, 200, response.body.message);
    assert.equal(response.body.replayed, false);
    assert.equal((await details(owner, id)).body.order.status, 'delivered');
    assert.equal(await database.collection('transactions').countDocuments({
      order: Types.ObjectId.createFromHexString(id), type: 'reward_received'
    }), 1);
  }
  assert.equal((await as(partner, '/profile/me')).body.user.walletBalance, 120);
});

test('legacy orders, reopening, and cancellation retain history and refund behavior', { timeout: 30000 }, async (t) => {
  const { database, owner, partner, other, as, action, details, create } = await setup(t);
  const pending = await create();
  assert.equal((await action(partner, pending, 'accept')).status, 200);
  assert.equal((await action(partner, pending, 'cancel')).body.order.status, 'pending');
  assert.equal((await action(partner, pending, 'pickup')).status, 403);
  assert.equal((await action(other, pending, 'accept')).status, 200);
  assert.equal((await action(partner, pending, 'cancel')).status, 403);

  const cancels = await Promise.all([action(owner, pending, 'cancel'), action(owner, pending, 'cancel')]);
  assert.deepEqual(cancels.map(({ status }) => status), [200, 200]);
  assert.deepEqual(cancels.map(({ body }) => body.replayed).sort(), [false, true]);
  const unassigned = await create();
  assert.equal((await action(owner, unassigned, 'cancel')).body.order.status, 'cancelled');
  assert.equal((await as(owner, '/profile/me')).body.user.walletBalance, 200);

  const legacyId = await create();
  assert.equal((await action(partner, legacyId, 'accept')).status, 200);
  const orders = database.collection('orders');
  const legacyObjectId = Types.ObjectId.createFromHexString(legacyId);
  await orders.updateOne({ _id: legacyObjectId }, {
    $set: { status: 'delivered_to_hostel', otp: '135792', createdAt: new Date(Date.now() - 31 * 60000) },
    $unset: { otpSentAt: '' }
  });
  const legacy = (await details(owner, legacyId)).body.order;
  assert.equal(legacy.status, 'picked_up');
  assert.equal(legacy.otp, undefined);
  const renewed = await action(owner, legacyId, 'otp/renew');
  assert.equal(renewed.status, 200);
  assert.notEqual(renewed.body.order.otp, '135792');
  assert.equal((await action(partner, legacyId, 'complete', { otp: renewed.body.order.otp })).status, 200);
  await orders.updateOne({ _id: legacyObjectId }, { $set: { status: 'completed' } });
  assert.equal((await details(owner, legacyId)).body.order.status, 'delivered');
  assert.equal((await as(owner, '/orders/history')).body.orders.find((order) => order._id === legacyId).status, 'delivered');
  assert.equal((await as(owner, '/reviews/' + legacyId, 'POST', { rating: 4 })).status, 201);
});
