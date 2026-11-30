import { describe, expect, it } from 'vitest'
import * as m from '~/i18n/paraglide/messages'
import type { CongregationInfo } from '~/shared/domain/congregation.server'
import { runWithLocale } from '~/shared/utils/locale-scope.server'
import { eventsNotifications } from './notifications.server'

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

describe('eventsNotifications', () => {
  it('registers every programme.assignment.* type', () => {
    const registered = new Set(eventsNotifications.map(d => d.type))
    for (const type of EXPECTED_TYPES) {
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
