import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { OAuth2Client } from 'google-auth-library';
import User from '../models/User.js';
import RefreshSession from '../models/RefreshSession.js';
import ApiError from '../utils/apiError.js';
import { getAccountMailer } from '../utils/accountMail.js';
import {
  generateAccessToken, generateRefreshToken, sendRefreshTokenCookie,
  clearRefreshTokenCookie, verifyAccessToken, verifyRefreshToken, hashToken
} from '../utils/jwt.js';

const google = new OAuth2Client();
const domain = 'vitstudent.ac.in';
const tokenLifetime = 30 * 60 * 1000;

const readEmail = (value) => {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[a-z0-9._%+-]+@vitstudent\.ac\.in$/.test(email)) {
    throw new ApiError('Use a valid @vitstudent.ac.in email address', 400);
  }
  return email;
};
const findAccount = (email) => User.findOne({ email }).collation({ locale: 'en', strength: 2 });

const readPassword = (value) => {
  if (typeof value !== 'string' || value.length < 12 || Buffer.byteLength(value) > 72) {
    throw new ApiError('Use a password of at least 12 characters and at most 72 UTF-8 bytes', 400);
  }
  return value;
};

const readToken = (value) => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value)) {
    throw new ApiError('This link is invalid or has expired', 400);
  }
  return hashToken(value);
};

const sessionUser = (user) => ({
  _id: user.id, id: user.id, name: user.name, email: user.email, role: user.role,
  hostel: user.hostel, block: user.block, roomNumber: user.roomNumber, phone: user.phone,
  profilePhoto: user.profilePhoto, isVerifiedPartner: user.isVerifiedPartner,
  walletBalance: user.walletBalance, totalDeliveries: user.totalDeliveries
});

const fieldsFor = (kind) => kind === 'verify'
  ? ['emailVerificationToken', 'emailVerificationExpires']
  : ['resetPasswordToken', 'resetPasswordExpire'];

const sendLink = async (user, kind, send) => {
  const token = randomBytes(32).toString('base64url');
  const [hashField, expiryField] = fieldsFor(kind);
  const updated = await User.updateOne({
    _id: user._id,
    isBanned: false,
    ...(kind === 'verify' ? { emailVerifiedAt: null } : { emailVerifiedAt: { $ne: null } })
  }, { $set: { [hashField]: hashToken(token), [expiryField]: new Date(Date.now() + tokenLifetime) } });
  if (updated.matchedCount) await send(user.email, kind, token);
};

const sendSession = async (user, res) => {
  const session = new RefreshSession({ user: user._id, authVersion: user.authVersion });
  const token = generateRefreshToken(user.id, session.id);
  session.expiresAt = new Date(verifyRefreshToken(token).exp * 1000);
  session.tokenHash = hashToken(token);
  await session.save();
  sendRefreshTokenCookie(res, token);
  res.json({ success: true, accessToken: generateAccessToken(user, session), user: sessionUser(user) });
};

export const register = async (req, res, next) => {
  try {
    const { name, hostel = '', block = '', roomNumber = '', phone = '' } = req.body;
    const email = readEmail(req.body.email);
    const fieldLimits = [[name, 100], [hostel, 50], [block, 20], [roomNumber, 20], [phone, 30]];
    if (fieldLimits.some(([value, max]) => typeof value !== 'string' || value.length > max) || !name.trim()) {
      throw new ApiError('Provide valid profile details', 400);
    }
    const send = getAccountMailer();
    let user = await findAccount(email);
    if (!user) {
      try {
        user = await User.create({ name, email, hostel, block, roomNumber, phone });
      } catch (error) {
        if (error.code !== 11000) throw error;
        user = await findAccount(email);
      }
    }
    // The password is chosen only after the recipient proves ownership.
    res.status(202).json({ success: true, message: 'Check your campus inbox for a verification link' });
    if (user && !user.emailVerifiedAt && !user.isBanned) sendLink(user, 'verify', send).catch(logDeliveryFailure);
  } catch (error) {
    next(error);
  }
};

function logDeliveryFailure(error) {
  console.error('Account email could not be sent:', error.statusCode || error.name);
}

const requestLink = (kind) => async (req, res, next) => {
  try {
    const email = readEmail(req.body.email);
    const send = getAccountMailer();
    res.status(202).json({ success: true, message: 'If the account is eligible, a link will be sent to your campus inbox' });
    findAccount(email).then((user) => {
      if (user && !user.isBanned && Boolean(user.emailVerifiedAt) === (kind === 'reset')) {
        return sendLink(user, kind, send);
      }
    }).catch(logDeliveryFailure);
  } catch (error) {
    next(error);
  }
};
export const resendVerification = requestLink('verify');
export const forgotPassword = requestLink('reset');

const useLink = (kind) => async (req, res, next) => {
  try {
    const token = readToken(req.body.token);
    const password = await bcrypt.hash(readPassword(req.body.password), 10);
    const [hashField, expiryField] = fieldsFor(kind);
    const verify = kind === 'verify';
    const user = await User.findOneAndUpdate({
      [hashField]: token, [expiryField]: { $gt: new Date() }, isBanned: false,
      emailVerifiedAt: verify ? null : { $ne: null }
    }, {
      $set: { password, ...(verify && { emailVerifiedAt: new Date(), isVerified: true }) },
      $unset: { emailVerificationToken: '', emailVerificationExpires: '', resetPasswordToken: '', resetPasswordExpire: '' },
      $inc: { authVersion: 1 }
    }, { new: true });
    if (!user) throw new ApiError('This link is invalid or has expired', 400);
    req.io.in('user:' + user.id).disconnectSockets(true);
    res.json({ success: true, message: verify ? 'Email verified. Sign in with your new password.' : 'Password updated. Sign in again.' });
  } catch (error) {
    next(error);
  }
};
export const verifyEmail = useLink('verify');
export const resetPassword = useLink('reset');

