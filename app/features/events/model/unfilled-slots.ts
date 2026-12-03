import { type HeldView, type HolderColumns, isDutyHeld } from '~/features/events/model/duty-holder'

/** What a part needs to say whether its slots are held: its speaker, an external one, and its reader's. */
interface PartSlots {
  assigneeId: number | null
  externalSpeakerId: number | null
  assistantId: number | null
  preset: { hasReaderSlot: boolean } | null
}

/**
 * The slots nobody holds yet, by kind of schedule: a part without its speaker (a brother or an external speaker), a
 * reader its preset asks for, a service nobody holds (a person, a group or a text). Publishing with some is allowed after a warning: a preset
 * asks only for the people a part needs, so an empty slot is not normal (the user's rule).
 */
export function unfilledSlots({ parts, services }: { parts: PartSlots[]; services: (HolderColumns | HeldView)[] }): {
  programme: number
  duty: number
} {
  const programme = parts.reduce(
    (count, part) =>
      count +
      (part.assigneeId == null && part.externalSpeakerId == null ? 1 : 0) +
      (part.preset?.hasReaderSlot === true && part.assistantId == null ? 1 : 0),
    0,
  )
  return { programme, duty: services.filter(service => !isDutyHeld(service)).length }
}

/**
 * The slots « Tout publier » asks about: those of the drafts it would publish, each the reader may publish and
 * publishing would not refuse (`publishable`), counted per schedule (a meeting may hold several duties schedules). A
 * published schedule, or someone else's draft, adds nothing.
 */
export function unfilledToPublish<S extends { publishable: boolean }>(
  schedules: readonly S[],
  unfilledOf: (schedule: S) => number,
): number {
  return schedules.filter(schedule => schedule.publishable).reduce((count, schedule) => count + unfilledOf(schedule), 0)
}
