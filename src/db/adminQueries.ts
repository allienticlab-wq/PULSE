import crypto from 'node:crypto';
import { and, count, desc, eq, gt, ilike, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  adminAuditLogs,
  authSessions,
  channels,
  channelSubscribers,
  conversationMembers,
  conversations,
  emailOtpCodes,
  mediaAttachments,
  messages,
  safetyReports,
  statusStories,
  systemSettings,
  users,
} from './schema.ts';
import { ensureSelfNotesConversation, mapUserRow } from './queries.ts';
import {
  encryptSecret,
  resolveSmtpFromSettingsAndEnv,
  type ResolvedSmtpConfig,
} from '../lib/mailer.ts';
import type {
  AdminAuditLogDTO,
  AdminContentGroupDTO,
  AdminOverviewStatsDTO,
  AdminSafetyReportDTO,
  AdminUserRowDTO,
  SafetyReportReason,
  SmtpProviderPreset,
  SystemSettingsDTO,
  UserProfile,
} from '../shared/types.ts';

const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const DEFAULT_ADMIN_EMAIL = (process.env['ADMIN_EMAIL'] || 'swayamsiddhantn@gmail.com')
  .trim()
  .toLowerCase();

function toIso(value: Date | string | null | undefined): string {
  if (!value) return new Date().toISOString();
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function hashOtpCode(code: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(code, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyOtpCode(code: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const derived = crypto.scryptSync(code, salt, 32);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export async function createEmailOtp(
  emailRaw: string,
  ipAddress: string,
): Promise<{ code: string; expiresAt: Date }> {
  const email = normalizeEmail(emailRaw);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + OTP_TTL_MS);

  // Invalidate any previous unused OTPs for this email
  await db
    .update(emailOtpCodes)
    .set({ consumedAt: now })
    .where(and(eq(emailOtpCodes.email, email), isNull(emailOtpCodes.consumedAt)));

  const code = String(crypto.randomInt(100_000, 1_000_000));
  await db.insert(emailOtpCodes).values({
    email,
    codeHash: hashOtpCode(code),
    attempts: 0,
    maxAttempts: 5,
    expiresAt,
    ipAddress: ipAddress.slice(0, 64),
  });

  return { code, expiresAt };
}

export async function verifyEmailOtp(
  emailRaw: string,
  code: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const email = normalizeEmail(emailRaw);
  const now = new Date();

  const rows = await db
    .select()
    .from(emailOtpCodes)
    .where(and(eq(emailOtpCodes.email, email), isNull(emailOtpCodes.consumedAt)))
    .orderBy(desc(emailOtpCodes.createdAt))
    .limit(1);

  if (rows.length === 0) {
    return { ok: false, error: 'No active verification code found. Request a new code.' };
  }

  const record = rows[0];
  if (record.expiresAt <= now) {
    await db
      .update(emailOtpCodes)
      .set({ consumedAt: now })
      .where(eq(emailOtpCodes.id, record.id));
    return { ok: false, error: 'Verification code has expired. Request a new code.' };
  }

  if (record.attempts >= record.maxAttempts) {
    await db
      .update(emailOtpCodes)
      .set({ consumedAt: now })
      .where(eq(emailOtpCodes.id, record.id));
    return { ok: false, error: 'Too many invalid attempts. Request a new code.' };
  }

  if (!verifyOtpCode(code.trim(), record.codeHash)) {
    const nextAttempts = record.attempts + 1;
    await db
      .update(emailOtpCodes)
      .set({
        attempts: nextAttempts,
        ...(nextAttempts >= record.maxAttempts ? { consumedAt: now } : {}),
      })
      .where(eq(emailOtpCodes.id, record.id));
    const remaining = Math.max(record.maxAttempts - nextAttempts, 0);
    return {
      ok: false,
      error:
        remaining > 0
          ? `Incorrect code. ${remaining} ${remaining === 1 ? 'attempt' : 'attempts'} remaining.`
          : 'Too many invalid attempts. Request a new code.',
    };
  }

  await db
    .update(emailOtpCodes)
    .set({ consumedAt: now })
    .where(eq(emailOtpCodes.id, record.id));

  return { ok: true };
}

export async function upsertUserByEmail(
  emailRaw: string,
): Promise<typeof users.$inferSelect> {
  const email = normalizeEmail(emailRaw);
  const existing = await db
    .select()
    .from(users)
    .where(sql`lower(${users.email}) = ${email}`)
    .limit(1);

  const shouldBeAdmin = email === DEFAULT_ADMIN_EMAIL;

  let userRow: typeof users.$inferSelect;
  if (existing.length > 0) {
    if (existing[0].isSuspended) {
      throw new Error('This account has been suspended by an administrator.');
    }
    const nextRole = shouldBeAdmin ? 'admin' : existing[0].role;
    const [updated] = await db
      .update(users)
      .set({
        email,
        role: nextRole,
        lastSeenAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(users.id, existing[0].id))
      .returning();
    userRow = updated;
  } else {
    const settings = await getSystemSettingsRow();
    // Check if any admin exists yet; first account or configured admin email always allowed
    const [{ cnt: adminCnt }] = await db
      .select({ cnt: count() })
      .from(users)
      .where(eq(users.role, 'admin'));

    const grantAdmin = shouldBeAdmin || adminCnt === 0;
    if (!settings.registrationOpen && !grantAdmin) {
      throw new Error('New account registrations are currently paused by the administrator.');
    }

    const emailLocal = email.split('@')[0] || 'member';
    const fallbackName =
      emailLocal
        .replace(/[._-]+/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase())
        .slice(0, 60) || 'Pulse Member';
    const baseHandle =
      emailLocal
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
        .slice(0, 14) || 'pulse';
    const suffix = crypto.randomBytes(2).toString('hex');
    const uid = `email:${crypto.createHash('sha256').update(email).digest('hex').slice(0, 24)}`;

    const [created] = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName: fallbackName,
        username: `${baseHandle}_${suffix}`,
        role: grantAdmin ? 'admin' : 'user',
        lastSeenAt: new Date(),
      })
      .returning();
    userRow = created;
  }

  await ensureSelfNotesConversation(userRow.id);
  return userRow;
}

export async function createAuthSession(
  userId: number,
  userAgent: string,
  ipAddress: string,
): Promise<{ token: string; expiresAt: Date }> {
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await db.insert(authSessions).values({
    userId,
    tokenHash,
    userAgent: userAgent.slice(0, 240),
    ipAddress: ipAddress.slice(0, 64),
    expiresAt,
  });

  return { token, expiresAt };
}

export async function resolveSessionByToken(
  rawToken: string,
): Promise<typeof users.$inferSelect | null> {
  if (!rawToken || rawToken.length < 16) return null;
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();

  const rows = await db
    .select({
      sessionId: authSessions.id,
      user: users,
    })
    .from(authSessions)
    .innerJoin(users, eq(authSessions.userId, users.id))
    .where(
      and(
        eq(authSessions.tokenHash, tokenHash),
        isNull(authSessions.revokedAt),
        gt(authSessions.expiresAt, now),
      ),
    )
    .limit(1);

  if (rows.length === 0) return null;
  if (rows[0].user.isSuspended) return null;

  // Touch lastUsedAt asynchronously (non-blocking)
  db.update(authSessions)
    .set({ lastUsedAt: now })
    .where(eq(authSessions.id, rows[0].sessionId))
    .catch(() => {});

  return rows[0].user;
}

export async function revokeSessionByToken(rawToken: string): Promise<void> {
  if (!rawToken) return;
  const tokenHash = hashSessionToken(rawToken);
  await db
    .update(authSessions)
    .set({ revokedAt: new Date() })
    .where(eq(authSessions.tokenHash, tokenHash));
}

export async function revokeAllUserSessions(userId: number): Promise<void> {
  await db
    .update(authSessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(authSessions.userId, userId), isNull(authSessions.revokedAt)));
}

export async function purgeExpiredOtpAndSessions(): Promise<void> {
  const now = new Date();
  await db.delete(emailOtpCodes).where(lt(emailOtpCodes.expiresAt, now));
  await db.delete(authSessions).where(lt(authSessions.expiresAt, now));
}

// ---- Exact Username Lookup (for QR Scan & @username Direct Search) ----
export async function findUserByUsername(
  rawHandle: string,
  excludeUserId: number,
  onlineUserIds?: Set<number>,
): Promise<UserProfile | null> {
  const clean = rawHandle.trim().replace(/^@/, '').toLowerCase();
  if (!clean) return null;

  const rows = await db
    .select()
    .from(users)
    .where(
      and(
        sql`lower(${users.username}) = ${clean}`,
        eq(users.isSuspended, false),
        ne(users.id, excludeUserId),
      ),
    )
    .limit(1);

  if (rows.length === 0) return null;
  return mapUserRow(rows[0], onlineUserIds, false);
}

// ---- System & SMTP Settings ----
export async function getSystemSettingsRow(): Promise<typeof systemSettings.$inferSelect> {
  const existing = await db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.id, 1))
    .limit(1);

  if (existing.length > 0) return existing[0];

  const [created] = await db
    .insert(systemSettings)
    .values({
      id: 1,
      appName: 'Pulse',
      appDomain: 'pulse.xperiserv.in',
      registrationOpen: true,
      maintenanceNotice: '',
      maxUploadMb: 25,
      smtpProvider: 'zoho_in',
      smtpHost: 'smtp.zoho.in',
      smtpPort: 465,
      smtpSecure: true,
      smtpUser: '',
      smtpFromName: 'Pulse Messenger',
      smtpFromEmail: '',
    })
    .onConflictDoNothing()
    .returning();

  if (created) return created;
  const fallback = await db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.id, 1))
    .limit(1);
  return fallback[0];
}

