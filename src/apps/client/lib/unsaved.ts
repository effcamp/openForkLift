// A form with changes that are not saved yet: whatever leaves it (its back arrow, the tab bar, Android's
// back, a link on the page) goes through `leave`, which asks first. The form says it has some with
// `useUnsaved`. What saves or deletes navigates as ever and is not asked about.
import { useEffect } from 'react'
import { t } from '@forklift/core/i18n'
import { confirmSheet } from '../sheets/ConfirmSheet.tsx'
import { onSheetEntry } from './nav.ts'

const forms = new Set<object>()
let question: { close: () => void } | null = null

/** Whether two states of a form say the same: a field left empty is one that is not there, and a row's key says nothing. */
export function sameForm(a: unknown, b: unknown): boolean {
  const said = (v: unknown) =>
    JSON.stringify(v, (k, x: unknown) => (k === 'key' || x === null || x === '' ? undefined : x))
  return said(a) === said(b)
}

/** The form on screen holds changes that would be lost. */
export function useUnsaved(changed: boolean): void {
  useEffect(() => {
    if (!changed) return undefined
    const form = {}
    forms.add(form)
    return () => {
      forms.delete(form)
      // saved meanwhile, or gone: nothing to ask about any more
      question?.close()
      question = null
    }
  }, [changed])
}

/** Does what leaves the page, once the person has agreed to lose what is not saved. */
export function leave(go: () => void): void {
  if (!forms.size) {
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
