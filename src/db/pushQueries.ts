import { and, count, desc, eq, inArray, ne, or } from 'drizzle-orm';
import { db } from './index.ts';
import {
  blockedUsers,
  conversationMembers,
  conversations,
  pushSubscriptions,
  systemSettings,
  users,
} from './schema.ts';
import { getSystemSettingsRow } from './adminQueries.ts';
import {
  buildCallPushPayload,
  buildDismissCallPushPayload,
  buildMessagePushPayload,
  buildTestPushPayload,
  resolveVapidKeys,
  sendWebPushBatch,
  type PushSubscriptionRecord,
  type VapidConfig,
} from '../lib/webPush.ts';
import type { PushSubscriptionSummaryDTO } from '../shared/types.ts';

const MAX_SUBSCRIPTIONS_PER_USER = 10;

let cachedVapid: { config: VapidConfig; expiresAt: number } | null = null;

export function invalidateVapidCache(): void {
  cachedVapid = null;
}

export async function getOrEnsureVapidConfig(): Promise<{
  vapid: VapidConfig;
  webPushEnabled: boolean;
}> {
  const settings = await getSystemSettingsRow();
  const now = Date.now();
  if (cachedVapid && now < cachedVapid.expiresAt) {
    return { vapid: cachedVapid.config, webPushEnabled: settings.webPushEnabled };
  }

  const vapid = await resolveVapidKeys({
    dbPublicKey: settings.vapidPublicKey,
    dbPrivateKeyEnc: settings.vapidPrivateKeyEnc,
    dbSubject: settings.vapidSubject,
    appDomain: settings.appDomain,
    persist: async ({ vapidPublicKey, vapidPrivateKeyEnc, vapidSubject }) => {
      await db
        .update(systemSettings)
        .set({
          vapidPublicKey,
          vapidPrivateKeyEnc,
          vapidSubject,
          updatedAt: new Date(),
        })
        .where(eq(systemSettings.id, 1));
    },
  });

  cachedVapid = { config: vapid, expiresAt: now + 60_000 };
  return { vapid, webPushEnabled: settings.webPushEnabled };
}

function toIso(value: Date | string | null | undefined): string {
  if (!value) return new Date().toISOString();
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export async function upsertPushSubscription(
  userId: number,
  sub: { endpoint: string; p256dh: string; auth: string },
  userAgent: string,
): Promise<PushSubscriptionSummaryDTO> {
  const now = new Date();
  const cleanAgent = userAgent.trim().slice(0, 240);

  const [row] = await db
    .insert(pushSubscriptions)
    .values({
      userId,
      endpoint: sub.endpoint,
      p256dh: sub.p256dh,
      auth: sub.auth,
      userAgent: cleanAgent,
      createdAt: now,
      lastUsedAt: now,
    })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: {
        userId,
        p256dh: sub.p256dh,
        auth: sub.auth,
        userAgent: cleanAgent,
        lastUsedAt: now,
      },
    })
    .returning();

  // Enforce per-user device cap (keep the 10 most recently used endpoints)
  const allForUser = await db
    .select({ id: pushSubscriptions.id })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, userId))
    .orderBy(desc(pushSubscriptions.lastUsedAt), desc(pushSubscriptions.id));

  if (allForUser.length > MAX_SUBSCRIPTIONS_PER_USER) {
    const staleIds = allForUser.slice(MAX_SUBSCRIPTIONS_PER_USER).map((r) => r.id);
    if (staleIds.length > 0) {
      await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, staleIds));
    }
  }

  let endpointHost = 'push-service';
  try {
    endpointHost = new URL(row.endpoint).hostname;
  } catch {
    // Keep fallback label
  }

  return {
    id: row.id,
    endpointHost,
    userAgent: row.userAgent,
    createdAt: toIso(row.createdAt),
    lastUsedAt: toIso(row.lastUsedAt),
  };
}

