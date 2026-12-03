import assert from 'node:assert/strict';

export async function seedDemo(fixture, password) {
  const student = (await fixture.registerVerified('demo.student', {}, password)).body;
  const partner = (await fixture.registerVerified('demo.partner', {}, password)).body;
  const admin = (await fixture.registerVerified('demo.admin', {}, password)).body;
  // Bootstrap the admin role only in the fixture's unique, disposable database.
  await fixture.database.collection('users').updateOne({ email: admin.user.email }, { $set: { role: 'admin' } });
  const as = (account, route, method = 'GET', body) => fixture.request(route, { method, body, token: account.accessToken });
  const expect = async (request, status) => {
    const response = await request;
    assert.equal(response.status, status);
    return response.body;
  };
  await expect(as(student, '/profile/wallet/deposit', 'POST', { amount: 150 }), 200);
  const create = async (itemName) => (await expect(as(student, '/orders', 'POST', {
    category: 'parcel', itemName, pickupLocation: 'Main Gate', dropHostel: 'MH-A', rewardAmount: 25,
    expectedTime: new Date(Date.now() + 3600000).toISOString()
  }), 201)).order._id;
  const action = (account, id, name, body) => expect(as(account, `/orders/${id}/${name}`, 'PUT', body), 200);

  const delivered = await create('Demo parcel already delivered');
  await action(partner, delivered, 'accept');
  await action(partner, delivered, 'pickup');
  const { order: { otp } } = await expect(as(student, '/orders/' + delivered), 200);
  await action(partner, delivered, 'deliver', { otp });
  await expect(as(student, '/reviews/' + delivered, 'POST', { rating: 5, comment: 'Demo handoff completed.' }), 201);
  const cancelled = await create('Demo cancelled parcel');
  await action(student, cancelled, 'cancel');
  const active = await create('Demo parcel at the gate');
  await action(partner, active, 'accept');
  await expect(as(student, '/chat/' + active, 'POST', { content: 'Demo message: meet at the hostel entrance.' }), 201);
  const available = await create('Demo parcel awaiting a partner');
  const { complaint } = await expect(as(student, '/complaints', 'POST', {
    orderId: delivered, reportedUserId: partner.user._id, reason: 'Sample report for an administrator to review.'
  }), 201);

  return { student, partner, admin, delivered, cancelled, active, available, complaint: complaint._id };
}
