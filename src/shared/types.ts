export interface UserProfile {
  id: number;
  uid: string;
  email: string;
  phone: string | null;
  username: string | null;
  displayName: string;
  bio: string;
  avatarUrl: string | null;
  lastSeenAt: string;
  showLastSeen: boolean;
  showReadReceipts: boolean;
  locale: string;
  chatWallpaper?: string;
  role?: 'admin' | 'user';
  verified?: boolean;
  isSuspended?: boolean;
  suspendedReason?: string;
  warningCount?: number;
  lastWarningMessage?: string;
  onboarded: boolean;
  online?: boolean;
  twoStepEnabled?: boolean;
  twoStepHint?: string | null;
  appLockEnabled?: boolean;
  appLockTimeoutMin?: number;
  pushShowPreviews?: boolean;
  pushMessagesEnabled?: boolean;
  pushGroupsEnabled?: boolean;
  pushCallsEnabled?: boolean;
}

export interface PushSubscriptionSummaryDTO {
  id: number;
  endpointHost: string;
  userAgent: string;
  createdAt: string;
  lastUsedAt: string;
}

export interface LinkedDeviceDTO {
  id: number;
  deviceName: string;
  platform: string;
  status: string;
  lastActiveAt: string;
  createdAt: string;
}

export interface ReactionDTO {
  emoji: string;
  userId: number;
  userName: string;
}

export interface ReplyPreviewDTO {
  id: number;
  senderId: number;
  senderName: string;
  senderVerified?: boolean;
  type: string;
  body: string;
  deletedForEveryoneAt: string | null;
}

export type MessageTickStatus = 'sending' | 'queued' | 'sent' | 'delivered' | 'read';

export type MessageType =
  | 'text'
  | 'image'
  | 'video'
  | 'audio'
  | 'file'
  | 'location'
  | 'contact'
  | 'sticker'
  | 'gif'
  | 'poll'
  | 'system';

export interface MediaAttachmentDTO {
  id: number;
  uploadId: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  status: string;
  url: string;
}

export interface PollOptionDTO {
  id: number;
  label: string;
  voteCount: number;
  votedByMe: boolean;
  voterNames: string[];
}

export interface PollDTO {
  id: number;
  question: string;
  allowMultiple: boolean;
  totalVotes: number;
  options: PollOptionDTO[];
}

export interface LocationMetadata {
  lat: number;
  lng: number;
  label: string;
}

export interface ContactCardMetadata {
  userId?: number;
  displayName: string;
  username?: string | null;
  phone?: string | null;
  email?: string | null;
  avatarUrl?: string | null;
  verified?: boolean;
}

export interface StickerGifMetadata {
  packId: string;
  itemId: string;
  label: string;
  kind: 'sticker' | 'gif';
}

export interface MessageDTO {
  id: number;
  clientMsgId: string;
  conversationId: number;
  senderId: number;
  senderName: string;
  senderAvatarUrl: string | null;
  senderVerified?: boolean;
  type: MessageType;
  body: string;
  encrypted?: boolean;
  ciphertext?: string | null;
  expiresAt?: string | null;
  metadata: Record<string, unknown> | null;
  mentions: string[];
  attachment: MediaAttachmentDTO | null;
  poll: PollDTO | null;
  replyToId: number | null;
  replyTo: ReplyPreviewDTO | null;
  forwardedFromId: number | null;
  isForwarded: boolean;
  editedAt: string | null;
  deletedForEveryoneAt: string | null;
  createdAt: string;
  status: MessageTickStatus;
  reactions: ReactionDTO[];
  isStarred: boolean;
  isPinned: boolean;
}

export interface GroupMemberDTO {
  userId: number;
  displayName: string;
  username: string | null;
  avatarUrl: string | null;
  verified?: boolean;
  role: 'owner' | 'admin' | 'member';
  online: boolean;
  joinedAt: string;
}

export interface InviteLinkDTO {
  id: number;
  code: string;
  useCount: number;
  createdAt: string;
}

