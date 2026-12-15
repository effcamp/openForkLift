/* Password hashing and policy for the password sign-in (#118, #100). node:crypto only.
 *
 * A hash is stored as one self-describing string, PHC style:
 *
 *     $argon2id$v=19$m=19456,t=2,p=1$<salt, base64>$<key, base64>
 *
 * The parameters travel with every hash, so they can be raised later without a migration:
 * verifyPassword() reads whatever a hash says, and needsRehash() tells the caller to store a
 * fresh one after the next successful sign-in. That is also how the older scrypt hashes
 * ($scrypt$v=1$ln=15,r=8,p=1$…) move over: they still verify, and the first sign-in after the
 * update stores an argon2id one in their place.
 *
 * argon2id at m = 19 MiB, t = 2, p = 1 is OWASP's first choice for password storage (Password
 * Storage Cheat Sheet). On an i5-12400 it takes about 20 to 30 ms of one core per attempt,
 * against 60 to 80 ms and 32 MiB for the scrypt it replaces, which sat below OWASP's scrypt
 * minimum (N = 2^17, 128 MiB). Node 26's crypto.argon2() carries no stability note of its own
 * (added in 24.7.0), so there is no new dependency.
 *
 * Because every attempt costs memory and time, the number running at once is capped (SLOTS) and
 * the queue behind it is short (QUEUE): past that the caller is told to come back rather than
 * the process being walked into its memory limit by a burst of logins. Two slots at 19 MiB hold
 * less than one scrypt slot used to. */
import crypto from 'node:crypto'

// Node has argon2 only when built against OpenSSL 3.2 or later. The official binaries and the
// image are; a distro build linked to an older OpenSSL is not, and would fail every sign-in.
if (typeof crypto.argon2 !== 'function') {
  throw new Error(
    `This Node (${process.version}, OpenSSL ${process.versions.openssl}) has no crypto.argon2: run the API on an official Node 26 build.`
  )
}

export const MIN_LENGTH = 10
// Long passphrases are the point, so the cap is only there to bound the work: a 5 MiB
// "password" would be hashed in full.
export const MAX_LENGTH = 256

// memory in KiB (19 MiB), passes, lanes.
const PARAMS = { m: 19456, t: 2, p: 1 }
const KEYLEN = 32
const SALT_BYTES = 16

const SLOTS = 2
const QUEUE = 32
let running = 0
const waiting: (() => void)[] = []

interface ArgonParams {
  m: number
  t: number
  p: number
}
interface ScryptParams {
  ln: number
  r: number
  p: number
}
type Parsed =
  | { alg: 'argon2id'; params: ArgonParams; salt: Buffer; key: Buffer }
  | { alg: 'scrypt'; params: ScryptParams; salt: Buffer; key: Buffer }

export class BusyError extends Error {}

const rawArgon2 = (secret: string, salt: Buffer, { m, t, p }: ArgonParams, keylen = KEYLEN) =>
  new Promise<Buffer>((resolve, reject) =>
    crypto.argon2(
      'argon2id',
      { message: secret, nonce: salt, memory: m, passes: t, parallelism: p, tagLength: keylen },
      (err, key) => (err ? reject(err) : resolve(key))
    )
  )

// The scrypt hashes made before #100: only ever verified now, never made.
const scryptMaxmem = ({ ln, r, p }: ScryptParams) => 128 * 2 ** ln * r * p + 16 * 1024 * 1024
const rawScrypt = (secret: string, salt: Buffer, params: ScryptParams, keylen: number) =>
  new Promise<Buffer>((resolve, reject) =>
    crypto.scrypt(
      secret,
      salt,
      keylen,
      { N: 2 ** params.ln, r: params.r, p: params.p, maxmem: scryptMaxmem(params) },
      (err, key) => (err ? reject(err) : resolve(key))
    )
  )

const derive = (h: Parsed, secret: string, keylen: number) =>
  h.alg === 'scrypt' ? rawScrypt(secret, h.salt, h.params, keylen) : rawArgon2(secret, h.salt, h.params, keylen)

