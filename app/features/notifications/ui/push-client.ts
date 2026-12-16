/** Where this browser stands with push, read after the page has loaded (never on the server). */
export type PushState = 'unsupported' | 'blocked' | 'off' | 'on'

const DASHES = /-/g
const UNDERSCORES = /_/g

/** The address the page posts devices to. */
export const DEVICES_PATH = '/me/notifications/devices'

export function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window &&
    window.isSecureContext
  )
}

/** The service worker, registered once for the whole site. */
export function pushWorker(): Promise<ServiceWorkerRegistration> {
  return navigator.serviceWorker.register('/sw.js', { scope: '/' })
}

/** This browser's subscription, if it has one. */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null
  const registration = await navigator.serviceWorker.getRegistration('/')
  return (await registration?.pushManager.getSubscription()) ?? null
}

/** Where this browser stands: no push at all, refused by its reader, not subscribed yet, or subscribed. */
export async function pushStateOf(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported'
  if (Notification.permission === 'denied') return 'blocked'
  if (Notification.permission !== 'granted') return 'off'
  return (await currentSubscription()) == null ? 'off' : 'on'
}

/** The endpoint's SHA-256, as the server stores it, to find this browser among the account's devices. */
export async function endpointHashOf(subscription: PushSubscription): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(subscription.endpoint))
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

function keyBytes(base64Url: string): Uint8Array<ArrayBuffer> {
  const base64 = (base64Url + '='.repeat((4 - (base64Url.length % 4)) % 4))
    .replace(DASHES, '+')
    .replace(UNDERSCORES, '/')
  const raw = atob(base64)
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let index = 0; index < raw.length; index++) bytes[index] = raw.charCodeAt(index)
  return bytes
}

/**
 * Asks the browser's permission and subscribes, then tells the server. To call straight from a click: Safari forgets the
 * gesture across a wait, so the permission is asked first, before anything awaited. Resolves to the state it ends in.
 */
export async function turnPushOn(publicKey: string): Promise<PushState> {
  const permission = await Notification.requestPermission()
  if (permission === 'denied') return 'blocked'
  if (permission !== 'granted') return 'off'
  const registration = await pushWorker()
  await navigator.serviceWorker.ready
  const existing = await registration.pushManager.getSubscription()
  // Subscribed with other keys (the instance's changed): a fresh subscription, or the push service refuses ours.
  if (existing != null && !sameKey(existing, publicKey)) await existing.unsubscribe()
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }))
  await saveDevice(subscription, publicKey)
  return 'on'
}

/** Tells the server this browser is a device of the signed-in account (again: after another account, or a key change). */
export async function saveDevice(subscription: PushSubscription, publicKey: string): Promise<void> {
  const json = subscription.toJSON()
  const body = new FormData()
  body.set('intent', 'subscribe')
  body.set('endpoint', subscription.endpoint)
  body.set('p256dh', json.keys?.p256dh ?? '')
  body.set('auth', json.keys?.auth ?? '')
  body.set('vapidKey', publicKey)
  const answer = await fetch(DEVICES_PATH, { method: 'POST', body, credentials: 'same-origin' })
  if (!answer.ok) throw new Error(`Device not saved: ${answer.status}`)
}

/** Stops this browser receiving pushes: the server forgets it as a device, and its subscription ends. */
export async function turnPushOff(): Promise<void> {
  const subscription = await currentSubscription()
  if (subscription == null) return
  const body = new FormData()
  body.set('intent', 'unsubscribe')
  body.set('endpoint', subscription.endpoint)
  await fetch(DEVICES_PATH, { method: 'POST', body, credentials: 'same-origin' }).catch(() => {})
  await subscription.unsubscribe()
}

function sameKey(subscription: PushSubscription, publicKey: string): boolean {
  const key = subscription.options.applicationServerKey
  if (key == null) return false
  const mine = keyBytes(publicKey)
  const theirs = new Uint8Array(key)
  return mine.length === theirs.length && mine.every((byte, index) => byte === theirs[index])
}
