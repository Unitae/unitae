// Public server-only surface of the display-board feature.

export { DynamicType, isDynamicType } from './model/dynamic-document.type'
export { parseAppearance } from './schemas/appearance.schema'
export { parseProgrammeDynamicConfig, readStoredProgrammeConfig } from './schemas/dynamic-config.schema'
export { BOARD_FALLBACK_FAMILY, loadBoardPdfTypeface } from './server/board-pdf-fonts.server'
export { type BoardItem, listBoardItems } from './server/board-reading.queries'
export { programmeLinkResolver, resolveProgrammeLink } from './server/event-link.server'
export { followLinkedScheduleTemplate } from './server/follow-linked-schedule-template.server'
export { boardNotifications } from './server/notifications.server'
export { rehomeScheduleTemplateChoice } from './server/rehome-schedule-choice.server'
export { buildSectionVisibilityFilter } from './server/section-visibility.server'
