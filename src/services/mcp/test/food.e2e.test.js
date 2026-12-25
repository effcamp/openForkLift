// The food tools against the real src/services/api/server.ts: food written the way the app writes it, read back
// through an MCP client with a scoped token. What a token without `nutrition` gets, and what one
// with only `nutrition` must not see of the rest.
import { describe, test, expect, beforeAll, afterAll, vi } from 'vitest'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { seedProfile, tokenFor, withSessions, recordsReady, rpcPath } from '../../api/test/helpers.mjs'
import { addDays, instantAt, today } from '@forklift/core/time'

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'api')
const HAVE_API = fs.existsSync(path.join(API, 'node_modules', 'web-push'))
if (!HAVE_API && process.env.CI) throw new Error('api/node_modules is missing: run `pnpm install` (repo root) before the MCP tests in CI')

const A = 'u_food'
const ZONE = 'America/Halifax'
const FOOD_TOOLS = ['get_food_and_weight', 'get_food_check_in', 'get_food_day', 'get_food_history', 'get_nutrients', 'get_nutrition_targets', 'get_recipe', 'match_meal', 'search_foods']
const headers = { Cookie: `gymsid=${tokenFor(`${A}:${Date.now() + 86400000}:0:c`)}`, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' }

let child, dataDir, base, mcp, mcpUrl, log = '', TZ, DAY, skyr, entry, bowlId
const post = async (url, body) => {
  const r = await fetch(base + url, { method: 'POST', headers, body: JSON.stringify(body) })
  const out = await r.json()
  if (r.status !== 200) throw new Error(`${url}: ${r.status} ${JSON.stringify(out)}`)
  return out
}
const food = async (proc, input) => (await post(rpcPath('food.' + proc), input)).result.data
const clients = []
// One token per set of scopes: a profile has ten at most.
const tokens = {}
async function connect(scopes) {
  const token = (tokens[JSON.stringify(scopes)] ??= (await post('/api/trpc/tokens.create', { name: 'test', scopes })).result.data.token)
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit: { headers: { Authorization: 'Bearer ' + token } } }))
  clients.push(client)
  return client
}
const call = async (client, name, args = {}) => {
  const r = await client.callTool({ name, arguments: args })
  const text = r.content[0].text
  return r.isError ? { error: text } : JSON.parse(text)
}

