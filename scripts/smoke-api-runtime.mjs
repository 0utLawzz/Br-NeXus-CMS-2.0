import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { transform } from 'esbuild';

// Compile without bundling and use the real Node ESM loader, as in Vercel.
const root = process.cwd();
const work = await mkdtemp(path.join(root, '.nexus-runtime-smoke-'));
let server;
const previousEnv = new Map();
for (const key of ['DATABASE_URL','POSTGRES_URL','NEON_DATABASE_URL','GOOGLE_CLIENT_ID',
  'VITE_GOOGLE_CLIENT_ID','OBJECT_STORAGE_ENDPOINT','OBJECT_STORAGE_BUCKET',
  'OBJECT_STORAGE_ACCESS_KEY_ID','OBJECT_STORAGE_SECRET_ACCESS_KEY']) {
  previousEnv.set(key, process.env[key]);
  delete process.env[key];
}
async function compile(dir) {
  for (const entry of await readdir(path.join(root, dir), { withFileTypes: true })) {
    const from = path.join(dir, entry.name);
    if (entry.isDirectory()) await compile(from);
    else if (entry.name.endsWith('.ts')) {
      const out = path.join(work, from.replace(/\.ts$/, '.js'));
      await mkdir(path.dirname(out), { recursive: true });
      const { code } = await transform(await readFile(path.join(root, from), 'utf8'), {
        loader: 'ts', format: 'esm', target: 'node22'
      });
      await writeFile(out, code);
    }
  }
}
try {
  await compile('api');
  const { default: handler } = await import(pathToFileURL(path.join(work, 'api/index.js')).href);
  server = createServer((req, res) => {
    Promise.resolve(handler(req, res)).catch(() => { res.statusCode = 500; res.end(); });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  let response = await fetch(base + '/api/health');
  assert.equal(response.status, 503);
  const health = await response.json();
  assert.equal(health.ok, false);
  assert.equal(health.dbConnected, false);
  assert.equal(health.schemaReady, false);
  console.log('PASS missing DB reports 503, not false healthy');
  response = await fetch(base + '/api/index?__path=auth/config');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).googleClientId, '');
  console.log('PASS rewritten auth config route returns JSON');
  response = await fetch(base + '/api/me');
  assert.equal(response.status, 401);
  assert.match((await response.json()).error, /Missing Bearer/);
  console.log('PASS unauthenticated workspace rejected');
  response = await fetch(base + '/api/cases', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(response.status, 401);
  console.log('PASS unauthorized mutation rejected before data access');
  response = await fetch(base + '/api/cases', { method: 'OPTIONS', headers: { Origin: 'https://br-nexus-cms.vercel.app' } });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'https://br-nexus-cms.vercel.app');
  console.log('PASS production CORS allowlist');
  response = await fetch(base + '/api/me', { method: 'OPTIONS', headers: { Origin: 'https://br-nexus.ai.studio' } });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'https://br-nexus.ai.studio');
  console.log('PASS preview CORS allowlist (https://br-nexus.ai.studio)');
  response = await fetch(base + '/api/cases', { method: 'OPTIONS', headers: { Origin: 'https://untrusted.example' } });
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
  console.log('PASS untrusted origin not allowed');
  console.log('7/7 actual Node ESM runtime smoke checks passed.');
} finally {
  if (server) await new Promise((resolve) => server.close(resolve));
  for (const [key, value] of previousEnv) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  // Only remove the exact temporary directory created above.
  await rm(work, { recursive: true, force: true, maxRetries: 3 });
}
