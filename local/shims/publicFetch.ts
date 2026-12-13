// src/server/publicFetch.ts for the on-phone build. On a server this guards the home network from
// a pasted link; on the phone the request is the phone's own, like any link opened in a browser,
// and the web view only lets it through when the other site allows it (CORS).
import { HttpError } from '@/server/http'

export function isPrivateAddress(): boolean {
  return false
}

export async function fetchPublicText(raw: string, { maxBytes = 2_000_000, timeoutMs = 10_000 } = {}): Promise<{ url: string; text: string }> {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new HttpError(400, 'bad_url', 'That is not a web address')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new HttpError(400, 'bad_url', 'Only http and https links are fetched')
  let res: Response
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), credentials: 'omit' })
  } catch {
    throw new HttpError(502, 'fetch_failed', 'Could not reach that page from the phone. Paste the ingredient list instead.')
  }
  if (!res.ok) throw new HttpError(502, 'fetch_failed', `The page answered ${res.status}`)
  const text = await res.text()
  if (text.length > maxBytes) throw new HttpError(502, 'fetch_failed', 'That page is too large')
  return { url: res.url || url.toString(), text }
}
