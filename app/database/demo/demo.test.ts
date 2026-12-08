import { describe, expect, it } from 'vitest'

import { isEventFormat } from '../../features/events/model/event-format.type'
import { PartPresetKey } from '../../features/events/model/part-preset.type'
import { type BoardSection, boardDocuments } from './board'
import { generateAttributions, generatePioneers, generateReports } from './history'
import {
  cleaningGroup,
  eventFormatOf,
  NEW_KINDS_SEED,
  planNewKinds,
  WITNESSING_POINTS,
  witnessingHolders,
} from './kinds'
import {
  classifyParts,
  generateAbsences,
  generateAttendance,
  generateMeetings,
  partRoles,
  type TemplateSpec,
} from './meetings'
import { FEMALE_FIRST_NAMES, MALE_FIRST_NAMES } from './names'
import { generateCongregation } from './people'
import { generateArea } from './places'
import { CUSTOM_ROLES, DEMO_RESPONSIBLES, PEOPLE, SEED, TERRITORIES } from './profile'
import { Random } from './random'
import { assignRoleHolders, demoRolePersons } from './roles'
import { loginEmail } from './write'

const NOW = new Date(2026, 10, 10, 12)
const AT_HOME = /^Chez la famille (.+)$/
const DAY = 24 * 60 * 60 * 1000
const YEAR = 365.25 * DAY
const ordinal = (date: Date) => date.getFullYear() * 12 + date.getMonth()

function build(seed = 7) {
  const random = new Random(seed)
  const area = generateArea(random, NOW)
  const congregation = generateCongregation(random, NOW, area.addresses)
  const stints = generatePioneers(random, congregation.people, NOW)
  const { reports, inactiveAt } = generateReports(random, congregation.people, stints, NOW)
  const attributions = generateAttributions(random, area.territories, congregation.people, stints, NOW)
  return { random, area, ...congregation, stints, reports, inactiveAt, attributions }
}

const demo = build()
const active = demo.people.filter(person => person.leftAt == null)

describe('the demo congregation', () => {
  it('is as large as the real one, with as many brothers, elders and servants', () => {
    expect(active).toHaveLength(PEOPLE.active)
    expect(active.filter(person => person.isMale)).toHaveLength(PEOPLE.brothers)
    expect(active.filter(person => person.isHelder)).toHaveLength(PEOPLE.elders)
    expect(active.filter(person => person.isServant)).toHaveLength(PEOPLE.servants)
    expect(demo.people.filter(person => person.leftAt != null)).toHaveLength(PEOPLE.left)
  })

  it('keeps the demo login: Marc DUPONT, an elder who coordinates', () => {
    const marc = demo.people[demo.admin]
    expect(marc).toMatchObject({
      firstname: 'Marc',
      lastname: 'Dupont',
      isMale: true,
      isHelder: true,
      hasAccount: true,
    })
    expect(demo.coordinator).toBe(demo.admin)
    expect(demo.people.filter(person => person.firstname === 'Marc' && person.lastname === 'Dupont')).toHaveLength(1)
  })

  it('appoints only baptised adult brothers', () => {
    for (const person of active.filter(each => each.isHelder || each.isServant)) {
      expect(person.isMale).toBe(true)
      expect(person.baptismDate).not.toBeNull()
      if (person.birthDate) expect((NOW.getTime() - person.birthDate.getTime()) / YEAR).toBeGreaterThanOrEqual(20)
    }
  })

  it('baptises after ten years of age and never in the future', () => {
    for (const person of demo.people) {
      if (!person.baptismDate) continue
      expect(person.baptismDate.getTime()).toBeLessThan(NOW.getTime())
      if (person.birthDate) {
        expect(person.baptismDate.getTime() - person.birthDate.getTime()).toBeGreaterThanOrEqual(10 * YEAR)
      }
    }
  })

  // The groups list's rule: an overseer and his assistant are in the group they lead.
  it('puts every overseer and assistant in the group he leads, elders and servants only', () => {
    demo.groups.forEach((group, index) => {
      const responsible = demo.people[group.responsible]
      expect(responsible?.isHelder).toBe(true)
      expect(responsible?.group).toBe(index)
      if (group.deputy != null) {
        const deputy = demo.people[group.deputy]
        expect(deputy?.isHelder || deputy?.isServant).toBe(true)
        expect(deputy?.group).toBe(index)
      }
    })
  })

  it('keeps each household in one group, at one address, and every active publisher in a group', () => {
    const households = new Map<number, Set<string>>()
    for (const person of active) {
      expect(person.group).not.toBeNull()
      const seen = households.get(person.household) ?? new Set<string>()
      seen.add(`${person.group}|${person.address}|${person.lastname}`)
      households.set(person.household, seen)
    }
    for (const seen of households.values()) expect(seen.size).toBe(1)
  })

  it('makes groups of about the same size', () => {
    const sizes = demo.groups.map((_, index) => active.filter(person => person.group === index).length)
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(4)
  })

  // Anonymised six months after leaving, as the app does: no name, no contact, no group.
  it('anonymises only those who left more than six months ago', () => {
    for (const person of demo.people.filter(each => each.leftAt != null)) {
      const months = (NOW.getTime() - (person.leftAt as Date).getTime()) / (30 * 24 * 60 * 60 * 1000)
      expect(person.anonymized).toBe(months > 6)
      expect(person.group).toBeNull()
      if (person.anonymized) expect(person).toMatchObject({ phone: '', email: '', birthDate: null })
    }
  })

  it('writes the same congregation for the same seed and day', () => {
    const again = build()
    expect(again.people.map(person => `${person.firstname} ${person.lastname}`)).toEqual(
      demo.people.map(person => `${person.firstname} ${person.lastname}`),
    )
  })
})

