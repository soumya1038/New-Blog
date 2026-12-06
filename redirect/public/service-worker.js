const CACHE_NAME = 'blog-app-v3';
const STATIC_PATH_PREFIX = '/static/';

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) => Promise.all(
        cacheNames
          .filter((cacheName) => cacheName !== CACHE_NAME)
          .map((cacheName) => caches.delete(cacheName))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const requestUrl = new URL(event.request.url);
  if (requestUrl.origin !== self.location.origin || requestUrl.pathname.startsWith('/api/')) {
    return;
  }

  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          const responseToCache = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', responseToCache));
          return response;
        })
        .catch(async () => (await caches.match('/index.html')) || Response.error())
    );
    return;
  }

  if (requestUrl.pathname.startsWith(STATIC_PATH_PREFIX)) {
    event.respondWith(
      caches.match(event.request).then((cachedResponse) => {
        if (cachedResponse) return cachedResponse;

        return fetch(event.request).then((response) => {
          if (!response || response.status !== 200) return response;

          const responseToCache = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, responseToCache));
          return response;
        });
      })
    );
  }
});

self.addEventListener('push', (event) => {
  let incoming = {};
  try { incoming = event.data?.json() || {}; } catch (_) { incoming = {}; }
  const data = {
    type: 'chat.message',
    route: '/chat',
    conversationId: String(incoming.conversationId || ''),
    messageId: String(incoming.messageId || ''),
    sequence: String(incoming.sequence || '0')
  };
  event.waitUntil(self.registration.showNotification('New message', {
    body: 'Open Lekhon to view it',
    tag: `chat:${data.conversationId}`,
    renotify: true,
    data,
    actions: [{ action: 'open', title: 'Open' }, { action: 'mark_read', title: 'Mark as read' }]
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const query = new URLSearchParams({ conversationId: String(data.conversationId || '') });
  if (event.action === 'mark_read') {
    query.set('pushAction', 'mark_read');
    query.set('sequence', String(data.sequence || '0'));
  }
  const target = `/chat?${query.toString()}`;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
    const client = clients.find(candidate => 'focus' in candidate);
    if (client) { client.navigate?.(target); return client.focus(); }
    return self.clients.openWindow?.(target);
  }));
});
