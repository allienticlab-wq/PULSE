import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server as SocketIOServer } from 'socket.io';
import { z } from 'zod';
import { CallRoomAuthCache } from './src/lib/callSignalingCache.ts';
import {
  addCloudflareSfuTracks,
  closeCloudflareSfuTracks,
  CloudflareSessionRegistry,
  createCloudflareSfuSession,
  getCloudflareRealtimeConfig,
  isValidCloudflareSessionId,
  normalizeCloudflareRealtimePolicy,
  renegotiateCloudflareSfuSession,
  resolveCallTransportConfig,
} from './src/lib/cloudflareRealtimeServer.ts';
import { resolveIceServersConfig } from './src/lib/iceConfig.ts';
import { testIntegrationConnection } from './src/lib/adminIntegrations.ts';
import { sanitizePushEndpoint } from './src/lib/webPush.ts';
import {
  countPushSubscriptionsForUser,
  deletePushSubscription,
  deletePushSubscriptionById,
  dispatchCallDismissPushNotifications,
  dispatchCallPushNotifications,
  dispatchMessagePushNotifications,
  getOrEnsureVapidConfig,
  listPushSubscriptionsForUser,
  sendTestPushToUser,
  upsertPushSubscription,
} from './src/db/pushQueries.ts';
import { WALLPAPER_IDS } from './src/lib/wallpapers.ts';
import {
  clearSessionCookie,
  extractSessionToken,
  parseCookieHeader,
  requireAdmin,
  requireAuth,
  SESSION_COOKIE_NAME,
  setSessionCookie,
  type AuthRequest,
} from './src/middleware/auth.ts';
import {
  adminDeleteContentGroup,
  adminDeleteUser,
  adminForceEndCall,
  adminUpdateSafetyReport,
  adminUpdateUser,
  adminWarnUser,
  createAuthSession,
  createEmailOtp,
  createSystemAnnouncement,
  deleteSelfUserAccount,
  deleteSystemAnnouncement,
  findUserByUsername,
  getAdminOverviewStats,
  getAdminSafetyReportById,
  getEffectiveIntegrationsEnv,
  getPublicAppConfig,
  getResolvedSmtpConfig,
  getSystemSettingsRow,
  listAdminActiveCalls,
  listAdminAuditLogs,
  listAdminContentGroups,
  listAdminSafetyReports,
  listAdminUsers,
  listSystemAnnouncements,
  mapSystemSettingsDTO,
  purgeExpiredOtpAndSessions,
  recordAdminAudit,
  resolveSessionByToken,
  revokeAllUserSessions,
  revokeSessionByToken,
  toggleSystemAnnouncement,
  updateSystemSettings,
  upsertUserByEmail,
  verifyEmailOtp,
} from './src/db/adminQueries.ts';
import { sendOtpEmail, sendTestSmtpEmail } from './src/lib/mailer.ts';
import {
  renderAccountDeletionHtml,
  renderPrivacyPolicyHtml,
  renderTermsHtml,
} from './src/lib/legalPages.ts';
import {
  createLinkedDevice,
  createMessage,
  deleteMessageForEveryone,
  deleteMessageForMe,
  editMessage,
  getConversationMemberIds,
  getMessagesForConversation,
  getOrCreateDmConversation,
  getUserByUid,
  getUserConversationIds,
  isConversationMember,
  listConversationsForUser,
  listLinkedDevices,
  listStarredMessagesForUser,
  mapUserRow,
  markConversationRead,
  markPendingMessagesDeliveredForUser,
  revokeLinkedDevice,
  searchDirectoryUsers,
  searchMessagesForUser,
  togglePinMessage,
  toggleReaction,
  toggleStarMessage,
  touchUserLastSeen,
  updateMemberPreferences,
  updateUserProfile,
  upsertUserFromAuth,
} from './src/db/queries.ts';
import {
  completeResumableUpload,
  getAuthorizedMediaStream,
  getUploadStatus,
  initResumableUpload,
  writeUploadChunk,
} from './src/db/mediaStore.ts';
import {
  addGroupMembers,
  createCommunity,
  createGroupConversation,
  createPollMessage,
  getActiveInviteLink,
  joinCommunityGroup,
  joinGroupByInviteCode,
  listCommunitiesForUser,
  removeGroupMember,
  rotateInviteLink,
  togglePollVote,
  updateGroupDetails,
  updateGroupMemberRole,
} from './src/db/phase2Queries.ts';
import {
  declineCall,
  expireStaleCalls,
  getCallByIdForUser,
  handleUserDisconnectFromCalls,
  isCallParticipantAuthorized,
  joinCall,
  leaveOrEndCall,
  listActiveCallsForUser,
  listCallHistoryForUser,
  startCall,
  updateCallParticipantMedia,
} from './src/db/callQueries.ts';
import {
  createChannel,
  createChannelPost,
  createStatusStory,
  deleteChannel,
  deleteChannelPost,
  deleteStatusStory,
  followChannel,
  getStatusStoryViewers,
  listActiveStatusFeed,
  listChannelPosts,
  listChannelsForUser,
  markStatusStoryViewed,
  purgeExpiredStatusStories,
  setChannelMute,
  toggleChannelPostReaction,
  unfollowChannel,
} from './src/db/phase5Queries.ts';
import {
  blockUser,
  createSafetyReport,
  deleteEncryptedBackups,
  disableUserTwoStepPin,
  getLatestEncryptedBackup,
  getUserKeyBundles,
  listBlockedUsers,
  purgeExpiredMessages,
  saveEncryptedBackup,
  setConversationDisappearingTtl,
  setUserTwoStepPin,
  unblockUser,
  updateAppLockSettings,
  upsertDeviceKeyBundle,
  verifyUserPin,
} from './src/db/phase4Queries.ts';
import { createPool } from './src/db/index.ts';
import type { IceServerConfigDTO } from './src/shared/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const profilePatchSchema = z.object({
  displayName: z.string().min(1).max(60).optional(),
  username: z
    .string()
    .regex(/^[a-zA-Z0-9_.-]{3,28}$/, 'Username must be 3-28 letters, numbers, dots, or underscores.')
    .nullable()
    .optional(),
  phone: z
    .string()
    .regex(/^\+?[0-9\s()-]{7,20}$/, 'Enter a valid phone number.')
    .nullable()
    .optional(),
  bio: z.string().max(140).optional(),
  avatarUrl: z
    .string()
    .max(500)
    .refine(
      (val) =>
        val === '' ||
        val.startsWith('/src/assets/images/') ||
        val.startsWith('https://'),
      'Invalid avatar URL',
    )
    .nullable()
    .optional(),
  showLastSeen: z.boolean().optional(),
  showReadReceipts: z.boolean().optional(),
  locale: z.enum(['en', 'es', 'fr', 'de', 'ja']).optional(),
  chatWallpaper: z.enum(WALLPAPER_IDS).optional(),
  onboarded: z.boolean().optional(),
  pushShowPreviews: z.boolean().optional(),
  pushMessagesEnabled: z.boolean().optional(),
  pushGroupsEnabled: z.boolean().optional(),
  pushCallsEnabled: z.boolean().optional(),
});

const pushSubscribeSchema = z.object({
  endpoint: z.string().min(10).max(2048),
  keys: z.object({
    p256dh: z.string().min(16).max(512),
    auth: z.string().min(8).max(256),
  }),
});

const pushUnsubscribeSchema = z.object({
  endpoint: z.string().min(10).max(2048),
});

const sendMessageSchema = z.object({
  clientMsgId: z.string().min(4).max(100),
  conversationId: z.number().int().positive(),
  type: z
    .enum([
      'text',
      'image',
      'video',
      'audio',
      'file',
      'location',
      'contact',
      'sticker',
      'gif',
      'poll',
      'system',
    ])
    .default('text'),
  body: z.string().max(4000).default(''),
  encrypted: z.boolean().optional(),
  ciphertext: z.string().max(16000).nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
  mentions: z.array(z.string().max(40)).max(20).optional(),
  uploadId: z.string().uuid().nullable().optional(),
  replyToId: z.number().int().positive().nullable().optional(),
  forwardedFromId: z.number().int().positive().nullable().optional(),
  isForwarded: z.boolean().optional(),
});

const mediaInitSchema = z.object({
  fileName: z.string().min(1).max(180),
  mimeType: z.string().min(3).max(120),
  byteSize: z.number().int().positive(),
  width: z.number().int().positive().nullable().optional(),
  height: z.number().int().positive().nullable().optional(),
  durationMs: z.number().int().nonnegative().nullable().optional(),
});

const createGroupSchema = z.object({
  title: z.string().min(2).max(80),
  description: z.string().max(240).optional(),
  memberUserIds: z.array(z.number().int().positive()).max(100).default([]),
  communityId: z.number().int().positive().nullable().optional(),
  avatarUrl: z.string().max(500).nullable().optional(),
});

const createPollSchema = z.object({
  clientMsgId: z.string().min(4).max(100),
  question: z.string().min(2).max(240),
  options: z.array(z.string().min(1).max(120)).min(2).max(8),
  allowMultiple: z.boolean().default(false),
});

const createCommunitySchema = z.object({
  name: z.string().min(2).max(80),
  description: z.string().max(240).optional(),
});

const editMessageSchema = z.object({
  body: z.string().min(1).max(4000),
});

const reactSchema = z.object({
  emoji: z.string().min(1).max(12),
});

const memberPrefsSchema = z.object({
  pinned: z.boolean().optional(),
  mutedUntil: z.string().datetime().nullable().optional(),
  draftText: z.string().max(4000).optional(),
  chatWallpaper: z.enum(WALLPAPER_IDS).nullable().optional(),
});

const createDeviceSchema = z.object({
  deviceName: z.string().min(2).max(80),
  platform: z.enum(['web', 'ios', 'android', 'desktop']).default('web'),
});

const startCallSchema = z.object({
  conversationId: z.number().int().positive(),
  kind: z.enum(['voice', 'video']).default('voice'),
});

const callMediaPatchSchema = z.object({
  callId: z.number().int().positive(),
  muted: z.boolean().optional(),
  videoEnabled: z.boolean().optional(),
  screenSharing: z.boolean().optional(),
});

const cfSdpSchema = z.object({
  type: z.enum(['offer', 'answer']),
  sdp: z.string().min(10).max(131_072),
});

const cfCreateSessionSchema = z
  .object({
    sessionDescription: cfSdpSchema.optional(),
  })
  .optional();

const cfTrackObjectSchema = z.object({
  location: z.enum(['local', 'remote']),
  mid: z
    .string()
    .min(1)
    .max(32)
    .regex(/^[a-zA-Z0-9_-]+$/)
    .optional(),
  trackName: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9_.:-]+$/)
    .optional(),
  sessionId: z
    .string()
    .refine(isValidCloudflareSessionId, 'Invalid remote session ID.')
    .optional(),
});

const cfAddTracksSchema = z.object({
  sessionDescription: cfSdpSchema.optional(),
  tracks: z.array(cfTrackObjectSchema).min(1).max(16),
});

const cfRenegotiateSchema = z.object({
  sessionDescription: cfSdpSchema,
});

const cfCloseTracksSchema = z.object({
  tracks: z
    .array(
      z.object({
        mid: z
          .string()
          .min(1)
          .max(32)
          .regex(/^[a-zA-Z0-9_-]+$/),
      }),
    )
    .min(1)
    .max(32),
  sessionDescription: cfSdpSchema.optional(),
  force: z.boolean().optional(),
});

const cfSfuAnnounceSchema = z.object({
  callId: z.number().int().positive(),
  sessionId: z.string().refine(isValidCloudflareSessionId, 'Invalid session ID.'),
  tracks: z
    .array(
      z.object({
        trackName: z
          .string()
          .min(1)
          .max(128)
          .regex(/^[a-zA-Z0-9_.:-]+$/),
        kind: z.enum(['audio', 'video']),
      }),
    )
    .max(8)
    .default([]),
  muted: z.boolean().optional(),
  videoEnabled: z.boolean().optional(),
  screenSharing: z.boolean().optional(),
});

const createStatusSchema = z.object({
  kind: z.enum(['text', 'image', 'video']).default('text'),
  caption: z.string().max(600).default(''),
  background: z.enum(['indigo', 'slate', 'emerald', 'amber', 'rose', 'midnight']).default('indigo'),
  mediaUploadId: z.string().uuid().nullable().optional(),
});

const createChannelSchema = z.object({
  name: z.string().min(2).max(80),
  handle: z.string().min(3).max(40),
  description: z.string().max(260).optional(),
  category: z.enum(['General', 'Tech', 'Design', 'News', 'Sports', 'Culture']).default('General'),
});

const createChannelPostSchema = z.object({
  kind: z.enum(['text', 'image', 'video']).default('text'),
  body: z.string().max(4000).default(''),
  mediaUploadId: z.string().uuid().nullable().optional(),
});

const channelMuteSchema = z.object({
  muted: z.boolean(),
});

const deviceKeyBundleSchema = z.object({
  deviceId: z.string().min(6).max(80),
  deviceLabel: z.string().min(1).max(80).default('Pulse Web'),
  identityPublicKeyJwk: z.string().min(20).max(2000),
  fingerprint: z.string().min(8).max(80),
});

const twoStepPinSchema = z.object({
  pin: z.string().regex(/^\d{6}$/, 'PIN must be exactly 6 digits.'),
  hint: z.string().max(60).nullable().optional(),
  enableAppLock: z.boolean().optional(),
});

const verifyPinSchema = z.object({
  pin: z.string().regex(/^\d{6}$/, 'Enter your 6-digit PIN.'),
});

const appLockPatchSchema = z.object({
  appLockEnabled: z.boolean().optional(),
  appLockTimeoutMin: z.number().int().min(1).max(60).optional(),
});

const disappearingPatchSchema = z.object({
  ttlSec: z.number().int().nonnegative(),
});

const safetyReportSchema = z.object({
  targetUserId: z.number().int().positive().nullable().optional(),
  conversationId: z.number().int().positive().nullable().optional(),
  messageId: z.number().int().positive().nullable().optional(),
  reason: z.enum(['spam', 'harassment', 'impersonation', 'scam', 'other']),
  details: z.string().max(600).optional(),
  alsoBlock: z.boolean().optional(),
});

const encryptedBackupSchema = z.object({
  saltBase64: z.string().min(12).max(128),
  ivBase64: z.string().min(12).max(128),
  ciphertext: z.string().min(16).max(800_000),
  messageCount: z.number().int().nonnegative().default(0),
});

const otpRequestSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(180),
});

const otpVerifySchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(180),
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit verification code.'),
});

const adminUserPatchSchema = z.object({
  role: z.enum(['admin', 'user']).optional(),
  verified: z.boolean().optional(),
  isSuspended: z.boolean().optional(),
  suspendedReason: z.string().max(240).optional(),
});

const adminWarnSchema = z.object({
  message: z.string().trim().min(3, 'Enter a warning message.').max(400),
});

const adminSettingsPatchSchema = z.object({
  appName: z.string().trim().min(1).max(60).optional(),
  appDomain: z.string().trim().min(3).max(160).optional(),
  registrationOpen: z.boolean().optional(),
  maintenanceMode: z.boolean().optional(),
  maintenanceNotice: z.string().max(280).optional(),
  callsEnabled: z.boolean().optional(),
  groupsEnabled: z.boolean().optional(),
  storiesEnabled: z.boolean().optional(),
  channelsEnabled: z.boolean().optional(),
  mediaUploadsEnabled: z.boolean().optional(),
  maxUploadMb: z.number().int().min(1).max(100).optional(),
  androidMinVersion: z.string().trim().min(1).max(32).optional(),
  androidDownloadUrl: z.string().trim().max(500).optional(),
  webPushEnabled: z.boolean().optional(),
  smtpProvider: z
    .enum(['zeptomail_in', 'zeptomail_com', 'zoho_in', 'zoho_com', 'zoho_eu', 'custom'])
    .optional(),
  smtpHost: z.string().trim().max(180).optional(),
  smtpPort: z.number().int().min(1).max(65535).optional(),
  smtpSecure: z.boolean().optional(),
  smtpUser: z.string().trim().max(180).optional(),
  smtpPass: z.string().max(512).optional(),
  smtpFromName: z.string().trim().max(100).optional(),
  smtpFromEmail: z.string().trim().max(180).optional(),
  cfRealtimeAppId: z.string().trim().max(128).optional(),
  cfRealtimeAppToken: z.string().max(512).optional(),
  cfRealtimeMode: z.enum(['auto', 'always', 'fallback', 'off']).optional(),
  cfTurnKeyId: z.string().trim().max(128).optional(),
  cfTurnApiToken: z.string().max(512).optional(),
  meteredDomain: z.string().trim().max(180).optional(),
  meteredApiKey: z.string().max(512).optional(),
  turnUrls: z.string().trim().max(1000).optional(),
  turnSecret: z.string().max(512).optional(),
  turnUsername: z.string().trim().max(160).optional(),
  turnCredential: z.string().max(512).optional(),
  cdnBaseUrl: z.string().trim().max(500).optional(),
});

