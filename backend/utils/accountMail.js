import nodemailer from 'nodemailer';
import ApiError from './apiError.js';

export function getAccountMailer() {
  const { EMAIL_HOST, EMAIL_PORT, EMAIL_USER, EMAIL_PASS, EMAIL_FROM } = process.env;
  const configured = (value) => Boolean(value?.trim() && !/^(?:your|mock)[_-]/i.test(value.trim()));
  const port = Number(EMAIL_PORT || 587);
  const localRelay = ['127.0.0.1', 'localhost', '::1'].includes(EMAIL_HOST) && !EMAIL_USER;
  if (!configured(EMAIL_HOST) || !configured(EMAIL_FROM) || (!localRelay && (!configured(EMAIL_USER) || !configured(EMAIL_PASS))) ||
      Boolean(EMAIL_USER) !== Boolean(EMAIL_PASS) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ApiError('Campus email delivery is not configured', 503);
  }
  const transport = nodemailer.createTransport({
    host: EMAIL_HOST,
    port,
    secure: port === 465,
    requireTLS: port !== 465 && !localRelay,
    ...(EMAIL_USER && { auth: { user: EMAIL_USER, pass: EMAIL_PASS } }),
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 8000
  });
  return async (to, kind, token) => {
    const verify = kind === 'verify';
    const url = new URL(verify ? '/verify-email' : '/reset-password', process.env.FRONTEND_URL || 'http://localhost:5173');
    url.hash = token;
    try {
      await transport.sendMail({
        from: EMAIL_FROM,
        to,
        subject: verify ? 'Verify your Gate2Hostel campus email' : 'Reset your Gate2Hostel password',
        text: `${verify ? 'Verify your campus email' : 'Reset your password'} within 30 minutes using this link:\n${url}\n\nIf you did not request this, ignore this email.`
      });
    } catch {
      throw new ApiError('Campus email delivery is temporarily unavailable', 503);
    }
  };
}
