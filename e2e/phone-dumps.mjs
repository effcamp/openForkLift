// Reads what Android prints about its screen, its notifications and its alarms (for phone.mjs).
// Text in, plain objects out; the tests are in scripts/phone-dumps.test.mjs.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decode = (s) => s.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, dec, hex, name) =>
  dec ? String.fromCodePoint(Number(dec)) : hex ? String.fromCodePoint(parseInt(hex, 16)) : (ENTITIES[name] ?? all))

/** What `uiautomator dump` sees that has words on it: { text, desc, x, y }, x and y its middle. */
export function onScreen(xml) {
  return [...xml.matchAll(/<node [^>]*>/g)].flatMap(([node]) => {
    const attr = (name) => decode(new RegExp(` ${name}="([^"]*)"`).exec(node)?.[1] ?? '')
    const box = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/.exec(attr('bounds'))?.slice(1).map(Number)
    const [text, desc] = [attr('text').trim(), attr('content-desc').trim()]
    if (!box || box[0] >= box[2] || box[1] >= box[3] || !(text || desc)) return []
    return [{ text, desc, x: Math.round((box[0] + box[2]) / 2), y: Math.round((box[1] + box[3]) / 2) }]
  })
}

/** The one to tap for `words`: the same words first, whatever the case, else the first that contains them. */
export function findWords(nodes, words) {
  const want = words.toLowerCase()
  const has = (test) => nodes.find((n) => test(n.text.toLowerCase()) || test(n.desc.toLowerCase()))
  return has((s) => s === want) ?? has((s) => s.includes(want)) ?? null
}

/** The notifications `pkg` shows, from `dumpsys notification --noredact`. */
export function notificationsOf(dump, pkg) {
  const list = /Notification List:\n([\s\S]*?)(?=\n {2}\S|$)/.exec(dump)?.[1] ?? ''
  return list.split(/(?=^ {4}NotificationRecord\()/m).filter((r) => r.includes(`: pkg=${pkg} `)).map((record) => {
    const extra = (name) => new RegExp(`^\\s+android\\.${name}=\\w+ \\((.*)\\)$`, 'm').exec(record)?.[1] ?? ''
    return {
      title: extra('title'),
      text: extra('text'),
      channel: /Notification\(channel=(\S+)/.exec(record)?.[1] ?? '',
      buttons: [...record.matchAll(/^\s+\[\d+\] "(.*)" -> PendingIntent/gm)].map((m) => m[1])
    }
  }).filter((n) => n.title || n.text) // not the wordless one that holds a group together
}

/** The alarms `pkg` has set, from `dumpsys alarm`: what for, when (the phone's clock) and whether to the minute. */
export function alarmsOf(dump, pkg) {
  const seen = new Map()
  for (const m of dump.matchAll(/ Alarm\{(\w+) [^\n]* (\S+)\}\n\s+tag=(.*)\n\s+type=\S+ origWhen=(\S+ [\d:]+)\S* window=(\S+)/g)) {
    if (m[2] === pkg) seen.set(m[1], { tag: m[3].replace(/^\*\w+\*:/, ''), at: m[4], exact: m[5] === '0' })
  }
  return [...seen.values()].sort((a, b) => a.at.localeCompare(b.at))
}
