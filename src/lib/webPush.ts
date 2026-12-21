import { createRequire } from 'node:module';
import type webpushTypes from 'web-push';
import type { RequestOptions } from 'web-push';
import { isBlockedPrivateHostname } from './adminIntegrations.ts';
import { decryptSecret, encryptSecret } from './mailer.ts';

const require = createRequire(import.meta.url);
const webpush = require('web-push') as typeof webpushTypes;

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
  source: 'env' | 'database' | 'generated';
}

export interface PushSubscriptionRecord {
  id: number;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface MessagePushPayload {
  type: 'message';
  conversationId: number;
  title: string;
  body: string;
  tag: string;
  url: string;
  mentioned?: boolean;
  isGroup: boolean;
  timestamp: number;
}

export interface CallPushPayload {
  type: 'call';
  callId: number;
  conversationId: number;
  title: string;
  body: string;
  kind: 'voice' | 'video';
  tag: string;
  url: string;
  requireInteraction: true;
  renotify: true;
  timestamp: number;
}

export interface CallDismissPushPayload {
  type: 'call_dismiss';
  callId: number;
  tag: string;
  timestamp: number;
}

export type PulsePushPayload =
  | MessagePushPayload
  | CallPushPayload
  | CallDismissPushPayload;

export interface PushSendBatchResult {
  attempted: number;
  sent: number;
  failed: number;
  expiredIds: number[];
}

const MAX_PREVIEW_CHARS = 140;

/**
 * Validates and normalizes a Web Push subscription endpoint URL.
 * Enforces https://, rejects embedded credentials/fragments, and blocks private/local hosts.
 */
export function sanitizePushEndpoint(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) {
    throw new Error('Push endpoint URL is invalid.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Push endpoint URL is invalid.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Push endpoint URL must use https://.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Push endpoint URL must not include credentials.');
  }
  if (parsed.hash) {
    throw new Error('Push endpoint URL must not include fragments.');
  }
  if (!parsed.hostname.includes('.') || isBlockedPrivateHostname(parsed.hostname)) {
    throw new Error('Push endpoint host is not allowed.');
  }
  return parsed.toString();
}

export function normalizeVapidSubject(raw: string | undefined, appDomain: string): string {
  const candidate = (raw ?? '').trim();
  if (candidate.startsWith('mailto:') || candidate.startsWith('https://')) {
    return candidate;
  }
  const cleanDomain = appDomain
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '');
  return `mailto:support@${cleanDomain || 'pulse.allienticlab.in'}`;
}

/**
 * Resolves VAPID keys in priority order:
 * 1. Env override (`VAPID_PUBLIC_KEY` + `VAPID_PRIVATE_KEY`)
 * 2. Encrypted DB row (`vapidPublicKey` + `vapidPrivateKeyEnc`)
 * 3. Auto-generate a fresh P-256 keypair, encrypt private key with AES-256-GCM, and persist via callback.
 */
export async function resolveVapidKeys(options: {
  dbPublicKey?: string | null;
  dbPrivateKeyEnc?: string | null;
  dbSubject?: string | null;
  appDomain?: string;
  env?: Record<string, string | undefined>;
  persist?: (record: {
    vapidPublicKey: string;
    vapidPrivateKeyEnc: string;
    vapidSubject: string;
  }) => Promise<void>;
  generateKeys?: () => { publicKey: string; privateKey: string };
}): Promise<VapidConfig> {
  const env = options.env ?? process.env;
  const appDomain = options.appDomain || 'pulse.allienticlab.in';

  const envPub = (env['VAPID_PUBLIC_KEY'] || '').trim();
  const envPriv = (env['VAPID_PRIVATE_KEY'] || '').trim();
  if (envPub && envPriv) {
    return {
      publicKey: envPub,
      privateKey: envPriv,
      subject: normalizeVapidSubject(env['VAPID_SUBJECT'] || options.dbSubject || '', appDomain),
      source: 'env',
    };
  }

  const dbPub = (options.dbPublicKey ?? '').trim();
  const dbPriv = decryptSecret(options.dbPrivateKeyEnc ?? null).trim();
  if (dbPub && dbPriv) {
    return {
      publicKey: dbPub,
      privateKey: dbPriv,
      subject: normalizeVapidSubject(env['VAPID_SUBJECT'] || options.dbSubject || '', appDomain),
      source: 'database',
    };
  }

  const generated = (options.generateKeys ?? webpush.generateVAPIDKeys)();
  const subject = normalizeVapidSubject(env['VAPID_SUBJECT'] || options.dbSubject || '', appDomain);
  const encryptedPrivate = encryptSecret(generated.privateKey);
  if (options.persist) {
    await options.persist({
      vapidPublicKey: generated.publicKey,
      vapidPrivateKeyEnc: encryptedPrivate,
      vapidSubject: subject,
    });
  }
  return {
    publicKey: generated.publicKey,
    privateKey: generated.privateKey,
    subject,
    source: 'generated',
  };
}

function truncatePreview(text: string): string {
  const compact = text.replace(/\s+/g, ' ').trim();
  if (compact.length <= MAX_PREVIEW_CHARS) return compact;
  return `${compact.slice(0, MAX_PREVIEW_CHARS - 1).trimEnd()}…`;
}