// The relationships, as each contact's first name and last name must agree with them.
const WOMEN = ['Épouse', 'Fille', 'Sœur', 'Mère', 'Amie']
const MEN = ['Époux', 'Fils', 'Frère', 'Père', 'Ami']
const startsWithOneOf = (name: string, firstnames: readonly string[]) =>
  firstnames.some(firstname => name.startsWith(`${firstname} `))

describe('the demo emergency contacts', () => {
  const contacts = demo.people.flatMap(person => person.emergencyContacts.map(contact => ({ person, contact })))

  it('names each contact as the relationship says: a wife is a woman, a son is a man', () => {
    expect(contacts.length).toBeGreaterThan(0)
    for (const { contact } of contacts) {
      expect([...WOMEN, ...MEN]).toContain(contact.relationship)
      const women = WOMEN.includes(contact.relationship)
      expect(startsWithOneOf(contact.name, women ? FEMALE_FIRST_NAMES : MALE_FIRST_NAMES), contact.name).toBe(true)
    }
  })

  it('gives family the publisher’s last name, and a spouse of the other sex', () => {
    for (const { person, contact } of contacts) {
      if (contact.relationship !== 'Ami' && contact.relationship !== 'Amie') {
        expect(contact.name.endsWith(` ${person.lastname}`), `${contact.name}, ${contact.relationship}`).toBe(true)
      }
      if (contact.relationship === 'Épouse') expect(person.isMale).toBe(true)
      if (contact.relationship === 'Époux') expect(person.isMale).toBe(false)
    }
  })
})

