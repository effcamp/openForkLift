import { describe, expect, it } from 'vitest'
import { tidyName } from '@/lib/client/foodName'

describe('tidy food names', () => {
  it('drops database filler, keeps what tells foods apart', () => {
    expect(tidyName('Chicken, broilers or fryers, breast, skinless, boneless, meat only, raw')).toBe('Chicken, breast, skinless, boneless, raw')
    expect(tidyName('Rice, white, cooked, NS as to fat added in cooking')).toBe('Rice, white, cooked')
    expect(tidyName('Butter, NFS')).toBe('Butter')
    expect(tidyName('Salmon, red (sockeye), smoked (Alaska Native)')).toBe('Salmon, red (sockeye), smoked')
    expect(tidyName('Nutella')).toBe('Nutella')
  })
})
