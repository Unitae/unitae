import { useEffect, useRef, useState } from 'react'
import { useFetcher, useLocation, useRevalidator } from 'react-router'
import {
  type DataFollowView,
  type FollowAnswer,
  followKey,
  isFollowAnswer,
  isFollowing,
} from '~/features/settings/model/data-follow'

const POLL_INTERVAL_MS = 2000
const MAX_POLL_INTERVAL_MS = 30_000
/** Polls in a row that could not be read, from which the page says it is not following its jobs. */
const FAILURES_BEFORE_NOTICE = 3

export interface DataFollow {
  /** The latest jobs read by a poll, which carry the progress between two revalidations. */
  live: DataFollowView | null
  /** The polls failed in a row: the page keeps retrying, and says so. */
  interrupted: boolean
}

/**
 * Follows the jobs the page shows. While one of them is awaited, the progress route is polled every POLL_INTERVAL_MS,
 * and the interval doubles with each unreadable answer, up to MAX_POLL_INTERVAL_MS. The page revalidates only when a
 * state the poll reads differs from the one the page shows. `requestedKey` stops a repeated revalidation of the same
 * state; it is freed when a revalidation ends without the page catching up (its route skipped it, as the help panel's
 * navigation does), so the next answer may ask again.
 */
export function useDataFollow(view: DataFollowView): DataFollow {
  const fetcher = useFetcher<FollowAnswer>()
  const revalidator = useRevalidator()
  const { search } = useLocation()
  const following = isFollowing(view)
  const pageKey = followKey(view)
  const snapshot = fetcher.data
  const [failures, setFailures] = useState(0)
  const [live, setLive] = useState<DataFollowView | null>(null)
  const fetcherRef = useRef(fetcher)
  const requestedKey = useRef<string | null>(null)
  const { revalidate, state: revalidation } = revalidator
  const delay = failures === 0 ? POLL_INTERVAL_MS : Math.min(POLL_INTERVAL_MS * 2 ** failures, MAX_POLL_INTERVAL_MS)

  useEffect(() => {
    fetcherRef.current = fetcher
  })

  // A fetcher load aborts the one before it, so a poll is sent only once the last has answered.
  useEffect(() => {
    if (!following) return
    const timer = setInterval(() => {
      if (fetcherRef.current.state === 'idle') fetcherRef.current.load(`/settings/data/progress${search}`)
    }, delay)
    return () => clearInterval(timer)
  }, [following, search, delay])

  useEffect(() => {
    if (!snapshot) return
    if (!isFollowAnswer(snapshot)) {
      setFailures(count => count + 1)
      return
    }
    setFailures(0)
    setLive(snapshot)
    const key = followKey(snapshot)
    if (key === pageKey) {
      requestedKey.current = null
      return
    }
    if (requestedKey.current === key) return
    requestedKey.current = key
    revalidate()
  }, [snapshot, pageKey, revalidate])

  // The revalidation ended: a state still different was not taken by the page (its route skipped it), so it may be asked again.
  useEffect(() => {
    if (revalidation === 'idle') requestedKey.current = null
  }, [revalidation])

  return { live, interrupted: failures >= FAILURES_BEFORE_NOTICE }
}
