import crypto from 'node:crypto';
import { and, count, desc, eq, gt, ilike, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  adminAuditLogs,
  authSessions,
  callParticipants,
  calls,
  channels,
  channelSubscribers,
  conversationMembers,
  conversations,
  emailOtpCodes,
  mediaAttachments,
  messages,
  safetyReports,
  statusStories,
  systemAnnouncements,
  systemSettings,
  users,
} from './schema.ts';
import { ensureSelfNotesConversation, mapUserRow } from './queries.ts';
import {
  encryptSecret,
  resolveSmtpFromSettingsAndEnv,
  type ResolvedSmtpConfig,
} from '../lib/mailer.ts';
import {
  getCachedIntegrations,
  invalidateIntegrationsCache,
  resolveIntegrationsFromSettingsAndEnv,
  sanitizeMeteredDomain,
  sanitizePublicHttpsOrigin,
  sanitizeTurnUrls,
} from '../lib/adminIntegrations.ts';
import { normalizeCloudflareRealtimePolicy } from '../lib/cloudflareRealtimeServer.ts';
import type {
  AdminActiveCallDTO,
  AdminAuditLogDTO,
  AdminContentGroupDTO,
  AdminOverviewStatsDTO,
  AdminSafetyReportDTO,
  AdminUserRowDTO,
  AnnouncementLevel,
  CloudflareRealtimePolicy,
  PublicAppConfigDTO,
  SafetyReportReason,
  SafetyReportSeverity,
  SmtpProviderPreset,
  SystemAnnouncementDTO,
  SystemSettingsDTO,
  TargetPlatform,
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
      appDomain: 'pulse.allienticlab.in',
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

export function sanitizeHttpUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('Download URL must use http:// or https://');
    }
    return parsed.toString().slice(0, 500);
  } catch {
    throw new Error('Download URL must be a valid http:// or https:// address.');
  }
}

export async function getEffectiveIntegrationsEnv(): Promise<Record<string, string | undefined>> {
  const { effectiveEnv } = await getCachedIntegrations(() => getSystemSettingsRow());
  return effectiveEnv;
}

export function mapSystemSettingsDTO(
  row: typeof systemSettings.$inferSelect,
): SystemSettingsDTO {
  const smtp = resolveSmtpFromSettingsAndEnv(row);
  const { summary: integrations } = resolveIntegrationsFromSettingsAndEnv(row);
  return {
    appName: row.appName,
    appDomain: row.appDomain,
    registrationOpen: row.registrationOpen,
    maintenanceMode: row.maintenanceMode,
    maintenanceNotice: row.maintenanceNotice,
    callsEnabled: row.callsEnabled,
    groupsEnabled: row.groupsEnabled,
    storiesEnabled: row.storiesEnabled,
    channelsEnabled: row.channelsEnabled,
    mediaUploadsEnabled: row.mediaUploadsEnabled,
    maxUploadMb: row.maxUploadMb,
    androidMinVersion: row.androidMinVersion,
    androidDownloadUrl: row.androidDownloadUrl,
    webPushEnabled: row.webPushEnabled,
    vapidConfigured: Boolean(
      (process.env['VAPID_PUBLIC_KEY']?.trim() && process.env['VAPID_PRIVATE_KEY']?.trim()) ||
        (row.vapidPublicKey?.trim() && row.vapidPrivateKeyEnc?.trim()),
    ),
    smtpProvider: (row.smtpProvider as SmtpProviderPreset) || 'zoho_in',
    smtpHost: row.smtpHost,
    smtpPort: row.smtpPort,
    smtpSecure: row.smtpSecure,
    smtpUser: row.smtpUser,
    smtpPasswordConfigured: smtp.configured,
    smtpSource: smtp.source,
    smtpFromName: row.smtpFromName,
    smtpFromEmail: row.smtpFromEmail,
    cfRealtimeAppId: integrations.cfRealtimeAppId,
    cfRealtimeTokenConfigured: integrations.cfRealtimeTokenConfigured,
    cfRealtimeMode: integrations.cfRealtimeMode,
    cfRealtimeSource: integrations.cfRealtimeSource,
    cfTurnKeyId: integrations.cfTurnKeyId,
    cfTurnTokenConfigured: integrations.cfTurnTokenConfigured,
    cfTurnSource: integrations.cfTurnSource,
    meteredDomain: integrations.meteredDomain,
    meteredApiKeyConfigured: integrations.meteredApiKeyConfigured,
    meteredSource: integrations.meteredSource,
    turnUrls: integrations.turnUrls,
    turnUsername: integrations.turnUsername,
    turnSecretConfigured: integrations.turnSecretConfigured,
    turnCredentialConfigured: integrations.turnCredentialConfigured,
    customTurnSource: integrations.customTurnSource,
    cdnBaseUrl: integrations.cdnBaseUrl,
    cdnSource: integrations.cdnSource,
    updatedAt: toIso(row.updatedAt),
  };
}

