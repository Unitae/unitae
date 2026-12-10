import { z } from 'zod'
import type { WorkbookDecisions } from '~/features/events/model/workbook-planning.type'

// The decisions « Valider les changements » posts, as the JSON of the `decisions` field. Checked here at the boundary;
// whether they still cover the programme is the service's to say (the proposal is recomputed there).

const itemId = z.number().int().positive()

export const workbookDecisionsSchema = z.object({
  keep: z.array(itemId).max(500).default([]),
  place: z.record(z.string().regex(/^part-\d{1,3}$/), itemId.nullable()).default({}),
  fingerprint: z.string().max(20_000).optional(),
})

export type ParsedWorkbookDecisions = { ok: true; value: WorkbookDecisions } | { ok: false; error: string }

/** The decisions a form posted: the JSON string of `WorkbookDecisions`, or a refusal saying why it cannot be read. */
export function parseWorkbookDecisions(raw: FormDataEntryValue | null): ParsedWorkbookDecisions {
  if (typeof raw !== 'string' || raw === '') return { ok: false, error: 'decisions are missing' }
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    return { ok: false, error: 'decisions are not JSON' }
  }
  const parsed = workbookDecisionsSchema.safeParse(json)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'decisions are invalid' }
  const { keep, place, fingerprint } = parsed.data
  return { ok: true, value: { keep, place, ...(fingerprint == null ? {} : { fingerprint }) } }
}
