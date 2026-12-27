import { describe, expect, it } from 'vitest'
import * as m from '~/i18n/paraglide/messages'
import { slipsRefusal } from './StudentSlipsButton'

describe('slipsRefusal', () => {
  it('says why there is no file, and never takes the page a redirect led to for one', () => {
    const answer = (status: number, redirected = false) => slipsRefusal({ status, redirected, ok: status === 200 })

    expect(answer(200)).toBeNull()
    expect(answer(200, true)).toBe(m.slips_refused())
    expect(answer(400)).toBe(m.programs_bulk_invalid_payload())
    expect(answer(404)).toBe(m.slips_none())
    expect(answer(422)).toBe(m.slips_too_many())
    expect(answer(500)).toBe(m.slips_failed())
  })
})
