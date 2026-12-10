import { PartPresetScope } from '~/features/events/model/part-preset.type'
import { partPresetName } from '~/features/events/model/part-preset-defaults'
import { externalPersonId } from '~/features/events/model/workbook-planning-view'
import {
  type ProposalPerson,
  WORKBOOK_SLOTS,
  type WorkbookSlotChoices,
} from '~/features/events/model/workbook-proposal.type'
import { PART_ITEM_ORDER } from '~/features/events/server/item-projection.server'
import { locales } from '~/i18n/paraglide/runtime'
import { getSetting } from '~/shared/domain/settings.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { CongregationSettingKey } from '~/shared/types/congregation-setting-key'
import {
  EXTERNAL_SPEAKER_LABEL_SELECT,
  type ExternalSpeakerLabelSource,
  externalSpeakerLabel,
} from '~/shared/utils/external-speaker-label'
import { formatPersonName } from '~/shared/utils/format-person-name'

// Read side of the workbook pre-fill: a programme's items with their people, the congregation's part types, and the
// custom types mapped to workbook slots. Scoped by RLS (the caller runs inside withScopeFromContext).

type PersonName = { id: number; firstname: string | null; lastname: string | null }

const PERSON = { select: { id: true, firstname: true, lastname: true } } as const
const SPEAKER = { select: { id: true, ...EXTERNAL_SPEAKER_LABEL_SELECT } } as const

const ITEM_PEOPLE_INCLUDE = {
  assignee: PERSON,
  assistant: PERSON,
  externalSpeaker: SPEAKER,
  preset: { select: { id: true, key: true, isSystem: true } },
  rooms: {
    select: {
      id: true,
      roomId: true,
      assigneeId: true,
      assistantId: true,
      externalSpeakerId: true,
      assignee: PERSON,
      assistant: PERSON,
      externalSpeaker: SPEAKER,
      room: { select: { name: true } },
    },
  },
} as const

/** A part type the congregation has: a system one (by its key) or a custom one (by its id). */
export interface PresetRow {
  id: number
  key: string
  isSystem: boolean
  /** Its name as the congregation reads it: its own wording, or the catalogue's in the locale. */
  name: string
  speakerLabel: string | null
  readerLabel: string | null
  allowExternalSpeaker: boolean
  hasReaderSlot: boolean
}

/** A programme item as the workbook reads it: its columns, its type and everyone it holds. */
export interface ProgrammeItem {
  id: number
  name: string
  order: number
  trackOrder: number | null
  section: string
  track: string
  durationMin: number | null
  topic: string
  speakerLabel: string | null
  readerLabel: string | null
  allowExternalSpeaker: boolean
  presetId: number | null
  presetIsSystem: boolean
  /** The template's part it was made from, if any. */
  templateItemId: number | null
  presetKey: string | null
  assigneeId: number | null
  assistantId: number | null
  externalSpeakerId: number | null
  rooms: {
    id: number
    roomId: number
    roomName: string | null
    assigneeId: number | null
    assistantId: number | null
    externalSpeakerId: number | null
  }[]
  /** Who the item holds: members by their id, external speakers by the negated id of the speaker. */
  people: ProposalPerson[]
  /** The display name of each person in `people`. */
  nameOf: Map<number, string>
  roomIds: number[]
}

const logger = createLogger('workbook-programme')

type MessageLocale = (typeof locales)[number]

function isMessageLocale(value: string): value is MessageLocale {
  return (locales as readonly string[]).includes(value)
}

/**
 * The part types of the congregation, named in the reader's locale (every locale the app ships, Portuguese included).
 * A locale the app does not ship falls back to the runtime's own, as the type's key does not name it.
 */
export async function readPresets(db: TransactionClient, congregationId: number, locale: string): Promise<PresetRow[]> {
  const messageLocale = isMessageLocale(locale) ? locale : undefined
  const presets = await db.partPreset.findMany({
    where: { congregationId, scope: PartPresetScope.Part },
    select: {
      id: true,
      key: true,
      name: true,
      isSystem: true,
      speakerLabel: true,
      readerLabel: true,
      allowExternalSpeaker: true,
      hasReaderSlot: true,
    },
  })
  return presets.map(preset => ({ ...preset, name: partPresetName(preset, messageLocale) }))
}

