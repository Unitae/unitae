import { redirect } from 'react-router'
import { readAppearanceOverride } from '~/features/display-board/model/appearance-override'
import { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import { isPrintableDynamicDocument } from '~/features/display-board/model/printable-document'
import { sheetDataFor } from '~/features/display-board/model/programme-sheet-window'
import { parseAppearance } from '~/features/display-board/schemas/appearance.schema'
import { getDynamicDocumentData } from '~/features/display-board/server/dynamic-documents.server'
import { calendarDayOf, dynamicPdfEtag } from '~/features/display-board/server/dynamic-pdf-etag.server'
import { filterDynamicDataToEvent, readEventIdParam } from '~/features/display-board/server/event-filter.server'
import { withServiceSchedules } from '~/features/display-board/server/programme-schedules.server'
import { buildSectionVisibilityFilter } from '~/features/display-board/server/section-visibility.server'
import { buildBoardSheet } from '~/features/display-board/ui/dynamic/pdf/board-sheet'
import { NO_ACCOUNT } from '~/features/events/index.server'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import {
  congregationContext,
  currentAccountContext,
  permissionsContext,
  requirePermission,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import { isDemoCongregation } from '~/shared/domain/demo-mode.server'
import { answerConditionally } from '~/shared/infra/conditional-response.server'
import logger from '~/shared/infra/logger.server'
import { renderPdfResponse, sanitizeFilename } from '~/shared/infra/pdf.server'
import { Permission } from '~/shared/types/permission'
import { requireParamId } from '~/shared/utils/params.server'
import type { Route } from './+types/pdf'

// The document's kind names the file when its title gives nothing usable.
const FALLBACK_FILENAMES: Record<DynamicType, () => string> = {
  [DynamicType.Organigram]: m.board_dynamic_type_organigram,
  [DynamicType.PublisherGroups]: m.board_dynamic_type_groups,
  [DynamicType.Pioneers]: m.board_dynamic_type_pioneers,
  [DynamicType.Programme]: m.board_dynamic_type_programme,
  [DynamicType.EventsList]: m.board_dynamic_type_events_list,
  [DynamicType.Table]: m.board_dynamic_type_table,
  [DynamicType.Week]: m.board_dynamic_type_week,
}

/**
 * The printable sheet of a dynamic document, guarded exactly like the viewer: board permission
 * plus the section's own visibility — a PDF URL must not show anyone a document the board itself
 * would not. It reads the same data as the viewer, so both show the same people and events; the
 * programme prints this month and the next. Paper shows the events for everyone only, whoever downloads it.
 */
export async function loader({ params, request, context }: Route.LoaderArgs) {
  const permissions = context.get(permissionsContext)
  requirePermission(permissions, Permission.CanViewBoard)
  const currentUser = context.get(currentAccountContext)
  // The resolved public name (displayName ?? name) — what every header shows. On managed
  // hosting the raw `Congregation.name` is the provisioning-time value, not the chosen one.
  const { displayName: congregationName, timezone } = context.get(congregationContext)
  const dynamicId = requireParamId(params.dynamicId, '/board')

  // The reads and their guards run in the scope; the sheet is laid out and rendered after it closes, so a slow
  // render never holds a pool connection.
  const scoped = await withScopeFromContext(context, async db => {
    const { congregationId } = currentUser
    const settings = await db.boardDynamicDocumentSettings.findFirst({
      where: {
        id: dynamicId,
        congregationId,
        section: await buildSectionVisibilityFilter(db, currentUser.id, congregationId),
      },
    })
    if (!settings) throw redirect('/board')

    const rawData = await getDynamicDocumentData(
      db,
      settings.dynamicType,
      settings.dynamicRef,
      congregationId,
      NO_ACCOUNT,
      {
        showServices: settings.showServices,
        dynamicConfig: settings.dynamicConfig,
        attendance: { timeZone: timezone, now: new Date() },
      },
    )
    // A viewer opened on one event (notification deep link) downloads that event, not the month.
    const eventId = readEventIdParam(request)
    const narrowed = filterDynamicDataToEvent(rawData, eventId)
    const { requestedEventMissing } = narrowed
    const filtered = await withServiceSchedules(db, narrowed.data, congregationId)
    if (!filtered) {
      // Not an empty document but an unreadable one: an unknown type, or a stored config that no
      // longer parses. The viewer shows its empty state too, so leave a trace for whoever looks.
      logger.warn(`Board PDF refused: no data for dynamic document ${settings.id} (type ${settings.dynamicType}).`)
      throw redirect('/board')
    }
    return {
      filtered,
      eventId,
      requestedEventMissing,
      title: settings.title,
      appearance: settings.appearance,
    }
  })

  const asOf = new Date()
  const data = sheetDataFor(scoped.filtered, {
    now: asOf,
    timezone,
    narrowedToEvent: scoped.eventId != null && !scoped.requestedEventMissing,
  })
  // Same rule as the viewer's download button: an empty document would print a blank page.
  if (!isPrintableDynamicDocument(data)) throw redirect('/board')

  const { title } = scoped
  // The programme's guard stays the board's, not `CanViewPrograms`: the sheet shows nothing this
  // account cannot already read on the board screen.
  // The form's preview asks for an appearance not saved yet; only those who may change it get one.
  const override = permissions.has(Permission.CanManageDynamicBoardDocuments)
    ? readAppearanceOverride(new URL(request.url).searchParams)
    : null
  const appearance = parseAppearance(data.type, override ?? scoped.appearance)
  const demo = isDemoCongregation(context.get(congregationContext))
  const filename = `${sanitizeFilename(title.toLowerCase()) || sanitizeFilename(FALLBACK_FILENAMES[data.type]().toLowerCase())}.pdf`
  // The tag names everything the sheet is made of, after the reader's rights: a repeated request for the same sheet
  // is answered 304 and the sheet is not laid out again.
  const etag = dynamicPdfEtag({
    congregationId: currentUser.congregationId,
    readerId: currentUser.id,
    locale: getLocale(),
    demo,
    title,
    congregationName,
    timezone,
    day: calendarDayOf(asOf, timezone),
    appearance,
    data,
  })
  return answerConditionally(request, etag, async () => {
    const sheet = await buildBoardSheet(data, appearance, { title, congregationName, asOf, timezone })
    return renderPdfResponse(sheet, filename, { demo })
  })
}
