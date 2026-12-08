// The kinds of the second design round, as the design canvas draws them (TourB-Type, TourB-Repetitions-Options,
// TourB-Public): « Réunion pour la prédication » with eight recurrences and one by group on Sunday, for that group
// only; « Semaine de nettoyage » by group; « Témoignage public » with its points by group. Pure: the seed writes them.
import type { EventFormatValue } from '../../features/events/model/event-format.type'
import type { Congregation } from './people'
import type { Random } from './random'

export type FieldServiceFormat = 'Sur place' | 'Hybride' | 'Visioconférence'

/** The event format of a field service meeting, from its « Format » answer. */
export function eventFormatOf(format: FieldServiceFormat): EventFormatValue {
  switch (format) {
    case 'Sur place':
      return 'OnSite'
    case 'Hybride':
      return 'Hybrid'
    case 'Visioconférence':
      return 'Remote'
  }
}

export const FIELD_SERVICE = {
  name: 'Réunion pour la prédication',
  fields: {
    place: { name: 'Lieu', type: 'text', showOnDocuments: true },
    format: {
      name: 'Format',
      type: 'choice',
      options: ['Sur place', 'Hybride', 'Visioconférence'],
      showOnDocuments: true,
    },
    note: { name: 'Note pour les conducteurs', type: 'longText', showOnDocuments: false },
  },
  schedule: 'Conducteurs',
  duty: 'Conducteur',
} as const

export const CLEANING = {
  name: 'Semaine de nettoyage',
  days: 7,
  /** Its weeks start on Monday. */
  weekDay: 1,
  field: { name: 'Consignes de la semaine', type: 'longText', showOnDocuments: true },
  instructions: 'Salle principale, toilettes et entrée. Les clés sont chez le coordinateur du nettoyage.',
  schedule: 'Nettoyage',
  duty: 'Groupe chargé',
} as const

export const WITNESSING = {
  name: 'Témoignage public',
  days: 2,
  /** Saturday and Sunday. */
  weekDay: 6,
  schedule: 'Points de témoignage',
} as const

export const WITNESSING_POINTS = ['Marché couvert', 'Gare', 'Parvis de la mairie'] as const

/** The new kinds' own source, apart from the congregation's: its people and logins keep their draws. */
export const NEW_KINDS_SEED = 0x7f26

/** One field service recurrence: its weekly slot, where and how it meets, who conducts it, and the group it is for. */
export interface FieldServiceRule {
  weekDay: number
  start: string
  end: string
  place: string
  format: FieldServiceFormat
  /** Index in the congregation's people. */
  conductor: number
  /** Index in its groups: a meeting for that group only (« Pour qui »); none, for everyone. */
  group: number | null
}

type Where = 'home' | 'hall' | 'online'

// The week's slots, as TourB-Repetitions-Options lists them.
const SLOTS: { weekDay: number; start: string; end: string; where: Where; format: FieldServiceFormat }[] = [
  { weekDay: 1, start: '17:45', end: '18:45', where: 'home', format: 'Sur place' },
  { weekDay: 2, start: '09:30', end: '11:00', where: 'hall', format: 'Sur place' },
  { weekDay: 3, start: '09:30', end: '11:00', where: 'home', format: 'Sur place' },
  { weekDay: 3, start: '17:45', end: '18:45', where: 'hall', format: 'Hybride' },
  { weekDay: 4, start: '09:30', end: '11:00', where: 'hall', format: 'Sur place' },
  { weekDay: 5, start: '09:30', end: '11:00', where: 'home', format: 'Sur place' },
  { weekDay: 6, start: '09:30', end: '11:00', where: 'hall', format: 'Hybride' },
  { weekDay: 6, start: '14:00', end: '15:00', where: 'online', format: 'Visioconférence' },
]

const HALL = 'Salle du Royaume'
const ONLINE = 'Zoom'
const atHome = (lastname: string) => `Chez la famille ${lastname.toUpperCase()}`

/**
 * The field service recurrences: the week's eight slots, each conducted by an elder or a ministerial servant still in
 * the congregation, those at home at a family of it; then one on Sunday morning by group, for that group, at its
 * overseer's home and conducted by him (his assistant when he cannot). Draws from `random` only.
 */
export function planNewKinds(random: Random, congregation: Pick<Congregation, 'people' | 'groups'>) {
  const { people, groups } = congregation
  const here = people.filter(person => person.leftAt == null && !person.goesInactive && !person.anonymized)
  const appointed = random.shuffle(here.filter(person => person.isMale && (person.isHelder || person.isServant)))
  if (appointed.length === 0) throw new Error('The demo congregation has no appointed brother to conduct')
  const families = random.shuffle([...new Set(here.map(person => person.lastname))])
  let home = 0
  const fieldService: FieldServiceRule[] = SLOTS.map((slot, index) => ({
    weekDay: slot.weekDay,
    start: slot.start,
    end: slot.end,
    place:
      slot.where === 'hall'
        ? HALL
        : slot.where === 'online'
          ? ONLINE
          : atHome(families[home++ % families.length] ?? ''),
    format: slot.format,
    conductor: (appointed[index % appointed.length] as (typeof appointed)[number]).key,
    group: null,
  }))
  const leads = (key: number | null) => {
    const person = key == null ? null : people[key]
    return person != null && person.isMale && person.leftAt == null && !person.goesInactive && !person.anonymized
  }
  for (const [index, group] of groups.entries()) {
    const conductor = leads(group.responsible) ? group.responsible : leads(group.deputy) ? group.deputy : null
    if (conductor == null) continue
    fieldService.push({
      weekDay: 0,
      start: '09:30',
      end: '11:00',
      place: atHome(people[conductor]?.lastname ?? ''),
      format: 'Sur place',
      conductor,
      group: index,
    })
  }
  return { fieldService }
}

export type DemoKindsPlan = ReturnType<typeof planNewKinds>

const DAY = 24 * 60 * 60 * 1000
/** The weeks from a Monday, Saturday included, that the rotations count from. */
const ANCHOR = Date.UTC(2026, 0, 5)
const weekOf = (day: string) => Math.floor((Date.parse(`${day}T00:00:00Z`) - ANCHOR) / (7 * DAY))
const modulo = (value: number, count: number) => ((value % count) + count) % count

/** The group cleaning the week of `day` (yyyy-mm-dd): each in turn, the same for the same week. */
export function cleaningGroup(day: string, groupCount: number): number {
  return modulo(weekOf(day), groupCount)
}

/**
 * Who holds each witnessing point on the weekend of `day`: a group each, a different one per point (with at least as
 * many groups as points), moving on by one every week; one weekend in four, the last point goes to the neighbouring
 * congregation.
 */
export function witnessingHolders(
  day: string,
  groupCount: number,
  neighbour: string,
): ({ group: number } | { text: string })[] {
  const week = weekOf(day)
  return WITNESSING_POINTS.map((_, point) =>
    modulo(week, 4) === 3 && point === WITNESSING_POINTS.length - 1
      ? { text: `Assemblée de ${neighbour}` }
      : { group: modulo(week + point, groupCount) },
  )
}
