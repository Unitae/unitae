/**
 * Where this browser stands with push, read after the page has loaded (never on the server). `unavailable`: the instance
 * offers no push (its keys cannot be had, or a visitor's demo copy). `install`: an iPhone or iPad (any browser there) not
 * opened from the home screen, on a version that pushes once Unitae is added there and opened from it (16.4 or later).
 */
export type PushState = 'unavailable' | 'install' | 'unsupported' | 'blocked' | 'off' | 'on'

const APPLE_MOBILE = /iPhone|iPad|iPod/
/** The system's version in an iPhone's user agent (`OS 18_2`), else Safari's (`Version/18.2`), which an iPad gives. */
const IOS_VERSION = /OS (\d+)_(\d+)|Version\/(\d+)\.(\d+)/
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

/**
 * An iPhone or iPad (any browser there) not opened from the home screen, recent enough to push once added there (iOS
 * 16.4): it can push only from the home screen. iPads say they are Macs. Older ones never push: they stay unsupported.
 */
export function needsHomeScreen(): boolean {
  if (typeof window === 'undefined') return false
  const agent = navigator.userAgent
  const apple = APPLE_MOBILE.test(agent) || (agent.includes('Macintosh') && navigator.maxTouchPoints > 1)
  if (!apple) return false
  const fromHomeScreen =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as { standalone?: boolean }).standalone === true
  return !fromHomeScreen && pushesOnceInstalled(agent)
}

/** iOS 16.4 or later, read from the user agent; unknown counts as recent (the steps are then shown, as for most). */
function pushesOnceInstalled(agent: string): boolean {
  const found = IOS_VERSION.exec(agent)
  if (found == null) return true
  const major = Number(found[1] ?? found[3])
  const minor = Number(found[2] ?? found[4])
  return major > 16 || (major === 16 && minor >= 4)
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

/**
 * Where this browser stands: to be added to the home screen first, no push at all, refused by its reader, not subscribed
 * yet, or subscribed.
 */
export async function pushStateOf(): Promise<PushState> {
  if (needsHomeScreen()) return 'install'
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
  await subscribed(publicKey)
  return 'on'
}

/**
 * This browser subscribed with the instance's key, and saved as a device of the signed-in account. A subscription made
 * with other keys (the instance's changed) is replaced: its push service would refuse every push signed with the new
 * one. Permission must be granted already.
 */
export async function subscribed(publicKey: string): Promise<PushSubscription> {
  const registration = await pushWorker()
  await navigator.serviceWorker.ready
  const existing = await registration.pushManager.getSubscription()
  if (existing != null && !sameKey(existing, publicKey)) await existing.unsubscribe()
  const subscription =
    (existing != null && sameKey(existing, publicKey) ? existing : null) ??
    (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }))
  await saveDevice(subscription, publicKey)
  return subscription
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
  if (!answer.ok) throw new DeviceRefused(await answer.json().catch(() => null))
}

/** The server did not keep this browser as a device; `message` says why when it knows (its push service unknown). */
export class DeviceRefused extends Error {
  readonly reason: string | null
  constructor(answer: { message?: unknown } | null) {
    super('Device not saved')
    this.reason = typeof answer?.message === 'string' ? answer.message : null
  }
}

/** Stops this browser receiving pushes: the server forgets it as a device, and its subscription ends. */
export async function turnPushOff(): Promise<void> {
  const subscription = await currentSubscription()
  if (subscription == null) return
  const body = new FormData()
  body.set('intent', 'unsubscribe')
  body.set('endpoint', subscription.endpoint)
  const answer = await fetch(DEVICES_PATH, { method: 'POST', body, credentials: 'same-origin' })
  if (!answer.ok) throw new Error(`Device not removed: ${answer.status}`)
  await subscription.unsubscribe()
}

/** Whether this subscription was made with the instance's key. */
export function sameKey(subscription: PushSubscription, publicKey: string): boolean {
  const key = subscription.options.applicationServerKey
  if (key == null) return false
  const mine = keyBytes(publicKey)
  const theirs = new Uint8Array(key)
  return mine.length === theirs.length && mine.every((byte, index) => byte === theirs[index])
}
