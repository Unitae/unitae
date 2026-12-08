import { useEffect, useRef, useState } from 'react'
import { type ShouldRevalidateFunctionArgs, useFetcher } from 'react-router'

// The live preview of a dynamic document's form. The choices that decide what a document prints (its configuration,
// its type and reference) are read from the form as the person edits them, and asked of the server after a short pause.
// Until those choices differ from what was saved, the saved data stands; once they differ, only an answer for the
// choices now held is shown, and a pending state meanwhile, never an answer for an earlier choice.

/** The route that answers: the data of the choices a form posts, read and never written. */
export const PREVIEW_PATH = '/board/dynamic/preview'

/** How long the choices must rest before they are asked for: a choice made by clicking is settled at once. */
const SETTLE_MS = 250

export type LivePreviewStatus = 'saved' | 'ready' | 'refused' | 'pending'

export interface PreviewAnswer<D> {
  /** The content key the answer was asked for: an answer for other choices is not shown. */
  key: string
  data: D | null
  reason: string | null
}

/** The choices a save would store and the preview reads; the appearance is not among them, it follows at once. */
function contentKeyOf(form: HTMLFormElement, documentId: number | null): string {
  const entries = new FormData(form)
  return JSON.stringify([
    entries.get('dynamicType'),
    entries.get('dynamicRef'),
    entries.get('dynamicConfig'),
    documentId,
  ])
}

/**
 * The data a dynamic document would show with the form’s choices, as far as they are unsaved, and where that data
 * stands: `saved` while nothing differs, `pending` while the answer for the choices now held is awaited, `ready` or
 * `refused` once it is in.
 */
export function useLivePreview<D>({
  form,
  documentId,
  saved,
}: {
  form: HTMLFormElement | null
  documentId: number | null
  saved: D | null
}): { data: D | null; status: LivePreviewStatus } {
  const fetcher = useFetcher<PreviewAnswer<D>>()
  const [savedKey, setSavedKey] = useState<string | null>(null)
  const [currentKey, setCurrentKey] = useState<string | null>(null)
  const requestedKey = useRef<string | null>(null)
  const submitRef = useRef(fetcher.submit)
  useEffect(() => {
    submitRef.current = fetcher.submit
  })

  useEffect(() => {
    if (form == null) return
    const initial = contentKeyOf(form, documentId)
    setSavedKey(initial)
    setCurrentKey(initial)
    let timer: ReturnType<typeof setTimeout> | undefined
    let lastKey = initial
    const sync = () => {
      const key = contentKeyOf(form, documentId)
      // Most mutations of the form change no choice: only a choice that differs from the last one restarts the pause.
      if (key === lastKey) return
      lastKey = key
      setCurrentKey(key)
      clearTimeout(timer)
      if (key === initial) return
      timer = setTimeout(() => {
        if (key === requestedKey.current) return
        requestedKey.current = key
        const payload = new FormData(form)
        if (documentId != null) payload.set('previewDocumentId', String(documentId))
        payload.set('previewKey', key)
        submitRef.current(payload, { method: 'post', action: PREVIEW_PATH })
      }, SETTLE_MS)
    }
    form.addEventListener('input', sync)
    form.addEventListener('change', sync)
    // A radio group, a select or a choice of schedules writes its value into the form without an input event.
    const observer = new MutationObserver(sync)
    observer.observe(form, { subtree: true, childList: true, attributes: true, characterData: true })
    return () => {
      clearTimeout(timer)
      observer.disconnect()
      form.removeEventListener('input', sync)
      form.removeEventListener('change', sync)
    }
  }, [form, documentId])

  return previewStateOf({ saved, savedKey, currentKey, answer: fetcher.data ?? null })
}

/**
 * Where the preview stands for the choices now held: the saved data while they equal the saved ones, else the answer
 * asked for those exact choices, else nothing yet.
 */
export function previewStateOf<D>({
  saved,
  savedKey,
  currentKey,
  answer,
}: {
  saved: D | null
  savedKey: string | null
  currentKey: string | null
  answer: PreviewAnswer<D> | null
}): { data: D | null; status: LivePreviewStatus } {
  if (currentKey == null || currentKey === savedKey) return { data: saved, status: 'saved' }
  if (answer != null && answer.key === currentKey) {
    return answer.data == null ? { data: null, status: 'refused' } : { data: answer.data, status: 'ready' }
  }
  return { data: null, status: 'pending' }
}

/** Whether a navigation is the answer to a preview request: the page keeps its data, it is not reloaded for it. */
export function isPreviewAnswer(args: ShouldRevalidateFunctionArgs): boolean {
  return args.formAction?.endsWith(PREVIEW_PATH) === true
}