// Both run on the libuv pool (four threads by default), which also serves fs and dns work for
// everything else; two slots leave the rest of the server room to breathe.
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= SLOTS) {
    if (waiting.length >= QUEUE) throw new BusyError('password check queue full')
    await new Promise<void>(resolve => waiting.push(resolve))
  } else running++
  try {
    return await fn()
  } finally {
    const next = waiting.shift()
    if (next) next()
    else running--
  }
}

// NFKC, so the same passphrase typed on two keyboards (a composed "é" on one, "e" plus a
// combining accent on the other) is the same passphrase. Nothing else is changed: no trimming,
// no case folding: every character someone chose is part of the secret.
// String(v || '') as the JavaScript had it: a number or any other value is read as its text.
// oxlint-disable-next-line typescript/no-base-to-string -- profile data may hold any value
const text = (v: unknown): string => String(v || '')
const normalize = (pw: unknown) => String(pw).normalize('NFKC')
// In code points, on purpose: what a person would call characters, near enough.
// oxlint-disable-next-line typescript/no-misused-spread -- code points are what is counted
export const passwordLength = (pw: unknown): number => [...normalize(pw)].length

// PHC's base64: the standard alphabet without padding. Buffer reads it with or without.
const b64 = (buf: Buffer) => buf.toString('base64').replace(/=+$/, '')
const format = (salt: Buffer, key: Buffer) =>
  `$argon2id$v=19$m=${PARAMS.m},t=${PARAMS.t},p=${PARAMS.p}$${b64(salt)}$${b64(key)}`

export async function hashPassword(pw: unknown): Promise<string> {
  const salt = crypto.randomBytes(SALT_BYTES)
  return format(salt, await slot(() => rawArgon2(normalize(pw), salt, PARAMS)))
}

const ARGON = /^\$argon2id\$v=19\$m=(\d{1,7}),t=(\d{1,2}),p=(\d{1,2})\$([A-Za-z0-9+/]+=*)\$([A-Za-z0-9+/]+=*)$/
const SCRYPT = /^\$scrypt\$v=1\$ln=(\d{1,2}),r=(\d{1,2}),p=(\d{1,2})\$([A-Za-z0-9+/]+=*)\$([A-Za-z0-9+/]+=*)$/

// Bounds on what a stored string may ask for, so a hand-edited row cannot make one sign-in
// allocate more than 256 MiB or spin for minutes.
function parse(stored: unknown): Parsed | null {
  const s = text(stored)
  const keys = (m: RegExpExecArray) => {
    const salt = Buffer.from(m[4] ?? '', 'base64')
    const key = Buffer.from(m[5] ?? '', 'base64')
    return salt.length < 8 || key.length < 16 || key.length > 128 ? null : { salt, key }
  }
  let m
  if ((m = ARGON.exec(s))) {
    const params = { m: Number(m[1]), t: Number(m[2]), p: Number(m[3]) }
    if (params.m < 8 * 1024 || params.m > 256 * 1024 || params.t < 1 || params.t > 10 || params.p < 1 || params.p > 8)
      return null
    const k = keys(m)
    return k && { alg: 'argon2id', params, ...k }
  }
  if ((m = SCRYPT.exec(s))) {
    const params = { ln: Number(m[1]), r: Number(m[2]), p: Number(m[3]) }
    if (params.ln < 10 || params.ln > 17 || params.r < 1 || params.r > 16 || params.p < 1 || params.p > 16) return null
    if (128 * 2 ** params.ln * params.r > 256 * 1024 * 1024) return null
    const k = keys(m)
    return k && { alg: 'scrypt', params, ...k }
  }
  return null
}

