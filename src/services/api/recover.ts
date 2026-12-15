#!/usr/bin/env node
/* A new password for the owner who forgot it, set from the server itself.
 *
 *   docker compose exec api node recover.js   (recover.ts, through recover.js)
 *
 * Asks for the new password twice (not echoed) and hands it to the running server over its
 * admin socket (admin-socket.ts): the server keeps its data in memory and would overwrite any
 * change made to its database behind its back. Run it where the server runs, as the same user (in the
 * Docker image, `docker compose exec api` does exactly that). Setting it signs the profile out
 * everywhere: every browser and phone signs in again with the new password.
 *
 * Without a terminal (a script), the password is read from the first line of stdin.
 */
import readline from 'node:readline'
import { orExit } from '@forklift/env'
import { askAdminSocket, socketPath } from './admin-socket.ts'
import { readSocketConfig } from './config.ts'

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log('usage: node recover.js     (asks for the new password)')
  process.exit(0)
}

const config = orExit(() => readSocketConfig())

function ask(prompt: string): Promise<string> {
  return new Promise(resolve => {
    const tty = process.stdin.isTTY
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: tty })
    if (tty) {
      // Nothing typed is shown: only the prompt is written.
      // An undocumented hook of readline's: what it echoes goes through it.
      ;(rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = s => {
        if (s.includes(prompt)) process.stdout.write(prompt)
      }
    }
    rl.question(prompt, a => {
      rl.close()
      if (tty) process.stdout.write('\n')
      resolve(a)
    })
  })
}

let pw: string
if (process.stdin.isTTY) {
  pw = await ask('New password: ')
  const again = await ask('Same password again: ')
  if (pw !== again) {
    console.error('The two did not match. Nothing changed.')
    process.exit(1)
  }
} else {
  pw = (await ask('')).replace(/\r$/, '')
}

try {
  const r = await askAdminSocket(config, { cmd: 'password', password: pw })
  if (r.ok) {
    console.log(
      `New password set for "${String(r.name)}". Every browser and phone has been signed out; sign in with the new password.`
    )
    process.exit(0)
  }
  console.error(typeof r.error === 'string' && r.error ? r.error : 'the server did not set it')
  process.exit(1)
} catch (e) {
  const code = e && typeof e === 'object' && 'code' in e ? e.code : undefined
  if (code === 'ENOENT' || code === 'ECONNREFUSED') {
    console.error(
      `The ForkLift server is not running here (no ${socketPath(config)}). Start it first (docker compose up -d), then run this again inside it.`
    )
  } else {
    console.error('Could not ask the server:', e instanceof Error ? e.message : e)
  }
  process.exit(1)
}