export async function deletePushSubscription(userId: number, endpoint: string): Promise<boolean> {
  const deleted = await db
    .delete(pushSubscriptions)
    .where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)))
    .returning({ id: pushSubscriptions.id });
  return deleted.length > 0;
}

export async function deletePushSubscriptionById(userId: number, subId: number): Promise<boolean> {
  const deleted = await db
    .delete(pushSubscriptions)
    .where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.id, subId)))
    .returning({ id: pushSubscriptions.id });
  return deleted.length > 0;
}

export async function deletePushSubscriptionsByIds(ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, ids));
}

export async function touchPushSubscriptions(ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  await db
    .update(pushSubscriptions)
    .set({ lastUsedAt: new Date() })
    .where(inArray(pushSubscriptions.id, ids));
}

export async function listPushSubscriptionsForUser(
  userId: number,
): Promise<PushSubscriptionSummaryDTO[]> {
  const rows = await db
    .select({
      id: pushSubscriptions.id,
      endpoint: pushSubscriptions.endpoint,
      userAgent: pushSubscriptions.userAgent,
      createdAt: pushSubscriptions.createdAt,
      lastUsedAt: pushSubscriptions.lastUsedAt,
    })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, userId))
    .orderBy(desc(pushSubscriptions.lastUsedAt), desc(pushSubscriptions.id));

  return rows.map((row) => {
    let endpointHost = 'push-service';
    try {
      endpointHost = new URL(row.endpoint).hostname;
    } catch {
      // Keep fallback
    }
    return {
      id: row.id,
      endpointHost,
      userAgent: row.userAgent,
      createdAt: toIso(row.createdAt),
      lastUsedAt: toIso(row.lastUsedAt),
    };
  });
}

export async function countPushSubscriptionsForUser(userId: number): Promise<number> {
  const [row] = await db
    .select({ cnt: count() })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, userId));
  return Number(row?.cnt ?? 0);
}

interface RecipientPushGroup {
  userId: number;
  showPreviews: boolean;
  mentioned: boolean;
  subscriptions: PushSubscriptionRecord[];
}

function isUserMentioned(
  username: string | null,
  displayName: string,
  normalizedMentions: Set<string>,
  bodyLower: string,
  userId: number,
): boolean {
  if (normalizedMentions.has(String(userId))) return true;
  if (username) {
    const clean = username.trim().toLowerCase().replace(/^@/, '');
    if (clean && (normalizedMentions.has(clean) || normalizedMentions.has(`@${clean}`) || bodyLower.includes(`@${clean}`))) {
      return true;
    }
  }
  const firstToken = displayName.trim().toLowerCase().split(/\s+/)[0];
  if (firstToken && firstToken.length >= 2 && normalizedMentions.has(firstToken)) {
    return true;
  }
  return false;
}

