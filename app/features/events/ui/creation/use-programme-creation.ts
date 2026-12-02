import { useState } from 'react'

import type { CreationTemplate } from '~/features/events/model/programme-creation'
import { addDays, isCalendarDay } from '~/shared/utils/calendar-day'

/** « Autre évènement » over a few hours, or over whole days. */
export type FreeformSpan = 'hours' | 'days'
/** A template's id, « Autre évènement », or nothing picked yet. */
export type SingleChoice = number | 'freeform' | null

interface Options {
  templates: CreationTemplate[]
  canFreeform: boolean
  /** The day the page opened on (a week of the programmes list), else none. */
  day: string | null
}

/** Hours or a last day a person gave a kind's event, beyond the kind's own; unset while they keep the kind's. */
interface KindTiming {
  startTime?: string
  endTime?: string
  lastDay?: string
}

/** The creation page's state: which kind, on which day, when, and what « Autre évènement » needs of its own. */
export function useProgrammeCreation({ templates, canFreeform, day: initialDay }: Options) {
  const [choice, setChoice] = useState<SingleChoice>(templates[0]?.id ?? (canFreeform ? 'freeform' : null))
  const [day, setDay] = useState(initialDay ?? '')
  const [name, setName] = useState('')
  // « Autre évènement »: a few hours on its day, or whole days; its last day follows its first until the person edits it.
  const [span, setSpan] = useState<FreeformSpan>('hours')
  const [lastDayEdit, setLastDayEdit] = useState<string | null>(null)
  const [freeformHours, setFreeformHours] = useState({ startTime: '', endTime: '' })
  // Per kind, so switching kinds back and forth keeps what was typed for each.
  const [timings, setTimings] = useState<Record<number, KindTiming>>({})

  const template = templates.find(each => each.id === choice) ?? null
  const own = template == null ? undefined : timings[template.id]
  const setTiming = (change: KindTiming) =>
    template != null && setTimings(current => ({ ...current, [template.id]: { ...current[template.id], ...change } }))
  const setHours = (change: Partial<typeof freeformHours>) =>
    choice === 'freeform' ? setFreeformHours(current => ({ ...current, ...change })) : setTiming(change)

  return {
    choice,
    setChoice,
    template,
    /** The kind's hours, or what the person gave instead; « Autre évènement »'s own. */
    startTime: choice === 'freeform' ? freeformHours.startTime : (own?.startTime ?? template?.habit.startTime ?? ''),
    endTime: choice === 'freeform' ? freeformHours.endTime : (own?.endTime ?? template?.habit.endTime ?? ''),
    setStartTime: (startTime: string) => setHours({ startTime }),
    setEndTime: (endTime: string) => setHours({ endTime }),
    /** The last day of a whole-days kind: the kind's own length from its first day, or what the person gave. */
    kindLastDay:
      template?.wholeDays && isCalendarDay(day)
        ? (own?.lastDay ?? addDays(day, Math.max(1, template.durationDays) - 1))
        : '',
    setKindLastDay: (lastDay: string) => setTiming({ lastDay }),
    day,
    setDay,
    name,
    setName,
    span,
    setSpan,
    lastDay: lastDayEdit ?? (isCalendarDay(day) ? day : ''),
    setLastDay: setLastDayEdit,
  }
}

export type ProgrammeCreationState = ReturnType<typeof useProgrammeCreation>
