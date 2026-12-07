import { type ProgrammeDynamicConfig, parseProgrammeConfig } from '~/features/display-board/model/dynamic-document.type'
import type { ChosenSchedules } from '~/features/display-board/schemas/dynamic-config.schema'
import { startOfCurrentMonth } from '~/features/display-board/server/dynamic-documents.server'
import { isChosen } from '~/features/display-board/server/programme-schedules.server'
import { eventShowsSchedules } from '~/features/events'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'

const logger = createLogger('event-link')

/**
 * The event as a document would see it, or null if none could show it.
 *
 * Matching the template is not the same as holding the event: a document renders the events of its kinds from the
 * start of the current month onwards, so one that has aged out would leave the reader on a programme their assignment
 * is not in, with nothing on the page to say why. The link is a schedule surface's: it must point where the
 * event appears, so an event with only draft schedules gets none.
 */
async function readRenderableEvent(
  db: TransactionClient,
  event: { id: number; templateId: number | null },
  congregationId: number,
) {
  const row = await db.event.findFirst({
    where: { id: event.id, congregationId },
    select: {
      startDate: true,
      template: { select: { key: true } },
      schedules: {
        select: {
          id: true,
          status: true,
          scheduleTemplateId: true,
          name: true,
          key: true,
          _count: { select: { items: true } },
        },
      },
    },
  })
  if (!row) {
    // The caller just persisted a write referencing this event, so its
    // disappearing here is a real race worth surfacing rather than masking.
    logger.warn('programme link fell back to /board: event missing at resolve time', {
      eventId: event.id,
      templateId: event.templateId,
      congregationId,
    })
    return null
  }
  if (!eventShowsSchedules(row)) return null
  if (row.startDate < startOfCurrentMonth()) return null
  return row
}

type EventSchedule = {
  id: number
  status: string
  scheduleTemplateId: number | null
  name: string | null
  key: string | null
  _count: { items: number }
}

/**
 * Whether a document choosing these schedules lists the event: one of its published schedules holding something
 * is chosen, and so is the one the notified item is in. Read only when such a document holds the event's type.
 */
async function listsEvent(
  db: TransactionClient,
  schedules: EventSchedule[],
  itemId: number | undefined,
  congregationId: number,
) {
  const shown = () => schedules.filter(schedule => schedule.status === 'published' && schedule._count.items > 0)
  const itemSchedule =
    itemId == null
      ? null
      : ((await db.item.findFirst({ where: { id: itemId, congregationId }, select: { scheduleId: true } }))
          ?.scheduleId ?? null)
  return (chosen: ChosenSchedules) =>
    shown().some(schedule => isChosen(schedule, chosen)) &&
    (itemSchedule == null || shown().some(schedule => schedule.id === itemSchedule && isChosen(schedule, chosen)))
}

/**
 * The configured documents holding the event's type, with how many types each lists; one choosing its schedules
 * only when it lists the event.
 */
function configuredMatches(
  parsed: { candidate: { id: number }; config: ProgrammeDynamicConfig | null; hasConfigField: boolean }[],
  templateId: number,
  holds: (chosen: ChosenSchedules) => boolean,
  congregationId: number,
) {
  const matches: { id: number; breadth: number }[] = []
  for (const { candidate, config, hasConfigField } of parsed) {
    // A non-null `dynamicConfig` that fails to parse is a data-integrity issue,
    // not a legit legacy row. Log so operators can spot it — the row would
    // otherwise silently keep falling through to /board forever.
    if (hasConfigField && config == null) {
      logger.warn('programme dynamic doc has malformed dynamicConfig, skipping', {
        candidateId: candidate.id,
        congregationId,
      })
      continue
    }
    const ofType = config?.templates.find(t => t.templateId === templateId)
    if (ofType != null && (ofType.schedules == null || holds(ofType.schedules))) {
      matches.push({ id: candidate.id, breadth: config?.templates.length ?? 0 })
    }
  }
  return matches
}