const adminSmtpTestSchema = z.object({
  to: z.string().trim().email('Enter a valid recipient email.').max(180).optional(),
});

const adminIntegrationTestSchema = z.object({
  provider: z.enum([
    'cloudflare_realtime',
    'cloudflare_turn',
    'metered_turn',
    'custom_turn',
    'cdn',
  ]),
});

const adminReportPatchSchema = z.object({
  status: z.enum(['open', 'resolved', 'dismissed']).optional(),
  severity: z.enum(['low', 'medium', 'high', 'critical']).optional(),
  adminNotes: z.string().max(1000).optional(),
  suspendTarget: z.boolean().optional(),
  suspendReason: z.string().max(240).optional(),
  warnTarget: z.boolean().optional(),
  warningMessage: z.string().max(400).optional(),
  deleteReportedMessage: z.boolean().optional(),
});

const adminAnnouncementSchema = z.object({
  title: z.string().trim().min(2, 'Title is required.').max(120),
  body: z.string().trim().min(2, 'Announcement body is required.').max(500),
  level: z.enum(['info', 'warning', 'critical']).default('info'),
  targetPlatform: z.enum(['all', 'web', 'android']).default('all'),
});

const adminAnnouncementToggleSchema = z.object({
  active: z.boolean(),
});

function createOtpRateLimiter(maxPerWindow = 8, windowMs = 10 * 60 * 1000) {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  return (key: string): boolean => {
    const now = Date.now();
    const bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      if (buckets.size > 5000) {
        for (const [k, v] of buckets.entries()) {
          if (v.resetAt <= now) buckets.delete(k);
        }
      }
      return true;
    }
    if (bucket.count >= maxPerWindow) return false;
    bucket.count += 1;
    return true;
  };
}

// Lightweight sliding-window write rate limiter for deployment hardening
function createApiWriteLimiter(maxRequestsPerMinute = 180) {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }
    const key = req.ip || 'unknown';
    const now = Date.now();
    const bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + 60_000 });
      if (buckets.size > 5000) {
        for (const [k, v] of buckets.entries()) {
          if (v.resetAt <= now) buckets.delete(k);
        }
      }
      next();
      return;
    }
    if (bucket.count >= maxRequestsPerMinute) {
      res.status(429).json({ error: 'Too many requests. Please slow down and try again.' });
      return;
    }
    bucket.count += 1;
    next();
  };
}

