import { Plus, X } from 'lucide-react'
import { type KeyboardEvent, useId, useRef, useState } from 'react'
import { Button } from '~/shared/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '~/shared/ui/popover'
import { cn } from '~/shared/utils/utils'

/** One thing that may be chosen, named as the page shows it. */
export interface ChoiceOption {
  id: number
  label: string
  /** Drawn on its chip as `data-builtin`, for a role. */
  builtIn?: boolean
}

/** The words around the chips: its « + » button, a chip's remove button, the search and its empty result. */
export interface ChoiceChipsLabels {
  add: string
  remove: (label: string) => string
  search: string
  noMatch: string
}

export interface ChoiceChipsProps {
  options: ChoiceOption[]
  selectedIds: readonly number[]
  /** The form field: one hidden input per chosen option, under this name. None when the parent sends its own. */
  name?: string
  /** What applies while none is chosen, e.g. « Proclamateur (par défaut) »: a faint chip. None: no chip. */
  defaultLabel?: string
  /** When provided, the field is controlled: the chosen options live in the parent. */
  onChange?: (next: number[]) => void
  /** Element id whose text labels the field, for screen readers. */
  labelledBy?: string
  labels: ChoiceChipsLabels
}

const DIACRITICS = /\p{Diacritic}/gu
const normalize = (value: string) => value.normalize('NFD').replace(DIACRITICS, '').toLowerCase().trim()

/**
 * Things chosen among options: the chosen ones as chips, the others behind a « + » button with a search. While none is
 * chosen a default shows as a faint chip without a remove button: removing it would change nothing.
 */
export function ChoiceChips({
  options,
  selectedIds,
  name,
  defaultLabel,
  onChange,
  labelledBy,
  labels,
}: ChoiceChipsProps) {
  const [internal, setInternal] = useState(selectedIds)
  const chosenIds = new Set(onChange ? selectedIds : internal)
  const chosen = options.filter(option => chosenIds.has(option.id))
  const available = options.filter(option => !chosenIds.has(option.id))
  const addButton = useRef<HTMLButtonElement>(null)

  function update(next: number[]) {
    if (onChange) onChange(next)
    else setInternal(next)
  }

  function remove(id: number) {
    update([...chosenIds].filter(chosenId => chosenId !== id))
    // The chip and its button are gone: keep the keyboard where the list continues.
    requestAnimationFrame(() => addButton.current?.focus())
  }

  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would need a legend; the visible label names the group
    <div role="group" aria-labelledby={labelledBy} className="flex flex-wrap items-center gap-1.5">
      {name != null && chosen.map(option => <input key={option.id} type="hidden" name={name} value={option.id} />)}
      {chosen.length === 0 && defaultLabel != null && (
        <span
          aria-hidden="true"
          className="inline-flex h-7 items-center rounded-md border border-border border-dashed px-2.5 text-faint text-sm"
        >
          {defaultLabel}
        </span>
      )}
      <span className="sr-only" aria-live="polite">
        {chosen.length === 0 ? defaultLabel : chosen.map(option => option.label).join(', ')}
      </span>
      {chosen.map(option => (
        <span
          key={option.id}
          data-builtin={option.builtIn}
          className="inline-flex h-7 items-center gap-1 rounded-md bg-hover pr-1 pl-2.5 text-sm"
        >
          {option.label}
          <button
            type="button"
            aria-label={labels.remove(option.label)}
            onClick={() => remove(option.id)}
            className="grid size-5 place-content-center rounded text-faint outline-none transition-colors hover:bg-border hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="size-3" />
          </button>
        </span>
      ))}
      {available.length > 0 && (
        <AddMenu options={available} labels={labels} triggerRef={addButton} onPick={id => update([...chosenIds, id])} />
      )}
    </div>
  )
}

function AddMenu({
  options,
  labels,
  triggerRef,
  onPick,
}: {
  options: ChoiceOption[]
  labels: ChoiceChipsLabels
  triggerRef: React.RefObject<HTMLButtonElement | null>
  onPick: (id: number) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const listId = useId()

  const matches = options.filter(option => normalize(option.label).includes(normalize(query)))
  const activeIndex = Math.min(active, matches.length - 1)

  function pick(id: number) {
    onPick(id)
    // Stays open for the next one: choosing several is the common case.
    setQuery('')
    setActive(0)
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (matches.length === 0) return
      const delta = event.key === 'ArrowDown' ? 1 : -1
      setActive((activeIndex + delta + matches.length) % matches.length)
    } else if (event.key === 'Enter') {
      // Never submits the form around the field.
      event.preventDefault()
      const match = matches[activeIndex]
      if (match) pick(match.id)
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={next => {
        setOpen(next)
        setQuery('')
        setActive(0)
      }}
    >
      <PopoverTrigger asChild>
        <Button ref={triggerRef} type="button" variant="ghost" size="sm" className="h-7">
          <Plus />
          {labels.add}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-1">
        <input
          type="text"
          role="combobox"
          aria-label={labels.search}
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={matches[activeIndex] ? `${listId}-${matches[activeIndex].id}` : undefined}
          autoComplete="off"
          placeholder={labels.search}
          value={query}
          onChange={event => {
            setQuery(event.target.value)
            setActive(0)
          }}
          onKeyDown={onKeyDown}
          className="h-8 w-full rounded-sm bg-transparent px-2 text-sm outline-none placeholder:text-faint"
        />
        {matches.length === 0 && (
          <p className="mt-1 border-border border-t px-2 pt-2 pb-1.5 text-faint text-sm">{labels.noMatch}</p>
        )}
        <div
          id={listId}
          role="listbox"
          aria-label={labels.add}
          className={cn('max-h-64 overflow-y-auto', matches.length > 0 && 'mt-1 border-border border-t pt-1')}
        >
          {matches.map((option, index) => (
            <button
              key={option.id}
              id={`${listId}-${option.id}`}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={index === activeIndex}
              onMouseDown={event => event.preventDefault()}
              onMouseMove={() => setActive(index)}
              onClick={() => pick(option.id)}
              className={cn(
                'flex w-full cursor-default rounded-sm px-2 py-1.5 text-left text-sm',
                index === activeIndex && 'bg-hover text-foreground',
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