export interface CommunitySummaryDTO {
  id: number;
  name: string;
  description: string;
  avatarUrl: string | null;
  myRole: 'owner' | 'admin' | 'member';
  memberCount: number;
  groups: Array<{
    id: number;
    title: string;
    description: string;
    memberCount: number;
    isMember: boolean;
  }>;
  createdAt: string;
}

export interface ConversationSummaryDTO {
  id: number;
  type: 'dm' | 'self' | 'group' | 'channel';
  title: string;
  description: string;
  avatarUrl: string | null;
  communityId: number | null;
  myRole: 'owner' | 'admin' | 'member';
  memberCount: number;
  members: GroupMemberDTO[];
  otherUser: UserProfile | null;
  lastMessage: {
    id: number;
    senderId: number;
    senderName: string;
    type: MessageType;
    body: string;
    encrypted?: boolean;
    deletedForEveryoneAt: string | null;
    createdAt: string;
    status: MessageTickStatus;
  } | null;
  lastMessageAt: string;
  unreadCount: number;
  pinnedAt: string | null;
  mutedUntil: string | null;
  draftText: string;
  chatWallpaper: string | null;
  disappearingTtlSec: number;
  isBlockedByMe?: boolean;
  isBlockedByOther?: boolean;
  pinnedMessages: MessageDTO[];
}

export interface SearchMessageHitDTO {
  id: number;
  conversationId: number;
  conversationTitle: string;
  senderId: number;
  senderName: string;
  senderVerified?: boolean;
  body: string;
  createdAt: string;
}

export type CallKind = 'voice' | 'video';
export type CallStatus = 'ringing' | 'active' | 'ended' | 'missed' | 'declined';
export type CallParticipantStatus = 'ringing' | 'joined' | 'declined' | 'left' | 'missed';

export interface CallParticipantDTO {
  userId: number;
  displayName: string;
  username: string | null;
  avatarUrl: string | null;
  verified?: boolean;
  status: CallParticipantStatus;
  muted: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
  joinedAt: string | null;
  leftAt: string | null;
}

export interface CallSessionDTO {
  id: number;
  conversationId: number;
  conversationTitle: string;
  conversationAvatarUrl: string | null;
  conversationVerified?: boolean;
  initiatorId: number;
  initiatorName: string;
  initiatorAvatarUrl: string | null;
  initiatorVerified?: boolean;
  kind: CallKind;
  status: CallStatus;
  isGroup: boolean;
  direction: 'incoming' | 'outgoing';
  startedAt: string;
  connectedAt: string | null;
  endedAt: string | null;
  durationSec: number;
  participants: CallParticipantDTO[];
}