export async function getResolvedSmtpConfig(): Promise<{
  settings: typeof systemSettings.$inferSelect;
  smtp: ResolvedSmtpConfig;
}> {
  const settings = await getSystemSettingsRow();
  const smtp = resolveSmtpFromSettingsAndEnv(settings);
  return { settings, smtp };
}

export function mapSystemSettingsDTO(
  row: typeof systemSettings.$inferSelect,
): SystemSettingsDTO {
  const smtp = resolveSmtpFromSettingsAndEnv(row);
  return {
    appName: row.appName,
    appDomain: row.appDomain,
    registrationOpen: row.registrationOpen,
    maintenanceNotice: row.maintenanceNotice,
    maxUploadMb: row.maxUploadMb,
    smtpProvider: (row.smtpProvider as SmtpProviderPreset) || 'zoho_in',
    smtpHost: row.smtpHost,
    smtpPort: row.smtpPort,
    smtpSecure: row.smtpSecure,
    smtpUser: row.smtpUser,
    smtpPasswordConfigured: smtp.configured,
    smtpSource: smtp.source,
    smtpFromName: row.smtpFromName,
    smtpFromEmail: row.smtpFromEmail,
    updatedAt: toIso(row.updatedAt),
  };
}

export async function recordAdminAudit(input: {
  adminId: number;
  action: string;
  targetType?: string;
  targetId?: string | number | null;
  summary: string;
}): Promise<void> {
  await db.insert(adminAuditLogs).values({
    adminId: input.adminId,
    action: input.action,
    targetType: input.targetType ?? 'system',
    targetId: input.targetId != null ? String(input.targetId) : null,
    summary: input.summary.slice(0, 300),
  });
}

