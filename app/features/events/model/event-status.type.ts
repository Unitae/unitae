// The publish state of a schedule's items, as the screens name it: released when the item's schedule is published, a
// draft otherwise (itemStatusFor). An event has no status (D64): its schedules carry it (schedule.type.ts).
// Centralised here so the two literal strings stop drifting across dashboard, events, display-board, and
// notify-assignment.

export const EventStatus = {
  Draft: 'draft',
  Released: 'released',
} as const

export type EventStatus = (typeof EventStatus)[keyof typeof EventStatus]
