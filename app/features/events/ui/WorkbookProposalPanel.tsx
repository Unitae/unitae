import { Callout, Panel, Tag } from '@unitae/ui'
import { BookOpen } from 'lucide-react'
import { Fragment, type ReactNode } from 'react'
import { groupProgrammeParts, summarizeDurations } from '~/features/events/model/programme-grouping'
import type { WorkbookAnswers } from '~/features/events/model/workbook-decisions'
import type {
  WorkbookAddedPart,
  WorkbookItemChange,
  WorkbookProposalView,
  WorkbookUnplacedCandidate,
} from '~/features/events/model/workbook-planning.type'
import { type ProposalRow, proposalRows } from '~/features/events/model/workbook-proposal-rows'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/shared/ui/select'
import { cn } from '~/shared/utils/utils'
import type { PartAssignment } from './EventProgrammePanel'
import { durationLabel, ProgrammeSectionHead, ProgrammeTrackHead } from './ProgrammeRows'
import { weekDay } from './WorkbookStrip'

const SKIP = 'skip'

type Answer = 'keep' | 'remove' | undefined

interface WorkbookProposalPanelProps {
  parts: PartAssignment[]
  presetNames: Map<number, string>
  proposal: WorkbookProposalView
  answers: WorkbookAnswers
  onAnswer: (answers: WorkbookAnswers) => void
  /** The number of changes the proposal makes, shown in the banner. */
  pending: number
}

const minutes = (value: number | null) =>
  value == null ? '—' : m.programme_section_total_min({ minutes: String(value) })

function Line({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'warn' | 'faint' }) {
  return (
    <span
      className={cn(
        'block text-xs',
        tone === 'muted' && 'text-muted-foreground',
        tone === 'warn' && 'text-warning-text',
        tone === 'faint' && 'text-faint line-through',
      )}
    >
      {children}
    </span>
  )
}

type TagTone = 'neutral' | 'brand' | 'warn' | 'danger'

/** How a row looks: its tag, its tint, the lines under its name, the duration it had, and whether it asks. */
interface RowLook {
  tag: { label: string; tone: TagTone } | null
  tint?: string
  lines: ReactNode[]
  previous: number | null
  question: boolean
  removed: boolean
}

const PLAIN: RowLook = { tag: null, lines: [], previous: null, question: false, removed: false }

function lookOfAdded(added: WorkbookAddedPart): RowLook {
  return {
    ...PLAIN,
    tag: { label: m.programs_workbook_tag_added(), tone: 'brand' },
    tint: 'bg-brand-soft',
    lines: [
      <Line key="topic">{m.programs_workbook_topic({ topic: added.topic })}</Line>,
      <Line key="from">{m.programs_workbook_added_from({ name: added.copiedFromName })}</Line>,
    ],
  }
}

function lookOfRemoval(change: Extract<WorkbookItemChange, { change: 'remove' }>, answer: Answer): RowLook {
  if (!change.needsDecision || answer === 'remove')
    return {
      ...PLAIN,
      tag: { label: m.programs_workbook_tag_remove(), tone: 'danger' },
      tint: 'bg-danger-soft',
      removed: true,
    }
  if (answer === 'keep') return { ...PLAIN, tag: { label: m.programs_workbook_tag_kept(), tone: 'neutral' } }
  return {
    ...PLAIN,
    tag: { label: m.programs_workbook_tag_decide(), tone: 'warn' },
    tint: 'bg-warning-soft',
    question: true,
    lines: [<Line key="ask">{m.programs_workbook_remove_question({ names: change.people.join(', ') })}</Line>],
  }
}

function lookOfChange(change: WorkbookItemChange | null, answer: Answer): RowLook {
  if (change == null) return PLAIN
  if (change.change === 'remove') return lookOfRemoval(change, answer)
  const previous = change.previousDurationMin !== change.durationMin ? change.previousDurationMin : null
  const topic = <Line key="topic">{m.programs_workbook_topic({ topic: change.topic })}</Line>
  if (change.change === 'fill')
    return { ...PLAIN, tag: { label: m.programs_workbook_tag_proposed(), tone: 'neutral' }, lines: [topic], previous }
  const lines = [
    topic,
    <Line key="type">{m.programs_workbook_retype({ from: change.fromTypeName ?? '—', to: change.toTypeName })}</Line>,
  ]
  if (change.people.length > 0)
    lines.push(
      <Line key="people" tone="warn">
        {m.programs_workbook_retype_people({ names: change.people.join(', ') })}
      </Line>,
    )
  return {
    ...PLAIN,
    tag: { label: m.programs_workbook_tag_retype(), tone: 'warn' },
    tint: 'bg-warning-soft',
    lines,
    previous,
  }
}

