import { Callout, SegmentedControl } from '@unitae/ui'
import { Maximize2 } from 'lucide-react'
import { type CSSProperties, useEffect, useState } from 'react'
import {
  appearanceParams,
  BOARD_ACCENT_COLOR,
  type BoardAppearance,
} from '~/features/display-board/model/board-appearance'
import type { getDynamicDocumentData } from '~/features/display-board/server/dynamic-documents.server'
import { BoardMasthead } from '~/features/display-board/ui/dynamic/BoardMasthead'
import { BOARD_WEB_FONT_STACK } from '~/features/display-board/ui/dynamic/board-web-fonts'
import { DynamicDocumentView } from '~/features/display-board/ui/dynamic/DynamicDocumentView'
import { PdfViewer } from '~/features/display-board/ui/PdfViewer'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { Dialog, DialogContent, DialogTitle } from '~/shared/ui/dialog'
import type { LivePreviewStatus } from './use-live-preview'

type DocumentData = NonNullable<Awaited<ReturnType<typeof getDynamicDocumentData>>>

interface AppearancePreviewProps {
  /** The data the form’s choices give today; null while they are being read, or when they give nothing yet. */
  data: DocumentData | null
  /** Where that data stands: pending until the answer for the choices now held is in. */
  status: LivePreviewStatus
  appearance: BoardAppearance
  title: string
  congregationName: string
  now: Date
  timeZone: string
  /** Its printable sheet; null on a document not added yet, which has none to render. */
  pdfUrl: string | null
  /** Whether the form holds changes not yet saved: the sheet, saved, does not show them. */
  unsaved: boolean
}

/** Waits for the choices to settle before asking for a new sheet: each one is rendered on the server. */
function useSettled<T>(value: T, delay: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return settled
}

interface BoardBodyProps {
  data: DocumentData | null
  status: LivePreviewStatus
  appearance: BoardAppearance
  title: string
  congregationName: string
  now: Date
  timeZone: string
}

/** The board as its screen shows it, at the width it is read at: the column beside the form, or the dialog. */
function BoardBody({ data, status, appearance, title, congregationName, now, timeZone }: BoardBodyProps) {
  return (
    <div className="flex flex-col gap-4 px-5 py-5" data-board-sheet="" data-layout={appearance.layout}>
      <BoardMasthead congregationName={congregationName} title={title || m.board_form_untitled()} />
      {status === 'pending' ? (
        <p className="text-faint m-0 text-sm">{m.board_preview_updating()}</p>
      ) : data ? (
        <DynamicDocumentView
          data={data}
          layout={appearance.layout}
          options={appearance.options as Partial<Record<string, string>>}
          now={now}
          timeZone={timeZone}
        />
      ) : (
        <p className="text-muted-foreground m-0">{m.board_preview_no_data()}</p>
      )}
    </div>
  )
}

/**
 * The document with the data the form’s choices give, as the board screen shows it or as its PDF prints, following the
 * appearance chosen in the form before it is saved. The screen is laid out at the column’s own width, never scaled down;
 * « Voir en grand » opens it wider.
 */
export function AppearancePreview({
  data,
  status,
  appearance,
  title,
  congregationName,
  now,
  timeZone,
  pdfUrl,
  unsaved,
}: AppearancePreviewProps) {
  const [view, setView] = useState<'screen' | 'pdf'>('screen')
  const [enlarged, setEnlarged] = useState(false)
  // Only the sheet waits for the choices to settle: switching to it asks at once for what is chosen.
  const settled = useSettled(appearance, view === 'pdf' ? 600 : 0)
  const sheetUrl = pdfUrl && `${pdfUrl}?${new URLSearchParams(appearanceParams(settled)).toString()}`
  const boardProps = { data, status, appearance, title, congregationName, now, timeZone }
  const boardStyle = {
    fontFamily: BOARD_WEB_FONT_STACK[appearance.typeface],
    '--board-accent': BOARD_ACCENT_COLOR[appearance.accent],
  } as CSSProperties

  return (
    <aside aria-label={m.board_preview_title()} className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-faint text-xs font-medium">{m.board_preview_title()}</span>
        <div className="flex items-center gap-2">
          {pdfUrl && (
            <SegmentedControl
              size="sm"
              options={[
                { value: 'screen' as const, label: m.board_preview_screen() },
                { value: 'pdf' as const, label: m.board_preview_pdf() },
              ]}
              value={view}
              onValueChange={setView}
              aria-label={m.board_preview_title()}
            />
          )}
          {view === 'screen' && (
            <Button variant="ghost" size="sm" onClick={() => setEnlarged(true)}>
              <Maximize2 className="size-4" aria-hidden="true" />
              {m.board_preview_enlarge()}
            </Button>
          )}
        </div>
      </div>
      {view === 'screen' || sheetUrl == null ? (
        <div
          inert
          className="border-border bg-background max-h-[75vh] overflow-auto rounded-lg border"
          data-board-sheet-frame=""
          style={boardStyle}
        >
          <BoardBody {...boardProps} />
        </div>
      ) : (
        <>
          {unsaved && <Callout tone="info" role="status" title={m.board_preview_pdf_unsaved()} />}
          <div className="border-border h-[70vh] overflow-hidden rounded-lg border">
            <PdfViewer key={sheetUrl} url={sheetUrl} />
          </div>
        </>
      )}
      <p className="text-faint text-xs">
        {view === 'pdf' ? m.board_preview_pdf_help() : m.board_preview_screen_help()}
      </p>
      <Dialog open={enlarged} onOpenChange={setEnlarged}>
        <DialogContent className="max-h-[90vh] overflow-auto sm:max-w-4xl">
          <DialogTitle className="sr-only">{m.board_preview_title()}</DialogTitle>
          <div inert style={boardStyle}>
            <BoardBody {...boardProps} />
          </div>
        </DialogContent>
      </Dialog>
    </aside>
  )
}