export const login = async (req, res, next) => {
  try {
    const email = readEmail(req.body.email);
    const { password } = req.body;
    if (typeof password !== 'string' || !password || Buffer.byteLength(password) > 72) {
      throw new ApiError('Invalid email or password', 401);
    }
    const user = await findAccount(email).select('+password');
    if (!user || !(await user.comparePassword(password))) throw new ApiError('Invalid email or password', 401);
    if (user.isBanned) throw new ApiError('Your account has been banned', 403);
    if (!user.emailVerifiedAt) throw new ApiError('Verify your campus email before signing in', 403);
    await sendSession(user, res);
  } catch (error) {
    next(error);
  }
};

export const googleLogin = async (req, res, next) => {
  try {
    const { idToken } = req.body;
    if (typeof idToken !== 'string' || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(idToken) || idToken.length > 8192) {
      throw new ApiError('A valid Google ID token is required', 400);
    }
    const audience = process.env.GOOGLE_CLIENT_ID?.trim();
    if (!audience?.endsWith('.apps.googleusercontent.com') || /^(?:your|mock)[_-]/i.test(audience)) {
      throw new ApiError('Google sign-in is not configured', 503);
    }
    let payload;
    try {
      payload = (await google.verifyIdToken({ idToken, audience })).getPayload();
    } catch {
      throw new ApiError('Google ID token verification failed', 401);
    }
    const email = readEmail(payload?.email);
    if (!payload.email_verified || !payload.sub) throw new ApiError('Google could not verify this email', 403);
    const existing = await findAccount(email);
    if (existing?.isBanned) throw new ApiError('Your account has been banned', 403);
    // Third-party Google accounts still prove mailbox ownership through an email link.
    if (payload.hd?.toLowerCase() !== domain) {
      const send = getAccountMailer();
      const user = existing || await User.create({ email, name: payload.name || email.split('@')[0] });
      if (!user.emailVerifiedAt) await sendLink(user, 'verify', send);
      throw new ApiError(user.emailVerifiedAt ? 'Sign in with your campus password' : 'Check your campus inbox for a verification link', 403);
    }
    if (existing?.emailVerifiedAt && existing.googleId && existing.googleId !== payload.sub) {
      throw new ApiError('This campus account already has a different Google identity', 409);
    }
    let user = existing;
    if (!user) {
      user = await User.create({
        email, name: payload.name || email.split('@')[0], googleId: payload.sub,
        profilePhoto: payload.picture || '', emailVerifiedAt: new Date(), isVerified: true
      });
    } else if (!user.emailVerifiedAt) {
      // Remove credentials that were set before mailbox ownership was required.
      user = await User.findOneAndUpdate({ _id: user._id, emailVerifiedAt: null, isBanned: false }, {
        $set: { googleId: payload.sub, emailVerifiedAt: new Date(), isVerified: true },
        $unset: { password: '', emailVerificationToken: '', emailVerificationExpires: '', resetPasswordToken: '', resetPasswordExpire: '' },
        $inc: { authVersion: 1 }
      }, { new: true });
      if (!user) throw new ApiError('Account state changed. Please sign in again.', 409);
    } else if (!user.googleId) {
      user = await User.findOneAndUpdate({ _id: user._id, googleId: null, isBanned: false },
        { $set: { googleId: payload.sub } }, { new: true });
      if (!user) throw new ApiError('Account state changed. Please sign in again.', 409);
    }
    await sendSession(user, res);
  } catch (error) {
    next(error);
  }
};

export const refresh = async (req, res, next) => {
  const token = req.cookies.refreshToken;
  let claims;
  try {
    claims = verifyRefreshToken(token);
  } catch {
    clearRefreshTokenCookie(res);
    return next(new ApiError('Session expired. Sign in again.', 401));
  }
  try {
    const user = await User.findById(claims.id);
    if (!user?.emailVerifiedAt || user.isBanned) {
      clearRefreshTokenCookie(res);
      throw new ApiError('Session expired. Sign in again.', 401);
    }
    const nextToken = generateRefreshToken(user.id, claims.sid, claims.exp);
    const session = await RefreshSession.findOneAndUpdate({
      _id: claims.sid, user: user._id, authVersion: user.authVersion,
      tokenHash: hashToken(token), revokedAt: null, expiresAt: { $gt: new Date() }
    }, { $set: { tokenHash: hashToken(nextToken) } }, { new: true });
    if (!session) {
      await RefreshSession.updateOne({ _id: claims.sid, user: user._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
      req.io.in('session:' + claims.sid).disconnectSockets(true);
      clearRefreshTokenCookie(res);
      throw new ApiError('Session expired. Sign in again.', 401);
    }
    sendRefreshTokenCookie(res, nextToken);
    res.json({ success: true, accessToken: generateAccessToken(user, session) });
  } catch (error) {
    next(error);
  }
};

export const logout = async (req, res, next) => {
  try {
    let claims;
    try { claims = verifyRefreshToken(req.cookies.refreshToken); } catch {
      try { claims = verifyAccessToken(/^Bearer ([^\s]+)$/i.exec(req.get('Authorization') || '')?.[1]); } catch { /* No live session to revoke. */ }
    }
    if (claims) {
      await RefreshSession.updateOne({ _id: claims.sid, user: claims.id, revokedAt: null }, { $set: { revokedAt: new Date() } });
      req.io.in('session:' + claims.sid).disconnectSockets(true);
    }
    clearRefreshTokenCookie(res);
    res.json({ success: true, message: 'Logged out successfully' });
  } catch (error) {
    next(error);
  }
};
