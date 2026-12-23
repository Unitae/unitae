// Public client-safe surface of the workbook feature (the midweek workbook: its PDF, the proposal and its panel).

export { workbookListLinkOf } from './model/workbook-list-link'
export { WORKBOOK_PROPOSAL_PARAM, type WorkbookPanelState } from './model/workbook-planning.type'
export { copySourceOf } from './model/workbook-planning-view'
export { slotOfPart, WORKBOOK_KIND_PRESET } from './model/workbook-proposal'
export { type WorkbookInput, workbookSchema } from './schemas/workbook.schema'
export { WorkbookProgramme } from './ui/WorkbookProgramme'
