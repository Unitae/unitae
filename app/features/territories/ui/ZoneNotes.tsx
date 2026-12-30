import { MapCard, StatusIcon } from '@unitae/ui'
import { useRef } from 'react'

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
 * What the holder must know of the zone's addresses, over its map: a button that never leaves the map's corner, and
 * the notes where an entrance's card opens.
 */
export function ZoneNotes({ entrances, open, onOpen, onClose, onSelect }: ZoneNotesProps) {
  const button = useRef<HTMLButtonElement>(null)
  const title = m.my_territories_notes_title({ count: entrances.length })
  // What had the focus leaves the page with the notes: it goes back to the button.
  const leave = (then: () => void) => {
    button.current?.focus({ preventScroll: true })
    then()
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        onClick={open ? onClose : onOpen}
        className="absolute top-3 left-3 z-10 flex min-h-11 max-w-[calc(100%-5.5rem)] cursor-pointer items-center gap-2 rounded-lg border-2 border-warning bg-warning-soft px-3 py-1.5 text-left font-semibold text-foreground text-sm shadow-lg focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
      >
        <StatusIcon tone="warning" />
        {title}
      </button>
      {open && (
        <MapCard
          title={title}
          onClose={() => leave(onClose)}
          closeLabel={m.my_territories_notes_close()}
          // Below the button, which stays in reach whatever the notes' length.
          className="max-h-[calc(100%-6.5rem)] animate-fade-in-up border-warning border-t-4 xl:w-85"
        >
          <ul className="-mx-3.5 -mb-3.5 min-h-0 overflow-y-auto">
            {entrances.map(entrance => (
              <li key={entrance.id} className="border-border border-t">
                <button
                  type="button"
                  onClick={() => leave(() => onSelect(entrance.id))}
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
