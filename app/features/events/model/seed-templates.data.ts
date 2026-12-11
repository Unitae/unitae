import { AttendanceKind } from '~/features/events/model/attendance-kind.type'
import { EventTemplateKey } from '~/features/events/model/event-template.type'
import { PartPresetKey } from '~/features/events/model/part-preset.type'
import * as m from '~/i18n/paraglide/messages'
import type { locales } from '~/i18n/paraglide/runtime'

// What a new congregation's templates hold: the midweek and weekend meetings and the Memorial, their parts and services.

export type Locale = (typeof locales)[number]

interface PartDefinition {
  name: string
  section: string
  order: number
  durationMin: number | null
  allowExternalSpeaker: boolean
  // Which kind of assignment this part is. Left undefined for a part the seed
  // cannot name: songs are not assignments at all, and they are chosen per event
  // rather than guessed here. The three ministry parts carry the demonstration
  // kind by design; a week given a talk instead is changed by hand, per part.
  preset?: PartPresetKey
}

interface ServicePartDefinition {
  name: string
  key: string
}

interface TemplateDefinition {
  name: string
  key: string
  weekDay: number | null
  /** The name of the programme's schedule template, in the congregation's language (duties carry none). */
  scheduleName: string
  /** Whether the type proposes the workbook when a meeting is created (a new congregation's midweek meeting does). */
  proposesWorkbook: boolean
  isRecurring: boolean
  attendanceKind: AttendanceKind
  startTime: string
  endTime: string
  color: string
  parts: PartDefinition[]
  serviceParts: ServicePartDefinition[]
}

function getSharedServiceParts(locale: Locale): ServicePartDefinition[] {
  return [
    { name: m.seed_service_audio({}, { locale }), key: 'sono' },
    { name: m.seed_service_video({}, { locale }), key: 'video' },
    { name: m.seed_service_stage({}, { locale }), key: 'stage' },
    { name: m.seed_service_left_microphone({}, { locale }), key: 'mic-left' },
    { name: m.seed_service_right_microphone({}, { locale }), key: 'mic-right' },
    { name: m.seed_service_reception({}, { locale }), key: 'welcome' },
  ]
}

