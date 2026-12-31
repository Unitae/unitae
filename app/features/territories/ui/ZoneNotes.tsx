import { MapCard, StatusIcon } from '@unitae/ui'
import { useEffect, useRef } from 'react'

import type { HolderEntrance } from '~/features/territories/model/holder-territory'
import * as m from '~/i18n/paraglide/messages'

interface ZoneNotesProps {
  /** The entrances that have a note, at least one. */
  entrances: HolderEntrance[]
  open: boolean
  onOpen: () => void
  onClose: () => void
  /** Shows the entrance on the map, with its card in place of the notes. */
  onSelect: (id: number) => void
}

/**
 * What the holder must know of the zone's addresses, over its map: the notes where an
 * entrance's card opens, and in the map's corner, whenever they are closed, the button that opens them.
 */
export function ZoneNotes({ entrances, open, onOpen, onClose, onSelect }: ZoneNotesProps) {
  const button = useRef<HTMLButtonElement>(null)
  const title = m.my_territories_notes_title({ count: entrances.length })
  const firstNote = useRef<HTMLButtonElement>(null)

  // The button and the notes take each other's place: whoever pressed one finds the focus on the other. Notes that
  // open by themselves leave it where it is.
  const pressed = useRef(false)
  const press = (then: () => void) => {
    pressed.current = true
    then()
  }
  useEffect(() => {
    if (!pressed.current) return
    pressed.current = false
    const next = open ? firstNote : button
    next.current?.focus({ preventScroll: true })
  }, [open])

  return (
    <>
      {!open && (
        <button
          ref={button}
          type="button"
          onClick={() => press(onOpen)}
          className="absolute top-3 left-3 z-10 flex min-h-11 max-w-[calc(100%-5.5rem)] cursor-pointer items-center gap-2 rounded-lg border-2 border-warning bg-warning-soft px-3 py-1.5 text-left font-semibold text-foreground text-sm shadow-lg focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
        >
          <StatusIcon tone="warning" />
          {title}
        </button>
      )}
      {open && (
        <MapCard
          title={title}
          onClose={() => press(onClose)}
          closeLabel={m.my_territories_notes_close()}
          // Leaves the zoom in reach whatever the notes' length.
          className="max-h-[calc(100%-6.5rem)] animate-fade-in-up border-warning border-t-4 xl:w-85"
        >
          <ul className="-mx-3.5 -mb-3.5 min-h-0 overflow-y-auto">
            {entrances.map((entrance, index) => (
              <li key={entrance.id} className="border-border border-t">
                <button
                  ref={index === 0 ? firstNote : undefined}
                  type="button"
                  onClick={() => press(() => onSelect(entrance.id))}
                  className="flex min-h-11 w-full cursor-pointer flex-col gap-0.5 px-3.5 py-2.5 text-left hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2"
                >
                  <span className="font-semibold text-sm tabular-nums">
                    {entrance.numbers.join(', ')} {entrance.street}
                  </span>
                  <span className="whitespace-pre-line text-sm">{entrance.notes}</span>
                </button>
              </li>
            ))}
          </ul>
        </MapCard>
      )}
    </>
  )
}
