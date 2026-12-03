/**
 * Production environment configuration validator
 * Enforces fail-fast startup if critical secrets or configs are missing.
 */
export const validateEnv = () => {
  const missing = [];
  const production = process.env.NODE_ENV === 'production';

  if (!process.env.JWT_ACCESS_SECRET || process.env.JWT_ACCESS_SECRET.trim() === '') {
    missing.push('JWT_ACCESS_SECRET');
  }

  if (!process.env.JWT_REFRESH_SECRET || process.env.JWT_REFRESH_SECRET.trim() === '') {
    missing.push('JWT_REFRESH_SECRET');
  }

  if (production) {
    for (const name of ['MONGO_URI', 'FRONTEND_URL']) {
      if (!process.env[name]?.trim()) missing.push(name);
    }
  }

  if (missing.length > 0) {
    console.error(`[FATAL CONFIG ERROR] Missing required environment variable(s): ${missing.join(', ')}`);
    console.error('Server cannot start safely without verified secrets. Exiting.');
    process.exit(1);
  }

  const secrets = [process.env.JWT_ACCESS_SECRET, process.env.JWT_REFRESH_SECRET];
  if (production && (secrets[0] === secrets[1] ||
      secrets.some((secret) => Buffer.byteLength(secret) < 32 || /^(?:your|mock)[_-]/i.test(secret)))) {
    console.error('Production requires distinct, high-entropy JWT secrets of at least 32 bytes');
    process.exit(1);
  }

  if (!production) return;
  let url;
  try { url = new URL(process.env.FRONTEND_URL); } catch { /* Invalid origin is handled below. */ }
  if (!url || url.origin !== process.env.FRONTEND_URL ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) {
    console.error('Production FRONTEND_URL must be one HTTPS origin without a path. Loopback HTTP is allowed for local testing.');
    process.exit(1);
  }
};

export default validateEnv;
