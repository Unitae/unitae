import { describe, expect, it } from 'vitest'

import { isSelectableRow } from './programme-list.type'
import { type ListedEvent, type ListedSchedule, type ListRights, listRow } from './programme-list-row'

const NOW = new Date('2027-03-10T12:00:00Z')

const event = (overrides: Partial<ListedEvent> = {}): ListedEvent => ({
  id: 1,
  name: 'Réunion du week-end',
  startDate: new Date('2027-03-14T09:00:00Z'),
  endDate: new Date('2027-03-14T10:45:00Z'),
  allDay: false,
  kind: { id: 4, name: 'Réunion du week-end', color: '#2a7' },
  awaitingProgramme: false,
  repeated: true,
  midweek: false,
  workbookCovered: false,
  proposesWorkbook: false,
  ...overrides,
})

const PROGRAMME = 11
const SERVICES = 12
const CLEANING = 13

const schedule = (id: number, overrides: Partial<ListedSchedule> = {}): ListedSchedule => ({
  id,
  name: null,
  kind: id === PROGRAMME ? 'programme' : 'duty',
  status: 'published',
  slots: { total: 3, filled: 3, flagged: 0 },
  holder: null,
  workbookFilledAt: null,
  ...overrides,
})

const NONE: ListRights = {
  canEdit: false,
  canDelete: false,
  canPublish: false,
  canAssignParts: false,
  canAssignServices: false,
  opensForDuties: false,
  fillsDuties: [],
  changesProgramme: false,
}

/** « Gérer » and « Publier »: every right, every schedule theirs. */
const MANAGER: ListRights = {
  canEdit: true,
  canDelete: true,
  canPublish: true,
  canAssignParts: true,
  canAssignServices: true,
  opensForDuties: true,
  fillsDuties: [],
  changesProgramme: true,
}
/** The kind's responsible: changes the event, no right on its schedules. */
const KIND_RESPONSIBLE: ListRights = { ...NONE, canEdit: true, canDelete: true }
/** The responsible of one duties schedule's template, the cleaning: fills and publishes that one only. */
const CLEANING_RESPONSIBLE: ListRights = { ...NONE, opensForDuties: true, fillsDuties: [CLEANING] }
/** « Publier les programmes » alone: sees every draft, fills nothing. */
const PUBLISHER: ListRights = { ...NONE, canPublish: true }
/** « Attribuer » alone: fills every schedule, publishes none. */
const ASSIGNER: ListRights = { ...NONE, canAssignParts: true, canAssignServices: true, opensForDuties: true }

const row = (
  rights: ListRights,
  schedules: ListedSchedule[],
  {
    publishable = rights === MANAGER || rights === PUBLISHER ? schedules.map(each => each.id) : [],
    listed = event(),
    mayAddSchedule = false,
    canRelease = false,
  }: { publishable?: number[]; listed?: ListedEvent; mayAddSchedule?: boolean; canRelease?: boolean } = {},
) =>
  listRow({
    event: listed,
    schedules,
    rights,
    publishable: new Set(publishable),
    mayAddSchedule,
    actions: { canRelease, canUnrelease: false },
    now: NOW,
  })

const chipIds = (built: ReturnType<typeof listRow>) => built?.schedules.map(chip => chip.id)

