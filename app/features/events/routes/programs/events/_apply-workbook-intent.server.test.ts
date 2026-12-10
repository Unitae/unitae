import { describe, expect, it } from 'vitest'

const { handleApplyWorkbook } = await import('./_apply-workbook-intent.server')
const m = await import('~/i18n/paraglide/messages')

// What the intent says when its decisions cannot be read: refused before anything is looked up, so no database here.

describe('handleApplyWorkbook', () => {
  it('refuses decisions it cannot read, without touching the programme', async () => {
    const form = new FormData()
    form.set('decisions', '{"keep": "not a list"}')
    expect(await handleApplyWorkbook(form, {} as never, 40, 1, 2, 'Europe/Paris')).toEqual({
      message: null,
      failure: m.programs_edit_workbook_invalid(),
    })
  })

  it('refuses a request with no decisions at all', async () => {
    expect(await handleApplyWorkbook(new FormData(), {} as never, 40, 1, 2, 'Europe/Paris')).toEqual({
      message: null,
      failure: m.programs_edit_workbook_invalid(),
    })
  })
})
