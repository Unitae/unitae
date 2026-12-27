import { FileDown, Loader2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { filenameFromDisposition, saveBlob } from '~/shared/ui/download-file'

/** Why a selection gave no file, by the route's status; anything else is a failure worth trying again. */
export function slipsRefusal(response: Pick<Response, 'redirected' | 'status' | 'ok'>): string | null {
  // fetch follows redirects: a right taken away or an expired session comes back as a page. Never save that as a file.
  if (response.redirected) return m.slips_refused()
  if (response.status === 400) return m.programs_bulk_invalid_payload()
  if (response.status === 404) return m.slips_none()
  if (response.status === 422) return m.slips_too_many()
  return response.ok ? null : m.slips_failed()
}

/** "S-89 slips" on the events list's selection: the slips of every meeting ticked, in one PDF. */
export function StudentSlipsButton({ eventIds }: { eventIds: readonly number[] }) {
  const [busy, setBusy] = useState(false)

  async function download() {
    setBusy(true)
    try {
      const response = await fetch(`/programs/slips?events=${eventIds.join(',')}`)
      const refused = slipsRefusal(response)
      if (refused != null) {
        toast.error(refused)
        return
      }
      const named = filenameFromDisposition(response.headers.get('Content-Disposition') ?? '')
      saveBlob(await response.blob(), named ?? `${m.slip_pdf_filename()}.pdf`)
    } catch {
      toast.error(m.slips_failed())
    } finally {
      setBusy(false)
    }
  }

  return (
    <Button variant="ghost" size="sm" disabled={busy} onClick={download}>
      {busy ? <Loader2 className="animate-spin" /> : <FileDown />}
      {m.slips_button()}
    </Button>
  )
}
