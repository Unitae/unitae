// The classes of a data table's rows: a hairline under each row and one padding for every table of the app. A row
// that sets its own height or no hairline (a list whose rows are rules of their own) does not use these.

/** The hairline under a row and the horizontal padding of a cell. */
export const TABLE_RULE = 'border-border border-b px-3.5'

/** A column heading: a 40 px row, the text faint, no wrap. */
export const TABLE_HEAD = `h-10 whitespace-nowrap text-left font-medium text-faint text-sm ${TABLE_RULE}`

/** A body cell: text at the body size, the content aligned to the top of a row that wraps. */
export const TABLE_CELL = `${TABLE_RULE} py-2 text-sm align-top`
