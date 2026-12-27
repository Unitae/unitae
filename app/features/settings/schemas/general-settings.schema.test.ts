import { describe, expect, it } from 'vitest'
import * as m from '~/i18n/paraglide/messages'
import { generalPageSchema } from './general-settings.schema'

const parse = (displayName: string | undefined) =>
  generalPageSchema.safeParse({ displayName, locale: 'fr', timezone: 'Europe/Paris', domain: '' })

describe('generalPageSchema, the congregation’s name', () => {
  it('takes up to 100 characters, spaces around not counted', () => {
    expect(parse('a'.repeat(100)).success).toBe(true)
    expect(parse(`  ${'a'.repeat(100)}  `).success).toBe(true)
  })

  it('refuses a longer one, with the reason under the field', () => {
    const issue = parse('a'.repeat(101)).error?.issues[0]
    expect(issue?.path).toEqual(['displayName'])
    expect(issue?.message).toBe(m.congregation_name_error_long())
  })

  it('may be left empty', () => {
    expect(parse('').success).toBe(true)
    expect(parse(undefined).success).toBe(true)
  })
})
