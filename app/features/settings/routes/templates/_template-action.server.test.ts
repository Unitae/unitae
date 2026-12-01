import { beforeEach, describe, expect, it, vi } from 'vitest'

// The template page's intents, run against an in-memory record of what each would write. A built-in template only
// takes its colour, an item of another template is refused, and duplicating and deleting it stay with the
// template managers.

const { writes, state } = vi.hoisted(() => ({
  writes: [] as string[],
  state: { ownParts: new Set<number>() },
}))

vi.mock('~/features/events/index.server', () => {
  return {
    updateTemplate: vi.fn(async (_db: unknown, id: number, fields: { name?: string; attendanceKind?: string }) => {
      writes.push(['update', id, fields.name, fields.attendanceKind].filter(Boolean).join(' '))
    }),
    templateItemBelongsToTemplate: vi.fn(async (_db: unknown, _kind: string, itemId: number) =>
      state.ownParts.has(itemId),
    ),
    upsertTemplatePart: vi.fn(async (_db: unknown, id: number, part: { id: number | null }) => {
      writes.push(`upsert-part ${id} ${part.id}`)
    }),
    deleteTemplatePart: vi.fn(async (_db: unknown, partId: number) => {
      writes.push(`delete-part ${partId}`)
    }),
    upsertTemplateServicePart: vi.fn(),
    deleteTemplateServicePart: vi.fn(),
    duplicateTemplate: vi.fn(async (_db: unknown, id: number) => {
      writes.push(`duplicate ${id}`)
      return { id: 99, name: 'Copie' }
    }),
    moveEmptyMeetings: vi.fn(async (_db: unknown, id: number, ctx: { timeZone: string; actorId: number }) => {
      writes.push(`move-meetings ${id} ${ctx.timeZone} ${ctx.actorId}`)
      return { moved: 2, removed: 0 }
    }),
    addKindScheduleTemplate: vi.fn((_db: unknown, id: number, scheduleTemplateId: number) => {
      writes.push(`use ${id} ${scheduleTemplateId}`)
      // 66 would be a second programme, 67 a second unnamed duties template, 68 a template gone meanwhile.
      if (scheduleTemplateId === 68) return Promise.resolve(null)
      if (scheduleTemplateId === 67) return Promise.resolve({ ok: false, reason: 'unnamed' })
      return Promise.resolve(scheduleTemplateId === 66 ? { ok: false, reason: 'sort-used' } : { ok: true })
    }),
    // 68 is gone meanwhile: nothing removed, an order naming it no longer the type's.
    removeKindScheduleTemplate: vi.fn((_db: unknown, id: number, scheduleTemplateId: number) => {
      writes.push(`stop ${id} ${scheduleTemplateId}`)
      return Promise.resolve(scheduleTemplateId === 68 ? null : { ok: true })
    }),
    orderKindScheduleTemplates: vi.fn((_db: unknown, id: number, ids: number[]) => {
      writes.push(`order ${id} ${ids.join(',')}`)
      return Promise.resolve(ids.includes(68) ? null : { ok: true })
    }),
    MAX_KIND_DAYS: 31,
    MAX_WEEKLY_KIND_DAYS: 7,
    setKindDuration: vi.fn(async (_db: unknown, id: number, duration: { wholeDays: boolean; durationDays: number }) => {
      writes.push(`duration ${id} ${duration.wholeDays} ${duration.durationDays}`)
      // 13 days: the type changed meanwhile, refused after the other fields are written.
      return duration.durationDays > 31 || duration.durationDays === 13 ? { ok: false, reason: 'days' } : { ok: true }
    }),
    setKindScheduleTemplateInForm: vi.fn((_db: unknown, id: number, scheduleTemplateId: number, inForm: boolean) => {
      writes.push(`in-form ${id} ${scheduleTemplateId} ${inForm}`)
      if (scheduleTemplateId === 68) return Promise.resolve(null)
      return Promise.resolve(scheduleTemplateId === 69 ? { ok: false, reason: 'programme' } : { ok: true })
    }),
    setEventKindResponsible: vi.fn(async (_db: unknown, id: number, roleId: number | null) => {
      writes.push(`responsible ${id} ${roleId}`)
      return roleId === 66 ? { ok: false, reason: 'role' } : { ok: true }
    }),
    deleteTemplate: vi.fn(async (_db: unknown, id: number) => {
      writes.push(`delete ${id}`)
      return { ok: true, name: 'Réunion' }
    }),
  }
})

