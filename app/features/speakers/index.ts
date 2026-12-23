// Public client-safe surface of the speakers feature (visiting speakers).

export type { ExternalSpeakerOption } from './model/external-speaker.type'
export {
  normalizeCongregationName,
  normalizeSpeakerName,
  tidyCongregationName,
} from './model/speaker-congregation-name'
export type { ParsedSpeakerList } from './model/speaker-list-parse'
