// Where a dropped workbook failed, and so what it says: the PDF could not be read (password, not a workbook, or the
// reader failed on it), the connection dropped, or the server refused what it was sent (forbidden, refused) or failed
// otherwise. Client-safe.

export type ReadFailure = 'password' | 'not-workbook' | 'read-failed'
export type PostFailure = 'connection' | 'forbidden' | 'refused' | 'upload'

/** pdf.js names its own refusals: a password-protected file, a file that is not a PDF. Any other error is a bug. */
const READER_REFUSALS: Readonly<Record<string, ReadFailure>> = {
  PasswordException: 'password',
  InvalidPDFException: 'not-workbook',
}

/** The name of the reader's own refusal the error carries, if it is one. */
function refusalNameOf(error: unknown): string | null {
  return error instanceof Error && Object.hasOwn(READER_REFUSALS, error.name) ? error.name : null
}

/** Why the reader could not read the dropped file: its own refusal, or a failure of the page's reader. */
export function readFailureOf(error: unknown): ReadFailure {
  const name = refusalNameOf(error)
  return name == null ? 'read-failed' : READER_REFUSALS[name]
}

/** Whether an error is one of the PDF reader's own refusals, rather than a bug worth reporting. */
export function isKnownReadError(error: unknown): boolean {
  return refusalNameOf(error) != null
}

/** The server's answer to the post, by its status: 403 forbidden, 400 a field it refused, anything else an upload error. */
export function postFailureOf(status: number): PostFailure {
  if (status === 403) return 'forbidden'
  if (status === 400) return 'refused'
  return 'upload'
}