// Resolves the best-effort public URL where an assignee can view their upcoming
// event. Preferred target is a Programme dynamic document on the board that
// covers this event's template — publishers already have `BoardViewer` so the
// link lands them on the read-only viewer, not the elders-only /programs/*
// editing surface. If no such document exists, falls back to /board so the
// button still points somewhere meaningful.
//
// The returned URL is embedded in the notification payload at notify time,
// so it reflects the state of the board at the moment the notification fires
// (not at delivery). If an admin later removes the tile, existing pending
// notifications retain the resolved-at-notify-time URL — worst case the
// viewer route redirects back to /board.
export function resolveProgrammeLink(
  db: TransactionClient,
  event: { id: number; templateId: number | null },
  congregationId: number,
  /** The item a notice is about: a document choosing its schedules must hold that item's schedule. */
  itemId?: number,
): Promise<string> {
  return programmeLinkResolver(db, congregationId)(event, itemId)
}

/**
 * A resolver for many events of one congregation within one request. The programme documents it chooses from are read
 * once, on the first event that needs them, not once per event.
 */
export function programmeLinkResolver(
  db: TransactionClient,
  congregationId: number,
): (event: { id: number; templateId: number | null }, itemId?: number) => Promise<string> {
  let candidates: ReturnType<typeof loadProgrammeCandidates> | undefined
  const loadOnce = () => (candidates ??= loadProgrammeCandidates(db, congregationId))
  return (event, itemId) => linkFor(db, event, congregationId, itemId, loadOnce)
}

function loadProgrammeCandidates(db: TransactionClient, congregationId: number) {
  return db.boardDynamicDocumentSettings.findMany({
    where: { congregationId, dynamicType: 'programme' },
    orderBy: { id: 'asc' },
    select: { id: true, dynamicRef: true, dynamicConfig: true },
  })
}

async function linkFor(
  db: TransactionClient,
  event: { id: number; templateId: number | null },
  congregationId: number,
  itemId: number | undefined,
  loadCandidates: () => ReturnType<typeof loadProgrammeCandidates>,
): Promise<string> {
  if (event.templateId == null) return '/board'

  const eventRow = await readRenderableEvent(db, event, congregationId)
  if (!eventRow) return '/board'

  const candidates = await loadCandidates()
  if (candidates.length === 0) return '/board'

  // Pre-parse each candidate's config once so the legacy-fallback pass below
  // reuses the result without re-parsing (also avoids the double-parse in the
  // "corrupt JSON vs. no config" check).
  const parsed = candidates.map(c => ({
    candidate: c,
    config: c.dynamicConfig == null ? null : parseProgrammeConfig(c.dynamicConfig),
    hasConfigField: c.dynamicConfig != null,
  }))

  const choosing = parsed.some(({ config }) =>
    config?.templates.some(t => t.templateId === event.templateId && t.schedules != null),
  )
  const holds = choosing ? await listsEvent(db, eventRow.schedules, itemId, congregationId) : () => true
  const matches = configuredMatches(parsed, event.templateId, holds, congregationId)

  // Several documents can hold the same event and nothing in the model says
  // which one it belongs to. The narrowest is the likelier destination — a
  // document built for this one programme beats a catch-all — and id breaks
  // the remaining tie so the same event always resolves the same way. Giving a
  // document a scope of its own is what would answer this properly.
  if (matches.length > 0) {
    const best = matches.sort((a, b) => a.breadth - b.breadth || a.id - b.id)[0]
    return `/board/dynamic/${best?.id}/viewer?eventId=${event.id}`
  }

  // No multi-template match — fall back to legacy `dynamicRef` (template key).
  // Only the rows that never carried a config field are eligible; malformed-
  // config rows are treated as broken and don't earn a legacy retry.
  const legacyCandidates = parsed.filter(p => !p.hasConfigField && p.candidate.dynamicRef != null)
  if (legacyCandidates.length === 0) return '/board'

  const templateKey = eventRow.template?.key
  if (!templateKey) return '/board'

  for (const { candidate } of legacyCandidates) {
    if (candidate.dynamicRef === templateKey) {
      return `/board/dynamic/${candidate.id}/viewer?eventId=${event.id}`
    }
  }

  return '/board'
}