// A well-formed hash of a random secret nobody knows. Signing in as a name that has no
// password runs the same work against this, so the answer takes as long either way and the
// response time does not say which names exist. Made once, outside the slots, so that a full
// queue cannot leave it a rejected promise for good.
let dummy: Promise<string> | null = null
function dummyHash(): Promise<string> {
  if (!dummy) {
    const salt = crypto.randomBytes(SALT_BYTES)
    dummy = rawArgon2(crypto.randomBytes(24).toString('base64'), salt, PARAMS).then(key => format(salt, key))
    dummy.catch(() => {
      dummy = null
    })
    return dummy
  }
  return dummy
}

/** true only when `pw` matches `stored`. A missing or malformed `stored` does the same work
 *  against the dummy hash and answers false. Until an old scrypt hash is replaced by the owner's
 *  next sign-in it takes longer to check than the argon2id dummy, so for that window the timing
 *  says that a password is set. With one owner per server that is no secret worth a second dummy. */
export async function verifyPassword(pw: unknown, stored: unknown): Promise<boolean> {
  const real = parse(stored)
  const h = real ?? parse(await dummyHash())
  // The dummy is made by format() above, so it always parses.
  if (!h) throw new Error('the dummy password hash does not parse')
  // Derived at the length the stored key has, so a hash made with another key length still verifies.
  const key = await slot(() => derive(h, normalize(pw), h.key.length))
  return !!real && crypto.timingSafeEqual(key, h.key)
}
/** Makes the dummy hash now, so the first sign-in with an unknown name is not the one that pays
 *  for it, and takes measurably longer than every later one. */
export const warmUp = async (): Promise<void> => {
  try {
    await dummyHash()
  } catch {
    /* made again on the next sign-in */
  }
}

export const needsRehash = (stored: unknown): boolean => {
  const h = parse(stored)
  return h?.alg !== 'argon2id' || h.params.m !== PARAMS.m || h.params.t !== PARAMS.t || h.params.p !== PARAMS.p
}

// How names compare for password sign-in: the same NFKC as above, then trimmed and case-folded,
// so "Ana", "ana " and "ＡＮＡ" are one name. The stored display name is never changed.
export const nameKey = (name: unknown): string => text(name).normalize('NFKC').trim().toLowerCase()

/* ------------------------------------------------------------------ e-mail ----------------
   An optional second name to sign in with. Nothing is ever sent to it — no verification, no
   reset mail; an admin's code stays the only reset — so it is only ever compared, the way a name
   is: the same fold as nameKey() (NFKC, trimmed, lower-cased). Lower-casing the local part is
   stricter than RFC 5321 allows, and what every mail provider people actually use does anyway;
   two profiles on one instance told apart only by the case of their address is not a thing
   worth supporting. The syntax check is deliberately loose — one "@", something before it, a
   dotted domain after it, no spaces or brackets — because nothing here delivers mail and a
   stricter rule would only refuse real addresses. 254 is the longest address SMTP can carry. */
export const EMAIL_MAX = 254
const EMAIL_RE =
  /^[^\s@<>()[\]\\,;:"]{1,64}@(?=.{1,253}$)[^\s@<>()[\]\\,;:"._-][^\s@<>()[\]\\,;:"]*\.[^\s@<>()[\]\\,;:".]{2,}$/u
/** The stored form of an address, or null when it is not one. */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const e = nameKey(raw)
  // oxlint-disable-next-line typescript/no-misused-spread -- the length in code points, as for a password
  if (!e || [...e].length > EMAIL_MAX || !EMAIL_RE.test(e) || e.includes('..')) return null
  return e
}
/** What the audit log and the console may say about an address: its first character and its
 *  domain's, nothing that would let someone reading the log write to it. */
export const maskEmail = (e: unknown): string => {
  const [local = '', domain = ''] = text(e).split('@')
  return (local[0] || '?') + '…@' + (domain[0] || '?') + '…'
}

/* ------------------------------------------------------------------ policy ----------------
   Length first, which is what actually matters; then a short list of the passwords every
   guessing script tries first. The list only has to hold entries of MIN_LENGTH or more — the
   rest are already too short — plus the stems people pad with digits and a "!" to get past a
   length rule. A leaked-password database would be better and is deliberately not bundled:
   it is megabytes, and an instance that locks an account after a handful of wrong guesses is
   not where the long tail of that list gets tried. */
