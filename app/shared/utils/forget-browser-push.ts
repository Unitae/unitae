/**
 * Ends this browser's push subscription, if it has one: signed out, it stops receiving the account's notices, whoever
 * uses it next. Its push service then refuses the next push, and the server forgets the device. Never throws, and gives
 * up after a moment, so signing out never waits on it.
 */
export async function forgetBrowserPush(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
  const unsubscribe = (async () => {
    const registration = await navigator.serviceWorker.getRegistration('/')
    const subscription = await registration?.pushManager.getSubscription()
    await subscription?.unsubscribe()
  })().catch(() => {})
  await Promise.race([unsubscribe, new Promise(resolve => setTimeout(resolve, 1500))])
}
