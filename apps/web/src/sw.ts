/// <reference lib="webworker" />
// Service Worker: App-Shell vorab cachen (läuft komplett offline), Kartenkacheln aus dem Cache bedienen.
import { precacheAndRoute, cleanupOutdatedCaches, createHandlerBoundToURL } from 'workbox-precaching';
import { registerRoute, NavigationRoute } from 'workbox-routing';
import { CacheFirst, NetworkFirst } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import { clientsClaim } from 'workbox-core';

declare const self: ServiceWorkerGlobalScope;

void self.skipWaiting();
clientsClaim();
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

// Alle Seiten der App aus der vorab gecachten index.html bedienen (Single-Page-App)
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/api\//] }));

// Kartenkacheln: zuerst Cache (auch die im Menü "Mapas sin conexión" geladenen), sonst Netz.
// Der Name "tiles" wird auch von offlineTiles.ts benutzt.
registerRoute(
  ({ url, request }) => request.destination === 'image' && /\/\d+\/\d+\/\d+(\.\w+)?(\?.*)?$/.test(url.pathname + url.search) && !url.pathname.startsWith('/api/'),
  new CacheFirst({ cacheName: 'tiles', plugins: [new ExpirationPlugin({ maxEntries: 60000, purgeOnQuotaError: false })] }),
);

// Nur-Lese-Ansichten der Kooperative: Netz zuerst, bei Ausfall letzte Antwort
registerRoute(
  ({ url, request }) => request.method === 'GET' && url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/sync') && !url.pathname.startsWith('/api/auth') && !url.pathname.startsWith('/api/files'),
  new NetworkFirst({ cacheName: 'api-read', networkTimeoutSeconds: 8, plugins: [new ExpirationPlugin({ maxEntries: 300, maxAgeSeconds: 14 * 86400 })] }),
);

self.addEventListener('message', (e) => {
  if (e.data?.type === 'SKIP_WAITING') void self.skipWaiting();
});