export async function listSystemAnnouncements(onlyActive = false): Promise<SystemAnnouncementDTO[]> {
  const rows = await db
    .select({
      ann: systemAnnouncements,
      authorName: users.displayName,
    })
    .from(systemAnnouncements)
    .leftJoin(users, eq(systemAnnouncements.createdBy, users.id))
    .where(onlyActive ? eq(systemAnnouncements.active, true) : undefined)
    .orderBy(desc(systemAnnouncements.createdAt))
    .limit(50);

  return rows.map((r) => ({
    id: r.ann.id,
    title: r.ann.title,
    body: r.ann.body,
    level: (r.ann.level as AnnouncementLevel) || 'info',
    targetPlatform: (r.ann.targetPlatform as TargetPlatform) || 'all',
    active: r.ann.active,
    createdByName: r.authorName ?? 'Administrator',
    createdAt: toIso(r.ann.createdAt),
  }));
}

export async function getPublicAppConfig(): Promise<PublicAppConfigDTO> {
  const [settings, activeAnnouncements] = await Promise.all([
    getSystemSettingsRow(),
    listSystemAnnouncements(true),
  ]);
  return {
    appName: settings.appName,
    appDomain: settings.appDomain,
    registrationOpen: settings.registrationOpen,
    maintenanceMode: settings.maintenanceMode,
    maintenanceNotice: settings.maintenanceNotice,
    callsEnabled: settings.callsEnabled,
    groupsEnabled: settings.groupsEnabled,
    storiesEnabled: settings.storiesEnabled,
    channelsEnabled: settings.channelsEnabled,
    mediaUploadsEnabled: settings.mediaUploadsEnabled,
    maxUploadMb: settings.maxUploadMb,
    androidMinVersion: settings.androidMinVersion,
    androidDownloadUrl: settings.androidDownloadUrl,
    webPushEnabled: settings.webPushEnabled,
    announcements: activeAnnouncements,
  };
}

export async function createSystemAnnouncement(
  adminId: number,
  input: {
    title: string;
    body: string;
    level?: AnnouncementLevel;
    targetPlatform?: TargetPlatform;
  },
): Promise<SystemAnnouncementDTO> {
  const title = input.title.trim().slice(0, 120);
  const body = input.body.trim().slice(0, 500);
  if (!title || !body) {
    throw new Error('Announcement title and message body are required.');
  }
  const level: AnnouncementLevel =
    input.level === 'warning' || input.level === 'critical' ? input.level : 'info';
  const targetPlatform: TargetPlatform =
    input.targetPlatform === 'web' || input.targetPlatform === 'android'
      ? input.targetPlatform
      : 'all';

  const [created] = await db
    .insert(systemAnnouncements)
    .values({
      title,
      body,
      level,
      targetPlatform,
      active: true,
      createdBy: adminId,
    })
    .returning();

  await recordAdminAudit({
    adminId,
    action: 'announcement.created',
    targetType: 'announcement',
    targetId: created.id,
    summary: `Published ${level} announcement "${title}" (${targetPlatform})`,
  });

  const [author] = await db
    .select({ displayName: users.displayName })
    .from(users)
    .where(eq(users.id, adminId))
    .limit(1);

  return {
    id: created.id,
    title: created.title,
    body: created.body,
    level: created.level as AnnouncementLevel,
    targetPlatform: created.targetPlatform as TargetPlatform,
    active: created.active,
    createdByName: author?.displayName ?? 'Administrator',
    createdAt: toIso(created.createdAt),
  };
}

export async function toggleSystemAnnouncement(
  adminId: number,
  announcementId: number,
  active: boolean,
): Promise<void> {
  const [updated] = await db
    .update(systemAnnouncements)
    .set({ active })
    .where(eq(systemAnnouncements.id, announcementId))
    .returning();
  if (!updated) throw new Error('Announcement not found.');

  await recordAdminAudit({
    adminId,
    action: 'announcement.toggled',
    targetType: 'announcement',
    targetId: announcementId,
    summary: `${active ? 'Activated' : 'Paused'} announcement "${updated.title}"`,
  });
}

