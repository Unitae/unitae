/**
 * The push services browsers subscribe with (Chrome, Edge, Firefox, Safari): the only addresses the server posts a
 * notification to. Anything else a visitor sends as their device is refused, so the server never calls an address of
 * their choosing.
 */
const PUSH_HOSTS = [
  'fcm.googleapis.com',
  // Chrome and Chromium subscribe at this one too, depending on the build.
  'jmt17.google.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'push.services.mozilla.com',
  'web.push.apple.com',
] as const

/** Hosts under these domains are push services too (Apple's regional hosts, Windows' notification servers). */
const PUSH_DOMAINS = ['.push.apple.com', '.notify.windows.com'] as const

export function isPushEndpoint(endpoint: string): boolean {
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || url.port !== '') return false
  const host = url.hostname
  return (PUSH_HOSTS as readonly string[]).includes(host) || PUSH_DOMAINS.some(domain => host.endsWith(domain))
}
