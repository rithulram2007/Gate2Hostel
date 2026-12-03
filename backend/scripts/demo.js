import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTestApi } from '../tests/helpers/testApi.js';
import { seedDemo } from '../tests/helpers/seedDemo.js';

const cleanup = [];
let finish;
const stopping = new Promise((resolve) => { finish = resolve; });
process.once('SIGINT', finish);
process.once('SIGTERM', finish);

try {
  const build = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], {
    cwd: new URL('../../frontend/', import.meta.url), stdio: 'inherit',
    env: { ...process.env, VITE_API_URL: '/api', VITE_GOOGLE_CLIENT_ID: '' }
  });
  if ((await once(build, 'exit'))[0] !== 0) throw new Error('The demo frontend build failed.');

  const fixture = await createTestApi({ after(fn) { cleanup.push(fn); } },
    process.env.GATE2HOSTEL_TEST_MONGO_URI || 'mongodb://127.0.0.1:27017/?replicaSet=rs0', { serveFrontend: true });
  const password = randomBytes(24).toString('base64url');
  const { student, partner, admin, active, delivered, cancelled, available } = await seedDemo(fixture, password);
  const directory = await mkdtemp(path.join(tmpdir(), 'gate2hostel-demo-'));
  const accessFile = path.join(directory, 'accounts.txt');
  cleanup.push(async () => {
    await unlink(accessFile).catch((error) => { if (error.code !== 'ENOENT') throw error; });
    await rmdir(directory);
  });
  await writeFile(accessFile, [
    `Website: ${fixture.url}`,
    `Student: ${student.user.email}`,
    `Partner: ${partner.user.email} (select Partner mode)`,
    `Admin: ${admin.user.email} (open /admin)`,
    `Password for this run: ${password}`,
    `Order with chat: ${fixture.url}/order/${active}`,
    `Completed order: ${fixture.url}/order/${delivered}`,
    `Cancelled order: ${fixture.url}/order/${cancelled}`,
    `Available order: ${fixture.url}/order/${available}`
  ].join('\n') + '\n', { mode: 0o600 });
  console.log(`Local demo: ${fixture.url}`);
  console.log(`Open the temporary access file: ${accessFile}`);
  console.log('Press Ctrl+C to stop the demo and remove its isolated database.');
  await stopping;
} catch (error) {
  console.error('Local demo failed:', error.message);
  process.exitCode = 1;
} finally {
  for (const close of cleanup.toReversed()) {
    try { await close(); }
    catch (error) {
      console.error('Demo cleanup failed:', error.code || error.name);
      process.exitCode = 1;
    }
  }
}
