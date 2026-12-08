import { describe, expect, it, vi } from 'vitest'

const revertToRepetition = vi.hoisted(() => vi.fn())
vi.mock('~/features/events/server/event-own-values.server', () => ({ revertToRepetition }))

const { handleRevertOwn, revertTargetOf } = await import('./_revert-own-intent.server')
const m = await import('~/i18n/paraglide/messages')

describe('revertTargetOf', () => {
  it('reads the name, the day and hours, who it is for, or a question by its id, and nothing else', () => {
    expect(revertTargetOf('name')).toBe('name')
    expect(revertTargetOf('audience')).toBe('audience')
    expect(revertTargetOf('when')).toBe('when')
    expect(revertTargetOf('format')).toBe('format')
    expect(revertTargetOf('field-12')).toEqual({ fieldId: 12 })
    expect(revertTargetOf('format')).toBe('format')
    expect(revertTargetOf('duty-34')).toEqual({ dutyId: 34 })
    expect(revertTargetOf('duty-0')).toBeNull()
    expect(revertTargetOf('field-0')).toBeNull()
    expect(revertTargetOf('startDate')).toBeNull()
    expect(revertTargetOf(null)).toBeNull()
  })

  // « revenir à … » saved at once: told when done, and why when refused, never silently.
  it('says it is done, or why « Pour qui » cannot go back', async () => {
    const ctx = { congregationId: 1, actorId: 2, timeZone: 'Europe/Paris' }
    const form = new FormData()
    form.set('target', 'audience')
    revertToRepetition.mockResolvedValueOnce(true)
    expect(await handleRevertOwn(form, {} as never, 40, ctx)).toEqual({ message: m.repetitions_own_reverted() })
    revertToRepetition.mockResolvedValueOnce({ refused: 'counted' })
    expect(await handleRevertOwn(form, {} as never, 40, ctx)).toEqual({
      message: null,
      failure: m.audience_refused_counted(),
    })
    revertToRepetition.mockResolvedValueOnce(false)
    expect(await handleRevertOwn(form, {} as never, 40, ctx)).toEqual({ message: null })
  })
})
