import { Tag } from '@unitae/ui'
import { partMatches } from '~/features/display-board/model/board-reader'
import { durationText, topicText, trackLabel } from '~/features/display-board/model/programme-sheet'
import * as m from '~/i18n/paraglide/messages'
import type { ExternalSpeakerLabelSource } from '~/shared/utils/external-speaker-label'
import { cn } from '~/shared/utils/utils'
import { BoardPersonName, BoardSpeakerName } from './BoardPersonName'
import { useBoardReading } from './board-reading'

// The rows of a programme meeting on screen, set on the printed sheet's columns: the topic, its duration in a column of
// its own, the assignee right-aligned in another, a hairline under each row. Phones stack the duration under the topic
// and the assignee under both.

export interface PartPerson {
  id: number
  firstname: string | null
  lastname: string | null
  anonymizedAt: Date | null
}

export interface PartAssignment {
  id: number
  name: string
  section: string
  track: string
  order: number
  topic: string
  durationMin: number | null
  externalSpeaker: ExternalSpeakerLabelSource | null
  assignee: PartPerson | null
  assistant: PartPerson | null
}

const ROW =
  'grid items-baseline gap-x-4 grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_4.5rem_minmax(0,20rem)]'

function Assignees({ part }: { part: PartAssignment }) {
  if (part.externalSpeaker) {
    return (
      <>
        <BoardSpeakerName speaker={part.externalSpeaker} />
        <Tag className="ml-2 shrink-0 font-sans">{m.programs_view_external_badge()}</Tag>
      </>
    )
  }
  if (!part.assignee) return <span className="text-muted-foreground">—</span>
  return (
    <>
      <BoardPersonName person={part.assignee} />
      {part.assistant && (
        <>
          {' '}
          {m.board_programme_and()} <BoardPersonName person={part.assistant} />
        </>
      )}
    </>
  )
}

/** The part's own name fades under a search that lights up none of its people; the names fade on their own. */
function useTopicDimmed(parts: PartAssignment[]): boolean {
  const { query } = useBoardReading()
  if (query == null) return false
  return !parts.some(part => partMatches(part, query))
}

function Topic({ text, dimmed, className }: { text: string; dimmed: boolean; className?: string }) {
  return <span className={cn(className, dimmed && 'opacity-30 print:opacity-100')}>{text}</span>
}

function Duration({ part }: { part: PartAssignment }) {
  return <span className="text-muted-foreground col-start-2 row-start-1 text-left text-sm">{durationText(part)}</span>
}

/** One part: its topic, its duration, its assignee. */
export function PartRow({ part }: { part: PartAssignment }) {
  const dimmed = useTopicDimmed([part])
  return (
    <div className={cn(ROW, 'border-border border-b py-1.5')}>
      <Topic text={topicText(part)} dimmed={dimmed} className="col-start-1 row-start-1" />
      <Duration part={part} />
      <span className="col-span-2 row-start-2 sm:col-span-1 sm:col-start-3 sm:row-start-1 sm:text-right">
        <Assignees part={part} />
      </span>
    </div>
  )
}

/** A part held in several rooms at once: its name and duration, then each room with its people. */
export function TrackedPart({ parts }: { parts: PartAssignment[] }) {
  const dimmed = useTopicDimmed(parts)
  return (
    <div className="border-border flex flex-col border-b py-1.5">
      <div className={ROW}>
        <Topic text={topicText(parts[0])} dimmed={dimmed} className="col-start-1 row-start-1" />
        <Duration part={parts[0]} />
      </div>
      {parts.map((part, index) => (
        <div key={part.id} className={cn(ROW, 'pt-0.5 pl-3')}>
          <span className="text-muted-foreground col-start-1 row-start-1">{trackLabel(part, index)}</span>
          <span className="col-span-2 row-start-2 sm:col-span-1 sm:col-start-3 sm:row-start-1 sm:text-right">
            <Assignees part={part} />
          </span>
        </div>
      ))}
    </div>
  )
}
