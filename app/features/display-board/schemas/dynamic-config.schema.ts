import { z } from 'zod'
import type { EventsListConfig } from '~/features/display-board/model/events-list-sheet'
import { TABLE_ORIENTATIONS } from '~/features/display-board/model/table-holders'
import { TABLE_DEFAULT_MONTHS, type TableConfig } from '~/features/display-board/model/table-sheet'

const eventTemplateConfigSchema = z.object({
  templateId: z.number().int().positive(),
  parts: z.boolean(),
  services: z.boolean(),
  /** The duties schedule templates whose services it shows, when the type uses several; absent: every one. */
  dutyTemplates: z.array(z.number().int().positive()).optional(),
})

const programmeDynamicConfigSchema = z.object({
  templates: z.array(eventTemplateConfigSchema),
  groupBy: z.enum(['date', 'template']).default('date'),
})

/** A list of which an entry that doesn't read is left out, never the whole configuration with it. */
const readable = <T extends z.ZodTypeAny>(entry: T) =>
  z
    .array(z.unknown())
    .default([])
    .transform(entries =>
      entries.flatMap(value => {
        const read = entry.safeParse(value)
        return read.success ? [read.data as z.infer<T>] : []
      }),
    )

/**
 * The schedule-choice shape: per event type, the schedules it shows —
 * those of its schedule templates by template, those made without one by their name, or by their key when they have
 * no name either (an « Autre évènement »'s programme, a services schedule on a type with no duties template, or one
 * whose template was deleted, unnamed). One meeting after the other.
 */
const programmeScheduleSelectionSchema = z.object({
  kinds: z.array(
    z.object({
      kindId: z.number().int().positive(),
      scheduleTemplateIds: readable(z.number().int().positive()),
      // Exact keys, copied from the schedules they choose: never trimmed nor cut to what a person may type (a copy's
      // « (copie) », a type's name, a trailing space all reach a schedule's name). A cap against nonsense only.
      scheduleNames: readable(z.string().min(1).max(1000)),
      scheduleKeys: readable(z.string().min(1).max(1000)),
    }),
  ),
})

export type ProgrammeScheduleSelection = z.infer<typeof programmeScheduleSelectionSchema>

/** A type's chosen schedules: by template; made without one, by name, or by key when unnamed. */
export interface ChosenSchedules {
  templateIds: number[]
  names: string[]
  keys: string[]
}

export type ProgrammeDynamicConfig = Omit<z.infer<typeof programmeDynamicConfigSchema>, 'templates'> & {
  templates: (z.infer<typeof eventTemplateConfigSchema> & {
    /** Set by a document in the schedule-choice shape: only these schedules show, and a meeting holding none of them is left out. */
    schedules?: ChosenSchedules
  })[]
}

/** A stored configuration as it was saved: the older shape, by type with switches, or the chosen schedules. */
export type StoredProgrammeConfig =
  | { shape: 'templates'; config: z.infer<typeof programmeDynamicConfigSchema> }
  | { shape: 'schedules'; config: ProgrammeScheduleSelection }

export function readStoredProgrammeConfig(raw: unknown): StoredProgrammeConfig | null {
  const old = programmeDynamicConfigSchema.safeParse(raw)
  if (old.success) return { shape: 'templates', config: old.data }
  const chosen = programmeScheduleSelectionSchema.safeParse(raw)
  return chosen.success ? { shape: 'schedules', config: chosen.data } : null
}

/**
 * A programme document's configuration, whichever shape it was saved in. One in the schedule-choice shape reads as its types, each
 * with its chosen schedules, one meeting after the other; an older one as it was saved (stored configurations are never
 * rewritten, except to follow a schedule template deleted, rehomeScheduleTemplateChoice, or one linked to a type it shows,
 * followLinkedScheduleTemplate). Its types show « parts » and « services » alike: what shows is the schedules chosen,
 * nothing else.
 */
export function parseProgrammeDynamicConfig(raw: unknown): ProgrammeDynamicConfig | null {
  const stored = readStoredProgrammeConfig(raw)
  if (stored == null) return null
  if (stored.shape === 'templates') return stored.config
  return {
    templates: stored.config.kinds.map(kind => ({
      templateId: kind.kindId,
      parts: true,
      services: true,
      schedules: { templateIds: kind.scheduleTemplateIds, names: kind.scheduleNames, keys: kind.scheduleKeys },
    })),
    groupBy: 'date',
  }
}

/** The longest text a « Liste d’évènements » prints under its list (about a page). */
export const EVENTS_LIST_TEXT_MAX = 5000

const eventsListConfigSchema = z.object({
  kinds: z
    .array(z.number().int().positive())
    .min(1)
    .refine(kinds => new Set(kinds).size === kinds.length, 'a kind listed twice'),
  horizon: z.union([z.literal(3), z.literal(6), z.literal(12), z.literal('all')]),
  // Shown unless the document says otherwise: one saved before the setting keeps its hours.
  showHours: z.boolean().default(true),
  text: z.string().max(EVENTS_LIST_TEXT_MAX).default(''),
})

/** A « Liste d’évènements »'s configuration as stored; null when it does not read. */
export function parseEventsListConfig(raw: unknown): EventsListConfig | null {
  const read = eventsListConfigSchema.safeParse(raw)
  return read.success ? read.data : null
}

