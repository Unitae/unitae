import { describe, expect, it } from 'vitest'
import { inWorkbookCongregation, WEEK } from './workbook.test-fixture'

// The slot choices a congregation saved: read back only while they still name a custom type of the congregation. Against
// the database, each case rolled back. Invented names only.

const { readPresets, readSlotChoices } = await import('./workbook-programme.queries')
const { CongregationSettingKey } = await import('~/shared/types/congregation-setting-key')
const { setSetting } = await import('~/shared/domain/settings.server')

describe('readPresets', () => {
  it('names the built-in types in the reader’s own locale, Portuguese included', async () => {
    await inWorkbookCongregation(async f => {
      const { partPresetName } = await import('~/features/events/model/part-preset-defaults')
      const presets = await readPresets(f.tx, f.congregationId, 'pt-PT')
      const talk = presets.find(preset => preset.key === 'midweek-talk')
      expect(talk?.name).toBe(partPresetName({ key: 'midweek-talk', name: null }, 'pt-PT'))
      expect(partPresetName({ key: 'midweek-talk', name: null }, 'pt-PT')).not.toBe(
        partPresetName({ key: 'midweek-talk', name: null }, 'fr'),
      )
    })
  })
})

describe('readSlotChoices', () => {
  it('reads the custom types mapped to slots, and drops what no longer names one', async () => {
    await inWorkbookCongregation(async f => {
      await f.keepWorkbook('2099-03', [WEEK])
      const custom = await f.tx.partPreset.create({
        data: { key: 'maison-imaginaire', name: 'Discours maison', scope: 'part', congregationId: f.congregationId },
      })
      // Stored by key; a system type, an unknown key or an id read as nothing.
      await setSetting(
        f.tx,
        CongregationSettingKey.WorkbookSlotChoices,
        JSON.stringify({
          'treasures-talk': 'maison-imaginaire',
          living: 'midweek-talk',
          gems: 'inconnu',
          study: custom.id,
        }),
        f.congregationId,
      )
      const presets = await readPresets(f.tx, f.congregationId, 'fr')
      expect(await readSlotChoices(f.tx, f.congregationId, presets)).toEqual({ 'treasures-talk': custom.id })
    })
  })

  it('reads nothing from a setting that is not JSON, or none at all', async () => {
    await inWorkbookCongregation(async f => {
      const presets = await readPresets(f.tx, f.congregationId, 'fr')
      expect(await readSlotChoices(f.tx, f.congregationId, presets)).toEqual({})
      await setSetting(f.tx, CongregationSettingKey.WorkbookSlotChoices, 'pas du JSON', f.congregationId)
      expect(await readSlotChoices(f.tx, f.congregationId, presets)).toEqual({})
    })
  })
})
