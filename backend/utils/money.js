import mongoose from 'mongoose';
import ApiError from './apiError.js';

export const parseAmount = (value, { minimum, maximum = 1_000_000_000_000, label }) => {
  const input = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  const amount = Number(input);
  if (!/^\d+(?:\.\d{1,2})?$/.test(input) || amount < minimum || amount > maximum) {
    throw new ApiError(`${label} must be between ₹${minimum} and ₹${maximum}, with up to two decimal places`, 400);
  }
  return amount;
};

const decimalParts = (value) => {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(value));
  if (!match) throw new ApiError('Invalid stored wallet or reward amount', 409);
  const [, sign, whole, fraction = '', exponent = '0'] = match;
  return { coefficient: BigInt(sign + whole + fraction), places: fraction.length - Number(exponent) };
};

export const legacyAmount = (value) => {
  const paise = Math.round(value * 100);
  // Drop old floating-point noise while preserving meaningful sub-paise values.
  if (Number.isSafeInteger(paise) && Math.abs(value - paise / 100) <= Math.abs(value) * Number.EPSILON) {
    return paise / 100;
  }
  return value;
};

export const addMoney = (balance, change, insufficientFunds) => {
  const left = decimalParts(balance);
  const right = decimalParts(change);
  const places = Math.max(left.places, right.places);
  const total = left.coefficient * 10n ** BigInt(places - left.places) + right.coefficient * 10n ** BigInt(places - right.places);
  if (total < 0n) throw new ApiError(insufficientFunds, 400);

  const exact = mongoose.Types.Decimal128.fromString(`${total}e${-places}`);
  const amount = Number(exact.toString());
  if (!Number.isFinite(amount)) throw new ApiError('Wallet balance is out of range', 409);
  return { exact, amount };
};