export async function deleteSystemAnnouncement(
  adminId: number,
  announcementId: number,
): Promise<void> {
  const [deleted] = await db
    .delete(systemAnnouncements)
    .where(eq(systemAnnouncements.id, announcementId))
    .returning();
  if (!deleted) throw new Error('Announcement not found.');

  await recordAdminAudit({
    adminId,
    action: 'announcement.deleted',
    targetType: 'announcement',
    targetId: announcementId,
    summary: `Deleted announcement "${deleted.title}"`,
  });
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
    maintenanceMode?: boolean;
    maintenanceNotice?: string;
    callsEnabled?: boolean;
    groupsEnabled?: boolean;
    storiesEnabled?: boolean;
    channelsEnabled?: boolean;
    mediaUploadsEnabled?: boolean;
    maxUploadMb?: number;
    androidMinVersion?: string;
    androidDownloadUrl?: string;
    webPushEnabled?: boolean;
    smtpProvider?: SmtpProviderPreset;
    smtpHost?: string;
    smtpPort?: number;
    smtpSecure?: boolean;
    smtpUser?: string;
    smtpPass?: string; // optional plaintext update; empty string keeps existing; '__CLEAR__' clears
    smtpFromName?: string;
    smtpFromEmail?: string;
    cfRealtimeAppId?: string;
    cfRealtimeAppToken?: string; // empty string keeps existing; '__CLEAR__' clears
    cfRealtimeMode?: CloudflareRealtimePolicy;
    cfTurnKeyId?: string;
    cfTurnApiToken?: string;
    meteredDomain?: string;
    meteredApiKey?: string;
    turnUrls?: string;
    turnSecret?: string;
    turnUsername?: string;
    turnCredential?: string;
    cdnBaseUrl?: string;
  },
): Promise<SystemSettingsDTO> {
  await getSystemSettingsRow();

  const updates: Partial<typeof systemSettings.$inferInsert> = {
    updatedBy: adminId,
    updatedAt: new Date(),
  };

  if (patch.appName !== undefined) updates.appName = patch.appName.trim().slice(0, 60) || 'Pulse';
  if (patch.appDomain !== undefined) {
    updates.appDomain = patch.appDomain
      .trim()
      .replace(/^https?:\/\//, '')
      .replace(/\/+$/, '')
      .slice(0, 120);
  }
  if (patch.registrationOpen !== undefined) updates.registrationOpen = patch.registrationOpen;
  if (patch.maintenanceMode !== undefined) updates.maintenanceMode = patch.maintenanceMode;
  if (patch.maintenanceNotice !== undefined) {
    updates.maintenanceNotice = patch.maintenanceNotice.trim().slice(0, 280);
  }
  if (patch.callsEnabled !== undefined) updates.callsEnabled = patch.callsEnabled;
  if (patch.groupsEnabled !== undefined) updates.groupsEnabled = patch.groupsEnabled;
  if (patch.storiesEnabled !== undefined) updates.storiesEnabled = patch.storiesEnabled;
  if (patch.channelsEnabled !== undefined) updates.channelsEnabled = patch.channelsEnabled;
  if (patch.mediaUploadsEnabled !== undefined) updates.mediaUploadsEnabled = patch.mediaUploadsEnabled;
  if (patch.maxUploadMb !== undefined) {
    updates.maxUploadMb = Math.min(Math.max(Math.round(patch.maxUploadMb), 1), 100);
  }
  if (patch.androidMinVersion !== undefined) {
    updates.androidMinVersion = patch.androidMinVersion.trim().slice(0, 32) || '1.0.0';
  }
  if (patch.androidDownloadUrl !== undefined) {
    updates.androidDownloadUrl = sanitizeHttpUrl(patch.androidDownloadUrl);
  }
  if (patch.webPushEnabled !== undefined) updates.webPushEnabled = patch.webPushEnabled;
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

  // External API Integrations (strictly validated; secrets encrypted at rest with AES-256-GCM)
  const touchedIntegrations: string[] = [];
  if (patch.cfRealtimeAppId !== undefined) {
    updates.cfRealtimeAppId = patch.cfRealtimeAppId.trim().slice(0, 128);
    touchedIntegrations.push('Cloudflare Realtime SFU');
  }
  if (patch.cfRealtimeMode !== undefined) {
    updates.cfRealtimeMode = normalizeCloudflareRealtimePolicy(patch.cfRealtimeMode);
    if (!touchedIntegrations.includes('Cloudflare Realtime SFU')) {
      touchedIntegrations.push('Cloudflare Realtime SFU');
    }
  }
  if (patch.cfRealtimeAppToken === '__CLEAR__') {
    updates.cfRealtimeAppTokenEnc = null;
    if (!touchedIntegrations.includes('Cloudflare Realtime SFU')) {
      touchedIntegrations.push('Cloudflare Realtime SFU');
    }
  } else if (patch.cfRealtimeAppToken && patch.cfRealtimeAppToken.trim().length > 0) {
    updates.cfRealtimeAppTokenEnc = encryptSecret(patch.cfRealtimeAppToken.trim());
    if (!touchedIntegrations.includes('Cloudflare Realtime SFU')) {
      touchedIntegrations.push('Cloudflare Realtime SFU');
    }
  }

  if (patch.cfTurnKeyId !== undefined) {
    updates.cfTurnKeyId = patch.cfTurnKeyId.trim().slice(0, 128);
    touchedIntegrations.push('Cloudflare TURN CDN');
  }
  if (patch.cfTurnApiToken === '__CLEAR__') {
    updates.cfTurnApiTokenEnc = null;
    if (!touchedIntegrations.includes('Cloudflare TURN CDN')) {
      touchedIntegrations.push('Cloudflare TURN CDN');
    }
  } else if (patch.cfTurnApiToken && patch.cfTurnApiToken.trim().length > 0) {
    updates.cfTurnApiTokenEnc = encryptSecret(patch.cfTurnApiToken.trim());
    if (!touchedIntegrations.includes('Cloudflare TURN CDN')) {
      touchedIntegrations.push('Cloudflare TURN CDN');
    }
  }

  if (patch.meteredDomain !== undefined) {
    updates.meteredDomain = sanitizeMeteredDomain(patch.meteredDomain);
    touchedIntegrations.push('Metered TURN');
  }
  if (patch.meteredApiKey === '__CLEAR__') {
    updates.meteredApiKeyEnc = null;
    if (!touchedIntegrations.includes('Metered TURN')) {
      touchedIntegrations.push('Metered TURN');
    }
  } else if (patch.meteredApiKey && patch.meteredApiKey.trim().length > 0) {
    updates.meteredApiKeyEnc = encryptSecret(patch.meteredApiKey.trim());
    if (!touchedIntegrations.includes('Metered TURN')) {
      touchedIntegrations.push('Metered TURN');
    }
  }

  if (patch.turnUrls !== undefined) {
    updates.turnUrls = sanitizeTurnUrls(patch.turnUrls);
    touchedIntegrations.push('Custom TURN');
  }
  if (patch.turnUsername !== undefined) {
    updates.turnUsername = patch.turnUsername.trim().slice(0, 160);
    if (!touchedIntegrations.includes('Custom TURN')) {
      touchedIntegrations.push('Custom TURN');
    }
  }
  if (patch.turnSecret === '__CLEAR__') {
    updates.turnSecretEnc = null;
    if (!touchedIntegrations.includes('Custom TURN')) {
      touchedIntegrations.push('Custom TURN');
    }
  } else if (patch.turnSecret && patch.turnSecret.trim().length > 0) {
    updates.turnSecretEnc = encryptSecret(patch.turnSecret.trim());
    if (!touchedIntegrations.includes('Custom TURN')) {
      touchedIntegrations.push('Custom TURN');
    }
  }
  if (patch.turnCredential === '__CLEAR__') {
    updates.turnCredentialEnc = null;
    if (!touchedIntegrations.includes('Custom TURN')) {
      touchedIntegrations.push('Custom TURN');
    }
  } else if (patch.turnCredential && patch.turnCredential.trim().length > 0) {
    updates.turnCredentialEnc = encryptSecret(patch.turnCredential.trim());
    if (!touchedIntegrations.includes('Custom TURN')) {
      touchedIntegrations.push('Custom TURN');
    }
  }

  if (patch.cdnBaseUrl !== undefined) {
    updates.cdnBaseUrl = sanitizePublicHttpsOrigin(patch.cdnBaseUrl);
    touchedIntegrations.push('Static Asset CDN');
  }

  const [updated] = await db
    .update(systemSettings)
    .set(updates)
    .where(eq(systemSettings.id, 1))
    .returning();

  // Immediately invalidate cached effective env + edge ICE cache so changes take effect with zero restart
  invalidateIntegrationsCache();

  const isIntegrationEdit = touchedIntegrations.length > 0;
  const isSmtpEdit =
    patch.smtpHost !== undefined ||
    patch.smtpUser !== undefined ||
    patch.smtpPass !== undefined ||
    patch.smtpProvider !== undefined;

  await recordAdminAudit({
    adminId,
    action: isIntegrationEdit
      ? 'integrations.updated'
      : isSmtpEdit
        ? 'smtp.updated'
        : 'settings.updated',
    targetType: 'system',
    summary: isIntegrationEdit
      ? `Updated API integrations (${touchedIntegrations.join(', ')})`
      : isSmtpEdit
        ? `Updated SMTP delivery (${updated.smtpHost}:${updated.smtpPort})`
        : `Updated platform & app controls (maintenance=${updated.maintenanceMode ? 'ON' : 'OFF'}, calls=${updated.callsEnabled ? 'ON' : 'OFF'})`,
  });

  return mapSystemSettingsDTO(updated);
}

// ---- Admin Dashboard Overview & Entities ----
export async function getAdminOverviewStats(
  onlineUserIds: Set<number>,
): Promise<AdminOverviewStatsDTO> {
  const now = new Date();
  const since24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const [
    [totalUsersRow],
    [adminCountRow],
    [verifiedUsersRow],
    [suspendedRow],
    [warnedRow],
    [totalConvsRow],
    [totalGroupsRow],
    [totalChannelsRow],
    [totalMessagesRow],
    [messages24hRow],
    [activeStoriesRow],
    [activeCallsRow],
    [openReportsRow],
    [totalReportsRow],
    [mediaAggRow],
    [activeSessionsRow],
    { settings, smtp },
  ] = await Promise.all([
    db.select({ cnt: count() }).from(users),
    db.select({ cnt: count() }).from(users).where(eq(users.role, 'admin')),
    db.select({ cnt: count() }).from(users).where(eq(users.verified, true)),
    db.select({ cnt: count() }).from(users).where(eq(users.isSuspended, true)),
    db.select({ cnt: count() }).from(users).where(gt(users.warningCount, 0)),
    db.select({ cnt: count() }).from(conversations),
    db.select({ cnt: count() }).from(conversations).where(eq(conversations.type, 'group')),
    db.select({ cnt: count() }).from(channels),
    db.select({ cnt: count() }).from(messages),
    db.select({ cnt: count() }).from(messages).where(gt(messages.createdAt, since24h)),
    db.select({ cnt: count() }).from(statusStories).where(gt(statusStories.expiresAt, now)),
    db
      .select({ cnt: count() })
      .from(calls)
      .where(inArray(calls.status, ['ringing', 'active'])),
    db
      .select({ cnt: count() })
      .from(safetyReports)
      .where(inArray(safetyReports.status, ['open', 'submitted'])),
    db.select({ cnt: count() }).from(safetyReports),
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

  const { summary: integrations } = resolveIntegrationsFromSettingsAndEnv(settings);
  const cfRealtimeConfigured =
    integrations.cfRealtimeSource !== 'unconfigured' && integrations.cfRealtimeMode !== 'off';
  const turnConfigured =
    integrations.cfTurnSource !== 'unconfigured' ||
    integrations.meteredSource !== 'unconfigured' ||
    integrations.customTurnSource !== 'unconfigured';
  const cdnConfigured = integrations.cdnSource !== 'unconfigured';

  return {
    totalUsers: totalUsersRow?.cnt ?? 0,
    adminCount: adminCountRow?.cnt ?? 0,
    verifiedUsers: verifiedUsersRow?.cnt ?? 0,
    suspendedUsers: suspendedRow?.cnt ?? 0,
    warnedUsers: warnedRow?.cnt ?? 0,
    onlineUsers: onlineUserIds.size,
    totalConversations: totalConvsRow?.cnt ?? 0,
    totalGroups: totalGroupsRow?.cnt ?? 0,
    totalChannels: totalChannelsRow?.cnt ?? 0,
    totalMessages: totalMessagesRow?.cnt ?? 0,
    messagesLast24h: messages24hRow?.cnt ?? 0,
    activeStories: activeStoriesRow?.cnt ?? 0,
    activeCalls: activeCallsRow?.cnt ?? 0,
    openReports: openReportsRow?.cnt ?? 0,
    totalReports: totalReportsRow?.cnt ?? 0,
    totalMediaFiles: mediaAggRow?.cnt ?? 0,
    totalMediaBytes: Number(mediaAggRow?.bytes ?? 0),
    activeSessions: activeSessionsRow?.cnt ?? 0,
    smtpConfigured: smtp.configured,
    cfRealtimeConfigured,
    turnConfigured,
    cdnConfigured,
    maintenanceMode: settings.maintenanceMode,
    uptimeSec: Math.floor(process.uptime()),
  };
}

export async function listAdminUsers(
  search: string,
  filter: 'all' | 'admins' | 'verified' | 'suspended' | 'online' | 'warned',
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
  if (filter === 'verified') conditions.push(eq(users.verified, true));
  if (filter === 'suspended') conditions.push(eq(users.isSuspended, true));
  if (filter === 'warned') conditions.push(gt(users.warningCount, 0));

  const userRows = await db
    .select()
    .from(users)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(users.createdAt))
    .limit(200);

  const now = new Date();
  const [msgCounts, sessionCounts, reportCounts] = await Promise.all([
    db
      .select({ userId: messages.senderId, cnt: count() })
      .from(messages)
      .groupBy(messages.senderId),
    db
      .select({ userId: authSessions.userId, cnt: count() })
      .from(authSessions)
      .where(and(isNull(authSessions.revokedAt), gt(authSessions.expiresAt, now)))
      .groupBy(authSessions.userId),
    db
      .select({ userId: safetyReports.targetUserId, cnt: count() })
      .from(safetyReports)
      .groupBy(safetyReports.targetUserId),
  ]);

  const msgMap = new Map(msgCounts.map((r) => [r.userId, r.cnt]));
  const sessMap = new Map(sessionCounts.map((r) => [r.userId, r.cnt]));
  const repMap = new Map(
    reportCounts
      .filter((r): r is { userId: number; cnt: number } => r.userId !== null)
      .map((r) => [r.userId, r.cnt]),
  );

  const mapped: AdminUserRowDTO[] = userRows.map((row) => ({
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    username: row.username ?? null,
    phone: row.phone ?? null,
    avatarUrl: row.avatarUrl ?? null,
    role: row.role === 'admin' ? 'admin' : 'user',
    verified: Boolean(row.verified),
    isSuspended: row.isSuspended,
    suspendedReason: row.suspendedReason ?? '',
    warningCount: row.warningCount ?? 0,
    lastWarningMessage: row.lastWarningMessage ?? '',
    reportCount: repMap.get(row.id) ?? 0,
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
  patch: {
    role?: 'admin' | 'user';
    verified?: boolean;
    isSuspended?: boolean;
    suspendedReason?: string;
  },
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
  if (patch.verified !== undefined) updates.verified = patch.verified;
  if (patch.isSuspended !== undefined) {
    updates.isSuspended = patch.isSuspended;
    updates.suspendedReason = patch.isSuspended
      ? (patch.suspendedReason ?? 'Suspended by administrator').trim().slice(0, 240)
      : '';
  }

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
  if (patch.verified !== undefined) {
    summaryParts.push(patch.verified ? 'verified account' : 'removed verification mark');
  }
  if (patch.isSuspended !== undefined) {
    summaryParts.push(
      patch.isSuspended
        ? `suspended account${updated.suspendedReason ? ` (${updated.suspendedReason})` : ''}`
        : 'reactivated account',
    );
  }

  const action =
    patch.isSuspended !== undefined
      ? 'user.status_changed'
      : patch.verified !== undefined && patch.role === undefined
        ? patch.verified
          ? 'user.verified'
          : 'user.unverified'
        : 'user.role_changed';

  await recordAdminAudit({
    adminId,
    action,
    targetType: 'user',
    targetId: targetUserId,
    summary: `${updated.email}: ${summaryParts.join(', ')}`,
  });

  return updated;
}

export async function adminWarnUser(
  adminId: number,
  targetUserId: number,
  message: string,
): Promise<{ user: typeof users.$inferSelect; warningMessage: string }> {
  if (adminId === targetUserId) {
    throw new Error('You cannot issue a warning to your own admin account.');
  }
  const cleanMsg = message.trim().slice(0, 400);
  if (!cleanMsg) {
    throw new Error('Warning message is required.');
  }
  const existing = await db.select().from(users).where(eq(users.id, targetUserId)).limit(1);
  if (existing.length === 0) throw new Error('User not found.');

  const nextCount = (existing[0].warningCount ?? 0) + 1;
  const [updated] = await db
    .update(users)
    .set({
      warningCount: nextCount,
      lastWarningMessage: cleanMsg,
      updatedAt: new Date(),
    })
    .where(eq(users.id, targetUserId))
    .returning();

  await recordAdminAudit({
    adminId,
    action: 'user.warned',
    targetType: 'user',
    targetId: targetUserId,
    summary: `Issued warning #${nextCount} to ${updated.email}: "${cleanMsg.slice(0, 120)}"`,
  });

  return { user: updated, warningMessage: cleanMsg };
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

export async function deleteSelfUserAccount(userId: number): Promise<{ email: string }> {
  const existing = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (existing.length === 0) throw new Error('Account not found.');

  if (existing[0].role === 'admin') {
    const otherAdmins = await db
      .select({ cnt: count() })
      .from(users)
      .where(and(eq(users.role, 'admin'), ne(users.id, userId)));
    if (Number(otherAdmins[0]?.cnt ?? 0) === 0) {
      throw new Error(
        'Cannot delete the sole system administrator account. Promote another admin first.',
      );
    }
  }

  await db.delete(users).where(eq(users.id, userId));
  return { email: existing[0].email };
}

async function hydrateSafetyReports(
  reportRows: (typeof safetyReports.$inferSelect)[],
): Promise<AdminSafetyReportDTO[]> {
  if (reportRows.length === 0) return [];

  const msgIds = reportRows
    .map((r) => r.messageId)
    .filter((id): id is number => id !== null);

  const [userRows, msgRows, targetCounts] = await Promise.all([
    db.select().from(users),
    msgIds.length > 0
      ? db
          .select({
            id: messages.id,
            body: messages.body,
            type: messages.type,
            deletedForEveryoneAt: messages.deletedForEveryoneAt,
          })
          .from(messages)
          .where(inArray(messages.id, msgIds))
      : Promise.resolve([]),
    db
      .select({ targetUserId: safetyReports.targetUserId, cnt: count() })
      .from(safetyReports)
      .groupBy(safetyReports.targetUserId),
  ]);

  const userMap = new Map(userRows.map((u) => [u.id, u]));
  const msgMap = new Map(msgRows.map((m) => [m.id, m]));
  const targetCountMap = new Map(
    targetCounts
      .filter((t): t is { targetUserId: number; cnt: number } => t.targetUserId !== null)
      .map((t) => [t.targetUserId, t.cnt]),
  );

  return reportRows.map((r) => {
    const reporter = userMap.get(r.reporterId);
    const target = r.targetUserId !== null ? userMap.get(r.targetUserId) : undefined;
    const resolver = r.resolvedBy !== null ? userMap.get(r.resolvedBy) : undefined;
    const msg = r.messageId !== null ? msgMap.get(r.messageId) : undefined;
    const normalizedStatus = r.status === 'submitted' ? 'open' : r.status;
    return {
      id: r.id,
      reporterId: r.reporterId,
      reporterName: reporter?.displayName ?? 'Unknown',
      reporterEmail: reporter?.email ?? '',
      reporterVerified: Boolean(reporter?.verified),
      targetUserId: r.targetUserId,
      targetName: target?.displayName ?? 'Unknown',
      targetEmail: target?.email ?? '',
      targetVerified: Boolean(target?.verified),
      targetSuspended: target?.isSuspended ?? false,
      targetWarningCount: target?.warningCount ?? 0,
      targetReportCount: r.targetUserId !== null ? (targetCountMap.get(r.targetUserId) ?? 1) : 0,
      conversationId: r.conversationId ?? null,
      messageId: r.messageId ?? null,
      messagePreview: msg
        ? msg.deletedForEveryoneAt
          ? 'This message was removed'
          : (msg.body || `[${msg.type}]`).slice(0, 240)
        : null,
      messageDeleted: Boolean(msg?.deletedForEveryoneAt),
      reason: r.reason as SafetyReportReason,
      severity: (r.severity as SafetyReportSeverity) || 'medium',
      details: r.details,
      status: (normalizedStatus as 'open' | 'resolved' | 'dismissed') || 'open',
      adminNotes: r.adminNotes ?? '',
      resolutionAction: r.resolutionAction ?? '',
      resolvedByName: resolver?.displayName ?? null,
      resolvedAt: r.resolvedAt ? toIso(r.resolvedAt) : null,
      createdAt: toIso(r.createdAt),
    };
  });
}

export async function getAdminSafetyReportById(
  reportId: number,
): Promise<AdminSafetyReportDTO | null> {
  const rows = await db
    .select()
    .from(safetyReports)
    .where(eq(safetyReports.id, reportId))
    .limit(1);
  if (rows.length === 0) return null;
  const hydrated = await hydrateSafetyReports(rows);
  return hydrated[0] ?? null;
}

export async function listAdminSafetyReports(
  statusFilter: 'all' | 'open' | 'resolved' | 'dismissed',
  severityFilter?: 'all' | SafetyReportSeverity,
): Promise<AdminSafetyReportDTO[]> {
  const conditions = [];
  if (statusFilter === 'open') {
    conditions.push(inArray(safetyReports.status, ['open', 'submitted']));
  } else if (statusFilter !== 'all') {
    conditions.push(eq(safetyReports.status, statusFilter));
  }
  if (severityFilter && severityFilter !== 'all') {
    conditions.push(eq(safetyReports.severity, severityFilter));
  }

  const reportRows = await db
    .select()
    .from(safetyReports)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(safetyReports.createdAt))
    .limit(150);

  return hydrateSafetyReports(reportRows);
}

export async function adminUpdateSafetyReport(
  adminId: number,
  reportId: number,
  input: {
    status?: 'open' | 'resolved' | 'dismissed';
    severity?: SafetyReportSeverity;
    adminNotes?: string;
    suspendTarget?: boolean;
    suspendReason?: string;
    warnTarget?: boolean;
    warningMessage?: string;
    deleteReportedMessage?: boolean;
  },
): Promise<{
  report: AdminSafetyReportDTO;
  suspendedTargetId: number | null;
  warnedTarget: { userId: number; message: string; warningCount: number } | null;
  deletedMessage: { messageId: number; conversationId: number } | null;
}> {
  const existing = await db
    .select()
    .from(safetyReports)
    .where(eq(safetyReports.id, reportId))
    .limit(1);
  if (existing.length === 0) throw new Error('Safety report not found.');

  const row = existing[0];
  const nextStatus = input.status ?? ((row.status === 'submitted' ? 'open' : row.status) as 'open' | 'resolved' | 'dismissed');
  const actions: string[] = [];

  let suspendedTargetId: number | null = null;
  let warnedTarget: { userId: number; message: string; warningCount: number } | null = null;
  let deletedMessage: { messageId: number; conversationId: number } | null = null;

  if (input.warnTarget && row.targetUserId !== null && row.targetUserId !== adminId) {
    const msg =
      input.warningMessage?.trim() ||
      `Official safety warning regarding report #${reportId} (${row.reason}). Repeated violations may result in suspension.`;
    const res = await adminWarnUser(adminId, row.targetUserId, msg);
    warnedTarget = {
      userId: row.targetUserId,
      message: res.warningMessage,
      warningCount: res.user.warningCount,
    };
    actions.push('warned user');
  }

  if (input.deleteReportedMessage && row.messageId !== null) {
    const [msgRow] = await db
      .select({ id: messages.id, conversationId: messages.conversationId })
      .from(messages)
      .where(eq(messages.id, row.messageId))
      .limit(1);
    if (msgRow) {
      await db
        .update(messages)
        .set({
          body: '',
          deletedForEveryoneAt: new Date(),
        })
        .where(eq(messages.id, msgRow.id));
      deletedMessage = { messageId: msgRow.id, conversationId: msgRow.conversationId };
      actions.push('deleted message');
    }
  }

  if (input.suspendTarget && row.targetUserId !== null && row.targetUserId !== adminId) {
    await adminUpdateUser(adminId, row.targetUserId, {
      isSuspended: true,
      suspendedReason:
        input.suspendReason?.trim() || `Suspended via safety report #${reportId} (${row.reason})`,
    });
    suspendedTargetId = row.targetUserId;
    actions.push('suspended user');
  }

  const updates: Partial<typeof safetyReports.$inferInsert> = {
    status: nextStatus,
  };
  if (input.severity) updates.severity = input.severity;
  if (input.adminNotes !== undefined) {
    updates.adminNotes = input.adminNotes.trim().slice(0, 1000);
  }
  if (actions.length > 0) {
    updates.resolutionAction = actions.join(', ');
  }
  if (nextStatus === 'resolved' || nextStatus === 'dismissed') {
    updates.resolvedBy = adminId;
    updates.resolvedAt = new Date();
  } else if (nextStatus === 'open') {
    updates.resolvedBy = null;
    updates.resolvedAt = null;
  }

  await db.update(safetyReports).set(updates).where(eq(safetyReports.id, reportId));

  await recordAdminAudit({
    adminId,
    action: 'report.updated',
    targetType: 'safety_report',
    targetId: reportId,
    summary: `Report #${reportId} -> ${nextStatus}${actions.length > 0 ? ` (${actions.join(', ')})` : ''}`,
  });

  const hydrated = await getAdminSafetyReportById(reportId);
  if (!hydrated) throw new Error('Safety report not found after update.');

  return {
    report: hydrated,
    suspendedTargetId,
    warnedTarget,
    deletedMessage,
  };
}

export async function listAdminActiveCalls(): Promise<AdminActiveCallDTO[]> {
  const activeCallRows = await db
    .select()
    .from(calls)
    .where(inArray(calls.status, ['ringing', 'active']))
    .orderBy(desc(calls.startedAt))
    .limit(50);

  if (activeCallRows.length === 0) return [];

  const convIds = Array.from(new Set(activeCallRows.map((c) => c.conversationId)));
  const initIds = Array.from(new Set(activeCallRows.map((c) => c.initiatorId)));
  const callIds = activeCallRows.map((c) => c.id);

  const [convRows, userRows, partCounts] = await Promise.all([
    db
      .select({ id: conversations.id, title: conversations.title, type: conversations.type })
      .from(conversations)
      .where(inArray(conversations.id, convIds)),
    db
      .select({ id: users.id, displayName: users.displayName })
      .from(users)
      .where(inArray(users.id, initIds)),
    db
      .select({ callId: callParticipants.callId, cnt: count() })
      .from(callParticipants)
      .where(and(inArray(callParticipants.callId, callIds), isNull(callParticipants.leftAt)))
      .groupBy(callParticipants.callId),
  ]);

  const convMap = new Map(convRows.map((c) => [c.id, c]));
  const userMap = new Map(userRows.map((u) => [u.id, u.displayName]));
  const partMap = new Map(partCounts.map((p) => [p.callId, p.cnt]));

  return activeCallRows.map((c) => {
    const conv = convMap.get(c.conversationId);
    return {
      id: c.id,
      conversationId: c.conversationId,
      conversationTitle:
        conv?.title || (conv?.type === 'group' ? `Group #${c.conversationId}` : `Direct Chat #${c.conversationId}`),
      kind: c.kind === 'video' ? 'video' : 'voice',
      status: c.status === 'active' ? 'active' : 'ringing',
      initiatorName: userMap.get(c.initiatorId) ?? 'Unknown',
      participantCount: partMap.get(c.id) ?? 1,
      startedAt: toIso(c.startedAt),
    };
  });
}

export async function adminForceEndCall(
  adminId: number,
  callId: number,
): Promise<{ callId: number; conversationId: number }> {
  const [existing] = await db.select().from(calls).where(eq(calls.id, callId)).limit(1);
  if (!existing) throw new Error('Call not found.');

  const now = new Date();
  await db
    .update(calls)
    .set({ status: 'ended', endedAt: now })
    .where(eq(calls.id, callId));
  await db
    .update(callParticipants)
    .set({ leftAt: now })
    .where(and(eq(callParticipants.callId, callId), isNull(callParticipants.leftAt)));

  await recordAdminAudit({
    adminId,
    action: 'call.force_ended',
    targetType: 'call',
    targetId: callId,
    summary: `Force-ended ${existing.kind} call #${callId} in conversation #${existing.conversationId}`,
  });

  return { callId, conversationId: existing.conversationId };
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
