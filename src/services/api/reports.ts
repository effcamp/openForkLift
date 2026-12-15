/* Problem reports sent from the app (docs/PROBLEM_REPORTS.md, issue #271).
 *
 * A report is kept in DATA_DIR/reports: <id>.json and, with a screenshot, the picture beside it. When
 * REPORTS_GITHUB_REPO and REPORTS_GITHUB_TOKEN are set the server files each one as an issue of that
 * repository, so the token never leaves the server. The repository has to be private: a report can
 * show what somebody weighs or eats, and nothing is filed in a public one.
 *
 * What GitHub refuses or misses stays and is tried again later. */
import fs from 'node:fs'
import path from 'node:path'
import { atomicWrite } from './durable.ts'
import { HttpError } from './http-error.ts'

export interface ReportInput {
  id: string
  at: number
  /** The device's own clock, as text. */
  when: string
  note?: string | undefined
  route: string
  info: Record<string, string>
  trail: string[]
  screenshot?: { data: string } | undefined
}
interface Saved extends Omit<ReportInput, 'screenshot'> {
  receivedAt: number
  server: string
  /** The picture's file name in the folder. */
  picture?: string
  /** How often filing it was started: a second try first looks for the issue the first one made. */
  tries: number
  issue?: { url: string; at: number }
}
/** Why reports wait: no repository set, it is public, GitHub refused the token, or GitHub did not answer. */
export type ReportsProblem = 'not-set-up' | 'public' | 'refused' | 'unreachable'

const HOUR = 3600_000
const DAY = 24 * HOUR
const KEEP_DAYS = 90 // a filed one
const MAX_KEPT = 300
const MAX_PER_HOUR = 30
const MAX_PICTURE = 3 * 1024 * 1024
const RETRY = [60_000, 5 * 60_000, 30 * 60_000, HOUR]
const ID = /^[a-z0-9-]{8,64}$/
const LABEL = 'report'
const MAX_TRAIL = 30_000 // characters; an issue takes 65,536 in all

const errMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** The picture's kind by its first bytes, or null. */
function pictureKind(b: Buffer): 'jpg' | 'png' | 'webp' | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg'
  if (b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png'
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp'
  return null
}

/* ---------- the issue's text ---------- */

// Text from the app inside a code block: the fence is longer than any run of backticks in it.
function fenced(text: string): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map(r => r.length))
  const fence = '`'.repeat(longest + 1)
  return `${fence}text\n${text}\n${fence}`
}
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim()
const cut = (s: string, n: number): string => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s)
/** The hidden line an issue is found again by. */
const marker = (id: string): string => `<!-- forklift-report:${id} -->`

export function issueTitle(r: Pick<ReportInput, 'note' | 'route'>): string {
  const note = oneLine(r.note ?? '')
  return note ? cut(note, 90) : `Problem on ${cut(r.route, 60)}`
}
export function issueBody(r: Omit<Saved, 'tries' | 'picture'>, pictureUrl: string | null): string {
  const facts = {
    Screen: r.route,
    When: r.when,
    ...Object.fromEntries(Object.entries(r.info).slice(0, 40)),
    Server: r.server
  }
  const width = Math.max(...Object.keys(facts).map(k => k.length))
  const note = r.note?.trim()
  // The newest steps, as many as fit.
  let trail = r.trail.map(oneLine).join('\n')
  if (trail.length > MAX_TRAIL) trail = '…' + trail.slice(-MAX_TRAIL)
  return [
    marker(r.id),
    ...(note ? [fenced(note)] : ['No note was written.']),
    ...(pictureUrl ? [`![The screen](${pictureUrl})`] : []),
    fenced(
      Object.entries(facts)
        .map(([k, v]) => `${k.padEnd(width)}  ${oneLine(v)}`)
        .join('\n')
    ),
    `<details open><summary>What happened before it, oldest first</summary>\n\n${fenced(trail || '(nothing recorded)')}\n\n</details>`,
    'Sent from the app. This repository is private: put nothing from here into a public issue or commit as it is.'
  ].join('\n\n')
}

