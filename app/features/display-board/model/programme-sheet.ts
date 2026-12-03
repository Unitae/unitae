import type {
  ProgrammeSheetEvent,
  ProgrammeSheetMember,
  ProgrammeSheetPart,
  ProgrammeSheetTemplateOptions,
  ServiceSchedule,
} from '~/features/display-board/model/programme-sheet.type'
import { runsWidth, type TextMeasurer, type TextRun, wrapLines } from '~/features/display-board/model/sheet-text'
import { type DutyHolder, dutyHolderLabel } from '~/features/events'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { formatEventDate } from '~/shared/utils/event-time'
import { externalSpeakerLabel } from '~/shared/utils/external-speaker-label'
import { sanitizeText } from '~/shared/utils/sanitize-text'

// What the printable programme prints, line by line, before react-pdf draws it: one meeting after
// another, each part on a dotted leader to its assignee at the right edge, the services in a grid
// underneath. One description of each line feeds both the measuring and the drawing.

export const PROGRAMME_SIZE = 10.5
export const PROGRAMME_LINE_HEIGHT = 1.25
export const TRACK_INDENT = 12

// The workbook's own section colours, which members recognise.
const SECTION_COLOR_RULES: [string, string][] = [
  ['joyaux', '#5B6770'],
  ['minist', '#B07818'],
  ['chr', '#942926'],
]

export function sectionSheetColor(section: string, fallback: string): string {
  const lower = section.toLowerCase()
  return SECTION_COLOR_RULES.find(([pattern]) => lower.includes(pattern))?.[1] ?? fallback
}

/** « Mercredi 7 octobre », in the congregation's timezone. */
export function formatMeetingDate(date: Date, timezone: string): string {
  const text = formatEventDate(date, timezone, getLocale(), { weekday: 'long', day: 'numeric', month: 'long' })
  return text.charAt(0).toLocaleUpperCase(getLocale()) + text.slice(1)
}

// ── Runs ───────────────────────────────────────────────────────────────

/** An unassigned part or service. */
export const UNASSIGNED = '—'

export function memberRuns(member: ProgrammeSheetMember): TextRun[] {
  if (member.anonymizedAt != null) return [{ text: m.board_read_status_anonymized_user(), weight: 'regular' }]
  return [
    ...(member.firstname ? [{ text: `${sanitizeText(member.firstname)} `, weight: 'regular' as const }] : []),
    ...(member.lastname
      ? [{ text: sanitizeText(member.lastname).toLocaleUpperCase(getLocale()), weight: 'bold' as const }]
      : []),
  ]
}

/** Who holds a service, as its line prints them: a group in weight, a text as a visiting speaker, a person, or a dash. */
export function serviceRuns(service: { assignee?: ProgrammeSheetMember | null; holder?: DutyHolder }): TextRun[] {
  const { holder } = service
  if (holder)
    return [{ text: sanitizeText(dutyHolderLabel(holder)), weight: holder.kind === 'group' ? 'bold' : 'regular' }]
  return service.assignee ? memberRuns(service.assignee) : [{ text: UNASSIGNED, weight: 'regular' }]
}

export function assigneeRuns(part: ProgrammeSheetPart): TextRun[] {
  if (part.externalSpeaker)
    return [{ text: sanitizeText(externalSpeakerLabel(part.externalSpeaker)), weight: 'regular' }]
  if (!part.assignee) return [{ text: UNASSIGNED, weight: 'regular' }]
  return [
    ...memberRuns(part.assignee),
    ...(part.assistant
      ? [{ text: ` ${m.board_programme_and()} `, weight: 'regular' as const }, ...memberRuns(part.assistant)]
      : []),
  ]
}

// French punctuation keeps its space: « ? » never starts a line, nor « » » end one alone.
export function frenchSpacing(text: string): string {
  return text.replace(/\s+([?!:;»])/g, ' $1').replace(/«\s+/g, '« ')
}

export function topicText(part: ProgrammeSheetPart): string {
  return frenchSpacing(sanitizeText(part.topic !== '' ? part.topic : part.name))
}

// A no-break space ties « 10 min » to the topic's last word: it never starts a line alone.
export function durationText(part: ProgrammeSheetPart): string {
  return part.durationMin != null ? ` ${part.durationMin} min` : ''
}

/** The topic and its duration as one run: same weight, so the same width as the two printed. */
export function topicRuns(part: ProgrammeSheetPart): TextRun[] {
  return [{ text: topicText(part) + durationText(part), weight: 'regular' }]
}

export function trackLabel(part: ProgrammeSheetPart, index: number): string {
  return sanitizeText(part.track) || m.board_programme_room({ number: String(index + 1) })
}

// ── Meetings ───────────────────────────────────────────────────────────

export interface ProgrammeUnit<E extends ProgrammeSheetEvent = ProgrammeSheetEvent> {
  event: E
  /** Grouped by template, the template's first meeting opens with its name. */
  templateHeading: string | null
  showParts: boolean
  services: NonNullable<E['eventServiceParts']>
  /** Its services schedule by schedule, each under its title; one untitled group when they are one schedule's. */
  serviceGroups: ServiceGroup<NonNullable<E['eventServiceParts']>[number]>[]
}

export interface ServiceGroup<S> {
  /** Null for a single schedule (« Services », as before) or an unnamed one. */
  title: string | null
  services: S[]
}