const COMMON = new Set([
  '1234567890',
  '0987654321',
  '12345678910',
  '123456789012',
  '1234567890123',
  '11111111111',
  '1111111111',
  '0000000000',
  '9999999999',
  '1q2w3e4r5t',
  '1q2w3e4r5t6y',
  'q1w2e3r4t5',
  'qwertyuiop',
  'qwertyuiop[]',
  'asdfghjkl;',
  'asdfghjkl',
  'zxcvbnm,./',
  '1qaz2wsx3edc',
  'qazwsxedc123',
  'qwerty123456',
  'qwertz123456',
  'azerty123456',
  'password12',
  'password123',
  'password1234',
  'password12345',
  'passw0rd123',
  'iloveyou123',
  'abcdefghij',
  'abcd123456',
  'abc1234567',
  'a1b2c3d4e5',
  'aaaaaaaaaa',
  'princess123',
  'football123',
  'baseball123',
  'sunshine123',
  'superman123',
  'welcome123',
  'welcome1234',
  'letmein123',
  'trustno1234',
  'changeme123',
  'administrator',
  'opengym123',
  'opengym1234',
  'forklift123',
  'forklift1234',
  'qwerty1234567',
  '123qweasdzxc',
  'zaq12wsxcde3',
  '1q2w3e4r5t6y7u',
  'q1w2e3r4t5y6',
  '123123123123',
  '1234512345',
  '123456123456',
  'monkey12345',
  'dragon12345',
  'master12345',
  'shadow12345',
  'michael123',
  'jennifer123',
  'computer123',
  'starwars123',
  'whatever123',
  'freedom1234',
  'pokemon1234',
  'liverpool123',
  'chelsea1234',
  'arsenal1234',
  'barcelona123',
  'realmadrid123',
  'juventus123',
  'hallo12345',
  'passwort123',
  'passwort1234',
  'motdepasse123',
  'contrasena123',
  'contraseña123',
  'senha123456',
  'parola12345',
  'haslo123456',
  'wachtwoord123',
  'salasana123',
  'gymgymgym1'
])
const STEMS = new Set([
  'password',
  'passwort',
  'passw0rd',
  'motdepasse',
  'contrasena',
  'contraseña',
  'senha',
  'parola',
  'haslo',
  'wachtwoord',
  'salasana',
  'qwerty',
  'qwertz',
  'azerty',
  'qwertyuiop',
  'asdfgh',
  'letmein',
  'welcome',
  'iloveyou',
  'admin',
  'administrator',
  'changeme',
  'opengym',
  'forklift',
  'gym',
  'workout',
  'fitness',
  'dragon',
  'monkey',
  'football',
  'baseball',
  'sunshine',
  'princess',
  'superman',
  'batman',
  'master',
  'shadow',
  'trustno',
  'abc',
  'abcdef',
  'secret',
  'login'
])

/** Why a password may not be used, as a short code the client translates — or null. `name` is
 *  the profile name it will sign in with: that name plus a few digits is not a password. */
export function passwordProblem(pw: unknown, name: unknown): string | null {
  if (typeof pw !== 'string') return 'too-short'
  const len = passwordLength(pw)
  if (len < MIN_LENGTH) return 'too-short'
  if (len > MAX_LENGTH) return 'too-long'
  const low = normalize(pw).toLowerCase()
  if (new Set(low).size <= 2) return 'too-common' // "aaaaaaaaaa", "abababababab"
  if (COMMON.has(low)) return 'too-common'
  // Letters of any script count as the stem; what a length rule gets padded with does not.
  const stem = low.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '')
  if (STEMS.has(stem)) return 'too-common' // "Password123!", "qwerty.2024"
  const n = nameKey(name)
  if (n.length >= 3 && stem === n) return 'too-common' // "ana.2024.2024"
  return null
}