/* ---------- GitHub ---------- */

class FilingError extends Error {
  problem: ReportsProblem
  constructor(problem: ReportsProblem, message: string) {
    super(message)
    this.problem = problem
  }
}
type Fetch = (url: string, init: RequestInit) => Promise<Response>

function github(repo: string, token: string, fetchImpl: Fetch) {
  return async (method: string, route: string, body?: unknown): Promise<{ status: number; data: unknown }> => {
    let r: Response
    try {
      r = await fetchImpl(`https://api.github.com/repos/${repo}${route}`, {
        method,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'User-Agent': 'ForkLift',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(body ? { 'Content-Type': 'application/json' } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(30_000)
      })
    } catch (e) {
      throw new FilingError('unreachable', `GitHub did not answer: ${errMessage(e)}`)
    }
    const data: unknown = await r.json().catch(() => null)
    if (r.status >= 500 || r.status === 429)
      throw new FilingError('unreachable', `GitHub answered ${r.status} to ${method} ${route || '/'}`)
    return { status: r.status, data }
  }
}
const field = (v: unknown, k: string): unknown =>
  v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined

/* ---------- the store ---------- */

export function createReports({
  dir,
  repo,
  token,
  version,
  fetchImpl = fetch,
  now = Date.now,
  log = m => console.log(m)
}: {
  dir: string
  repo?: string | undefined
  token?: string | undefined
  version: string
  fetchImpl?: Fetch
  now?: () => number
  log?: (message: string) => void
}) {
  const file = (name: string) => path.join(dir, name)
  const recent: number[] = []
  let problem: ReportsProblem | null = repo && token ? null : 'not-set-up'
  let failures = 0
  let nextTry = 0
  let running: Promise<void> | null = null
  let again = false

  function read(id: string): Saved | null {
    try {
      return JSON.parse(fs.readFileSync(file(id + '.json'), 'utf8')) as Saved
    } catch {
      return null
    }
  }
  const write = (r: Saved) => atomicWrite(file(r.id + '.json'), JSON.stringify(r), 0o600)
  function all(): Saved[] {
    let names: string[]
    try {
      names = fs.readdirSync(dir)
    } catch {
      return [] // none sent yet
    }
    return names
      .filter(n => n.endsWith('.json'))
      .map(n => read(n.slice(0, -5)))
      .filter(r => r !== null)
      .sort((a, b) => a.receivedAt - b.receivedAt)
  }
  function remove(r: Saved) {
    for (const name of [r.id + '.json', ...(r.picture ? [r.picture] : [])]) fs.rmSync(file(name), { force: true })
  }
  // A filed report goes after KEEP_DAYS. One that waits stays, until there are far too many.
  function prune() {
    const kept = all()
    const old = kept.filter(r => r.issue && r.issue.at < now() - KEEP_DAYS * DAY)
    old.forEach(remove)
    const left = kept.filter(r => !old.includes(r))
    const order = [...left.filter(r => r.issue), ...left.filter(r => !r.issue)]
    order.slice(0, Math.max(0, left.length - MAX_KEPT)).forEach(remove)
  }

  async function fileOne(r: Saved, call: ReturnType<typeof github>, branch: string) {
    const retry = r.tries > 0
    r.tries++
    write(r)
    if (retry) {
      // The last try may have made the issue and lost the answer.
      const { status, data } = await call('GET', `/issues?state=all&labels=${LABEL}&per_page=100`)
      const made = status === 200 && Array.isArray(data) ? data : []
      const hit = made.find(i => String(field(i, 'body') ?? '').includes(marker(r.id)))
      if (hit) {
        r.issue = { url: String(field(hit, 'html_url')), at: now() }
        write(r)
        return
      }
    }
    let pictureUrl: string | null = null
    if (r.picture && fs.existsSync(file(r.picture))) {
      // An issue cannot be given a picture over the API, so it goes into the repository and is linked.
      const at = `/contents/reports/${r.picture}`
      const { status } = await call('PUT', at, {
        message: `Screenshot of report ${r.id}`,
        content: fs.readFileSync(file(r.picture)).toString('base64')
      })
      // 422: it is there already, from a try that got no further.
      if (status !== 200 && status !== 201 && status !== 422)
        throw new FilingError('refused', `GitHub answered ${status} to the screenshot (Contents: read and write)`)
      pictureUrl = `https://github.com/${repo}/blob/${branch}/reports/${r.picture}?raw=true`
    }
    const { status, data } = await call('POST', '/issues', {
      title: issueTitle(r),
      body: issueBody(r, pictureUrl),
      labels: [LABEL]
    })
    const url = field(data, 'html_url')
    if (status !== 201 || typeof url !== 'string')
      throw new FilingError('refused', `GitHub answered ${status} to the issue (Issues: read and write)`)
    r.issue = { url, at: now() }
    write(r)
    log(`gym-api: filed a problem report: ${url}`)
  }

  async function fileAll() {
    if (!repo || !token) return
    const waiting = all().filter(r => !r.issue)
    if (!waiting.length) return
    try {
      const call = github(repo, token, fetchImpl)
      // Asked every time: a repository can be made public later.
      const { status, data } = await call('GET', '')
      if (status !== 200) throw new FilingError('refused', `GitHub answered ${status} for ${repo}`)
      if (field(data, 'private') !== true)
        throw new FilingError('public', `${repo} is public: reports are only filed in a private repository`)
      for (const r of waiting) await fileOne(r, call, String(field(data, 'default_branch') ?? 'main'))
      problem = null
      failures = 0
      nextTry = 0
    } catch (e) {
      problem = e instanceof FilingError ? e.problem : 'unreachable'
      nextTry = now() + (RETRY[Math.min(failures, RETRY.length - 1)] ?? HOUR)
      failures++
      log(`gym-api: problem reports wait: ${errMessage(e)}`)
    }
  }
  /** Files what waits, one run at a time; a report that comes in meanwhile gets a run after it. */
  function fileWaiting(): Promise<void> {
    if (running) {
      again = true
      return running
    }
    running = (async () => {
      do {
        again = false
        await fileAll()
      } while (again)
    })().finally(() => {
      running = null
    })
    return running
  }

  return {
    /** Keeps a report. Sent again (its answer was lost), it changes nothing. */
    receive(input: ReportInput): { ok: true } {
      if (!ID.test(input.id)) throw new HttpError(400, 'bad report id')
      if (read(input.id)) return { ok: true }
      while (recent[0] !== undefined && recent[0] < now() - HOUR) recent.shift()
      if (recent.length >= MAX_PER_HOUR) throw new HttpError(429, 'too many reports, try again later')
      const { screenshot, ...rest } = input
      const r: Saved = { ...rest, receivedAt: now(), server: version, tries: 0 }
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
      if (screenshot) {
        const bytes = Buffer.from(screenshot.data, 'base64')
        const kind = pictureKind(bytes)
        if (!kind) throw new HttpError(400, 'the screenshot is not a picture')
        if (bytes.length > MAX_PICTURE) throw new HttpError(413, 'the screenshot is too large')
        r.picture = `${input.id}.${kind}`
        fs.writeFileSync(file(r.picture), bytes, { mode: 0o600 })
      }
      write(r)
      recent.push(now())
      prune()
      void fileWaiting()
      return { ok: true }
    },
    /** What Settings shows: whether reports are filed, and how many wait on the server. */
    status(): { waiting: number; problem: ReportsProblem | null } {
      return { waiting: all().filter(r => !r.issue).length, problem }
    },
    /** Every few minutes and at the start: files what waits, unless the last failure was just now. */
    async tick(): Promise<void> {
      if (now() >= nextTry) await fileWaiting()
    },
    /** For the tests. */
    settled: async (): Promise<void> => {
      await running
    }
  }
}