describe('the demo roles', () => {
  it('names as responsible of each meeting roles the demo has', () => {
    const keys = new Set(CUSTOM_ROLES.map(role => role.key))
    for (const [meeting, responsibles] of Object.entries(DEMO_RESPONSIBLES)) {
      expect(keys.has(responsibles.programme), `${meeting} programme: ${responsibles.programme}`).toBe(true)
      expect(keys.has(responsibles.service), `${meeting} duties: ${responsibles.service}`).toBe(true)
    }
  })

  it('gives a role held by one person to a brother: it reads as his to run', () => {
    const soleHolderRoles = CUSTOM_ROLES.filter(role => role.single || role.holders === 1)
    for (let seed = 1; seed <= 30; seed++) {
      const holders = assignRoleHolders(new Random(seed), demo.people, NOW, [demo.admin])
      for (const role of soleHolderRoles) {
        for (const key of holders.get(role.key) ?? []) {
          expect(demo.people[key]?.isMale, `${role.key}, seed ${seed}`).toBe(true)
        }
      }
    }
  })

  // The territory servant is a role of his own in the demo: as a group overseer too, his login would show both.
  it('never gives the territory service to a group overseer', () => {
    const overseers = demo.groups.map(group => group.responsible)
    for (let seed = 1; seed <= 30; seed++) {
      const holders = assignRoleHolders(new Random(seed), demo.people, NOW, [demo.admin], overseers)
      for (const key of holders.get('territoires') ?? []) {
        expect(overseers, `seed ${seed}`).not.toContain(key)
      }
    }
  })

  // The demo's publisher login: a plain publisher or pioneer who signs in already and holds no role.
  it('leaves publishers with a login and no role, for the demo to sign in as', () => {
    const holders = assignRoleHolders(
      new Random(7),
      demo.people,
      NOW,
      [demo.admin],
      demo.groups.map(g => g.responsible),
    )
    const busy = new Set([
      ...[...holders.values()].flat(),
      ...demo.groups.flatMap(group => [group.responsible, group.deputy ?? []].flat()),
    ])
    const free = demo.people.filter(
      person =>
        person.baptismDate != null &&
        person.hasAccount &&
        person.email !== '' &&
        !person.isHelder &&
        !person.isServant &&
        person.leftAt == null &&
        !busy.has(person.key),
    )
    expect(free.length).toBeGreaterThan(5)
  })
})

describe('the demo territory', () => {
  it('has as many door-to-door and shop territories as the real one', () => {
    expect(demo.area.territories.filter(territory => territory.type === 'Classical')).toHaveLength(
      TERRITORIES.classical,
    )
    expect(demo.area.territories.filter(territory => territory.type === 'Commerces')).toHaveLength(
      TERRITORIES.commerces,
    )
  })

  it('numbers the territories as the app suggests: D001…, C001…', () => {
    expect(demo.area.territories[0]?.number).toBe('C001')
    expect(demo.area.territories.find(territory => territory.type === 'Classical')?.number).toBe('D001')
  })

  it('cuts each territory from consecutive buildings of one street, shops for shop territories', () => {
    for (const territory of demo.area.territories) {
      const buildings = territory.buildings.map(key => demo.area.buildings[key])
      expect(new Set(buildings.map(building => building?.street)).size).toBe(1)
      for (const building of buildings) {
        expect(building?.inTerritory).toBe(true)
        expect(building?.entrance.kind).toBe(territory.type === 'Commerces' ? 'Commerce' : 'Residential')
      }
    }
  })

  it('gives every building its own address, and leaves free entrances for « Créer en lot »', () => {
    const addresses = demo.area.buildings.map(building => `${building.number}|${building.street}|${building.zip}`)
    expect(new Set(addresses).size).toBe(addresses.length)
    expect(demo.area.buildings.filter(building => !building.inTerritory).length).toBeGreaterThan(500)
  })

  it('draws a closed perimeter around every building', () => {
    const [first, ...rest] = demo.area.perimeter
    expect(rest.at(-1)).toEqual(first)
    for (const building of demo.area.buildings) {
      expect(building.latitude).toBeLessThan(Math.max(...demo.area.perimeter.map(point => point.lat)))
      expect(building.longitude).toBeGreaterThan(Math.min(...demo.area.perimeter.map(point => point.lng)))
    }
  })
})

