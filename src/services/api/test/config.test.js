/* The server's settings (config.ts): what it says about wrong ones, what a wrong one still does for
 * one release, and that deploy/.env.example explains every one of them. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { apiShape, readConfig } from '../config.ts';
import { httpShape } from '../../mcp/config.ts';

const API = path.resolve(import.meta.dirname, '..');
const DB = { DATABASE_URL: 'postgres://db/x' };
const read = env => {
  const warned = [];
  return { config: readConfig({ ...DB, ...env }, m => warned.push(m)), warned: warned.join('\n') };
};

void test('nothing set but the database: the documented defaults, and no warning', () => {
  const { config, warned } = read({});
  assert.equal(warned, '');
  assert.equal(config.PORT, 3000);
  assert.equal(config.DATA_DIR, '/data');
  assert.equal(config.SESSION_DAYS, 90);
  assert.equal(config.TRUST_PROXY, false);
  assert.equal(config.AUDIT_LOG, true);
  assert.equal(config.AUDIT_IP, 'off');
  assert.equal(config.MEDIA_QUOTA_MB, 200);
  assert.equal(config.DATABASE_POOL_MAX, undefined);
});

void test('typos are all named in one warning, and do what they did before', () => {
  const { config, warned } = read({
    ORIGIN: 'gym.example.com', SESSION_DAYS: 'ninety', TRUST_PROXY: 'ture', DEVICE_IDLE_DAYS: '-5', AUDIT_LOG: 'flase',
    AUDIT_MAX: 'lots', MEDIA_QUOTA_MB: 'x', MEDIA_UPLOADS_PER_HOUR: '1.5', BASE_PATH: 'gym/'
  });
  for (const name of ['ORIGIN', 'SESSION_DAYS', 'TRUST_PROXY', 'DEVICE_IDLE_DAYS', 'AUDIT_LOG', 'AUDIT_MAX', 'MEDIA_QUOTA_MB', 'BASE_PATH'])
    assert.match(warned, new RegExp(`^  ${name} `, 'm'));
  assert.equal(config.ORIGIN, 'gym.example.com');
  assert.equal(config.SESSION_DAYS, 90);
  assert.equal(config.TRUST_PROXY, false);
  assert.equal(config.DEVICE_IDLE_DAYS, 180);
  assert.equal(config.AUDIT_LOG, true);
  assert.equal(config.AUDIT_MAX, 0);
  assert.equal(config.MEDIA_QUOTA_MB, 200); // never 0, which would turn the quota off
  assert.equal(config.MEDIA_UPLOADS_PER_HOUR, 1);
  assert.equal(config.BASE_PATH, 'gym');
});

void test('the words each setting took before still work', () => {
  for (const [v, want] of [['net', 'net'], ['1', 'net'], ['on', 'net'], ['FULL', 'full'], ['off', 'off'], ['0', 'off']])
    assert.equal(read({ AUDIT_IP: v }).config.AUDIT_IP, want, v);
  assert.equal(read({ SESSION_SAMESITE: 'Strict' }).config.SESSION_SAMESITE, 'strict');
  assert.equal(read({ ORIGIN: 'https://gym.example.com/' }).config.ORIGIN, 'https://gym.example.com');
  assert.equal(read({ NUTRITION_SEED_ON_START: '0', NODE_ENV: 'production' }).config.NUTRITION_SEED_ON_START, false);
});

void test('in production a missing ORIGIN is said', () => {
  assert.match(read({ NODE_ENV: 'production' }).warned, /ORIGIN is not set/);
  assert.equal(read({ NODE_ENV: 'production', ORIGIN: 'https://gym.example.com' }).warned, '');
});

void test('without a database address the server stops before it touches anything, and does not print a secret', () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gym-config-')), 'data');
  const start = env => spawnSync(process.execPath, ['server.ts'], { cwd: API, encoding: 'utf8', timeout: 20000, env: { PATH: process.env.PATH, DATA_DIR: dir, ...env } });
  const none = start({ TRUST_PROXY: 'ture' });
  assert.equal(none.status, 1);
  assert.match(none.stderr, /^gym-api: cannot start, 2 settings to fix:\n {2}DATABASE_URL {2}is required/);
  assert.match(none.stderr, /TRUST_PROXY {3}"ture"/);
  const wrong = start({ DATABASE_URL: 'mysql://me:hunter2@db/x' });
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /not a postgres:\/\/ URL/);
  assert.doesNotMatch(wrong.stderr + wrong.stdout, /hunter2/);
  assert.equal(fs.existsSync(dir), false);
});

/* Settings a person running the server never sets: compose or the image sets them, or only tests do. */
const INTERNAL = ['DATABASE_URL', 'NODE_ENV', 'FORKLIFT_NUTRITION_API', 'REMINDER_TICK_MS', 'BODY_TIMEOUT_MS', 'ADMIN_SOCKET_DIR', 'FORKLIFT_RELEASE', 'FORKLIFT_API_URL', 'MCP_PATH', 'MCP_ALLOWED_ORIGINS',
  // The food sources' addresses, and the slot for a commercial one, which none fills.
  'OFF_BASE_URL', 'USDA_BASE_URL', 'DSLD_BASE_URL', 'COMMERCIAL_BARCODE_PROVIDER', 'COMMERCIAL_BARCODE_API_KEY'];
/* Settings the example has for compose and the web container's nginx, which are not read here. */
const COMPOSE = ['WEB_PORT', 'PUBLISH_HOST', 'POSTGRES_PASSWORD', 'POSTGRES_DB', 'POSTGRES_USER', 'COMPOSE_PROFILES', 'FORKLIFT_VERSION', 'NGINX_PORT', 'BACKEND', 'RESOLVER', 'CF_CONNECTING_IP', 'MEDIA_UPLOAD_MAX', 'MCP_BACKEND', 'MCP_PUBLIC_PORT', 'TUNNEL_TOKEN'];

void test('deploy/.env.example has every setting, and none that nothing reads', () => {
  const example = fs.readFileSync(path.join(API, '../../../deploy/.env.example'), 'utf8');
  const named = new Set([...example.matchAll(/^(?:# *)?([A-Z][A-Z0-9_]+)=/gm)].map(m => m[1]));
  const read = new Set([...Object.keys(apiShape), ...Object.keys(httpShape)]);
  assert.deepEqual([...read].filter(n => !named.has(n) && !INTERNAL.includes(n)), [], 'explain these in deploy/.env.example');
  assert.deepEqual([...named].filter(n => !read.has(n) && !COMPOSE.includes(n)), [], 'nothing reads these');
});
