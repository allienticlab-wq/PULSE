import crypto from 'node:crypto';
import { and, desc, eq, isNotNull, lte, or } from 'drizzle-orm';
import { db } from './index.ts';
import {
  blockedUsers,
  conversationMembers,
  conversations,
  deviceKeyBundles,
  encryptedBackups,
  messages,
  safetyReports,
  users,
} from './schema.ts';
import type {
  BlockedUserDTO,
  DeviceKeyBundleDTO,
  EncryptedBackupDTO,
  SafetyReportReason,
} from '../shared/types.ts';

const ALLOWED_DISAPPEARING_TTLS = new Set([0, 300, 86400, 604800, 7776000]);

export function hashTwoStepPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyTwoStepPin(pin: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || !storedHash.startsWith('scrypt:')) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3) return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(pin, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export async function setUserTwoStepPin(
  userId: number,
  pin: string,
  hint?: string | null,
  enableAppLock?: boolean,
): Promise<typeof users.$inferSelect> {
  const hash = hashTwoStepPin(pin);
  const cleanHint = hint?.trim() ? hint.trim().slice(0, 60) : null;
  const updates: Partial<typeof users.$inferInsert> = {
    twoStepPinHash: hash,
    twoStepHint: cleanHint,
    twoStepEnabled: true,
    updatedAt: new Date(),
  };
  if (enableAppLock !== undefined) {
    updates.appLockEnabled = enableAppLock;
  }
  const [updated] = await db.update(users).set(updates).where(eq(users.id, userId)).returning();
  return updated;
}

export async function verifyUserPin(userId: number, pin: string): Promise<boolean> {
  const rows = await db
    .select({ twoStepPinHash: users.twoStepPinHash, twoStepEnabled: users.twoStepEnabled })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (rows.length === 0 || !rows[0].twoStepEnabled) return false;
  return verifyTwoStepPin(pin, rows[0].twoStepPinHash);
}

export async function disableUserTwoStepPin(
  userId: number,
  currentPin: string,
): Promise<typeof users.$inferSelect> {
  const valid = await verifyUserPin(userId, currentPin);
  if (!valid) {
    throw new Error('Incorrect PIN. Please try again.');
  }
  const [updated] = await db
    .update(users)
    .set({
      twoStepPinHash: null,
      twoStepHint: null,
      twoStepEnabled: false,
      appLockEnabled: false,
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId))
    .returning();
  return updated;
}

export async function updateAppLockSettings(
  userId: number,
  patch: { appLockEnabled?: boolean; appLockTimeoutMin?: number },
): Promise<typeof users.$inferSelect> {
  const existing = await db
    .select({ twoStepEnabled: users.twoStepEnabled })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (patch.appLockEnabled && !existing[0]?.twoStepEnabled) {
    throw new Error('Set up a 6-digit Two-Step PIN before enabling App Lock.');
  }

  const updates: Partial<typeof users.$inferInsert> = { updatedAt: new Date() };
  if (patch.appLockEnabled !== undefined) updates.appLockEnabled = patch.appLockEnabled;
  if (patch.appLockTimeoutMin !== undefined) {
    updates.appLockTimeoutMin = Math.min(Math.max(Math.round(patch.appLockTimeoutMin), 1), 60);
  }

  const [updated] = await db.update(users).set(updates).where(eq(users.id, userId)).returning();
  return updated;
}

export async function upsertDeviceKeyBundle(input: {
  userId: number;
  deviceId: string;
  deviceLabel: string;
  identityPublicKeyJwk: string;
  fingerprint: string;
}): Promise<DeviceKeyBundleDTO> {
  const now = new Date();
  const [row] = await db
    .insert(deviceKeyBundles)
    .values({
      userId: input.userId,
      deviceId: input.deviceId.trim().slice(0, 80),
      deviceLabel: input.deviceLabel.trim().slice(0, 80) || 'Pulse Web',
      identityPublicKeyJwk: input.identityPublicKeyJwk,
      fingerprint: input.fingerprint.trim().slice(0, 80),
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [deviceKeyBundles.userId, deviceKeyBundles.deviceId],
      set: {
        deviceLabel: input.deviceLabel.trim().slice(0, 80) || 'Pulse Web',
        identityPublicKeyJwk: input.identityPublicKeyJwk,
        fingerprint: input.fingerprint.trim().slice(0, 80),
        updatedAt: now,
      },
    })
    .returning();

  return {
    id: row.id,
    userId: row.userId,
    deviceId: row.deviceId,
    deviceLabel: row.deviceLabel,
    identityPublicKeyJwk: row.identityPublicKeyJwk,
    fingerprint: row.fingerprint,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getUserKeyBundles(userId: number): Promise<DeviceKeyBundleDTO[]> {
  const rows = await db
    .select()
    .from(deviceKeyBundles)
    .where(eq(deviceKeyBundles.userId, userId))
    .orderBy(desc(deviceKeyBundles.updatedAt))
    .limit(10);

  return rows.map((row) => ({
    id: row.id,
    userId: row.userId,
    deviceId: row.deviceId,
    deviceLabel: row.deviceLabel,
    identityPublicKeyJwk: row.identityPublicKeyJwk,
    fingerprint: row.fingerprint,
    updatedAt: row.updatedAt.toISOString(),
  }));
}

export async function setConversationDisappearingTtl(
  conversationId: number,
  userId: number,
  ttlSec: number,
): Promise<{ ttlSec: number; memberIds: number[] }> {
  if (!ALLOWED_DISAPPEARING_TTLS.has(ttlSec)) {
    throw new Error('Invalid disappearing message timer.');
  }

  const [convRow] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);
  if (!convRow) {
    throw new Error('Conversation not found.');
  }

  const members = await db
    .select({ userId: conversationMembers.userId, role: conversationMembers.role })
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversationId));

  const myMembership = members.find((m) => m.userId === userId);
  if (!myMembership) {
    throw new Error('Forbidden');
  }
  if (convRow.type === 'group' && myMembership.role !== 'owner' && myMembership.role !== 'admin') {
    throw new Error('Only group admins can change disappearing messages.');
  }

  await db
    .update(conversations)
    .set({ disappearingTtlSec: ttlSec })
    .where(eq(conversations.id, conversationId));

  return { ttlSec, memberIds: members.map((m) => m.userId) };
}

