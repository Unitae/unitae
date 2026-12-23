import { describe, expect, it } from 'vitest'
import { isKnownReadError, postFailureOf, readFailureOf } from './workbook-drop-errors'

function named(name: string): Error {
  const error = new Error('invented')
  error.name = name
  return error
}

describe('readFailureOf', () => {
  it('says a password-protected PDF apart from one that is not a PDF workbook', () => {
    expect(readFailureOf(named('PasswordException'))).toBe('password')
    expect(readFailureOf(named('InvalidPDFException'))).toBe('not-workbook')
  })

  it('reports any other failure of the reader as a read failure, not as a file that is not a workbook', () => {
    expect(readFailureOf(new TypeError('unexpected'))).toBe('read-failed')
    expect(readFailureOf('not even an error')).toBe('read-failed')
  })

  it('knows the reader’s own errors, so only the others are reported', () => {
    expect(isKnownReadError(named('PasswordException'))).toBe(true)
    expect(isKnownReadError(named('InvalidPDFException'))).toBe(true)
    expect(isKnownReadError(new TypeError('unexpected'))).toBe(false)
  })
})

describe('postFailureOf', () => {
  it('names a refusal by its status', () => {
    expect(postFailureOf(403)).toBe('forbidden')
    expect(postFailureOf(400)).toBe('refused')
    expect(postFailureOf(500)).toBe('upload')
  })
})
