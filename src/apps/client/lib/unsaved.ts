// A form with changes that are not saved yet: whatever leaves it (its back arrow, the tab bar, Android's
// back, a link on the page) goes through `leave`, which asks first. The form says it has some with
// `useUnsaved`. What saves or deletes navigates as ever and is not asked about.
import { useEffect } from 'react'
import { t } from '@forklift/core/i18n'
import { confirmSheet } from '../sheets/ConfirmSheet.tsx'
import { onSheetEntry } from './nav.ts'

/** `waits`: it is not on screen but one step back, waiting for what this screen finds for it (lib/recipe-draft.ts). */
interface Form {
  waits: boolean
}
const forms = new Set<Form>()
let question: { close: () => void } | null = null

/** Whether two states of a form say the same: a field left empty is one that is not there, and a row's key says nothing. */
export function sameForm(a: unknown, b: unknown): boolean {
  const said = (v: unknown) =>
    JSON.stringify(v, (k, x: unknown) => (k === 'key' || x === null || x === '' ? undefined : x))
  return said(a) === said(b)
}

/** The form on screen, or the one that `waits` for it, holds changes that would be lost. */
export function useUnsaved(changed: boolean, waits = false): void {
  useEffect(() => {
    if (!changed) return undefined
    const form = { waits }
    forms.add(form)
    return () => {
      forms.delete(form)
      // saved meanwhile, or gone: nothing to ask about any more
      question?.close()
      question = null
    }
  }, [changed, waits])
}

/**
 * Does what leaves the page, once the person has agreed to lose what is not saved. `back`: it goes one step
 * back, where a form that waits is found as it was.
 */
export function leave(go: () => void, back = false): void {
  if (![...forms].some(f => !(back && f.waits))) {
    go()
    return
  }
  question = confirmSheet({
    title: t('Leave without saving?'),
    message: t('What you changed here will be lost.'),
    confirmText: t('Leave'),
    cancelText: t('Keep editing'),
    danger: true,
    // the question has a place in the history of its own (Modals.tsx), which it gives back first
    onConfirm: () => (onSheetEntry() ? window.addEventListener('popstate', () => go(), { once: true }) : go())
  })
}