export interface IceServerConfigDTO {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export type CallTransportMode = 'p2p' | 'cloudflare-sfu';
export type CloudflareRealtimePolicy = 'auto' | 'always' | 'fallback' | 'off';

export interface CallTransportConfigDTO {
  mode: CallTransportMode;
  cfRealtimeAvailable: boolean;
  policy: CloudflareRealtimePolicy;
}

export type StatusKind = 'text' | 'image' | 'video';
export type StatusBackgroundKey = 'indigo' | 'slate' | 'emerald' | 'amber' | 'rose' | 'midnight';

export interface StatusViewerDTO {
  viewerId: number;
  displayName: string;
  username: string | null;
  avatarUrl: string | null;
  verified?: boolean;
  viewedAt: string;
}

export interface StatusStoryDTO {
  id: number;
  userId: number;
  authorName: string;
  authorUsername: string | null;
  authorAvatarUrl: string | null;
  authorVerified?: boolean;
  kind: StatusKind;
  caption: string;
  background: StatusBackgroundKey;
  mediaUploadId: string | null;
  mediaUrl: string | null;
  mediaMimeType: string | null;
  createdAt: string;
  expiresAt: string;
  hasViewed: boolean;
  viewCount: number;
  viewers?: StatusViewerDTO[];
}

export interface StatusAuthorGroupDTO {
  userId: number;
  displayName: string;
  username: string | null;
  avatarUrl: string | null;
  verified?: boolean;
  isOwn: boolean;
  latestAt: string;
  unseenCount: number;
  stories: StatusStoryDTO[];
}

export type ChannelCategory = 'General' | 'Tech' | 'Design' | 'News' | 'Sports' | 'Culture';

export interface ChannelSummaryDTO {
  id: number;
  handle: string;
  name: string;
  description: string;
  category: ChannelCategory;
  avatarUrl: string | null;
  verified: boolean;
  createdBy: number;
  subscriberCount: number;
  isSubscribed: boolean;
  myRole: 'owner' | 'admin' | 'subscriber' | null;
  muted: boolean;
  lastPostPreview: string | null;
  lastPostAt: string;
  createdAt: string;
}

export interface ChannelReactionAggregateDTO {
  emoji: string;
  count: number;
  reactedByMe: boolean;
}

export interface ChannelPostDTO {
  id: number;
  channelId: number;
  authorId: number;
  authorName: string;
  kind: StatusKind;
  body: string;
  mediaUploadId: string | null;
  mediaUrl: string | null;
  mediaMimeType: string | null;
  viewCount: number;
  reactions: ChannelReactionAggregateDTO[];
  createdAt: string;
}

export type PulseLocale = 'en' | 'es' | 'fr' | 'de' | 'ja';

export interface DeviceKeyBundleDTO {
  id: number;
  userId: number;
  deviceId: string;
  deviceLabel: string;
  identityPublicKeyJwk: string;
  fingerprint: string;
  updatedAt: string;
}

export interface BlockedUserDTO {
  userId: number;
  displayName: string;
  username: string | null;
  avatarUrl: string | null;
  verified?: boolean;
  blockedAt: string;
}

export type SafetyReportReason = 'spam' | 'harassment' | 'impersonation' | 'scam' | 'other';
export type SafetyReportSeverity = 'low' | 'medium' | 'high' | 'critical';
export type AnnouncementLevel = 'info' | 'warning' | 'critical';
export type TargetPlatform = 'all' | 'web' | 'android';

export interface EncryptedBackupDTO {
  id: number;
  saltBase64: string;
  ivBase64: string;
  ciphertext: string;
  messageCount: number;
  createdAt: string;
}

// ---- Admin System Management & SMTP DTOs ----
export type SmtpProviderPreset =
  | 'zeptomail_in'
  | 'zeptomail_com'
  | 'zoho_in'
  | 'zoho_com'
  | 'zoho_eu'
  | 'custom';

export interface SystemAnnouncementDTO {
  id: number;
  title: string;
  body: string;
  level: AnnouncementLevel;
  targetPlatform: TargetPlatform;
  active: boolean;
  createdByName: string;
  createdAt: string;
}

export interface PublicAppConfigDTO {
  appName: string;
  appDomain: string;
  registrationOpen: boolean;
  maintenanceMode: boolean;
  maintenanceNotice: string;
  callsEnabled: boolean;
  groupsEnabled: boolean;
  storiesEnabled: boolean;
  channelsEnabled: boolean;
  mediaUploadsEnabled: boolean;
  maxUploadMb: number;
  androidMinVersion: string;
  androidDownloadUrl: string;
  webPushEnabled: boolean;
  announcements: SystemAnnouncementDTO[];
}

export interface SystemSettingsDTO {
  appName: string;
  appDomain: string;
  registrationOpen: boolean;
  maintenanceMode: boolean;
  maintenanceNotice: string;
  callsEnabled: boolean;
  groupsEnabled: boolean;
  storiesEnabled: boolean;
  channelsEnabled: boolean;
  mediaUploadsEnabled: boolean;
  maxUploadMb: number;
  androidMinVersion: string;
  androidDownloadUrl: string;
  webPushEnabled: boolean;
  smtpProvider: SmtpProviderPreset;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPasswordConfigured: boolean;
  smtpSource: IntegrationSource;
  smtpFromName: string;
  smtpFromEmail: string;
  cfRealtimeAppId: string;
  cfRealtimeTokenConfigured: boolean;
  cfRealtimeMode: CloudflareRealtimePolicy;
  cfRealtimeSource: IntegrationSource;
  cfTurnKeyId: string;
  cfTurnTokenConfigured: boolean;
  cfTurnSource: IntegrationSource;
  meteredDomain: string;
  meteredApiKeyConfigured: boolean;
  meteredSource: IntegrationSource;
  turnUrls: string;
  turnUsername: string;
  turnSecretConfigured: boolean;
  turnCredentialConfigured: boolean;
  customTurnSource: IntegrationSource;
  cdnBaseUrl: string;
  cdnSource: IntegrationSource;
  vapidConfigured?: boolean;
  updatedAt: string;
}

export type IntegrationSource = 'database' | 'env' | 'unconfigured';

export type AdminIntegrationProvider =
  | 'cloudflare_realtime'
  | 'cloudflare_turn'
  | 'metered_turn'
  | 'custom_turn'
  | 'cdn';

export interface AdminIntegrationTestResultDTO {
  ok: boolean;
  provider: AdminIntegrationProvider;
  latencyMs: number;
  message: string;
  details?: string;
}

export interface AdminOverviewStatsDTO {
  totalUsers: number;
  adminCount: number;
  verifiedUsers?: number;
  suspendedUsers: number;
  warnedUsers: number;
  onlineUsers: number;
  totalConversations: number;
  totalGroups: number;
  totalChannels: number;
  totalMessages: number;
  messagesLast24h: number;
  activeStories: number;
  activeCalls: number;
  openReports: number;
  totalReports: number;
  totalMediaFiles: number;
  totalMediaBytes: number;
  activeSessions: number;
  smtpConfigured: boolean;
  cfRealtimeConfigured: boolean;
  turnConfigured: boolean;
  cdnConfigured: boolean;
  maintenanceMode: boolean;
  uptimeSec: number;
}

export interface AdminUserRowDTO {
  id: number;
  email: string;
  displayName: string;
  username: string | null;
  phone: string | null;
  avatarUrl: string | null;
  role: 'admin' | 'user';
  verified: boolean;
  isSuspended: boolean;
  suspendedReason: string;
  warningCount: number;
  lastWarningMessage: string;
  reportCount: number;
  onboarded: boolean;
  online: boolean;
  twoStepEnabled: boolean;
  lastSeenAt: string;
  createdAt: string;
  messageCount: number;
  activeSessionCount: number;
}

export interface AdminSafetyReportDTO {
  id: number;
  reporterId: number;
  reporterName: string;
  reporterEmail: string;
  reporterVerified?: boolean;
  targetUserId: number | null;
  targetName: string;
  targetEmail: string;
  targetVerified?: boolean;
  targetSuspended: boolean;
  targetWarningCount: number;
  targetReportCount: number;
  conversationId: number | null;
  messageId: number | null;
  messagePreview: string | null;
  messageDeleted: boolean;
  reason: SafetyReportReason;
  severity: SafetyReportSeverity;
  details: string;
  status: 'open' | 'resolved' | 'dismissed';
  adminNotes: string;
  resolutionAction: string;
  resolvedByName: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface AdminActiveCallDTO {
  id: number;
  conversationId: number;
  conversationTitle: string;
  kind: 'voice' | 'video';
  status: 'ringing' | 'active';
  initiatorName: string;
  participantCount: number;
  startedAt: string;
}

export interface AdminContentGroupDTO {
  id: number;
  type: 'group' | 'channel';
  name: string;
  handle: string | null;
  description: string;
  memberCount: number;
  creatorName: string;
  createdAt: string;
}

export interface AdminAuditLogDTO {
  id: number;
  adminName: string;
  adminEmail: string;
  action: string;
  targetType: string;
  targetId: string | null;
  summary: string;
  createdAt: string;
}