export async function getMessagePushRecipients(input: {
  conversationId: number;
  senderId: number;
  mentions: string[];
  body: string;
}): Promise<{
  conversationType: string;
  conversationTitle: string | null;
  recipients: RecipientPushGroup[];
} | null> {
  const [conv] = await db
    .select({
      id: conversations.id,
      type: conversations.type,
      title: conversations.title,
    })
    .from(conversations)
    .where(eq(conversations.id, input.conversationId))
    .limit(1);

  if (!conv || (conv.type !== 'dm' && conv.type !== 'group')) {
    return null;
  }

  const members = await db
    .select({
      userId: users.id,
      username: users.username,
      displayName: users.displayName,
      isSuspended: users.isSuspended,
      mutedUntil: conversationMembers.mutedUntil,
      pushShowPreviews: users.pushShowPreviews,
      pushMessagesEnabled: users.pushMessagesEnabled,
      pushGroupsEnabled: users.pushGroupsEnabled,
    })
    .from(conversationMembers)
    .innerJoin(users, eq(conversationMembers.userId, users.id))
    .where(
      and(
        eq(conversationMembers.conversationId, input.conversationId),
        ne(conversationMembers.userId, input.senderId),
      ),
    );

  if (members.length === 0) {
    return { conversationType: conv.type, conversationTitle: conv.title, recipients: [] };
  }

  const memberIds = members.map((m) => m.userId);
  const blocks = await db
    .select({
      blockerId: blockedUsers.blockerId,
      blockedId: blockedUsers.blockedId,
    })
    .from(blockedUsers)
    .where(
      or(
        and(eq(blockedUsers.blockedId, input.senderId), inArray(blockedUsers.blockerId, memberIds)),
        and(eq(blockedUsers.blockerId, input.senderId), inArray(blockedUsers.blockedId, memberIds)),
      ),
    );

  const blockedSet = new Set<number>();
  for (const b of blocks) {
    if (b.blockerId !== input.senderId) blockedSet.add(b.blockerId);
    if (b.blockedId !== input.senderId) blockedSet.add(b.blockedId);
  }

  const now = new Date();
  const normalizedMentions = new Set(
    input.mentions.map((m) => m.trim().toLowerCase().replace(/^@/, '')).filter(Boolean),
  );
  const bodyLower = (input.body || '').toLowerCase();

  const eligible = members
    .map((m) => {
      if (m.isSuspended || blockedSet.has(m.userId)) return null;
      const mentioned =
        conv.type === 'group'
          ? isUserMentioned(m.username, m.displayName, normalizedMentions, bodyLower, m.userId)
          : false;
      const isMuted = Boolean(m.mutedUntil && m.mutedUntil > now);
      if (isMuted && !mentioned) return null;

      if (conv.type === 'dm' && !m.pushMessagesEnabled) return null;
      if (conv.type === 'group' && !m.pushGroupsEnabled && !mentioned) return null;

      return {
        userId: m.userId,
        showPreviews: Boolean(m.pushShowPreviews),
        mentioned,
      };
    })
    .filter((entry): entry is { userId: number; showPreviews: boolean; mentioned: boolean } => entry !== null);

  if (eligible.length === 0) {
    return { conversationType: conv.type, conversationTitle: conv.title, recipients: [] };
  }

  const eligibleIds = eligible.map((e) => e.userId);
  const subs = await db
    .select({
      id: pushSubscriptions.id,
      userId: pushSubscriptions.userId,
      endpoint: pushSubscriptions.endpoint,
      p256dh: pushSubscriptions.p256dh,
      auth: pushSubscriptions.auth,
    })
    .from(pushSubscriptions)
    .where(inArray(pushSubscriptions.userId, eligibleIds));

  const subsByUser = new Map<number, PushSubscriptionRecord[]>();
  for (const s of subs) {
    const list = subsByUser.get(s.userId) ?? [];
    list.push({ id: s.id, endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth });
    subsByUser.set(s.userId, list);
  }

  const recipients: RecipientPushGroup[] = eligible
    .map((e) => ({
      ...e,
      subscriptions: subsByUser.get(e.userId) ?? [],
    }))
    .filter((r) => r.subscriptions.length > 0);

  return {
    conversationType: conv.type,
    conversationTitle: conv.title,
    recipients,
  };
}

export async function dispatchMessagePushNotifications(input: {
  conversationId: number;
  senderId: number;
  senderName: string;
  type: string;
  body: string;
  encrypted: boolean;
  mentions: string[];
}): Promise<void> {
  if (input.type === 'system') return;
  const { vapid, webPushEnabled } = await getOrEnsureVapidConfig();
  if (!webPushEnabled) return;

  const target = await getMessagePushRecipients({
    conversationId: input.conversationId,
    senderId: input.senderId,
    mentions: input.mentions,
    body: input.encrypted ? '' : input.body,
  });
  if (!target || target.recipients.length === 0) return;

  const isGroup = target.conversationType === 'group';
  await Promise.all(
    target.recipients.map(async (recipient) => {
      const payload = buildMessagePushPayload({
        conversationId: input.conversationId,
        conversationTitle: target.conversationTitle,
        isGroup,
        senderName: input.senderName,
        type: input.type,
        body: input.body,
        encrypted: input.encrypted,
        mentioned: recipient.mentioned,
        showPreviews: recipient.showPreviews,
      });
      await sendWebPushBatch({
        vapid,
        subscriptions: recipient.subscriptions,
        payload,
        onExpired: deletePushSubscriptionsByIds,
        onSuccess: touchPushSubscriptions,
      });
    }),
  );
}