export async function updateSystemSettings(
  adminId: number,
  patch: {
    appName?: string;
    appDomain?: string;
    registrationOpen?: boolean;
    maintenanceNotice?: string;
    maxUploadMb?: number;
    smtpProvider?: SmtpProviderPreset;
    smtpHost?: string;
    smtpPort?: number;
    smtpSecure?: boolean;
    smtpUser?: string;
    smtpPass?: string; // optional plaintext update; empty string keeps existing; '__CLEAR__' clears
    smtpFromName?: string;
    smtpFromEmail?: string;
  },
): Promise<SystemSettingsDTO> {
  await getSystemSettingsRow();

  const updates: Partial<typeof systemSettings.$inferInsert> = {
    updatedBy: adminId,
    updatedAt: new Date(),
  };

  if (patch.appName !== undefined) updates.appName = patch.appName.trim() || 'Pulse';
  if (patch.appDomain !== undefined) {
    updates.appDomain = patch.appDomain
      .trim()
      .replace(/^https?:\/\//, '')
      .replace(/\/+$/, '');
  }
  if (patch.registrationOpen !== undefined) updates.registrationOpen = patch.registrationOpen;
  if (patch.maintenanceNotice !== undefined) {
    updates.maintenanceNotice = patch.maintenanceNotice.trim().slice(0, 280);
  }
  if (patch.maxUploadMb !== undefined) {
    updates.maxUploadMb = Math.min(Math.max(Math.round(patch.maxUploadMb), 1), 100);
  }
  if (patch.smtpProvider !== undefined) updates.smtpProvider = patch.smtpProvider;
  if (patch.smtpHost !== undefined) updates.smtpHost = patch.smtpHost.trim();
  if (patch.smtpPort !== undefined) updates.smtpPort = patch.smtpPort;
  if (patch.smtpSecure !== undefined) updates.smtpSecure = patch.smtpSecure;
  if (patch.smtpUser !== undefined) updates.smtpUser = patch.smtpUser.trim();
  if (patch.smtpFromName !== undefined) updates.smtpFromName = patch.smtpFromName.trim();
  if (patch.smtpFromEmail !== undefined) updates.smtpFromEmail = patch.smtpFromEmail.trim();
  if (patch.smtpPass === '__CLEAR__') {
    updates.smtpPassEnc = null;
  } else if (patch.smtpPass && patch.smtpPass.trim().length > 0) {
    updates.smtpPassEnc = encryptSecret(patch.smtpPass.trim());
  }

  const [updated] = await db
    .update(systemSettings)
    .set(updates)
    .where(eq(systemSettings.id, 1))
    .returning();

  const isSmtpEdit =
    patch.smtpHost !== undefined ||
    patch.smtpUser !== undefined ||
    patch.smtpPass !== undefined ||
    patch.smtpProvider !== undefined;

  await recordAdminAudit({
    adminId,
    action: isSmtpEdit ? 'smtp.updated' : 'settings.updated',
    targetType: 'system',
    summary: isSmtpEdit
      ? `Updated SMTP delivery (${updated.smtpHost}:${updated.smtpPort})`
      : `Updated platform settings (${updated.appDomain})`,
  });

  return mapSystemSettingsDTO(updated);
}

// ---- Admin Dashboard Overview & Entities ----
export async function getAdminOverviewStats(
  onlineUserIds: Set<number>,
): Promise<AdminOverviewStatsDTO> {
  const now = new Date();
  const [
    [totalUsersRow],
    [adminCountRow],
    [suspendedRow],
    [totalConvsRow],
    [totalGroupsRow],
    [totalChannelsRow],
    [totalMessagesRow],
    [activeStoriesRow],
    [openReportsRow],
    [mediaAggRow],
    [activeSessionsRow],
    { smtp },
  ] = await Promise.all([
    db.select({ cnt: count() }).from(users),
    db.select({ cnt: count() }).from(users).where(eq(users.role, 'admin')),
    db.select({ cnt: count() }).from(users).where(eq(users.isSuspended, true)),
    db.select({ cnt: count() }).from(conversations),
    db.select({ cnt: count() }).from(conversations).where(eq(conversations.type, 'group')),
    db.select({ cnt: count() }).from(channels),
    db.select({ cnt: count() }).from(messages),
    db.select({ cnt: count() }).from(statusStories).where(gt(statusStories.expiresAt, now)),
    db.select({ cnt: count() }).from(safetyReports).where(eq(safetyReports.status, 'open')),
    db
      .select({
        cnt: count(),
        bytes: sql<number>`coalesce(sum(${mediaAttachments.byteSize}), 0)::bigint`,
      })
      .from(mediaAttachments),
    db
      .select({ cnt: count() })
      .from(authSessions)
      .where(and(isNull(authSessions.revokedAt), gt(authSessions.expiresAt, now))),
    getResolvedSmtpConfig(),
  ]);

  return {
    totalUsers: totalUsersRow?.cnt ?? 0,
    adminCount: adminCountRow?.cnt ?? 0,
    suspendedUsers: suspendedRow?.cnt ?? 0,
    onlineUsers: onlineUserIds.size,
    totalConversations: totalConvsRow?.cnt ?? 0,
    totalGroups: totalGroupsRow?.cnt ?? 0,
    totalChannels: totalChannelsRow?.cnt ?? 0,
    totalMessages: totalMessagesRow?.cnt ?? 0,
    activeStories: activeStoriesRow?.cnt ?? 0,
    openReports: openReportsRow?.cnt ?? 0,
    totalMediaFiles: mediaAggRow?.cnt ?? 0,
    totalMediaBytes: Number(mediaAggRow?.bytes ?? 0),
    activeSessions: activeSessionsRow?.cnt ?? 0,
    smtpConfigured: smtp.configured,
    uptimeSec: Math.floor(process.uptime()),
  };
}

export async function listAdminUsers(
  search: string,
  filter: 'all' | 'admins' | 'suspended' | 'online',
  onlineUserIds: Set<number>,
): Promise<AdminUserRowDTO[]> {
  const trimmed = search.trim();
  const conditions = [];
  if (trimmed) {
    const cleanHandle = trimmed.replace(/^@/, '');
    conditions.push(
      or(
        ilike(users.displayName, `%${trimmed}%`),
        ilike(users.username, `%${cleanHandle}%`),
        ilike(users.email, `%${trimmed}%`),
        ilike(users.phone, `%${trimmed}%`),
      ),
    );
  }
  if (filter === 'admins') conditions.push(eq(users.role, 'admin'));
  if (filter === 'suspended') conditions.push(eq(users.isSuspended, true));

  const userRows = await db
    .select()
    .from(users)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(users.createdAt))
    .limit(200);

  const now = new Date();
  const [msgCounts, sessionCounts] = await Promise.all([
    db
      .select({ userId: messages.senderId, cnt: count() })
      .from(messages)
      .groupBy(messages.senderId),
    db
      .select({ userId: authSessions.userId, cnt: count() })
      .from(authSessions)
      .where(and(isNull(authSessions.revokedAt), gt(authSessions.expiresAt, now)))
      .groupBy(authSessions.userId),
  ]);

  const msgMap = new Map(msgCounts.map((r) => [r.userId, r.cnt]));
  const sessMap = new Map(sessionCounts.map((r) => [r.userId, r.cnt]));

  const mapped: AdminUserRowDTO[] = userRows.map((row) => ({
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    username: row.username ?? null,
    phone: row.phone ?? null,
    avatarUrl: row.avatarUrl ?? null,
    role: row.role === 'admin' ? 'admin' : 'user',
    isSuspended: row.isSuspended,
    onboarded: row.onboarded,
    online: onlineUserIds.has(row.id),
    twoStepEnabled: row.twoStepEnabled,
    lastSeenAt: toIso(row.lastSeenAt),
    createdAt: toIso(row.createdAt),
    messageCount: msgMap.get(row.id) ?? 0,
    activeSessionCount: sessMap.get(row.id) ?? 0,
  }));

  if (filter === 'online') {
    return mapped.filter((u) => u.online);
  }
  return mapped;
}

