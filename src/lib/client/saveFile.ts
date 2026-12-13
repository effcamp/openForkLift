// Saving a file the app made (an export, a backup). In a browser that is a download; inside the
// Android app the file goes to the share sheet (the OnFiles plugin), because a web view has no
// downloads of its own.
import { ApiError } from './api'
import { callNative, hasPlugin } from './native'
import { apiFetch } from './transport'

function base64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

/** GET one of the app's own addresses and hand the answer over as a file. */
export async function saveFromApi(path: string, fallbackName: string): Promise<void> {
  const res = await apiFetch(path, { credentials: 'same-origin' })
  if (!res.ok) throw new ApiError(res.status, 'http_' + res.status, res.statusText)
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName
  const mime = (res.headers.get('content-type') ?? 'application/octet-stream').split(';')[0]
  const blob = await res.blob()
  if (hasPlugin('OnFiles')) {
    await callNative('OnFiles', 'save', { name, mime, data: base64(new Uint8Array(await blob.arrayBuffer())) })
    return
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
