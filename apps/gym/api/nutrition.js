/* The nutrition API inside this one (docs/WAVE3.md, step 2.4): nutrition's route handlers, built
 * into one file by apps/nutrition/scripts/build-api.mjs, answer under /api/nutrition/v1/* on the
 * same database, behind this server's sign-in. Only the owner reaches them; a handler sees the
 * owner as nutrition's one local user and never reads a cookie or a token itself.
 *
 * The bundle is FORKLIFT_NUTRITION_API in the image (/opt/forklift-nutrition/api.mjs), else the
 * build in the repo. Without one these routes answer 503 and the rest of the server runs as before.
 */
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const PREFIX = '/api/nutrition/v1';
const BUNDLE = process.env.FORKLIFT_NUTRITION_API
  || fileURLToPath(new URL('../../nutrition/dist/api.mjs', import.meta.url));
// The largest body a nutrition route takes: a recipe import or a food with its photo.
const MAX_BODY = 12 * 1024 * 1024;

let api = null;
let failed = null;

// Loads the bundle and migrates nutrition's tables. Retried by the caller's own loop: a database
// that is not up yet is the same wait as for the gym's tables.
export async function openNutrition({ url, origin, body, training, log = console }) {
  if (!fs.existsSync(BUNDLE)) {
    failed = 'the nutrition API is not built (pnpm --filter opennutrition build:api)';
    log.warn(`gym-api: ${failed}; /api/nutrition answers 503`);
    return false;
  }
  // nutrition's config reads these; the one API's own values hold for it too.
  process.env.APP_URL ||= origin;
  const mod = await import(pathToFileURL(BUNDLE).href);
  await mod.open(url);
  // Weigh-ins and day notes come from the gym's records (docs/WAVE3.md, step 2.2).
  if (body) mod.useBodySource(body);
  // Training-day targets and the check-in's lifts read the gym's workouts (step 3, area 6).
  if (training) mod.useTrainingSource(training);
  api = mod;
  failed = null;
  log.log(`gym-api: nutrition API on ${PREFIX} (${mod.routes.length} routes)`);
  // A new server gets the bundled catalogue (USDA Foundation Foods, a few NIH supplement labels)
  // the first time it starts, in the background, so food search works without a one-off job. On
  // in the image (NODE_ENV=production); NUTRITION_SEED_ON_START=1 or 0 says so elsewhere.
  const seed = process.env.NUTRITION_SEED_ON_START ?? (process.env.NODE_ENV === 'production' ? '1' : '0');
  if (seed === '1' && mod.seedIfEmpty) {
    mod.seedIfEmpty(line => log.log(`gym-api: seeded ${line}`))
      .catch(e => log.error(`gym-api: the food catalogue was not seeded (next start tries again): ${e.message}`));
  }
  return true;
}

export const nutritionReady = () => !!api;

function readRaw(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('body too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Headers a handler may see: not the caller's credentials (this server already checked them) nor
// its Origin (checked here too, see csrfOk in server.js).
const DROP = new Set(['cookie', 'authorization', 'origin', 'host', 'connection', 'content-length', 'transfer-encoding']);

/* Answers a request under PREFIX. `signedIn` is whether the caller is the owner. Returns false when
 * no route matches, so the caller answers 404 the way it does for any other path. */
export async function serveNutrition(req, res, url, signedIn) {
  if (!api) {
    res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ error: failed || 'the nutrition API is starting', code: 'nutrition-not-ready' }));
    return true;
  }
  const hit = api.match(req.method, url.pathname.slice(PREFIX.length));
  if (!hit) return false;
  if (!hit.fn) {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { code: 'method_not_allowed', message: 'Method not allowed' } }));
    return true;
  }
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (DROP.has(k) || v === undefined) continue;
    headers.set(k, Array.isArray(v) ? v.join(', ') : v);
  }
  const hasBody = !['GET', 'HEAD'].includes(req.method);
  let body;
  if (hasBody) {
    try { body = await readRaw(req); }
    catch (e) {
      res.writeHead(e.status || 400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'body_too_large', message: 'The request is too large' } }));
      return true;
    }
  }
  const request = new Request(`http://localhost/api/v1${url.pathname.slice(PREFIX.length)}${url.search}`, {
    method: req.method, headers, ...(hasBody ? { body } : {}),
  });
  const response = await api.handle(hit.fn, request, hit.params, signedIn);
  const out = {};
  response.headers.forEach((v, k) => { if (k !== 'set-cookie') out[k] = v; });
  // nutrition's own cookies (its session, its setup screen) mean nothing here.
  res.writeHead(response.status, out);
  res.end(req.method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
  return true;
}
