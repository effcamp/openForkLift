/* A problem report as a GitHub issue (reports.ts keeps them, docs/PROBLEM_REPORTS.md).
 *
 * The repository is public, so everything here is published. The app already leaves out what was typed,
 * addresses and tokens (the client's lib/trail.ts); cleaner() does it once more on this side, where the
 * server's own addresses are known. The screenshot is the person's choice and goes as it is.
 *
 * GitHub's API cannot attach a picture to an issue, so it is committed to a branch of its own. */
import fs from 'node:fs'
import path from 'node:path'
import type { Saved } from './reports.ts'

/** Why reports wait: GitHub refused the token, or did not answer. */
export type ReportsProblem = 'refused' | 'unreachable'
export class FilingError extends Error {
  problem: ReportsProblem
  constructor(problem: ReportsProblem, message: string) {
    super(message)
    this.problem = problem
  }
}
/** Makes the issue and answers its address. `retry`: an earlier try may have made it already. */
export type FileReport = (r: Saved, picture: string | null, retry: boolean) => Promise<string>
type Fetch = (url: string, init: RequestInit) => Promise<Response>

export const LABEL = 'problem-report'
export const PICTURES = 'report-pictures'
const MAX_TRAIL = 30_000 // characters; an issue takes 65,536 in all

/* ---------- what must not be published ---------- */

const SECRETS = /\b(ogt|oat|ort|gh[a-z]|github_pat)_[\w-]+|\bBearer\s+\S+|\beyJ[\w-]+\.[\w.-]+/gi
/** Takes tokens and this server's own addresses out of a text; `all` also every other address, IP and
 *  long random id, for the parts nobody wrote by hand. */
export function cleaner(own: readonly (string | undefined)[]): (text: string, all?: boolean) => string {
  const hosts = own.flatMap(a => (a && URL.canParse(a) ? [new URL(a).hostname] : [])).filter(h => h !== 'localhost')
  return (text, all = true) => {
    let s = text.replace(SECRETS, '<token>')
    for (const h of hosts) s = s.replace(new RegExp(h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '<server>')
    if (!all) return s
    return s
      .replace(/\b(https?|wss?):\/\/[^\s/"')]+/gi, '<server>')
      .replace(/(?<!Chrome\/)(?<![\d.])\d{1,3}(\.\d{1,3}){3}(?![\d.])/g, '<ip>')
      .replace(/[\w-]{24,}/g, m => (/\d/.test(m) ? '<id>' : m))
  }
}
type Clean = ReturnType<typeof cleaner>

/* ---------- the issue's text ---------- */

// Text from the app inside a code block: the fence is longer than any run of backticks in it, so it
// mentions nobody and links nothing.
function fenced(text: string): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map(r => r.length))
  const fence = '`'.repeat(longest + 1)
  return `${fence}text\n${text}\n${fence}`
}
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim()
const cut = (s: string, n: number): string => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s)
/** The hidden line an issue is found again by. */
const marker = (id: string): string => `<!-- forklift-report:${id} -->`

export function issueTitle(r: Pick<Saved, 'note' | 'route'>, clean: Clean): string {
  const note = oneLine(clean(r.note ?? '', false))
  return note ? cut(note, 90) : `Problem on ${cut(clean(r.route), 60)}`
}
export function issueBody(r: Saved, pictureUrl: string | null, clean: Clean): string {
  const facts = {
    Screen: r.route,
    When: r.when,
    ...Object.fromEntries(Object.entries(r.info).slice(0, 40)),
    Server: r.server
  }
  const width = Math.max(...Object.keys(facts).map(k => k.length))
  const note = clean(r.note ?? '', false).trim()
  // The newest steps, as many as fit.
  let trail = r.trail.map(l => clean(oneLine(l))).join('\n')
  if (trail.length > MAX_TRAIL) trail = '…' + trail.slice(-MAX_TRAIL)
  return [
    marker(r.id),
    note ? fenced(note) : 'No note was written.',
    ...(pictureUrl ? [`![The screen](${pictureUrl})`] : []),
    fenced(
      Object.entries(facts)
        .map(([k, v]) => `${k.padEnd(width)}  ${clean(oneLine(v))}`)
        .join('\n')
    ),
    `<details open><summary>What happened before it, oldest first</summary>\n\n${fenced(trail || '(nothing recorded)')}\n\n</details>`,
    'Reported from inside the app (docs/PROBLEM_REPORTS.md).'
  ].join('\n\n')
}

