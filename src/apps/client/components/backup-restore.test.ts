// Importing a backup restores everything but food, and says so before and after.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConfirmOpts } from '../sheets/ConfirmSheet.tsx'
import type { ImportConflict } from '../store/useStore.ts'

const seen = vi.hoisted(() => ({
  confirms: [] as ConfirmOpts[],
  menus: [] as { subtitle: string; items: { label: string; onClick: () => unknown }[] }[],
  toasts: [] as string[],
  imported: vi.fn<(...args: unknown[]) => void>(),
  conflict: { workouts: 0, account: false, heard: false, known: new Set() } as ImportConflict
}))
vi.mock('../sheets.tsx', () => ({
  confirmSheet: (o: ConfirmOpts) => seen.confirms.push(o),
  menuSheet: (o: (typeof seen.menus)[number]) => seen.menus.push(o)
}))
vi.mock('../store/useUI.ts', () => ({ useUI: { getState: () => ({ toast: (m: string) => seen.toasts.push(m) }) } }))
vi.mock('../store/useStore.ts', () => ({
  useStore: { getState: () => ({ importConflict: async () => seen.conflict, importBackup: seen.imported }) }
}))
vi.mock('../lib/media-sync.ts', () => ({ syncMedia: vi.fn<() => void>() }))

const { confirmBackupImport } = await import('./backup-restore.ts')
const { readBackupFile } = await import('../lib/backup-media.ts')

const file = (food?: unknown) =>
  readBackupFile(new Blob([JSON.stringify({ workouts: [], routines: [], ...(food ? { food } : {}) })]))
const withDiary = { version: 1, diary: [{ id: 'e1' }], recipes: [] }

beforeEach(() => {
  seen.confirms.length = seen.menus.length = seen.toasts.length = 0
  seen.conflict = { workouts: 0, account: false, heard: false, known: new Set() }
  seen.imported.mockClear()
})

describe('importing a backup', () => {
  it('says first that food is not restored and stays as it is', async () => {
    await confirmBackupImport(await file(withDiary))
    const asked = seen.confirms[0]?.message
    expect(asked).toContain('Food is not restored from the file.')
    expect(asked).toContain('stay as they are now')
    expect(asked).not.toContain('all current data')
  })

  it('says it in the question about workouts the backup lacks too', async () => {
    seen.conflict = { ...seen.conflict, workouts: 2 }
    await confirmBackupImport(await file(withDiary))
    expect(seen.menus[0]?.subtitle).toContain('This device has 2 workouts')
    expect(seen.menus[0]?.subtitle).toContain('Merging adds what is missing here')
    expect(seen.menus[0]?.subtitle).not.toContain('server')
    expect(seen.menus[0]?.subtitle).toContain('routines, body data and settings')
    expect(seen.menus[0]?.subtitle).toContain('Food is not restored from the file.')
    await seen.menus[0]?.items.find(i => i.label === 'Merge them in')?.onClick()
    expect(seen.confirms[0]?.message).toContain('The food in the file was not restored.')
  })

  it('says when the server could not be asked', async () => {
    seen.conflict = { ...seen.conflict, account: true, workouts: 1 }
    await confirmBackupImport(await file())
    expect(seen.menus[0]?.subtitle).toContain('This device has 1 workout that is not in this backup.')
    expect(seen.menus[0]?.subtitle).toContain('Your server cannot be reached now. What only it has stays.')
    seen.conflict = { ...seen.conflict, workouts: 0 }
    await confirmBackupImport(await file())
    expect(seen.confirms[0]?.message).toContain('What only it has stays.')
    seen.conflict = { ...seen.conflict, heard: true, workouts: 1 }
    await confirmBackupImport(await file())
    expect(seen.menus[1]?.subtitle).toContain('The server has 1 workout')
    expect(seen.menus[1]?.subtitle).not.toContain('cannot be reached')
  })

  it('says it again afterwards when the file holds food', async () => {
    await confirmBackupImport(await file(withDiary))
    await seen.confirms[0]?.onConfirm?.()
    expect(seen.imported).toHaveBeenCalledOnce()
    expect(seen.confirms[1]?.title).toBe('Backup imported')
    expect(seen.confirms[1]?.message).toContain('The food in the file was not restored.')
    expect(seen.toasts).toEqual([])
  })

  it('only says it is imported when the file holds none', async () => {
    await confirmBackupImport(await file())
    await seen.confirms[0]?.onConfirm?.()
    expect(seen.confirms).toHaveLength(1)
    expect(seen.toasts).toEqual(['Backup imported'])
  })
})