describe('the demo history', () => {
  it('has the real number of regular pioneers serving today', () => {
    const serving = demo.stints.filter(stint => stint.type === 'PionnierPermanant' && stint.end == null)
    expect(serving).toHaveLength(PEOPLE.regularPioneers)
    for (const stint of serving) expect(demo.people[stint.person]?.baptismDate).not.toBeNull()
  })

  it('files reports only between arrival and departure, never for the month under way', () => {
    for (const report of demo.reports) {
      const person = demo.people[report.person]
      const month = report.year * 12 + report.month
      expect(month).toBeLessThan(ordinal(NOW))
      expect(month).toBeGreaterThanOrEqual(ordinal(person?.createdAt as Date))
      if (person?.leftAt) expect(month).toBeLessThan(ordinal(person.leftAt))
    }
  })

  // The report's type must match the enrolment covering its month, as backfillCongregationEnrolments assumes.
  it('reports as a pioneer only in a month covered by that service; publishers give no hours', () => {
    for (const report of demo.reports) {
      const month = report.year * 12 + report.month
      const stint = demo.stints.find(
        each =>
          each.person === report.person &&
          each.start.year * 12 + each.start.month <= month &&
          (each.end == null || each.end.year * 12 + each.end.month >= month),
      )
      if (report.type === 'Normal') expect(report.hours).toBe(0)
      else expect(stint?.type).toBe(report.type)
    }
  })

  // A pioneer at 55 hours one month is not at 13 the next: each keeps his own pace.
  it('keeps each regular pioneer within a few hours of his own pace', () => {
    const hours = new Map<number, number[]>()
    for (const report of demo.reports.filter(each => each.type === 'PionnierPermanant')) {
      hours.set(report.person, [...(hours.get(report.person) ?? []), report.hours])
    }
    for (const list of hours.values()) expect(Math.max(...list) - Math.min(...list)).toBeLessThanOrEqual(16)
  })

  it('makes the two inactive publishers end with six reports or more without ministry, inactive since then', () => {
    expect(demo.inactiveAt.size).toBe(PEOPLE.inactive)
    for (const [person, since] of demo.inactiveAt) {
      const own = demo.reports
        .filter(report => report.person === person)
        .sort((a, b) => b.year * 12 + b.month - (a.year * 12 + a.month))
      expect(own.slice(0, 6).every(report => !report.isPublisher)).toBe(true)
      expect(since.getTime()).toBeLessThan(NOW.getTime())
    }
  })

  it('never gives a territory to two publishers at once, and keeps about four in ten out', () => {
    const byTerritory = new Map<number, typeof demo.attributions>()
    for (const attribution of demo.attributions) {
      byTerritory.set(attribution.territory, [...(byTerritory.get(attribution.territory) ?? []), attribution])
    }
    for (const list of byTerritory.values()) {
      const sorted = [...list].sort((a, b) => a.startDate.getTime() - b.startDate.getTime())
      for (const [i, attribution] of sorted.entries()) {
        const previous = sorted[i - 1]
        if (previous) expect(previous.endDate?.getTime()).toBeLessThanOrEqual(attribution.startDate.getTime())
      }
    }
    const open = demo.attributions.filter(attribution => attribution.endDate == null).length
    expect(open / demo.area.territories.length).toBeCloseTo(0.42, 1)
  })

  // The app rests a door-to-door territory 90 days once returned: it cannot go out again before.
  it('lets each territory rest 90 days between attributions, and leaves most of the others free today', () => {
    const DAY = 24 * 60 * 60 * 1000
    const byTerritory = new Map<number, typeof demo.attributions>()
    for (const attribution of demo.attributions) {
      byTerritory.set(attribution.territory, [...(byTerritory.get(attribution.territory) ?? []), attribution])
    }
    let free = 0
    for (const list of byTerritory.values()) {
      const sorted = [...list].sort((a, b) => a.startDate.getTime() - b.startDate.getTime())
      for (const [i, attribution] of sorted.entries()) {
        const previous = sorted[i - 1]
        if (previous?.endDate)
          expect(attribution.startDate.getTime() - previous.endDate.getTime()).toBeGreaterThanOrEqual(90 * DAY)
      }
      const last = sorted.at(-1)
      if (last?.endDate && NOW.getTime() - last.endDate.getTime() >= 90 * DAY) free++
    }
    const notOut =
      demo.area.territories.length - demo.attributions.filter(attribution => attribution.endDate == null).length
    expect(free / notOut).toBeGreaterThan(0.5)
  })
})