export async function dispatchCallPushNotifications(input: {
  callId: number;
  conversationId: number;
  conversationTitle?: string | null;
  isGroup: boolean;
  callerName: string;
  kind: 'voice' | 'video';
  recipientUserIds: number[];
}): Promise<void> {
  if (input.recipientUserIds.length === 0) return;
  const { vapid, webPushEnabled } = await getOrEnsureVapidConfig();
  if (!webPushEnabled) return;

  const eligibleUsers = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        inArray(users.id, input.recipientUserIds),
        eq(users.isSuspended, false),
        eq(users.pushCallsEnabled, true),
      ),
    );
  const eligibleIds = eligibleUsers.map((u) => u.id);
  if (eligibleIds.length === 0) return;

  const subs = await db
    .select({
      id: pushSubscriptions.id,
      endpoint: pushSubscriptions.endpoint,
      p256dh: pushSubscriptions.p256dh,
      auth: pushSubscriptions.auth,
    })
    .from(pushSubscriptions)
    .where(inArray(pushSubscriptions.userId, eligibleIds));
  if (subs.length === 0) return;

  const payload = buildCallPushPayload({
    callId: input.callId,
    conversationId: input.conversationId,
    conversationTitle: input.conversationTitle,
    isGroup: input.isGroup,
    callerName: input.callerName,
    kind: input.kind,
  });

  await sendWebPushBatch({
    vapid,
    subscriptions: subs,
    payload,
    ttlSec: 45,
    urgency: 'high',
    onExpired: deletePushSubscriptionsByIds,
    onSuccess: touchPushSubscriptions,
  });
}

export async function dispatchCallDismissPushNotifications(
  callId: number,
  memberIds: number[],
): Promise<void> {
  if (memberIds.length === 0) return;
  const { vapid, webPushEnabled } = await getOrEnsureVapidConfig();
  if (!webPushEnabled) return;

  const subs = await db
    .select({
      id: pushSubscriptions.id,
      endpoint: pushSubscriptions.endpoint,
      p256dh: pushSubscriptions.p256dh,
      auth: pushSubscriptions.auth,
    })
    .from(pushSubscriptions)
    .where(inArray(pushSubscriptions.userId, memberIds));
  if (subs.length === 0) return;

  const payload = buildDismissCallPushPayload(callId);
  await sendWebPushBatch({
    vapid,
    subscriptions: subs,
    payload,
    ttlSec: 60,
    urgency: 'high',
    onExpired: deletePushSubscriptionsByIds,
  });
}

export async function sendTestPushToUser(userId: number): Promise<{
  attempted: number;
  sent: number;
  failed: number;
  expiredRemoved: number;
}> {
  const { vapid, webPushEnabled } = await getOrEnsureVapidConfig();
  if (!webPushEnabled) {
    throw new Error('Background push notifications are disabled by the administrator.');
  }

  const subs = await db
    .select({
      id: pushSubscriptions.id,
      endpoint: pushSubscriptions.endpoint,
      p256dh: pushSubscriptions.p256dh,
      auth: pushSubscriptions.auth,
    })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, userId));

  if (subs.length === 0) {
    throw new Error('No subscribed device found. Enable alerts on this device first.');
  }

  const result = await sendWebPushBatch({
    vapid,
    subscriptions: subs,
    payload: buildTestPushPayload(),
    ttlSec: 120,
    urgency: 'high',
    onExpired: deletePushSubscriptionsByIds,
    onSuccess: touchPushSubscriptions,
  });

  return {
    attempted: result.attempted,
    sent: result.sent,
    failed: result.failed,
    expiredRemoved: result.expiredIds.length,
  };
}
