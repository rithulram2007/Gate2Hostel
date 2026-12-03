import mongoose from 'mongoose';

// Normalize signed Decimal128 and legacy numbers to paise for comparison.
function paise(value) {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(value));
  if (!match) throw new Error('Invalid stored money amount');
  const [, sign, whole, fraction = '', exponent = '0'] = match;
  const amount = BigInt(whole + fraction);
  const shift = 2 + Number(exponent) - fraction.length;
  const divisor = 10n ** BigInt(Math.max(0, -shift));
  const rounded = shift >= 0 ? amount * 10n ** BigInt(shift) : (amount + divisor / 2n) / divisor;
  return sign ? -rounded : rounded;
}

const uri = process.env.GATE2HOSTEL_RECONCILE_URI;
if (!uri) {
  console.error('Set GATE2HOSTEL_RECONCILE_URI with an explicit database name using a read-only MongoDB identity.');
  process.exit(1);
}

let client;
try {
  if (!/^mongodb(?:\+srv)?:\/\/[^/]+\/[^/?]+(?:\?|$)/.test(uri)) throw new Error('Missing database name');
  client = new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  await client.connect();
  const db = client.db();
  const ledger = new Map();
  const deposits = new Map();
  let successfulEntries = 0;
  for await (const row of db.collection('transactions').find({ status: 'success' }, {
    projection: { user: 1, amount: 1, amountExact: 1, description: 1, order: 1, type: 1 }
  })) {
    successfulEntries++;
    const id = String(row.user);
    const amount = paise(row.amountExact ?? row.amount);
    ledger.set(id, (ledger.get(id) ?? 0n) + amount);
    const depositRefund = row.type === 'deposit_refund' &&
      (/security/i.test(row.description ?? '') || (!row.order && amount === 50000n));
    if (row.type === 'security_deposit' || depositRefund) {
      deposits.set(id, (deposits.get(id) ?? 0n) - amount);
    }
  }

  const result = {
    walletsChecked: 0, successfulEntries, walletMismatches: 0, balancesAboveLedger: 0, balancesBelowLedger: 0,
    partnerDepositMismatches: 0, verifiedFlagMismatches: 0
  };
  let walletDelta = 0n;
  let depositDelta = 0n;
  for await (const user of db.collection('users').find({}, {
    projection: { walletBalance: 1, walletBalanceExact: 1, securityDepositPaid: 1, isVerifiedPartner: 1 }
  })) {
    result.walletsChecked++;
    const id = String(user._id);
    const difference = paise(user.walletBalanceExact ?? user.walletBalance ?? 0) - (ledger.get(id) ?? 0n);
    if (difference !== 0n) result.walletMismatches++;
    if (difference > 0n) result.balancesAboveLedger++;
    if (difference < 0n) result.balancesBelowLedger++;
    walletDelta += difference;
    const depositDifference = (user.securityDepositPaid === true ? 50000n : 0n) - (deposits.get(id) ?? 0n);
    if (depositDifference !== 0n) result.partnerDepositMismatches++;
    if ((user.securityDepositPaid === true) !== (user.isVerifiedPartner === true)) result.verifiedFlagMismatches++;
    depositDelta += depositDifference;
  }

  const orders = db.collection('orders');
  const hasLegacy = { attachmentImage: { $type: 'string', $ne: '' } };
  const [legacy, publicCloudinary, embedded, restricted] = await Promise.all([
    orders.countDocuments(hasLegacy),
    orders.countDocuments({ attachmentImage: /^https?:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\//i }),
    orders.countDocuments({ attachmentImage: /^data:/i }),
    orders.countDocuments({ attachmentMedia: { $type: 'string', $ne: '' } })
  ]);
  console.log(JSON.stringify({
    ...result, walletDeltaPaise: walletDelta.toString(), depositDeltaPaise: depositDelta.toString(),
    attachments: { legacy, publicCloudinary, embedded, otherLegacy: legacy - publicCloudinary - embedded, restricted }
  }, null, 2));
} catch (error) {
  console.error('Read-only reconciliation could not complete:', error.code || error.name);
  process.exitCode = 1;
} finally {
  await client?.close();
}
