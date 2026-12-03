import { randomUUID, createHash } from 'node:crypto';
import jwt from 'jsonwebtoken';

const algorithm = 'HS256';
export const hashToken = (token) => createHash('sha256').update(token).digest('hex');
export const generateAccessToken = (user, session) => jwt.sign(
  { id: user.id, role: user.role, sid: session.id, kind: 'access' }, process.env.JWT_ACCESS_SECRET,
  { algorithm, expiresIn: process.env.JWT_ACCESS_EXPIRE || '15m' }
);
export const generateRefreshToken = (userId, sessionId, exp) => jwt.sign(
  { id: String(userId), sid: String(sessionId), kind: 'refresh', ...(exp && { exp }) },
  process.env.JWT_REFRESH_SECRET,
  { algorithm, jwtid: randomUUID(), ...(exp ? {} : { expiresIn: process.env.JWT_REFRESH_EXPIRE || '7d' }) }
);

const verify = (token, secret, kind) => {
  const claims = jwt.verify(token, secret, { algorithms: [algorithm] });
  if (claims.kind !== kind || !/^[0-9a-f]{24}$/.test(claims.id) || !/^[0-9a-f]{24}$/.test(claims.sid)) {
    throw new Error('Invalid session claims');
  }
  return claims;
};
export const verifyAccessToken = (token) => verify(token, process.env.JWT_ACCESS_SECRET, 'access');
export const verifyRefreshToken = (token) => verify(token, process.env.JWT_REFRESH_SECRET, 'refresh');

const refreshCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: process.env.NODE_ENV === 'production' && process.env.SERVE_FRONTEND !== 'true' ? 'none' : 'lax'
});
export const sendRefreshTokenCookie = (res, token) => {
  res.cookie('refreshToken', token, { ...refreshCookieOptions(), expires: new Date(jwt.decode(token).exp * 1000) });
};
export const clearRefreshTokenCookie = (res) => res.clearCookie('refreshToken', refreshCookieOptions());
