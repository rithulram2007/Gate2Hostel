import User from '../models/User.js';
import RefreshSession from '../models/RefreshSession.js';
import ApiError from '../utils/apiError.js';
import { verifyAccessToken } from '../utils/jwt.js';

export const authenticateAccess = async (token) => {
  let claims;
  try { claims = verifyAccessToken(token); } catch {
    throw new ApiError('Not authorized to access this route', 401);
  }
  const user = await User.findById(claims.id);
  if (!user?.emailVerifiedAt) throw new ApiError('Sign in with a verified campus account', 401);
  if (user.isBanned) throw new ApiError('Your account has been banned', 403);
  const active = await RefreshSession.findOne({
    _id: claims.sid, user: user._id, authVersion: user.authVersion, revokedAt: null, expiresAt: { $gt: new Date() }
  }).select('expiresAt').lean();
  if (!active) throw new ApiError('Session expired. Sign in again.', 401);
  return { user, claims, sessionExpiresAt: active.expiresAt.getTime() };
};

export const protect = async (req, res, next) => {
  try {
    const token = /^Bearer ([^\s]+)$/i.exec(req.get('Authorization') || '')?.[1];
    const { user } = await authenticateAccess(token);
    req.user = user;
    next();
  } catch (error) {
    next(error);
  }
};

// Grant access to specific roles
export const authorize = (...roles) => {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return next(
        new ApiError(`User role ${req.user.role} is not authorized to access this route`, 403)
      );
    }
    next();
  };
};