export async function adminUpdateUser(
  adminId: number,
  targetUserId: number,
  patch: { role?: 'admin' | 'user'; isSuspended?: boolean },
): Promise<typeof users.$inferSelect> {
  if (adminId === targetUserId) {
    if (patch.role === 'user') {
      throw new Error('You cannot remove your own admin role.');
    }
    if (patch.isSuspended === true) {
      throw new Error('You cannot suspend your own account.');
    }
  }

  const existing = await db.select().from(users).where(eq(users.id, targetUserId)).limit(1);
  if (existing.length === 0) throw new Error('User not found.');

  const updates: Partial<typeof users.$inferInsert> = { updatedAt: new Date() };
  if (patch.role !== undefined) updates.role = patch.role;
  if (patch.isSuspended !== undefined) updates.isSuspended = patch.isSuspended;

  const [updated] = await db
    .update(users)
    .set(updates)
    .where(eq(users.id, targetUserId))
    .returning();

  if (patch.isSuspended === true) {
    await revokeAllUserSessions(targetUserId);
  }

  const summaryParts: string[] = [];
  if (patch.role !== undefined) summaryParts.push(`role -> ${patch.role}`);
  if (patch.isSuspended !== undefined) {
    summaryParts.push(patch.isSuspended ? 'suspended account' : 'reactivated account');
  }

  await recordAdminAudit({
    adminId,
    action: patch.isSuspended !== undefined ? 'user.status_changed' : 'user.role_changed',
    targetType: 'user',
    targetId: targetUserId,
    summary: `${updated.email}: ${summaryParts.join(', ')}`,
  });

  return updated;
}

