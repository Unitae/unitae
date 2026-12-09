import type { WeekHolder, WeekHolderLine } from '~/features/display-board/model/week-agenda-names'

// The « Agenda hebdomadaire »: the repetitions in force today, as a grid of weekday × part of the day, and the changes
// to come within the horizon. The screen and the printed sheet draw the plan this file makes, so they cannot differ
// (only the reader's own marks differ, and only on screen). Days are local `YYYY-MM-DD`; weekdays 0 = Sunday.

/** The fixed parts of the day, the same for every congregation: always four columns on paper. */
export const WEEK_PARTS = ['morning', 'noon', 'afternoon', 'evening'] as const
export type WeekPart = (typeof WEEK_PARTS)[number]

/** How a meeting takes place: on site, both, or by videoconference alone. */
export const WEEK_FORMATS = ['on-site', 'hybrid', 'remote'] as const
export type WeekFormat = (typeof WEEK_FORMATS)[number]

/** The horizon is a number of weeks from today, four or eight (default eight). */
export type WeekHorizon = 4 | 8

/** A displayed answer of the event type, with the lines it prints; an answer with no line is left out. Unlabelled. */
export interface WeekField {
  id: number
  lines: string[]
}

/** A duty of the chosen schedule, with its label (the data's name, never the app's) and who holds it. */
export interface WeekTask {
  label: string
  /** Null for an open task. */
  holder: WeekHolder | null
}

/** Who a repetition is for: everyone, one or more groups (the « Par groupe » meetings), or chosen people or roles (never shown). */
export type WeekAudience =
  | { kind: 'everyone' }
  | { kind: 'groups'; groups: { id: number; name: string }[] }
  | { kind: 'other' }

/** A repetition as the document reads it. `startTime` null: no time, its row takes its name. */
export interface WeekRule {
  id: number
  weekDay: number
  startTime: string | null
  /** Its own name, null when it takes the type's. */
  name: string | null
  validFrom: string
  validUntil: string | null
  /** The day up to which its occurrences exist or were deliberately left out (the job's high-water mark). */
  generatedUntil: string | null
  format: WeekFormat | null
  fields: WeekField[]
  /** The duties of the chosen schedule, in order. */
  tasks: WeekTask[]
  audience: WeekAudience
}

/** An event linked to a repetition: the day it stands for. Every linked event counts, whoever may see it. */
export interface WeekOccurrence {
  ruleId: number
  occurrenceDay: string
}

/** A linked event the viewer may see and whose schedules are published: a change to show if it differs from its rule. */
export interface WeekEventFact {
  ruleId: number
  occurrenceDay: string
  /** The local day it sits on now. */
  day: string
  startTime: string | null
  format: WeekFormat | null
  fields: WeekField[]
}

export interface WeekViewer {
  /** The screen marks the reader's group; the paper never does. */
  screen: boolean
  groupId: number | null
  /** Who may act on the document: its open tasks read « À pourvoir » on screen only. */
  canAct: boolean
}

export interface WeekInput {
  kindName: string
  /** Today, local. */
  today: string
  horizon: WeekHorizon
  rules: WeekRule[]
  occurrences: WeekOccurrence[]
  facts: WeekEventFact[]
  viewer: WeekViewer
}

/** A cell's detail: its time, the answers it prints, its format and who holds its tasks. */
export interface WeekDetail {
  time: string | null
  lines: string[]
  format: WeekFormat | null
  holders: WeekHolderLine[]
}

export interface WeekRuleEntry extends WeekDetail {
  kind: 'rule'
  /** Set on an untimed row: the repetition's name. */
  title: string | null
}

export interface WeekGroupDetail extends WeekDetail {
  id: number
  name: string
  /** The reader's own group, on screen only. */
  mine: boolean
}

/** The « Par groupe » cell: one repetition per group in the same slot. `common` is the detail they all share. */
export interface WeekGroupEntry {
  kind: 'groups'
  title: string | null
  groups: WeekGroupDetail[]
  common: Pick<WeekDetail, 'time' | 'lines' | 'format'> | null
}

export type WeekCellEntry = WeekRuleEntry | WeekGroupEntry

export interface WeekDay {
  weekDay: number
  /** Untimed repetitions, across the four parts. */
  untimed: WeekCellEntry[]
  /** The timed repetitions by part of the day. */
  parts: Partial<Record<WeekPart, WeekCellEntry[]>>
  /** No repetition in force today: a blank day. */
  empty: boolean
}

/** A change to come, listed under the grid (« À venir »). */
export type WeekChange =
  | { kind: 'none'; day: string; group: string | null }
  | {
      kind: 'moved'
      day: string
      toDay: string
      time: string | null
      lines: string[]
      format: WeekFormat | null
      group: string | null
    }
  | {
      kind: 'changed'
      day: string
      time: string | null
      lines: string[]
      format: WeekFormat | null
      from: { time: string | null; lines: string[]; format: WeekFormat | null }
      group: string | null
    }
  | {
      kind: 'starts'
      startsOn: string
      weekDay: number
      time: string | null
      lines: string[]
      format: WeekFormat | null
      group: string | null
    }
  | { kind: 'ends'; endsOn: string; weekDay: number; group: string | null }

export interface WeekPlan {
  /** The four parts, always, in order: the paper keeps four columns. */
  parts: WeekPart[]
  /** Monday to Sunday, every day listed. */
  days: WeekDay[]
  changes: WeekChange[]
  horizonEnd: string
  /** Saturday and Sunday print the same thing: one merged row « Samedi et dimanche ». */
  weekendShared: boolean
}