function formatMessageTypeFallback(type: string): string {
  switch (type) {
    case 'image':
      return 'Sent a photo';
    case 'video':
      return 'Sent a video';
    case 'audio':
      return 'Sent a voice message';
    case 'file':
      return 'Sent a file';
    case 'location':
      return 'Shared a location';
    case 'contact':
      return 'Shared a contact';
    case 'sticker':
      return 'Sent a sticker';
    case 'gif':
      return 'Sent a GIF';
    case 'poll':
      return 'Created a poll';
    default:
      return 'New message';
  }
}

export function buildMessagePushPayload(input: {
  conversationId: number;
  conversationTitle?: string | null;
  isGroup: boolean;
  senderName: string;
  type: string;
  body: string;
  encrypted: boolean;
  mentioned?: boolean;
  showPreviews: boolean;
}): MessagePushPayload {
  const sender = input.senderName.trim() || 'Someone';
  const groupTitle = (input.conversationTitle ?? '').trim() || 'Group chat';
  const title = input.isGroup ? groupTitle : sender;

  let body: string;
  if (!input.showPreviews) {
    body = input.isGroup
      ? input.mentioned
        ? `${sender} mentioned you`
        : 'New message'
      : 'New message';
  } else if (input.encrypted) {
    body = input.isGroup
      ? `${sender}: Encrypted message`
      : 'Encrypted message';
  } else {
    const rawPreview = truncatePreview(input.body || '');
    const content = rawPreview || formatMessageTypeFallback(input.type);
    if (input.isGroup) {
      body = input.mentioned ? `${sender} mentioned you: ${content}` : `${sender}: ${content}`;
    } else {
      body = content;
    }
  }

  return {
    type: 'message',
    conversationId: input.conversationId,
    title,
    body,
    tag: `conv-${input.conversationId}`,
    url: `/?conv=${input.conversationId}`,
    mentioned: Boolean(input.mentioned),
    isGroup: input.isGroup,
    timestamp: Date.now(),
  };
}

export function buildCallPushPayload(input: {
  callId: number;
  conversationId: number;
  conversationTitle?: string | null;
  isGroup: boolean;
  callerName: string;
  kind: 'voice' | 'video';
}): CallPushPayload {
  const caller = input.callerName.trim() || 'Someone';
  const kindLabel = input.kind === 'video' ? 'video' : 'voice';
  const title = input.isGroup
    ? (input.conversationTitle ?? '').trim() || 'Group call'
    : caller;
  const body = input.isGroup
    ? `${caller} started a group ${kindLabel} call`
    : `Incoming ${kindLabel} call`;

  return {
    type: 'call',
    callId: input.callId,
    conversationId: input.conversationId,
    title,
    body,
    kind: input.kind,
    tag: `call-${input.callId}`,
    url: `/?call=${input.callId}`,
    requireInteraction: true,
    renotify: true,
    timestamp: Date.now(),
  };
}

export function buildDismissCallPushPayload(callId: number): CallDismissPushPayload {
  return {
    type: 'call_dismiss',
    callId,
    tag: `call-${callId}`,
    timestamp: Date.now(),
  };
}

export function buildTestPushPayload(): MessagePushPayload {
  return {
    type: 'message',
    conversationId: 0,
    title: 'Pulse notifications are active',
    body: 'Background alerts for messages and calls are configured on this device.',
    tag: 'pulse-test-push',
    url: '/',
    isGroup: false,
    timestamp: Date.now(),
  };
}

export async function sendWebPushBatch(input: {
  vapid: VapidConfig;
  subscriptions: PushSubscriptionRecord[];
  payload: PulsePushPayload;
  ttlSec?: number;
  urgency?: 'very-low' | 'low' | 'normal' | 'high';
  onExpired?: (ids: number[]) => Promise<void>;
  onSuccess?: (ids: number[]) => Promise<void>;
}): Promise<PushSendBatchResult> {
  if (input.subscriptions.length === 0) {
    return { attempted: 0, sent: 0, failed: 0, expiredIds: [] };
  }

  const serialized = JSON.stringify(input.payload);
  const ttl = input.ttlSec ?? (input.payload.type === 'call' ? 45 : input.payload.type === 'call_dismiss' ? 60 : 86_400);
  const urgency =
    input.urgency ??
    (input.payload.type === 'call' || input.payload.type === 'call_dismiss' ? 'high' : 'normal');

  const options: RequestOptions = {
    TTL: ttl,
    urgency,
    vapidDetails: {
      subject: input.vapid.subject,
      publicKey: input.vapid.publicKey,
      privateKey: input.vapid.privateKey,
    },
  };

  let sent = 0;
  let failed = 0;
  const expiredIds: number[] = [];
  const succeededIds: number[] = [];

  await Promise.all(
    input.subscriptions.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: {
              p256dh: sub.p256dh,
              auth: sub.auth,
            },
          },
          serialized,
          options,
        );
        sent += 1;
        succeededIds.push(sub.id);
      } catch (err: unknown) {
        failed += 1;
        const statusCode =
          err && typeof err === 'object' && 'statusCode' in err
            ? Number((err as { statusCode?: unknown }).statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          expiredIds.push(sub.id);
        }
      }
    }),
  );

  if (expiredIds.length > 0 && input.onExpired) {
    await input.onExpired(expiredIds).catch(() => {});
  }
  if (succeededIds.length > 0 && input.onSuccess) {
    await input.onSuccess(succeededIds).catch(() => {});
  }

  return {
    attempted: input.subscriptions.length,
    sent,
    failed,
    expiredIds,
  };
}
