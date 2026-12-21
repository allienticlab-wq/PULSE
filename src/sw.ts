import { clientsClaim } from 'workbox-core';
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

interface SWNotificationAction {
  action: string;
  title: string;
}

interface SWNotificationOptions {
  body?: string;
  icon?: string;
  badge?: string;
  tag?: string;
  data?: Record<string, unknown>;
  renotify?: boolean;
  requireInteraction?: boolean;
  vibrate?: number[];
  timestamp?: number;
  actions?: SWNotificationAction[];
}

interface SWNotification {
  tag: string;
  data?: Record<string, unknown>;
  close(): void;
}

interface SWWindowClient {
  url: string;
  focused?: boolean;
  visibilityState?: string;
  focus(): Promise<SWWindowClient>;
  postMessage(message: unknown): void;
}

interface SWPushEvent extends Event {
  data: { json(): unknown; text(): string } | null;
  waitUntil(promise: Promise<unknown>): void;
}

interface SWNotificationClickEvent extends Event {
  action: string;
  notification: SWNotification;
  waitUntil(promise: Promise<unknown>): void;
}

interface SWGlobalScope {
  __WB_MANIFEST: Array<string | { url: string; revision: string | null }>;
  location: { origin: string };
  skipWaiting(): Promise<void>;
  registration: {
    showNotification(title: string, options?: SWNotificationOptions): Promise<void>;
    getNotifications(filter?: { tag?: string }): Promise<SWNotification[]>;
  };
  clients: {
    matchAll(options?: { type?: string; includeUncontrolled?: boolean }): Promise<SWWindowClient[]>;
    openWindow(url: string): Promise<SWWindowClient | null>;
  };
  addEventListener(type: 'push', listener: (event: SWPushEvent) => void): void;
  addEventListener(
    type: 'notificationclick',
    listener: (event: SWNotificationClickEvent) => void,
  ): void;
}

const sw = self as unknown as SWGlobalScope;

const rawManifest = (self as unknown as SWGlobalScope).__WB_MANIFEST;
const manifestEntries = Array.isArray(rawManifest) ? rawManifest : [];
precacheAndRoute(manifestEntries);
cleanupOutdatedCaches();
void sw.skipWaiting();
clientsClaim();

const hasIndexHtml = manifestEntries.some((entry) => {
  const url = typeof entry === 'string' ? entry : entry.url;
  return url === 'index.html' || url === '/index.html' || url.endsWith('/index.html');
});

if (hasIndexHtml) {
  registerRoute(
    new NavigationRoute(createHandlerBoundToURL('index.html'), {
      denylist: [
        /^\/api\//,
        /^\/socket\.io\//,
        /^\/uploads\//,
        /^\/\.well-known\//,
        /^\/privacy-policy$/,
        /^\/terms$/,
        /^\/account-deletion$/,
      ],
    }),
  );
}

interface IncomingPushData {
  type?: 'message' | 'call' | 'call_dismiss';
  conversationId?: number;
  callId?: number;
  title?: string;
  body?: string;
  tag?: string;
  url?: string;
  kind?: 'voice' | 'video';
  requireInteraction?: boolean;
  renotify?: boolean;
  timestamp?: number;
}

function sanitizeNotificationUrl(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return '/';
  try {
    const parsed = new URL(raw, sw.location.origin);
    if (parsed.origin !== sw.location.origin) return '/';
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return '/';
  }
}

sw.addEventListener('push', (event: SWPushEvent) => {
  if (!event.data) return;

  let data: IncomingPushData;
  try {
    const parsed = event.data.json();
    if (!parsed || typeof parsed !== 'object') return;
    data = parsed as IncomingPushData;
  } catch {
    try {
      const text = event.data.text();
      if (!text) return;
      data = { type: 'message', title: 'Pulse', body: text.slice(0, 140), url: '/' };
    } catch {
      return;
    }
  }

  event.waitUntil(
    (async () => {
      if (data.type === 'call_dismiss') {
        const tag = data.tag || (data.callId ? `call-${data.callId}` : '');
        if (!tag) return;
        const active = await sw.registration.getNotifications({ tag });
        for (const n of active) {
          n.close();
        }
        return;
      }

      const isTest = data.tag === 'pulse-test-push';
      const url = sanitizeNotificationUrl(data.url);

      if (data.type === 'call') {
        const tag = data.tag || `call-${data.callId ?? Date.now()}`;
        await sw.registration.showNotification(data.title || 'Incoming call', {
          body: data.body || 'Tap to answer',
          icon: '/pwa-192x192.png',
          badge: '/icon.svg',
          tag,
          renotify: true,
          requireInteraction: true,
          vibrate: [300, 120, 300, 120, 300],
          timestamp: data.timestamp || Date.now(),
          actions: [
            { action: 'answer', title: 'Answer' },
            { action: 'decline', title: 'Decline' },
          ],
          data: {
            type: 'call',
            url,
            callId: data.callId ?? null,
            conversationId: data.conversationId ?? null,
          },
        });
        return;
      }

      // Skip OS banner when Pulse is actively focused in the foreground (except test alert)
      if (!isTest) {
        const clients = await sw.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        });
        const focusedClient = clients.find(
          (c) => c.focused && c.visibilityState === 'visible',
        );
        if (focusedClient) {
          focusedClient.postMessage({
            type: 'pulse:push_foreground',
            conversationId: data.conversationId ?? null,
            tag: data.tag ?? null,
          });
          return;
        }
      }

      await sw.registration.showNotification(data.title || 'Pulse', {
        body: data.body || 'New message',
        icon: '/pwa-192x192.png',
        badge: '/icon.svg',
        tag: data.tag || `conv-${data.conversationId ?? 'general'}`,
        renotify: true,
        timestamp: data.timestamp || Date.now(),
        data: {
          type: 'message',
          url,
          conversationId: data.conversationId ?? null,
        },
      });
    })(),
  );
});

sw.addEventListener('notificationclick', (event: SWNotificationClickEvent) => {
  const notification = event.notification;
  const action = event.action || 'open';
  const payload = (notification.data ?? {}) as {
    type?: string;
    url?: string;
    callId?: number | null;
    conversationId?: number | null;
  };
  notification.close();

  event.waitUntil(
    (async () => {
      if (action === 'decline' && payload.callId) {
        await fetch(`/api/calls/${encodeURIComponent(String(payload.callId))}/decline`, {
          method: 'POST',
          credentials: 'include',
        }).catch(() => {});
        return;
      }

      const targetUrl = sanitizeNotificationUrl(payload.url);
      const clients = await sw.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      const sameOrigin = clients.find((c) => {
        try {
          return new URL(c.url).origin === sw.location.origin;
        } catch {
          return false;
        }
      });

      if (sameOrigin) {
        await sameOrigin.focus().catch(() => {});
        sameOrigin.postMessage({
          type: 'pulse:notification_click',
          url: targetUrl,
          conversationId: payload.conversationId ?? null,
          callId: payload.callId ?? null,
          action,
        });
        return;
      }

      await sw.clients.openWindow(targetUrl);
    })(),
  );
});