describe('the demo meetings', () => {
  const holders = assignRoleHolders(demo.random, demo.people, NOW, [demo.admin])
  const absences = generateAbsences(demo.random, demo.people, NOW)
  const templates: TemplateSpec[] = [
    {
      kind: 'midweek',
      parts: [
        { id: 1, kind: 'chairman' },
        { id: 2, kind: 'prayer' },
        { id: 3, kind: 'joyaux' },
        { id: 4, kind: 'bible-reading' },
        { id: 5, kind: 'ministry' },
        { id: 6, kind: 'ministry' },
        { id: 7, kind: 'cbs' },
        { id: 8, kind: 'song' },
      ],
      services: [
        { id: 1, role: 'sono' },
        { id: 2, role: 'micros' },
        { id: 3, role: 'micros' },
      ],
    },
    {
      kind: 'weekend',
      parts: [
        { id: 9, kind: 'chairman' },
        { id: 10, kind: 'public-talk' },
        { id: 11, kind: 'watchtower' },
      ],
      services: [{ id: 4, role: 'accueil-porte' }],
    },
  ]
  const meetings = generateMeetings(demo.random, NOW, templates, demo.people, holders, absences)

  it('never gives two parts or services of one meeting to the same person', () => {
    for (const meeting of meetings) {
      const people = [
        ...meeting.parts.flatMap(part => [part.assignee, part.assistant]),
        ...meeting.services.map(service => service.assignee),
      ].filter(key => key != null)
      expect(new Set(people).size).toBe(people.length)
    }
  })

  it('gives each part to a holder of its role, the student parts to two publishers of the same sex', () => {
    for (const meeting of meetings) {
      for (const part of meeting.parts) {
        if (part.templateItem === 10 && part.externalSpeaker == null && part.assignee != null) {
          expect(holders.get('discours-publics')).toContain(part.assignee)
        }
        if ((part.templateItem === 5 || part.templateItem === 6) && part.assignee != null && part.assistant != null) {
          expect(demo.people[part.assignee]?.isMale).toBe(demo.people[part.assistant]?.isMale)
        }
        if (part.templateItem === 4 && part.assignee != null) expect(demo.people[part.assignee]?.isMale).toBe(true)
        if (part.templateItem === 8) expect(part.assignee).toBeNull()
      }
    }
  })

  it('opens the Bible reading to brothers only', () => {
    expect(partRoles('bible-reading', 'midweek')).toEqual({ speaker: 'brother', reader: null })
  })

  it('gives the student talk to a brother alone, every other student part to a pair as a demonstration', () => {
    const studentParts = meetings
      .flatMap(meeting => meeting.parts)
      .filter(part => (part.templateItem === 5 || part.templateItem === 6) && part.assignee != null)
    const talks = studentParts.filter(part => part.preset === PartPresetKey.SchoolTalk)
    expect(talks.length).toBeGreaterThan(0)
    for (const part of talks) {
      expect(part.topic).toBe('Discours')
      expect(demo.people[part.assignee as number]?.isMale).toBe(true)
      expect(part.assistant).toBeNull()
    }
    for (const part of studentParts.filter(each => each.preset !== PartPresetKey.SchoolTalk)) {
      expect(part.preset).toBe(PartPresetKey.SchoolDemonstration)
      expect(part.topic).not.toBe('Discours')
    }
  })

  it('assigns nobody on a day they said they were away', () => {
    for (const meeting of meetings) {
      const day = new Date(meeting.start)
      day.setHours(12)
      for (const key of meeting.parts.flatMap(part => [part.assignee, part.assistant]).filter(each => each != null)) {
        expect(absences.some(absence => absence.person === key && absence.start <= day && absence.end >= day)).toBe(
          false,
        )
      }
    }
  })

  it('meets on Thursday evening and Saturday afternoon, with services set only a few weeks ahead', () => {
    for (const meeting of meetings) {
      expect(meeting.start.getDay()).toBe(meeting.kind === 'midweek' ? 4 : 6)
      if (meeting.start.getTime() - NOW.getTime() > 5 * 7 * 24 * 60 * 60 * 1000) {
        expect(meeting.services.every(service => service.assignee == null)).toBe(true)
      }
    }
  })
  const attendance = generateAttendance(meetings, NOW, 90)

  it('counts every past meeting and none to come', () => {
    meetings.forEach((meeting, index) => {
      expect(attendance[index] == null).toBe(meeting.start > NOW)
    })
  })

  it('draws plausible figures: more at the weekend, about a sixth online', () => {
    const past = meetings.flatMap((meeting, index) => {
      const counts = attendance[index]
      if (counts?.online == null) return []
      return [
        {
          kind: meeting.kind,
          inPerson: counts.inPerson,
          online: counts.online,
          total: counts.inPerson + counts.online,
        },
      ]
    })
    const average = (kind: string) => {
      const rows = past.filter(row => row.kind === kind)
      return rows.reduce((sum, row) => sum + row.total, 0) / rows.length
    }
    expect(average('weekend')).toBeGreaterThan(average('midweek'))
    expect(average('midweek')).toBeGreaterThan(70)
    expect(average('weekend')).toBeLessThan(130)
    const online = past.reduce((sum, row) => sum + row.online, 0) / past.reduce((sum, row) => sum + row.total, 0)
    expect(online).toBeGreaterThan(0.1)
    expect(online).toBeLessThan(0.25)
  })

  it('leaves the latest midweek meeting with its videoconference count still to enter', () => {
    const past = meetings.map((meeting, index) => ({ meeting, index })).filter(({ meeting }) => meeting.start <= NOW)
    const latest = past
      .filter(({ meeting }) => meeting.kind === 'midweek')
      .sort((a, b) => +b.meeting.start - +a.meeting.start)[0]
    expect(attendance[latest?.index as number]).toMatchObject({ online: null })
    expect(attendance.filter(counts => counts != null && counts.online == null)).toHaveLength(1)
  })

  it('draws the same figures on a rerun, whatever the rest of the congregation drew', () => {
    expect(generateAttendance(meetings, NOW, 90)).toEqual(attendance)
  })
})