/** A row's name and, when it says more than the name, its part type. */
function labelsOf(row: ProposalRow<PartAssignment>, presetNames: Map<number, string>) {
  if (row.source === 'added') return { name: row.added.name, kind: row.added.typeName }
  const kind = row.part.presetId != null ? presetNames.get(row.part.presetId) : undefined
  return { name: row.part.name, kind }
}

/** One row: the part (or the added one), what the workbook does to it, and the question it asks, if any. */
function ProposalRowView({
  row,
  presetNames,
  answers,
  onAnswer,
}: {
  row: ProposalRow<PartAssignment>
  presetNames: Map<number, string>
  answers: WorkbookAnswers
  onAnswer: (answers: WorkbookAnswers) => void
}) {
  const answer: Answer = row.source === 'part' ? answers.removals[row.part.id] : undefined
  const setAnswer = (value: 'keep' | 'remove' | undefined) => {
    if (row.source !== 'part') return
    const removals = { ...answers.removals }
    if (value) removals[row.part.id] = value
    else delete removals[row.part.id]
    onAnswer({ ...answers, removals })
  }

  const { name, kind } = labelsOf(row, presetNames)
  const { tag, tint, lines, previous, question, removed } =
    row.source === 'added' ? lookOfAdded(row.added) : lookOfChange(row.change, answer)

  return (
    <div
      className={cn('border-border flex min-h-10 items-start gap-3 border-b px-4.5 py-2 text-sm last:border-b-0', tint)}
    >
      <span
        aria-hidden="true"
        className={cn('mt-0.5 h-4 w-[3px] flex-none rounded-sm', tag ? 'bg-brand' : 'bg-transparent')}
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cn('min-w-0', removed && 'text-faint line-through')}>
          {name}
          {kind && kind !== name && <span className="text-faint"> · {kind}</span>}
        </span>
        {lines}
        {question && (
          <span className="mt-1.5 flex flex-wrap gap-1.5">
            <Button size="sm" variant="outline" onClick={() => setAnswer('remove')}>
              {m.programs_workbook_remove()}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setAnswer('keep')}>
              {m.programs_workbook_keep()}
            </Button>
          </span>
        )}
        {answer && (
          <span className="mt-1">
            <Button size="sm" variant="ghost" onClick={() => setAnswer(undefined)}>
              {m.programs_workbook_undo()}
            </Button>
          </span>
        )}
      </span>
      <span className="text-muted-foreground flex w-[70px] flex-none flex-col items-end tabular-nums">
        <span>{minutes(row.durationMin)}</span>
        {previous != null && <Line tone="faint">{minutes(previous)}</Line>}
      </span>
      <span className="flex w-24 flex-none justify-end">
        {tag && (
          <Tag
            tone={tag.tone === 'brand' ? 'brand' : 'neutral'}
            className={cn(tag.tone === 'warn' && 'text-warning-text', tag.tone === 'danger' && 'text-danger-text')}
          >
            {tag.label}
          </Tag>
        )}
      </span>
    </div>
  )
}

/** The workbook parts with nowhere to go: one question each, the part that receives it or none. */
/**
 * What placing the part on the chosen item does when the item is custom-typed: its type changes, and the people it holds
 * are taken off on validation. Said plainly, as the proposal's other type changes are.
 */
function RetypeNotice({
  candidates,
  chosen,
}: {
  candidates: WorkbookUnplacedCandidate[]
  chosen: number | null | undefined
}) {
  const retype = candidates.find(candidate => candidate.itemId === chosen)?.retype
  if (retype == null) return null
  return (
    <Line tone="warn">
      {retype.people.length > 0
        ? m.programs_workbook_place_retype_people({ type: retype.toTypeName, names: retype.people.join(', ') })
        : m.programs_workbook_place_retype({ type: retype.toTypeName })}
    </Line>
  )
}

