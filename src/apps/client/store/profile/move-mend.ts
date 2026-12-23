// An earlier version's file of which some cannot be read, where the storage has a copy too (move.ts). That is no edit,
// and no deletion: each record that lost something stays as the storage has it (#452). It goes along with move.ts.
import { patchProfile, type Kind } from '../../lib/profile-records.ts'
import { keyOf, recordsIn, sameData, type Local, type Marks } from '../../lib/edit-list.ts'
import { checkProfile, type Broken } from '../../lib/saved-data.ts'
import { DEF, asState, clone } from './defaults.ts'
import { inUnitWith } from './merging.ts'
import { confirmedThen, type OldRecs } from './old-recs.ts'
import { type State } from '@forklift/core/model'

type Doc = Record<string, unknown>
const readable = (doc: Doc) => {
  const { state, broken } = checkProfile(doc)
  return { S: asState(Object.assign(clone(DEF), state)), broken }
}

/** `file` with what it lost taken from `storage`; null when it is whole. `left`: what the storage did not have either,
    which is treated as broken in the save itself (loading.ts). */
export function mendFile(file: Doc, storage: Doc, known: OldRecs['known']) {
  const marks: Marks = { confirmed: confirmedThen({ known }), pending: {} }
  const { S, broken } = readable(file)
  if (!broken.length) return null
  const here = readable(storage).S
  if (broken.some(b => b.key === 'setting:unit')) S.unit = unitOfFile(here, S)
  // In a list, each goes where the broken one stood.
  const places = recordsIn(file, marks)
  const placeOf = (kind: Kind, id: string) => places.get(keyOf(kind, id))?.ord
  const taken = stillHere(inUnitWith(here, S), S, broken, marks)
  const rows = taken.map(l => ({ ...l, ord: placeOf(l.kind, l.id) ?? l.ord }))
  const keys = new Set(taken.map(l => keyOf(l.kind, l.id)))
  return { S: patchProfile(S, rows, placeOf), broken, left: broken.filter(b => !b.whole && !keys.has(b.key)) }
}

// The unit the file's numbers are in when it does not say: the storage's, or the other after a switch since.
function unitOfFile(here: State, file: State) {
  const unit = here.unit || 'kg'
  return (Number(file.unitSet?.at) || 0) > (here.unitSet?.at || 0) ? (unit === 'kg' ? 'lb' : 'kg') : unit
}

const isDefault = (l: Local) => l.kind === 'setting' && sameData(l.data, (DEF as Doc)[l.id])

/** The records of the storage that stand in for those of the file that lost something. Of a whole list that is gone,
    or one with a row that lost its name too ('#3', its place), that is every record the file does not hold. */
function stillHere(here: State, file: State, broken: Broken[], marks: Marks) {
  const mine = recordsIn(here, marks)
  const there = recordsIn(file, marks)
  // Rows of one name are told apart by their order, so with one gone the others have another name: all of them are
  // taken from the storage, or none.
  const renamed = new Set(broken.filter(b => !b.whole && b.gone && !b.lost).map(b => b.key))
  const all = [...renamed].every(key => mine.has(key))
  // One that was only mended is taken from the file: it is the later one.
  const named = new Set(broken.filter(b => (renamed.has(b.key) ? all : b.lost)).map(b => b.key))
  const lists = broken.filter(b => b.whole || /^\w+:#\d+$/.test(b.key)).map(b => b.key.replace(/#\d+$/, ''))
  return [...mine]
    .filter(([key]) => named.has(key) || (!there.has(key) && lists.some(of => key.startsWith(of))))
    .filter(([key, l]) => !!marks.confirmed[key] || !isDefault(l)) // never chosen here: what is left in the file says more
    .map(([, l]) => l)
}
