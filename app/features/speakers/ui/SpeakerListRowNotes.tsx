import { Tag } from '@unitae/ui'
import type { ListSpeakerFields } from '~/features/speakers/model/speaker-list.type'
import type { ListAnswer, ListRow } from '~/features/speakers/model/speaker-list-diff'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import type { SpeakerListUpdateState } from './use-speaker-list-update'

// Under a row's name in a list update: its state as tags, and the question it asks, if any — a missing speaker to
// remove or keep, a name known elsewhere or sharing a contact with one of ours to tell apart.

type Status = { label: string; tone?: string } | null

function missingStatus(row: ListRow): Status {
  if (row.keep == null) return { label: m.external_speakers_update_tag_missing(), tone: 'warning' }
  return row.keep
    ? { label: m.external_speakers_update_tag_kept() }
    : { label: m.external_speakers_update_tag_retired(), tone: 'danger' }
}

/** A name known in another congregation, or sharing a contact with one of ours, before and after the answer. */
function questionStatus(row: ListRow, answer: ListAnswer | undefined): Status {
  if (row.status === 'elsewhere') {
    const congregation = row.elsewhere?.congregationName ?? ''
    if (answer === 'move') return { label: m.external_speakers_update_tag_moving({ congregation }) }
    return { label: m.external_speakers_update_tag_elsewhere({ congregation }), tone: 'warning' }
  }
  if (answer === 'same') return { label: m.external_speakers_update_tag_changed() }
  return { label: m.external_speakers_update_tag_similar({ name: row.similar?.name ?? '' }), tone: 'warning' }
}

function statusOf(
  row: ListRow,
  changed: (keyof ListSpeakerFields)[],
  answer: ListAnswer | undefined,
  compared: boolean,
): Status {
  if (row.status === 'retired') return missingStatus(row)
  if (row.status === 'returning') return { label: m.external_speakers_update_tag_returning(), tone: 'brand' }
  if (row.status === 'new' || answer === 'new') return { label: m.external_speakers_update_tag_new(), tone: 'brand' }
  if (row.status === 'elsewhere' || row.status === 'similar') return questionStatus(row, answer)
  if (changed.length > 0) return { label: m.external_speakers_update_tag_changed() }
  // Nothing compared yet: an untouched row says nothing.
  return compared ? { label: m.external_speakers_update_tag_unchanged() } : null
}

const TONE: Record<string, string> = {
  danger: 'bg-danger-soft text-danger-text border-transparent',
  warning: 'bg-warning-soft text-warning-text border-transparent',
  brand: '',
}

interface Choice {
  label: string
  chosen: boolean
  onChoose: () => void
}

function Question({ note, yes, no }: { note: string; yes: Choice; no: Choice }) {
  return (
    <div className="mt-1 flex flex-col gap-1.5">
      <p className="text-muted-foreground text-xs">{note}</p>
      <span className="flex flex-wrap gap-1.5">
        <Button type="button" size="sm" variant={yes.chosen ? 'default' : 'outline'} onClick={yes.onChoose}>
          {yes.label}
        </Button>
        <Button type="button" size="sm" variant={no.chosen ? 'default' : 'ghost'} onClick={no.onChoose}>
          {no.label}
        </Button>
      </span>
    </div>
  )
}

const note = (text: string) => <p className="text-faint mt-1 text-xs">{text}</p>

export function SpeakerListRowNotes({
  row,
  state,
  changed,
  noContact,
  checkEmail,
}: {
  row: ListRow
  state: SpeakerListUpdateState
  changed: (keyof ListSpeakerFields)[]
  noContact: boolean
  /** An e-mail read from the PDF's picture that the engine doubted. */
  checkEmail: boolean
}) {
  const answer = state.answers[row.key]
  const status = statusOf(row, changed, answer, state.compared)
  return (
    <>
      {(status || noContact || checkEmail) && (
        <span className="mt-1.5 flex flex-wrap gap-1.5">
          {status && (
            <Tag tone={status.tone === 'brand' ? 'brand' : 'neutral'} className={TONE[status.tone ?? ''] ?? ''}>
              {status.label}
            </Tag>
          )}
          {noContact && <Tag>{m.external_speakers_update_tag_no_contact()}</Tag>}
          {checkEmail && <Tag className={TONE.warning}>{m.external_speakers_update_tag_check_email()}</Tag>}
        </span>
      )}
      {row.status === 'retired' && row.keep === false && note(m.external_speakers_update_note_retired())}
      {row.status === 'retired' && row.keep == null && (
        <Question
          note={m.external_speakers_update_note_missing()}
          yes={{
            label: m.external_speakers_retire_confirm(),
            chosen: false,
            onChoose: () => state.decide(row.key, false),
          }}
          no={{ label: m.external_speakers_update_keep(), chosen: false, onChoose: () => state.decide(row.key, true) }}
        />
      )}
      {row.status === 'returning' && note(m.external_speakers_update_note_returning())}
      {row.status === 'elsewhere' && row.elsewhere && (
        <Question
          note={
            answer === 'move'
              ? m.external_speakers_update_note_moving({ congregation: row.elsewhere.congregationName })
              : m.external_speakers_update_note_elsewhere({
                  name: row.fields.name,
                  congregation: row.elsewhere.congregationName,
                })
          }
          yes={{
            label: m.external_speakers_update_same(),
            chosen: answer === 'move',
            onChoose: () => state.answer(row.key, 'move'),
          }}
          no={{
            label: m.external_speakers_update_other(),
            chosen: answer === 'new',
            onChoose: () => state.answer(row.key, 'new'),
          }}
        />
      )}
      {row.status === 'similar' && row.similar && (
        <Question
          note={m.external_speakers_update_note_similar({ name: row.similar.name })}
          yes={{
            label: m.external_speakers_update_same_brother(),
            chosen: answer === 'same',
            onChoose: () => state.answer(row.key, 'same'),
          }}
          no={{
            label: m.external_speakers_update_other(),
            chosen: answer === 'new',
            onChoose: () => state.answer(row.key, 'new'),
          }}
        />
      )}
    </>
  )
}