export async function purgeExpiredMessages(): Promise<number> {
  try {
    const deleted = await db
      .delete(messages)
      .where(and(isNotNull(messages.expiresAt), lte(messages.expiresAt, new Date())))
      .returning({ id: messages.id });
    return deleted.length;
  } catch (error) {
    console.error('Failed to purge expired disappearing messages:', error);
    return 0;
  }
}

export async function blockUser(blockerId: number, blockedId: number): Promise<void> {
  if (blockerId === blockedId) {
    throw new Error('You cannot block yourself.');
  }
  await db
    .insert(blockedUsers)
    .values({ blockerId, blockedId })
    .onConflictDoNothing({ target: [blockedUsers.blockerId, blockedUsers.blockedId] });
}

export async function unblockUser(blockerId: number, blockedId: number): Promise<void> {
  await db
    .delete(blockedUsers)
    .where(and(eq(blockedUsers.blockerId, blockerId), eq(blockedUsers.blockedId, blockedId)));
}

export async function listBlockedUsers(userId: number): Promise<BlockedUserDTO[]> {
  const rows = await db
    .select({
      blockedAt: blockedUsers.createdAt,
      user: users,
    })
    .from(blockedUsers)
    .innerJoin(users, eq(blockedUsers.blockedId, users.id))
    .where(eq(blockedUsers.blockerId, userId))
    .orderBy(desc(blockedUsers.createdAt));

  return rows.map((row) => ({
    userId: row.user.id,
    displayName: row.user.displayName,
    username: row.user.username ?? null,
    avatarUrl: row.user.avatarUrl ?? null,
    verified: Boolean(row.user.verified),
    blockedAt: row.blockedAt.toISOString(),
  }));
}