function formatCallDurationNotice(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

// Track connected sockets per PostgreSQL userId for real-time presence
const onlineSockets = new Map<number, Set<string>>();
// Grace timer so brief mobile Wi-Fi/5G reconnects do not immediately end active calls
const pendingDisconnectCallTimers = new Map<number, ReturnType<typeof setTimeout>>();

function getOnlineUserIds(): Set<number> {
  return new Set(onlineSockets.keys());
}

export function createPulseServer() {
  const app = express();
  const isProd = process.env['NODE_ENV'] === 'production';
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), display-capture=(self)');
    if (isProd) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', createApiWriteLimiter(180));

  const extraCorsOrigins = (process.env['CORS_ORIGINS'] ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  const allowedOrigins = Array.from(
    new Set(
      [
        process.env['APP_URL']?.trim(),
        ...extraCorsOrigins,
        ...(!isProd ? ['http://localhost:3000', 'http://127.0.0.1:3000'] : []),
      ].filter((v): v is string => Boolean(v)),
    ),
  );

  const isTrustedSocketRequest = (req: http.IncomingMessage): boolean => {
    const originHeader = req.headers.origin;
    if (!originHeader) return true;
    if (allowedOrigins.includes(originHeader)) return true;
    try {
      const originHost = new URL(originHeader).host.toLowerCase();
      const rawHostHeader = req.headers['x-forwarded-host'] ?? req.headers.host;
      const requestHost = (
        Array.isArray(rawHostHeader) ? rawHostHeader[0] : (rawHostHeader ?? '')
      )
        .split(',')[0]
        .trim()
        .toLowerCase();
      if (requestHost && originHost === requestHost) {
        return true;
      }
    } catch {
      return false;
    }
    return false;
  };

  const httpServer = http.createServer(app);
  const callAuthCache = new CallRoomAuthCache();
  const cfSessionRegistry = new CloudflareSessionRegistry();
  const sfuUpgradedCalls = new Set<number>();

  async function ensureCallParticipant(callId: number, userId: number): Promise<boolean> {
    if (callAuthCache.isParticipantCached(callId, userId)) {
      return true;
    }
    const { authorized } = await isCallParticipantAuthorized(callId, userId);
    if (!authorized) return false;
    callAuthCache.grantParticipant(callId, userId);
    return true;
  }

  function cleanupCallRuntimeState(callId: number) {
    callAuthCache.invalidateCall(callId);
    cfSessionRegistry.invalidateCall(callId);
    sfuUpgradedCalls.delete(callId);
  }

  const io = new SocketIOServer(httpServer, {
    path: '/socket.io',
    pingInterval: 15000,
    pingTimeout: 25000,
    // Disable per-message deflate so tiny real-time ICE/SDP packets flush with zero compression latency
    perMessageDeflate: false,
    cors: {
      origin: true,
      credentials: true,
    },
    allowRequest: (req, callback) => {
      if (isTrustedSocketRequest(req)) {
        callback(null, true);
      } else {
        callback('Origin not allowed', false);
      }
    },
  });

  function getActiveCallRoomIds(): Set<number> {
    const active = new Set<number>();
    for (const [roomName, sockets] of io.sockets.adapter.rooms.entries()) {
      if (!roomName.startsWith('call:') || sockets.size === 0) continue;
      const id = Number(roomName.slice(5));
      if (Number.isInteger(id) && id > 0) {
        active.add(id);
      }
    }
    return active;
  }

  // Helper to fetch authenticated PostgreSQL user from session middleware
  async function resolveCurrentUser(req: AuthRequest) {
    if (req.userRow) return req.userRow;
    const existing = await getUserByUid(req.user!.uid);
    if (!existing) throw new Error('User account not found.');
    return existing;
  }

  const checkOtpRateLimit = createOtpRateLimiter(8, 10 * 60 * 1000);

  // ---- Health & Readiness Probes ----
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'pulse-api',
      phase: 5,
      uptimeSec: Math.floor(process.uptime()),
    });
  });

  app.get('/api/ready', async (_req, res) => {
    try {
      const pool = createPool();
      await pool.query('SELECT 1');
      res.json({
        ok: true,
        db: 'connected',
        service: 'pulse-api',
        phase: 5,
        uptimeSec: Math.floor(process.uptime()),
      });
    } catch {
      res.status(503).json({ ok: false, db: 'unavailable', service: 'pulse-api' });
    }
  });

  // ---- Public Legal & Account Deletion Pages ----
  async function loadLegalContext() {
    try {
      const [{ smtp }, appConfig] = await Promise.all([
        getResolvedSmtpConfig(),
        getPublicAppConfig(),
      ]);
      return {
        appName: appConfig.appName || 'Pulse Messenger',
        appDomain: appConfig.appDomain || 'pulse.allienticlab.in',
        supportEmail: smtp.fromEmail || process.env['ADMIN_EMAIL'] || 'support@allienticlab.in',
      };
    } catch {
      return {
        appName: 'Pulse Messenger',
        appDomain: 'pulse.allienticlab.in',
        supportEmail: process.env['ADMIN_EMAIL'] || 'support@allienticlab.in',
      };
    }
  }

  app.get('/privacy-policy', async (_req, res) => {
    const ctx = await loadLegalContext();
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(renderPrivacyPolicyHtml(ctx));
  });

  app.get('/terms', async (_req, res) => {
    const ctx = await loadLegalContext();
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(renderTermsHtml(ctx));
  });

  app.get('/account-deletion', async (_req, res) => {
    const ctx = await loadLegalContext();
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(renderAccountDeletionHtml(ctx));
  });

  // ---- Email OTP Authentication & Session Lifecycle (No Google Login) ----
  app.get('/api/auth/public-config', async (_req, res) => {
    try {
      const [{ smtp }, appConfig] = await Promise.all([
        getResolvedSmtpConfig(),
        getPublicAppConfig(),
      ]);
      res.json({
        appName: appConfig.appName,
        appDomain: appConfig.appDomain,
        registrationOpen: appConfig.registrationOpen,
        maintenanceMode: appConfig.maintenanceMode,
        maintenanceNotice: appConfig.maintenanceNotice,
        smtpConfigured: smtp.configured,
        appConfig,
      });
    } catch {
      const fallbackConfig = {
        appName: 'Pulse',
        appDomain: 'pulse.allienticlab.in',
        registrationOpen: true,
        maintenanceMode: false,
        maintenanceNotice: '',
        callsEnabled: true,
        groupsEnabled: true,
        storiesEnabled: true,
        channelsEnabled: true,
        mediaUploadsEnabled: true,
        maxUploadMb: 25,
        androidMinVersion: '1.0.0',
        androidDownloadUrl: '',
        webPushEnabled: true,
        announcements: [],
      };
      res.json({
        appName: 'Pulse',
        appDomain: 'pulse.allienticlab.in',
        registrationOpen: true,
        maintenanceMode: false,
        maintenanceNotice: '',
        smtpConfigured: false,
        appConfig: fallbackConfig,
      });
    }
  });

  app.post('/api/auth/otp/request', async (req, res) => {
    try {
      const parsed = otpRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Valid email is required.' });
        return;
      }

      const email = parsed.data.email.toLowerCase();
      const ip = req.ip || 'unknown';
      if (!checkOtpRateLimit(`${ip}:${email}`) || !checkOtpRateLimit(`ip:${ip}`)) {
        res
          .status(429)
          .json({ error: 'Too many OTP requests. Please wait a few minutes before retrying.' });
        return;
      }

      const { settings, smtp } = await getResolvedSmtpConfig();
      if (!smtp.configured && isProd) {
        res.status(503).json({
          error:
            'Email delivery (SMTP) is not configured on this server yet. Set SMTP environment variables or configure Zoho SMTP in Admin.',
        });
        return;
      }

      const { code } = await createEmailOtp(email, ip);

      if (smtp.configured) {
        try {
          await sendOtpEmail({
            smtp,
            to: email,
            code,
            appName: settings.appName,
            appDomain: settings.appDomain,
          });
        } catch (mailError) {
          console.error('SMTP OTP send failed:', mailError);
          res.status(502).json({
            error:
              'Could not deliver verification email via SMTP. Check Zoho SMTP host, port, and App Password.',
          });
          return;
        }
        res.json({ ok: true, deliveredViaSmtp: true, expiresInSec: 600 });
        return;
      }

      // Non-production preview fallback before admin enters Zoho SMTP credentials
      console.info(`[Pulse Preview OTP] ${email} -> ${code}`);
      res.json({
        ok: true,
        deliveredViaSmtp: false,
        devPreviewOtp: code,
        expiresInSec: 600,
      });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to request verification code.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/auth/otp/verify', async (req, res) => {
    try {
      const parsed = otpVerifySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid code format.' });
        return;
      }

      const verification = await verifyEmailOtp(parsed.data.email, parsed.data.code);
      if (!verification.ok) {
        res.status(400).json({ error: verification.error });
        return;
      }

      const userRow = await upsertUserByEmail(parsed.data.email);
      const { token } = await createAuthSession(
        userRow.id,
        String(req.headers['user-agent'] ?? ''),
        req.ip || 'unknown',
      );
      setSessionCookie(req, res, token);

      res.json({
        token,
        user: mapUserRow(userRow, getOnlineUserIds(), true),
      });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to verify code.';
      const status =
        msg.includes('suspended') || msg.includes('paused') ? 403 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.get('/api/auth/session', async (req, res) => {
    try {
      const { token } = extractSessionToken(req);
      if (!token) {
        res.status(401).json({ error: 'Not signed in.' });
        return;
      }
      const userRow = await resolveSessionByToken(token);
      if (!userRow) {
        clearSessionCookie(req, res);
        res.status(401).json({ error: 'Session expired.' });
        return;
      }
      const appConfig = await getPublicAppConfig();
      res.json({
        token,
        user: mapUserRow(userRow, getOnlineUserIds(), true),
        maintenanceNotice: appConfig.maintenanceNotice,
        appConfig,
      });
    } catch {
      res.status(401).json({ error: 'Session unavailable.' });
    }
  });

  app.post('/api/auth/logout', async (req, res) => {
    try {
      const { token } = extractSessionToken(req);
      if (token) {
        await revokeSessionByToken(token);
      }
      clearSessionCookie(req, res);
      res.json({ ok: true });
    } catch {
      clearSessionCookie(req, res);
      res.json({ ok: true });
    }
  });

  app.get('/api/users/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await resolveCurrentUser(req);
      res.json({ user: mapUserRow(userRow, getOnlineUserIds(), true) });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load profile';
      res.status(500).json({ error: msg });
    }
  });

  app.patch('/api/users/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const parsed = profilePatchSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid profile update.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const updated = await updateUserProfile(userRow.id, parsed.data);
      const mapped = mapUserRow(updated, getOnlineUserIds(), true);
      io.to(`user:${updated.id}`).emit('profile:updated', mapped);
      res.json({ user: mapped });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to update profile';
      const status = msg.includes('already registered') ? 409 : 500;
      res.status(status).json({ error: msg });
    }
  });

  // Google Play Account Deletion Policy: self-service in-app account deletion
  app.delete('/api/users/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const confirm = typeof req.body?.confirm === 'string' ? req.body.confirm.trim() : '';
      if (confirm !== 'DELETE') {
        res.status(400).json({ error: 'Type DELETE to confirm permanent account deletion.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      await deleteSelfUserAccount(userRow.id);
      io.in(`user:${userRow.id}`).disconnectSockets(true);
      clearSessionCookie(req, res);
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to delete account.';
      const status = msg.includes('sole system administrator') ? 400 : 500;
      res.status(status).json({ error: msg });
    }
  });

  // ---- Background Web Push Subscription Routes ----
  app.get('/api/push/public-key', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await resolveCurrentUser(req);
      const [{ vapid, webPushEnabled }, subscriptionCount] = await Promise.all([
        getOrEnsureVapidConfig(),
        countPushSubscriptionsForUser(userRow.id),
      ]);
      res.json({
        enabled: webPushEnabled,
        publicKey: webPushEnabled ? vapid.publicKey : '',
        subscriptionCount,
      });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load push configuration.';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/push/subscriptions', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await resolveCurrentUser(req);
      const subscriptions = await listPushSubscriptionsForUser(userRow.id);
      res.json({ subscriptions });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to list push devices.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/push/subscribe', requireAuth, async (req: AuthRequest, res) => {
    try {
      const parsed = pushSubscribeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid push subscription payload.' });
        return;
      }
      let safeEndpoint: string;
      try {
        safeEndpoint = sanitizePushEndpoint(parsed.data.endpoint);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid push endpoint.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const subscription = await upsertPushSubscription(
        userRow.id,
        {
          endpoint: safeEndpoint,
          p256dh: parsed.data.keys.p256dh.trim(),
          auth: parsed.data.keys.auth.trim(),
        },
        String(req.headers['user-agent'] ?? ''),
      );
      const subscriptionCount = await countPushSubscriptionsForUser(userRow.id);
      res.status(201).json({ subscription, subscriptionCount });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to save push subscription.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/push/unsubscribe', requireAuth, async (req: AuthRequest, res) => {
    try {
      const parsed = pushUnsubscribeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid unsubscribe payload.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      await deletePushSubscription(userRow.id, parsed.data.endpoint.trim());
      const subscriptionCount = await countPushSubscriptionsForUser(userRow.id);
      res.json({ ok: true, subscriptionCount });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to remove push subscription.';
      res.status(500).json({ error: msg });
    }
  });

  app.delete('/api/push/subscriptions/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const subId = Number(req.params.id);
      if (!Number.isInteger(subId) || subId <= 0) {
        res.status(400).json({ error: 'Invalid subscription ID.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      await deletePushSubscriptionById(userRow.id, subId);
      const subscriptionCount = await countPushSubscriptionsForUser(userRow.id);
      res.json({ ok: true, subscriptionCount });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to remove push device.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/push/test', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await resolveCurrentUser(req);
      const result = await sendTestPushToUser(userRow.id);
      res.json({ ok: result.sent > 0, ...result });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to send test alert.';
      const status = msg.includes('No subscribed device') ? 400 : msg.includes('disabled') ? 403 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.get('/api/users/search', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await resolveCurrentUser(req);
      const query = typeof req.query.q === 'string' ? req.query.q : '';
      const usersList = await searchDirectoryUsers(query, userRow.id, getOnlineUserIds());
      res.json({ users: usersList });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to search users';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/users/by-username/:username', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await resolveCurrentUser(req);
      const rawHandle = String(req.params.username ?? '');
      const found = await findUserByUsername(rawHandle, userRow.id, getOnlineUserIds());
      if (!found) {
        res.status(404).json({ error: 'No Pulse account found with that @username.' });
        return;
      }
      res.json({ user: found });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to look up username';
      res.status(500).json({ error: msg });
    }
  });

  // ---- Linked Devices & QR Pairing ----
  app.get('/api/devices', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await resolveCurrentUser(req);
      const devices = await listLinkedDevices(userRow.id);
      res.json({ devices });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load devices';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/devices/link', requireAuth, async (req: AuthRequest, res) => {
    try {
      const parsed = createDeviceSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid device details.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const result = await createLinkedDevice(
        userRow.id,
        parsed.data.deviceName,
        parsed.data.platform,
      );
      res.status(201).json(result);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to link device';
      res.status(500).json({ error: msg });
    }
  });

  app.delete('/api/devices/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const deviceId = Number(req.params.id);
      if (!Number.isInteger(deviceId) || deviceId <= 0) {
        res.status(400).json({ error: 'Invalid device ID.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const revoked = await revokeLinkedDevice(userRow.id, deviceId);
      if (!revoked) {
        res.status(404).json({ error: 'Device not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to unlink device';
      res.status(500).json({ error: msg });
    }
  });

  // ---- Conversations ----
  app.get('/api/conversations', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await resolveCurrentUser(req);
      const items = await listConversationsForUser(userRow.id, getOnlineUserIds());
      res.json({ conversations: items });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load conversations';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/conversations/dm', requireAuth, async (req: AuthRequest, res) => {
    try {
      const targetUserId = Number(req.body?.targetUserId);
      if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
        res.status(400).json({ error: 'Valid targetUserId is required.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const conversationId = await getOrCreateDmConversation(userRow.id, targetUserId);
      const items = await listConversationsForUser(userRow.id, getOnlineUserIds());
      const created = items.find((c) => c.id === conversationId) ?? null;

      // Join active sockets of both users to the conversation room
      io.in(`user:${userRow.id}`).socketsJoin(`conv:${conversationId}`);
      io.in(`user:${targetUserId}`).socketsJoin(`conv:${conversationId}`);
      io.to(`user:${targetUserId}`).emit('conversations:refresh');

      res.status(201).json({ conversationId, conversation: created });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to start conversation';
      const status = msg.includes('not found') ? 404 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.patch('/api/conversations/:id/member', requireAuth, async (req: AuthRequest, res) => {
    try {
      const conversationId = Number(req.params.id);
      if (!Number.isInteger(conversationId) || conversationId <= 0) {
        res.status(400).json({ error: 'Invalid conversation ID.' });
        return;
      }
      const parsed = memberPrefsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid preference update.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const allowed = await isConversationMember(conversationId, userRow.id);
      if (!allowed) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
      await updateMemberPreferences(conversationId, userRow.id, parsed.data);
      if (parsed.data.chatWallpaper !== undefined) {
        io.to(`user:${userRow.id}`).emit('conversations:refresh');
      }
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to save preferences';
      res.status(500).json({ error: msg });
    }
  });

  // ---- Messages ----
  app.get('/api/conversations/:id/messages', requireAuth, async (req: AuthRequest, res) => {
    try {
      const conversationId = Number(req.params.id);
      if (!Number.isInteger(conversationId) || conversationId <= 0) {
        res.status(400).json({ error: 'Invalid conversation ID.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const allowed = await isConversationMember(conversationId, userRow.id);
      if (!allowed) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
      const beforeId = req.query.beforeId ? Number(req.query.beforeId) : undefined;
      const limit = req.query.limit ? Number(req.query.limit) : 60;
      const list = await getMessagesForConversation(conversationId, userRow.id, {
        beforeId: Number.isInteger(beforeId) ? beforeId : undefined,
        limit: Number.isInteger(limit) ? limit : 60,
      });
      res.json({ messages: list });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load messages';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/conversations/:id/messages', requireAuth, async (req: AuthRequest, res) => {
    try {
      const conversationId = Number(req.params.id);
      const parsed = sendMessageSchema.safeParse({
        ...req.body,
        conversationId,
      });
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid message payload.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const allowed = await isConversationMember(conversationId, userRow.id);
      if (!allowed) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }

      if (
        parsed.data.type === 'text' &&
        !parsed.data.body.trim() &&
        !(parsed.data.encrypted && parsed.data.ciphertext)
      ) {
        res.status(400).json({ error: 'Message text is required.' });
        return;
      }

      const { message, duplicate, memberIds } = await createMessage({
        conversationId,
        senderId: userRow.id,
        clientMsgId: parsed.data.clientMsgId,
        type: parsed.data.type,
        body: parsed.data.body,
        encrypted: parsed.data.encrypted ?? false,
        ciphertext: parsed.data.ciphertext ?? null,
        metadata: parsed.data.metadata ?? null,
        mentions: parsed.data.mentions ?? [],
        uploadId: parsed.data.uploadId ?? null,
        replyToId: parsed.data.replyToId ?? null,
        forwardedFromId: parsed.data.forwardedFromId ?? null,
        isForwarded: parsed.data.isForwarded ?? false,
        onlineUserIds: getOnlineUserIds(),
      });

      if (!duplicate) {
        io.to(`conv:${conversationId}`).emit('message:new', message);
        for (const memberId of memberIds) {
          io.to(`user:${memberId}`).emit('conversations:refresh');
        }
        if (parsed.data.type !== 'system') {
          void dispatchMessagePushNotifications({
            conversationId,
            senderId: userRow.id,
            senderName: userRow.displayName,
            type: parsed.data.type,
            body: parsed.data.body,
            encrypted: Boolean(parsed.data.encrypted),
            mentions: parsed.data.mentions ?? [],
          }).catch(() => {});
        }
      }

      res.status(duplicate ? 200 : 201).json({ message, duplicate });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to send message';
      const status =
        msg.includes('blocked') || msg.includes('cannot send messages') ? 403 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/conversations/:id/read', requireAuth, async (req: AuthRequest, res) => {
    try {
      const conversationId = Number(req.params.id);
      if (!Number.isInteger(conversationId) || conversationId <= 0) {
        res.status(400).json({ error: 'Invalid conversation ID.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const allowed = await isConversationMember(conversationId, userRow.id);
      if (!allowed) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }

      const result = await markConversationRead(userRow.id, conversationId);
      if (result.messageIds.length > 0 && result.showReadReceipts) {
        io.to(`conv:${conversationId}`).emit('message:read', {
          conversationId,
          messageIds: result.messageIds,
          readerId: userRow.id,
          readAt: new Date().toISOString(),
        });
      }
      res.json({ ok: true, count: result.messageIds.length });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to mark read';
      res.status(500).json({ error: msg });
    }
  });

  app.patch('/api/messages/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const messageId = Number(req.params.id);
      if (!Number.isInteger(messageId) || messageId <= 0) {
        res.status(400).json({ error: 'Invalid message ID.' });
        return;
      }
      const parsed = editMessageSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Message text is required.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const updated = await editMessage(messageId, userRow.id, parsed.data.body);
      io.to(`conv:${updated.conversationId}`).emit('message:updated', updated);
      res.json({ message: updated });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to edit message';
      const status = msg.includes('only edit') ? 403 : msg.includes('not found') ? 404 : 400;
      res.status(status).json({ error: msg });
    }
  });

  app.delete('/api/messages/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const messageId = Number(req.params.id);
      if (!Number.isInteger(messageId) || messageId <= 0) {
        res.status(400).json({ error: 'Invalid message ID.' });
        return;
      }
      const scope = req.query.scope === 'everyone' ? 'everyone' : 'me';
      const userRow = await resolveCurrentUser(req);

      if (scope === 'everyone') {
        const updated = await deleteMessageForEveryone(messageId, userRow.id);
        io.to(`conv:${updated.conversationId}`).emit('message:updated', updated);
        const memberIds = await getConversationMemberIds(updated.conversationId);
        for (const memberId of memberIds) {
          io.to(`user:${memberId}`).emit('conversations:refresh');
        }
        res.json({ ok: true, message: updated });
      } else {
        await deleteMessageForMe(messageId, userRow.id);
        res.json({ ok: true });
      }
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to delete message';
      const status = msg.includes('only delete') ? 403 : msg.includes('not found') ? 404 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/messages/:id/react', requireAuth, async (req: AuthRequest, res) => {
    try {
      const messageId = Number(req.params.id);
      if (!Number.isInteger(messageId) || messageId <= 0) {
        res.status(400).json({ error: 'Invalid message ID.' });
        return;
      }
      const parsed = reactSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid emoji reaction required.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const result = await toggleReaction(messageId, userRow.id, parsed.data.emoji);
      io.to(`conv:${result.conversationId}`).emit('message:reactions', {
        conversationId: result.conversationId,
        messageId,
        reactions: result.reactions,
      });
      res.json({ reactions: result.reactions });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to toggle reaction';
      const status = msg === 'Forbidden' ? 403 : msg.includes('not found') ? 404 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/messages/:id/star', requireAuth, async (req: AuthRequest, res) => {
    try {
      const messageId = Number(req.params.id);
      if (!Number.isInteger(messageId) || messageId <= 0) {
        res.status(400).json({ error: 'Invalid message ID.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const isStarred = await toggleStarMessage(messageId, userRow.id);
      res.json({ isStarred });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to star message';
      const status = msg === 'Forbidden' ? 403 : msg.includes('not found') ? 404 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/messages/:id/pin', requireAuth, async (req: AuthRequest, res) => {
    try {
      const messageId = Number(req.params.id);
      const conversationId = Number(req.body?.conversationId);
      if (!Number.isInteger(messageId) || !Number.isInteger(conversationId)) {
        res.status(400).json({ error: 'Valid messageId and conversationId are required.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const result = await togglePinMessage(conversationId, messageId, userRow.id);
      io.to(`conv:${conversationId}`).emit('conversation:pins', {
        conversationId,
        pinnedMessages: result.pinnedMessages,
      });
      res.json(result);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to pin message';
      const status = msg === 'Forbidden' ? 403 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.get('/api/messages/starred', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await resolveCurrentUser(req);
      const items = await listStarredMessagesForUser(userRow.id);
      res.json({ messages: items });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load starred messages';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/messages/search', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await resolveCurrentUser(req);
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      const convId = req.query.conversationId ? Number(req.query.conversationId) : undefined;
      const results = await searchMessagesForUser(
        userRow.id,
        q,
        Number.isInteger(convId) ? convId : undefined,
      );
      res.json({ results });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to search messages';
      res.status(500).json({ error: msg });
    }
  });

  // ---- Phase 2: Resumable Chunked Media Uploads & Authenticated Content Streaming ----
  app.post('/api/media/init', requireAuth, async (req: AuthRequest, res) => {
    try {
      const parsed = mediaInitSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid media metadata.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const settings = await getSystemSettingsRow();
      if (settings.maintenanceMode && userRow.role !== 'admin') {
        res.status(503).json({ error: settings.maintenanceNotice || 'Pulse is currently in maintenance mode.' });
        return;
      }
      if (!settings.mediaUploadsEnabled && userRow.role !== 'admin') {
        res.status(403).json({ error: 'Media uploads are temporarily disabled by the administrator.' });
        return;
      }
      const maxBytes = settings.maxUploadMb * 1024 * 1024;
      if (parsed.data.byteSize > maxBytes) {
        res.status(400).json({ error: `File exceeds the ${settings.maxUploadMb} MB upload limit.` });
        return;
      }
      const result = await initResumableUpload({
        uploaderId: userRow.id,
        fileName: parsed.data.fileName,
        mimeType: parsed.data.mimeType,
        byteSize: parsed.data.byteSize,
        width: parsed.data.width ?? null,
        height: parsed.data.height ?? null,
        durationMs: parsed.data.durationMs ?? null,
      });
      res.status(201).json(result);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Could not start upload.';
      const status = msg.includes('Unsupported') || msg.includes('25 MB') ? 400 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.get('/api/media/:uploadId/status', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await resolveCurrentUser(req);
      const status = await getUploadStatus(String(req.params.uploadId), userRow.id);
      if (!status) {
        res.status(404).json({ error: 'Upload session not found.' });
        return;
      }
      res.json(status);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Could not fetch upload status.';
      res.status(500).json({ error: msg });
    }
  });

  app.patch(
    '/api/media/:uploadId/chunk',
    requireAuth,
    express.raw({ type: 'application/octet-stream', limit: '1mb' }),
    async (req: AuthRequest, res) => {
      try {
        const offsetHeader = req.headers['x-chunk-offset'];
        const offset = Number(Array.isArray(offsetHeader) ? offsetHeader[0] : offsetHeader);
        if (!Number.isInteger(offset) || offset < 0) {
          res.status(400).json({ error: 'Valid X-Chunk-Offset header is required.' });
          return;
        }
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          res.status(400).json({ error: 'Binary chunk payload is required.' });
          return;
        }
        const userRow = await resolveCurrentUser(req);
        const progress = await writeUploadChunk({
          uploadId: String(req.params.uploadId),
          uploaderId: userRow.id,
          offset,
          chunk: req.body,
        });
        res.json(progress);
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : 'Chunk upload failed.';
        const status = msg.includes('not found') ? 404 : msg.includes('exceeds') ? 400 : 500;
        res.status(status).json({ error: msg });
      }
    },
  );

  app.post('/api/media/:uploadId/complete', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await resolveCurrentUser(req);
      const attachment = await completeResumableUpload(String(req.params.uploadId), userRow.id);
      res.json({ attachment });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to complete upload.';
      const status = msg.includes('not found') ? 404 : msg.includes('incomplete') ? 409 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.get('/api/media/:uploadId/content', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await resolveCurrentUser(req);
      const media = await getAuthorizedMediaStream(String(req.params.uploadId), userRow.id);
      if (!media) {
        res.status(404).json({ error: 'Media not found.' });
        return;
      }

      const isInline =
        media.mimeType.startsWith('image/') ||
        media.mimeType.startsWith('video/') ||
        media.mimeType.startsWith('audio/');
      res.setHeader('ETag', media.etag);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=86400, immutable');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader(
        'Content-Disposition',
        `${isInline ? 'inline' : 'attachment'}; filename="${media.fileName.replace(/"/g, '')}"`,
      );

      if (req.headers['if-none-match'] === media.etag) {
        res.status(304).end();
        return;
      }

      const rangeHeader = req.headers.range;
      if (rangeHeader && media.byteSize > 0) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
        if (match) {
          const start = match[1] ? Number(match[1]) : 0;
          const end = match[2] ? Math.min(Number(match[2]), media.byteSize - 1) : media.byteSize - 1;
          if (
            Number.isInteger(start) &&
            Number.isInteger(end) &&
            start >= 0 &&
            start <= end &&
            end < media.byteSize
          ) {
            const chunkLen = end - start + 1;
            res.status(206);
            res.setHeader('Content-Type', media.mimeType);
            res.setHeader('Content-Range', `bytes ${start}-${end}/${media.byteSize}`);
            res.setHeader('Content-Length', String(chunkLen));
            media.openStream({ start, end }).pipe(res);
            return;
          }
        }
      }

      res.setHeader('Content-Type', media.mimeType);
      res.setHeader('Content-Length', String(media.byteSize));
      media.openStream().pipe(res);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to stream media.';
      res.status(msg === 'Forbidden' ? 403 : 500).json({ error: msg });
    }
  });

  // ---- Phase 2: Groups, Admin Roles & Invite Links ----
  app.post('/api/groups', requireAuth, async (req: AuthRequest, res) => {
    try {
      const parsed = createGroupSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid group details.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const settings = await getSystemSettingsRow();
      if (settings.maintenanceMode && userRow.role !== 'admin') {
        res.status(503).json({ error: settings.maintenanceNotice || 'Pulse is currently in maintenance mode.' });
        return;
      }
      if (!settings.groupsEnabled && userRow.role !== 'admin') {
        res.status(403).json({ error: 'Creating new groups is currently disabled by the administrator.' });
        return;
      }
      const { conversationId, memberIds } = await createGroupConversation({
        creatorId: userRow.id,
        title: parsed.data.title,
        description: parsed.data.description,
        memberUserIds: parsed.data.memberUserIds,
        communityId: parsed.data.communityId ?? null,
        avatarUrl: parsed.data.avatarUrl ?? null,
      });

      for (const memberId of memberIds) {
        io.in(`user:${memberId}`).socketsJoin(`conv:${conversationId}`);
        io.to(`user:${memberId}`).emit('conversations:refresh');
      }

      res.status(201).json({ conversationId });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to create group.';
      res.status(500).json({ error: msg });
    }
  });

  app.patch('/api/groups/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const conversationId = Number(req.params.id);
      if (!Number.isInteger(conversationId) || conversationId <= 0) {
        res.status(400).json({ error: 'Invalid group ID.' });
        return;
      }
      const parsed = z
        .object({
          title: z.string().min(2).max(80).optional(),
          description: z.string().max(240).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid update.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      await updateGroupDetails(conversationId, userRow.id, parsed.data);
      const memberIds = await getConversationMemberIds(conversationId);
      for (const memberId of memberIds) {
        io.to(`user:${memberId}`).emit('conversations:refresh');
      }
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to update group.';
      res.status(msg.includes('Only group admins') ? 403 : 500).json({ error: msg });
    }
  });

  app.post('/api/groups/:id/members', requireAuth, async (req: AuthRequest, res) => {
    try {
      const conversationId = Number(req.params.id);
      const userIds = Array.isArray(req.body?.userIds)
        ? req.body.userIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
        : [];
      if (!Number.isInteger(conversationId) || userIds.length === 0) {
        res.status(400).json({ error: 'Valid group ID and userIds are required.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const addedIds = await addGroupMembers(conversationId, userRow.id, userIds);
      const allMembers = await getConversationMemberIds(conversationId);
      for (const uid of addedIds) {
        io.in(`user:${uid}`).socketsJoin(`conv:${conversationId}`);
      }
      for (const uid of allMembers) {
        io.to(`user:${uid}`).emit('conversations:refresh');
      }
      res.status(201).json({ ok: true, addedIds });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to add members.';
      res.status(msg.includes('Only group admins') ? 403 : 500).json({ error: msg });
    }
  });

  app.patch('/api/groups/:id/members/:userId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const conversationId = Number(req.params.id);
      const targetUserId = Number(req.params.userId);
      const role = req.body?.role === 'admin' ? 'admin' : req.body?.role === 'member' ? 'member' : null;
      if (!Number.isInteger(conversationId) || !Number.isInteger(targetUserId) || !role) {
        res.status(400).json({ error: 'Valid group ID, user ID, and role are required.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      await updateGroupMemberRole(conversationId, userRow.id, targetUserId, role);
      const allMembers = await getConversationMemberIds(conversationId);
      for (const uid of allMembers) {
        io.to(`user:${uid}`).emit('conversations:refresh');
      }
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to update role.';
      const status = msg.includes('Only group admins') || msg.includes('owner') ? 403 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.delete('/api/groups/:id/members/:userId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const conversationId = Number(req.params.id);
      const targetUserId = Number(req.params.userId);
      if (!Number.isInteger(conversationId) || !Number.isInteger(targetUserId)) {
        res.status(400).json({ error: 'Invalid group or member ID.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      await removeGroupMember(conversationId, userRow.id, targetUserId);
      io.in(`user:${targetUserId}`).socketsLeave(`conv:${conversationId}`);
      io.to(`user:${targetUserId}`).emit('conversations:refresh');
      const remaining = await getConversationMemberIds(conversationId);
      for (const uid of remaining) {
        io.to(`user:${uid}`).emit('conversations:refresh');
      }
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to remove member.';
      const status =
        msg === 'Forbidden' || msg.includes('Only group admins') || msg.includes('owner')
          ? 403
          : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.get('/api/groups/:id/invite', requireAuth, async (req: AuthRequest, res) => {
    try {
      const conversationId = Number(req.params.id);
      if (!Number.isInteger(conversationId) || conversationId <= 0) {
        res.status(400).json({ error: 'Invalid group ID.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const invite = await getActiveInviteLink(conversationId, userRow.id);
      res.json({ invite });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load invite link.';
      res.status(msg === 'Forbidden' ? 403 : 500).json({ error: msg });
    }
  });

  app.post('/api/groups/:id/invite/rotate', requireAuth, async (req: AuthRequest, res) => {
    try {
      const conversationId = Number(req.params.id);
      if (!Number.isInteger(conversationId) || conversationId <= 0) {
        res.status(400).json({ error: 'Invalid group ID.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const invite = await rotateInviteLink(conversationId, userRow.id);
      res.json({ invite });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to reset invite link.';
      res.status(msg.includes('Only group admins') ? 403 : 500).json({ error: msg });
    }
  });

  app.post('/api/invites/:code/join', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await resolveCurrentUser(req);
      const result = await joinGroupByInviteCode(String(req.params.code), userRow.id);
      io.in(`user:${userRow.id}`).socketsJoin(`conv:${result.conversationId}`);
      for (const uid of result.memberIds) {
        io.to(`user:${uid}`).emit('conversations:refresh');
      }
      res.json({ conversationId: result.conversationId, title: result.title });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to join via invite.';
      res.status(msg.includes('invalid') ? 404 : 500).json({ error: msg });
    }
  });

  // ---- Phase 2: Interactive Polls ----
  app.post('/api/conversations/:id/polls', requireAuth, async (req: AuthRequest, res) => {
    try {
      const conversationId = Number(req.params.id);
      if (!Number.isInteger(conversationId) || conversationId <= 0) {
        res.status(400).json({ error: 'Invalid conversation ID.' });
        return;
      }
      const parsed = createPollSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid poll payload.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const allowed = await isConversationMember(conversationId, userRow.id);
      if (!allowed) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
      const { message, memberIds } = await createPollMessage({
        conversationId,
        senderId: userRow.id,
        clientMsgId: parsed.data.clientMsgId,
        question: parsed.data.question,
        options: parsed.data.options,
        allowMultiple: parsed.data.allowMultiple,
        onlineUserIds: getOnlineUserIds(),
      });
      io.to(`conv:${conversationId}`).emit('message:new', message);
      for (const uid of memberIds) {
        io.to(`user:${uid}`).emit('conversations:refresh');
      }
      res.status(201).json({ message });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to create poll.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/polls/:pollId/vote', requireAuth, async (req: AuthRequest, res) => {
    try {
      const pollId = Number(req.params.pollId);
      const optionId = Number(req.body?.optionId);
      if (!Number.isInteger(pollId) || !Number.isInteger(optionId)) {
        res.status(400).json({ error: 'Valid pollId and optionId are required.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const result = await togglePollVote(pollId, optionId, userRow.id);
      io.to(`conv:${result.conversationId}`).emit('poll:updated', {
        conversationId: result.conversationId,
        messageId: result.messageId,
        poll: result.poll,
      });
      res.json({ poll: result.poll });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to submit vote.';
      const status = msg === 'Forbidden' ? 403 : msg.includes('not found') ? 404 : 500;
      res.status(status).json({ error: msg });
    }
  });

  // ---- Phase 2: Communities ----
  app.get('/api/communities', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await resolveCurrentUser(req);
      const list = await listCommunitiesForUser(userRow.id);
      res.json({ communities: list });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load communities.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/communities', requireAuth, async (req: AuthRequest, res) => {
    try {
      const parsed = createCommunitySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid community name.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const settings = await getSystemSettingsRow();
      if (settings.maintenanceMode && userRow.role !== 'admin') {
        res.status(503).json({ error: settings.maintenanceNotice || 'Pulse is currently in maintenance mode.' });
        return;
      }
      if (!settings.groupsEnabled && userRow.role !== 'admin') {
        res.status(403).json({ error: 'Creating communities is currently disabled by the administrator.' });
        return;
      }
      const result = await createCommunity({
        creatorId: userRow.id,
        name: parsed.data.name,
        description: parsed.data.description,
      });
      io.in(`user:${userRow.id}`).socketsJoin(`conv:${result.announcementGroupId}`);
      io.to(`user:${userRow.id}`).emit('conversations:refresh');
      res.status(201).json(result);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to create community.';
      res.status(500).json({ error: msg });
    }
  });

  app.post(
    '/api/communities/:id/groups/:groupId/join',
    requireAuth,
    async (req: AuthRequest, res) => {
      try {
        const communityId = Number(req.params.id);
        const groupId = Number(req.params.groupId);
        if (!Number.isInteger(communityId) || !Number.isInteger(groupId)) {
          res.status(400).json({ error: 'Invalid community or group ID.' });
          return;
        }
        const userRow = await resolveCurrentUser(req);
        await joinCommunityGroup(communityId, groupId, userRow.id);
        io.in(`user:${userRow.id}`).socketsJoin(`conv:${groupId}`);
        io.to(`user:${userRow.id}`).emit('conversations:refresh');
        res.json({ ok: true, conversationId: groupId });
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : 'Failed to join community group.';
        res.status(msg === 'Forbidden' ? 403 : 500).json({ error: msg });
      }
    },
  );

  // ---- Phase 3: Voice & Video Calls ----
  async function emitCallSystemNotice(
    conversationId: number,
    senderId: number,
    body: string,
    memberIds: number[],
  ) {
    try {
      const { message } = await createMessage({
        conversationId,
        senderId,
        clientMsgId: `call-sys-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        type: 'system',
        body,
        onlineUserIds: getOnlineUserIds(),
      });
      io.to(`conv:${conversationId}`).emit('message:new', message);
      for (const mid of memberIds) {
        io.to(`user:${mid}`).emit('conversations:refresh');
      }
    } catch {
      // Non-fatal if call log message fails
    }
  }

  app.get('/api/calls/ice-config', requireAuth, async (req, res) => {
    const forceRefresh = req.query.refresh === '1';
    const effectiveEnv = await getEffectiveIntegrationsEnv();
    const iceServers = await resolveIceServersConfig({
      env: effectiveEnv,
      forceRefresh,
    });
    const cfConfig = getCloudflareRealtimeConfig(effectiveEnv);
    const cfRealtimePolicy = normalizeCloudflareRealtimePolicy(
      effectiveEnv['CLOUDFLARE_REALTIME_MODE'],
    );
    res.setHeader('Cache-Control', forceRefresh ? 'no-store' : 'private, max-age=30');
    res.json({
      iceServers,
      cfRealtimeAvailable: Boolean(cfConfig),
      cfRealtimePolicy,
    });
  });

  app.get('/api/calls/history', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await resolveCurrentUser(req);
      const callsList = await listCallHistoryForUser(userRow.id);
      res.json({ calls: callsList });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load call history.';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/calls/active', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await resolveCurrentUser(req);
      await expireStaleCalls({ activeRoomCallIds: getActiveCallRoomIds() });
      const activeCalls = await listActiveCallsForUser(userRow.id);
      res.json({ calls: activeCalls });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load active calls.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/calls/start', requireAuth, async (req: AuthRequest, res) => {
    try {
      const parsed = startCallSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid call request.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const settings = await getSystemSettingsRow();
      if (settings.maintenanceMode && userRow.role !== 'admin') {
        res.status(503).json({ error: settings.maintenanceNotice || 'Pulse is currently in maintenance mode.' });
        return;
      }
      if (!settings.callsEnabled && userRow.role !== 'admin') {
        res.status(403).json({ error: 'Voice and video calling is temporarily disabled by the administrator.' });
        return;
      }
      const effectiveEnv = await getEffectiveIntegrationsEnv();
      const [result, iceServers] = await Promise.all([
        startCall({
          conversationId: parsed.data.conversationId,
          initiatorId: userRow.id,
          kind: parsed.data.kind,
          activeRoomCallIds: getActiveCallRoomIds(),
        }),
        resolveIceServersConfig({ env: effectiveEnv }),
      ]);

      // Seed in-memory call auth cache so live WebRTC signaling runs at 0 DB queries
      callAuthCache.setRoomMembers(result.call.id, result.memberIds);

      const roomSockets = await io.in(`call:${result.call.id}`).fetchSockets();
      const joinedRoomUserIds = new Set<number>();
      for (const rs of roomSockets) {
        const uid = (rs.data.user as { id?: number } | undefined)?.id;
        if (typeof uid === 'number') joinedRoomUserIds.add(uid);
      }

      const pushCallRecipientIds: number[] = [];
      for (const memberId of result.memberIds) {
        const personalized = await getCallByIdForUser(result.call.id, memberId);
        if (!personalized) continue;
        // Always ring recipients who are not already inside the live call room (even when reused)
        if (memberId !== userRow.id && (!result.reused || !joinedRoomUserIds.has(memberId))) {
          io.to(`user:${memberId}`).emit('call:incoming', personalized);
          pushCallRecipientIds.push(memberId);
        }
        io.to(`user:${memberId}`).emit('call:updated', personalized);
      }

      if (pushCallRecipientIds.length > 0) {
        void dispatchCallPushNotifications({
          callId: result.call.id,
          conversationId: result.call.conversationId,
          conversationTitle: result.call.conversationTitle,
          isGroup: result.call.isGroup,
          callerName: userRow.displayName,
          kind: result.call.kind,
          recipientUserIds: pushCallRecipientIds,
        }).catch(() => {});
      }

      const baseTransport = resolveCallTransportConfig({
        kind: result.call.kind,
        isGroup: result.call.isGroup,
        participantCount: result.memberIds.length,
        env: effectiveEnv,
      });
      const callTransport =
        baseTransport.cfRealtimeAvailable && sfuUpgradedCalls.has(result.call.id)
          ? { ...baseTransport, mode: 'cloudflare-sfu' as const }
          : baseTransport;

      res.status(201).json({
        call: result.call,
        reused: result.reused,
        iceServers,
        callTransport,
      });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to start call.';
      const status =
        msg === 'Forbidden' || msg.toLowerCase().includes('blocked')
          ? 403
          : msg.includes('Saved Notes')
            ? 400
            : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/calls/:id/join', requireAuth, async (req: AuthRequest, res) => {
    try {
      const callId = Number(req.params.id);
      if (!Number.isInteger(callId) || callId <= 0) {
        res.status(400).json({ error: 'Invalid call ID.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const videoEnabled =
        typeof req.body?.videoEnabled === 'boolean' ? req.body.videoEnabled : undefined;
      const effectiveEnv = await getEffectiveIntegrationsEnv();
      const [result, iceServers] = await Promise.all([
        joinCall(callId, userRow.id, { videoEnabled }),
        resolveIceServersConfig({ env: effectiveEnv }),
      ]);

      // Seed in-memory call auth cache so live WebRTC signaling runs at 0 DB queries
      callAuthCache.setRoomMembers(callId, result.memberIds);

      for (const memberId of result.memberIds) {
        const personalized = await getCallByIdForUser(callId, memberId);
        if (personalized) {
          io.to(`user:${memberId}`).emit('call:updated', personalized);
        }
      }
      // Dismiss ringing notification on the answering user's other devices
      void dispatchCallDismissPushNotifications(callId, [userRow.id]).catch(() => {});

      const baseTransport = resolveCallTransportConfig({
        kind: result.call.kind,
        isGroup: result.call.isGroup,
        participantCount: result.memberIds.length,
        env: effectiveEnv,
      });
      const callTransport =
        baseTransport.cfRealtimeAvailable && sfuUpgradedCalls.has(callId)
          ? { ...baseTransport, mode: 'cloudflare-sfu' as const }
          : baseTransport;

      res.json({ call: result.call, iceServers, callTransport });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to join call.';
      const status = msg === 'Forbidden' ? 403 : msg.includes('already ended') ? 409 : 500;
      res.status(status).json({ error: msg });
    }
  });

  // ---- Cloudflare Realtime SFU Server-Side Proxy Routes ----
  app.post('/api/calls/:id/cf-realtime/sessions', requireAuth, async (req: AuthRequest, res) => {
    try {
      const creds = getCloudflareRealtimeConfig(await getEffectiveIntegrationsEnv());
      if (!creds) {
        res.status(503).json({ error: 'Cloudflare Realtime SFU is not configured on this server.' });
        return;
      }
      const callId = Number(req.params.id);
      if (!Number.isInteger(callId) || callId <= 0) {
        res.status(400).json({ error: 'Invalid call ID.' });
        return;
      }
      const parsed = cfCreateSessionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid Cloudflare session payload.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const authorized = await ensureCallParticipant(callId, userRow.id);
      if (!authorized) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }

      const session = await createCloudflareSfuSession(creds, parsed.data?.sessionDescription);
      cfSessionRegistry.register(session.sessionId, callId, userRow.id);
      res.status(201).json(session);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to create Cloudflare Realtime session.';
      res.status(502).json({ error: msg });
    }
  });

  app.post(
    '/api/calls/:id/cf-realtime/sessions/:sessionId/tracks/new',
    requireAuth,
    async (req: AuthRequest, res) => {
      try {
        const creds = getCloudflareRealtimeConfig(await getEffectiveIntegrationsEnv());
        if (!creds) {
          res.status(503).json({ error: 'Cloudflare Realtime SFU is not configured on this server.' });
          return;
        }
        const callId = Number(req.params.id);
        const sessionId = String(req.params.sessionId ?? '');
        if (!Number.isInteger(callId) || callId <= 0 || !isValidCloudflareSessionId(sessionId)) {
          res.status(400).json({ error: 'Invalid call or session ID.' });
          return;
        }
        const parsed = cfAddTracksSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid tracks payload.' });
          return;
        }
        const userRow = await resolveCurrentUser(req);
        const authorized = await ensureCallParticipant(callId, userRow.id);
        if (!authorized || !cfSessionRegistry.isOwnedBy(sessionId, callId, userRow.id)) {
          res.status(403).json({ error: 'Forbidden' });
          return;
        }

        // Prevent cross-call track subscription: remote sessionIds must belong to this call
        for (const track of parsed.data.tracks) {
          if (track.location === 'remote') {
            if (!track.sessionId || !cfSessionRegistry.belongsToCall(track.sessionId, callId)) {
              res.status(403).json({ error: 'Remote track session is not part of this call.' });
              return;
            }
          }
        }

        const result = await addCloudflareSfuTracks(creds, sessionId, parsed.data);
        res.json(result);
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : 'Failed to negotiate Cloudflare tracks.';
        res.status(502).json({ error: msg });
      }
    },
  );

  app.put(
    '/api/calls/:id/cf-realtime/sessions/:sessionId/renegotiate',
    requireAuth,
    async (req: AuthRequest, res) => {
      try {
        const creds = getCloudflareRealtimeConfig(await getEffectiveIntegrationsEnv());
        if (!creds) {
          res.status(503).json({ error: 'Cloudflare Realtime SFU is not configured on this server.' });
          return;
        }
        const callId = Number(req.params.id);
        const sessionId = String(req.params.sessionId ?? '');
        if (!Number.isInteger(callId) || callId <= 0 || !isValidCloudflareSessionId(sessionId)) {
          res.status(400).json({ error: 'Invalid call or session ID.' });
          return;
        }
        const parsed = cfRenegotiateSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid renegotiation payload.' });
          return;
        }
        const userRow = await resolveCurrentUser(req);
        const authorized = await ensureCallParticipant(callId, userRow.id);
        if (!authorized || !cfSessionRegistry.isOwnedBy(sessionId, callId, userRow.id)) {
          res.status(403).json({ error: 'Forbidden' });
          return;
        }

        const result = await renegotiateCloudflareSfuSession(
          creds,
          sessionId,
          parsed.data.sessionDescription,
        );
        res.json(result);
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : 'Failed to renegotiate Cloudflare session.';
        res.status(502).json({ error: msg });
      }
    },
  );

  app.put(
    '/api/calls/:id/cf-realtime/sessions/:sessionId/tracks/close',
    requireAuth,
    async (req: AuthRequest, res) => {
      try {
        const creds = getCloudflareRealtimeConfig(await getEffectiveIntegrationsEnv());
        if (!creds) {
          res.status(503).json({ error: 'Cloudflare Realtime SFU is not configured on this server.' });
          return;
        }
        const callId = Number(req.params.id);
        const sessionId = String(req.params.sessionId ?? '');
        if (!Number.isInteger(callId) || callId <= 0 || !isValidCloudflareSessionId(sessionId)) {
          res.status(400).json({ error: 'Invalid call or session ID.' });
          return;
        }
        const parsed = cfCloseTracksSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid close-tracks payload.' });
          return;
        }
        const userRow = await resolveCurrentUser(req);
        const authorized = await ensureCallParticipant(callId, userRow.id);
        if (!authorized || !cfSessionRegistry.isOwnedBy(sessionId, callId, userRow.id)) {
          res.status(403).json({ error: 'Forbidden' });
          return;
        }

        const result = await closeCloudflareSfuTracks(creds, sessionId, parsed.data);
        res.json(result);
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : 'Failed to close Cloudflare tracks.';
        res.status(502).json({ error: msg });
      }
    },
  );

  app.post('/api/calls/:id/decline', requireAuth, async (req: AuthRequest, res) => {
    try {
      const callId = Number(req.params.id);
      if (!Number.isInteger(callId) || callId <= 0) {
        res.status(400).json({ error: 'Invalid call ID.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const result = await declineCall(callId, userRow.id);
      if (result.ended) {
        cleanupCallRuntimeState(callId);
      }

      for (const memberId of result.memberIds) {
        const personalized = await getCallByIdForUser(callId, memberId);
        if (!personalized) continue;
        io.to(`user:${memberId}`).emit(result.ended ? 'call:ended' : 'call:updated', personalized);
      }

      if (result.ended) {
        void dispatchCallDismissPushNotifications(callId, result.memberIds).catch(() => {});
        await emitCallSystemNotice(
          result.call.conversationId,
          result.call.initiatorId,
          `placed a ${result.call.kind} call · Declined`,
          result.memberIds,
        );
      }

      res.json({ call: result.call, ended: result.ended });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to decline call.';
      res.status(msg === 'Forbidden' ? 403 : 500).json({ error: msg });
    }
  });

  app.post('/api/calls/:id/end', requireAuth, async (req: AuthRequest, res) => {
    try {
      const callId = Number(req.params.id);
      if (!Number.isInteger(callId) || callId <= 0) {
        res.status(400).json({ error: 'Invalid call ID.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const result = await leaveOrEndCall(callId, userRow.id);
      if (result.ended) {
        cleanupCallRuntimeState(callId);
      }

      io.to(`call:${callId}`).emit('call:peer_left', { callId, userId: userRow.id });
      io.to(`call:${callId}`).emit('call:sfu_peer_left', { callId, userId: userRow.id });
      for (const memberId of result.memberIds) {
        const personalized = await getCallByIdForUser(callId, memberId);
        if (!personalized) continue;
        io.to(`user:${memberId}`).emit(result.ended ? 'call:ended' : 'call:updated', personalized);
      }

      if (result.ended) {
        void dispatchCallDismissPushNotifications(callId, result.memberIds).catch(() => {});
        const summary =
          result.call.durationSec > 0
            ? `${result.call.kind} call ended · ${formatCallDurationNotice(result.call.durationSec)}`
            : `missed a ${result.call.kind} call`;
        await emitCallSystemNotice(
          result.call.conversationId,
          result.call.initiatorId,
          summary,
          result.memberIds,
        );
      }

      res.json({ call: result.call, ended: result.ended });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to end call.';
      res.status(msg === 'Forbidden' ? 403 : 500).json({ error: msg });
    }
  });

  // ---- Phase 5: 24-Hour Status Stories ----
  app.get('/api/status', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await resolveCurrentUser(req);
      const feed = await listActiveStatusFeed(userRow.id);
      res.json(feed);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load status stories.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/status', requireAuth, async (req: AuthRequest, res) => {
    try {
      const parsed = createStatusSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid status payload.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const settings = await getSystemSettingsRow();
      if (settings.maintenanceMode && userRow.role !== 'admin') {
        res.status(503).json({ error: settings.maintenanceNotice || 'Pulse is currently in maintenance mode.' });
        return;
      }
      if (!settings.storiesEnabled && userRow.role !== 'admin') {
        res.status(403).json({ error: 'Status stories are temporarily disabled by the administrator.' });
        return;
      }
      const story = await createStatusStory({
        userId: userRow.id,
        kind: parsed.data.kind,
        caption: parsed.data.caption,
        background: parsed.data.background,
        mediaUploadId: parsed.data.mediaUploadId ?? null,
      });
      io.emit('status:updated', { userId: userRow.id, storyId: story.id });
      res.status(201).json({ story });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to publish status story.';
      const status =
        msg.includes('required') ||
        msg.includes('Invalid') ||
        msg.includes('empty') ||
        msg.includes('not found')
          ? 400
          : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/status/:id/view', requireAuth, async (req: AuthRequest, res) => {
    try {
      const storyId = Number(req.params.id);
      if (!Number.isInteger(storyId) || storyId <= 0) {
        res.status(400).json({ error: 'Invalid status ID.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const result = await markStatusStoryViewed(storyId, userRow.id);
      if (result.ownerUserId !== userRow.id) {
        io.to(`user:${result.ownerUserId}`).emit('status:viewed', {
          storyId,
          viewCount: result.viewCount,
        });
      }
      res.json({ ok: true, viewCount: result.viewCount });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to mark status viewed.';
      res.status(msg.includes('not found') ? 404 : 500).json({ error: msg });
    }
  });

  app.get('/api/status/:id/viewers', requireAuth, async (req: AuthRequest, res) => {
    try {
      const storyId = Number(req.params.id);
      if (!Number.isInteger(storyId) || storyId <= 0) {
        res.status(400).json({ error: 'Invalid status ID.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const viewers = await getStatusStoryViewers(storyId, userRow.id);
      res.json({ viewers });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load viewers.';
      const status = msg === 'Forbidden' ? 403 : msg.includes('not found') ? 404 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.delete('/api/status/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const storyId = Number(req.params.id);
      if (!Number.isInteger(storyId) || storyId <= 0) {
        res.status(400).json({ error: 'Invalid status ID.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      await deleteStatusStory(storyId, userRow.id);
      io.emit('status:updated', { userId: userRow.id, deletedStoryId: storyId });
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to delete status.';
      const status = msg === 'Forbidden' ? 403 : msg.includes('not found') ? 404 : 500;
      res.status(status).json({ error: msg });
    }
  });

  // ---- Phase 5: Broadcast Channels ----
  app.get('/api/channels', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await resolveCurrentUser(req);
      const q = typeof req.query['q'] === 'string' ? req.query['q'] : undefined;
      const list = await listChannelsForUser(userRow.id, q);
      res.json({ channels: list });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load channels.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/channels', requireAuth, async (req: AuthRequest, res) => {
    try {
      const parsed = createChannelSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid channel details.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const settings = await getSystemSettingsRow();
      if (settings.maintenanceMode && userRow.role !== 'admin') {
        res.status(503).json({ error: settings.maintenanceNotice || 'Pulse is currently in maintenance mode.' });
        return;
      }
      if (!settings.channelsEnabled && userRow.role !== 'admin') {
        res.status(403).json({ error: 'Creating channels is temporarily disabled by the administrator.' });
        return;
      }
      const channel = await createChannel({
        creatorId: userRow.id,
        name: parsed.data.name,
        handle: parsed.data.handle,
        description: parsed.data.description,
        category: parsed.data.category,
      });
      io.emit('channels:refresh');
      res.status(201).json({ channel });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to create channel.';
      const status = msg.includes('taken') ? 409 : msg.includes('handle') ? 400 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/channels/:id/follow', requireAuth, async (req: AuthRequest, res) => {
    try {
      const channelId = Number(req.params.id);
      if (!Number.isInteger(channelId) || channelId <= 0) {
        res.status(400).json({ error: 'Invalid channel ID.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      await followChannel(channelId, userRow.id);
      io.to(`user:${userRow.id}`).emit('channels:refresh');
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to follow channel.';
      res.status(msg.includes('not found') ? 404 : 500).json({ error: msg });
    }
  });

  app.delete('/api/channels/:id/follow', requireAuth, async (req: AuthRequest, res) => {
    try {
      const channelId = Number(req.params.id);
      if (!Number.isInteger(channelId) || channelId <= 0) {
        res.status(400).json({ error: 'Invalid channel ID.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      await unfollowChannel(channelId, userRow.id);
      io.to(`user:${userRow.id}`).emit('channels:refresh');
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to unfollow channel.';
      res.status(msg.includes('owners cannot') ? 400 : 500).json({ error: msg });
    }
  });

  app.patch('/api/channels/:id/mute', requireAuth, async (req: AuthRequest, res) => {
    try {
      const channelId = Number(req.params.id);
      if (!Number.isInteger(channelId) || channelId <= 0) {
        res.status(400).json({ error: 'Invalid channel ID.' });
        return;
      }
      const parsed = channelMuteSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Muted boolean is required.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const muted = await setChannelMute(channelId, userRow.id, parsed.data.muted);
      res.json({ ok: true, muted });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to update mute setting.';
      res.status(msg.includes('Follow') ? 400 : 500).json({ error: msg });
    }
  });

  app.delete('/api/channels/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const channelId = Number(req.params.id);
      if (!Number.isInteger(channelId) || channelId <= 0) {
        res.status(400).json({ error: 'Invalid channel ID.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      await deleteChannel(channelId, userRow.id);
      io.emit('channels:refresh');
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to delete channel.';
      const status = msg === 'Forbidden' ? 403 : msg.includes('not found') ? 404 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.get('/api/channels/:id/posts', requireAuth, async (req: AuthRequest, res) => {
    try {
      const channelId = Number(req.params.id);
      if (!Number.isInteger(channelId) || channelId <= 0) {
        res.status(400).json({ error: 'Invalid channel ID.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const posts = await listChannelPosts(channelId, userRow.id);
      res.json({ posts });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load channel posts.';
      res.status(msg.includes('not found') ? 404 : 500).json({ error: msg });
    }
  });

  app.post('/api/channels/:id/posts', requireAuth, async (req: AuthRequest, res) => {
    try {
      const channelId = Number(req.params.id);
      if (!Number.isInteger(channelId) || channelId <= 0) {
        res.status(400).json({ error: 'Invalid channel ID.' });
        return;
      }
      const parsed = createChannelPostSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid post payload.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const post = await createChannelPost({
        channelId,
        authorId: userRow.id,
        kind: parsed.data.kind,
        body: parsed.data.body,
        mediaUploadId: parsed.data.mediaUploadId ?? null,
      });
      io.to(`channel:${channelId}`).emit('channel:post', post);
      io.emit('channels:refresh');
      res.status(201).json({ post });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to publish post.';
      const status = msg.includes('Only channel')
        ? 403
        : msg.includes('not found') || msg.includes('empty')
          ? 400
          : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.delete('/api/channels/:id/posts/:postId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const channelId = Number(req.params.id);
      const postId = Number(req.params.postId);
      if (!Number.isInteger(channelId) || !Number.isInteger(postId)) {
        res.status(400).json({ error: 'Invalid channel or post ID.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      await deleteChannelPost(channelId, postId, userRow.id);
      io.to(`channel:${channelId}`).emit('channel:post_deleted', { channelId, postId });
      io.emit('channels:refresh');
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to delete post.';
      res.status(msg === 'Forbidden' ? 403 : 500).json({ error: msg });
    }
  });

  app.post('/api/channels/posts/:postId/react', requireAuth, async (req: AuthRequest, res) => {
    try {
      const postId = Number(req.params.postId);
      if (!Number.isInteger(postId) || postId <= 0) {
        res.status(400).json({ error: 'Invalid post ID.' });
        return;
      }
      const parsed = reactSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid reaction emoji is required.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const result = await toggleChannelPostReaction(postId, userRow.id, parsed.data.emoji);
      io.to(`channel:${result.channelId}`).emit('channel:reaction', {
        channelId: result.channelId,
        postId: result.postId,
      });
      res.json({ reactions: result.reactions });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to update reaction.';
      res.status(msg.includes('not found') ? 404 : 500).json({ error: msg });
    }
  });

  // ---- Phase 4: E2EE Key Directory, Two-Step Verification, App Lock, Disappearing Messages, Block/Report & Encrypted Backups ----
  app.put('/api/keys/bundle', requireAuth, async (req: AuthRequest, res) => {
    try {
      const parsed = deviceKeyBundleSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid key bundle.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const bundle = await upsertDeviceKeyBundle({
        userId: userRow.id,
        deviceId: parsed.data.deviceId,
        deviceLabel: parsed.data.deviceLabel,
        identityPublicKeyJwk: parsed.data.identityPublicKeyJwk,
        fingerprint: parsed.data.fingerprint,
      });
      io.emit('keys:updated', { userId: userRow.id });
      res.json({ bundle });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to publish encryption key.';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/keys/user/:userId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const targetUserId = Number(req.params.userId);
      if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      await resolveCurrentUser(req);
      const bundles = await getUserKeyBundles(targetUserId);
      res.json({ bundles });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load encryption keys.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/security/pin', requireAuth, async (req: AuthRequest, res) => {
    try {
      const parsed = twoStepPinSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid 6-digit PIN.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const updated = await setUserTwoStepPin(
        userRow.id,
        parsed.data.pin,
        parsed.data.hint ?? null,
        parsed.data.enableAppLock,
      );
      const mapped = mapUserRow(updated, getOnlineUserIds(), true);
      io.to(`user:${updated.id}`).emit('profile:updated', mapped);
      res.json({ user: mapped });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to save Two-Step PIN.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/security/pin/verify', requireAuth, async (req: AuthRequest, res) => {
    try {
      const parsed = verifyPinSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Enter a 6-digit PIN.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const valid = await verifyUserPin(userRow.id, parsed.data.pin);
      if (!valid) {
        res.status(401).json({ ok: false, error: 'Incorrect PIN. Please try again.' });
        return;
      }
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'PIN verification failed.';
      res.status(500).json({ error: msg });
    }
  });

  app.delete('/api/security/pin', requireAuth, async (req: AuthRequest, res) => {
    try {
      const parsed = verifyPinSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Enter your current 6-digit PIN to disable verification.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const updated = await disableUserTwoStepPin(userRow.id, parsed.data.pin);
      const mapped = mapUserRow(updated, getOnlineUserIds(), true);
      io.to(`user:${updated.id}`).emit('profile:updated', mapped);
      res.json({ user: mapped });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to disable Two-Step PIN.';
      res.status(msg.includes('Incorrect PIN') ? 401 : 500).json({ error: msg });
    }
  });

  app.patch('/api/security/applock', requireAuth, async (req: AuthRequest, res) => {
    try {
      const parsed = appLockPatchSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid App Lock settings.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const updated = await updateAppLockSettings(userRow.id, parsed.data);
      const mapped = mapUserRow(updated, getOnlineUserIds(), true);
      io.to(`user:${updated.id}`).emit('profile:updated', mapped);
      res.json({ user: mapped });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to update App Lock settings.';
      res.status(msg.includes('PIN') ? 400 : 500).json({ error: msg });
    }
  });

  app.patch('/api/conversations/:id/disappearing', requireAuth, async (req: AuthRequest, res) => {
    try {
      const conversationId = Number(req.params.id);
      if (!Number.isInteger(conversationId) || conversationId <= 0) {
        res.status(400).json({ error: 'Invalid conversation ID.' });
        return;
      }
      const parsed = disappearingPatchSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid disappearing timer is required.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const result = await setConversationDisappearingTtl(
        conversationId,
        userRow.id,
        parsed.data.ttlSec,
      );
      const label =
        result.ttlSec === 0
          ? 'turned off disappearing messages.'
          : result.ttlSec === 300
            ? 'set disappearing messages to 5 minutes.'
            : result.ttlSec === 86400
              ? 'set disappearing messages to 24 hours.'
              : result.ttlSec === 604800
                ? 'set disappearing messages to 7 days.'
                : 'set disappearing messages to 90 days.';
      const { message } = await createMessage({
        conversationId,
        senderId: userRow.id,
        clientMsgId: `disappear-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        type: 'system',
        body: `${userRow.displayName} ${label}`,
        onlineUserIds: getOnlineUserIds(),
      });
      io.to(`conv:${conversationId}`).emit('message:new', message);
      for (const mid of result.memberIds) {
        io.to(`user:${mid}`).emit('conversations:refresh');
      }
      res.json({ ok: true, ttlSec: result.ttlSec });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to update disappearing timer.';
      const status =
        msg === 'Forbidden' || msg.includes('Only group admins')
          ? 403
          : msg.includes('Invalid')
            ? 400
            : msg.includes('not found')
              ? 404
              : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.get('/api/safety/blocks', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await resolveCurrentUser(req);
      const blocked = await listBlockedUsers(userRow.id);
      res.json({ blocked });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load blocked contacts.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/safety/blocks/:userId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const targetUserId = Number(req.params.userId);
      if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      await blockUser(userRow.id, targetUserId);
      io.to(`user:${userRow.id}`).emit('conversations:refresh');
      io.to(`user:${targetUserId}`).emit('conversations:refresh');
      res.status(201).json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to block contact.';
      res.status(msg.includes('yourself') ? 400 : 500).json({ error: msg });
    }
  });

  app.delete('/api/safety/blocks/:userId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const targetUserId = Number(req.params.userId);
      if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      await unblockUser(userRow.id, targetUserId);
      io.to(`user:${userRow.id}`).emit('conversations:refresh');
      io.to(`user:${targetUserId}`).emit('conversations:refresh');
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to unblock contact.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/safety/reports', requireAuth, async (req: AuthRequest, res) => {
    try {
      const parsed = safetyReportSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid report payload.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const result = await createSafetyReport({
        reporterId: userRow.id,
        targetUserId: parsed.data.targetUserId ?? null,
        conversationId: parsed.data.conversationId ?? null,
        messageId: parsed.data.messageId ?? null,
        reason: parsed.data.reason,
        details: parsed.data.details,
        alsoBlock: parsed.data.alsoBlock,
      });
      if (result.blocked && parsed.data.targetUserId) {
        io.to(`user:${userRow.id}`).emit('conversations:refresh');
        io.to(`user:${parsed.data.targetUserId}`).emit('conversations:refresh');
      }
      // Notify all connected admins in real time
      const hydratedReport = await getAdminSafetyReportById(result.id);
      if (hydratedReport) {
        io.to('admins').emit('admin:report_new', hydratedReport);
      }
      res.status(201).json({ ok: true, reportId: result.id, blocked: result.blocked });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to submit safety report.';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/backups/latest', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await resolveCurrentUser(req);
      const backup = await getLatestEncryptedBackup(userRow.id);
      res.json({ backup });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load encrypted backup.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/backups', requireAuth, async (req: AuthRequest, res) => {
    try {
      const parsed = encryptedBackupSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid encrypted backup payload.' });
        return;
      }
      const userRow = await resolveCurrentUser(req);
      const backup = await saveEncryptedBackup(userRow.id, parsed.data);
      res.status(201).json({ backup });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to save encrypted backup.';
      res.status(500).json({ error: msg });
    }
  });

  app.delete('/api/backups', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await resolveCurrentUser(req);
      await deleteEncryptedBackups(userRow.id);
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to delete encrypted backup.';
      res.status(500).json({ error: msg });
    }
  });

  // ---- Admin System Management Console APIs ----
  app.get('/api/admin/overview', requireAdmin, async (_req: AuthRequest, res) => {
    try {
      const stats = await getAdminOverviewStats(getOnlineUserIds());
      res.json({ stats });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load admin overview.';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/admin/users', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      const rawFilter = typeof req.query.filter === 'string' ? req.query.filter : 'all';
      const filter = (['all', 'admins', 'verified', 'suspended', 'online', 'warned'].includes(rawFilter)
        ? rawFilter
        : 'all') as 'all' | 'admins' | 'verified' | 'suspended' | 'online' | 'warned';
      const usersList = await listAdminUsers(q, filter, getOnlineUserIds());
      res.json({ users: usersList });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load users.';
      res.status(500).json({ error: msg });
    }
  });

  app.patch('/api/admin/users/:id', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const targetUserId = Number(req.params.id);
      if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      const parsed = adminUserPatchSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid user update.' });
        return;
      }
      const adminRow = await resolveCurrentUser(req);
      const updated = await adminUpdateUser(adminRow.id, targetUserId, parsed.data);
      const onlineIds = getOnlineUserIds();
      const mapped = mapUserRow(updated, onlineIds, true);
      if (parsed.data.isSuspended) {
        io.in(`user:${targetUserId}`).disconnectSockets(true);
      } else {
        io.to(`user:${targetUserId}`).emit('profile:updated', mapped);
      }
      if (parsed.data.verified !== undefined) {
        io.emit('user:verified', {
          userId: targetUserId,
          verified: Boolean(updated.verified),
        });
      }
      res.json({ user: mapped });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to update user.';
      const status = msg.includes('cannot') ? 400 : msg.includes('not found') ? 404 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/admin/users/:id/warn', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const targetUserId = Number(req.params.id);
      if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      const parsed = adminWarnSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Warning message required.' });
        return;
      }
      const adminRow = await resolveCurrentUser(req);
      const { user, warningMessage } = await adminWarnUser(adminRow.id, targetUserId, parsed.data.message);
      io.to(`user:${targetUserId}`).emit('admin:warning', {
        message: warningMessage,
        warningCount: user.warningCount,
        issuedAt: new Date().toISOString(),
      });
      res.json({ ok: true, warningCount: user.warningCount });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to warn user.';
      const status = msg.includes('cannot') || msg.includes('required') ? 400 : msg.includes('not found') ? 404 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/admin/users/:id/revoke-sessions', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const targetUserId = Number(req.params.id);
      if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      const adminRow = await resolveCurrentUser(req);
      await revokeAllUserSessions(targetUserId);
      io.in(`user:${targetUserId}`).disconnectSockets(true);
      await recordAdminAudit({
        adminId: adminRow.id,
        action: 'user.sessions_revoked',
        targetType: 'user',
        targetId: targetUserId,
        summary: `Revoked all active sessions for user #${targetUserId}`,
      });
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to revoke sessions.';
      res.status(500).json({ error: msg });
    }
  });

  app.delete('/api/admin/users/:id', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const targetUserId = Number(req.params.id);
      if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      const adminRow = await resolveCurrentUser(req);
      await adminDeleteUser(adminRow.id, targetUserId);
      io.in(`user:${targetUserId}`).disconnectSockets(true);
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to delete user.';
      const status = msg.includes('cannot') ? 400 : msg.includes('not found') ? 404 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.get('/api/admin/settings', requireAdmin, async (_req: AuthRequest, res) => {
    try {
      const row = await getSystemSettingsRow();
      res.json({ settings: mapSystemSettingsDTO(row) });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load settings.';
      res.status(500).json({ error: msg });
    }
  });

  app.patch('/api/admin/settings', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const parsed = adminSettingsPatchSchema.safeParse(req.body);
      if (!parsed.success) {
        res
          .status(400)
          .json({ error: parsed.error.issues[0]?.message ?? 'Invalid system settings.' });
        return;
      }
      const adminRow = await resolveCurrentUser(req);
      const updated = await updateSystemSettings(adminRow.id, parsed.data);
      const publicConfig = await getPublicAppConfig();
      io.emit('system:config_updated', publicConfig);
      res.json({ settings: updated, appConfig: publicConfig });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to update system settings.';
      const isValidationErr =
        msg.includes('URL') ||
        msg.includes('Metered') ||
        msg.includes('TURN') ||
        msg.includes('CDN');
      res.status(isValidationErr ? 400 : 500).json({ error: msg });
    }
  });

  app.post('/api/admin/integrations/test', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const parsed = adminIntegrationTestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Select a valid API integration provider to test.' });
        return;
      }
      const adminRow = await resolveCurrentUser(req);
      const effectiveEnv = await getEffectiveIntegrationsEnv();
      const result = await testIntegrationConnection(parsed.data.provider, effectiveEnv);
      await recordAdminAudit({
        adminId: adminRow.id,
        action: 'integrations.tested',
        targetType: 'system',
        summary: `Tested ${parsed.data.provider} (${result.ok ? 'OK' : 'FAILED'}, ${result.latencyMs}ms)`,
      });
      res.json(result);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Integration test failed.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/admin/smtp/test', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const parsed = adminSmtpTestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid email address.' });
        return;
      }
      const adminRow = await resolveCurrentUser(req);
      const recipient = parsed.data.to || adminRow.email;
      const { settings, smtp } = await getResolvedSmtpConfig();
      await sendTestSmtpEmail({
        smtp,
        to: recipient,
        appName: settings.appName,
        appDomain: settings.appDomain,
      });
      await recordAdminAudit({
        adminId: adminRow.id,
        action: 'smtp.tested',
        targetType: 'system',
        summary: `Verified SMTP connection and sent test email to ${recipient}`,
      });
      res.json({ ok: true, sentTo: recipient });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'SMTP connection test failed.';
      res.status(400).json({ error: msg });
    }
  });

  app.get('/api/admin/reports', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const rawStatus = typeof req.query.status === 'string' ? req.query.status : 'all';
      const status = (['all', 'open', 'resolved', 'dismissed'].includes(rawStatus)
        ? rawStatus
        : 'all') as 'all' | 'open' | 'resolved' | 'dismissed';
      const rawSeverity = typeof req.query.severity === 'string' ? req.query.severity : 'all';
      const severity = (['all', 'low', 'medium', 'high', 'critical'].includes(rawSeverity)
        ? rawSeverity
        : 'all') as 'all' | 'low' | 'medium' | 'high' | 'critical';
      const reports = await listAdminSafetyReports(status, severity);
      res.json({ reports });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load safety reports.';
      res.status(500).json({ error: msg });
    }
  });

  app.patch('/api/admin/reports/:id', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const reportId = Number(req.params.id);
      if (!Number.isInteger(reportId) || reportId <= 0) {
        res.status(400).json({ error: 'Invalid report ID.' });
        return;
      }
      const parsed = adminReportPatchSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid report update.' });
        return;
      }
      const adminRow = await resolveCurrentUser(req);
      const result = await adminUpdateSafetyReport(adminRow.id, reportId, parsed.data);

      if (result.warnedTarget) {
        io.to(`user:${result.warnedTarget.userId}`).emit('admin:warning', {
          message: result.warnedTarget.message,
          warningCount: result.warnedTarget.warningCount,
          issuedAt: new Date().toISOString(),
        });
      }
      if (result.deletedMessage) {
        io.to(`conv:${result.deletedMessage.conversationId}`).emit('message:deleted', {
          conversationId: result.deletedMessage.conversationId,
          messageId: result.deletedMessage.messageId,
          deletedForEveryoneAt: new Date().toISOString(),
        });
        io.to(`conv:${result.deletedMessage.conversationId}`).emit('conversations:refresh');
      }
      if (result.suspendedTargetId) {
        io.in(`user:${result.suspendedTargetId}`).disconnectSockets(true);
      }
      io.to('admins').emit('admin:reports_refresh', { reportId });
      res.json({ ok: true, report: result.report });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to update report.';
      const status = msg.includes('not found') ? 404 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.get('/api/admin/announcements', requireAdmin, async (_req: AuthRequest, res) => {
    try {
      const announcements = await listSystemAnnouncements(false);
      res.json({ announcements });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load announcements.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/admin/announcements', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const parsed = adminAnnouncementSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid announcement.' });
        return;
      }
      const adminRow = await resolveCurrentUser(req);
      const announcement = await createSystemAnnouncement(adminRow.id, parsed.data);
      const publicConfig = await getPublicAppConfig();
      io.emit('system:config_updated', publicConfig);
      res.status(201).json({ announcement });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to publish announcement.';
      res.status(400).json({ error: msg });
    }
  });

  app.patch('/api/admin/announcements/:id', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const announcementId = Number(req.params.id);
      if (!Number.isInteger(announcementId) || announcementId <= 0) {
        res.status(400).json({ error: 'Invalid announcement ID.' });
        return;
      }
      const parsed = adminAnnouncementToggleSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid status.' });
        return;
      }
      const adminRow = await resolveCurrentUser(req);
      await toggleSystemAnnouncement(adminRow.id, announcementId, parsed.data.active);
      const publicConfig = await getPublicAppConfig();
      io.emit('system:config_updated', publicConfig);
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to update announcement.';
      res.status(msg.includes('not found') ? 404 : 500).json({ error: msg });
    }
  });

  app.delete('/api/admin/announcements/:id', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const announcementId = Number(req.params.id);
      if (!Number.isInteger(announcementId) || announcementId <= 0) {
        res.status(400).json({ error: 'Invalid announcement ID.' });
        return;
      }
      const adminRow = await resolveCurrentUser(req);
      await deleteSystemAnnouncement(adminRow.id, announcementId);
      const publicConfig = await getPublicAppConfig();
      io.emit('system:config_updated', publicConfig);
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to delete announcement.';
      res.status(msg.includes('not found') ? 404 : 500).json({ error: msg });
    }
  });

  app.get('/api/admin/calls/active', requireAdmin, async (_req: AuthRequest, res) => {
    try {
      const callsList = await listAdminActiveCalls();
      res.json({ calls: callsList });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load active calls.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/admin/calls/:id/end', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const callId = Number(req.params.id);
      if (!Number.isInteger(callId) || callId <= 0) {
        res.status(400).json({ error: 'Invalid call ID.' });
        return;
      }
      const adminRow = await resolveCurrentUser(req);
      const { conversationId } = await adminForceEndCall(adminRow.id, callId);
      cleanupCallRuntimeState(callId);
      const memberIds = await getConversationMemberIds(conversationId);
      for (const memberId of memberIds) {
        const personalized = await getCallByIdForUser(callId, memberId);
        if (personalized) {
          io.to(`user:${memberId}`).emit('call:ended', personalized);
        }
      }
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to terminate call.';
      res.status(msg.includes('not found') ? 404 : 500).json({ error: msg });
    }
  });

  app.get('/api/admin/content', requireAdmin, async (_req: AuthRequest, res) => {
    try {
      const items = await listAdminContentGroups();
      res.json({ items });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load groups and channels.';
      res.status(500).json({ error: msg });
    }
  });

  app.delete('/api/admin/content/:type/:id', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const contentType = req.params.type === 'channel' ? 'channel' : req.params.type === 'group' ? 'group' : null;
      const contentId = Number(req.params.id);
      if (!contentType || !Number.isInteger(contentId) || contentId <= 0) {
        res.status(400).json({ error: 'Invalid content type or ID.' });
        return;
      }
      const adminRow = await resolveCurrentUser(req);
      await adminDeleteContentGroup(adminRow.id, contentType, contentId);
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to remove content.';
      const status = msg.includes('not found') ? 404 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/admin/maintenance/purge', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const adminRow = await resolveCurrentUser(req);
      await Promise.all([
        purgeExpiredStatusStories(),
        purgeExpiredMessages(),
        purgeExpiredOtpAndSessions(),
      ]);
      await recordAdminAudit({
        adminId: adminRow.id,
        action: 'maintenance.purge',
        targetType: 'system',
        summary: 'Purged expired status stories, disappearing messages, OTP codes, and sessions',
      });
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Purge failed.';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/admin/audit', requireAdmin, async (_req: AuthRequest, res) => {
    try {
      const logs = await listAdminAuditLogs(120);
      res.json({ logs });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load audit logs.';
      res.status(500).json({ error: msg });
    }
  });

  // ---- Socket.IO Real-Time Layer ----
  io.use(async (socket, next) => {
    try {
      const authToken =
        typeof socket.handshake.auth?.token === 'string' ? socket.handshake.auth.token : '';
      const cookies = parseCookieHeader(socket.handshake.headers.cookie);
      const token = authToken || cookies[SESSION_COOKIE_NAME] || '';
      if (!token) {
        next(new Error('Unauthorized'));
        return;
      }
      const userRow = await resolveSessionByToken(token);
      if (!userRow) {
        next(new Error('Unauthorized'));
        return;
      }
      socket.data.user = userRow;
      next();
    } catch (error) {
      console.error('Socket auth failed:', error);
      next(new Error('Unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    const userRow = socket.data.user as { id: number; role: string; showLastSeen: boolean };
    const userId = userRow.id;

    // Cancel any pending disconnect call-cleanup grace timer on fast mobile/network reconnect
    const pendingCleanup = pendingDisconnectCallTimers.get(userId);
    if (pendingCleanup) {
      clearTimeout(pendingCleanup);
      pendingDisconnectCallTimers.delete(userId);
    }

    // Register socket in presence map synchronously
    const existingSet = onlineSockets.get(userId) ?? new Set<string>();
    const wasOffline = existingSet.size === 0;
    existingSet.add(socket.id);
    onlineSockets.set(userId, existingSet);

    // Join personal & admin rooms immediately so incoming calls and call:signal arrive with zero race
    void socket.join(`user:${userId}`);
    if (userRow.role === 'admin') {
      void socket.join('admins');
    }

    // IMPORTANT: Run async DB conversation sync in the background AFTER all socket.on listeners
    // are registered below, so events emitted immediately on connect (like call:join_room) are NEVER dropped.
    void (async () => {
      try {
        const convIds = await getUserConversationIds(userId);
        for (const convId of convIds) {
          await socket.join(`conv:${convId}`);
        }

        // Mark undelivered messages as delivered upon reconnect
        const deliveredGroups = await markPendingMessagesDeliveredForUser(userId);
        for (const group of deliveredGroups) {
          io.to(`conv:${group.conversationId}`).emit('message:delivered', {
            conversationId: group.conversationId,
            messageIds: group.messageIds,
            userId,
          });
        }

        if (wasOffline && userRow.showLastSeen) {
          for (const convId of convIds) {
            socket.to(`conv:${convId}`).emit('presence:update', {
              userId,
              online: true,
              lastSeenAt: new Date().toISOString(),
            });
          }
        }
      } catch (err) {
        console.error('Background socket room sync failed:', err);
      }
    })();

    socket.on('conversation:join', async (payload: { conversationId?: number }) => {
      const conversationId = Number(payload?.conversationId);
      if (!Number.isInteger(conversationId) || conversationId <= 0) return;
      const allowed = await isConversationMember(conversationId, userId);
      if (allowed) {
        await socket.join(`conv:${conversationId}`);
      }
    });

    socket.on(
      'message:send',
      async (
        payload: unknown,
        ack?: (response: { ok: boolean; message?: unknown; error?: string }) => void,
      ) => {
        try {
          const parsed = sendMessageSchema.safeParse(payload);
          if (!parsed.success) {
            ack?.({ ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid message.' });
            return;
          }
          const allowed = await isConversationMember(parsed.data.conversationId, userId);
          if (!allowed) {
            ack?.({ ok: false, error: 'Forbidden' });
            return;
          }

          const { message, duplicate, memberIds } = await createMessage({
            conversationId: parsed.data.conversationId,
            senderId: userId,
            clientMsgId: parsed.data.clientMsgId,
            type: parsed.data.type,
            body: parsed.data.body,
            encrypted: parsed.data.encrypted ?? false,
            ciphertext: parsed.data.ciphertext ?? null,
            metadata: parsed.data.metadata ?? null,
            mentions: parsed.data.mentions ?? [],
            uploadId: parsed.data.uploadId ?? null,
            replyToId: parsed.data.replyToId ?? null,
            forwardedFromId: parsed.data.forwardedFromId ?? null,
            isForwarded: parsed.data.isForwarded ?? false,
            onlineUserIds: getOnlineUserIds(),
          });

          ack?.({ ok: true, message });

          if (!duplicate) {
            io.to(`conv:${parsed.data.conversationId}`).emit('message:new', message);
            for (const memberId of memberIds) {
              io.to(`user:${memberId}`).emit('conversations:refresh');
            }
          }
        } catch (error: unknown) {
          const msg = error instanceof Error ? error.message : 'Failed to send message';
          ack?.({ ok: false, error: msg });
        }
      },
    );

    socket.on('message:read', async (payload: { conversationId?: number }) => {
      const conversationId = Number(payload?.conversationId);
      if (!Number.isInteger(conversationId) || conversationId <= 0) return;
      const allowed = await isConversationMember(conversationId, userId);
      if (!allowed) return;

      const result = await markConversationRead(userId, conversationId);
      if (result.messageIds.length > 0 && result.showReadReceipts) {
        io.to(`conv:${conversationId}`).emit('message:read', {
          conversationId,
          messageIds: result.messageIds,
          readerId: userId,
          readAt: new Date().toISOString(),
        });
      }
      io.to(`user:${userId}`).emit('conversations:refresh');
    });

    socket.on('typing:start', async (payload: { conversationId?: number }) => {
      const conversationId = Number(payload?.conversationId);
      if (!Number.isInteger(conversationId) || conversationId <= 0) return;
      const allowed = await isConversationMember(conversationId, userId);
      if (!allowed) return;
      socket.to(`conv:${conversationId}`).emit('typing:update', {
        conversationId,
        userId,
        isTyping: true,
      });
    });

    socket.on('typing:stop', async (payload: { conversationId?: number }) => {
      const conversationId = Number(payload?.conversationId);
      if (!Number.isInteger(conversationId) || conversationId <= 0) return;
      const allowed = await isConversationMember(conversationId, userId);
      if (!allowed) return;
      socket.to(`conv:${conversationId}`).emit('typing:update', {
        conversationId,
        userId,
        isTyping: false,
      });
    });

    // ---- Phase 3: WebRTC Call Signaling ----
    socket.on(
      'call:join_room',
      async (
        payload: {
          callId?: number;
          muted?: boolean;
          videoEnabled?: boolean;
          screenSharing?: boolean;
        },
        ack?: (response: {
          ok: boolean;
          peers?: Array<{
            userId: number;
            displayName: string;
            avatarUrl: string | null;
            muted: boolean;
            videoEnabled: boolean;
            screenSharing: boolean;
          }>;
          error?: string;
        }) => void,
      ) => {
        try {
          const callId = Number(payload?.callId);
          if (!Number.isInteger(callId) || callId <= 0) {
            ack?.({ ok: false, error: 'Invalid call ID.' });
            return;
          }
          if (!callAuthCache.isParticipantCached(callId, userId)) {
            const { authorized } = await isCallParticipantAuthorized(callId, userId);
            if (!authorized) {
              ack?.({ ok: false, error: 'Forbidden' });
              return;
            }
            callAuthCache.grantParticipant(callId, userId);
          }

          const roomName = `call:${callId}`;
          const mediaState = {
            callId,
            muted: Boolean(payload?.muted),
            videoEnabled: Boolean(payload?.videoEnabled),
            screenSharing: Boolean(payload?.screenSharing),
          };
          socket.data.activeCall = mediaState;

          // Gather existing peers already in this call room before joining
          const existingSockets = await io.in(roomName).fetchSockets();
          const existingPeersMap = new Map<
            number,
            {
              userId: number;
              displayName: string;
              avatarUrl: string | null;
              muted: boolean;
              videoEnabled: boolean;
              screenSharing: boolean;
            }
          >();

          for (const remoteSocket of existingSockets) {
            const remoteUser = remoteSocket.data.user as
              | { id: number; displayName?: string; avatarUrl?: string | null }
              | undefined;
            if (!remoteUser || remoteUser.id === userId) continue;
            const remoteState = remoteSocket.data.activeCall as
              | { muted?: boolean; videoEnabled?: boolean; screenSharing?: boolean }
              | undefined;
            existingPeersMap.set(remoteUser.id, {
              userId: remoteUser.id,
              displayName: remoteUser.displayName ?? 'Pulse User',
              avatarUrl: remoteUser.avatarUrl ?? null,
              muted: Boolean(remoteState?.muted),
              videoEnabled: Boolean(remoteState?.videoEnabled),
              screenSharing: Boolean(remoteState?.screenSharing),
            });
          }

          await socket.join(roomName);
          const peersList = Array.from(existingPeersMap.values());

          // Return roster immediately via ack AND emit call:room_peers for compatibility
          ack?.({ ok: true, peers: peersList });
          if (peersList.length > 0) {
            socket.emit('call:room_peers', {
              callId,
              peers: peersList,
            });
          }

          const fullUser = socket.data.user as {
            id: number;
            displayName?: string;
            avatarUrl?: string | null;
          };
          socket.to(roomName).emit('call:peer_ready', {
            callId,
            userId,
            displayName: fullUser.displayName ?? 'Pulse User',
            avatarUrl: fullUser.avatarUrl ?? null,
            muted: mediaState.muted,
            videoEnabled: mediaState.videoEnabled,
            screenSharing: mediaState.screenSharing,
          });
        } catch (err) {
          console.error('call:join_room failed:', err);
          ack?.({ ok: false, error: 'Could not join call room.' });
        }
      },
    );

    socket.on('call:leave_room', async (payload: { callId?: number; silent?: boolean }) => {
      const callId = Number(payload?.callId);
      if (!Number.isInteger(callId) || callId <= 0) return;
      if (socket.data.activeCall?.callId === callId) {
        socket.data.activeCall = undefined;
      }
      await socket.leave(`call:${callId}`);
      if (!payload?.silent) {
        socket.to(`call:${callId}`).emit('call:peer_left', { callId, userId });
      }
    });

    socket.on(
      'call:signal',
      async (payload: {
        callId?: number;
        targetUserId?: number;
        description?: { type?: unknown; sdp?: unknown } | null;
        candidate?: {
          candidate?: unknown;
          sdpMid?: unknown;
          sdpMLineIndex?: unknown;
          usernameFragment?: unknown;
        } | null;
        iceRestart?: boolean;
      }) => {
        const callId = Number(payload?.callId);
        const targetUserId = Number(payload?.targetUserId);
        if (
          !Number.isInteger(callId) ||
          callId <= 0 ||
          !Number.isInteger(targetUserId) ||
          targetUserId <= 0 ||
          targetUserId === userId
        ) {
          return;
        }

        // Validate SDP description / ICE candidate payload shapes and bounds
        let safeDescription: { type: string; sdp?: string } | null = null;
        if (payload.description && typeof payload.description === 'object') {
          const descType = payload.description.type;
          const descSdp = payload.description.sdp;
          if (
            typeof descType !== 'string' ||
            !['offer', 'answer', 'pranswer', 'rollback'].includes(descType)
          ) {
            return;
          }
          if (descSdp !== undefined && (typeof descSdp !== 'string' || descSdp.length > 131_072)) {
            return;
          }
          safeDescription = {
            type: descType,
            ...(typeof descSdp === 'string' ? { sdp: descSdp } : {}),
          };
        }

        let safeCandidate: Record<string, unknown> | null = null;
        if (payload.candidate && typeof payload.candidate === 'object') {
          const candStr = payload.candidate.candidate;
          if (typeof candStr !== 'string' || candStr.length > 4096) {
            return;
          }
          safeCandidate = {
            candidate: candStr,
            ...(typeof payload.candidate.sdpMid === 'string' || payload.candidate.sdpMid === null
              ? { sdpMid: payload.candidate.sdpMid }
              : {}),
            ...(typeof payload.candidate.sdpMLineIndex === 'number' ||
            payload.candidate.sdpMLineIndex === null
              ? { sdpMLineIndex: payload.candidate.sdpMLineIndex }
              : {}),
            ...(typeof payload.candidate.usernameFragment === 'string' ||
            payload.candidate.usernameFragment === null
              ? { usernameFragment: payload.candidate.usernameFragment }
              : {}),
          };
        }

        if (!safeDescription && !safeCandidate) return;

        // Zero-DB synchronous fast-path: preserve exact SDP/ICE ordering with 0ms DB overhead
        if (!callAuthCache.areBothParticipantsCached(callId, userId, targetUserId)) {
          const [senderAuth, targetAuth] = await Promise.all([
            isCallParticipantAuthorized(callId, userId),
            isCallParticipantAuthorized(callId, targetUserId),
          ]);
          if (!senderAuth.authorized || !targetAuth.authorized) return;
          callAuthCache.grantParticipant(callId, userId);
          callAuthCache.grantParticipant(callId, targetUserId);
        }

        const fullUser = socket.data.user as {
          id: number;
          displayName?: string;
          avatarUrl?: string | null;
        };

        io.to(`user:${targetUserId}`).emit('call:signal', {
          callId,
          fromUserId: userId,
          fromDisplayName: fullUser.displayName ?? 'Pulse User',
          fromAvatarUrl: fullUser.avatarUrl ?? null,
          description: safeDescription,
          candidate: safeCandidate,
          iceRestart: Boolean(payload.iceRestart),
        });
      },
    );

    socket.on(
      'call:network_hint',
      async (payload: {
        callId?: number;
        targetUserId?: number;
        suggestedTier?: unknown;
      }) => {
        const callId = Number(payload?.callId);
        const targetUserId = Number(payload?.targetUserId);
        const tier = payload?.suggestedTier;
        if (
          !Number.isInteger(callId) ||
          callId <= 0 ||
          !Number.isInteger(targetUserId) ||
          targetUserId <= 0 ||
          targetUserId === userId ||
          typeof tier !== 'string' ||
          !['hd', 'balanced', 'low', 'ultra-low'].includes(tier)
        ) {
          return;
        }
        if (!callAuthCache.areBothParticipantsCached(callId, userId, targetUserId)) {
          const [senderAuth, targetAuth] = await Promise.all([
            isCallParticipantAuthorized(callId, userId),
            isCallParticipantAuthorized(callId, targetUserId),
          ]);
          if (!senderAuth.authorized || !targetAuth.authorized) return;
          callAuthCache.grantParticipant(callId, userId);
          callAuthCache.grantParticipant(callId, targetUserId);
        }

        io.to(`user:${targetUserId}`).emit('call:network_hint', {
          callId,
          fromUserId: userId,
          suggestedTier: tier,
        });
      },
    );

    socket.on('call:media_state', async (payload: unknown) => {
      const parsed = callMediaPatchSchema.safeParse(payload);
      if (!parsed.success) return;
      const callId = parsed.data.callId;
      if (!callAuthCache.isParticipantCached(callId, userId)) {
        const { authorized } = await isCallParticipantAuthorized(callId, userId);
        if (!authorized) return;
        callAuthCache.grantParticipant(callId, userId);
      }
      if (socket.data.activeCall?.callId === callId) {
        socket.data.activeCall = {
          ...socket.data.activeCall,
          ...(parsed.data.muted !== undefined ? { muted: parsed.data.muted } : {}),
          ...(parsed.data.videoEnabled !== undefined
            ? { videoEnabled: parsed.data.videoEnabled }
            : {}),
          ...(parsed.data.screenSharing !== undefined
            ? { screenSharing: parsed.data.screenSharing }
            : {}),
        };
      }
      if (socket.data.cfSfu?.callId === callId) {
        socket.data.cfSfu = {
          ...socket.data.cfSfu,
          ...(parsed.data.muted !== undefined ? { muted: parsed.data.muted } : {}),
          ...(parsed.data.videoEnabled !== undefined
            ? { videoEnabled: parsed.data.videoEnabled }
            : {}),
          ...(parsed.data.screenSharing !== undefined
            ? { screenSharing: parsed.data.screenSharing }
            : {}),
        };
      }
      // Broadcast immediately so remote video/mute UI toggles with zero DB lag
      socket.to(`call:${callId}`).emit('call:media_state', {
        callId,
        userId,
        muted: parsed.data.muted,
        videoEnabled: parsed.data.videoEnabled,
        screenSharing: parsed.data.screenSharing,
      });
      // Persist asynchronously in background so PostgreSQL latency never stalls live calls
      void updateCallParticipantMedia(callId, userId, {
        muted: parsed.data.muted,
        videoEnabled: parsed.data.videoEnabled,
        screenSharing: parsed.data.screenSharing,
      });
    });

    // ---- Cloudflare Realtime SFU Room Coordination (0-DB fast-path) ----
    socket.on(
      'call:sfu_join',
      async (
        payload: unknown,
        ack?: (response: {
          ok: boolean;
          peers?: Array<{
            userId: number;
            displayName: string;
            avatarUrl: string | null;
            sessionId: string;
            tracks: Array<{ trackName: string; kind: 'audio' | 'video' }>;
            muted: boolean;
            videoEnabled: boolean;
            screenSharing: boolean;
          }>;
          error?: string;
        }) => void,
      ) => {
        try {
          const parsed = cfSfuAnnounceSchema.safeParse(payload);
          if (!parsed.success) {
            ack?.({ ok: false, error: 'Invalid SFU join payload.' });
            return;
          }
          const { callId, sessionId, tracks } = parsed.data;
          const authorized = await ensureCallParticipant(callId, userId);
          if (!authorized || !cfSessionRegistry.isOwnedBy(sessionId, callId, userId)) {
            ack?.({ ok: false, error: 'Forbidden' });
            return;
          }

          const roomName = `call:${callId}`;
          const sfuState = {
            callId,
            sessionId,
            tracks,
            muted: Boolean(parsed.data.muted),
            videoEnabled: Boolean(parsed.data.videoEnabled),
            screenSharing: Boolean(parsed.data.screenSharing),
          };
          socket.data.cfSfu = sfuState;
          socket.data.activeCall = {
            callId,
            muted: sfuState.muted,
            videoEnabled: sfuState.videoEnabled,
            screenSharing: sfuState.screenSharing,
          };

          const existingSockets = await io.in(roomName).fetchSockets();
          const peersMap = new Map<
            number,
            {
              userId: number;
              displayName: string;
              avatarUrl: string | null;
              sessionId: string;
              tracks: Array<{ trackName: string; kind: 'audio' | 'video' }>;
              muted: boolean;
              videoEnabled: boolean;
              screenSharing: boolean;
            }
          >();

          for (const remoteSocket of existingSockets) {
            const remoteUser = remoteSocket.data.user as
              | { id: number; displayName?: string; avatarUrl?: string | null }
              | undefined;
            const remoteSfu = remoteSocket.data.cfSfu as
              | {
                  callId: number;
                  sessionId: string;
                  tracks: Array<{ trackName: string; kind: 'audio' | 'video' }>;
                  muted?: boolean;
                  videoEnabled?: boolean;
                  screenSharing?: boolean;
                }
              | undefined;
            if (
              !remoteUser ||
              remoteUser.id === userId ||
              !remoteSfu ||
              remoteSfu.callId !== callId
            ) {
              continue;
            }
            peersMap.set(remoteUser.id, {
              userId: remoteUser.id,
              displayName: remoteUser.displayName ?? 'Pulse User',
              avatarUrl: remoteUser.avatarUrl ?? null,
              sessionId: remoteSfu.sessionId,
              tracks: remoteSfu.tracks,
              muted: Boolean(remoteSfu.muted),
              videoEnabled: Boolean(remoteSfu.videoEnabled),
              screenSharing: Boolean(remoteSfu.screenSharing),
            });
          }

          await socket.join(roomName);
          const peersList = Array.from(peersMap.values());
          ack?.({ ok: true, peers: peersList });

          const fullUser = socket.data.user as {
            id: number;
            displayName?: string;
            avatarUrl?: string | null;
          };
          socket.to(roomName).emit('call:sfu_peer_tracks', {
            callId,
            userId,
            displayName: fullUser.displayName ?? 'Pulse User',
            avatarUrl: fullUser.avatarUrl ?? null,
            sessionId,
            tracks,
            muted: sfuState.muted,
            videoEnabled: sfuState.videoEnabled,
            screenSharing: sfuState.screenSharing,
          });
        } catch (err) {
          console.error('call:sfu_join failed:', err);
          ack?.({ ok: false, error: 'Could not join Cloudflare Realtime room.' });
        }
      },
    );

    socket.on('call:sfu_publish', async (payload: unknown) => {
      const parsed = cfSfuAnnounceSchema.safeParse(payload);
      if (!parsed.success) return;
      const { callId, sessionId, tracks } = parsed.data;
      const authorized = await ensureCallParticipant(callId, userId);
      if (!authorized || !cfSessionRegistry.isOwnedBy(sessionId, callId, userId)) return;

      const sfuState = {
        callId,
        sessionId,
        tracks,
        muted: Boolean(parsed.data.muted),
        videoEnabled: Boolean(parsed.data.videoEnabled),
        screenSharing: Boolean(parsed.data.screenSharing),
      };
      socket.data.cfSfu = sfuState;

      const fullUser = socket.data.user as {
        id: number;
        displayName?: string;
        avatarUrl?: string | null;
      };
      socket.to(`call:${callId}`).emit('call:sfu_peer_tracks', {
        callId,
        userId,
        displayName: fullUser.displayName ?? 'Pulse User',
        avatarUrl: fullUser.avatarUrl ?? null,
        sessionId,
        tracks,
        muted: sfuState.muted,
        videoEnabled: sfuState.videoEnabled,
        screenSharing: sfuState.screenSharing,
      });
    });

    socket.on('call:sfu_leave', async (payload: { callId?: number }) => {
      const callId = Number(payload?.callId);
      if (!Number.isInteger(callId) || callId <= 0) return;
      if (socket.data.cfSfu?.callId === callId) {
        socket.data.cfSfu = undefined;
      }
      if (socket.data.activeCall?.callId === callId) {
        socket.data.activeCall = undefined;
      }
      await socket.leave(`call:${callId}`);
      socket.to(`call:${callId}`).emit('call:sfu_peer_left', { callId, userId });
    });

    socket.on(
      'call:upgrade_sfu',
      async (payload: { callId?: number; reason?: unknown }) => {
        const callId = Number(payload?.callId);
        if (!Number.isInteger(callId) || callId <= 0) return;
        if (!getCloudflareRealtimeConfig(await getEffectiveIntegrationsEnv())) return;
        const authorized = await ensureCallParticipant(callId, userId);
        if (!authorized) return;

        if (sfuUpgradedCalls.size > 2000) {
          sfuUpgradedCalls.clear();
        }
        sfuUpgradedCalls.add(callId);

        const reason =
          typeof payload?.reason === 'string' && payload.reason.length <= 120
            ? payload.reason
            : 'Escalated to Cloudflare Realtime SFU';
        io.to(`call:${callId}`).emit('call:use_sfu', {
          callId,
          reason,
          initiatedBy: userId,
        });
      },
    );

    // ---- Phase 5: Broadcast Channel Live Subscriptions ----
    socket.on('channel:join', async (payload: { channelId?: number }) => {
      const channelId = Number(payload?.channelId);
      if (!Number.isInteger(channelId) || channelId <= 0) return;
      await socket.join(`channel:${channelId}`);
    });

    socket.on('channel:leave', async (payload: { channelId?: number }) => {
      const channelId = Number(payload?.channelId);
      if (!Number.isInteger(channelId) || channelId <= 0) return;
      await socket.leave(`channel:${channelId}`);
    });

    socket.on('disconnect', async () => {
      const set = onlineSockets.get(userId);
      if (set) {
        set.delete(socket.id);
        if (set.size === 0) {
          onlineSockets.delete(userId);
          const lastSeen = await touchUserLastSeen(userId);
          const currentConvIds = await getUserConversationIds(userId);
          for (const convId of currentConvIds) {
            io.to(`conv:${convId}`).emit('presence:update', {
              userId,
              online: false,
              lastSeenAt: lastSeen.toISOString(),
            });
          }

          // Give the client a 12-second grace window to reconnect (e.g. Wi-Fi -> 5G switch)
          // before removing them from active calls.
          const existingTimer = pendingDisconnectCallTimers.get(userId);
          if (existingTimer) clearTimeout(existingTimer);
          const timer = setTimeout(() => {
            pendingDisconnectCallTimers.delete(userId);
            if ((onlineSockets.get(userId)?.size ?? 0) > 0) return;
            void (async () => {
              const callCleanups = await handleUserDisconnectFromCalls(userId);
              for (const item of callCleanups) {
                if (item.ended) {
                  cleanupCallRuntimeState(item.call.id);
                }
                io.to(`call:${item.call.id}`).emit('call:peer_left', {
                  callId: item.call.id,
                  userId,
                });
                io.to(`call:${item.call.id}`).emit('call:sfu_peer_left', {
                  callId: item.call.id,
                  userId,
                });
                for (const memberId of item.memberIds) {
                  const personalized = await getCallByIdForUser(item.call.id, memberId);
                  if (personalized) {
                    io.to(`user:${memberId}`).emit(
                      item.ended ? 'call:ended' : 'call:updated',
                      personalized,
                    );
                  }
                }
              }
            })();
          }, 12_000);
          timer.unref?.();
          pendingDisconnectCallTimers.set(userId, timer);
        }
      }
    });
  });

  // Return JSON 404 for unknown API routes instead of falling through to SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  // Global Express error handler (never leaks internal stack traces to clients)
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      console.error('Unhandled Express error:', err);
      if (res.headersSent) return;
      res.status(500).json({ error: 'Internal server error.' });
    },
  );

  return { app, httpServer, io };
}

async function startServer() {
  const { app, httpServer, io } = createPulseServer();
  const isProd = process.env['NODE_ENV'] === 'production';

  let viteServer: { close: () => Promise<void> } | null = null;
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env['DISABLE_HMR'] === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: hmrDisabled
          ? false
          : {
              server: httpServer,
              path: '/vite-hmr',
            },
        hmr: hmrDisabled
          ? false
          : {
              server: httpServer,
              path: '/vite-hmr',
            },
      },
      appType: 'spa',
    });
    viteServer = vite;
    if (hmrDisabled) {
      // Vite 8 still injects /@vite/client and connects to port 24678 even with hmr/ws: false.
      // Serve the style/HMR exports without opening any WebSocket when HMR is disabled.
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(`const sheetsMap = new Map();
const linkSheetsMap = new Map();
let lastInsertedStyle;
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement('afterend', style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id="' + CSS.escape(id) + '"]').forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    decline() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`);
      });
    }
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    // Serve Vite content-hashed assets with 1-year immutable CDN caching
    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        maxAge: '365d',
        immutable: true,
        index: false,
      }),
    );
    app.use(
      express.static(distDir, {
        maxAge: '1d',
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
          }
        },
      }),
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Clear any orphaned ringing/active calls left behind before this server boot
  expireStaleCalls({ forceExpireAll: true }).catch(() => {});

  // Periodic cleanup of expired 24-hour status stories, disappearing messages, OTPs & sessions
  const cleanupTimer = setInterval(() => {
    purgeExpiredStatusStories().catch(() => {});
    purgeExpiredMessages().catch(() => {});
    purgeExpiredOtpAndSessions().catch(() => {});
    expireStaleCalls().catch(() => {});
  }, 15 * 60 * 1000);
  cleanupTimer.unref();

  const port = Number(process.env['PORT'] ?? 3000);
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Pulse server listening on http://0.0.0.0:${port}`);
  });

  // Graceful shutdown for container deployments (Cloud Run / Kubernetes)
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down Pulse cleanly…`);
    clearInterval(cleanupTimer);
    io.close();
    viteServer?.close().catch(() => {});
    httpServer.close(async () => {
      try {
        await createPool().end();
      } catch {
        // Ignore pool close errors during shutdown
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

// Start automatically when executed directly (allows test imports without binding port 3000)
const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isDirectExecution) {
  startServer().catch((err) => {
    console.error('Failed to start Pulse server:', err);
    process.exit(1);
  });
}