describe('classifyParts', () => {
  // The default midweek template, as seedDefaultTemplates writes it, with the chairman part the demo adds.
  it('tells the Joyaux, the Perles and the Christian life talks apart, and the songs from the student parts', () => {
    const gems = 'Joyaux de la Parole de Dieu'
    const ministry = 'Applique-toi au ministère'
    const life = 'Vie chrétienne'
    expect(
      classifyParts([
        { preset: 'chairman', section: '' },
        { preset: 'prayer', section: '' },
        { preset: 'midweek-talk', section: gems },
        { preset: 'midweek-talk', section: gems },
        { preset: 'bible-reading', section: gems },
        { preset: null, section: ministry },
        { preset: null, section: '' },
        { preset: 'midweek-talk', section: life },
        { preset: 'congregation-bible-study', section: life },
      ]),
    ).toEqual(['chairman', 'prayer', 'joyaux', 'perles', 'bible-reading', 'ministry', 'song', 'vcm', 'cbs'])
  })
})

describe('the demo board', () => {
  const talks = Array.from({ length: 8 }, (_, week) => ({
    date: new Date(NOW.getTime() + (week * 7 + 5) * DAY),
    title: `Discours ${week + 1}`,
    speaker: `Orateur ${week + 1}`,
  }))
  const context = { host: 'Costa', talks }
  const board = boardDocuments(NOW, context)
  const documents = board.flatMap(section => section.documents)
  const find = (sections: BoardSection[], title: string) =>
    sections.flatMap(section => section.documents).find(document => document.title === title)

  it('prints something on every page: no document is a title without a file', () => {
    expect(board).toHaveLength(6)
    expect(documents.length).toBeGreaterThan(0)
    for (const document of documents) {
      expect(document.blocks.length, document.title).toBeGreaterThan(0)
      for (const block of document.blocks) {
        if (block.kind === 'paragraph') expect(block.text.trim()).not.toBe('')
        else expect(block.rows.length).toBeGreaterThan(0)
      }
    }
  })

  it('lists the coming public talks as the weekend programme gives them', () => {
    const table = find(board, 'Programme des discours publics')?.blocks.find(block => block.kind === 'table')
    if (table?.kind !== 'table') throw new Error('The public talks sheet has no table')
    expect(table.rows.map(row => row.slice(1))).toEqual(talks.slice(0, 6).map(talk => [talk.title, talk.speaker]))
  })

  it('dates what it announces from today, like the rest of the demo', () => {
    const later = boardDocuments(new Date(NOW.getTime() + 70 * DAY), context)
    for (const title of [
      'Changement d’horaire des réunions',
      'Assemblée de circonscription',
      'Visite du responsable de circonscription',
      'Rapport des comptes',
      'Planning de nettoyage',
    ]) {
      expect(find(board, title), title).toBeDefined()
      expect(JSON.stringify(find(later, title)), title).not.toBe(JSON.stringify(find(board, title)))
    }
  })
})

