import { authFetch } from './firebase.ts';

export interface WebPushStatusDTO {
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  serverEnabled: boolean;
  subscribedOnDevice: boolean;
  subscriptionCount: number;
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    typeof Notification !== 'undefined'
  );
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

async function waitForServiceWorkerReady(timeoutMs = 6000): Promise<ServiceWorkerRegistration> {
  const race = Promise.race<ServiceWorkerRegistration>([
    navigator.serviceWorker.ready,
    new Promise((_, reject) =>
      window.setTimeout(() => reject(new Error('Service worker is still starting. Try again in a moment.')), timeoutMs),
    ),
  ]);
  return race;
}

export async function getExistingPushSubscription(): Promise<PushSubscription | null> {
  if (!isWebPushSupported()) return null;
  try {
    const reg = await waitForServiceWorkerReady(4000);
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function fetchWebPushStatus(): Promise<WebPushStatusDTO> {
  if (!isWebPushSupported()) {
    return {
      supported: false,
      permission: 'unsupported',
      serverEnabled: false,
      subscribedOnDevice: false,
      subscriptionCount: 0,
    };
  }

  const [keyRes, existing] = await Promise.all([
    authFetch('/api/push/public-key').catch(() => null),
    getExistingPushSubscription(),
  ]);

  let serverEnabled = false;
  let subscriptionCount = 0;
  if (keyRes && keyRes.ok) {
    const data = (await keyRes.json().catch(() => ({}))) as {
      enabled?: boolean;
      subscriptionCount?: number;
    };
    serverEnabled = Boolean(data.enabled);
    subscriptionCount = Number(data.subscriptionCount ?? 0);
  }

  return {
    supported: true,
    permission: Notification.permission,
    serverEnabled,
    subscribedOnDevice: Boolean(existing),
    subscriptionCount,
  };
}

export async function subscribeToWebPush(options?: {
  promptIfNeeded?: boolean;
}): Promise<{ ok: boolean; subscriptionCount: number; error?: string }> {
  if (!isWebPushSupported()) {
    return { ok: false, subscriptionCount: 0, error: 'Background push is not supported on this browser.' };
  }

  let permission = Notification.permission;
  if (permission === 'default' && options?.promptIfNeeded !== false) {
    permission = await Notification.requestPermission();
  }
  if (permission !== 'granted') {
    return {
      ok: false,
      subscriptionCount: 0,
      error:
        permission === 'denied'
          ? 'Notifications are blocked in your browser settings.'
          : 'Notification permission was not granted.',
    };
  }

  const keyRes = await authFetch('/api/push/public-key');
  const keyData = (await keyRes.json().catch(() => ({}))) as {
    enabled?: boolean;
    publicKey?: string;
    subscriptionCount?: number;
    error?: string;
  };
  if (!keyRes.ok) {
    return { ok: false, subscriptionCount: 0, error: keyData.error || 'Could not load push settings.' };
  }
  if (!keyData.enabled || !keyData.publicKey) {
    return {
      ok: false,
      subscriptionCount: Number(keyData.subscriptionCount ?? 0),
      error: 'Background push notifications are disabled by the administrator.',
    };
  }

  const reg = await waitForServiceWorkerReady();
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(keyData.publicKey),
    });
  }

  const json = sub.toJSON();
  const endpoint = json.endpoint;
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!endpoint || !p256dh || !auth) {
    return { ok: false, subscriptionCount: 0, error: 'Browser returned an incomplete push subscription.' };
  }

  const saveRes = await authFetch('/api/push/subscribe', {
    method: 'POST',
    body: JSON.stringify({
      endpoint,
      keys: { p256dh, auth },
    }),
  });
  const saveData = (await saveRes.json().catch(() => ({}))) as {
    subscriptionCount?: number;
    error?: string;
  };
  if (!saveRes.ok) {
    return { ok: false, subscriptionCount: 0, error: saveData.error || 'Failed to register this device.' };
  }

  return {
    ok: true,
    subscriptionCount: Number(saveData.subscriptionCount ?? 1),
  };
}

export async function unsubscribeFromWebPush(): Promise<{
  ok: boolean;
  subscriptionCount: number;
  error?: string;
}> {
  if (!isWebPushSupported()) {
    return { ok: true, subscriptionCount: 0 };
  }

  const sub = await getExistingPushSubscription();
  let subscriptionCount = 0;
  if (sub) {
    const endpoint = sub.endpoint;
    const res = await authFetch('/api/push/unsubscribe', {
      method: 'POST',
      body: JSON.stringify({ endpoint }),
    }).catch(() => null);
    if (res && res.ok) {
      const data = (await res.json().catch(() => ({}))) as { subscriptionCount?: number };
      subscriptionCount = Number(data.subscriptionCount ?? 0);
    }
    await sub.unsubscribe().catch(() => {});
  }
  return { ok: true, subscriptionCount };
}

export async function sendTestWebPush(): Promise<{
  ok: boolean;
  sent: number;
  error?: string;
}> {
  const res = await authFetch('/api/push/test', { method: 'POST' });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    sent?: number;
    error?: string;
  };
  if (!res.ok) {
    return { ok: false, sent: 0, error: data.error || 'Failed to send test alert.' };
  }
  return { ok: Boolean(data.ok), sent: Number(data.sent ?? 0) };
}
