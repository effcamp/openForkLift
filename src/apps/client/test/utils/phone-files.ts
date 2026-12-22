// The phone's files for tests: @capacitor/filesystem as it works on Android (ionfilesystem 2.0). A write
// empties the file first; a move deletes the one it replaces first, so a stop in between leaves only the
// one that was moved. `at` is called before each step and can throw there, or never answer (the app killed).
export type FileStep = 'write' | 'written' | 'move' | 'moving' | 'delete'
export interface PhoneFiles {
  files: Map<string, string>
  at?: ((step: FileStep, path: string) => unknown) | null
}
interface At {
  path: string
  directory: string
}

export function phoneFiles(h: PhoneFiles) {
  const key = (o: At) => o.directory + '/' + o.path
  const step = async (s: FileStep, path: string) => {
    await h.at?.(s, path)
  }
  return {
    Directory: { Data: 'DATA', Documents: 'DOCUMENTS', Cache: 'CACHE' },
    Encoding: { UTF8: 'utf8' },
    Filesystem: {
      readFile: async (o: At) => {
        const data = h.files.get(key(o))
        if (data === undefined) throw new Error('File does not exist')
        return { data }
      },
      writeFile: async (o: At & { data: string }) => {
        await step('write', o.path)
        h.files.set(key(o), o.data.slice(0, o.data.length / 2))
        await step('written', o.path) // half of it
        h.files.set(key(o), o.data)
        return { uri: 'file://' + o.path }
      },
      rename: async (o: { from: string; to: string; directory: string; toDirectory: string }) => {
        const from = o.directory + '/' + o.from
        const to = o.toDirectory + '/' + o.to
        const data = h.files.get(from)
        if (data === undefined) throw new Error('File does not exist')
        await step('move', o.to)
        h.files.delete(to)
        await step('moving', o.to)
        h.files.set(to, data)
        h.files.delete(from)
      },
      deleteFile: async (o: At) => {
        await step('delete', o.path)
        if (!h.files.delete(key(o))) throw new Error('File does not exist')
      }
    }
  }
}

/** A full disk: no file of that name can be written, though it can be moved or deleted. */
export const noRoomFor = (name: string) => (step: FileStep, path: string) => {
  if (step === 'written' && path.replace('.next.', '.') === name) throw new Error('No space left on device')
}