/** A savepoint's generated name, left out of what a save is recorded running. */
const SAVEPOINT_NAME = / best_effort_\d+$/

const { handleTemplateAction } = await import('./_template-action.server')
const m = await import('~/i18n/paraglide/messages')

const MANAGER = { id: 7, congregationId: 1, isManager: true, timeZone: 'Europe/Paris' }
const RESPONSIBLE = { id: 8, congregationId: 1, isManager: false, timeZone: 'Europe/Paris' }

/** A kind as saved: its length and how it counts in attendance. */
function kindWith(saved: { durationDays: number; attendanceKind: string }) {
  return {
    eventTemplate: { findFirst: vi.fn(async () => ({ key: 'midweek', wholeDays: saved.durationDays > 1, ...saved })) },
    // The savepoint a type's save runs in: a refusal half way rolls its writes back.
    $executeRawUnsafe: vi.fn(async (sql: string) => {
      // With how many writes came before, so a rollback shows which writes it undoes.
      statements.push(`${sql.replace(SAVEPOINT_NAME, '')} after ${writes.length}`)
    }),
  } as never
}

/** The savepoint statements a save ran, without their names. */
const statements: string[] = []

function dbWith(key: string | null) {
  return {
    eventTemplate: { findFirst: vi.fn(async () => (key == null ? null : { key })) },
    $executeRawUnsafe: vi.fn(async () => undefined),
  } as never
}

function form(fields: Record<string, string>): FormData {
  const formData = new FormData()
  for (const [name, value] of Object.entries(fields)) formData.set(name, value)
  return formData
}

beforeEach(() => {
  vi.clearAllMocks()
  writes.length = 0
  state.ownParts = new Set([11])
})

