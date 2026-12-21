// node --test scripts/
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import net from 'node:net'
import test from 'node:test'
import { ask, endMarked, hold, MARK, marked, whenFree } from './phone-lock.mjs'

const options = { skip: process.platform !== 'linux' && 'needs /proc and abstract sockets' }
let n = 0
const freshName = () => `forklift-phone-test-${process.pid}-${n++}`

/** A process that holds the lock and answers with its own pid, as a session's does. */
async function holder(name) {
  const code = `import { hold } from ${JSON.stringify(new URL('./phone-lock.mjs', import.meta.url).href)}
    const lock = await hold(${JSON.stringify(name)}, () => ({ pid: process.pid }))
    console.log(lock ? 'held' : 'taken')`
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] })
  const [said] = await once(child.stdout, 'data')
  return { child, said: String(said).trim() }
}
const sleeper = (session) => spawn('sleep', ['60'], { stdio: 'ignore', env: { ...process.env, ...(session && { [MARK]: session }) } })

void test('one at a time; the second is told who, and gets it when the first lets go', options, async () => {
  const name = freshName()
  assert.equal(await ask(name, { cmd: 'info' }), null)
  const first = await hold(name, (request) => ({ worktree: 'a', heard: request.cmd }))
  assert.ok(first)
  assert.equal(await hold(name, () => ({})), null)
  assert.deepEqual(await ask(name, { cmd: 'info' }), { worktree: 'a', heard: 'info' })
  const waited = whenFree(name)
  await ask(name, { cmd: 'info' })
  assert.equal(await Promise.race([waited, Promise.resolve('still waiting')]), 'still waiting')
  await first.release()
  assert.equal(await waited, null)
  const second = await hold(name, () => ({}))
  assert.ok(second)
  await second.release()
})

void test('an answer that fails is said, and the lock stays', options, async () => {
  const name = freshName()
  const lock = await hold(name, () => { throw new Error('not yours') })
  assert.deepEqual(await ask(name, { cmd: 'stop' }), { error: 'not yours' })
  assert.equal(await hold(name, () => ({})), null)
  await lock.release()
})

void test('a killed holder leaves no lock behind, and wakes who waits', options, async () => {
  const name = freshName()
  const { child, said } = await holder(name)
  assert.equal(said, 'held')
  assert.deepEqual(await ask(name, { cmd: 'info' }), { pid: child.pid })
  const waited = whenFree(name)
  child.kill('SIGKILL')
  await waited
  // The connection can end a moment before the name is free; `start` tries again too.
  let lock = null
  for (let i = 0; !lock && i < 100; i++) {
    lock = await hold(name, () => ({}))
    if (!lock) await new Promise((r) => setTimeout(r, 20))
  }
  assert.ok(lock)
  await lock.release()
})

void test('a holder that says nothing, or hears nonsense, holds up nobody', options, async () => {
  const name = freshName()
  const lock = await hold(name, () => new Promise(() => {}))
  assert.match((await ask(name, { cmd: 'info' }, { patience: 100 })).error, /does not answer/)
  const stray = net.connect(`\0${name}`, () => stray.write('hello\n'))
  stray.on('error', () => {})
  await once(stray, 'close')
  assert.equal(await hold(name, () => ({})), null)
  await lock.release()
})

void test('of many who try at once, one gets it', options, async () => {
  const name = freshName()
  const all = await Promise.all(Array.from({ length: 6 }, () => holder(name)))
  assert.equal(all.filter((h) => h.said === 'held').length, 1)
  for (const { child } of all) child.kill('SIGKILL')
})

void test('ends what this lock\'s sessions started, and nothing else', options, async () => {
  const name = freshName()
  const mine = sleeper(`${name}:1`)
  // ignores the polite signal, as adb's server can
  const stubborn = spawn('sh', ['-c', 'trap "" TERM; echo ready; while :; do sleep 0.1; done'], {
    stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, [MARK]: `${name}:1` }
  })
  const others = [sleeper(null), sleeper(`${name}-other:1`)]
  await once(stubborn.stdout, 'data')
  const gone = [once(mine, 'exit'), once(stubborn, 'exit')]
  assert.ok(marked(name).some((p) => p.pid === mine.pid))
  assert.ok(await endMarked(name, { grace: 500 }) >= 2)
  assert.equal((await gone[0])[1], 'SIGTERM')
  assert.equal((await gone[1])[1], 'SIGKILL')
  assert.deepEqual(marked(name), [])
  for (const other of others) {
    assert.equal(other.exitCode ?? other.signalCode, null)
    other.kill('SIGKILL')
  }
})
