/** Where the account's devices are kept: told this browser leaves, so it is no longer listed. */
const DEVICES_PATH = '/me/notifications/devices'

/**
 * Ends this browser's push subscription, if it has one: signed out, it stops receiving the account's notices, whoever
 * uses it next, and leaves the account's devices. Never throws, and gives up after a moment, so signing out never waits
 * on it; whatever is left, the push service then refuses the next push and the server forgets the device.
 */
export async function forgetBrowserPush(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
  const forget = (async () => {
    const registration = await navigator.serviceWorker.getRegistration('/')
    const subscription = await registration?.pushManager.getSubscription()
    if (subscription == null) return
    const body = new FormData()
    body.set('intent', 'unsubscribe')
    body.set('endpoint', subscription.endpoint)
    await fetch(DEVICES_PATH, { method: 'POST', body, credentials: 'same-origin' }).catch(() => {})
    await subscription.unsubscribe()
  })().catch(() => {})
  await Promise.race([forget, new Promise(resolve => setTimeout(resolve, 1500))])
}