describe('handleTemplateAction', () => {
  it('does nothing for a template of another congregation', async () => {
    const result = await handleTemplateAction(dbWith(null), 4, form({ intent: 'delete' }), MANAGER)
    expect(result).toBeNull()
    expect(writes).toEqual([])
  })

  it('refuses anything but its colour on a built-in template', async () => {
    const result = await handleTemplateAction(
      dbWith('freeform'),
      4,
      form({ intent: 'delete-part', partId: '11' }),
      MANAGER,
    )
    expect(result?.kind).toBe('refused')
    expect(writes).toEqual([])
  })

  it('saves the fields for a manager or a responsible: who runs its schedules is set on each schedule template', async () => {
    for (const actor of [MANAGER, RESPONSIBLE]) {
      writes.length = 0
      const result = await handleTemplateAction(
        dbWith('midweek'),
        4,
        // A tab opened before 6a-1b may still post the old responsible fields: they are ignored.
        form({ intent: 'update-template', name: 'Semaine', programmeRoleId: '3', serviceRoleId: 'none' }),
        actor,
      )
      expect(result?.kind).toBe('saved')
      expect(writes).toEqual(['update 4 Semaine'])
    }
  })

  it('saves how a template counts in attendance for a manager, never for a responsible', async () => {
    await handleTemplateAction(
      dbWith('midweek'),
      4,
      form({ intent: 'update-template', attendanceKind: 'midweek' }),
      MANAGER,
    )
    expect(writes).toEqual(['update 4 midweek'])

    writes.length = 0
    await handleTemplateAction(
      dbWith('midweek'),
      4,
      form({ intent: 'update-template', attendanceKind: 'weekend' }),
      RESPONSIBLE,
    )
    expect(writes).toEqual(['update 4'])
  })

  it('names the type’s own responsible for a manager, « none » for no one, never for anyone else (D54)', async () => {
    await handleTemplateAction(
      dbWith('midweek'),
      4,
      form({ intent: 'update-template', responsibleRoleId: '5' }),
      MANAGER,
    )
    expect(writes).toEqual(['responsible 4 5', 'update 4'])

    writes.length = 0
    await handleTemplateAction(
      dbWith('midweek'),
      4,
      form({ intent: 'update-template', responsibleRoleId: 'none' }),
      MANAGER,
    )
    expect(writes).toEqual(['responsible 4 null', 'update 4'])

    writes.length = 0
    await handleTemplateAction(
      dbWith('midweek'),
      4,
      form({ intent: 'update-template', responsibleRoleId: '5' }),
      RESPONSIBLE,
    )
    expect(writes).toEqual(['update 4'])
  })

  // The form sends the field blank while unchanged, so a stored role the list no longer offers is never touched.
  it('leaves the type’s responsible alone when the field comes blank', async () => {
    await handleTemplateAction(
      dbWith('midweek'),
      4,
      form({ intent: 'update-template', responsibleRoleId: '' }),
      MANAGER,
    )
    expect(writes).toEqual(['update 4'])
  })

  it('refuses a role that may not be a type’s responsible, saving nothing else', async () => {
    const result = await handleTemplateAction(
      dbWith('midweek'),
      4,
      form({ intent: 'update-template', name: 'Semaine', responsibleRoleId: '66' }),
      MANAGER,
    )
    expect(result?.kind).toBe('refused')
    expect(writes).toEqual(['responsible 4 66'])
  })

  it('refuses an attendance kind that does not exist', async () => {
    const result = await handleTemplateAction(
      dbWith('midweek'),
      4,
      form({ intent: 'update-template', attendanceKind: 'monthly' }),
      MANAGER,
    )
    expect(result?.kind).toBe('refused')
    expect(writes).toEqual([])
  })

  // A type's parts and services are written from « Modèles de planning » (6a-1c): its page takes none of their intents.
  it.each(['upsert-part', 'delete-part', 'upsert-service-role', 'delete-service-role'])(
    'leaves %s to « Modèles de planning »',
    async intent => {
      expect(await handleTemplateAction(dbWith('midweek'), 4, form({ intent, partId: '11' }), MANAGER)).toBeNull()
      expect(writes).toEqual([])
    },
  )

  // Whoever may change the template's day — its responsible too — brings its untouched events along.
  it('moves the untouched events ahead for a responsible, in the congregation’s zone', async () => {
    const result = await handleTemplateAction(dbWith('study'), 4, form({ intent: 'move-meetings' }), RESPONSIBLE)

    expect(writes).toEqual(['move-meetings 4 Europe/Paris 8'])
    expect(result).toEqual({ kind: 'saved', message: '2 évènements déplacés.' })
  })

  it('never moves the meetings of a built-in template', async () => {
    await handleTemplateAction(dbWith('freeform'), 4, form({ intent: 'move-meetings' }), MANAGER)
    expect(writes).toEqual([])
  })

  it('leaves duplicating and deleting to the managers', async () => {
    expect(await handleTemplateAction(dbWith('midweek'), 4, form({ intent: 'duplicate' }), RESPONSIBLE)).toBeNull()
    expect(await handleTemplateAction(dbWith('midweek'), 4, form({ intent: 'delete' }), RESPONSIBLE)).toBeNull()
    expect(writes).toEqual([])
  })

  it('opens the copy after a manager duplicates the template', async () => {
    const result = await handleTemplateAction(dbWith('midweek'), 4, form({ intent: 'duplicate' }), MANAGER)
    expect(result).toMatchObject({ kind: 'moved', to: '/settings/templates?type=99' })
    expect(writes).toEqual(['duplicate 4'])
  })

  // The schedule templates it uses (6b-2): the managers', like its other fields since 6a-1c.
  it('uses, stops using and orders its schedule templates for a manager', async () => {
    const run = (fields: Record<string, string | string[]>) => {
      const formData = new FormData()
      for (const [name, value] of Object.entries(fields)) {
        for (const each of [value].flat()) formData.append(name, each)
      }
      return handleTemplateAction(dbWith('midweek'), 4, formData, MANAGER)
    }
    expect(await run({ intent: 'use-schedule-template', scheduleTemplateId: '12' })).toMatchObject({ kind: 'saved' })
    expect(await run({ intent: 'stop-schedule-template', scheduleTemplateId: '12' })).toMatchObject({ kind: 'saved' })
    expect(await run({ intent: 'order-schedule-templates', scheduleTemplateId: ['13', '12'] })).toMatchObject({
      kind: 'saved',
    })
    expect(writes).toEqual(['use 4 12', 'stop 4 12', 'order 4 13,12'])
  })

  it('says why a second template of a sort is refused, and takes no id that is not one', async () => {
    const refusal = await handleTemplateAction(
      dbWith('midweek'),
      4,
      form({ intent: 'use-schedule-template', scheduleTemplateId: '66' }),
      MANAGER,
    )
    expect(refusal?.kind).toBe('refused')
    writes.length = 0
    expect(
      await handleTemplateAction(
        dbWith('midweek'),
        4,
        form({ intent: 'use-schedule-template', scheduleTemplateId: 'x' }),
        MANAGER,
      ),
    ).toMatchObject({ kind: 'refused' })
    expect(writes).toEqual([])
  })

  // A list changed meanwhile is said in the panel (409), never taken for a type of another congregation.
  it('says a schedules list changed meanwhile, for each of its intents', async () => {
    for (const [intent, ids] of [
      ['use-schedule-template', ['68']],
      ['stop-schedule-template', ['68']],
      ['order-schedule-templates', ['12', '68']],
    ] as const) {
      const formData = form({ intent })
      for (const id of ids) formData.append('scheduleTemplateId', id)
      const result = await handleTemplateAction(dbWith('midweek'), 4, formData, MANAGER)
      expect(result?.kind).toBe('refused')
      const { data, init } = (
        result as { response: { data: { error: Record<string, string[]> }; init: { status: number } } }
      ).response
      expect(init.status).toBe(409)
      expect(data.error['']).toEqual([m.settings_template_schedules_stale()])
    }
  })

  // D59: « Dans le formulaire », the managers' and the kind's own responsible's, as the rest of the list.
  it('puts a duties template in the event form and takes it out, for a manager or the kind’s responsible', async () => {
    for (const actor of [MANAGER, RESPONSIBLE]) {
      writes.length = 0
      const on = await handleTemplateAction(
        dbWith('midweek'),
        4,
        form({ intent: 'in-form-schedule-template', scheduleTemplateId: '12', inForm: 'true' }),
        actor,
      )
      expect(on?.kind).toBe('saved')
      await handleTemplateAction(
        dbWith('midweek'),
        4,
        form({ intent: 'in-form-schedule-template', scheduleTemplateId: '12', inForm: 'false' }),
        actor,
      )
      expect(writes).toEqual(['in-form 4 12 true', 'in-form 4 12 false'])
    }
  })

  it('refuses « Dans le formulaire » on a programme template, says a list changed meanwhile, never on a built-in type', async () => {
    const status = async (id: string, key = 'midweek') => {
      const result = await handleTemplateAction(
        dbWith(key),
        4,
        form({ intent: 'in-form-schedule-template', scheduleTemplateId: id, inForm: 'true' }),
        MANAGER,
      )
      return (result as { response?: { init: { status: number } } } | null)?.response?.init.status
    }
    expect(await status('69')).toBe(409)
    const refused = await handleTemplateAction(
      dbWith('midweek'),
      4,
      form({ intent: 'in-form-schedule-template', scheduleTemplateId: '69', inForm: 'true' }),
      MANAGER,
    )
    expect((refused as { response: { data: { error: Record<string, string[]> } } }).response.data.error['']).toEqual([
      m.settings_template_schedules_in_form_programme(),
    ])
    expect(await status('68')).toBe(409)
    writes.length = 0
    expect(await status('12', 'freeform')).toBe(403)
    expect(writes).toEqual([])
  })

  it('tells the kind’s responsible whom to ask about an unnamed template, and a manager to name it', async () => {
    const said = async (actor: typeof MANAGER) => {
      const result = await handleTemplateAction(
        dbWith('midweek'),
        4,
        form({ intent: 'use-schedule-template', scheduleTemplateId: '67' }),
        actor,
      )
      return (result as { response: { data: { error: Record<string, string[]> } } }).response.data.error['']
    }
    expect(await said(RESPONSIBLE)).toEqual([m.settings_template_schedules_unnamed_responsible()])
    expect(await said(MANAGER)).toEqual([m.settings_template_schedules_unnamed()])
  })

  // The kind's own responsible decides which schedules its events start with (D54, D70); the route checked the kind.
  it('lets the kind’s responsible choose its schedule templates, and a built-in template takes none', async () => {
    await handleTemplateAction(
      dbWith('midweek'),
      4,
      form({ intent: 'use-schedule-template', scheduleTemplateId: '12' }),
      RESPONSIBLE,
    )
    expect(writes).toEqual(['use 4 12'])
    writes.length = 0
    const intents = ['use-schedule-template', 'stop-schedule-template', 'order-schedule-templates']
    for (const intent of intents) {
      expect(
        (await handleTemplateAction(dbWith('freeform'), 4, form({ intent, scheduleTemplateId: '12' }), MANAGER))?.kind,
      ).toBe('refused')
    }
    expect(writes).toEqual([])
  })

  // Its length (D14, D59), the kind's responsible's call too (D70); several days never on a counted kind (D23).
  describe('its length', () => {
    it('makes an uncounted kind last whole days, after its other fields, for a manager or its responsible', async () => {
      for (const actor of [MANAGER, RESPONSIBLE]) {
        writes.length = 0
        const result = await handleTemplateAction(
          kindWith({ durationDays: 1, attendanceKind: 'none' }),
          4,
          form({ intent: 'update-template', wholeDays: 'true', durationDays: '7' }),
          actor,
        )
        expect(result?.kind).toBe('saved')
        expect(writes).toEqual(['update 4', 'duration 4 true 7'])
      }
    })

    it('refuses several days to a kind counted, or about to be, writing nothing', async () => {
      for (const [saved, posted] of [
        [
          { durationDays: 1, attendanceKind: 'midweek' },
          { wholeDays: 'true', durationDays: '3' },
        ],
        [
          { durationDays: 1, attendanceKind: 'none' },
          { wholeDays: 'true', durationDays: '3', attendanceKind: 'midweek' },
        ],
        [{ durationDays: 3, attendanceKind: 'none' }, { attendanceKind: 'weekend' }],
      ] as const) {
        writes.length = 0
        const result = await handleTemplateAction(
          kindWith(saved),
          4,
          form({ intent: 'update-template', ...posted }),
          MANAGER,
        )
        expect(result?.kind).toBe('refused')
        expect(writes).toEqual([])
      }
    })

    it('shortens to one day before attendance counts, so the database accepts each step', async () => {
      const result = await handleTemplateAction(
        kindWith({ durationDays: 7, attendanceKind: 'none' }),
        4,
        form({ intent: 'update-template', wholeDays: 'false', attendanceKind: 'midweek' }),
        MANAGER,
      )
      expect(result?.kind).toBe('saved')
      expect(writes).toEqual(['duration 4 false 1', 'update 4 midweek'])
    })

    it('refuses a number of days out of range before writing anything', async () => {
      for (const durationDays of ['40', '0', '-2']) {
        writes.length = 0
        const result = await handleTemplateAction(
          kindWith({ durationDays: 1, attendanceKind: 'none' }),
          4,
          form({ intent: 'update-template', name: 'Nettoyage', wholeDays: 'true', durationDays }),
          MANAGER,
        )
        expect(result?.kind).toBe('refused')
        // Said where the panel says refusals.
        expect(JSON.stringify(result)).toContain(
          `"":[${JSON.stringify(m.settings_template_duration_days({ max: 31 }))}`,
        )
        expect(writes).toEqual([])
      }
    })

    // A type coming back every week fits in its week (user, 2026-11-30): more than 7 days is refused, as saved.
    it('refuses more than 7 days to a type coming back every week, writing nothing', async () => {
      const weekly = {
        eventTemplate: {
          findFirst: vi.fn(async () => ({
            key: 'cleaning',
            weekDay: 1,
            wholeDays: true,
            durationDays: 7,
            attendanceKind: 'none',
          })),
        },
        $executeRawUnsafe: vi.fn(async () => undefined),
      } as never
      writes.length = 0
      const result = await handleTemplateAction(
        weekly,
        4,
        form({ intent: 'update-template', wholeDays: 'true', durationDays: '8' }),
        MANAGER,
      )
      expect(result?.kind).toBe('refused')
      expect(JSON.stringify(result)).toContain(
        JSON.stringify(m.settings_template_duration_week({ max: 7 })).slice(1, -1),
      )
      expect(writes).toEqual([])
    })

    // The kind's responsible doesn't decide how it counts: posting « Non comptée » doesn't get round D23.
    it('refuses its responsible several days on a counted kind, whatever attendance they post', async () => {
      const result = await handleTemplateAction(
        kindWith({ durationDays: 1, attendanceKind: 'midweek' }),
        4,
        form({ intent: 'update-template', wholeDays: 'true', durationDays: '3', attendanceKind: 'none' }),
        RESPONSIBLE,
      )
      expect(result?.kind).toBe('refused')
      expect(writes).toEqual([])
    })

    // They can't see « Assistance »: their refusal says who can change it, not to change it themselves.
    it('words the counted refusal for who may change attendance', async () => {
      const text = async (actor: typeof MANAGER) =>
        JSON.stringify(
          await handleTemplateAction(
            kindWith({ durationDays: 1, attendanceKind: 'midweek' }),
            4,
            form({ intent: 'update-template', wholeDays: 'true', durationDays: '3' }),
            actor,
          ),
        )
      expect(await text(MANAGER)).toContain(JSON.stringify(m.settings_template_duration_counted()).slice(1, -1))
      expect(await text(RESPONSIBLE)).toContain(
        JSON.stringify(m.settings_template_duration_counted_responsible()).slice(1, -1),
      )
    })

    // Every refusal leaves the type as it was: what was written before it is rolled back with it.
    it('rolls back a length already written when the responsible is refused after it', async () => {
      statements.length = 0
      writes.length = 0
      const result = await handleTemplateAction(
        kindWith({ durationDays: 7, attendanceKind: 'none' }),
        4,
        form({ intent: 'update-template', wholeDays: 'false', responsibleRoleId: '66' }),
        MANAGER,
      )
      expect(result?.kind).toBe('refused')
      // The shorter length and the refused responsible, both inside the savepoint it rolls back to.
      expect(writes).toEqual(['duration 4 false 1', 'responsible 4 66'])
      expect(statements).toEqual(['SAVEPOINT after 0', 'ROLLBACK TO SAVEPOINT after 2'])
    })

    it('rolls back the other fields when a longer length is refused after them', async () => {
      statements.length = 0
      writes.length = 0
      const result = await handleTemplateAction(
        kindWith({ durationDays: 1, attendanceKind: 'none' }),
        4,
        form({ intent: 'update-template', name: 'Nettoyage', wholeDays: 'true', durationDays: '13' }),
        MANAGER,
      )
      expect(result?.kind).toBe('refused')
      expect(writes).toEqual(['update 4 Nettoyage', 'duration 4 true 13'])
      expect(statements).toEqual(['SAVEPOINT after 0', 'ROLLBACK TO SAVEPOINT after 2'])
    })

    it('saves in one savepoint it releases', async () => {
      statements.length = 0
      writes.length = 0
      await handleTemplateAction(
        kindWith({ durationDays: 1, attendanceKind: 'none' }),
        4,
        form({ intent: 'update-template', wholeDays: 'true', durationDays: '3' }),
        MANAGER,
      )
      expect(statements).toEqual(['SAVEPOINT after 0', 'RELEASE SAVEPOINT after 2'])
    })

    // A type made to come back every week, keeping more than 7 days: refused as saved, whichever changed.
    it('refuses a weekday to a type of more than 7 days, writing nothing', async () => {
      const oneOff = {
        eventTemplate: {
          findFirst: vi.fn(async () => ({
            key: 'convention',
            weekDay: null,
            wholeDays: true,
            durationDays: 10,
            attendanceKind: 'none',
          })),
        },
        $executeRawUnsafe: vi.fn(async () => undefined),
      } as never
      writes.length = 0
      const result = await handleTemplateAction(oneOff, 4, form({ intent: 'update-template', weekDay: '1' }), MANAGER)
      expect(result?.kind).toBe('refused')
      expect(writes).toEqual([])
    })
  })
})