/**
 * A meeting's services by duties schedule (user, 2026-11-27: a meeting may hold several), in the schedules' order, each
 * under its title. Those of one schedule stay one untitled list, as the document always showed them.
 */
export function serviceGroups<S extends { scheduleId?: number | null }>(
  services: S[],
  schedules: Readonly<Record<number, ServiceSchedule>>,
  /** The document chose this schedule among the type's: it says its name even alone. */
  titleAlone = false,
): ServiceGroup<S>[] {
  const keyOf = (service: S) => service.scheduleId ?? -1
  const keys = [...new Set(services.map(keyOf))]
  if (keys.length <= 1) {
    const title = titleAlone && keys[0] != null ? (schedules[keys[0]]?.title ?? null) : null
    return services.length === 0 ? [] : [{ title, services }]
  }
  const order = (key: number) => schedules[key]?.order ?? Number.MAX_SAFE_INTEGER
  return keys
    .sort((a, b) => order(a) - order(b) || a - b)
    .map(key => ({
      title: schedules[key]?.title ?? null,
      services: services.filter(service => keyOf(service) === key),
    }))
}

/** The meetings in reading order, each with what its template shows: the sheet's and the board screen's. */
export function programmeUnits<E extends ProgrammeSheetEvent>(
  events: E[],
  configMap: Map<number, ProgrammeSheetTemplateOptions>,
  groupBy: 'date' | 'template',
  /** The meetings' duties schedules, to title their services by (programmeServiceSchedules). */
  schedules: Readonly<Record<number, ServiceSchedule>> = {},
): ProgrammeUnit<E>[] {
  const ordered =
    groupBy === 'template'
      ? [...events].sort((a, b) => {
          const nameA = a.template?.name ?? ''
          const nameB = b.template?.name ?? ''
          if (nameA !== nameB) return nameA.localeCompare(nameB)
          return new Date(a.startDate).getTime() - new Date(b.startDate).getTime()
        })
      : events
  const seen = new Set<number>()
  // A meeting the document's choice of duties schedules leaves with nothing to show is left out (#689).
  const shown = ordered.filter(event => {
    const config = event.templateId ? configMap.get(event.templateId) : null
    const parts = (config?.parts ?? true) && event.eventParts.length > 0
    return !config?.narrowed || parts || (event.eventServiceParts ?? []).length > 0
  })
  return shown.map(event => {
    const config = event.templateId ? configMap.get(event.templateId) : null
    let templateHeading: string | null = null
    if (groupBy === 'template' && event.templateId && !seen.has(event.templateId)) {
      seen.add(event.templateId)
      templateHeading = event.template?.name ?? null
    }
    const services = ((config?.services ?? true) ? (event.eventServiceParts ?? []) : []) as NonNullable<
      E['eventServiceParts']
    >
    return {
      event,
      templateHeading,
      // A document choosing its schedules shows a meeting's parts when it holds some: a services document's services
      // then read open, as a document showing no parts did.
      showParts: config?.chosen ? event.eventParts.length > 0 : (config?.parts ?? true),
      services,
      serviceGroups: serviceGroups(services, schedules, config?.narrowed === true),
    }
  })
}

// ── Leader rows ────────────────────────────────────────────────────────
// A part on the left, its assignee at the right edge, faint dots between. When both don't fit on
// one line, the part wraps in what the assignee leaves it, and the assignee and the leader sit on
// the part's last line. A wrapped part gets its line breaks from the measure, so react-pdf sets
// exactly the lines measured and the leader starts where the last one ends.

// The shortest leader worth drawing and the space either side of it, × the size.
export const LEADER_MIN = 2.5
export const LEADER_PAD = 0.4
// Past this share of the line, an assignee wraps too rather than squeeze the part.
const WHO_MAX = 0.55
// What react-pdf may set beyond a measured line before it would wrap it again on its own.
const SLACK = 1.04

export interface LeaderLayout {
  /** The part's lines when it wraps; null when the row holds on one line. */
  leftLines: string[] | null
  leftBox: number | null
  rightBox: number | null
  /** Where the part's last line ends, from the row's left edge. */
  leftEnd: number
  /** How far the assignee's last line reaches in from the row's right edge. */
  rightStart: number
}

export function leaderLayout(
  left: TextRun[],
  right: TextRun[],
  width: number,
  measurer: TextMeasurer,
  s: number,
): LeaderLayout {
  const pad = LEADER_PAD * s
  const leftWidth = runsWidth(left, measurer, s)
  const rightWidth = runsWidth(right, measurer, s)
  if (leftWidth + 2 * pad + LEADER_MIN * s + rightWidth <= width) {
    return { leftLines: null, leftBox: null, rightBox: null, leftEnd: leftWidth, rightStart: rightWidth }
  }
  const rightWraps = rightWidth > WHO_MAX * width
  const rightBox = rightWraps ? WHO_MAX * width : rightWidth
  const leftBox = width - rightBox - 2 * pad - LEADER_MIN * s
  const leftLines = wrapLines(left, measurer, s, leftBox)
  const rightLines = wrapLines(right, measurer, s, rightBox)
  return {
    leftLines: leftLines.map(line => line.text),
    leftBox: leftBox * SLACK,
    rightBox: rightWraps ? rightBox : rightBox * SLACK,
    leftEnd: leftLines[leftLines.length - 1].width,
    rightStart: rightWraps ? rightLines[rightLines.length - 1].width : rightWidth,
  }
}
