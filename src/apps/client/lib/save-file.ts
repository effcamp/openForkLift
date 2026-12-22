/* Where this device keeps all it has to know after a restart (store/profile/save.ts says what): on the phone one file,
   which SaveFile.java writes beside the old one, forces to the disk and renames, and in a browser one key of its
   storage. Either way it is the save from before or the new one, never half of one. */
import { registerPlugin } from '@capacitor/core'

const FILE = 'forklift-save.json'
export const SAVE_KEY = 'forklift.save'
const MOBILE = import.meta.env.VITE_MOBILE === '1'

interface SaveFilePlugin {
  read(o: { name: string }): Promise<{ data?: string | null }>
  write(o: { name: string; data: string }): Promise<void>
  drop(o: { name: string }): Promise<void>
}
// In the phone's build opened in a browser, for development, the files are keys as well.
const inStorage = {
  read: ({ name }: { name: string }) => Promise.resolve({ data: localStorage.getItem('file:' + name) }),
  write: ({ name, data }: { name: string; data: string }) =>
    Promise.resolve(localStorage.setItem('file:' + name, data)),
  drop: ({ name }: { name: string }) => Promise.resolve(localStorage.removeItem('file:' + name))
}
const files = MOBILE ? registerPlugin<SaveFilePlugin>('SaveFile', { web: () => inStorage }) : inStorage

/** The text of one of the phone's files, null when there is none. Rejects when it is there and cannot be read. */
export const readFile = async (name: string): Promise<string | null> => (await files.read({ name })).data ?? null
/** Writes one whole. Rejects when it could not be saved: the one from before is there still. */
export const writeFile = (name: string, data: string): Promise<void> => files.write({ name, data })
export const dropFile = (name: string): Promise<void> => files.drop({ name })

/** The phone's save; null when there is none. */
export const readSaveFile = () => readFile(FILE)
export const writeSaveFile = (text: string) => writeFile(FILE, text)
export const dropSaveFile = () => dropFile(FILE)

/** The save, wherever this device has it. */
export const readSave = async (): Promise<string | null> => (MOBILE ? readSaveFile() : localStorage.getItem(SAVE_KEY))