export async function adminDeleteUser(adminId: number, targetUserId: number): Promise<void> {
  if (adminId === targetUserId) {
    throw new Error('You cannot delete your own admin account.');
  }
  const existing = await db.select().from(users).where(eq(users.id, targetUserId)).limit(1);
  if (existing.length === 0) throw new Error('User not found.');

  await db.delete(users).where(eq(users.id, targetUserId));
  await recordAdminAudit({
    adminId,
    action: 'user.deleted',
    targetType: 'user',
    targetId: targetUserId,
    summary: `Deleted user account ${existing[0].email}`,
  });
}

export async function listAdminSafetyReports(
  statusFilter: 'all' | 'open' | 'resolved' | 'dismissed',
): Promise<AdminSafetyReportDTO[]> {
  const reportRows = await db
    .select()
    .from(safetyReports)
    .where(statusFilter !== 'all' ? eq(safetyReports.status, statusFilter) : undefined)
    .orderBy(desc(safetyReports.createdAt))
    .limit(100);

  if (reportRows.length === 0) return [];

  const userRows = await db.select().from(users);
  const userMap = new Map(userRows.map((u) => [u.id, u]));

  return reportRows.map((r) => {
    const reporter = userMap.get(r.reporterId);
    const target = r.targetUserId !== null ? userMap.get(r.targetUserId) : undefined;
    return {
      id: r.id,
      reporterId: r.reporterId,
      reporterName: reporter?.displayName ?? 'Unknown',
      reporterEmail: reporter?.email ?? '',
      targetUserId: r.targetUserId,
      targetName: target?.displayName ?? 'Unknown',
      targetEmail: target?.email ?? '',
      targetSuspended: target?.isSuspended ?? false,
      conversationId: r.conversationId ?? null,
      messageId: r.messageId ?? null,
      reason: r.reason as SafetyReportReason,
      details: r.details,
      status: (r.status as 'open' | 'resolved' | 'dismissed') || 'open',
      createdAt: toIso(r.createdAt),
    };
  });
}