describe.skipIf(!HAVE_API)('the food tools', () => {
  beforeAll(async () => {
    // The tools' today is the profile's day, which the test has to seed on.
    TZ = process.env.TZ
    process.env.TZ = ZONE
    DAY = today()
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-mcp-food-'))
    fs.writeFileSync(path.join(dataDir, 'secret'), crypto.randomBytes(32).toString('hex'), { mode: 0o600 })
    fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify(withSessions({ users: [{ id: A, name: 'Ana', created: new Date().toISOString(), admin: true, owner: true }], creds: [], subs: [], invites: [] })))
    await seedProfile(dataDir, {
      unit: 'kg', tz: ZONE, routines: [], week: {}, workouts: [], exWeights: {}, customEx: [],
      bodyweight: [{ d: addDays(DAY, -1), w: 81.9, t: 900 }, { d: DAY, w: 81.7, t: 1000 }], dayNotes: { [DAY]: { text: 'slept badly', _ts: 1000 } }, _rev: 1, _wid: 'w-seed', _ts: 1000
    })
    child = spawn(process.execPath, ['server.ts'], {
      cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', MCP: 'on', TOKEN_READS_PER_MIN: '1000', OFF_ENABLED: 'false', USDA_ENABLED: 'false' }
    })
    child.stderr.on('data', d => { log += d })
    const port = await new Promise((resolve, reject) => {
      const give = setTimeout(() => reject(new Error('server never announced a port:\n' + log)), 20000)
      child.stdout.on('data', d => { log += d; const m = /gym-api on :(\d+)/.exec(log); if (m) { clearTimeout(give); resolve(+m[1]) } })
      child.once('exit', code => { clearTimeout(give); reject(new Error(`server exited (${code}):\n${log}`)) })
    })
    base = `http://127.0.0.1:${port}`
    await recordsReady(base, headers)
    for (let i = 0; ; i++) {
      const r = await fetch(base + rpcPath('food.me.get'), { headers })
      if (r.status === 200) break
      if (i > 200) throw new Error('nutrition never got ready:\n' + log)
      await new Promise(res => setTimeout(res, 100))
    }

    await food('me.update', { sex: 'male', heightCm: 183, birthDate: '1990-02-03' })
    await food('targets.set', { effectiveFrom: addDays(DAY, -30), targets: { energy: 2200, protein: 160, carbohydrate: 220, fat: 70 } })
    skyr = (await food('foods.create', {
      name: 'Test skyr', brand: 'Dairy Co', category: 'Dairy', barcode: null, basisUnit: 'g', packageQuantity: null,
      nutrients: { energy: 63, protein: 11, carbohydrate: 4, fat: 0.2, calcium: 120 }, servings: [{ label: 'cup', quantity: 150, unit: 'g' }]
    })).food
    const add = more => food('diary.add', { date: DAY, mealSlot: 'breakfast', sourceKind: 'search', foodId: skyr.id, ...more })
    entry = (await add({ amount: 2, unit: `serving:${skyr.servings[0].id}` })).entry
    // States its energy and nothing else.
    await food('diary.add', { date: DAY, mealSlot: 'lunch', amount: 1, unit: 'serving', sourceKind: 'custom', custom: { name: 'Canteen plate', nutrients: { energy: 700 } } })
    await add({ date: addDays(DAY, -1), amount: 200, unit: 'g' })
    await add({ date: addDays(DAY, 1), mealSlot: 'dinner', amount: 100, unit: 'g' })
    await food('savedMeals.create', { name: 'Usual breakfast', entryIds: [entry.id] })
    ;({ recipe: { id: bowlId } } = await food('recipes.create', { name: 'Skyr bowl', servings: 2, cookedWeightG: null, ingredients: [{ foodId: skyr.id, amount: 300, unit: 'g' }] }))
    // Used last, and only ever in a recipe.
    const salt = (await food('foods.create', { name: 'Test salt', brand: null, category: null, barcode: null, basisUnit: 'g', packageQuantity: null, nutrients: { energy: 0 }, servings: [] })).food
    await food('recipes.create', { name: 'Salt water', servings: 1, cookedWeightG: null, ingredients: [{ foodId: salt.id, amount: 5, unit: 'g' }] })

    await food('pantry.put', { foodId: skyr.id })
    await food('pantry.put', { foodId: salt.id })
    await food('pantry.take', { foodId: salt.id })

    const whey = (await food('supplements.create', {
      brand: null, name: 'Whey', category: 'protein', form: 'powder', servingQuantity: 30, servingUnit: 'g', servingWeightG: 30, barcode: null,
      ingredients: [{ name: 'Protein', amount: 24, unit: 'g', amountBasis: 'nutrient', nutrientCode: 'protein', compoundId: null }]
    })).supplement
    await food('stack.add', { supplementId: whey.id, countsTowardTotals: true, schedule: { times: ['08:00'], days: [], servings: 1 } })
    await food('intakes.take', { supplementId: whey.id, servings: 1, date: DAY, scheduledTime: '08:00' })
    await food('servings.add', { foodId: skyr.id, label: 'my bowl', quantity: 250, unit: 'g' })

    const { createMcpHandler } = await import('../http.ts')
    const handle = createMcpHandler({ apiUrl: base, allowedOrigins: [] })
    mcp = http.createServer((req, res) => { void handle(req, res) })
    await new Promise(r => mcp.listen(0, '127.0.0.1', r))
    mcpUrl = `http://127.0.0.1:${mcp.address().port}/mcp`
  }, 60000)
  afterAll(async () => {
    for (const c of clients) await c.close()
    child?.kill('SIGKILL')
    mcp?.close()
    fs.rmSync(dataDir, { recursive: true, force: true })
    if (TZ === undefined) delete process.env.TZ
    else process.env.TZ = TZ
  })

  test('a problem report is listed, read with its screenshot and closed, by a token that holds reports', async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64')
    await post('/api/trpc/reports.send', {
      id: 'cccccccc-1', at: 1, when: 'now', note: 'Wrong unit', route: '/food', info: { App: '0.6.0' }, trail: ['tap "Track"'], screenshot: { data: jpeg }
    })
    const names = async c => (await c.listTools()).tools.map(t => t.name)
    expect((await names(await connect({ nutrition: 'view' }))).filter(n => n.includes('report'))).toEqual([])
    expect(await names(await connect({ reports: 'view' }))).toEqual(['list_problem_reports', 'get_problem_report', 'get_app_usage'])
    const c = await connect({ reports: 'apply' })
    expect((await call(c, 'list_problem_reports')).reports).toMatchObject([{ id: 'cccccccc-1', note: 'Wrong unit', screenshot: true }])
    const { content } = await c.callTool({ name: 'get_problem_report', arguments: { id: 'cccccccc-1' } })
    expect(JSON.parse(content[0].text)).toMatchObject({ route: '/food', trail: ['tap "Track"'] })
    expect(content[1]).toEqual({ type: 'image', mimeType: 'image/jpeg', data: jpeg })
    expect((await call(c, 'get_problem_report', { id: 'nope' })).error).toMatch(/EINVAL: no report has that id/)
    expect(await call(c, 'close_problem_report', { id: 'cccccccc-1', note: 'fixed in #1' })).toEqual({ ok: true })
    expect((await call(c, 'list_problem_reports')).reports).toEqual([])
    expect((await call(c, 'list_problem_reports', { closed: true })).reports).toMatchObject([{ closed: 'fixed in #1' }])
    expect(await call(c, 'get_app_usage')).toEqual({ on: false, days: 30, counting_since: null, screens: [], buttons: [] })
  })

  test('only a token with nutrition lists them, and one with only nutrition lists nothing else', async () => {
    const names = async scopes => (await (await connect(scopes)).listTools()).tools.map(t => t.name).sort()
    expect(await names({ nutrition: 'view' })).toEqual(FOOD_TOOLS)
    expect((await names({ workouts: 'view', bodyweight: 'view' })).filter(n => FOOD_TOOLS.includes(n))).toEqual([])
  })

  test('a day: portions in words, macros, what is missing, targets', async () => {
    const d = await call(await connect({ nutrition: 'view' }), 'get_food_day')
    expect(d).toMatchObject({ date: DAY, in_progress: true, targets: { energy_kcal: 2200, protein_g: 160 } })
    const breakfast = d.meals.find(m => m.meal_id === 'breakfast')
    expect(breakfast.entries).toEqual([
      { entry_id: entry.id, name: 'Test skyr', brand: 'Dairy Co', portion: '2 × cup (150 g)', energy_kcal: 189, protein_g: 33, carbs_g: 12, fat_g: 0.6 }
    ])
    const plate = d.meals.find(m => m.meal_id === 'lunch').entries[0]
    expect(plate.energy_kcal).toBe(700)
    expect(plate).not.toHaveProperty('protein_g')
    expect(d.totals).toMatchObject({ energy_kcal: 889, protein_g: 57 })
    expect(d.supplements).toEqual([{ name: 'Whey', taken: '1 × 30 g', in_totals: true }])
    expect(d.totals.incomplete).toEqual(expect.arrayContaining(['protein_g', 'carbs_g', 'fat_g']))
    expect(d.totals.incomplete).not.toContain('energy_kcal')
  })

  test('a day to come is planned', async () => {
    const d = await call(await connect({ nutrition: 'view' }), 'get_food_day', { date: addDays(DAY, 1) })
    expect(d.planned).toBe(true)
    expect(d.totals.energy_kcal).toBe(63)
  })

  test('a range: the logged days, and weeks only when it is long', async () => {
    const c = await connect({ nutrition: 'view' })
    const h = await call(c, 'get_food_history')
    expect(h).toMatchObject({ from: addDays(DAY, -13), to: DAY, days: 14, logged_days: 2, by_week: [{ logged_days: 1, average: { energy_kcal: 126 } }] })
    expect(h.by_day.map(d => [d.date, d.energy_kcal])).toEqual([[addDays(DAY, -1), 126], [DAY, 889]])
    expect(h.by_day[0].targets.energy_kcal).toBe(2200)
    // The counted shake is in the day, as in get_food_day, and the canteen's protein is unknown.
    expect(h.by_day[1]).toMatchObject({ in_progress: true, protein_g: 57, incomplete: ['protein_g', 'carbs_g', 'fat_g'] })
    // What is planned for tomorrow is not eaten.
    const week = await call(c, 'get_food_history', { from: addDays(DAY, -1), to: addDays(DAY, 5) })
    expect(week).toMatchObject({ to: DAY, logged_days: 2 })
    expect((await call(c, 'get_food_history', { from: addDays(DAY, 1) })).error).toMatch(/still to come/)
    const long = await call(c, 'get_food_history', { from: addDays(DAY, -364) })
    expect(long.by_day).toBeUndefined()
    expect(long.by_week.length).toBeGreaterThan(0)
    expect((await call(c, 'get_food_history', { from: DAY, to: addDays(DAY, -1) })).error).toMatch(/is after/)
    expect((await call(c, 'get_food_history', { from: addDays(DAY, -900) })).error).toMatch(/two years/)
  })

  test('targets, nutrients, foods and a meal in words', async () => {
    const c = await connect({ nutrition: 'view' })
    const t = await call(c, 'get_nutrition_targets')
    expect(t.targets).toMatchObject({ energy_kcal: 2200, protein_g: 160, carbs_g: 220, fat_g: 70 })
    const n = await call(c, 'get_nutrients')
    expect(n.logged_days).toBe(2)
    // The skyr states its calcium; nothing states vitamin C, which is not an intake of 0.
    const calcium = n.nutrients.find(i => i.nutrient === 'calcium')
    expect(calcium).toMatchObject({ unit: 'mg', top_sources: ['Test skyr (100%)'] })
    expect(calcium.coverage_pct).toBeLessThan(50)
    expect(n.not_stated).toContain('vitamin_c')
    expect(n.nutrients.map(i => i.nutrient)).not.toContain('vitamin_c')
    const found = await call(c, 'search_foods', { query: 'skyr' })
    expect(found.foods.find(f => f.food_id === skyr.id)).toMatchObject({ per: '100 g', energy_kcal: 63, portions: [{ unit: `serving:${skyr.servings[0].id}`, is: 'cup (150 g)' }, { unit: expect.stringMatching(/^serving:u-/), is: 'my bowl (250 g)' }] })
    expect(found.recipes).toMatchObject([{ name: 'Skyr bowl', per_serving: { energy_kcal: 94.5 } }])
    expect(found.saved_meals).toEqual([])
    const library = await call(c, 'search_foods')
    // What was logged comes before what was only put in a recipe.
    expect(library.recent_foods.map(f => [f.name, !!f.last_logged])).toEqual([['Test skyr', true], ['Test salt', false]])
    expect((await call(c, 'search_foods', { limit: 1 })).recent_foods.map(f => f.name)).toEqual(['Test skyr'])
    // At home; the salt is used up.
    expect(library.in_pantry.map(f => f.name)).toEqual(['Test skyr'])
    expect(library.saved_meals).toMatchObject([{ name: 'Usual breakfast', energy_kcal: 189 }])
    expect(library.meals_of_the_day.map(m => m.meal_id)).toContain('breakfast')
    const m = await call(c, 'match_meal', { text: '200 g test skyr' })
    expect(m.items).toMatchObject([{ food: { food_id: skyr.id }, amount: 200, unit: 'g', portion: '200 g' }])
    expect((await call(c, 'get_food_day', { date: '2026-02-31' })).error).toMatch(/date|YYYY/i)
  })

  test('the day turns at midnight in the profile zone, whatever an older app saved', async () => {
    await food('me.update', { settings: { dayStartHour: 4 } })
    try {
      const c = await connect({ nutrition: 'view' })
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(instantAt(DAY, '23:59', ZONE))
      expect(await call(c, 'get_food_day')).toMatchObject({ date: DAY, in_progress: true })
      vi.setSystemTime(instantAt(addDays(DAY, 1), '00:01', ZONE))
      expect((await call(c, 'get_food_day')).date).toBe(addDays(DAY, 1))
    } finally {
      vi.useRealTimers()
      await food('me.update', { settings: { dayStartHour: 0 } })
    }
  })

  test('log_food saves what it previewed, once, and nothing else', async () => {
    const reader = await connect({ nutrition: 'view' })
    const c = await connect({ nutrition: 'apply' })
    const names = (await c.listTools()).tools.filter(t => !t.annotations.readOnlyHint).map(t => t.name).sort()
    expect(names).toEqual(['add_food_portion', 'correct_food', 'create_food', 'create_recipe', 'delete_food_entry', 'log_food', 'name_food', 'set_volume_weight', 'update_food_entry', 'update_recipe'])
    const date = addDays(DAY, -3)
    const day = () => call(reader, 'get_food_day', { date })
    const meal = {
      date, meal: 'dinner',
      items: [{ food_id: skyr.id, amount: 200, unit: 'g' }, { quick_entry: { name: 'Pie', energy_kcal: 400, fat_g: 20 } }]
    }
    const preview = await call(c, 'log_food', meal)
    expect(preview).toMatchObject({ saved: false, date, meal: 'Dinner', total: { energy_kcal: 526, protein_g: 22, fat_g: 20.4 } })
    expect(preview.total.incomplete).toEqual(expect.arrayContaining(['protein_g', 'carbs_g']))
    expect(preview.total.incomplete).not.toContain('fat_g')
    expect(preview.entries[1]).toMatchObject({ name: 'Pie', estimated: true })
    expect(preview.entries[0]).toEqual({ name: 'Test skyr', brand: 'Dairy Co', portion: '200 g', energy_kcal: 126, protein_g: 22, carbs_g: 8, fat_g: 0.4 })
    expect((await day()).totals).toEqual({})

    // Another amount than the one shown, or a made-up key, saves nothing.
    const more = { ...meal, items: [{ ...meal.items[0], amount: 300 }, meal.items[1]], save_key: preview.save_key }
    expect((await call(c, 'log_food', more)).error).toMatch(/saved nothing/)
    expect((await call(c, 'log_food', { ...meal, save_key: 'yes' })).error).toMatch(/saved nothing/)

    const saved = await call(c, 'log_food', { ...meal, save_key: preview.save_key })
    expect(saved).toMatchObject({ saved: true, day_totals: { energy_kcal: 526 }, day_targets: { energy_kcal: 2200 } })
    expect((await call(c, 'log_food', { ...meal, save_key: preview.save_key })).entries).toEqual(saved.entries)
    const entries = (await day()).meals.find(m => m.meal_id === 'dinner').entries
    expect(entries.map(e => e.entry_id)).toEqual(saved.entries.map(e => e.entry_id))

    const id = saved.entries[0].entry_id
    expect(await call(c, 'update_food_entry', { entry_id: id, amount: 100, meal: 'Lunch' })).toMatchObject({ meal_id: 'lunch', entry: { portion: '100 g', energy_kcal: 63 }, day_totals: { energy_kcal: 463 } })
    expect((await call(c, 'update_food_entry', { entry_id: id })).error).toMatch(/nothing to change/)
    expect((await call(c, 'update_food_entry', { entry_id: id, unit: 'serving', meal: 'lunch' })).error).toMatch(/amount with the unit/)
    expect((await call(c, 'delete_food_entry', { entry_id: id })).error).toBeTruthy()
    expect(await call(c, 'delete_food_entry', { entry_id: id, confirm: true })).toMatchObject({ deleted: true, entry: { name: 'Test skyr' }, day_totals: { energy_kcal: 400 } })
    expect((await call(c, 'delete_food_entry', { entry_id: id, confirm: true })).error).toMatch(/not found/)
  })

  test('a recipe edited after the preview is not logged, and a save keeps the day of its preview', async () => {
    const c = await connect({ nutrition: 'apply' })
    const bowl = { name: 'Edited bowl', servings: 1, cookedWeightG: null, ingredients: [{ foodId: skyr.id, amount: 100, unit: 'g' }] }
    const { recipe } = await food('recipes.create', bowl)
    const meal = { meal: 'snacks', items: [{ recipe_id: recipe.id }] }
    const first = await call(c, 'log_food', meal)
    expect(first.total.energy_kcal).toBe(63)
    await food('recipes.update', { id: recipe.id, ...bowl, ingredients: [{ foodId: skyr.id, amount: 300, unit: 'g' }] })
    expect((await call(c, 'log_food', { ...meal, save_key: first.save_key })).error).toMatch(/has changed since the preview, so nothing was saved/)

    const second = await call(c, 'log_food', meal)
    expect(second.total.energy_kcal).toBe(189)
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(instantAt(addDays(DAY, 1), '00:01', ZONE))
      const saved = await call(c, 'log_food', { ...meal, save_key: second.save_key })
      expect(saved).toMatchObject({ saved: true, date: DAY })
      expect((await call(c, 'delete_food_entry', { entry_id: saved.entries[0].entry_id, confirm: true })).deleted).toBe(true)
    } finally { vi.useRealTimers() }
  })

  test('a recipe is read, and written as it was previewed, with every guess named', async () => {
    const reader = await connect({ nutrition: 'view' })
    const c = await connect({ nutrition: 'apply' })
    expect(await call(reader, 'get_recipe', { recipe_id: bowlId })).toMatchObject({
      name: 'Skyr bowl', makes_servings: 2, ingredients: [{ food_id: skyr.id, amount: 300, unit: 'g', portion: '300 g' }], per_serving: { energy_kcal: 94.5 }, whole_recipe: { energy_kcal: 189 }
    })
    const list = async name => (await call(reader, 'search_foods', { query: name })).recipes

    const asked = { name: 'Overnight pot', makes_servings: 2, ingredients: [{ text: '200 g test skyr' }, { text: 'a pinch of unicorn dust' }, { food_id: skyr.id, amount: 1, unit: 'handful' }] }
    const open = await call(c, 'create_recipe', asked)
    expect(open).toMatchObject({ saved: false, guessed: ['"200 g test skyr" taken as Test skyr (Dairy Co), 200 g'], per_serving_without_the_unplaced: { energy_kcal: 63 } })
    expect(open.unplaced).toEqual([expect.stringMatching(/unicorn dust: no food found/), expect.stringMatching(/^Test skyr \(Dairy Co\): 1 handful: Unknown unit/)])
    expect(open).not.toHaveProperty('save_key')
    expect(open).not.toHaveProperty('per_serving')
    expect(open.ingredients[2].portions).toContainEqual({ unit: expect.stringMatching(/^serving:u-/), is: 'my bowl (250 g)' })

    const own = open.ingredients[2].portions.find(p => p.is.startsWith('my bowl')).unit
    const pot = { ...asked, ingredients: [asked.ingredients[0], { food_id: skyr.id, amount: 2, unit: own, estimated: true }] }
    const preview = await call(c, 'create_recipe', pot)
    expect(preview).toMatchObject({ saved: false, name: 'Overnight pot', per_serving: { energy_kcal: 221 }, guessed: [expect.any(String), 'Test skyr (Dairy Co), 500 g: your estimate'] })
    expect(await list('overnight')).toEqual([])
    expect((await call(c, 'create_recipe', { ...pot, makes_servings: 3, save_key: preview.save_key })).error).toMatch(/saved nothing/)
    const saved = await call(c, 'create_recipe', { ...pot, save_key: preview.save_key })
    expect(saved).toMatchObject({ saved: true, per_serving: preview.per_serving, ingredients: preview.ingredients })
    expect((await call(c, 'create_recipe', { ...pot, save_key: preview.save_key })).recipe_id).toBe(saved.recipe_id)
    expect(await list('overnight')).toHaveLength(1)

    const change = { recipe_id: saved.recipe_id, ingredients: [{ food_id: skyr.id, amount: 200, unit: 'g' }] }
    const next = await call(c, 'update_recipe', change)
    expect(next).toMatchObject({ before: { name: 'Overnight pot', per_serving: preview.per_serving }, put_in: [], taken_out: ['Test skyr (Dairy Co), 500 g'], per_serving: { energy_kcal: 63 } })
    // Edited in the app in between: the preview was of another recipe.
    await food('recipes.update', { id: saved.recipe_id, name: 'Pot', servings: 2, cookedWeightG: null, ingredients: [{ foodId: skyr.id, amount: 700, unit: 'g' }] })
    expect((await call(c, 'update_recipe', { ...change, save_key: next.save_key })).error).toMatch(/has changed since the preview, so nothing was saved: call update_recipe/)
    const again = await call(c, 'update_recipe', change)
    expect(await call(c, 'update_recipe', { ...change, save_key: again.save_key })).toMatchObject({ saved: true, recipe_id: saved.recipe_id, name: 'Pot' })

    // Another food of the same name is a change too, and a bare serving says how big it is.
    const twin = (await food('foods.create', { name: 'Test skyr', brand: 'Other Co', category: null, barcode: null, basisUnit: 'g', packageQuantity: null, nutrients: { energy: 160 }, servings: [{ label: 'tub', quantity: 200, unit: 'g' }] })).food
    const swap = await call(c, 'update_recipe', { recipe_id: saved.recipe_id, ingredients: [{ food_id: twin.id, amount: 1, unit: 'serving' }] })
    expect(swap).toMatchObject({ put_in: [expect.stringMatching(/^Test skyr \(Other Co\)/)], taken_out: ['Test skyr (Dairy Co), 200 g'], ingredients: [{ portion: '1 serving (200 g)' }] })
    expect(swap).not.toHaveProperty('notes')
    await food('recipes.update', { id: saved.recipe_id, name: 'Pot', servings: 2, cookedWeightG: 180, ingredients: [{ foodId: skyr.id, amount: 200, unit: 'g' }] })
    expect((await call(c, 'update_recipe', { recipe_id: saved.recipe_id, ingredients: [{ food_id: skyr.id, amount: 300, unit: 'g' }] })).notes).toEqual([expect.stringMatching(/cooked_weight_g is still/)])
    expect((await call(c, 'update_recipe', { recipe_id: saved.recipe_id })).error).toMatch(/nothing to change/)
    expect((await call(c, 'update_recipe', { recipe_id: crypto.randomUUID(), name: 'X' })).error).toMatch(/recipe not found/)
    expect((await call(c, 'create_recipe', { ...pot, ingredients: [{ food_id: skyr.id }] })).error).toMatch(/ingredient 1: a food needs amount and unit/)
    expect((await call(c, 'create_recipe', { ...pot, ingredients: [{ text: 'milk', amount: 1 }] })).error).toMatch(/ingredient 1: a text has its amount in it/)
  })

  test('a food is added, corrected and measured as it was previewed, and says who sees it', async () => {
    const c = await connect({ nutrition: 'apply' })
    const label = {
      name: 'Oat crunch', brand: 'Mill Co', values_for: { amount: 40, unit: 'g' },
      values: { energy_kj: 732, fat_g: 5.2, carbs_g: 25, protein_g: 4 }, portions: [{ name: '1 bowl', amount: 40, unit: 'g' }]
    }
    const preview = await call(c, 'create_food', label)
    expect(preview).toMatchObject({
      saved: false, given_for: '40 g', given: { fat_g: 5.2 }, name: 'Oat crunch', values_per: '100 g', fat_g: 13, carbs_g: 62.5, protein_g: 10, portions: '1 bowl: 40 g',
      who_sees_it: expect.stringMatching(/^Every account/), unknown: expect.arrayContaining(['fibre_g', 'sodium_mg'])
    })
    expect(preview.energy_kcal).toBeCloseTo(437.4, 0)
    for (const none of ['fibre_g', 'check', 'already_there', 'food_id', 'guessed']) expect(preview).not.toHaveProperty(none)
    const find = async q => (await call(c, 'search_foods', { query: q })).foods
    expect(await find('oat crunch')).toEqual([])
    expect((await call(c, 'create_food', { ...label, estimated: true, save_key: preview.save_key })).error).toMatch(/saved nothing/)
    const saved = await call(c, 'create_food', { ...label, save_key: preview.save_key })
    expect((await call(c, 'create_food', { ...label, save_key: preview.save_key })).food_id).toBe(saved.food_id)
    expect((await find('oat crunch')).map(f => f.food_id)).toEqual([saved.food_id])
    expect((await call(c, 'create_food', label)).already_there).toMatchObject([{ food_id: saved.food_id }])

    // kJ said to be kcal, no energy, nothing: each refused in words; a guess is named.
    expect((await call(c, 'create_food', { ...label, values: { energy_kcal: 732 } })).error).toMatch(/1830 kcal in 100 g.*kJ/)
    expect((await call(c, 'create_food', { ...label, values: { fat_g: 5 } })).error).toMatch(/Energy/)
    expect((await call(c, 'create_food', { ...label, values: { energy_kj: 700, energy_kcal: 170 } })).error).toMatch(/not both/)
    expect((await call(c, 'correct_food', { food_id: saved.food_id, values: { fat_g: 5 } })).error).toMatch(/go together/)
    expect((await call(c, 'correct_food', { food_id: saved.food_id })).error).toMatch(/nothing to change/)
    expect((await call(c, 'correct_food', { food_id: crypto.randomUUID(), name: 'X' })).error).toMatch(/not found/)
    expect((await call(c, 'create_food', { ...label, estimated: true })).guessed).toMatch(/your estimate/)

    const { recipe } = await food('recipes.create', { name: 'Crunch bowl', servings: 1, cookedWeightG: null, ingredients: [{ foodId: saved.food_id, amount: 100, unit: 'g' }] })
    const fix = { food_id: saved.food_id, brand: null, values_for: { amount: 100, unit: 'g' }, values: { energy_kcal: 450, protein_g: null, fibre_g: 8 } }
    const next = await call(c, 'correct_food', fix)
    expect(next).toMatchObject({
      food: 'Oat crunch (Mill Co)', logged_days: expect.stringMatching(/keep their numbers/),
      changes: { brand: { before: 'Mill Co', after: null }, energy_kcal: { after: 450 }, protein_g: { before: 10, after: null }, fibre_g: { before: null, after: 8 } },
      recipes_and_saved_meals: [{ recipe: 'Crunch bowl', per_serving: { energy_kcal: { before: 437, after: 450 }, fibre_g: { before: null, after: 8 } } }]
    })
    expect(Object.keys(next.changes)).toHaveLength(4)
    await food('recipes.update', { id: recipe.id, name: 'Crunch bowl', servings: 2, cookedWeightG: null, ingredients: [{ foodId: saved.food_id, amount: 100, unit: 'g' }] })
    expect((await call(c, 'correct_food', { ...fix, save_key: next.save_key })).error).toMatch(/has changed since the preview, so nothing was saved: call correct_food/)
    const salty = await food('foods.create', { name: 'Fibre flakes', brand: null, category: null, barcode: null, basisUnit: 'g', packageQuantity: null, nutrients: { energy: 300, protein: 9, fat: 1, carbohydrate: 50 }, servings: [] })
    const mix = (await food('recipes.create', { name: 'Mix', servings: 1, cookedWeightG: null, ingredients: [saved.food_id, salty.food.id].map(foodId => ({ foodId, amount: 100, unit: 'g' })) })).recipe
    const lower = (await call(c, 'correct_food', fix)).recipes_and_saved_meals.find(r => r.recipe === 'Mix')
    expect(lower).toMatchObject({ per_serving: { protein_g: { before: 19, after: 9 } }, incomplete_after: expect.arrayContaining(['protein_g', 'fibre_g']) })
    await food('recipes.remove', { id: mix.id })
    expect((await call(c, 'correct_food', { food_id: saved.food_id, name: 'Oat crunch' })).error).toMatch(/Nothing to change/)
    const again = await call(c, 'correct_food', fix)
    expect(await call(c, 'correct_food', { ...fix, save_key: again.save_key })).toMatchObject({ saved: true, food_id: saved.food_id })

    const scoop = { food_id: saved.food_id, name: 'my scoop', amount: 30, unit: 'g' }
    const portion = await call(c, 'add_food_portion', scoop)
    expect(portion).toMatchObject({ saved: false, food: 'Oat crunch', portion: 'my scoop: 30 g', energy_kcal: 135, who_sees_it: 'Only this user.' })
    expect(portion).not.toHaveProperty('unit')
    const kept = await call(c, 'add_food_portion', { ...scoop, save_key: portion.save_key })
    expect((await call(c, 'log_food', { meal: 'lunch', items: [{ food_id: saved.food_id, amount: 2, unit: kept.unit }] })).entries).toMatchObject([{ portion: '2 × my scoop (30 g)', energy_kcal: 270 }])
    expect((await call(c, 'add_food_portion', { ...scoop, amount: 35 })).replaces).toBe('my scoop: 30 g')

    const half = { food_id: saved.food_id, amount: 0.5, unit: 'cup', weighs_g: 50 }
    const weight = await call(c, 'set_volume_weight', half)
    expect(weight).toMatchObject({ said: '0.5 cup weighs 50 g', a_cup_weighs: { before: null, after: '100 g' }, 'in_0.5_cup': { energy_kcal: 225 } })
    expect((await call(c, 'set_volume_weight', { ...half, save_key: weight.save_key })).saved).toBe(true)
    expect((await call(c, 'set_volume_weight', { ...half, weighs_g: 5000 })).error).toMatch(/No food weighs that/)
  })

  test('name_food gives a food a name of the user\'s own, which finds it everywhere', async () => {
    const reader = await connect({ nutrition: 'view' })
    const c = await connect({ nutrition: 'apply' })
    const add = async (name, brand) => (await food('foods.create', { name, brand, category: null, barcode: null, basisUnit: 'g', packageQuantity: null, nutrients: { energy: 120 }, servings: [] })).food.id
    const can = await add('Pois chiches', 'Conserves Co')
    const flour = await add('Farine de pois', null)
    const find = async query => (await call(reader, 'search_foods', { query })).foods.map(f => [f.food_id, f.users_own_name])
    expect(await find('garbanzos')).toEqual([])

    const name = { food_id: can, add: ['Garbanzos', 'mac and beans'] }
    const preview = await call(c, 'name_food', name)
    expect(preview).toMatchObject({ saved: false, food: 'Pois chiches (Conserves Co)', called: { before: [], after: ['Garbanzos', 'mac and beans'] }, who_sees_it: 'Only this user.' })
    expect(preview).not.toHaveProperty('also_called_so')
    expect(await find('garbanzos')).toEqual([])
    expect((await call(c, 'name_food', { ...name, add: ['Garbanzo'], save_key: preview.save_key })).error).toMatch(/saved nothing/)
    expect((await call(c, 'name_food', { ...name, save_key: preview.save_key })).saved).toBe(true)

    // By that name, with the real one beside it.
    expect(await find('GARBANZOS')).toEqual([[can, 'Garbanzos']])
    expect((await call(reader, 'match_meal', { text: '200 g garbanzos and 100 g mac and beans' })).items).toMatchObject([
      { food: { food_id: can, name: 'Pois chiches' }, users_own_name: 'Garbanzos', amount: 200 },
      { food: { food_id: can }, users_own_name: 'Garbanzos', found_by_own_name: 'mac and beans', amount: 100 }
    ])
    const recipe = { name: 'Stew', makes_servings: 1, ingredients: [{ text: '300 g garbanzos' }] }
    expect((await call(c, 'create_recipe', recipe)).ingredients).toMatchObject([{ food_id: can, name: 'Pois chiches', users_own_name: 'Garbanzos', amount: 300 }])

    // The one they see in the app wherever the food is named, also when another of theirs found it.
    const byOther = (await call(reader, 'search_foods', { query: 'mac and beans' })).foods
    expect(byOther).toMatchObject([{ food_id: can, name: 'Pois chiches', users_own_name: 'Garbanzos', found_by_own_name: 'mac and beans' }])
    const day = '2026-08-01'
    const { entry } = await food('diary.add', { date: day, mealSlot: 'lunch', foodId: can, amount: 100, unit: 'g', sourceKind: 'search' })
    const listed = (await call(reader, 'get_food_day', { date: day })).meals.flatMap(m => m.entries)
    expect(listed).toMatchObject([{ entry_id: entry.id, name: 'Pois chiches', users_own_name: 'Garbanzos' }])
    expect((await call(reader, 'get_food_day', { date: DAY })).meals.flatMap(m => m.entries).every(e => !('users_own_name' in e))).toBe(true)
    await food('diary.remove', { id: entry.id })

    // Two foods called the same: said when naming, and wherever a line had to choose.
    const second = { food_id: flour, add: ['garbanzos'] }
    const same = await call(c, 'name_food', second)
    expect(same.also_called_so).toEqual([{ food_id: can, name: 'Pois chiches (Conserves Co)', called: 'Garbanzos' }])
    await call(c, 'name_food', { ...second, save_key: same.save_key })
    expect(new Set((await find('garbanzos')).map(([id]) => id))).toEqual(new Set([can, flour]))
    expect((await call(reader, 'match_meal', { text: '200 g garbanzos' })).items[0].also_called_so).toHaveLength(1)
    expect((await call(c, 'create_recipe', recipe)).guessed[0]).toMatch(/the user calls .* the same/)

    // What cannot be, in words; and taken away again.
    expect((await call(c, 'name_food', { food_id: can })).error).toMatch(/nothing to change/)
    expect((await call(c, 'name_food', { food_id: can, add: ['garbanzos'] })).error).toMatch(/Nothing to change/)
    expect((await call(c, 'name_food', { food_id: can, remove: ['Hummus'] })).error).toMatch(/no name "Hummus".*"Garbanzos"/)
    expect((await call(c, 'name_food', { food_id: can, add: Array.from({ length: 7 }, (_, i) => `n${i}`) })).error).toMatch(/At most 8/)
    const off = { food_id: can, remove: ['garbanzos', 'Mac and beans'] }
    const none = await call(c, 'name_food', off)
    expect(none.called.after).toEqual([])
    await call(c, 'name_food', { ...off, save_key: none.save_key })
    expect(await find('garbanzos')).toEqual([[flour, 'garbanzos']])
  })

  test('log_food says what is wrong with an item or a meal', async () => {
    const c = await connect({ nutrition: 'apply' })
    const log = (items, meal = 'lunch') => call(c, 'log_food', { meal, items })
    expect((await log([{ quick_entry: { name: 'X', energy_kcal: 1 } }], 'brunch')).error).toMatch(/no meal "brunch".*Lunch \(lunch\).*Drinks/)
    expect((await log([{ food_id: skyr.id }])).error).toMatch(/item 1: a food needs amount and unit/)
    expect((await log([{ quick_entry: { name: 'X' } }])).error).toMatch(/at least one number/)
    expect((await log([{ amount: 1, unit: 'g' }])).error).toMatch(/give one of/)
    expect((await log([{ food_id: skyr.id, amount: 1, unit: 'g' }, { food_id: skyr.id, amount: 1, unit: 'furlong' }])).error).toMatch(/Item 2: Unknown unit/)
    expect((await log([{ food_id: crypto.randomUUID(), amount: 1, unit: 'g' }])).error).toMatch(/Item 1: .*not found/)
  })

  test('what other categories cover comes only with them', async () => {
    const only = await connect({ nutrition: 'view' })
    const all = await connect({ nutrition: 'view', notes: 'view', bodyweight: 'view', workouts: 'view' })
    expect(await call(only, 'get_food_day')).not.toHaveProperty('note')
    expect((await call(all, 'get_food_day')).note).toBe('slept badly')
    const check = await call(only, 'get_food_check_in')
    expect(check).not.toHaveProperty('weight')
    expect(check).not.toHaveProperty('training')
    expect((await call(all, 'get_food_check_in')).weight).toMatchObject({ weigh_ins: expect.any(Number) })
    // the weeks of food next to the weight: each part with its own category
    const keys = async c => Object.keys((await call(c, 'get_food_and_weight', { weeks: 2 })).weeks.at(-1) ?? {})
    expect(await keys(only)).not.toContain('weigh_ins')
    expect(await keys(all)).toContain('weigh_ins')
    expect(await keys(all)).not.toContain('scale_body_fat_pct')
    // Nothing of the person, whatever the tool.
    for (const c of [only, all]) {
      const text = JSON.stringify(await Promise.all(FOOD_TOOLS.map(name => call(c, name, name === 'match_meal' ? { text: 'skyr' } : name === 'get_recipe' ? { recipe_id: bowlId } : {}))))
      expect(text).not.toMatch(/\b183\b|1990-02-03|birth|"sex"|height/i)
    }
  })
})
