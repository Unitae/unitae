// Public server-only surface of the speakers feature (visiting speakers).

export {
  activeExternalSpeaker,
  getSpeakerVisits,
  listExternalSpeakerOptions,
  listRecentSpeakerParts,
  listSpeakerDirectory,
} from './server/external-speakers.queries'
export { createExternalSpeaker, deleteExternalSpeaker } from './server/external-speakers.server'
export { getOurSpeakerListPage } from './server/our-speakers.queries'
export { removeOurSpeakerEntry } from './server/our-speakers.server'
export { MAX_SPEAKER_LIST_BYTES } from './server/speaker-list-file.server'
