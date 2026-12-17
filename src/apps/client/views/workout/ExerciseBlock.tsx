// One exercise of the open workout: its name and tags, what it is measured against, and its sets (reps:
// weight × reps, time: a held duration, cardio: duration and speed, distance: metres and load).
//
// block.ts works out what the parts share, and each part draws its own piece of it. A change to a set goes
// through edits.ts, a tick or a typed number through the screen (BlockProps).
import { useState } from 'react'
import Media from '../../components/Media.tsx'
import { blockOf } from './block.ts'
import { ExerciseTags, ExerciseTitle, NotCounted, PairButtons } from './ExerciseHead.tsx'
import { ExerciseNotes } from './ExerciseNotes.tsx'
import { guidanceOf, ProgressionLines } from './ProgressionLines.tsx'
import { pastOf } from './past.ts'
import { ReferenceLine } from './ReferenceLine.tsx'
import { SetList } from './SetList.tsx'
import { useLiveStore, type BlockProps } from './types.ts'

export function ExerciseBlock(props: BlockProps) {
  const S = useLiveStore(s => s.S)
  const id = S.active.entries[props.entryIdx]?.id
  const [sides, setSides] = useState<{ id?: string; apart: boolean | null }>({ id, apart: null })
  // Another exercise in this place (a swap) starts over.
  const apart = sides.id === id ? sides.apart : null
  const b = blockOf(S, props, { apart, setApart: to => setSides({ id, apart: to }) })
  // Sides that differed stay two rows: typing the same number again must not fold them under your thumb.
  if (b?.perSide && !b.joined && apart !== true) setSides({ id, apart: true })
  if (!b) return null
  const past = pastOf(b)
  const guidance = guidanceOf(b)
  return (
    <>
      <Media ex={b.ex} key={b.entry.id} compact={props.compact} mini />
      <ExerciseTitle b={b} facts={{ lastDay: past.last?.d, rule: guidance?.policyLabel }} />
      <NotCounted b={b} />
      <PairButtons b={b} />
      <ExerciseTags b={b} best={past.best} />
      <ExerciseNotes b={b} />
      <ReferenceLine b={b} past={past} />
      <ProgressionLines b={b} guidance={guidance} />
      <SetList b={b} past={past} />
    </>
  )
}
