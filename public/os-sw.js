// Minimal service worker for PWA installability on os.nucleas.app.
// Pass-through network fetch (required for beforeinstallprompt on Chromium).

self.addEventListener('install', (event) => {
    event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
    event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
    event.respondWith(fetch(event.request).catch(() => Response.error()));
});

// Needs You push notifications. Buttons answer in place (deny, run again, or one of two offered answers);
// approving an external action, or tapping the notification, opens the request so it keeps its second confirmation.
self.addEventListener('push', (event) => {
    let p = null;
    try { p = event.data ? event.data.json() : null; } catch { p = null; }
    if (!p || !p.title) return;
    event.waitUntil(self.registration.showNotification(p.title, {
        body: p.body || '', tag: p.tag, renotify: false, icon: '/icons/pwa-192.png', badge: '/icons/pwa-192.png',
        actions: Array.isArray(p.actions) ? p.actions.slice(0, 2) : [], data: p.data || {},
    }));
});

async function openRequest(url) {
    const target = new URL(url || '/os/desktop', self.location.origin).href;
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of open) {
        if (new URL(client.url).pathname.startsWith('/os') && 'focus' in client) { await client.navigate(target).catch(() => undefined); return client.focus(); }
    }
    return self.clients.openWindow(target);
}

self.addEventListener('notificationclick', (event) => {
    const data = event.notification.data || {};
    const response = event.action && data.responses ? data.responses[event.action] : null;
    event.notification.close();
    if (!response) { event.waitUntil(openRequest(data.url)); return; }
    event.waitUntil((async () => {
        try {
            const r = await fetch('/api/os/attention/answer', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ itemId: data.itemId, response }) });
            if (r.ok) return;
            const body = await r.json().catch(() => ({}));
            await self.registration.showNotification('Not answered', { body: (body.error || 'Open it to answer.') + ' Tap to open it.', tag: data.itemId + ':failed', data: { url: data.url } });
        } catch {
            await openRequest(data.url);
        }
    })());
});