/** The longest text a « Tableau de rotation » prints under its table (about a page). */
export const TABLE_TEXT_MAX = 5000

const tableConfigSchema = z.object({
  kindId: z.number().int().positive(),
  scheduleTemplateId: z.number().int().positive(),
  orientation: z.enum(TABLE_ORIENTATIONS),
  months: z.union([z.literal(3), z.literal(6), z.literal(12)]),
  text: z.string().max(TABLE_TEXT_MAX).default(''),
})

/**
 * The period a table saved before the months were chosen reads as: its « 12 prochaines semaines » as three months, its
 * « Année de service en cours » as twelve. Read, never rewritten: the stored value keeps its old name.
 */
const LEGACY_RANGE_MONTHS: Record<string, number> = { 'next-12-weeks': 3, 'service-year': 12 }

/** A « Tableau de rotation »'s configuration as stored, the older shape read as it was meant; null when it does not read. */
export function parseTableConfig(raw: unknown): TableConfig | null {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const { range, months, ...rest } = raw as Record<string, unknown>
  const legacy = typeof range === 'string' ? LEGACY_RANGE_MONTHS[range] : undefined
  const read = tableConfigSchema.safeParse({ ...rest, months: months ?? legacy ?? TABLE_DEFAULT_MONTHS })
  return read.success ? read.data : null
}

/** The « Agenda hebdomadaire »'s configuration: its event type, its horizon, its duty schedule and its text block. */
const weekConfigSchema = z.object({
  kind: z.number().int().positive(),
  horizon: z.union([z.literal(4), z.literal(8)]).default(8),
  // The duty schedule whose in-form duties are the conductors; absent: the kind's first one that has in-form duties.
  dutyTemplateId: z.number().int().positive().nullable().optional(),
  text: z.string().max(EVENTS_LIST_TEXT_MAX).default(''),
})

export type WeekDynamicConfig = z.infer<typeof weekConfigSchema>

/** An « Agenda hebdomadaire »'s configuration as stored; null when it does not read. */
export function parseWeekConfig(raw: unknown): WeekDynamicConfig | null {
  const read = weekConfigSchema.safeParse(raw)
  return read.success ? read.data : null
}

/** The same JSON, whatever the order of its keys. */
function sameJson(a: unknown, b: unknown): boolean {
  const sorted = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(sorted)
      : value != null && typeof value === 'object'
        ? Object.fromEntries(
            Object.entries(value as Record<string, unknown>)
              .sort(([x], [y]) => x.localeCompare(y))
              .map(([key, entry]) => [key, sorted(entry)]),
          )
        : value
  return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))
}

/** The types whose form must choose something before it can be saved. */
const CHOICE_REQUIRED = new Set<string>(['events-list', 'table', 'week'])

/**
 * A dynamic document's configuration as its form submitted it. A programme's is taken only in the schedule-choice shape its form
 * writes, and only when it reads back as sent: anything else is refused (the document keeps nothing it didn't choose,
 * nor silently its older choice). Another type's JSON is kept as it is.
 */
export function submittedDynamicConfig(
  dynamicType: string,
  raw: string | undefined,
):
  | {
      ok: true
      config:
        | ProgrammeScheduleSelection
        | EventsListConfig
        | TableConfig
        | WeekDynamicConfig
        | Record<string, unknown>
        | undefined
    }
  | {
      ok: false
      reason:
        | 'nothing-chosen'
        | 'not-json'
        | 'not-chosen-schedules'
        | 'does-not-read-back'
        | 'not-events-list'
        | 'not-table'
        | 'not-week'
    } {
  // A type that prints its choice cannot be saved without it: an agenda, a table or a list with nothing chosen would
  // print a document with nothing to say.
  if (!raw)
    return CHOICE_REQUIRED.has(dynamicType) ? { ok: false, reason: 'nothing-chosen' } : { ok: true, config: undefined }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ok: false, reason: 'not-json' }
  }
  if (dynamicType === 'events-list') {
    // Read back as sent, and with at least one kind: a list of nothing would print a blank sheet.
    const config = parseEventsListConfig(parsed)
    return config == null ? { ok: false, reason: 'not-events-list' } : { ok: true, config }
  }
  if (dynamicType === 'table') {
    // Read back as sent: a table with no type or no schedule would print nothing it can name.
    const config = parseTableConfig(parsed)
    return config == null ? { ok: false, reason: 'not-table' } : { ok: true, config }
  }
  if (dynamicType === 'week') {
    // An event type and a horizon, read back as sent: anything else would print another week than the one chosen.
    const config = parseWeekConfig(parsed)
    return config == null ? { ok: false, reason: 'not-week' } : { ok: true, config }
  }
  if (dynamicType !== 'programme') {
    // Another type's JSON as it is, an object only (`null` would reach the column as null; a list means nothing).
    return {
      ok: true,
      config:
        parsed != null && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : undefined,
    }
  }
  const read = readStoredProgrammeConfig(parsed)
  if (read?.shape !== 'schedules') return { ok: false, reason: 'not-chosen-schedules' }
  if (!sameJson(read.config, parsed)) return { ok: false, reason: 'does-not-read-back' }
  return { ok: true, config: read.config }
}
