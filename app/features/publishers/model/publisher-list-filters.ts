/** Which list the publishers page shows: the active roll (default), the inactive, the students, or those who left. */
export const PUBLISHER_STATUSES = ['active', 'inactive', 'student', 'left'] as const
export type PublisherStatus = (typeof PUBLISHER_STATUSES)[number]

/** Appointments and ongoing pioneer service, shown as tags and filterable. */
export const PRIVILEGES = [
  'elder',
  'servant',
  'regular-pioneer',
  'auxiliary-pioneer',
  'special-pioneer',
  'missionary',
] as const
export type Privilege = (typeof PRIVILEGES)[number]

/** Whether a baptism date is on record: baptized publishers, or the others. */
export const BAPTISM_FILTERS = ['baptized', 'unbaptized'] as const
export type BaptismFilter = (typeof BAPTISM_FILTERS)[number]

/** How the list is ordered: by name, by group, or (those who left) by departure, latest first. */
export const PUBLISHER_SORTS = ['name', 'group', 'departure'] as const
export type PublisherSort = (typeof PUBLISHER_SORTS)[number]

/** The orders each list offers, its default first. */
export function publisherSortOptions(status: PublisherStatus): PublisherSort[] {
  return status === 'left' ? ['departure', 'name'] : ['name', 'group']
}

export interface PublisherListFilters {
  search: string
  groupIds: number[]
  /** « Sans groupe » (`group=none`): those in no group, beside the groups chosen. */
  noGroup: boolean
  privilege: Privilege | null
  baptism: BaptismFilter | null
  status: PublisherStatus
  sort: PublisherSort
}

/** The `group` value that stands for « Sans groupe ». */
export const NO_GROUP_PARAM = 'none'

const isOneOf = <T extends string>(values: readonly T[], value: string | null): value is T =>
  value != null && (values as readonly string[]).includes(value)

/** The list filters from the page URL; unknown values fall back to every active publisher. */
export function parsePublisherListParams(params: URLSearchParams): PublisherListFilters {
  const privilege = params.get('privilege')
  const baptism = params.get('baptism')
  const status = params.get('status')
  const groups = params.getAll('group')
  const list: PublisherStatus = isOneOf(PUBLISHER_STATUSES, status) ? status : 'active'
  const sorts = publisherSortOptions(list)
  const sort = params.get('sort')
  return {
    search: params.get('q')?.trim() ?? '',
    groupIds: groups.map(Number).filter(id => Number.isInteger(id) && id > 0),
    noGroup: groups.includes(NO_GROUP_PARAM),
    privilege: isOneOf(PRIVILEGES, privilege) ? privilege : null,
    baptism: isOneOf(BAPTISM_FILTERS, baptism) ? baptism : null,
    status: list,
    // An order the list does not offer falls back to its default.
    sort: isOneOf(sorts, sort) ? sort : sorts[0],
  }
}

/** Whether the list is narrowed: the status picks a list rather than narrowing one. */
export function hasNarrowingFilters(filters: Omit<PublisherListFilters, 'sort'>): boolean {
  return (
    filters.search !== '' ||
    filters.groupIds.length > 0 ||
    filters.noGroup ||
    filters.privilege != null ||
    filters.baptism != null
  )
}
