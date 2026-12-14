import { useEffect, useState } from 'react'
import { t } from '../lib/i18n.ts'
import { backupFolder, chooseBackupFolder, resetBackupFolder, onBackupFolderChange } from '../lib/mobile.js'
import { useUI } from '../store/useUI.js'
import { Row } from './ui.tsx'

const DEFAULT_FOLDER = 'Documents/ForkLift'

/** The chosen backup folder (lib/mobile.js); {} for the default. */
export interface BackupFolder {
  uri?: string
  label?: string
  lost?: boolean
  lostLabel?: string
}

/* Where auto-backup puts its copies on this Android phone (#161): Documents/openGym, or a folder
   chosen with the system picker — a sync app's, an SD card's. The choice is this phone's alone
   (lib/mobile.js), so it is read here and not from the synced state. When the chosen folder
   stops taking copies they go to Documents/ForkLift again, and this says so until the folder is
   chosen again or the default is confirmed. */
export function useBackupFolder(enabled = true) {
  const [folder, setFolder] = useState<BackupFolder | null>(null)
  useEffect(() => {
    if (!enabled) return undefined
    let live = true
    let off = () => {}
    try {
      backupFolder()
        .then((f: BackupFolder) => {
          if (live) setFolder(f)
          return undefined
        })
        .catch(() => {
          if (live) setFolder({})
        })
      off = onBackupFolderChange((f: BackupFolder) => {
        if (live) setFolder(f)
      })
    } catch {
      // oxlint-disable-next-line react/set-state-in-effect -- no folder API here: the default folder
      setFolder({})
    }
    return () => {
      live = false
      off()
    }
  }, [enabled])
  return [folder, setFolder] as const
}

/* The Auto-backup row's subtitle names where the copies go: the chosen folder once there is one,
   not Documents/ForkLift regardless (Android QA). `keep` is AUTO_BACKUP_KEEP. */
export function autoBackupSubtitle(folder: BackupFolder | null | undefined, keep: number): string {
  if (folder?.uri && folder.label)
    return t(
      'Saves a dated copy to “{0}” after finishing a workout or editing a routine, and keeps the newest {1}.',
      folder.label,
      keep
    )
  if (folder?.uri)
    return t(
      'Saves a dated copy to the folder you chose after finishing a workout or editing a routine, and keeps the newest {0}.',
      keep
    )
  return t(
    'Saves a dated copy to Documents/ForkLift after finishing a workout or editing a routine, and keeps the newest {0}. Point a sync app at that folder, or copy it out by hand.',
    keep
  )
}

export default function BackupFolderRow() {
  const [folder, setFolder] = useBackupFolder()
  if (!folder) return null

  const choose = async () => {
    try {
      const next = (await chooseBackupFolder()) as BackupFolder | null
      if (next) setFolder(next)
    } catch {
      useUI.getState().toast(t('This folder can’t be used for backups.'))
    }
  }
  const useDefault = async () => {
    setFolder((await resetBackupFolder()) as BackupFolder)
  }

  return (
    <>
      <Row
        icon="folder"
        iconTint="var(--blue)"
        title={t('Backup folder')}
        subtitle={folder.uri ? folder.label || t('Chosen folder') : DEFAULT_FOLDER}
        accessory="chevron"
        onClick={() => void choose()}
      />
      {folder.lost && (
        <Row
          icon="warning"
          iconTint="var(--orange)"
          className="backup-lost"
          title={
            folder.lostLabel
              ? t(
                  'ForkLift can no longer write to “{0}”, so copies go to Documents/ForkLift again. Choose the folder again to switch back.',
                  folder.lostLabel
                )
              : t(
                  'ForkLift can no longer write to the chosen folder, so copies go to Documents/ForkLift again. Choose the folder again to switch back.'
                )
          }
        />
      )}
      {(folder.uri || folder.lost) && (
        <Row
          icon="reset"
          iconTint="var(--label-3)"
          title={t('Use default folder')}
          subtitle={DEFAULT_FOLDER}
          onClick={() => void useDefault()}
        />
      )}
    </>
  )
}