export async function adminUpdateSafetyReport(
  adminId: number,
  reportId: number,
  status: 'open' | 'resolved' | 'dismissed',
  suspendTarget?: boolean,
): Promise<{ targetUserId: number | null }> {
  const existing = await db
    .select()
    .from(safetyReports)
    .where(eq(safetyReports.id, reportId))
    .limit(1);
  if (existing.length === 0) throw new Error('Safety report not found.');

  await db.update(safetyReports).set({ status }).where(eq(safetyReports.id, reportId));

  let suspendedTargetId: number | null = null;
  const targetUserId = existing[0].targetUserId;
  if (suspendTarget && targetUserId !== null && targetUserId !== adminId) {
    await adminUpdateUser(adminId, targetUserId, { isSuspended: true });
    suspendedTargetId = targetUserId;
  }

  await recordAdminAudit({
    adminId,
    action: 'report.updated',
    targetType: 'safety_report',
    targetId: reportId,
    summary: `Marked safety report #${reportId} as ${status}${suspendTarget ? ' and suspended user' : ''}`,
  });

  return { targetUserId: suspendedTargetId };
}

export async function listAdminContentGroups(): Promise<AdminContentGroupDTO[]> {
  const [groupRows, channelRows, userRows, memberCounts, subCounts] = await Promise.all([
    db
      .select()
      .from(conversations)
      .where(eq(conversations.type, 'group'))
      .orderBy(desc(conversations.createdAt))
      .limit(100),
    db.select().from(channels).orderBy(desc(channels.createdAt)).limit(100),
    db.select({ id: users.id, displayName: users.displayName }).from(users),
    db
      .select({ convId: conversationMembers.conversationId, cnt: count() })
      .from(conversationMembers)
      .groupBy(conversationMembers.conversationId),
    db
      .select({ chanId: channelSubscribers.channelId, cnt: count() })
      .from(channelSubscribers)
      .groupBy(channelSubscribers.channelId),
  ]);

  const userMap = new Map(userRows.map((u) => [u.id, u.displayName]));
  const memberMap = new Map(memberCounts.map((m) => [m.convId, m.cnt]));
  const subMap = new Map(subCounts.map((s) => [s.chanId, s.cnt]));

  const items: AdminContentGroupDTO[] = [
    ...groupRows.map((g) => ({
      id: g.id,
      type: 'group' as const,
      name: g.title || 'Untitled Group',
      handle: null,
      description: g.description,
      memberCount: memberMap.get(g.id) ?? 0,
      creatorName: userMap.get(g.createdBy) ?? 'Unknown',
      createdAt: toIso(g.createdAt),
    })),
    ...channelRows.map((c) => ({
      id: c.id,
      type: 'channel' as const,
      name: c.name,
      handle: `@${c.handle}`,
      description: c.description,
      memberCount: subMap.get(c.id) ?? 0,
      creatorName: userMap.get(c.createdBy) ?? 'Unknown',
      createdAt: toIso(c.createdAt),
    })),
  ];

  items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return items;
}

