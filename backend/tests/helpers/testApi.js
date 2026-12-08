import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import mongoose from 'mongoose';
import { startMailbox } from './mailbox.js';

async function freePort() {
  const reservation = createServer();
  reservation.listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const { port } = reservation.address();
  await new Promise((resolve) => reservation.close(resolve));
  return port;
}

export async function createTestApi(t, target = process.env.GATE2HOSTEL_TEST_MONGO_URI || 'mongodb://127.0.0.1:27017', { serveFrontend = false, production = false } = {}) {
  const uri = new URL(target);
  if (uri.protocol !== 'mongodb:' || !['127.0.0.1', 'localhost'].includes(uri.hostname) || uri.username || uri.password) {
    throw new Error('Integration tests require an isolated loopback MongoDB address');
  }
  uri.pathname = '/gate2hostel_test_' + randomUUID().replaceAll('-', '');
  const mongoUri = uri.toString();
  const accessSecret = randomUUID();
  const mailbox = await startMailbox(t);

  const database = await mongoose.createConnection(mongoUri, { serverSelectionTimeoutMS: 3000 }).asPromise();
  let child;
  t.after(async () => {
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      const closed = once(child, 'close');
      child.kill();
      await closed;
    }
    try {
      await database.dropDatabase();
    } finally {
      await database.close();
    }
  });

  const port = await freePort();
  const url = 'http://127.0.0.1:' + port;
  child = spawn(process.execPath, ['server.js'], {
    cwd: new URL('../../', import.meta.url),
    env: {
      ...process.env,
      PORT: String(port),
      MONGO_URI: mongoUri,
      NODE_ENV: production ? 'production' : 'test',
      SERVE_FRONTEND: String(serveFrontend),
      BIND_HOST: '127.0.0.1',
      EMAIL_HOST: '127.0.0.1',
      EMAIL_PORT: String(mailbox.port),
      EMAIL_FROM: 'gate2hostel@example.invalid',
      EMAIL_USER: '',
      EMAIL_PASS: '',
      FRONTEND_URL: serveFrontend ? url : 'http://localhost:5173',
      GOOGLE_CLIENT_ID: '',
      CLOUDINARY_CLOUD_NAME: '',
      JWT_ACCESS_SECRET: accessSecret,
      JWT_REFRESH_SECRET: randomUUID()
    },
    stdio: 'ignore'
  });

  async function request(path, { method = 'GET', body, token, cookie, origin, key = method === 'POST' ? randomUUID() : null } = {}) {
    const response = await fetch(`http://127.0.0.1:${port}/api${path}`, {
      method,
      headers: {
        ...(body && !(body instanceof FormData) && { 'Content-Type': 'application/json' }),
        ...(origin && { Origin: origin }),
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(cookie && { Cookie: cookie }),
        ...(key && { 'Idempotency-Key': key })
      },
      body: body instanceof FormData ? body : body && JSON.stringify(body),
      signal: AbortSignal.timeout(8000)
    });
    return {
      status: response.status,
      cookie: response.headers.get('set-cookie'),
      retryAfter: response.headers.get('retry-after'),
      body: await response.json()
    };
  }

  let health;
  const startupDeadline = Date.now() + 15000;
  while (Date.now() < startupDeadline) {
    health = await request('/health').catch(() => null);
    if (health?.status === 200 || child.exitCode !== null) break;
    await delay(100);
  }
  assert.equal(health?.status, 200, `local test API should start (process exit: ${child.exitCode ?? 'running'})`);

  async function registerVerified(name, profile = {}, password = 'test-password-only') {
    const email = name + '@vitstudent.ac.in';
    const post = (route, body) => request(route, { method: 'POST', body });
    assert.equal((await post('/auth/register', { name, email, ...profile })).status, 202);
    const token = await mailbox.receive(email, 'verify-email');
    assert.equal((await post('/auth/verify-email', { token, password })).status, 200);
    const login = await post('/auth/login', { email, password });
    assert.equal(login.status, 200);
    return login;
  }

  return { database, request, accessSecret, registerVerified, mailbox, url };
}
