// What happens to a backup once it is read (Settings → Data & backup → Import backup, and Restore
// from WebDAV, #582): the server is asked first whether the profile has workouts the backup does
// not, and the person chooses to replace or to merge; with nothing at stake, one confirm. Kept in
// one place so both ways in ask the very same questions.
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { menuSheet, confirmSheet } from '../sheets.tsx'
import { syncMedia } from '../lib/media-sync.ts'
import { limitsFrom } from '../lib/media-limits.ts'
import type { readBackupFile } from '../lib/backup-media.ts'
import type { State } from '@forklift/core/model'

/** What lib/backup-media.ts readBackupFile answered. */
export type BackupRead = Awaited<ReturnType<typeof readBackupFile>>

/** `read`: what lib/backup-media.ts readBackupFile answered. `onDone` after the import. */
export async function confirmBackupImport(read: BackupRead, { onDone }: { onDone?: () => void } = {}) {
  const toast = (m: string) => useUI.getState().toast(m)
  const { importConflict, importBackup } = useStore.getState()
  // The file's profile as read; importBackup cleans what it keeps.
  const backup = read.state as Partial<State>
  // Signed in, this device is brought in step with the server first: a workout logged since the backup was made, or on
  // another device meanwhile, would be deleted from the profile by the replace. That is said, with the choice to merge
  // the backup in instead (store/profile/backups.ts).
  const conflict = await importConflict(backup)
  const apply = async (merge: boolean) => {
    if (read.files.length) {
      // The photos first: when they cannot be kept (storage full), nothing is imported, and it says so.
      const { storeBackupMedia, backupImportError } = await import('../lib/backup-media.ts')
      try {
        await storeBackupMedia(read.files, { limits: limitsFrom(useStore.getState().config) })
      } catch (e) {
        toast(backupImportError(e))
        return
      }
    }
    importBackup(backup, { merge, asked: conflict, unread: read.unread })
    // The photos it brought are pending here and maybe gone from the server (a reset): sent now,
    // not after the ten-minute dedupe of the run before the reset.
    if (read.files.length) syncMedia({ force: true })
    // Food in the file stays there: said in a dialog that waits, as a toast is gone too soon for it.
    if (read.food)
      confirmSheet({
        title: t('Backup imported'),
        message: t(
          'The food in the file was not restored. Your diary, recipes, saved meals and supplements are as they were before the import. Keep the file if you need that food.'
        ),
        confirmText: t('Got it'),
        noCancel: true
      })
    else toast(t('Backup imported'))
    onDone?.()
  }
  const foodStays = t(
    'Food is not restored from the file. Your diary, recipes, saved meals and supplements stay as they are now.'
  )
  const unheard =
    conflict.account && !conflict.heard ? t('Your server cannot be reached now. What only it has stays.') : ''
  const said = (...parts: string[]) => parts.filter(Boolean).join(' ')
  const n = conflict.workouts
  if (n) {
    menuSheet({
      title: t('Import backup?'),
      subtitle: said(
        conflict.heard
          ? t(
              n === 1
                ? 'The server has 1 workout that is not in this backup, logged since it was made or on another device. Replacing deletes it.'
                : 'The server has {0} workouts that are not in this backup, logged since it was made or on another device. Replacing deletes them.',
              n
            )
          : t(
              n === 1
                ? 'This device has 1 workout that is not in this backup. Replacing deletes it.'
                : 'This device has {0} workouts that are not in this backup. Replacing deletes them.',
              n
            ),
        t('Replacing also swaps your routines, body data and settings for those in the backup.'),
        t('Merging adds what is missing here and leaves everything else as it is.'),
        unheard,
        foodStays
      ),
      items: [
        { icon: 'trash', label: t('Replace anyway'), danger: true, onClick: () => apply(false) },
        { icon: 'merge', label: t('Merge them in'), onClick: () => apply(true) },
        { icon: 'xmark', label: t('Cancel'), onClick: () => {} }
      ]
    })
    return
  }
  confirmSheet({
    title: t('Import backup?'),
    message: said(
      t('This replaces your workouts, routines, body data and settings with those in the backup file.'),
      unheard,
      foodStays
    ),
    confirmText: t('Import'),
    danger: true,
    onConfirm: () => apply(false)
  })
}