export async function getBlockRelation(
  userA: number,
  userB: number,
): Promise<{ aBlockedB: boolean; bBlockedA: boolean }> {
  const rows = await db
    .select()
    .from(blockedUsers)
    .where(
      or(
        and(eq(blockedUsers.blockerId, userA), eq(blockedUsers.blockedId, userB)),
        and(eq(blockedUsers.blockerId, userB), eq(blockedUsers.blockedId, userA)),
      ),
    );
  return {
    aBlockedB: rows.some((r) => r.blockerId === userA && r.blockedId === userB),
    bBlockedA: rows.some((r) => r.blockerId === userB && r.blockedId === userA),
  };
}

export async function getBlockedSetsForUser(
  userId: number,
): Promise<{ blockedByMe: Set<number>; blockedMe: Set<number> }> {
  const rows = await db
    .select()
    .from(blockedUsers)
    .where(or(eq(blockedUsers.blockerId, userId), eq(blockedUsers.blockedId, userId)));
  const blockedByMe = new Set<number>();
  const blockedMe = new Set<number>();
  for (const row of rows) {
    if (row.blockerId === userId) blockedByMe.add(row.blockedId);
    if (row.blockedId === userId) blockedMe.add(row.blockerId);
  }
  return { blockedByMe, blockedMe };
}

export async function createSafetyReport(input: {
  reporterId: number;
  targetUserId?: number | null;
  conversationId?: number | null;
  messageId?: number | null;
  reason: SafetyReportReason;
  details?: string;
  alsoBlock?: boolean;
}): Promise<{ id: number; blocked: boolean }> {
  const initialSeverity =
    input.reason === 'scam' || input.reason === 'harassment'
      ? 'high'
      : input.reason === 'impersonation'
        ? 'medium'
        : 'low';

  const [created] = await db
    .insert(safetyReports)
    .values({
      reporterId: input.reporterId,
      targetUserId: input.targetUserId ?? null,
      conversationId: input.conversationId ?? null,
      messageId: input.messageId ?? null,
      reason: input.reason,
      severity: initialSeverity,
      details: (input.details ?? '').trim().slice(0, 600),
      status: 'open',
    })
    .returning({ id: safetyReports.id });

  let blocked = false;
  if (input.alsoBlock && input.targetUserId && input.targetUserId !== input.reporterId) {
    await blockUser(input.reporterId, input.targetUserId);
    blocked = true;
  }

  return { id: created.id, blocked };
}

export async function saveEncryptedBackup(
  userId: number,
  input: {
    saltBase64: string;
    ivBase64: string;
    ciphertext: string;
    messageCount: number;
  },
): Promise<EncryptedBackupDTO> {
  // Keep latest encrypted backup cleanly (replace previous snapshots for this user)
  await db.delete(encryptedBackups).where(eq(encryptedBackups.userId, userId));
  const [row] = await db
    .insert(encryptedBackups)
    .values({
      userId,
      saltBase64: input.saltBase64,
      ivBase64: input.ivBase64,
      ciphertext: input.ciphertext,
      messageCount: Math.max(0, Math.round(input.messageCount)),
    })
    .returning();

  return {
    id: row.id,
    saltBase64: row.saltBase64,
    ivBase64: row.ivBase64,
    ciphertext: row.ciphertext,
    messageCount: row.messageCount,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function getLatestEncryptedBackup(userId: number): Promise<EncryptedBackupDTO | null> {
  const rows = await db
    .select()
    .from(encryptedBackups)
    .where(eq(encryptedBackups.userId, userId))
    .orderBy(desc(encryptedBackups.createdAt))
    .limit(1);
  if (rows.length === 0) return null;
  const row = rows[0];
  return {
    id: row.id,
    saltBase64: row.saltBase64,
    ivBase64: row.ivBase64,
    ciphertext: row.ciphertext,
    messageCount: row.messageCount,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function deleteEncryptedBackups(userId: number): Promise<void> {
  await db.delete(encryptedBackups).where(eq(encryptedBackups.userId, userId));
}
