// Where a dropped workbook failed, and so what it says: the PDF could not be read (password, or not a workbook), the
// connection dropped, or the server refused what it was sent (forbidden, refused) or failed otherwise. Client-safe.

export type ReadFailure = 'password' | 'not-workbook'
export type PostFailure = 'connection' | 'forbidden' | 'refused' | 'upload'

/** pdf.js names its errors: a password-protected file, a file that is not a PDF. Anything else is not a workbook. */
export function readFailureOf(error: unknown): ReadFailure {
  return error instanceof Error && error.name === 'PasswordException' ? 'password' : 'not-workbook'
}

/** Whether an error is one of the PDF reader's own refusals, rather than a bug worth reporting. */
export function isKnownReadError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'PasswordException' || error.name === 'InvalidPDFException')
}

/** The server's answer to the post, by its status: 403 forbidden, 400 a field it refused, anything else an upload error. */
export function postFailureOf(status: number): PostFailure {
  if (status === 403) return 'forbidden'
  if (status === 400) return 'refused'
  return 'upload'
}
