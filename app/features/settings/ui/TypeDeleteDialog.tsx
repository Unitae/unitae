import { type RefObject, useEffect } from 'react'
import { useFetcher } from 'react-router'
import type { KindDeletion } from '~/features/events'
import { kindDeletionLines } from '~/features/settings/model/kind-deletion-lines'
import * as m from '~/i18n/paraglide/messages'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '~/shared/ui/alert-dialog'

interface TypeDeleteDialogProps {
  typeId: number
  name: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
  /** What opened it, focused again when it closes. */
  trigger: RefObject<HTMLButtonElement | null>
}

/**
 * « Supprimer… » a type (D67, D79): what goes with it as it stands when the dialog opens, and how many people are told.
 * An event with attendance counts keeps the type: the dialog says so, and nothing can be confirmed.
 */
export function TypeDeleteDialog({ typeId, name, open, onOpenChange, onConfirm, trigger }: TypeDeleteDialogProps) {
  const reader = useFetcher<{ deletion: KindDeletion }>({ key: `type-deletion-${typeId}` })
  const address = `/settings/templates/${typeId}/deletion`
  const { load } = reader
  useEffect(() => {
    if (open) load(address)
  }, [open, load, address])
  const deletion = reader.state === 'idle' ? reader.data?.deletion : undefined
  const blocked = deletion != null && deletion.counted > 0
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent
        onCloseAutoFocus={event => {
          // The type deleted, its panel closes and the page focuses the list.
          if (!trigger.current?.isConnected) return
          event.preventDefault()
          trigger.current.focus()
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{m.settings_kind_delete_title({ name })}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="flex flex-col gap-2 text-left">
              <DeletionBody deletion={deletion} />
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{blocked ? m.common_close() : m.common_cancel()}</AlertDialogCancel>
          {!blocked && (
            <AlertDialogAction variant="destructive" disabled={deletion == null} onClick={onConfirm}>
              {m.common_delete()}
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function DeletionBody({ deletion }: { deletion: KindDeletion | undefined }) {
  if (deletion == null) return <p role="status">{m.repetitions_end_loading()}</p>
  if (deletion.counted > 0) return <p>{m.settings_template_view_delete_in_use({ count: deletion.counted })}</p>
  return (
    <>
      <ul className="list-disc space-y-1 pl-4">
        {kindDeletionLines(deletion).map(line => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p>{m.settings_kind_delete_final()}</p>
    </>
  )
}
