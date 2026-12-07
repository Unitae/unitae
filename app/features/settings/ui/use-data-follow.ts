import { useEffect, useRef } from 'react'
import { useFetcher, useLocation, useRevalidator } from 'react-router'
import { type DataFollowView, followKey, isFollowing } from '~/features/settings/model/data-follow'

const POLL_INTERVAL_MS = 2000

/**
 * Follows the jobs the page shows. While one of them runs, the progress route is asked for their state every two
 * seconds, and the page revalidates only when a state there differs from the one it shows. Returns the latest answer,
 * which carries the progress of the jobs between two revalidations.
 */
export function useDataFollow(view: DataFollowView): DataFollowView | null {
  const fetcher = useFetcher<DataFollowView>()
  const revalidator = useRevalidator()
  const { search } = useLocation()
  const following = isFollowing(view)
  const pageKey = followKey(view)
  const fetcherRef = useRef(fetcher)
  useEffect(() => {
    fetcherRef.current = fetcher
  })

  // A fetcher load aborts the one before it, so a poll is sent only once the last has answered.
  useEffect(() => {
    if (!following) return
    const timer = setInterval(() => {
      if (fetcherRef.current.state === 'idle') fetcherRef.current.load(`/settings/data/progress${search}`)
    }, POLL_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [following, search])

  const snapshot = fetcher.data
  const requestedKey = useRef<string | null>(null)
  const { revalidate } = revalidator
  useEffect(() => {
    if (!snapshot) return
    const key = followKey(snapshot)
    if (key === pageKey) {
      requestedKey.current = null
      return
    }
    if (requestedKey.current === key) return
    requestedKey.current = key
    revalidate()
  }, [snapshot, pageKey, revalidate])

  return snapshot ?? null
}
