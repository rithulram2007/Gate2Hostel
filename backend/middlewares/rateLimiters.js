import rateLimit, { MemoryStore } from 'express-rate-limit';

const accountLimiter = (limit, keyGenerator) => rateLimit({
  windowMs: 15 * 60 * 1000, limit, keyGenerator,
  standardHeaders: true, legacyHeaders: false,
  message: { success: false, message: 'Too many account requests. Try again later.' }
});

export const emailActionLimiter = accountLimiter(12);
export const mailboxLimiter = accountLimiter(4, (req) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  return /^[a-z0-9._%+-]+@vitstudent\.ac\.in$/.test(email) && email.length <= 254 ? email : req.ip;
});
export const authTokenLimiter = accountLimiter(30);
export const walletLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 40, keyGenerator: (req) => req.user.id,
  standardHeaders: true, legacyHeaders: false,
  message: { success: false, message: 'Too many wallet requests. Try again later.' }
});
export const chatLimiter = rateLimit({
  windowMs: 60 * 1000, limit: 30, keyGenerator: (req) => req.user.id,
  standardHeaders: true, legacyHeaders: false,
  message: { success: false, message: 'Too many messages. Try again shortly.' }
});

// Strict rate limiter for login to prevent credential brute-forcing
export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // 10 login requests per window per IP
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many login attempts from this IP, please try again after 15 minutes'
  }
});

// Strict rate limiter for account registration to prevent automated spam
export const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5, // 5 registrations per hour per IP
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many account registrations from this IP, please try again after an hour'
  }
});

const otpFailures = new MemoryStore();
otpFailures.init({ windowMs: 15 * 60 * 1000 });

const pendingOtpVerifications = new Map();

// Finish checking and recording one guess before the next request for this account.
export async function queueOtpVerification(userId, verify) {
  const pending = pendingOtpVerifications.get(userId) ?? Promise.resolve();
  const result = pending.catch(() => {}).then(verify);
  pendingOtpVerifications.set(userId, result);
  try {
    return await result;
  } finally {
    if (pendingOtpVerifications.get(userId) === result) pendingOtpVerifications.delete(userId);
  }
}

export async function otpRetryAfter(userId) {
  const window = await otpFailures.get(userId);
  if (!window || window.totalHits < 5) return 0;
  return Math.max(0, Math.ceil((window.resetTime.getTime() - Date.now()) / 1000));
}

export function recordOtpFailure(userId) {
  return otpFailures.increment(userId);
}

export const otpRenewalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  keyGenerator: (req) => req.user.id,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many delivery code renewal requests. Try again in 15 minutes.' }
});
