import crypto from 'node:crypto';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Transaction from '../models/Transaction.js';
import WalletReceipt from '../models/WalletReceipt.js';
import ApiError from './apiError.js';
import { addMoney, legacyAmount } from './money.js';

export const requireWalletTransactions = async () => {
  const { connection } = mongoose;
  if (connection.readyState !== 1) throw new ApiError('Wallet database is unavailable', 503);
  const topology = await connection.db.admin().command({ hello: 1 });
  if ((!topology.setName && topology.msg !== 'isdbgrid') || !Number.isFinite(topology.logicalSessionTimeoutMinutes)) {
    throw new ApiError('Wallet writes require a MongoDB replica set or sharded cluster with transaction support', 503);
  }
};

export const walletTransaction = async (work) => {
  await requireWalletTransactions();
  return mongoose.connection.transaction(work, {
    readPreference: 'primary',
    readConcern: { level: 'snapshot' },
    writeConcern: { w: 'majority' }
  });
};

export const walletRequest = (req, operation, payload = null) => {
  const key = req.get('Idempotency-Key');
  if (!key || !/^[a-zA-Z0-9_-]{16,128}$/.test(key)) {
    throw new ApiError('A valid Idempotency-Key header is required for this wallet operation', 400);
  }
  return {
    _id: `${req.user.id}:${key}`,
    fingerprint: crypto.createHash('sha256').update(JSON.stringify([operation, payload])).digest('hex')
  };
};

export const findReceipt = async (request, session) => {
  const receipt = await WalletReceipt.findById(request._id).session(session ?? null);
  if (receipt && receipt.fingerprint !== request.fingerprint) {
    throw new ApiError('This idempotency key was already used for a different request', 409);
  }
  return receipt;
};

export const saveReceipt = (request, session, order) => new WalletReceipt({ ...request, order }).save({ session });

export const loadWallet = async (userId, session) => {
  const user = await User.findById(userId).select('+walletBalanceExact').session(session ?? null);
  if (!user) throw new ApiError('Wallet owner not found', 404);
  return user;
};

export const applyWalletChange = (user, amount, insufficientFunds = 'Insufficient wallet balance') => {
  const balance = user.walletBalanceExact ?? legacyAmount(user.walletBalance);
  const next = addMoney(balance, amount, insufficientFunds);
  user.walletBalance = next.amount;
  user.walletBalanceExact = next.exact;
};

export const recordWalletEntry = (entry, session) => new Transaction({
  ...entry,
  amountExact: mongoose.Types.Decimal128.fromString(String(entry.amount))
}).save({ session });