/**
 * The custom types mapped to workbook slots. A mapping whose type is gone, or is a system type now, is dropped: it
 * would otherwise classify items wrongly. Empty when the setting is absent or unreadable.
 */
export async function readSlotChoices(
  db: TransactionClient,
  congregationId: number,
  presets: readonly PresetRow[],
): Promise<WorkbookSlotChoices> {
  const raw = await getSetting(db, CongregationSettingKey.WorkbookSlotChoices, congregationId)
  if (raw == null) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    // Kept as the fallback (no slot choice), but said: the setting was written by someone or something else.
    logger.warn('workbook slot choices are not JSON; no slot is mapped', { congregationId })
    return {}
  }
  if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    logger.warn('workbook slot choices are not an object; no slot is mapped', { congregationId })
    return {}
  }
  // Stored by the type's key, not its id: a congregation's archive gives its types new ids when imported.
  const custom = new Map(presets.filter(preset => !preset.isSystem).map(preset => [preset.key, preset.id]))
  const choices: WorkbookSlotChoices = {}
  for (const slot of WORKBOOK_SLOTS) {
    const value = (parsed as Record<string, unknown>)[slot]
    const id = typeof value === 'string' ? custom.get(value) : undefined
    if (id !== undefined) choices[slot] = id
  }
  return choices
}

/** The slot choices as stored: each custom type by its key, which an import keeps. Types gone are left out. */
export function storedSlotChoices(choices: WorkbookSlotChoices, presets: readonly PresetRow[]): string {
  const stored: Record<string, string> = {}
  for (const slot of WORKBOOK_SLOTS) {
    const key = presets.find(preset => preset.id === choices[slot] && !preset.isSystem)?.key
    if (key) stored[slot] = key
  }
  return JSON.stringify(stored)
}

/** The programme's items, in its order, with their people (the rooms' included). */
export async function readProgrammeItems(
  db: TransactionClient,
  scheduleId: number,
  eventId: number,
  congregationId: number,
): Promise<ProgrammeItem[]> {
  const items = await db.item.findMany({
    where: { scheduleId, eventId, congregationId },
    include: ITEM_PEOPLE_INCLUDE,
    orderBy: PART_ITEM_ORDER,
  })
  return items.map(item => {
    const people: ProposalPerson[] = []
    const nameOf = new Map<number, string>()
    const hold = (memberId: number, name: string, roomName: string | null) => {
      if (!nameOf.has(memberId)) nameOf.set(memberId, name)
      people.push({ memberId, roomName })
    }
    const holdMember = (person: PersonName | null, roomName: string | null) => {
      if (person != null) hold(person.id, formatPersonName(person), roomName)
    }
    const holdSpeaker = (speaker: ExternalSpeakerLabelSource | null, id: number | null, roomName: string | null) => {
      if (speaker != null && id != null) hold(externalPersonId(id), externalSpeakerLabel(speaker), roomName)
    }
    holdMember(item.assignee, null)
    holdMember(item.assistant, null)
    holdSpeaker(item.externalSpeaker, item.externalSpeakerId, null)
    for (const row of item.rooms) {
      const roomName = row.room.name
      holdMember(row.assignee, roomName)
      holdMember(row.assistant, roomName)
      holdSpeaker(row.externalSpeaker, row.externalSpeakerId, roomName)
    }
    return {
      id: item.id,
      name: item.name,
      order: item.order,
      trackOrder: item.trackOrder,
      section: item.section,
      track: item.track,
      durationMin: item.durationMin,
      topic: item.topic,
      speakerLabel: item.speakerLabel,
      readerLabel: item.readerLabel,
      allowExternalSpeaker: item.allowExternalSpeaker,
      presetId: item.preset?.id ?? null,
      templateItemId: item.templateItemId,
      presetIsSystem: item.preset?.isSystem ?? false,
      presetKey: item.preset?.isSystem ? item.preset.key : null,
      assigneeId: item.assigneeId,
      assistantId: item.assistantId,
      externalSpeakerId: item.externalSpeakerId,
      rooms: item.rooms.map(row => ({
        id: row.id,
        roomId: row.roomId,
        roomName: row.room.name,
        assigneeId: row.assigneeId,
        assistantId: row.assistantId,
        externalSpeakerId: row.externalSpeakerId,
      })),
      people,
      nameOf,
      roomIds: item.rooms.map(row => row.roomId),
    }
  })
}
