import rateLimit from 'express-rate-limit';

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

// Rate limiter for OTP verification attempts on order completion
export const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // 5 OTP verification attempts per window
  keyGenerator: (req) => req.user?.id || req.ip,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many OTP verification attempts, please try again after 15 minutes'
  }
});

export const otpRenewalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  keyGenerator: (req) => req.user.id,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many delivery code renewal requests. Try again in 15 minutes.' }
});
