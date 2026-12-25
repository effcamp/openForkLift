/* Nutrition's operations as tRPC procedures (trpc/food/router.ts), against the real server.ts and the
   built nutrition bundle: each answers, refuses with nutrition's own status and code, and a write
   repeated with its key is done once. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { appRouter } from '../trpc/router.ts';
import { boundPort, tokenFor, withSessions, rpcPath, queryPath } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DAY = '2026-12-14';
const NOBODY = '00000000-0000-4000-8000-000000000000';

async function startServer(t, env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-food-trpc-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  const users = ['o1', 'u2'].map(id => ({ id, name: id, created: new Date().toISOString(), admin: id === 'o1' }));
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify(withSessions({ users, subs: [] })));
  const child = spawn(process.execPath, ['server.ts'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    // No online lookups: a barcode nobody has stays a miss, whatever the network does.
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', OFF_ENABLED: 'false', USDA_ENABLED: 'false', ...env }
  });
  const h = { log: '', dataDir };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const api = h.api = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
  const send = async (url, init = {}) => {
    const r = await fetch(api + url, { ...init, headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin', ...init.headers } });
    return { status: r.status, body: await r.json(), headers: r.headers };
  };
  h.cookie = uid => ({ Cookie: `gymsid=${tokenFor(`${uid}:${Date.now() + 86400000}`)}` });
  h.me = h.cookie('o1');
  h.query = (proc, input, headers = h.me) =>
    send(queryPath('food.' + proc, input), { headers });
  h.mutate = (proc, input, headers = h.me) =>
    send(rpcPath('food.' + proc), { method: 'POST', headers, body: JSON.stringify(input) });
  h.ready = async () => {
    for (let i = 0; i < 200; i++) {
      const r = await h.query('me.get');
      if (r.status !== 503) return r;
      assert.equal(r.body.error.data.appCode, 'nutrition-not-ready');
      await new Promise(res => setTimeout(res, 100));
    }
    throw new Error('nutrition never got ready:\n' + h.log);
  };
  return h;
}
const data = r => { assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.result.data; };
const refused = r => ({ status: r.status, code: r.body.error.data.appCode });
const custom = (name, more = {}) => ({ date: DAY, mealSlot: 'breakfast', amount: 1, unit: 'serving', sourceKind: 'custom', custom: { name, nutrients: { energy: 350 } }, ...more });

void test('every food procedure says what it does, and every field what it is', () => {
  const missing = [];
  const walk = (node, at) => {
    if (!node || typeof node !== 'object') return;
    for (const [k, v] of Object.entries(node.properties ?? {})) {
      if (!v.description) missing.push(`${at}.${k}`);
      walk(v, `${at}.${k}`);
    }
    if (node.items) walk(node.items, `${at}[]`);
    for (const k of ['anyOf', 'oneOf', 'allOf']) for (const n of node[k] ?? []) walk(n, at);
  };
  const food = Object.entries(appRouter._def.procedures).filter(([name]) => /^(food|tokenFood)\./.test(name));
  assert.ok(food.length > 50, 'the food procedures are there');
  for (const [name, proc] of food) {
    if (!proc._def.meta?.description) missing.push(name);
    for (const input of proc._def.inputs) walk(z.toJSONSchema(input, { unrepresentable: 'any', io: 'input' }), name);
  }
  assert.deepEqual(missing, []);
});

void test('each food procedure answers, and what it wrote can go again', async t => {
  const h = await startServer(t);
  data(await h.ready());

  // Something of everything, written over tRPC.
  const food = data(await h.mutate('foods.create', { name: 'Test skyr', brand: null, category: 'Dairy', barcode: '4006381333931', basisUnit: 'g', nutrients: { energy: 63, protein: 11 }, servings: [{ label: 'cup', quantity: 150, unit: 'g' }], packageQuantity: null })).food;
  const entry = data(await h.mutate('diary.add', { date: DAY, mealSlot: 'breakfast', amount: 200, unit: 'g', sourceKind: 'search', foodId: food.id })).entry;
  assert.equal(entry.nutrients.energy, 126);
  data(await h.mutate('diary.duplicate', { id: entry.id, mealSlot: 'lunch' }));
  assert.equal(data(await h.mutate('diary.update', { id: entry.id, amount: 100 })).entry.nutrients.energy, 63);
  const meal = data(await h.mutate('savedMeals.create', { name: 'Usual', entryIds: [entry.id] })).meal;
  assert.equal(data(await h.mutate('savedMeals.log', { id: meal.id, date: DAY, mealSlot: 'dinner' })).entries.length, 1);
  assert.equal(data(await h.mutate('diary.copy', { fromDate: DAY, toDate: '2026-12-15' })).entries.length, 3);
  const recipe = data(await h.mutate('recipes.create', { name: 'Bowl', servings: 2, cookedWeightG: null, ingredients: [{ foodId: food.id, amount: 300, unit: 'g' }] })).recipe;
  assert.deepEqual(data(await h.mutate('favourites.set', { foodId: food.id, on: true })), { favourite: true });
  assert.equal(data(await h.mutate('pantry.put', { barcode: '4006381333931' })).food.id, food.id);
  assert.equal(data(await h.mutate('pantry.put', { foodId: food.id })).was, 'home');
  const picture = { hash: 'a'.repeat(64), mime: 'image/webp', size: 1000, width: 40, height: 30 };
  assert.equal(data(await h.mutate('foods.note', { foodId: food.id, note: ' In the door ' })).note, 'In the door');
  assert.deepEqual(data(await h.mutate('foods.addPicture', { foodId: food.id, picture })).pictures, [{ ...picture, poster: null }]);
  data(await h.mutate('servings.add', { foodId: food.id, label: 'my bowl', quantity: 250, unit: 'g' }));
  data(await h.mutate('targets.set', { effectiveFrom: '2026-12-01', targets: { energy: 2200, protein: 160, carbohydrate: 220, fat: 70 } }));
  assert.equal(data(await h.mutate('me.update', { energyUnit: 'kj', settings: { macroPerKg: { protein: 2 } } })).user.energyUnit, 'kj');
  const supp = data(await h.mutate('supplements.create', { brand: null, name: 'Creatine', category: 'creatine', form: 'powder', servingQuantity: 5, servingUnit: 'g', servingWeightG: 5, barcode: null, ingredients: [{ name: 'Creatine', amount: 5, unit: 'g', amountBasis: 'ingredient', nutrientCode: null, compoundId: null }] })).supplement;
  data(await h.mutate('stack.add', { supplementId: supp.id, schedule: { times: ['08:00'], days: [], servings: 1 } }));
  data(await h.mutate('intakes.take', { supplementId: supp.id, servings: 1, date: DAY, scheduledTime: '08:00' }));
  const line = data(await h.mutate('foods.describe', { text: '200 g test skyr' })).items[0];
  assert.deepEqual([line.food?.id, line.amount, line.unit], [food.id, 200, 'g']);

  const range = { from: '2026-12-01', to: DAY };
  for (const [proc, input] of [
    ['me.get'],
    ['targets.get', { date: DAY }],
    ['checkIn.get', { date: DAY }],
    ['checkIn.foodWeight', { date: DAY }],
    ['diary.day', { date: DAY }],
    ['diary.companions', { date: DAY }],
    ['diary.shopping', range],
    ['savedMeals.list'],
    ['foods.search', { q: 'skyr', remember: true }],
    ['foods.search', { mine: true, pageSize: 50 }],
    ['foods.search', { category: 'Dairy', sort: 'protein' }],
    ['foods.recentSearches'],
    ['foods.recent'],
    ['foods.frequent', { today: DAY }],
    ['foods.categories'],
    ['foods.get', { id: food.id }],
    ['foods.duplicates', { id: food.id }],
    ['foods.details', { id: food.id }],
    ['foods.barcode', { code: '4006381333931' }],
    ['foods.sources'],
    ['favourites.list'],
    ['pantry.list'],
    ['servings.list'],
    ['recipes.list'],
    ['recipes.get', { id: recipe.id }],
    ['analytics.nutrients', range],
    ['analytics.sources', { nutrient: 'iron', date: DAY }],
    ['analytics.history', range],
    ['supplements.search', { q: 'creatine' }],
    ['supplements.get', { id: supp.id }],
    ['supplements.compounds'],
    ['stack.list', { date: DAY }],
    ['intakes.list', range]
  ]) {
    const a = data(await h.query(proc, input));
    // once and alone: not frequent yet, nor a category
    if (a.items && !['foods.frequent', 'foods.categories'].includes(proc)) assert.ok(a.items.length, 'nothing in an answer');
  }
  assert.equal(data(await h.query('diary.day', { date: DAY })).totals.food.totals.energy, 63 + 126 + 63);

  // And all of it goes again. A diary entry answers what it was.
  assert.deepEqual(data(await h.mutate('pantry.take', { foodId: food.id, forget: true })), { ok: true });
  assert.deepEqual(data(await h.mutate('foods.removePicture', { foodId: food.id, hash: picture.hash })).pictures, []);
  const gone = data(await h.mutate('diary.remove', { id: entry.id }));
  assert.deepEqual([gone.ok, gone.entry.id, gone.entry.name], [true, entry.id, 'Test skyr']);
  const stackId = data(await h.query('stack.list', { date: DAY })).items[0].id;
  const intakeId = data(await h.query('intakes.list', range)).items[0].id;
  const servingId = data(await h.query('servings.list')).items[0].id;
  for (const [proc, id] of [['intakes.remove', intakeId], ['stack.remove', stackId], ['supplements.remove', supp.id], ['servings.remove', servingId], ['savedMeals.remove', meal.id], ['recipes.remove', recipe.id], ['foods.remove', food.id]])
    assert.deepEqual(data(await h.mutate(proc, { id })), { ok: true }, proc);
});

void test('a refusal has nutrition\'s own status and code', async t => {
  const h = await startServer(t);
  await h.ready();
  assert.equal((await h.query('me.get', undefined, {})).status, 401, 'signed out');
  const other = await h.query('me.get', undefined, h.cookie('u2'));
  assert.equal(other.status, 403);
  assert.equal(other.body.error.message, 'only the owner has nutrition data');
  assert.equal((await h.mutate('diary.add', custom('x'), { ...h.me, 'Sec-Fetch-Site': 'cross-site' })).status, 403, 'another site');

  for (const id of [NOBODY, 'nope']) {
    assert.deepEqual(refused(await h.query('foods.get', { id })), { status: 404, code: 'not_found' });
    assert.deepEqual(refused(await h.mutate('diary.remove', { id })), { status: 404, code: 'not_found' });
  }
  assert.deepEqual(refused(await h.mutate('diary.add', custom('x', { mealSlot: 'brunch' }))), { status: 400, code: 'unknown_meal' });
  assert.deepEqual(refused(await h.query('analytics.sources', { nutrient: 'unobtainium', date: DAY })), { status: 400, code: 'invalid_query' });
  assert.deepEqual(refused(await h.mutate('checkIn.decide', { action: 'accept', date: DAY })), { status: 409, code: 'not_ready' });
  assert.deepEqual(refused(await h.mutate('recipes.import', { text: '---:' })), { status: 422, code: 'no_recipe' });
  // Nutrition's own schema has the last word on the settings, and says which field.
  const refs = await h.mutate('me.update', { settings: { nutrientRefs: { unobtainium: 1 } } });
  assert.deepEqual(refused(refs), { status: 400, code: 'invalid_input' });
  assert.ok(refs.body.error.data.extra.details.length);
  // The schema's refusal, field by field.
  const bad = await h.query('diary.day', { date: 'yesterday' });
  assert.equal(bad.status, 400);
  assert.deepEqual(bad.body.error.data.issues.map(i => i.path), [['date']]);
  assert.equal((await h.query('analytics.history', { from: DAY, to: '2026-12-01' })).status, 400);

  // A barcode nobody knows, or that is not one, is an answer.
  assert.equal(data(await h.query('foods.barcode', { code: '4006381333931' })).status, 'not_found');
  assert.deepEqual(data(await h.query('foods.barcode', { code: '123' })), { status: 'invalid' });
});

void test('a write repeated with its key is done once', async t => {
  const h = await startServer(t);
  await h.ready();
  const entries = async () => data(await h.query('diary.day', { date: DAY })).meals.find(m => m.id === 'breakfast').entries;

  const one = data(await h.mutate('diary.add', custom('Porridge', { key: 'k1' })));
  assert.deepEqual(data(await h.mutate('diary.add', custom('Porridge', { key: 'k1' }))), one, 'the same answer again');
  data(await h.mutate('diary.add', custom('Toast', { key: 'k2' })));
  assert.equal((await entries()).length, 2);

  // Two taps of the same moment: one is logged, the other told it is being saved or given its answer.
  const both = await Promise.all([1, 2].map(() => h.mutate('diary.duplicate', { id: one.entry.id, key: 'k3' })));
  assert.ok(both.every(r => r.status === 200 || refused(r).code === 'in_progress'), JSON.stringify(both));
  assert.equal((await entries()).length, 3);

  // Saved meals and recipes the same.
  const meal = data(await h.mutate('savedMeals.create', { name: 'Usual', entryIds: [one.entry.id], key: 'm1' })).meal;
  await h.mutate('savedMeals.create', { name: 'Usual', entryIds: [one.entry.id], key: 'm1' });
  assert.equal(data(await h.query('savedMeals.list')).items.length, 1);
  const log = { id: meal.id, date: DAY, mealSlot: 'breakfast', key: 'm2' };
  assert.deepEqual(data(await h.mutate('savedMeals.log', log)), data(await h.mutate('savedMeals.log', log)));
  assert.equal((await entries()).length, 4);

  // A refused try is not remembered.
  assert.equal((await h.mutate('diary.add', custom('Egg', { mealSlot: 'nope', key: 'k4' }))).status, 400);
  assert.equal(data(await h.mutate('diary.add', custom('Egg', { key: 'k4' }))).entry.name, 'Egg');
});

void test('settings changed in one batch are all kept', async t => {
  const h = await startServer(t);
  await h.ready();
  const r = await fetch(`${h.api}${rpcPath('food.me.update,food.me.update,food.me.update')}&batch=1`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin', ...h.me },
    body: JSON.stringify({ 0: { settings: { macroPerKg: { protein: 2 } } }, 1: { settings: { checkIn: { paused: true } } }, 2: { energyUnit: 'kj' } })
  });
  assert.equal(r.status, 200);
  const { user } = data(await h.query('me.get'));
  assert.deepEqual([user.settings.macroPerKg, user.settings.checkIn, user.energyUnit], [{ protein: 2 }, { paused: true }, 'kj']);
});

void test('a token reads food with the nutrition category only, and never what other categories cover', async t => {
  const h = await startServer(t);
  await h.ready();
  data(await h.mutate('me.update', { sex: 'female', heightCm: 171, birthDate: '1991-04-05' }));
  data(await h.mutate('targets.set', { effectiveFrom: '2026-12-01', targets: { energy: 2100, protein: 150, carbohydrate: 200, fat: 70 } }));
  data(await h.mutate('diary.add', custom('Porridge', { note: 'private words' })));
  const bearer = async (scopes, who = h.me) => {
    const r = await fetch(h.api + '/api/trpc/tokens.create', { method: 'POST', headers: { ...who, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' }, body: JSON.stringify({ scopes }) });
    return { Authorization: 'Bearer ' + (await r.json()).result.data.token };
  };
  // As a program asks: no cookie, and whatever origin headers.
  const ask = async (proc, input, headers, post) => {
    const url = `${h.api}/api/trpc/tokenFood.${proc}`;
    const r = post
      ? await fetch(url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', Origin: 'https://elsewhere.example.com' }, body: JSON.stringify(input) })
      : await fetch(input ? `${url}?input=${encodeURIComponent(JSON.stringify(input))}` : url, { headers });
    return { status: r.status, body: await r.json() };
  };
  const range = { from: '2026-12-01', to: DAY };
  const day1 = { date: DAY };
  const oats = data(await h.mutate('foods.create', { name: 'Oats', brand: null, category: null, barcode: null, basisUnit: 'g', nutrients: { energy: 380 }, servings: [], packageQuantity: null })).food;
  const kept = data(await h.mutate('recipes.create', { name: 'Bowl', servings: 2, cookedWeightG: null, notes: 'https://recipes.example.com/private words', ingredients: [{ foodId: oats.id, amount: 100, unit: 'g' }] })).recipe;
  const calls = [
    { proc: 'recipe', input: { id: kept.id } },
    { proc: 'day', input: day1 }, { proc: 'history', input: range }, { proc: 'targets', input: day1 }, { proc: 'checkIn', input: day1 }, { proc: 'foodWeight', input: day1 },
    { proc: 'nutrients', input: range }, { proc: 'search', input: { q: 'porridge' } }, { proc: 'library' }, { proc: 'settings' }, { proc: 'match', input: { text: 'porridge' }, post: true }
  ];
  const own = Object.keys(appRouter._def.procedures).filter(n => n.startsWith('tokenFood.')).map(n => n.slice('tokenFood.'.length));
  assert.deepEqual(new Set([...calls.map(c => c.proc), 'log', 'update', 'remove', 'writeRecipe', 'writeFood']), new Set(own), 'every procedure is tried here or below');

  const food = await bearer({ nutrition: 'view' });
  const gym = await bearer({ workouts: 'apply', plans: 'apply', bodyweight: 'apply', measurements: 'apply', notes: 'view' });
  const other = await bearer({ nutrition: 'view' }, h.cookie('u2'));
  for (const { proc, input, post } of calls) {
    const text = JSON.stringify(data(await ask(proc, input, food, post)));
    assert.doesNotMatch(text, /\b171\b|1991-04-05|female|birth|heightCm|private words|"note"|goalKg|"weight"|trendKg|weighIns|verdict|fatPct|pace|"training":\{/, proc);
    assert.deepEqual(refused(await ask(proc, input, gym, post)), { status: 403, code: 'scope' }, proc);
    assert.equal((await ask(proc, input, other, post)).status, 403, `${proc}: only the owner has food`);
    assert.equal((await ask(proc, input, {}, post)).status, 401, proc);
    assert.equal((await ask(proc, input, h.me, post)).status, 401, `${proc}: a session is not a token`);
  }
  const day = data(await ask('day', { date: DAY }, food));
  assert.equal(day.totals.nutrients.energy, 350);
  assert.equal(day.targets.energy, 2100);
  const wide = await bearer({ nutrition: 'view', notes: 'view', bodyweight: 'view' });
  assert.ok('note' in data(await ask('day', { date: DAY }, wide)));
  assert.ok('weight' in data(await ask('checkIn', { date: DAY }, wide)));
  const weighed = data(await ask('foodWeight', { date: DAY }, wide));
  assert.ok('verdict' in weighed && !('fat' in weighed) && !('mass' in weighed), 'the scale reading goes with measurements');
  const lean = data(await ask('foodWeight', { date: DAY }, await bearer({ nutrition: 'view', measurements: 'view' })));
  assert.ok('fat' in lean && !('verdict' in lean) && !('mass' in lean));

  // The app's own food procedures are not a token's, and one that may only see cannot write.
  assert.equal((await h.query('diary.day', { date: DAY }, food)).status, 401);
  const item = { date: DAY, mealSlot: 'lunch', items: [{ custom: { name: 'Soup', nutrients: { energy: 200 } } }] };
  const writes = { log: item, update: { id: NOBODY, amount: 2 }, remove: { id: NOBODY }, writeRecipe: { id: kept.id, name: 'Other', dryRun: true }, writeFood: { what: 'food', id: oats.id, name: 'Other', dryRun: true } };
  for (const [proc, input] of Object.entries(writes)) {
    assert.deepEqual(refused(await ask(proc, input, food, true)), { status: 403, code: 'scope' }, proc);
  }
  assert.equal((await ask('log', { ...item, dryRun: true }, food, true)).status, 403);
  // A call that reads the cookie keeps its origin check beside a token's.
  const mixed = await fetch(`${h.api}/api/trpc/tokenFood.match,auth.logoutAll?batch=1`, {
    method: 'POST', headers: { ...h.me, ...food, 'Sec-Fetch-Site': 'cross-site', 'Content-Type': 'application/json' }, body: '{}'
  });
  assert.equal(mixed.status, 403);
});

void test('a token that may change nutrition logs a meal, all or nothing, once per key', async t => {
  const h = await startServer(t, { TOKEN_WRITES_PER_HOUR: '6' });
  await h.ready();
  const made = await fetch(h.api + '/api/trpc/tokens.create', { method: 'POST', headers: { ...h.me, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' }, body: JSON.stringify({ scopes: { nutrition: 'apply' } }) });
  const headers = { Authorization: 'Bearer ' + data({ status: made.status, body: await made.json() }).token, 'Content-Type': 'application/json' };
  const ask = async (proc, input) => {
    const r = await fetch(`${h.api}/api/trpc/tokenFood.${proc}`, { method: 'POST', headers, body: JSON.stringify(input) });
    return { status: r.status, body: await r.json() };
  };
  const diary = async () => data(await h.query('diary.day', { date: DAY })).meals.flatMap(m => m.entries);

  const food = data(await h.mutate('foods.create', { name: 'Oats', brand: null, category: null, barcode: null, basisUnit: 'g', nutrients: { energy: 380, protein: 13 }, servings: [], packageQuantity: null })).food;
  const recipe = data(await h.mutate('recipes.create', { name: 'Bowl', servings: 2, cookedWeightG: null, ingredients: [{ foodId: food.id, amount: 100, unit: 'g' }] })).recipe;
  const seed = data(await h.mutate('diary.add', { date: '2026-12-01', mealSlot: 'breakfast', amount: 50, unit: 'g', sourceKind: 'search', foodId: food.id })).entry;
  const meal = data(await h.mutate('savedMeals.create', { name: 'Usual', entryIds: [seed.id] })).meal;
  const items = [{ foodId: food.id, amount: 80, unit: 'g' }, { recipeId: recipe.id }, { savedMealId: meal.id }, { custom: { name: 'Coffee', nutrients: { energy: 5 } }, estimated: true }];
  const input = { date: DAY, mealSlot: 'breakfast', items };

  const dry = data(await ask('log', { ...input, dryRun: true, key: 'k1' })).entries;
  assert.deepEqual(dry.map(e => [e.name, e.nutrients.energy]), [['Oats', 304], ['Bowl', 190], ['Oats', 190], ['Coffee', 5]]);
  assert.equal((await diary()).length, 0, 'a dry run saves nothing');

  // One bad item and none is saved; the answer says which.
  const bad = await ask('log', { ...input, items: [items[0], { foodId: food.id, amount: 1, unit: 'serving' }] });
  assert.equal(bad.status, 422);
  assert.match(bad.body.error.message, /^Item 2: /);
  assert.equal((await ask('log', { ...input, items: [items[0], { foodId: NOBODY, amount: 1, unit: 'g' }] })).status, 404);
  assert.equal((await ask('log', { ...input, items: [{ amount: 1, unit: 'g' }] })).status, 400);
  assert.equal((await diary()).length, 0);

  const saved = data(await ask('log', { ...input, key: 'k1' })).entries;
  assert.deepEqual(saved.map(e => e.nutrients), dry.map(e => e.nutrients), 'what the dry run showed');
  assert.deepEqual(data(await ask('log', { ...input, key: 'k1' })).entries, saved, 'sent twice, logged once');
  assert.equal((await diary()).length, 4);
  assert.equal((await diary()).find(e => e.name === 'Coffee').estimated, true);

  const changed = data(await ask('update', { id: saved[0].id, amount: 40, mealSlot: 'lunch' })).entry;
  assert.deepEqual([changed.nutrients.energy, changed.mealSlot], [152, 'lunch']);
  // Six an hour here: two refused logs, two saves, a change, and this.
  assert.equal(data(await ask('remove', { id: changed.id })).entry.name, 'Oats');
  assert.equal((await diary()).length, 3);
  const late = await ask('remove', { id: saved[1].id });
  assert.equal(late.status, 429);
  assert.ok(late.body.error.data.extra.retryAfter > 0);
  assert.equal((await ask('log', { ...input, dryRun: true })).status, 200, 'a preview is no write');
});

void test('a token writes a recipe it previewed, once, and never deletes one', async t => {
  const h = await startServer(t, { TOKEN_WRITES_PER_HOUR: '3' });
  await h.ready();
  const made = await fetch(h.api + '/api/trpc/tokens.create', { method: 'POST', headers: { ...h.me, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' }, body: JSON.stringify({ scopes: { nutrition: 'apply' } }) });
  const headers = { Authorization: 'Bearer ' + data({ status: made.status, body: await made.json() }).token, 'Content-Type': 'application/json' };
  const write = async input => {
    const r = await fetch(`${h.api}/api/trpc/tokenFood.writeRecipe`, { method: 'POST', headers, body: JSON.stringify(input) });
    return { status: r.status, body: await r.json() };
  };
  const recipes = async () => data(await h.query('recipes.list')).items;
  const food = data(await h.mutate('foods.create', { name: 'Oats', brand: null, category: null, barcode: null, basisUnit: 'g', nutrients: { energy: 380 }, servings: [], packageQuantity: null })).food;
  const bowl = { name: 'Bowl', servings: 2, ingredients: [{ foodId: food.id, amount: 100, unit: 'g' }] };

  assert.equal((await write(bowl)).status, 400, 'no save without a preview');
  const { digest, recipe } = data(await write({ ...bowl, dryRun: true }));
  assert.equal(recipe.perServing.energy, 190);
  assert.equal((await recipes()).length, 0, 'a dry run saves nothing');
  const saved = data(await write({ ...bowl, digest, key: 'r1' })).recipe;
  assert.equal(data(await write({ ...bowl, digest, key: 'r1' })).recipe.id, saved.id, 'sent twice, saved once');
  assert.deepEqual((await recipes()).map(r => r.name), ['Bowl']);
  const audit = fs.readFileSync(path.join(h.dataDir, 'audit.log'), 'utf8').split('\n').filter(l => l.includes('token.write'));
  assert.ok(audit.length >= 1 && audit.every(l => l.includes('nutrition')), 'a save is in the activity log');
  assert.ok(!audit.some(l => l.includes('Bowl')), 'without what was saved');
  assert.equal((await write({ ...bowl, digest: 'made up', key: 'r2' })).status, 409);
  assert.equal((await write({ ...bowl, digest, key: 'r3' })).status, 429, 'saves count, previews do not');
  assert.ok(!Object.keys(appRouter._def.procedures).some(n => /^tokenFood\..*(remove|delete).+/i.test(n)), 'nothing but a diary entry is deleted');
});

void test('a token writes a food it previewed, once, and leaves what is not the person\'s', async t => {
  const h = await startServer(t, { TOKEN_WRITES_PER_HOUR: '3' });
  await h.ready();
  const made = await fetch(h.api + '/api/trpc/tokens.create', { method: 'POST', headers: { ...h.me, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' }, body: JSON.stringify({ scopes: { nutrition: 'apply' } }) });
  const headers = { Authorization: 'Bearer ' + data({ status: made.status, body: await made.json() }).token, 'Content-Type': 'application/json' };
  const write = async input => {
    const r = await fetch(`${h.api}/api/trpc/tokenFood.writeFood`, { method: 'POST', headers, body: JSON.stringify(input) });
    return { status: r.status, body: await r.json() };
  };
  const mine = async () => data(await h.query('foods.search', { q: 'private granola', mine: true })).items;
  const granola = { what: 'food', name: 'Private granola', values: { amount: 50, unit: 'g', nutrients: { energy: 225 } } };

  assert.equal((await write(granola)).status, 400, 'no save without a preview');
  const { digest, food } = data(await write({ ...granola, dryRun: true }));
  assert.deepEqual([food.nutrients, food.version], [{ energy: 450 }, false]);
  assert.equal((await mine()).length, 0, 'a dry run saves nothing');
  const saved = data(await write({ ...granola, digest, key: 'f1' })).food;
  assert.equal(data(await write({ ...granola, digest, key: 'f1' })).food.id, saved.id, 'sent twice, saved once');
  assert.equal((await mine()).length, 1);
  const audit = fs.readFileSync(path.join(h.dataDir, 'audit.log'), 'utf8').split('\n').filter(l => l.includes('token.write'));
  assert.ok(audit.length >= 1 && audit.every(l => l.includes('nutrition') && !l.includes('granola')), 'a save is in the activity log, without what it was');
  assert.deepEqual(refused(await write({ ...granola, values: { amount: 100, unit: 'g', nutrients: { energy: 1883 } }, dryRun: true })), { status: 422, code: 'implausible' });
  assert.equal((await write({ ...granola, digest: 'made up', key: 'f2' })).status, 409);
  assert.equal((await write({ what: 'portion', foodId: saved.id, label: 'bowl', quantity: 40, unit: 'g', digest: 'x' })).status, 429, 'saves count, previews do not');
});

void test('a name of one\'s own is saved by a token once previewed, and by one that may change nutrition', async t => {
  const h = await startServer(t);
  await h.ready();
  const bearer = async nutrition => {
    const made = await fetch(h.api + '/api/trpc/tokens.create', { method: 'POST', headers: { ...h.me, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' }, body: JSON.stringify({ scopes: { nutrition } }) });
    return { Authorization: 'Bearer ' + data({ status: made.status, body: await made.json() }).token, 'Content-Type': 'application/json' };
  };
  const [may, sees] = [await bearer('apply'), await bearer('view')];
  const write = async (input, headers = may) => {
    const r = await fetch(`${h.api}/api/trpc/tokenFood.writeFood`, { method: 'POST', headers, body: JSON.stringify(input) });
    return { status: r.status, body: await r.json() };
  };
  const { id } = data(await h.mutate('foods.create', { name: 'Pois chiches', brand: null, category: null, barcode: null, basisUnit: 'g', nutrients: { energy: 120 }, servings: [], packageQuantity: null })).food;
  const names = { what: 'names', foodId: id, add: ['Garbanzos'], remove: [] };
  const listed = async () => data(await h.query('foodNames.list')).items.map(f => [f.foodId, f.names]);

  assert.deepEqual(refused(await write({ ...names, dryRun: true }, sees)), { status: 403, code: 'scope' });
  const preview = data(await write({ ...names, dryRun: true }));
  assert.deepEqual(preview.names, { before: [], after: ['Garbanzos'], same: [] });
  assert.deepEqual(await listed(), [], 'a dry run saves nothing');
  data(await write({ ...names, digest: preview.digest, key: 'n1' }));
  assert.deepEqual(await listed(), [[id, ['Garbanzos']]]);

  // From then on a token hears both names wherever the food is named: the person's own beside the real one.
  data(await h.mutate('foodNames.set', { foodId: id, names: ['Garbanzos', 'my can'] }));
  const { entry } = data(await h.mutate('diary.add', { date: DAY, mealSlot: 'lunch', amount: 50, unit: 'g', sourceKind: 'search', foodId: id }));
  data(await h.mutate('diary.add', { date: DAY, mealSlot: 'lunch', custom: { name: 'Pois chiches', nutrients: { energy: 60 } }, amount: 1, unit: 'serving', sourceKind: 'custom' }));
  data(await h.mutate('savedMeals.create', { name: 'Usual', entryIds: [entry.id] }));
  const { recipe } = data(await h.mutate('recipes.create', { name: 'Stew', servings: 1, cookedWeightG: null, ingredients: [{ foodId: id, amount: 100, unit: 'g' }] }));
  const see = async (proc, input) => {
    const r = await fetch(`${h.api}/api/trpc/tokenFood.${proc}${input ? `?input=${encodeURIComponent(JSON.stringify(input))}` : ''}`, { headers: sees });
    return data({ status: r.status, body: await r.json() });
  };
  const both = f => [f.name, f.ownName];
  const mine = ['Pois chiches', 'Garbanzos'];
  assert.deepEqual((await see('day', { date: DAY })).meals.flatMap(m => m.entries).map(both), [mine, ['Pois chiches', null]], 'a quick entry is what was typed');
  assert.deepEqual((await see('search', { q: 'my can' })).items.map(f => [...both(f), f.called]), [[...mine, 'my can']]);
  const library = await see('library');
  assert.deepEqual([library.recent[0], library.savedMeals[0].items[0], library.recipes[0].ingredients[0]].map(both), [mine, mine, mine]);
  assert.deepEqual((await see('recipe', { id: recipe.id })).recipe.ingredients.map(both), [mine]);
  assert.equal(data(await h.query('diary.day', { date: DAY })).meals.flatMap(m => m.entries)[0].name, 'Pois chiches', 'what is stored keeps the real name');
  assert.equal((await write({ ...names, add: ['x'.repeat(61)], dryRun: true })).status, 400);
  assert.equal((await h.query('foodNames.list', undefined, h.cookie('u2'))).status, 403, 'food is the owner\'s alone');
});

void test('too many online searches: a 429 that says how long to wait, as everywhere in this API', async t => {
  const h = await startServer(t);
  await h.ready();
  let r;
  // The search is off here, so each try is a refusal; the limit counts them all the same.
  for (let i = 0; i < 40 && r?.status !== 429; i++) r = await h.mutate('foods.external', { provider: 'off', q: 'skyr' });
  assert.deepEqual(refused(r), { status: 429, code: 'rate_limited' });
  assert.ok(r.body.error.data.extra.retryAfter > 0);
  assert.equal(r.headers.get('retry-after'), String(r.body.error.data.extra.retryAfter));
});

void test('pausing a supplement leaves its other settings alone', async t => {
  const h = await startServer(t);
  await h.ready();
  const supp = data(await h.mutate('supplements.create', { name: 'Caffeine', category: 'other', form: 'tablet', servingQuantity: 1, servingUnit: 'tablet', ingredients: [] })).supplement;
  const { id } = data(await h.mutate('stack.add', { supplementId: supp.id, favourite: true, countsTowardTotals: false })).item;
  const kept = i => [i.active, i.favourite, i.countsTowardTotals];
  assert.deepEqual(kept(data(await h.mutate('stack.update', { id, active: false })).item), [false, true, false]);
  assert.deepEqual(kept(data(await h.mutate('stack.update', { id, active: true })).item), [true, true, false]);
});
