/* Problem reports sent from the app (docs/PROBLEM_REPORTS.md, issue #271).
 *
 * A report is kept in DATA_DIR/reports: <id>.json and, with a screenshot, the picture beside it. With
 * REPORTS_GITHUB_TOKEN set (report-filing.ts) each one becomes an issue of REPORTS_GITHUB_REPO; what
 * GitHub refuses or misses stays and is tried again later. Without it, whoever works on a report reads
 * it with a scoped token that holds `reports` (trpc/token-reports.ts, the MCP server's problem report
 * tools) and closes it with a line on what became of it. */
import fs from 'node:fs'
import path from 'node:path'
import { atomicWrite } from './durable.ts'
import { HttpError } from './http-error.ts'
import { FilingError, type FileReport, type ReportsProblem } from './report-filing.ts'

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
export interface Saved extends Omit<ReportInput, 'screenshot'> {
  receivedAt: number
  server: string
  /** The picture's file name in the folder. */
  picture?: string
  closed?: { at: number; note: string }
  /** How often filing it was started: a second try first looks for the issue the first one made. */
  tries?: number
  issue?: { url: string; at: number }
}

const HOUR = 3600_000
const DAY = 24 * HOUR
const KEEP_DAYS = 90 // a closed or filed one
const MAX_KEPT = 300
const MAX_PER_HOUR = 30
const MAX_PICTURE = 3 * 1024 * 1024
const RETRY = [60_000, 5 * 60_000, 30 * 60_000, HOUR]
const ID = /^[a-z0-9-]{8,64}$/
const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const
type Kind = keyof typeof MIME

/** The picture's kind by its first bytes, or null. */
function pictureKind(b: Buffer): Kind | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg'
  if (b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png'
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp'
  return null
}

export function createReports({
  dir,
  version,
  fileReport = null,
  now = Date.now,
  log = m => console.log(m)
}: {
  dir: string
  version: string
  /** Makes the issue of a report (report-filing.ts); null when filing is not set up. */
  fileReport?: FileReport | null
  now?: () => number
  log?: (message: string) => void
}) {
  const file = (name: string) => path.join(dir, name)
  const recent: number[] = []
  let problem: ReportsProblem | null = null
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
  /** The report `id` names, which comes from outside: never a path. */
  function find(id: string): Saved {
    const r = ID.test(id) ? read(id) : null
    if (!r) throw new HttpError(404, 'no report has that id', { code: 'not-found' })
    return r
  }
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
  const doneAt = (r: Saved) => r.closed?.at ?? r.issue?.at
  // A closed or filed report goes after KEEP_DAYS. Another stays, until there are far too many.
  function prune() {
    const kept = all()
    const old = kept.filter(r => (doneAt(r) ?? Infinity) < now() - KEEP_DAYS * DAY)
    old.forEach(remove)
    const left = kept.filter(r => !old.includes(r))
    const order = [...left.filter(doneAt), ...left.filter(r => !doneAt(r))]
    order.slice(0, Math.max(0, left.length - MAX_KEPT)).forEach(remove)
  }
  const summary = (r: Saved) => ({
    id: r.id,
    when: r.when,
    route: r.route,
    note: r.note ?? null,
    app: r.info.App ?? null,
    screenshot: !!r.picture,
    closed: r.closed?.note ?? null,
    issue: r.issue?.url ?? null
  })
  const waiting = () => all().filter(r => !r.issue && !r.closed)

  async function fileAll(make: FileReport) {
    try {
      for (const r of waiting()) {
        const tries = r.tries ?? 0
        write({ ...r, tries: tries + 1 })
        const url = await make(r, r.picture ? file(r.picture) : null, tries > 0)
        // Read again: it may have been closed meanwhile.
        write({ ...(read(r.id) ?? r), issue: { url, at: now() } })
        log(`gym-api: filed a problem report: ${url}`)
      }
      problem = null
      failures = 0
      nextTry = 0
    } catch (e) {
      problem = e instanceof FilingError ? e.problem : 'unreachable'
      nextTry = now() + (RETRY[Math.min(failures, RETRY.length - 1)] ?? HOUR)
      failures++
      log(`gym-api: problem reports wait: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  /** Files what waits, one run at a time; a report that comes in meanwhile gets a run after it. */
  function fileWaiting(): void {
    if (!fileReport) return
    if (running) {
      again = true
      return
    }
    running = (async () => {
      do {
        again = false
        await fileAll(fileReport)
      } while (again)
    })().finally(() => {
      running = null
    })
  }

  return {
    /** Keeps a report. Sent again (its answer was lost), it changes nothing. */
    receive(input: ReportInput): { ok: true } {
      if (!ID.test(input.id)) throw new HttpError(400, 'bad report id')
      if (read(input.id)) return { ok: true }
      while (recent[0] !== undefined && recent[0] < now() - HOUR) recent.shift()
      if (recent.length >= MAX_PER_HOUR) throw new HttpError(429, 'too many reports, try again later')
      const { screenshot, ...rest } = input
      const r: Saved = { ...rest, receivedAt: now(), server: version }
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
      fileWaiting()
      return { ok: true }
    },
    /** How many wait to be filed, and why when GitHub did not take them. */
    status: (): { waiting: number; problem: ReportsProblem | null } => ({ waiting: waiting().length, problem }),
    /** At the start and every few minutes: files what waits, unless the last failure was just now. */
    tick(): void {
      if (now() >= nextTry) fileWaiting()
    },
    /** For the tests. */
    settled: async (): Promise<void> => {
      await running
    },
    /** The open reports, or the closed ones, newest first. */
    list: (closed: boolean) =>
      all()
        .filter(r => !!r.closed === closed)
        .reverse()
        .map(summary),
    /** One report in full, its picture as base64. */
    get(id: string) {
      const r = find(id)
      let screenshot: { mimeType: string; data: string } | null = null
      if (r.picture && fs.existsSync(file(r.picture))) {
        const kind = path.extname(r.picture).slice(1) as Kind
        screenshot = { mimeType: MIME[kind], data: fs.readFileSync(file(r.picture)).toString('base64') }
      }
      return { ...summary(r), info: r.info, server: r.server, trail: r.trail, screenshot }
    },
    /** Closes a report; closed again, the new line replaces the old one. */
    close(id: string, note: string): { ok: true } {
      const r = find(id)
      write({ ...r, closed: { at: now(), note } })
      return { ok: true }
    }
  }
}