describe('a copy’s logins', () => {
  it('take a suffix that keeps their address unique across congregations', () => {
    expect(loginEmail('marc.dupont@demo.unitae.app', 'x7k2p')).toBe('marc.dupont+x7k2p@demo.unitae.app')
  })

  it('keep their address when there is no suffix: the marketing seed’s congregation', () => {
    expect(loginEmail('marc.dupont@demo.unitae.app')).toBe('marc.dupont@demo.unitae.app')
  })
})

describe('the demo roles, whatever the day it is seeded', () => {
  // The seed's own draws, in its order (seed-demo.ts): the congregation follows the day, and so do its role holders.
  const personsOn = (now: Date) => {
    const random = new Random(SEED)
    const area = generateArea(random, now)
    const people = generateCongregation(random, now, area.addresses)
    const stints = generatePioneers(random, people.people, now)
    generateReports(random, people.people, stints, now)
    generateAttributions(random, area.territories, people.people, stints, now)
    const groupOverseers = people.groups.map(group => group.responsible)
    const holders = assignRoleHolders(
      random,
      people.people,
      now,
      [people.admin, people.secretary, people.serviceOverseer],
      groupOverseers,
    )
    return demoRolePersons(people, holders)
  }

  // A congregation per day of a year: about 2 s, ten times that under CI's coverage. The days a role clashed were few
  // and scattered (ten in the first two months), so every day is seeded rather than a sample.
  it('gives each of the committee’s demo roles a person of its own, every day of a year', { timeout: 120_000 }, () => {
    const clashes: string[] = []
    for (let day = 0; day < 366; day++) {
      const now = new Date(Date.UTC(2026, 10, 10, 10) + day * 86_400_000)
      const persons = Object.values(personsOn(now))
      if (persons.includes(undefined) || new Set(persons).size !== persons.length) {
        clashes.push(now.toISOString().slice(0, 10))
      }
    }
    expect(clashes).toEqual([])
  })
})

