// Demo data through the public API: one account with three weeks of meals, weigh-ins, measurements
// and a note, so Stats, Patterns, the check-in and "Plan it for me" have something to show.
//   npm run demo -- http://localhost:3000 [email] [password]
// The first account on a fresh instance can always sign up; elsewhere registration must be open,
// or DEMO_INVITE holds an invite code (npm run invite).
export {}

const [base = 'http://localhost:3000', email = `demo-${Date.now()}@example.test`, password = 'correct horse battery staple'] = process.argv.slice(2)

const jar = new Map<string, string>()
async function api(path: string, method = 'POST', body?: unknown) {
  const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie, origin: base }, body: body === undefined ? undefined : JSON.stringify(body) })
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(';')
    const i = pair.indexOf('=')
    jar.set(pair.slice(0, i), pair.slice(i + 1))
  }
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`)
  return res.status === 204 ? null : res.json()
}

const iso = (n: number) => {
  const d = new Date(Date.now() + n * 86_400_000)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const dow = (n: number) => new Date(Date.now() + n * 86_400_000).getDay()
const meal = (date: string, mealSlot: string, name: string, nutrients: Record<string, number>) => api('/api/v1/diary/entries', 'POST', { date, mealSlot, custom: { name, nutrients }, amount: 1, unit: 'serving', sourceKind: 'custom' })

await api('/api/v1/auth/register', 'POST', { email, password, displayName: process.env.DEMO_NAME || 'Demo', ...(process.env.DEMO_INVITE ? { invite: process.env.DEMO_INVITE } : {}) })
await api('/api/v1/me', 'PATCH', { settings: { onboarded: true, profile: { goal: 'lose', sex: 'female', birthYear: 1994, heightCm: 168, everyday: 'mixed', trainingDays: 3 } } })
await api('/api/v1/me/targets', 'PUT', { effectiveFrom: iso(-30), targets: { energy: 1900, protein: 120, carbohydrate: 200, fat: 65, fibre: 28, water: 2400 } })
for (let n = -21; n <= -1; n++) {
  const d = iso(n)
  const weekend = [0, 6].includes(dow(n))
  await meal(d, 'breakfast', 'Toast with jam', { energy: 350, protein: 8, carbohydrate: 60, fat: 8, fibre: 2, iron: 1 })
  await meal(d, 'lunch', 'Chicken rice bowl', { energy: 650, protein: 45, carbohydrate: 70, fat: 18, fibre: 4, iron: 2, calcium: 60 })
  await meal(d, 'dinner', weekend ? 'Pizza night' : 'Pasta bolognese', weekend ? { energy: 1300, protein: 50, carbohydrate: 140, fat: 55, fibre: 6, iron: 3 } : { energy: 800, protein: 35, carbohydrate: 95, fat: 25, fibre: 5, iron: 3 })
  if (n % 3 === 0) await meal(d, 'snacks', 'Greek yogurt', { energy: 150, protein: 15, carbohydrate: 6, fat: 5, calcium: 180 })
  await api('/api/v1/body-weights', 'POST', { date: d, weightKg: Math.round((68.6 + n * 0.035 + Math.sin(n) * 0.3) * 10) / 10 })
}
for (const [n, kind, value] of [[-21, 'waist', 80], [-14, 'waist', 79], [-7, 'waist', 78.2], [-1, 'waist', 77.5], [-1, 'neck', 32], [-1, 'hips', 98]] as const) await api('/api/v1/measurements', 'POST', { date: iso(n), kind, value })
await api(`/api/v1/diary/${iso(-1)}/note`, 'PUT', { text: 'Team dinner, went for the pasta.' })
console.log(`Demo account ready: ${email} / ${password} on ${base}`)
