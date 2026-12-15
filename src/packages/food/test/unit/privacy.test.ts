import { afterEach, describe, expect, it } from 'vitest'
import { dataSources } from '@/modules/sources/list'
import { resetConfig } from '@/server/config'

afterEach(() => {
  delete process.env.PRIVACY_OPERATOR
  delete process.env.PRIVACY_CONTACT
  delete process.env.PRIVACY_BACKUP_RETENTION
  resetConfig()
})

describe('privacy operator details (B13)', () => {
  it('come from the environment', async () => {
    process.env.PRIVACY_OPERATOR = 'Duarte Santos'
    process.env.PRIVACY_CONTACT = 'contact@example.org'
    process.env.PRIVACY_BACKUP_RETENTION = '30 days'
    resetConfig()
    const r = await dataSources()
    expect(r.operator).toEqual({ name: 'Duarte Santos', contact: 'contact@example.org', backupRetention: '30 days' })
  })
  it('are null, not placeholders, when unset', async () => {
    resetConfig()
    const r = await dataSources()
    expect(r.operator).toEqual({ name: null, contact: null, backupRetention: null })
  })
})
