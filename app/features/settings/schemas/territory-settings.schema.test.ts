import { describe, expect, it } from 'vitest'
import { territorySettingsSchema } from './territory-settings.schema'

// What every save carries.
const BASE = { 'prospection-validity': '24' }

describe.each(['pmr-active', 'map-tab-active', 'zone-list-active', 'zone-card-list-active'] as const)(
  'territorySettingsSchema — %s',
  field => {
    it('reads a ticked checkbox as on', () => {
      expect(territorySettingsSchema.parse({ ...BASE, [field]: 'on' })[field]).toBe(true)
    })

    it('reads an unticked (absent) checkbox as off', () => {
      expect(territorySettingsSchema.parse(BASE)[field]).toBe(false)
    })
  },
)

describe('territorySettingsSchema — validity of a survey', () => {
  it('refuses a blank validity instead of saving 0 months', () => {
    expect(territorySettingsSchema.safeParse({ ...BASE, 'prospection-validity': '' }).success).toBe(false)
  })

  it('refuses a validity of 0 months', () => {
    expect(territorySettingsSchema.safeParse({ ...BASE, 'prospection-validity': '0' }).success).toBe(false)
  })
})