describe('an events list row', () => {
  const draftServices = schedule(SERVICES, { status: 'draft', slots: { total: 4, filled: 2, flagged: 0 } })
  const draftCleaning = schedule(CLEANING, { status: 'draft', slots: { total: 1, filled: 0, flagged: 0 } })

  it('shows a chip for each schedule the reader sees, and none for a draft they may not act on', () => {
    const schedules = [schedule(PROGRAMME), draftServices, draftCleaning]

    expect(chipIds(row(MANAGER, schedules))).toEqual([PROGRAMME, SERVICES, CLEANING])
    expect(chipIds(row(PUBLISHER, schedules))).toEqual([PROGRAMME, SERVICES, CLEANING])
    expect(chipIds(row(NONE, schedules))).toEqual([PROGRAMME])
    expect(chipIds(row(KIND_RESPONSIBLE, schedules))).toEqual([PROGRAMME])
    expect(chipIds(row(CLEANING_RESPONSIBLE, schedules, { publishable: [CLEANING] }))).toEqual([PROGRAMME, CLEANING])
  })

  it('lists every event the reader may see: a draft schedule shows only to who may act on it', () => {
    const schedules = [schedule(PROGRAMME, { status: 'draft' })]

    expect(row(NONE, schedules)).not.toBeNull()
    expect(row(NONE, schedules)?.schedules).toEqual([])
    expect(row(KIND_RESPONSIBLE, schedules)?.schedules).toEqual([])
    expect(row(MANAGER, schedules)).not.toBeNull()
  })

  it('counts nothing on a duties schedule beside theirs that is not theirs', () => {
    const services = schedule(SERVICES, { slots: { total: 4, filled: 2, flagged: 1 } })
    const built = row(CLEANING_RESPONSIBLE, [services, schedule(CLEANING)], { publishable: [CLEANING] })

    expect(built?.schedules.map(chip => [chip.id, chip.absent])).toEqual([
      [SERVICES, 0],
      [CLEANING, 0],
    ])
    expect(built?.toPrepare).toBe(false)
  })

  it('counts absences only for who may reassign them, and only before the event', () => {
    const away = { total: 3, filled: 3, flagged: 1 }
    const schedules = [schedule(PROGRAMME, { slots: away }), schedule(CLEANING, { slots: { ...away, total: 1 } })]
    const absent = (built: ReturnType<typeof listRow>) => built?.schedules.map(chip => chip.absent)

    expect(absent(row(MANAGER, schedules))).toEqual([1, 1])
    expect(absent(row(CLEANING_RESPONSIBLE, schedules, { publishable: [CLEANING] }))).toEqual([0, 1])
    expect(absent(row(PUBLISHER, schedules))).toEqual([0, 0])
    expect(absent(row(NONE, schedules))).toEqual([0, 0])
    const held = event({ startDate: new Date('2027-03-10T09:00:00Z'), endDate: new Date('2027-03-10T13:00:00Z') })
    expect(absent(row(MANAGER, schedules, { listed: held }))).toEqual([0, 0])
  })

  describe('« À préparer »', () => {
    it('holds a draft the reader may publish, a slot they may fill, or someone absent they may replace', () => {
      expect(row(MANAGER, [schedule(PROGRAMME, { status: 'draft' })])?.toPrepare).toBe(true)
      expect(row(MANAGER, [schedule(PROGRAMME, { slots: { total: 3, filled: 2, flagged: 0 } })])?.toPrepare).toBe(true)
      expect(row(MANAGER, [schedule(PROGRAMME, { slots: { total: 3, filled: 3, flagged: 1 } })])?.toPrepare).toBe(true)
      expect(row(MANAGER, [schedule(PROGRAMME), schedule(SERVICES)])?.toPrepare).toBe(false)
    })

    it('holds nothing the reader cannot prepare', () => {
      const open = schedule(PROGRAMME, { slots: { total: 3, filled: 1, flagged: 1 } })

      expect(row(NONE, [open])?.toPrepare).toBe(false)
      expect(row(KIND_RESPONSIBLE, [open])?.toPrepare).toBe(false)
      // Publishing a published schedule is done; filling it is not theirs.
      expect(row(PUBLISHER, [open])?.toPrepare).toBe(false)
      expect(row(PUBLISHER, [schedule(PROGRAMME, { status: 'draft' })])?.toPrepare).toBe(true)
      expect(row(CLEANING_RESPONSIBLE, [open, schedule(CLEANING)], { publishable: [CLEANING] })?.toPrepare).toBe(false)
      expect(row(CLEANING_RESPONSIBLE, [open, draftCleaning], { publishable: [CLEANING] })?.toPrepare).toBe(true)
    })

    it('holds a full draft only for who may publish it, an open slot for who may fill it', () => {
      const full = schedule(PROGRAMME, { status: 'draft' })
      const open = schedule(PROGRAMME, { status: 'draft', slots: { total: 3, filled: 2, flagged: 0 } })

      expect(row(ASSIGNER, [full])).toMatchObject({ schedules: [{ id: PROGRAMME }], toPrepare: false })
      expect(row(ASSIGNER, [open])?.toPrepare).toBe(true)
      expect(row(CLEANING_RESPONSIBLE, [schedule(CLEANING, { status: 'draft' })], { publishable: [] })?.toPrepare).toBe(
        false,
      )
    })

    it('holds an empty draft for who may publish it, not for who fills it alone', () => {
      const empty = schedule(PROGRAMME, { status: 'draft', slots: { total: 0, filled: 0, flagged: 0 } })

      expect(row(MANAGER, [empty])?.toPrepare).toBe(true)
      expect(row(ASSIGNER, [empty])?.toPrepare).toBe(false)
    })

    it('never prepares an event holding no schedule: it has nothing to publish', () => {
      expect(row(MANAGER, [], { canRelease: true })).toMatchObject({ toPrepare: false })
      expect(row(KIND_RESPONSIBLE, [])).toMatchObject({ toPrepare: false })
    })

    it('holds no event already over, nor one without schedules', () => {
      const over = event({ startDate: new Date('2027-03-07T09:00:00Z'), endDate: new Date('2027-03-07T10:45:00Z') })

      expect(row(MANAGER, [schedule(PROGRAMME, { status: 'draft' })], { listed: over })).toMatchObject({
        over: true,
        toPrepare: false,
      })
      expect(row(MANAGER, [], { mayAddSchedule: true })?.toPrepare).toBe(false)
    })
  })

  it('offers « Ajouter un planning » only on an event holding no schedule, to who may add one, before it ends', () => {
    expect(row(MANAGER, [], { mayAddSchedule: true })?.canAddSchedule).toBe(true)
    const over = event({ startDate: new Date('2027-03-07T09:00:00Z'), endDate: new Date('2027-03-07T10:45:00Z') })
    expect(row(MANAGER, [], { mayAddSchedule: true, listed: over })?.canAddSchedule).toBe(false)
    expect(row(KIND_RESPONSIBLE, [], { mayAddSchedule: false })?.canAddSchedule).toBe(false)
    // A draft the reader cannot see is still a schedule: the event is not without.
    expect(row(NONE, [draftServices], { mayAddSchedule: true })).toMatchObject({ schedules: [], canAddSchedule: false })
  })

  // The list's bulk bar counts the drafts a reader sees, and those they may publish.
  it('tells which schedules the reader may publish or withdraw', () => {
    const schedules = [schedule(PROGRAMME, { status: 'draft' }), schedule(CLEANING, { status: 'draft' })]
    const mayPublish = (built: ReturnType<typeof listRow>) => built?.schedules.map(chip => [chip.id, chip.mayPublish])

    expect(mayPublish(row(MANAGER, schedules))).toEqual([
      [PROGRAMME, true],
      [CLEANING, true],
    ])
    expect(mayPublish(row(CLEANING_RESPONSIBLE, schedules, { publishable: [CLEANING] }))).toEqual([[CLEANING, true]])
    expect(mayPublish(row(ASSIGNER, schedules))).toEqual([
      [PROGRAMME, false],
      [CLEANING, false],
    ])
  })

  it('names the holder of a schedule with one slot held, and of no other', () => {
    const group = { group: 'Sud' }
    const holderOf = (slots: ListedSchedule['slots']) =>
      row(MANAGER, [schedule(CLEANING, { slots, holder: group })])?.schedules[0]?.holder

    expect(holderOf({ total: 1, filled: 1, flagged: 0 })).toEqual(group)
    expect(holderOf({ total: 1, filled: 0, flagged: 0 })).toBeNull()
    expect(holderOf({ total: 2, filled: 2, flagged: 0 })).toBeNull()
  })

  it('carries what the row shows of the event, and nothing else', () => {
    const built = row(MANAGER, [schedule(PROGRAMME, { name: 'Vie et ministère' })])

    expect(built).toEqual({
      id: 1,
      name: 'Réunion du week-end',
      startDate: new Date('2027-03-14T09:00:00Z'),
      endDate: new Date('2027-03-14T10:45:00Z'),
      allDay: false,
      kind: { id: 4, name: 'Réunion du week-end', color: '#2a7' },
      repeated: true,
      schedules: [
        {
          id: PROGRAMME,
          name: 'Vie et ministère',
          kind: 'programme',
          published: true,
          total: 3,
          filled: 3,
          absent: 0,
          holder: null,
          mayPublish: true,
        },
      ],
      workbook: null,
      canAddSchedule: false,
      toPrepare: false,
      over: false,
      awaitingProgramme: false,
      canEdit: true,
      canDelete: true,
      canRelease: false,
      canUnrelease: false,
      printsSlips: false,
    })
  })

  // What the list's « S-89 slips » acts on, and what makes a row selectable for whoever only assigns.
  it('offers the slips of a published midweek programme to whoever fills its parts', () => {
    const slips = (rights: ListRights, midweek: boolean, status: string) => {
      const built = row(rights, [schedule(PROGRAMME, { status })], { listed: event({ midweek }) })
      return [built.printsSlips, isSelectableRow(built)]
    }

    expect(slips(ASSIGNER, true, 'published')).toEqual([true, true])
    expect(slips(ASSIGNER, true, 'draft')).toEqual([false, false])
    expect(slips(ASSIGNER, false, 'published')).toEqual([false, false])
    expect(slips(CLEANING_RESPONSIBLE, true, 'published')).toEqual([false, false])
  })
})
