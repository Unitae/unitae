import { describe, expect, it } from 'vitest'
import { asSystemContent } from './system-content.server'

// The system's own writes of an event's content (plan T13): while asSystemContent runs, the transaction-local setting
// `app.system_content` is 'on', so the untouched-event trigger leaves the events it writes unmarked; afterwards it is
// what it was before, so a person's write later in the same transaction marks again. A fake transaction holds the one
// setting, as current_setting and set_config read and write it.

/** A transaction holding `app.system_content`, as current_setting and set_config read and write it. */
function transaction(
  initial = '',
  { failSet, autocommit = false }: { failSet?: (value: string) => boolean; autocommit?: boolean } = {},
) {
  const state = { value: initial }
  const db = {
    $queryRaw: (strings: TemplateStringsArray) => {
      expect(strings.join('?')).toContain("current_setting('app.system_content', true)")
      return Promise.resolve([{ value: state.value }])
    },
    $executeRaw: (strings: TemplateStringsArray, value: string) => {
      expect(strings.join('?')).toContain("set_config('app.system_content'")
      if (failSet?.(value)) return Promise.reject(new Error('current transaction is aborted'))
      // Outside a transaction, a local setting ends with the statement that set it.
      if (!autocommit) state.value = value
      return Promise.resolve(1)
    },
  }
  return { db: db as never, state }
}

describe('asSystemContent', () => {
  // Outside a transaction the setting would not hold, and every write would be marked.
  it('refuses to run outside a transaction', async () => {
    const { db } = transaction('', { autocommit: true })
    let ran = false

    await expect(
      asSystemContent(db, async () => {
        ran = true
      }),
    ).rejects.toThrow('needs a transaction')
    expect(ran).toBe(false)
  })

  it('says so while its work runs, then stops', async () => {
    const { db, state } = transaction()
    let during = ''

    const result = await asSystemContent(db, async () => {
      during = state.value
      return 42
    })

    expect(during).toBe('on')
    expect(state.value).toBe('')
    expect(result).toBe(42)
  })

  it('leaves an outer block saying so when it ends inside it', async () => {
    const { db, state } = transaction()
    let afterInner = ''

    await asSystemContent(db, async () => {
      await asSystemContent(db, async () => undefined)
      afterInner = state.value
    })

    expect(afterInner).toBe('on')
    expect(state.value).toBe('')
  })

  it('stops saying so when its work fails, and lets the failure through', async () => {
    const { db, state } = transaction()

    await expect(
      asSystemContent(db, async () => {
        throw new Error('the work failed')
      }),
    ).rejects.toThrow('the work failed')
    expect(state.value).toBe('')
  })

  it('lets the work’s failure through when the transaction it aborted refuses the reset', async () => {
    const { db } = transaction('', { failSet: value => value !== 'on' })

    await expect(
      asSystemContent(db, async () => {
        throw new Error('the work failed')
      }),
    ).rejects.toThrow('the work failed')
  })

  it('fails when the reset fails after the work succeeded', async () => {
    const { db } = transaction('', { failSet: value => value !== 'on' })

    await expect(asSystemContent(db, async () => undefined)).rejects.toThrow('current transaction is aborted')
  })
})