/* ---------- GitHub ---------- */

const textField = (v: unknown, k: string): string => {
  const x = v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined
  return typeof x === 'string' ? x : ''
}

export function createFiling({
  repo,
  token,
  clean,
  fetchImpl = fetch
}: {
  repo: string
  token: string
  clean: Clean
  fetchImpl?: Fetch
}): FileReport {
  async function call(method: string, route: string, body?: unknown): Promise<{ status: number; data: unknown }> {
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
      throw new FilingError('unreachable', `GitHub did not answer: ${e instanceof Error ? e.message : String(e)}`)
    }
    const data: unknown = await r.json().catch(() => null)
    if (r.status >= 500 || r.status === 429)
      throw new FilingError('unreachable', `GitHub answered ${r.status} to ${method} ${route}`)
    return { status: r.status, data }
  }
  /** A call that has to make something: its `field`. */
  async function make(route: string, body: unknown, field: string, needs: string): Promise<string> {
    const { status, data } = await call('POST', route, body)
    const made = textField(data, field)
    if (status !== 201 || !made)
      throw new FilingError('refused', `GitHub answered ${status} to POST ${route} (the token needs ${needs})`)
    return made
  }

  // The branch starts empty, with none of the code in its history.
  async function makeBranch() {
    const needs = 'Contents: read and write'
    const readme = 'Pictures of the problem reports (docs/PROBLEM_REPORTS.md on main).\n'
    const tree = await make(
      '/git/trees',
      { tree: [{ path: 'README.md', mode: '100644', type: 'blob', content: readme }] },
      'sha',
      needs
    )
    const commit = await make(
      '/git/commits',
      { message: 'Pictures of problem reports', tree, parents: [] },
      'sha',
      needs
    )
    await make('/git/refs', { ref: `refs/heads/${PICTURES}`, sha: commit }, 'ref', needs)
  }
  async function putPicture(file: string): Promise<string> {
    const name = path.basename(file)
    const put = () =>
      call('PUT', `/contents/${name}`, {
        message: `Picture of report ${name}`,
        content: fs.readFileSync(file).toString('base64'),
        branch: PICTURES
      })
    let { status } = await put()
    if (status === 404 && (await call('GET', `/git/ref/heads/${PICTURES}`)).status === 404) {
      await makeBranch()
      ;({ status } = await put())
    }
    // 422: it is there already, from a try that got no further.
    if (status !== 200 && status !== 201 && status !== 422)
      throw new FilingError(
        'refused',
        `GitHub answered ${status} to the picture (the token needs Contents: read and write)`
      )
    return `https://github.com/${repo}/blob/${PICTURES}/${name}?raw=true`
  }

  return async (r, picture, retry) => {
    if (retry) {
      // The last try may have made the issue and lost the answer.
      const { status, data } = await call('GET', `/issues?state=all&labels=${LABEL}&per_page=100`)
      const made: unknown[] = status === 200 && Array.isArray(data) ? data : []
      const hit = made.find(i => textField(i, 'body').includes(marker(r.id)))
      if (hit) return textField(hit, 'html_url')
    }
    const pictureUrl = picture && fs.existsSync(picture) ? await putPicture(picture) : null
    return make(
      '/issues',
      { title: issueTitle(r, clean), body: issueBody(r, pictureUrl, clean), labels: [LABEL] },
      'html_url',
      'Issues: read and write'
    )
  }
}
