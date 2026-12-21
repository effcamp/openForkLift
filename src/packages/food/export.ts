// The food export, downloaded from the app's Data & backup page and put in its backup file: a file,
// not a tRPC answer (src/services/api serves it at GET /api/nutrition/v1/me/export).
import { getDb } from '@/db'
import { CSV_KINDS, exportCsv, type CsvKind } from '@/modules/account/csv'
import { localUser } from '@/modules/account/local'
import { exportUserData } from '@/modules/account/service'
import type { OpCtx } from '@/ops'
import { HttpError, limit } from '@/server/http'
import { LIMITS } from '@/server/ratelimit'
import { today } from '@forklift/core/time'

/** What the request asks for: null (or nothing) for what it leaves out. */
export interface ExportAsked {
  format?: string | null
  kind?: string | null
}
export interface ExportFile {
  type: string
  name: string
  text: string
}

/** Everything as JSON, or with `format` csv one table (`kind`, the diary when left out). */
export async function exportFile({ db, user }: OpCtx, { format, kind: asked }: ExportAsked): Promise<ExportFile> {
  limit('export', user.id, LIMITS.export)
  const day = today('UTC')
  if (format === 'csv') {
    const kind = asked ?? 'diary'
    if (!CSV_KINDS.includes(kind as CsvKind)) throw new HttpError(400, 'bad_kind', `kind must be one of ${CSV_KINDS.join(', ')}`)
    return { type: 'text/csv; charset=utf-8', name: `forklift-food-${kind}-${day}.csv`, text: '﻿' + (await exportCsv(db, user, kind as CsvKind)) }
  }
  return { type: 'application/json; charset=utf-8', name: `forklift-food-${day}.json`, text: JSON.stringify(await exportUserData(db, user), null, 2) }
}

/** The export of the one local user. */
export async function exportFood(asked: ExportAsked): Promise<ExportFile> {
  const db = await getDb()
  return exportFile({ db, user: await localUser(db) }, asked)
}
