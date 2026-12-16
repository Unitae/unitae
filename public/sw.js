// Unitae's service worker: it shows the notices pushed to this browser, and opens their page when tapped. It caches
// nothing and handles no request, so the app behaves as without it.

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))

/** A path of this site, never another address: what a notice may open. */
function sitePath(link) {
  return typeof link === 'string' && link.startsWith('/') && !link.startsWith('//') ? link : '/'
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
  event.waitUntil(
    (async () => {
      // Read once opened, as in the bell.
      if (typeof inboxId === 'number') {
        const body = new FormData()
        body.set('intent', 'read')
        body.set('id', String(inboxId))
        await fetch('/me/notifications/inbox', { method: 'POST', body, credentials: 'same-origin' }).catch(() => {})
      }
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const open = windows.find(client => new URL(client.url).origin === self.location.origin)
      if (open) {
        await open.focus()
        return open.navigate(url)
      }
      return self.clients.openWindow(url)
    })(),
  )
})