function UnplacedParts({
  proposal,
  answers,
  onAnswer,
}: Pick<WorkbookProposalPanelProps, 'proposal' | 'answers' | 'onAnswer'>) {
  if (proposal.unplaced.length === 0) return null
  // A part receives one workbook part at most: the ones picked elsewhere leave the other lists.
  const taken = (key: string) =>
    new Set(Object.entries(answers.place).flatMap(([other, id]) => (other !== key && id != null ? [id] : [])))
  const questions = proposal.unplaced.map(part => {
    const value = answers.place[part.key]
    const others = taken(part.key)
    return (
      <div key={part.key} className="border-border bg-warning-soft flex flex-col gap-2 border-b px-4.5 py-3 text-sm">
        <span className="flex items-center gap-2">
          <span className="flex-1 font-medium">
            {m.programs_workbook_unplaced_title({ title: part.title, minutes: String(part.minutes) })}
          </span>
          <Tag className="text-warning-text">{m.programs_workbook_tag_place()}</Tag>
        </span>
        <Select
          value={value === undefined ? undefined : value === null ? SKIP : String(value)}
          onValueChange={next =>
            onAnswer({ ...answers, place: { ...answers.place, [part.key]: next === SKIP ? null : Number(next) } })
          }
        >
          <SelectTrigger
            className="w-full max-w-sm"
            aria-label={m.programs_workbook_unplaced_label({ title: `${part.number}. ${part.title}` })}
          >
            <SelectValue placeholder={m.programs_workbook_unplaced_choose()} />
          </SelectTrigger>
          <SelectContent>
            {part.candidates
              .filter(candidate => !others.has(candidate.itemId))
              .map(candidate => (
                <SelectItem key={candidate.itemId} value={String(candidate.itemId)}>
                  {candidate.name}
                </SelectItem>
              ))}
            <SelectItem value={SKIP}>{m.programs_workbook_unplaced_skip()}</SelectItem>
          </SelectContent>
        </Select>
        <RetypeNotice candidates={part.candidates} chosen={value} />
      </div>
    )
  })
  return (
    <>
      {questions}
      <p className="border-border bg-warning-soft text-faint border-b px-4.5 pb-3 text-xs">
        {m.programs_workbook_unplaced_hint()}
      </p>
    </>
  )
}

/**
 * The programme as the workbook proposes it, on "Edit the schedule": each part with its new subject and duration,
 * added parts after the part they copy, removals and type changes marked, questions where the workbook cannot decide.
 * Nothing is saved here: WorkbookValidateBar sends the answers.
 */
export function WorkbookProposalPanel({
  parts,
  presetNames,
  proposal,
  answers,
  onAnswer,
  pending,
}: WorkbookProposalPanelProps) {
  const rows = proposalRows(parts, proposal)
  const sections = groupProgrammeParts(rows)
  const total = summarizeDurations(rows)

  return (
    <Panel
      title={m.programs_edit_spiritual_program()}
      footer={
        <>
          <span>{m.programs_edit_parts({ count: rows.length })}</span>
          <span className="tabular-nums">{durationLabel(total, true)}</span>
        </>
      }
    >
      <div role="status" className="border-border bg-brand-soft flex items-center gap-3 border-b px-4.5 py-3 text-sm">
        <span className="bg-surface text-brand-text grid size-8 flex-none place-content-center rounded-md">
          <BookOpen aria-hidden="true" className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="font-medium">
            {m.programs_workbook_proposed_title({ date: weekDay(proposal.week.start) })}
          </span>
          <span className="text-muted-foreground text-xs">{m.programs_workbook_proposed_body()}</span>
        </span>
        <Tag tone="brand" className="flex-none">
          {m.programs_workbook_pending({ count: pending })}
        </Tag>
      </div>
      {proposal.noTypedParts && (
        <div className="border-border border-b p-3">
          <Callout tone="warning">{m.programs_workbook_no_types()}</Callout>
        </div>
      )}
      <UnplacedParts proposal={proposal} answers={answers} onAnswer={onAnswer} />
      {sections.map((section, index) => (
        <Fragment key={`section-${section.section || index}`}>
          {section.section && (
            <ProgrammeSectionHead section={section.section} parts={section.tracks.flatMap(track => track.parts)} />
          )}
          {section.tracks.map(track => (
            <Fragment key={`track-${track.parts[0]?.key ?? track.track}`}>
              {track.track !== '' && <ProgrammeTrackHead track={track.track} count={track.parts.length} />}
              {track.parts.map(row => (
                <ProposalRowView
                  key={row.key}
                  row={row}
                  presetNames={presetNames}
                  answers={answers}
                  onAnswer={onAnswer}
                />
              ))}
            </Fragment>
          ))}
        </Fragment>
      ))}
    </Panel>
  )
}
