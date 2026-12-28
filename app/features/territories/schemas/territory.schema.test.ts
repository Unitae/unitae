import { parseWithZod } from '@conform-to/zod/v4'
import { describe, expect, it } from 'vitest'
import { ZONE_UNCHANGED } from '~/features/territories/model/zone-drawing'
import { updateTerritorySchema } from './territory.schema'

/** Read as the editor's action reads it: the form's reading drops what is empty before the schema sees it. */
function zoneOf(zone?: string) {
  const form = new FormData()
  form.set('number', 'T01')
  if (zone != null) form.set('zone', zone)
  const submission = parseWithZod(form, { schema: updateTerritorySchema })
  if (submission.status !== 'success') throw new Error(JSON.stringify(submission.error))
  return submission.value.zone
}

describe('the zone of a territory form', () => {
  it('is absent where the type is made by entrance, and null where it did not change', () => {
    expect(zoneOf()).toBeUndefined()
    expect(zoneOf(ZONE_UNCHANGED)).toBeNull()
  })

  it('reads the corners', () => {
    expect(zoneOf('[{"lat":45.7,"lng":4.8}]')).toEqual([{ lat: 45.7, lng: 4.8 }])
  })

  it.each(['{', '{"lat":1}', '[{"lat":"45","lng":4}]', '[null]'])('reads %s as no zone at all', value => {
    expect(zoneOf(value)).toEqual([])
  })
})
