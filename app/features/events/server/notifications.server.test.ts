import { render } from 'react-email'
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

// Read as its reader does, in French: each assignment with its room and date.
describe('the « Attributions annulées » e-mail', () => {
  it('says the assignments that go', async () => {
    const def = eventsNotifications.find(each => each.type === 'programme.assignment.cancelled')
    if (def == null) throw new Error('cancelled missing')
    const text = await runWithLocale('fr', async () => {
      const payload = def.payload.parse({
        eventName: 'Prédication',
        assignments: [
          {
            itemId: 1,
            assignmentName: 'Lecture',
            room: { name: 'Salle B', isMain: false },
            role: 'speaker',
            date: 'mer. 16 déc. 09:30',
          },
          { itemId: 2, assignmentName: 'Conducteur', role: 'servant', date: 'mer. 23 déc. 09:30' },
        ],
        link: '/board',
      })
      const html = await render(def.renderEmail({ payload, recipient: RECIPIENT, congregation: CONGREGATION }), {
        plainText: true,
      })
      return html.replace(/\s+/g, ' ')
    })
    expect(text).toContain(
      'Ces attributions de « Prédication » n’ont plus lieu : Lecture — Salle B mer. 16 déc. 09:30 Conducteur mer. 23 déc. 09:30',
    )
  })
})

// A duty a group holds is told to its overseer and its assistant, the group named (D24).
describe('an e-mail about a group’s duty', () => {
  async function read(type: string, payload: object) {
    const def = eventsNotifications.find(each => each.type === type)
    if (def == null) throw new Error(`${type} missing`)
    return runWithLocale('fr', async () => {
      const parsed = def.payload.parse({ ...(def.example as object), ...payload })
      const html = await render(
        def.renderEmail({ payload: parsed, recipient: RECIPIENT, congregation: CONGREGATION }),
        {
          plainText: true,
        },
      )
      return { subject: def.subject(parsed), text: html.replace(/\s+/g, ' ') }
    })
  }
  const duty = { group: 'Groupe Nord', role: 'servant', assignmentName: 'Confluence', eventName: 'Témoignage public' }

  it('says the group has it', async () => {
    const { subject, text } = await read('programme.assignment.assigned', { ...duty, eventDate: 'samedi 6 mars' })
    expect(subject).toBe('Votre groupe a une attribution')
    expect(text).toContain(
      'Votre groupe (GROUPE NORD) a été désigné pour « Confluence » lors de Témoignage public (samedi 6 mars).',
    )
    expect(text).not.toContain('Vous avez été désigné')
  })

  it('says the group has it no more', async () => {
    const { subject, text } = await read('programme.assignment.unassigned', { ...duty, eventDate: 'samedi 6 mars' })
    expect(subject).toBe('L’attribution de votre groupe a été annulée')
    expect(text).toContain(
      'L’attribution de votre groupe (GROUPE NORD) pour « Confluence » lors de Témoignage public (samedi 6 mars) a été annulée.',
    )
  })

  it('names the group in a list of dates', async () => {
    const line = { itemId: 1, assignmentName: 'Confluence', role: 'servant', group: 'Groupe Nord' }
    const moved = await read('programme.assignment.moved', {
      moves: [{ ...line, before: 'sam. 6 mars 09:30', after: 'dim. 7 mars 09:30' }],
    })
    expect(moved.text).toContain('Confluence (GROUPE NORD) sam. 6 mars 09:30 → dim. 7 mars 09:30')
    const cancelled = await read('programme.assignment.cancelled', {
      assignments: [{ ...line, date: 'sam. 6 mars 09:30' }],
    })
    expect(cancelled.text).toContain('Confluence (GROUPE NORD) sam. 6 mars 09:30')
  })

  it('reads a notice queued before groups as a person’s', async () => {
    const { subject } = await read('programme.assignment.assigned', { role: 'servant' })
    expect(subject).toBe('Vous avez une attribution au programme')
  })
})
