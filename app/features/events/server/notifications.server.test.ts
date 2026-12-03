import { render } from 'react-email'
import { describe, expect, it } from 'vitest'
import * as m from '~/i18n/paraglide/messages'
import type { CongregationInfo } from '~/shared/domain/congregation.server'
import { runWithLocale } from '~/shared/utils/locale-scope.server'
import { eventsNotifications, shownStops } from './notifications.server'

const CONGREGATION: CongregationInfo = {
  id: 1,
  name: 'Test',
  slug: 'test',
  locale: 'en',
  timezone: 'UTC',
  displayName: 'Test Assembly',
  emailFrom: 'noreply@test.org',
  baseUrl: 'https://test.org',
  plan: null,
  maxPublishers: null,
  maxTerritories: null,
  maxUsers: null,
} as CongregationInfo

const RECIPIENT = { email: 'r@test.org', firstname: 'Jean' }

const EXPECTED_TYPES = ['programme.assignment.assigned', 'programme.assignment.unassigned']
// Each lists several assignments: the cases of one do not fit them.
const LISTING_TYPES = ['programme.assignment.moved', 'programme.assignment.cancelled']

describe('eventsNotifications', () => {
  it('registers every programme.assignment.* type', () => {
    const registered = new Set(eventsNotifications.map(d => d.type))
    for (const type of [...EXPECTED_TYPES, ...LISTING_TYPES]) {
      expect(registered.has(type), `${type} should be registered`).toBe(true)
    }
  })

  it('every definition ships an example that parses against its schema', () => {
    for (const def of eventsNotifications) {
      const result = def.payload.safeParse(def.example)
      expect(result.success, `${def.type} example must parse`).toBe(true)
    }
  })

  it('every definition renders a truthy React element for its example', () => {
    for (const def of eventsNotifications) {
      const react = def.renderEmail({ payload: def.example, recipient: RECIPIENT, congregation: CONGREGATION })
      expect(react, `${def.type} renderEmail must return a React element`).toBeTruthy()
    }
  })

  it('every definition supplies a non-empty subject for its example', () => {
    for (const def of eventsNotifications) {
      expect(def.subject(def.example), `${def.type} subject must be non-empty`).toBeTruthy()
    }
  })

  // Ties output back to input — catches a renderer that accidentally hard-codes
  // props instead of threading the payload.
  it('every definition threads a payload-derived value into the outgoing template props', () => {
    for (const def of eventsNotifications) {
      const react = def.renderEmail({
        payload: def.example,
        recipient: RECIPIENT,
        congregation: CONGREGATION,
      }) as { props: Record<string, unknown> } | null
      expect(react, `${def.type} must render`).toBeTruthy()
      const propsJson = JSON.stringify(react?.props ?? {})
      expect(
        propsJson.includes('Sample part'),
        `${def.type} render did not include payload-derived assignmentName`,
      ).toBe(true)
    }
  })
})

// The room of a part held in several is named where the e-mail is read (#706): « Sample part — Salle B », an unnamed
// main room in the reader's language; a notice queued before rooms renders the name alone.
describe('an assignment e-mail names the room', () => {
  const nameIn = (def: (typeof eventsNotifications)[number], locale: 'en' | 'fr', room?: unknown) =>
    runWithLocale(locale, () => {
      const payload = def.payload.parse({ ...(def.example as object), ...(room === undefined ? {} : { room }) })
      const react = def.renderEmail({ payload, recipient: RECIPIENT, congregation: CONGREGATION }) as {
        props: { assignmentName: string }
      }
      return react.props.assignmentName
    })
  const main = { name: null, isMain: true }

  it.each(EXPECTED_TYPES)(
    '%s: its main room in the reader’s language, another room by its name, none without',
    type => {
      const def = eventsNotifications.find(each => each.type === type)
      if (def == null) throw new Error(`${type} missing`)
      expect(nameIn(def, 'en', main)).toBe(
        `Sample part — ${m.settings_schedule_templates_main_hall({}, { locale: 'en' })}`,
      )
      expect(nameIn(def, 'fr', main)).toBe(
        `Sample part — ${m.settings_schedule_templates_main_hall({}, { locale: 'fr' })}`,
      )
      expect(nameIn(def, 'fr', { name: 'Salle B', isMain: false })).toBe('Sample part — Salle B')
      expect(nameIn(def, 'en')).toBe('Sample part')
      expect(nameIn(def, 'en', null)).toBe('Sample part')
    },
  )
})

// Read as its reader does, in French: what stops, what never takes place, then each assignment with its room and date.
describe('the « Attributions annulées » e-mail', () => {
  it('says what stops and the assignments that go', async () => {
    const def = eventsNotifications.find(each => each.type === 'programme.assignment.cancelled')
    if (def == null) throw new Error('cancelled missing')
    const text = await runWithLocale('fr', async () => {
      const payload = def.payload.parse({
        eventName: 'Prédication',
        stopped: [
          { ruleId: 1, when: 'chaque mercredi à 09:30', duties: 'Conducteur', lastDay: '8 déc.' },
          { ruleId: 2, when: 'chaque samedi à 10:00', duties: 'Micros', lastDay: null },
          { ruleId: 3, when: 'chaque mercredi à 10:00', duties: 'Conducteur', lastDay: null, follows: 1 },
        ],
        assignments: [
          {
            itemId: 1,
            assignmentName: 'Lecture',
            room: { name: 'Salle B', isMain: false },
            role: 'speaker',
            date: 'mer. 16 déc. 09:30',
          },
        ],
        link: '/board',
      })
      const html = await render(def.renderEmail({ payload, recipient: RECIPIENT, congregation: CONGREGATION }), {
        plainText: true,
      })
      return html.replace(/\s+/g, ' ')
    })
    expect(text).toContain('« Prédication », chaque mercredi à 09:30, ne se répète plus après le 8 déc.')
    expect(text).toContain('Attribution annulée : Conducteur')
    expect(text).toContain('« Prédication », chaque samedi à 10:00, n’aura finalement pas lieu.')
    expect(text).not.toContain('chaque mercredi à 10:00')
    expect(text).toContain('Ces attributions de « Prédication » n’ont plus lieu : Lecture — Salle B mer. 16 déc. 09:30')
  })
})

// Named by a repetition and by its change to come, a person is told that the first stops: that the second, which follows
// it, never takes place goes without saying, until the first goes on after all. One that follows nothing is always said.
describe('shownStops', () => {
  const line = (ruleId: number, lastDay: string | null, follows: number | null = null) => ({
    ruleId,
    when: 'chaque mercredi',
    duties: 'Conducteur',
    lastDay,
    follows,
  })

  it('leaves out what never takes place after a repetition that stops', () => {
    expect(shownStops([line(1, '8 déc.'), line(2, null, 1)])).toEqual([line(1, '8 déc.')])
  })

  it('says it once that one goes on, and of one that follows nothing', () => {
    expect(shownStops([line(2, null, 1)])).toEqual([line(2, null, 1)])
    expect(shownStops([line(1, '8 déc.'), line(3, null)])).toEqual([line(1, '8 déc.'), line(3, null)])
    expect(shownStops([])).toEqual([])
  })

  it('reads a line written before it said what it follows', () => {
    const { follows: _follows, ...older } = line(2, null)
    expect(shownStops([line(1, '8 déc.'), older])).toEqual([line(1, '8 déc.'), older])
  })
})