// The kinds of the second design round: field service meetings with their conductors, one by group on Sunday
// for its group only, cleaning weeks and public witnessing by group.
describe('the demo new kinds', () => {
  // The demo's own congregation and the seed's own source for these kinds: what the seed writes.
  const seeded = build(SEED)
  const plan = planNewKinds(new Random(NEW_KINDS_SEED), seeded)
  const brother = (key: number) => {
    const person = seeded.people[key]
    return (
      person != null &&
      person.isMale &&
      person.baptismDate != null &&
      person.leftAt == null &&
      !person.goesInactive &&
      !person.anonymized
    )
  }

  it('gives each field service meeting a brother as conductor, appointed or leading its group', () => {
    const weekly = plan.fieldService.filter(rule => rule.group == null)
    expect(weekly).toHaveLength(8)
    expect(new Set(weekly.map(rule => `${rule.weekDay} ${rule.start}`)).size).toBe(8)
    for (const rule of weekly) {
      expect(brother(rule.conductor)).toBe(true)
      expect(seeded.people[rule.conductor]?.isHelder || seeded.people[rule.conductor]?.isServant).toBe(true)
    }
  })

  it('holds one Sunday meeting per group, for that group, conducted by its overseer or assistant', () => {
    const byGroup = plan.fieldService.filter(rule => rule.group != null)
    expect(byGroup.map(rule => rule.group).sort()).toEqual(seeded.groups.map((_, index) => index))
    for (const rule of byGroup) {
      const group = seeded.groups[rule.group as number]
      expect(rule.weekDay).toBe(0)
      expect([group?.responsible, group?.deputy]).toContain(rule.conductor)
      expect(brother(rule.conductor)).toBe(true)
    }
  })

  it('meets at a family of the congregation still in it, at the hall, or online', () => {
    for (const rule of plan.fieldService) {
      const family = AT_HOME.exec(rule.place)?.[1]
      if (family == null) expect(['Salle du Royaume', 'Zoom']).toContain(rule.place)
      else {
        expect(seeded.people.some(person => person.leftAt == null && person.lastname.toUpperCase() === family)).toBe(
          true,
        )
      }
    }
  })

  it('gives each field service meeting the event format of its « Format » answer', () => {
    expect(eventFormatOf('Sur place')).toBe('OnSite')
    expect(eventFormatOf('Hybride')).toBe('Hybrid')
    expect(eventFormatOf('Visioconférence')).toBe('Remote')
    for (const rule of plan.fieldService) expect(isEventFormat(eventFormatOf(rule.format))).toBe(true)
  })

  it('gives each week’s cleaning to the next group, every group in turn', () => {
    const count = 5
    const mondays = Array.from({ length: 2 * count }, (_, week) => new Date(Date.UTC(2026, 10, 2 + 7 * week)))
    const groups = mondays.map(day => cleaningGroup(day.toISOString().slice(0, 10), count))
    expect(new Set(groups.slice(0, count)).size).toBe(count)
    for (const [week, group] of groups.entries())
      if (week > 0) expect(group).toBe(((groups[week - 1] as number) + 1) % count)
    // The whole week is its Monday's: its Sunday reads the same group.
    expect(cleaningGroup('2026-11-08', count)).toBe(groups[0])
  })

  it('gives each witnessing point a different group, or the neighbouring congregation', () => {
    const count = 5
    const saturdays = Array.from({ length: 8 }, (_, week) => new Date(Date.UTC(2026, 10, 7 + 7 * week)))
    const weekends = saturdays.map(day => witnessingHolders(day.toISOString().slice(0, 10), count, 'Montreuil'))
    for (const holders of weekends) {
      expect(holders).toHaveLength(WITNESSING_POINTS.length)
      const groups = holders.flatMap(holder => ('group' in holder ? [holder.group] : []))
      expect(new Set(groups).size).toBe(groups.length)
      for (const holder of holders) if ('text' in holder) expect(holder.text).toBe('Assemblée de Montreuil')
    }
    // One weekend in four goes partly to the neighbours, and each point moves on to another group.
    expect(weekends.filter(holders => holders.some(holder => 'text' in holder))).toHaveLength(2)
    expect(weekends[1]?.[0]).not.toEqual(weekends[0]?.[0])
  })
})
