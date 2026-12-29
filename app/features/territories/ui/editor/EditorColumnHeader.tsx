import { Tag } from '@unitae/ui'
import { type ReactNode, useId } from 'react'

import { type KindKey, kindNameOfOne, type TerritoryKindRef } from '~/features/territories/model/territory-kind.type'
import * as m from '~/i18n/paraglide/messages'
import { Input } from '~/shared/ui/input'
import { Label } from '~/shared/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/shared/ui/select'
import { Textarea } from '~/shared/ui/textarea'
import { cn } from '~/shared/utils/utils'

import { contentText } from './editor-labels'

interface EditorColumnHeaderProps {
  mode: 'new' | 'edit'
  number: string
  onNumber: (number: string) => void
  numberError: string | null
  kind: KindKey
  /** The types to choose from; editing, the territory's own. */
  kinds: TerritoryKindRef[]
  /** Creating: those of them made by zone, said in the menu. */
  kindsByZone?: KindKey[]
  onKind: (kind: KindKey) => void
  notes: string
  onNotes: (notes: string) => void
  /** Null for a type that holds no entrance: nothing is counted. */
  content: { before: number; after: number } | null
  /** How much it covers, after what it holds: "13 entrances", "4 streets". */
  extent: string[]
  /** The page's « ? », at the end of the title row on a phone; the top bar carries it from md. */
  help?: ReactNode
}

/** The « ? » on a phone: the top bar hides it below md. */
function PhoneHelp({ help }: { help: ReactNode }) {
  return <div className="-mr-2 ml-auto shrink-0 empty:hidden md:hidden">{help}</div>
}

/**
 * The top of the editor's column. Editing: the number, renamed in place, the type, what the territory holds (and how
 * much it changes) and the notes. Creating: the number and the type, which decides the entrances the map offers.
 */
export function EditorColumnHeader(props: EditorColumnHeaderProps) {
  const { mode, number, onNumber, numberError, kind, content } = props
  const numberId = useId()
  const errorId = useId()
  const invalid = numberError != null

  if (mode === 'new') {
    return (
      <section className="flex flex-col gap-3 border-border border-b px-5 py-4.5">
        <div className="flex items-center gap-2">
          <h1 className="font-semibold text-xl tracking-tight">{m.territory_editor_new_heading()}</h1>
          <PhoneHelp help={props.help} />
        </div>
        <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={numberId}>{m.territory_editor_number_field()}</Label>
            <Input
              id={numberId}
              name="number"
              value={number}
              onChange={event => onNumber(event.target.value)}
              autoComplete="off"
              required
              aria-invalid={invalid}
              aria-describedby={invalid ? errorId : undefined}
              className="tabular-nums"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${numberId}-kind`}>{m.territory_editor_type_field()}</Label>
            <Select name="type" value={kind} onValueChange={value => props.onKind(value)}>
              <SelectTrigger id={`${numberId}-kind`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {props.kinds.map(option => (
                  <SelectItem key={option.key} value={option.key}>
                    {props.kindsByZone?.includes(option.key)
                      ? m.territory_zone_kind_by_zone({ kind: kindNameOfOne(option) })
                      : kindNameOfOne(option)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        {invalid && (
          <p id={errorId} className="-mt-1 text-destructive text-xs">
            {numberError}
          </p>
        )}
        {!props.kindsByZone?.includes(kind) && (
          <p className="-mt-1 text-faint text-xs leading-relaxed">{m.territory_editor_type_hint()}</p>
        )}
      </section>
    )
  }

  const type = props.kinds.find(option => option.key === kind)
  return (
    <section className="flex flex-col gap-3 border-border border-b px-5 py-4.5">
      <div className="flex items-center gap-2">
        <span className="font-semibold text-xl tracking-tight">{m.territory_editor_heading()}</span>
        <label htmlFor={numberId} className="sr-only">
          {m.territory_editor_number_label()}
        </label>
        <input
          id={numberId}
          name="number"
          value={number}
          onChange={event => onNumber(event.target.value)}
          title={m.territory_editor_rename()}
          autoComplete="off"
          required
          aria-invalid={invalid}
          aria-describedby={invalid ? errorId : undefined}
          className={cn(
            '-ml-1.5 w-28 min-w-0 rounded-md border border-transparent bg-transparent px-1.5 py-0.5 font-semibold text-xl tabular-nums tracking-tight outline-none transition-colors duration-(--u-duration-fast) hover:border-border focus:border-ring focus:bg-surface',
            invalid && 'border-destructive',
          )}
        />
        <span className="flex-1" />
        {type != null && <Tag>{kindNameOfOne(type)}</Tag>}
        <PhoneHelp help={props.help} />
      </div>
      {invalid && (
        <p id={errorId} className="-mt-1.5 text-destructive text-xs">
          {numberError}
        </p>
      )}
      {content != null && <Content kind={kind} content={content} extent={props.extent} />}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${numberId}-notes`}>
          {m.territory_editor_notes_label()}
          <span className="font-normal text-faint">{m.territory_editor_notes_hint()}</span>
        </Label>
        <Textarea
          id={`${numberId}-notes`}
          name="notes"
          rows={2}
          value={props.notes}
          onChange={event => props.onNotes(event.target.value)}
        />
      </div>
    </section>
  )
}

/** What the territory holds, how much the draft changes it, and how much it covers. */
function Content(props: { kind: KindKey; content: { before: number; after: number }; extent: string[] }) {
  const { before, after } = props.content
  const delta = after - before
  return (
    <div className="flex flex-wrap gap-x-3.5 gap-y-1 text-faint text-sm tabular-nums">
      <span>
        <span className="font-medium text-foreground">{contentText(props.kind, after)}</span>
        {delta !== 0 && (
          <>
            {' ('}
            <span className="font-medium text-brand-text">
              {m.territory_editor_delta({
                delta: `${delta > 0 ? '+' : '−'}${Math.abs(delta)}`,
                before: String(before),
              })}
            </span>
            {')'}
          </>
        )}
      </span>
      {props.extent.map(text => (
        <span key={text}>{text}</span>
      ))}
    </div>
  )
}
