import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { nav } from '../lib/nav.ts'
import { Button } from '../components/ui.tsx'
import { editLeftEmpty, editedRecord, editChangesNothing } from '../lib/session-edit.ts'
import { confirmSheet } from './ConfirmSheet.tsx'
import { mediaGoesToo } from './WorkoutDetailSheet.tsx'
import { S, toast, ui } from './shared.ts'

export function saveWorkoutEdits(onExit = () => nav('/history')) {
  // A save decision left open after the editor already closed (a second prompt from a route
  // exit that raced the first save) has nothing to save or delete: it only finishes leaving.
  if (!S().active?.editingWorkoutId) {
    onExit()
    return
  }
  // An edit that unticked or removed every set would save a workout with nothing in it, which
  // the history would still list and count as a training day. Deleting it is what that edit
  // means; Keep editing goes back to the sets.
  if (editLeftEmpty(S().active)) {
    confirmSheet({
      title: t('Delete workout?'),
      message:
        t('No sets are left in this workout, so there is nothing to save. Delete it from your history?') +
        mediaGoesToo(editedRecord(S())),
      confirmText: t('Delete workout'),
      cancelText: t('Keep editing'),
      danger: true,
      onConfirm: () => {
        useStore.getState().deleteHistoryEdit()
        useUI.getState().stopRest()
        useUI.getState().stopWork()
        useStore.getState().autoBackupNow()
        toast(t('Workout deleted'))
        onExit()
      }
    })
    return
  }
  try {
    useStore.getState().saveHistoryEdit()
    useUI.getState().stopRest()
    useUI.getState().stopWork()
    useStore.getState().autoBackupNow()
    toast(t('Workout updated'))
    onExit()
  } catch (error) {
    toast(t(error instanceof Error ? error.message : String(error)))
  }
}

// The one save prompt that may be open: { id, onExit }. Closing the editor and a route exit
// can both ask in the same moment (the X, then the route change its tap set off); a second
// prompt stacked under the first came back after Save changes and asked all over again
// (QA 10-06). The second ask now joins the open prompt and only says where to go after it.
let savePrompt = null as { id: string | null; onExit: () => void } | null
const promptOpen = () => !!savePrompt && useUI.getState().sheets.some(x => x.id === savePrompt!.id)

export function exitWorkoutEdit(onExit = () => nav('/history')) {
  if (!S().active?.editingWorkoutId) {
    onExit()
    return
  }
  if (promptOpen()) {
    savePrompt!.onExit = onExit
    return
  }
  const prompt: { id: string | null; onExit: () => void } = { id: null, onExit }
  const done = () => prompt.onExit()
  const leave = () => {
    // A stale prompt's Don't save must not throw away whatever is in S.active by now.
    if (!S().active?.editingWorkoutId) {
      done()
      return
    }
    useStore.getState().discardHistoryEdit()
    useUI.getState().stopRest()
    useUI.getState().stopWork()
    done()
  }
  // Nothing to save: closing just closes, as it does for a workout only looked at.
  if (editChangesNothing(S())) {
    leave()
    return
  }
  prompt.id = ui().openSheet(
    close => (
      <>
        <h3>{t('Save workout changes?')}</h3>
        <p className="muted">{t('Save your edits to this workout, or keep the original record.')}</p>
        <Button
          variant="primary"
          onClick={() => {
            close()
            saveWorkoutEdits(done)
          }}
        >
          {t('Save changes')}
        </Button>
        <div style={{ height: 8 }} />
        <Button
          onClick={() => {
            close()
            leave()
          }}
        >
          {t("Don't save")}
        </Button>
        <div style={{ height: 8 }} />
        <Button variant="ghost" className="dim" onClick={close}>
          {t('Keep editing')}
        </Button>
      </>
    ),
    { kind: 'center' }
  )?.id
  savePrompt = prompt
}
