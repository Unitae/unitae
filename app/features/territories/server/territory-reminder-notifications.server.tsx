import { z } from 'zod'
import { defineNotificationType } from '~/features/notifications'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { isCalendarDay, startOfDay } from '~/shared/utils/calendar-day'
import { isValidTimezone } from '~/shared/utils/event-time'
import { formatRelativeDay, upperFirst } from '~/shared/utils/relative-time'
import TerritoriesDue from '../emails/territories-due'

/** A week before a territory is due back, to its holder. */
export const TERRITORY_REMINDER_TYPE = 'territory.attribution.reminder'

/** A zone this runtime can write dates in: an unknown one would fail each time the bell reads the notice. */
const TIME_ZONE = z.string().refine(isValidTimezone)

/** What a territory reminder carries; checked when it is written (remindTerritoriesDue) and when it is read. */
export const TERRITORY_REMINDER_PAYLOAD = z.object({
  timeZone: TIME_ZONE,
  // The day they are due back, in the congregation's zone, as My territories shows it.
  dueDay: z.string().refine(isCalendarDay),
  territories: z.array(z.object({ territoryId: z.number().int().positive(), number: z.string() })).min(1),
  link: z.string(),
})

type TerritoryReminderPayload = z.infer<typeof TERRITORY_REMINDER_PAYLOAD>

/** "Territory 12: due back in 7 days", said from the day it is read; or how many when there are several. */
function titleOf(payload: TerritoryReminderPayload): string {
  const when = formatRelativeDay(payload.dueDay, payload.timeZone)
  const [only, ...others] = payload.territories
  const title =
    others.length === 0 && only != null
      ? m.territory_reminder_title({ number: only.number, when })
      : m.territory_reminder_titles({ count: payload.territories.length, when })
  return upperFirst(title)
}

/** "Thursday, December 24", in the reader's language. */
const dueDate = (payload: TerritoryReminderPayload) =>
  new Date(`${payload.dueDay}T12:00:00Z`).toLocaleDateString(getLocale(), {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })

const names = (payload: TerritoryReminderPayload) =>
  payload.territories.map(territory => m.territories_view_title({ number: territory.number }))

// From 09:00 in the congregation's zone, a week before the due day (remindTerritoriesDue, run hourly by the reminders
// job). Written as a waiting notice leaving at once, so the day's next run finds it and reminds nobody twice.
// `debounceMinutes` must stay above 0: only a delayed type is written as a waiting `NotificationEvent`, which that next
// run reads. `leavesAt` then makes it leave at the next pass.
export const territoryAttributionReminder = defineNotificationType({
  type: TERRITORY_REMINDER_TYPE,
  category: { key: 'my-territories', label: () => m.my_territories_title() },
  label: () => m.notification_territory_reminder(),
  description: () => m.notification_territory_reminder_description(),
  audience: { member: true },
  routing: { debounceMinutes: 1, recipientStrategy: 'entity-user' },
  // Sent a week before: one that waited until the due day has missed its point.
  expiresAt: payload => startOfDay(payload.dueDay, payload.timeZone),
  payload: TERRITORY_REMINDER_PAYLOAD,
  subject: payload => titleOf(payload),
  renderEmail: ({ payload, recipient, congregation }) => (
    <TerritoriesDue
      email={recipient.email}
      firstname={recipient.firstname ?? undefined}
      when={formatRelativeDay(payload.dueDay, payload.timeZone)}
      date={dueDate(payload)}
      territories={names(payload)}
      link={payload.link}
      baseUrl={congregation.baseUrl}
      platformName={congregation.displayName}
    />
  ),
  // Names only the reader's own territories: nothing about another person reaches a lock screen.
  inbox: payload => ({
    title: titleOf(payload),
    text: `${names(payload).join(', ')} · ${m.my_territories_due_on({ date: dueDate(payload) })}`,
    link: payload.link,
  }),
  example: {
    timeZone: 'Europe/Paris',
    dueDay: '2026-12-24',
    territories: [{ territoryId: 1, number: '12' }],
    link: '/me/territories/1',
  },
})
