import { z } from 'zod'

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

/**
 * The shape a document is saved in since 6c (user, 2026-11-29): per event type, the schedules it shows — those of its
 * schedule templates by template, those added by hand to some meetings by their name. One meeting after the other.
 */
const programmeScheduleSelectionSchema = z.object({
  kinds: z.array(
    z.object({
      kindId: z.number().int().positive(),
      scheduleTemplateIds: z.array(z.number().int().positive()),
      scheduleNames: z.array(z.string().trim().min(1).max(120)),
    }),
  ),
})

export type ProgrammeScheduleSelection = z.infer<typeof programmeScheduleSelectionSchema>

/** A type's chosen schedules: by template, and by name for the ones made without a template. */
export interface ChosenSchedules {
  templateIds: number[]
  names: string[]
}

export type ProgrammeDynamicConfig = Omit<z.infer<typeof programmeDynamicConfigSchema>, 'templates'> & {
  templates: (z.infer<typeof eventTemplateConfigSchema> & {
    /** Set by a document saved since 6c: only these schedules show, and a meeting holding none of them is left out. */
    schedules?: ChosenSchedules
  })[]
}

/** A stored configuration as it was saved: the older shape, by type with switches, or 6c's chosen schedules. */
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
 * A programme document's configuration, whichever shape it was saved in. A document saved since 6c reads as its types,
 * each with its chosen schedules, one meeting after the other; an older one as it was saved (stored configurations are
 * never rewritten: the next save writes the new shape).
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
      schedules: { templateIds: kind.scheduleTemplateIds, names: kind.scheduleNames },
    })),
    groupBy: 'date',
  }
}
