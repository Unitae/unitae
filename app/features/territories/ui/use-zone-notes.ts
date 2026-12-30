import { useCallback, useEffect, useRef, useState } from 'react'

import { notesFingerprint, notesOpenByThemselves } from '~/features/territories/model/entrance-notes'
import type { HolderEntrance } from '~/features/territories/model/holder-territory'

const NONE: HolderEntrance[] = []
const closedKey = (loanId: number) => `unitae:zone-notes-closed:${loanId}`

/** Whether the notes of a zone are open over its map. `wide` is undefined until the browser has measured the screen. */
export function useZoneNotes({
  loanId,
  entrances,
  wide,
  listShown,
}: {
  /** Left out on a page that does not offer the notes. */
  loanId: number | undefined
  entrances: HolderEntrance[]
  wide: boolean | undefined
  listShown: boolean
}) {
  const [open, setOpen] = useState(false)
  const decidedFor = useRef<string | null>(null)
  const fingerprint = notesFingerprint(entrances)
  const offered = loanId == null ? NONE : entrances

  // Once per loan and set of notes: turning the phone must not reopen what was just closed.
  useEffect(() => {
    const subject = `${loanId}:${fingerprint}`
    if (wide == null || offered.length === 0 || loanId == null || decidedFor.current === subject) return
    decidedFor.current = subject
    setOpen(notesOpenByThemselves({ wide, listShown, closed: readClosed(loanId), fingerprint }))
  }, [loanId, fingerprint, offered.length, wide, listShown])

  const close = useCallback(() => {
    setOpen(false)
    if (loanId == null) return
    try {
      localStorage.setItem(closedKey(loanId), fingerprint)
    } catch {
      // No storage: they open again on the next visit.
    }
  }, [loanId, fingerprint])

  return {
    /** Those whose notes the page offers: none without a loan. */
    entrances: offered,
    open,
    /** Whether they have room beside the zone: on a wide page where the map is alone. */
    room: wide === true && !listShown,
    show: useCallback(() => setOpen(true), []),
    close,
  }
}

function readClosed(loanId: number): string | null {
  try {
    return localStorage.getItem(closedKey(loanId))
  } catch {
    return null
  }
}
