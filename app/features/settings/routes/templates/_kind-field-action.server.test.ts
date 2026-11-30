import { beforeEach, describe, expect, it, vi } from 'vitest'

// The type panel's « Informations » intents (spec D15, D59, D60): what each sends to the kind's question services, and
// how a refusal answers. The route checked the right to edit the kind first (canEditKindSettings).

const { writes, state } = vi.hoisted(() => ({
  writes: [] as unknown[][],
  state: { outcome: { ok: true } as unknown },
}))

vi.mock('~/features/events/index.server', () => ({
  createKindField: vi.fn((...args: unknown[]) => {
    writes.push(['create', ...args.slice(1, 3)])
    return Promise.resolve(state.outcome)
  }),
  updateKindField: vi.fn((...args: unknown[]) => {
    writes.push(['update', ...args.slice(1, 4)])
    return Promise.resolve(state.outcome)
  }),
  deleteKindField: vi.fn((...args: unknown[]) => {
    writes.push(['delete', ...args.slice(1, 3)])
    return Promise.resolve(state.outcome)
  }),
  orderKindFields: vi.fn((...args: unknown[]) => {
    writes.push(['order', ...args.slice(1, 3)])
    return Promise.resolve(state.outcome)
  }),
}))

const { handleKindFieldIntent } = await import('./_kind-field-action.server')

function form(fields: Record<string, string | string[]>): FormData {
  const formData = new FormData()
  for (const [name, value] of Object.entries(fields)) {
    for (const each of Array.isArray(value) ? value : [value]) formData.append(name, each)
  }
  return formData
}

const ACTOR = { id: 7, congregationId: 1 }

beforeEach(() => {
  writes.length = 0
  state.outcome = { ok: true }
})

describe('handleKindFieldIntent', () => {
  it('leaves any other intent to the panel', async () => {
    expect(await handleKindFieldIntent({} as never, 4, form({ intent: 'update-template' }), ACTOR)).toBeUndefined()
    expect(writes).toEqual([])
  })

  it('adds a question with its options one per line, shown on documents when ticked', async () => {
    const result = await handleKindFieldIntent(
      {} as never,
      4,
      form({
        intent: 'add-field',
        name: 'Format',
        type: 'choice',
        options: 'Sur place\nHybride\n',
        showOnDocuments: 'on',
      }),
      ACTOR,
    )
    expect(result).toMatchObject({ kind: 'saved' })
    expect(writes).toEqual([
      ['create', 4, { name: 'Format', type: 'choice', options: ['Sur place', 'Hybride', ''], showOnDocuments: true }],
    ])
  })

  it('changes a question, unticking « sur les documents » when the box is left out', async () => {
    await handleKindFieldIntent({} as never, 4, form({ intent: 'update-field', fieldId: '9', name: 'Lieu' }), ACTOR)
    // No options sent (not a choice): they stay as they are.
    expect(writes).toEqual([['update', 4, 9, { name: 'Lieu', options: undefined, showOnDocuments: false }]])
  })

  it('removes and orders questions', async () => {
    await handleKindFieldIntent({} as never, 4, form({ intent: 'delete-field', fieldId: '9' }), ACTOR)
    await handleKindFieldIntent({} as never, 4, form({ intent: 'order-fields', fieldId: ['3', '2'] }), ACTOR)
    expect(writes).toEqual([
      ['delete', 4, 9],
      ['order', 4, [3, 2]],
    ])
  })

  it('refuses an id that is not one, writing nothing', async () => {
    const posts: Record<string, string | string[]>[] = [
      { intent: 'update-field', fieldId: 'x', name: 'Lieu' },
      { intent: 'delete-field', fieldId: '-1' },
      { intent: 'order-fields', fieldId: ['3', 'a'] },
    ]
    for (const fields of posts) {
      expect(await handleKindFieldIntent({} as never, 4, form(fields), ACTOR)).toMatchObject({ kind: 'refused' })
    }
    expect(writes).toEqual([])
  })

  it('says why a question is refused: a question removed meanwhile is a conflict, anything else a bad request', async () => {
    for (const [reason, status] of [
      ['name', 400],
      ['type', 400],
      ['options', 400],
      ['option', 400],
      ['system', 400],
      ['stale', 409],
    ] as const) {
      state.outcome = { ok: false, reason }
      const result = await handleKindFieldIntent(
        {} as never,
        4,
        form({ intent: 'add-field', name: '', type: 'text' }),
        ACTOR,
      )
      expect(result).toMatchObject({ kind: 'refused', response: { init: { status } } })
    }
  })

  it('answers null for a question or a kind of another congregation', async () => {
    state.outcome = null
    expect(
      await handleKindFieldIntent({} as never, 4, form({ intent: 'delete-field', fieldId: '9' }), ACTOR),
    ).toBeNull()
  })
})
