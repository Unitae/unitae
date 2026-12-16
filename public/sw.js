// Unitae's service worker: it shows the notices pushed to this browser, and opens their page when tapped. It caches
// nothing and handles no request, so the app behaves as without it.

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))

/** A path of this site, never another address (`//host`, or `/\\host` which browsers read as one): what a notice opens. */
function sitePath(link) {
  return typeof link === 'string' && link.startsWith('/') && !link.startsWith('//') && !link.includes('\\') ? link : '/'
}

/** Marks the notice read, as the bell does; never waited for, a slow network must not keep the page from opening. */
function markRead(inboxId) {
  if (typeof inboxId !== 'number') return Promise.resolve()
  const body = new FormData()
  body.set('intent', 'read')
  body.set('id', String(inboxId))
  return fetch('/me/notifications/inbox', { method: 'POST', body, credentials: 'same-origin' }).catch(() => {})
}

/** Opens the page in a window of the site, or a new one: the browser allows it only right after the tap. */
async function openPage(url) {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const open = windows.find(client => new URL(client.url).origin === self.location.origin)
  if (open) {
    try {
      await open.focus()
      return await open.navigate(url)
    } catch {
      // A window this worker does not control cannot be sent elsewhere: a new one, then.
    }
  }
  return self.clients.openWindow(url)
}

self.addEventListener('push', event => {
  let message = {}
  try {
    message = event.data ? event.data.json() : {}
  } catch {
    message = {}
  }
  // Always shown, even unreadable: a browser may stop delivering to a site whose pushes show nothing.
  const title = typeof message.title === 'string' && message.title ? message.title : 'Unitae'
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof message.body === 'string' ? message.body : '',
      icon: '/web-app-manifest-192x192.png',
      badge: '/web-app-manifest-192x192.png',
      tag: typeof message.inboxId === 'number' ? `inbox-${message.inboxId}` : undefined,
      data: { link: sitePath(message.link), inboxId: typeof message.inboxId === 'number' ? message.inboxId : null },
    }),
  )
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const { link, inboxId } = event.notification.data ?? {}
  const url = new URL(sitePath(link), self.location.origin).href
  event.waitUntil(Promise.all([openPage(url), markRead(inboxId)]))
})
