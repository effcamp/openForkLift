// The workout screen: the open workout, or what to start when there is none. Its parts are in views/workout/
// (one exercise's card) and views/workout/screen/ (everything around the cards); docs/design/LIST_VIEW.md.
import { useEffect } from 'react'
import { prepareAudio } from '../lib/sound.ts'
import { ActiveWorkout } from './workout/screen/ActiveWorkout.tsx'
import { StartChooser } from './workout/screen/StartChooser.tsx'
import { useLiveStore as useStore } from './workout/types.ts'

export default function Workout() {
  const active = useStore(s => s.S.active)
  const sounds = useStore(s => !!s.S.sound)
  // The audio context is made while the phone is idle, not inside the first set's tap.
  useEffect(() => {
    if (active) prepareAudio(sounds)
  }, [!!active, sounds]) // eslint-disable-line react-hooks/exhaustive-deps
  return active ? <ActiveWorkout /> : <StartChooser />
}