export async function adminDeleteContentGroup(
  adminId: number,
  type: 'group' | 'channel',
  id: number,
): Promise<void> {
  if (type === 'group') {
    const existing = await db
      .select({ id: conversations.id, title: conversations.title })
      .from(conversations)
      .where(and(eq(conversations.id, id), eq(conversations.type, 'group')))
      .limit(1);
    if (existing.length === 0) throw new Error('Group not found.');
    await db.delete(conversations).where(eq(conversations.id, id));
    await recordAdminAudit({
      adminId,
      action: 'content.group_deleted',
      targetType: 'group',
      targetId: id,
      summary: `Removed group "${existing[0].title || id}"`,
    });
  } else {
    const existing = await db
      .select({ id: channels.id, name: channels.name })
      .from(channels)
      .where(eq(channels.id, id))
      .limit(1);
    if (existing.length === 0) throw new Error('Channel not found.');
    await db.delete(channels).where(eq(channels.id, id));
    await recordAdminAudit({
      adminId,
      action: 'content.channel_deleted',
      targetType: 'channel',
      targetId: id,
      summary: `Removed channel "${existing[0].name}"`,
    });
  }
}

export async function listAdminAuditLogs(limit = 60): Promise<AdminAuditLogDTO[]> {
  const rows = await db
    .select({
      log: adminAuditLogs,
      adminName: users.displayName,
      adminEmail: users.email,
    })
    .from(adminAuditLogs)
    .leftJoin(users, eq(adminAuditLogs.adminId, users.id))
    .orderBy(desc(adminAuditLogs.createdAt))
    .limit(Math.min(Math.max(limit, 1), 200));

  return rows.map((r) => ({
    id: r.log.id,
    adminName: r.adminName ?? 'System',
    adminEmail: r.adminEmail ?? '',
    action: r.log.action,
    targetType: r.log.targetType,
    targetId: r.log.targetId ?? null,
    summary: r.log.summary,
    createdAt: toIso(r.log.createdAt),
  }));
}
