import { describe, expect, test } from 'vitest'

import {
  EMAIL_QUEUE_ATTEMPTS,
  EMAIL_QUEUE_BACKOFF_MS,
  EMAIL_QUEUE_REMOVE_ON_COMPLETE,
  EMAIL_QUEUE_REMOVE_ON_FAIL,
  SYNC_QUEUE_ATTEMPTS,
  SYNC_QUEUE_REMOVE_ON_COMPLETE,
  SYNC_QUEUE_REMOVE_ON_FAIL,
  THUMBNAIL_QUEUE_ATTEMPTS,
  THUMBNAIL_QUEUE_BACKOFF_MS,
  THUMBNAIL_QUEUE_REMOVE_ON_COMPLETE,
  THUMBNAIL_QUEUE_REMOVE_ON_FAIL,
} from './queue-delays'

// Guardrail: the BullMQ queue defaults below are pinned to their values from before they were extracted, so the
// extraction cannot change the effective queue behaviour. Other constants are used as they are and not restated here.

describe('queue-delays constants', () => {
  test('sync queue defaults match the pre-extraction BullMQ config', () => {
    expect(SYNC_QUEUE_ATTEMPTS).toBe(1)
    expect(SYNC_QUEUE_REMOVE_ON_COMPLETE).toBe(5)
    expect(SYNC_QUEUE_REMOVE_ON_FAIL).toBe(10)
  })

  test('thumbnail queue defaults match the pre-extraction BullMQ config', () => {
    expect(THUMBNAIL_QUEUE_ATTEMPTS).toBe(3)
    expect(THUMBNAIL_QUEUE_BACKOFF_MS).toBe(5_000)
    expect(THUMBNAIL_QUEUE_REMOVE_ON_COMPLETE).toBe(20)
    expect(THUMBNAIL_QUEUE_REMOVE_ON_FAIL).toBe(10)
  })

  test('email queue defaults match the pre-extraction BullMQ config', () => {
    expect(EMAIL_QUEUE_ATTEMPTS).toBe(3)
    expect(EMAIL_QUEUE_BACKOFF_MS).toBe(5_000)
    expect(EMAIL_QUEUE_REMOVE_ON_COMPLETE).toBe(10)
    expect(EMAIL_QUEUE_REMOVE_ON_FAIL).toBe(20)
  })
})
