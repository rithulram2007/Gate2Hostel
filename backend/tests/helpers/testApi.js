import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import mongoose from 'mongoose';

async function freePort() {
  const reservation = createServer();
  reservation.listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const { port } = reservation.address();
  await new Promise((resolve) => reservation.close(resolve));
  return port;
}

export async function createTestApi(t, target = process.env.GATE2HOSTEL_TEST_MONGO_URI || 'mongodb://127.0.0.1:27017') {
  const uri = new URL(target);
  if (uri.protocol !== 'mongodb:' || !['127.0.0.1', 'localhost'].includes(uri.hostname) || uri.username || uri.password) {
    throw new Error('Integration tests require an isolated loopback MongoDB address');
  }
  uri.pathname = '/gate2hostel_test_' + randomUUID().replaceAll('-', '');
  const mongoUri = uri.toString();
  const accessSecret = randomUUID();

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
  child = spawn(process.execPath, ['server.js'], {
    cwd: new URL('../../', import.meta.url),
    env: {
      ...process.env,
      PORT: String(port),
      MONGO_URI: mongoUri,
      NODE_ENV: 'test',
      ALLOW_TEST_MOCKS: 'true',
      JWT_ACCESS_SECRET: accessSecret,
      JWT_REFRESH_SECRET: randomUUID()
    },
    stdio: 'ignore'
  });

  async function request(path, { method = 'GET', body, token, cookie, key = method === 'POST' ? randomUUID() : null } = {}) {
    const response = await fetch(`http://127.0.0.1:${port}/api${path}`, {
      method,
      headers: {
        ...(body && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(cookie && { Cookie: cookie }),
        ...(key && { 'Idempotency-Key': key })
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(8000)
    });
    return {
      status: response.status,
      cookie: response.headers.get('set-cookie'),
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

  return { database, request, accessSecret };
}
