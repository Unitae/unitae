import type { useFetcher } from 'react-router'
import type { DutyGroup } from '~/features/events/model/duty-holder'
import type { ExternalSpeakerOption } from '~/features/events/model/external-speaker.type'
import { getLocale } from '~/i18n/paraglide/runtime'
import type { PersonOption } from './AssignPartEditor'

// What the meeting page's two assignment editors are given: who may take the open part's slots or the open service,
// the speakers from elsewhere, and the dates' time zone and year.

interface Options {
  eventId: number
  startDate: Date | string
  timezone: string
  users: PersonOption[]
  partCandidates: Record<number, { speakerIds: number[]; readerIds: number[] }>
  serviceCandidates: Record<number, number[]>
  externalSpeakers: ExternalSpeakerOption[]
  /** The groups a duty that allows one may go to (D61). */
  dutyGroups: DutyGroup[]
  partId: number | undefined
  serviceId: number | undefined
  partFetcher: ReturnType<typeof useFetcher>
  serviceFetcher: ReturnType<typeof useFetcher>
}

export function assignEditors(options: Options) {
  const { eventId, timezone, partId, serviceId } = options
  const userById = new Map(options.users.map(user => [user.id, user]))
  const people = (ids: number[] | undefined) =>
    (ids ?? []).map(id => userById.get(id)).filter((user): user is PersonOption => user != null)
  const referenceYear = Number(
    new Intl.DateTimeFormat(getLocale(), { timeZone: timezone, year: 'numeric' }).format(new Date(options.startDate)),
  )
  return {
    partEditor: {
      timeZone: timezone,
      referenceYear,
      speakerCandidates: people(partId != null ? options.partCandidates[partId]?.speakerIds : []),
      readerCandidates: people(partId != null ? options.partCandidates[partId]?.readerIds : []),
      externalSpeakers: options.externalSpeakers,
      eventId,
      fetcher: options.partFetcher,
    },
    serviceEditor: {
      timeZone: timezone,
      referenceYear,
      candidates: people(serviceId != null ? options.serviceCandidates[serviceId] : []),
      groups: options.dutyGroups,
      eventId,
      fetcher: options.serviceFetcher,
    },
  }
}
