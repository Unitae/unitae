import type { EntityFile } from './data-transfer.type'

/**
 * One archive file of an export. Its `export` reads the rows when it runs: a builder that lists the steps never touches
 * the database, so the list can be built, and checked, without one.
 */
export interface ExportStep {
  name: EntityFile
  export: () => Promise<Record<string, unknown>[]>
}
