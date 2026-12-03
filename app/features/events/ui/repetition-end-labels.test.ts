import { describe, expect, it } from 'vitest'
import type { RepetitionEnd } from '~/features/events/server/repetition-end.queries'
import { endPreview } from './repetition-end-labels'

const TODAY = '2026-12-03'
const NOW = new Date('2026-12-03T09:00:00Z')

const event = (
  id: number,
  day: string,
  state: 'untouched' | 'prepared' | 'own' | 'counted' = 'untouched',
  told: number[] = [],
) => ({
  id,
  startDate: new Date(`${day}T08:30:00Z`),
  endDate: new Date(`${day}T10:00:00Z`),
  allDay: false,
  occurrenceDay: day,
  state,
  told,
})
const rule = (
  id: number,
  validFrom: string,
  validUntil: string | null,
  named: number[] = [],
  unheard: number[] = [],
) => ({
  id,
  weekDay: 3,
  validFrom,
  validUntil,
  named,
  unheard,
})
const end = (overrides: Partial<RepetitionEnd> = {}): RepetitionEnd => ({
  kindId: 1,
  follows: null,
  chain: [rule(1, '2026-11-04', null, [10])],
  events: [
    event(1, '2026-12-03', 'prepared', [11]),
    event(2, '2026-12-09', 'untouched', [10]),
    event(3, '2026-12-16', 'prepared', [11, 12]),
    event(4, '2026-12-23', 'own', [13]),
    event(5, '2026-12-30', 'counted', [14]),
  ],
  ...overrides,
})
const lines = (lastDay: string | null, of = end()) =>
  endPreview(of, lastDay, { today: TODAY, now: NOW, timeZone: 'Europe/Paris' })

describe('endPreview', () => {
  it('says what goes, what stays and how many are told, the people it names counted once', () => {
    expect(lines('2026-12-08')).toEqual({
      does: 'stop',
      lines: [
        '2 évènements supprimés, dont 1 préparé, avec leurs plannings.',
        '1 évènement qui a ses propres valeurs reste (mer. 23 déc.).',
        '1 évènement dont l’assistance est saisie reste (mer. 30 déc.).',
        '3 personnes sont prévenues par e-mail.',
      ],
    })
  })

  it('says it of one event, prepared or not', () => {
    const one = (state: 'untouched' | 'prepared') =>
      lines('2026-12-08', end({ chain: [rule(1, '2026-11-04', null)], events: [event(1, '2026-12-09', state)] }))
        .lines[0]
    expect(one('untouched')).toBe('1 évènement supprimé, avec ses plannings.')
    expect(one('prepared')).toBe('1 évènement préparé supprimé, avec ses plannings.')
  })

  it('counts nobody about to be told of a repetition that never takes place', () => {
    const chain = [rule(1, '2027-01-06', null, [10, 11], [11])]
    expect(lines('2026-12-03', end({ chain, events: [] })).lines.at(-1)).toBe('1 personne est prévenue par e-mail.')
  })

  it('counts nobody about to be told of one none of whose days came', () => {
    const chain = [rule(1, '2026-12-03', null, [10], [10])]
    expect(lines('2026-12-08', end({ chain, events: [] })).lines.at(-1)).toBe('Personne n’est prévenu.')
    expect(lines('2026-12-31', end({ chain, events: [] })).lines.at(-1)).toBe('1 personne est prévenue par e-mail.')
  })

  it('says another takes over on its own row, and stays', () => {
    const of = end({ chain: [rule(1, '2026-11-04', '2027-02-28')], follows: '2027-03-01', events: [] })
    const line = 'Une autre récurrence du type commence le 1 mars 2027 : elle reste.'
    expect(lines('2026-12-08', of).lines).toContain(line)
    expect(lines(null, of).lines).toContain(line)
  })

  it('says when nothing goes and nobody is told', () => {
    expect(lines('2027-03-01', end({ chain: [rule(1, '2026-11-04', null)] })).lines).toEqual([
      'Aucun évènement à supprimer.',
      'Personne n’est prévenu.',
    ])
  })

  it('says the change to come goes with it', () => {
    const chain = [rule(1, '2026-11-04', '2027-01-05'), rule(2, '2027-01-06', null)]
    expect(lines('2026-12-08', end({ chain, events: [] })).lines).toEqual([
      'Le changement à venir, à partir du 6 janv. 2027, disparaît aussi.',
      'Aucun évènement à supprimer.',
      'Personne n’est prévenu.',
    ])
  })

  it('says one that has not started is deleted', () => {
    const chain = [rule(1, '2027-01-06', null)]
    expect(lines('2026-12-03', end({ chain, events: [event(1, '2027-01-06')] }))).toEqual({
      does: 'remove',
      lines: [
        'Elle n’a pas commencé : la récurrence est supprimée.',
        '1 évènement supprimé, avec ses plannings.',
        'Personne n’est prévenu.',
      ],
    })
  })

  it('says the event already begun stays', () => {
    expect(
      lines(
        '2026-12-03',
        end({
          chain: [rule(1, '2026-11-04', null)],
          events: [{ ...event(1, '2026-12-04'), startDate: new Date('2026-12-03T08:30:00Z') }],
        }),
      ).lines,
    ).toEqual([
      'Aucun évènement à supprimer.',
      '1 évènement déjà commencé reste (jeu. 3 déc.).',
      'Personne n’est prévenu.',
    ])
  })

  it('names three of the events that stay at most', () => {
    const events = ['2026-12-09', '2026-12-16', '2026-12-23', '2026-12-30'].map((day, index) =>
      event(index, day, 'own'),
    )
    expect(lines('2026-12-08', end({ events })).lines[1]).toBe(
      '4 évènements qui ont leurs propres valeurs restent (mer. 9 déc., mer. 16 déc., mer. 23 déc.…).',
    )
  })

  it('says its weeks come back, on a later day or none, and nothing for the end it has', () => {
    const ending = end({ chain: [rule(1, '2026-11-04', '2026-12-31')] })
    expect(lines('2027-01-31', ending)).toEqual({
      does: 'lengthen',
      lines: [
        'Après le 31 déc., ses évènements reviennent chaque semaine jusqu’au 31 janv. 2027 ; ils se créent dans la nuit, deux mois à l’avance.',
      ],
    })
    expect(lines(null, ending)).toEqual({
      does: 'lengthen',
      lines: [
        'Après le 31 déc., ses évènements reviennent chaque semaine ; ils se créent dans la nuit, deux mois à l’avance.',
      ],
    })
    expect(lines('2026-12-31', ending)).toEqual({ does: 'same', lines: [] })
    expect(lines('2026-12-02', ending)).toEqual({ does: 'same', lines: [] })
  })
})