/** The templates a new congregation starts with, named in its language. */
export function getDefaultTemplates(locale: Locale): TemplateDefinition[] {
  const sharedServiceParts = getSharedServiceParts(locale)

  return [
    {
      name: m.seed_template_midweek({}, { locale }),
      key: EventTemplateKey.MidweekMeeting,
      attendanceKind: AttendanceKind.Midweek,
      weekDay: 2, // Tuesday
      scheduleName: m.seed_schedule_midweek({}, { locale }),
      proposesWorkbook: true,
      isRecurring: true,
      startTime: '19:00',
      endTime: '20:45',
      color: '#3b82f6',
      parts: [
        {
          name: m.seed_part_chairman({}, { locale }),
          preset: PartPresetKey.Chairman,
          section: '',
          order: 1,
          durationMin: null,
          allowExternalSpeaker: false,
        },
        {
          name: m.seed_part_song_and_prayer({}, { locale }),
          preset: PartPresetKey.Prayer,
          section: '',
          order: 2,
          durationMin: 5,
          allowExternalSpeaker: false,
        },
        {
          name: m.seed_part_treasures({}, { locale }),
          preset: PartPresetKey.MidweekTalk,
          section: m.seed_section_treasures({}, { locale }),
          order: 3,
          durationMin: 10,
          allowExternalSpeaker: false,
        },
        {
          name: m.seed_part_search_spiritual_pearls({}, { locale }),
          preset: PartPresetKey.MidweekTalk,
          section: m.seed_section_treasures({}, { locale }),
          order: 4,
          durationMin: 10,
          allowExternalSpeaker: false,
        },
        {
          name: m.seed_part_bible_reading({}, { locale }),
          preset: PartPresetKey.BibleReading,
          section: m.seed_section_treasures({}, { locale }),
          order: 5,
          durationMin: 4,
          allowExternalSpeaker: false,
        },
        {
          name: m.seed_part_first_part({}, { locale }),
          preset: PartPresetKey.SchoolDemonstration,
          section: m.seed_section_ministry({}, { locale }),
          order: 6,
          durationMin: null,
          allowExternalSpeaker: false,
        },
        {
          name: m.seed_part_second_part({}, { locale }),
          preset: PartPresetKey.SchoolDemonstration,
          section: m.seed_section_ministry({}, { locale }),
          order: 7,
          durationMin: null,
          allowExternalSpeaker: false,
        },
        {
          name: m.seed_part_third_part({}, { locale }),
          preset: PartPresetKey.SchoolDemonstration,
          section: m.seed_section_ministry({}, { locale }),
          order: 8,
          durationMin: null,
          allowExternalSpeaker: false,
        },
        {
          name: m.seed_part_first_part({}, { locale }),
          preset: PartPresetKey.MidweekTalk,
          section: m.seed_section_christian_life({}, { locale }),
          order: 9,
          durationMin: null,
          allowExternalSpeaker: true,
        },
        {
          name: m.seed_part_congregation_bible_study({}, { locale }),
          preset: PartPresetKey.CongregationBibleStudy,
          section: m.seed_section_christian_life({}, { locale }),
          order: 10,
          durationMin: 30,
          allowExternalSpeaker: false,
        },
        {
          name: m.seed_part_song_and_closing_prayer({}, { locale }),
          preset: PartPresetKey.Prayer,
          section: '',
          order: 11,
          durationMin: 5,
          allowExternalSpeaker: false,
        },
      ],
      serviceParts: sharedServiceParts,
    },
    {
      name: m.seed_template_weekend({}, { locale }),
      key: EventTemplateKey.WeekendMeeting,
      attendanceKind: AttendanceKind.Weekend,
      weekDay: 6, // Saturday
      scheduleName: m.seed_schedule_weekend({}, { locale }),
      proposesWorkbook: false,
      isRecurring: true,
      startTime: '10:00',
      endTime: '11:45',
      color: '#10b981',
      parts: [
        {
          name: m.seed_part_chairman({}, { locale }),
          preset: PartPresetKey.Chairman,
          section: '',
          order: 1,
          durationMin: null,
          allowExternalSpeaker: false,
        },
        {
          name: m.seed_part_song_and_prayer({}, { locale }),
          preset: PartPresetKey.Prayer,
          section: '',
          order: 2,
          durationMin: 5,
          allowExternalSpeaker: false,
        },
        {
          name: m.seed_part_public_discourse({}, { locale }),
          preset: PartPresetKey.PublicTalk,
          section: '',
          order: 3,
          durationMin: 30,
          allowExternalSpeaker: true,
        },
        {
          name: m.seed_part_watchtower_study({}, { locale }),
          preset: PartPresetKey.WatchtowerStudy,
          section: '',
          order: 4,
          durationMin: 60,
          allowExternalSpeaker: false,
        },
        {
          name: m.seed_part_song_and_closing_prayer({}, { locale }),
          preset: PartPresetKey.Prayer,
          section: '',
          order: 5,
          durationMin: 5,
          allowExternalSpeaker: false,
        },
      ],
      serviceParts: sharedServiceParts,
    },
    {
      name: m.seed_template_memorial({}, { locale }),
      key: EventTemplateKey.Memorial,
      attendanceKind: AttendanceKind.Separate,
      weekDay: null,
      scheduleName: m.seed_schedule_memorial({}, { locale }),
      proposesWorkbook: false,
      isRecurring: false,
      startTime: '19:00',
      endTime: '20:30',
      color: '#f59e0b',
      parts: [
        {
          name: m.seed_part_song_and_prayer({}, { locale }),
          preset: PartPresetKey.Prayer,
          section: '',
          order: 1,
          durationMin: 5,
          allowExternalSpeaker: false,
        },
        {
          name: m.seed_part_memorial_discourse({}, { locale }),
          preset: PartPresetKey.PublicTalk,
          section: '',
          order: 2,
          durationMin: 45,
          allowExternalSpeaker: true,
        },
        {
          name: m.seed_part_prayer_bread({}, { locale }),
          preset: PartPresetKey.Prayer,
          section: '',
          order: 3,
          durationMin: null,
          allowExternalSpeaker: false,
        },
        {
          name: m.seed_part_prayer_wine({}, { locale }),
          preset: PartPresetKey.Prayer,
          section: '',
          order: 4,
          durationMin: null,
          allowExternalSpeaker: false,
        },
        {
          name: m.seed_part_song_and_closing_prayer({}, { locale }),
          preset: PartPresetKey.Prayer,
          section: '',
          order: 5,
          durationMin: 5,
          allowExternalSpeaker: false,
        },
      ],
      serviceParts: sharedServiceParts,
    },
    {
      name: m.seed_template_freeform({}, { locale }),
      key: EventTemplateKey.Freeform,
      attendanceKind: AttendanceKind.None,
      weekDay: null,
      scheduleName: '',
      proposesWorkbook: false,
      isRecurring: false,
      startTime: '19:00',
      endTime: '21:00',
      color: '#6366f1',
      parts: [],
      serviceParts: [],
    },
  ]
}

/**
 * The hours the seed gives a built-in type, the same in every language; null for any other key. A restore of an archive
 * that carries no hours (older than 2.16) gives a seeded meeting's recurrence these, as the kind it lands on held them.
 */
export function seededHours(key: string): { startTime: string; endTime: string } | null {
  const definition = getDefaultTemplates('fr').find(template => template.key === key)
  return definition == null ? null : { startTime: definition.startTime, endTime: definition.endTime }
}
