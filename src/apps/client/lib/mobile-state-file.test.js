// The phone's durable files (lib/mobile.ts nativeSave, saveJsonFile and nativeLoad): written whole to a
// second file and moved over the first, so a write that fails or is cut short never costs the last good
// copy (data safety, owner 2026-10-14; #502). The files behave as Android's do: test/utils/phone-files.ts.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ files: new Map(), at: null }))
vi.mock('@capacitor/filesystem', async () => (await import('../test/utils/phone-files.ts')).phoneFiles(h))

const FILE = 'DATA/opengym-state.json'
const NEXT = 'DATA/opengym-state.next.json'
const copy = n => ({ _ts: n, workouts: ['w' + n] })
const text = n => JSON.stringify(copy(n))
const full = () => { throw new Error('No space left on device') }
const on = (...steps) => step => { if (steps.includes(step)) full() }
/** The app killed at that step: it never gets past it, and is started again. */
const killedAt = async (n, step) => {
  let there
  const reached = new Promise(r => { there = r })
  h.at = s => (s === step ? (there(), new Promise(() => {})) : undefined)
  void M.nativeSave(copy(n))
  await reached
  await start()
}

let M
const start = async () => { h.at = null; vi.resetModules(); M = await import('./mobile.ts') }
beforeEach(async () => { h.files.clear(); await start() })

describe('the state file', () => {
  it('lands under its own name, with nothing left beside it', async () => {
    expect(await M.nativeSave(copy(1))).toBe(true)
    expect([...h.files.keys()]).toEqual([FILE])
    expect(await M.nativeLoad()).toEqual(copy(1))
  })

  it.each(['write', 'written'])('no room to %s: says so, and the good file is as it was, with nothing left beside it', async step => {
    await M.nativeSave(copy(1))
    h.at = on(step)
    expect(await M.nativeSave(copy(2))).toBe(false)
    expect([...h.files]).toEqual([[FILE, text(1)]])
    h.at = null
    expect(await M.nativeSave(copy(3))).toBe(true)
    expect([...h.files]).toEqual([[FILE, text(3)]])
  })

  it('a move that fails before it began: the good file is as it was', async () => {
    await M.nativeSave(copy(1))
    h.at = on('move')
    expect(await M.nativeSave(copy(2))).toBe(false)
    expect(h.files.get(FILE)).toBe(text(1))
    expect(await M.nativeLoad()).toEqual(copy(1))
  })

  it('a move that fails half-way: the new file is the only one, and no failed save after it writes over it', async () => {
    await M.nativeSave(copy(1))
    h.at = on('moving')
    expect(await M.nativeSave(copy(2))).toBe(false)
    expect([...h.files.keys()]).toEqual([NEXT])
    expect(await M.nativeSave(copy(3))).toBe(false) // it cannot finish the move
    expect(await M.nativeLoad()).toEqual(copy(2))
    h.at = on('written')
    expect(await M.nativeSave(copy(4))).toBe(false) // it finished the move, and has no room for its own
    expect([...h.files]).toEqual([[FILE, text(2)]])
    h.at = null
    expect(await M.nativeSave(copy(5))).toBe(true)
    expect([...h.files]).toEqual([[FILE, text(5)]])
  })

  it.each([['written', 1], ['move', 1], ['moving', 2]])('killed at %s: the next start reads copy %i, and a save without room keeps it', async (step, n) => {
    await M.nativeSave(copy(1))
    await killedAt(2, step)
    expect(await M.nativeLoad()).toEqual(copy(n))
    h.at = on('written')
    expect(await M.nativeSave(copy(3))).toBe(false)
    await start()
    expect(await M.nativeLoad()).toEqual(copy(n))
    expect(await M.nativeSave(copy(4))).toBe(true)
    expect([...h.files]).toEqual([[FILE, text(4)]])
  })

  it('the first save of a start that never read the file keeps the one it finds, too', async () => {
    await M.nativeSave(copy(1))
    await killedAt(2, 'moving')
    h.at = on('written')
    expect(await M.nativeSave(copy(3))).toBe(false)
    expect([...h.files]).toEqual([[FILE, text(2)]])
  })

  it('a cut-off file under its own name, from an earlier version: the whole one beside it is read', async () => {
    h.files.set(NEXT, text(1))
    h.files.set(FILE, '{"_ts":2,"workouts":["a",')
    const unread = vi.fn()
    expect(await M.nativeLoad(unread)).toEqual(copy(1))
    expect(unread).not.toHaveBeenCalled()
    h.files.set(NEXT, '{"_ts":')
    expect(await M.nativeLoad(unread)).toBeNull()
    expect(unread).toHaveBeenCalledWith('{"_ts":2,"workouts":["a",')
  })

  it.each([[1, 'older'], [9, 'newer']])('a leftover (_ts %i, %s) never wins over a good file', async n => {
    h.files.set(FILE, text(5))
    h.files.set(NEXT, text(n))
    expect(await M.nativeLoad()).toEqual(copy(5))
  })

  it('saves in quick succession go one after the other, and a read between them finds a whole file', async () => {
    let busy = 0, most = 0
    h.at = async s => {
      if (s === 'write') most = Math.max(most, ++busy)
      await new Promise(r => setTimeout(r, 1))
      if (s === 'moving') busy--
    }
    const saves = [M.nativeSave(copy(1)), M.nativeSave(copy(2))]
    const read = M.nativeLoad()
    saves.push(M.nativeSave(copy(3)))
    expect(await read).toEqual(copy(2))
    expect(await Promise.all(saves)).toEqual([true, true, true])
    expect(most).toBe(1)
    expect([...h.files]).toEqual([[FILE, text(3)]])
  })
})

describe('the other files kept that way', () => {
  it('a failed write keeps the last one and says so; dropped, neither of the two is left', async () => {
    expect(await M.saveJsonFile('a.json', { n: 1 })).toBe(true)
    h.at = on('written')
    expect(await M.saveJsonFile('a.json', { n: 2 })).toBe(false)
    expect(await M.readJsonFile('a.json')).toEqual({ n: 1 })
    h.files.set('DATA/a.next.json', '{"n":3}')
    await M.dropJsonFile('a.json')
    expect(await M.readJsonFile('a.json')).toBeNull()
    expect(h.files.size).toBe(0)
  })
})
