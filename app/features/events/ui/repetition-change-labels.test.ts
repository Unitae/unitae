import { describe, expect, it } from 'vitest'
import { eventDatesOf } from '~/features/events/model/event-days'
import type { ComingEvent, EventState } from '~/features/events/model/repetition-change'
import { type ChangeDraft, changeRows } from './repetition-change-labels'

const PARIS = 'Europe/Paris'
const TIMED = { wholeDays: false, durationDays: 1 }
const WEDNESDAY = { weekDay: 3, startTime: '09:30', endTime: '11:00' }

function event(id: number, day: string, state: EventState = 'untouched', terms = WEDNESDAY): ComingEvent {
  return { id, occurrenceDay: day, state, ...eventDatesOf({ ...TIMED, ...terms }, day, PARIS) }
}

const COMING = {
  events: [
    event(1, '2026-12-02'),
    event(2, '2026-12-09'),
    event(3, '2026-12-16', 'prepared'),
    event(4, '2026-12-23', 'own', { ...WEDNESDAY, startTime: '14:00', endTime: '15:30' }),
    event(5, '2027-01-06', 'counted'),
  ],
  taken: [],
  deleted: ['2026-12-30'],
}

const rows = (draft: Partial<ChangeDraft> = {}) => {
  const all = changeRows({
    coming: COMING,
    kind: TIMED,
    before: { ...WEDNESDAY, validFrom: '2026-11-04', validUntil: null },
    draft: { ...WEDNESDAY, from: '2026-12-02', movePrepared: false, changes: 1, ...draft },
    timeZone: PARIS,
    now: new Date('2026-11-30T09:00:00Z'),
  })
  return all.rows.map(row => `${row.when} | ${row.what}`)
}

describe('changeRows', () => {
  // No phantom changes: until the person edits something, only what each event is.
  it('says nothing of a change before there is one', () => {
    expect(rows({ changes: 0 })).toEqual([
      'mer. 2 déc. | ',
      'mer. 9 déc. | ',
      'mer. 16 déc. | préparé',
      'mer. 23 déc. | a ses propres valeurs',
      'mer. 30 déc. | supprimé · ne revient pas',
      'mer. 6 janv. | assistance saisie',
    ])
  })

  it('says where each goes, and what stays, from the date on', () => {
    expect(rows({ weekDay: 1, from: '2026-12-02' })).toEqual([
      'mer. 2 déc. | reste ce jour-là : le lundi est avant le 2 déc.',
      'mer. 9 déc. | → lun. 7 déc.',
      'mer. 16 déc. | déjà préparé · pas de changement',
      'mer. 23 déc. | a ses propres valeurs · les garde',
      'mer. 30 déc. | supprimé · ne revient pas',
      'mer. 6 janv. | assistance saisie · ne bouge pas',
    ])
    expect(rows({ weekDay: 1, movePrepared: true })[2]).toBe('mer. 16 déc. | préparé → lun. 14 déc.')
    expect(rows({ startTime: '10:00', endTime: '11:30' })[1]).toBe('mer. 9 déc. | → 10:00 – 11:30')
    expect(rows({ weekDay: 5, startTime: '10:00', endTime: '11:30' })[1]).toBe(
      'mer. 9 déc. | → ven. 11 déc., 10:00 – 11:30',
    )
  })

  it('says it takes the new values when only they change, and lists nothing before the date', () => {
    expect(rows({ from: '2026-12-09' }).slice(0, 2)).toEqual([
      'mer. 9 déc. | prendra les nouvelles valeurs',
      'mer. 16 déc. | préparé · prendra les nouvelles valeurs',
    ])
  })

  it('counts the prepared events a change would move, none when it moves nothing', () => {
    const asked = (draft: Partial<ChangeDraft>) =>
      changeRows({
        coming: COMING,
        kind: TIMED,
        before: { ...WEDNESDAY, validFrom: '2026-11-04', validUntil: null },
        draft: { ...WEDNESDAY, from: '2026-12-02', movePrepared: false, changes: 1, ...draft },
        timeZone: PARIS,
        now: new Date('2026-11-30T09:00:00Z'),
      }).prepared
    expect(asked({ weekDay: 1 })).toBe(1)
    expect(asked({ weekDay: 1, movePrepared: true })).toBe(1)
    expect(asked({})).toBe(0)
    expect(asked({ changes: 0 })).toBe(0)
    expect(asked({ weekDay: 1, from: '2026-12-17' })).toBe(0)
  })

  it('says why one stays when its new time is past or its new day after the end', () => {
    const { rows } = changeRows({
      coming: {
        events: [event(1, '2026-12-01', 'untouched', { ...WEDNESDAY, weekDay: 2 }), event(2, '2026-12-29')],
        taken: [],
        deleted: [],
      },
      kind: TIMED,
      before: { ...WEDNESDAY, weekDay: 2, validFrom: '2026-11-03', validUntil: '2026-12-30' },
      draft: { weekDay: 1, startTime: '09:30', endTime: '11:00', from: '2026-11-30', movePrepared: false, changes: 1 },
      timeZone: PARIS,
      now: new Date('2026-11-30T09:00:00Z'),
    })
    expect(rows.map(row => row.what)).toEqual([
      'sa nouvelle heure est déjà passée · pas de changement',
      '→ lun. 28 déc.',
    ])
    const late = changeRows({
      coming: { events: [event(2, '2026-12-28', 'untouched', { ...WEDNESDAY, weekDay: 1 })], taken: [], deleted: [] },
      kind: TIMED,
      before: { ...WEDNESDAY, weekDay: 1, validFrom: '2026-11-02', validUntil: '2026-12-30' },
      draft: { weekDay: 5, startTime: '09:30', endTime: '11:00', from: '2026-12-21', movePrepared: false, changes: 1 },
      timeZone: PARIS,
      now: new Date('2026-11-30T09:00:00Z'),
    })
    expect(late.rows.map(row => row.what)).toEqual(['reste ce jour-là : sa récurrence s’arrête le 30 déc.'])
  })

  // A date or an hour being typed is not one yet: the list says what each event is, never fails.
  it.each([{ from: '' }, { startTime: '' }, { endTime: '1' }])('waits for a whole date and hours (%o)', draft => {
    expect(rows({ weekDay: 1, ...draft })[2]).toBe('mer. 16 déc. | préparé')
  })
})
