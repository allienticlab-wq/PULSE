import {
  boolean,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  phone: text('phone').unique(),
  username: text('username').unique(),
  displayName: text('display_name').notNull(),
  bio: text('bio').notNull().default('Available on Pulse'),
  avatarUrl: text('avatar_url'),
  lastSeenAt: timestamp('last_seen_at').defaultNow().notNull(),
  showLastSeen: boolean('show_last_seen').default(true).notNull(),
  showReadReceipts: boolean('show_read_receipts').default(true).notNull(),
  locale: text('locale').default('en').notNull(),
  chatWallpaper: text('chat_wallpaper').default('default').notNull(),
  role: text('role').default('user').notNull(), // 'admin' | 'user'
  verified: boolean('verified').default(false).notNull(),
  isSuspended: boolean('is_suspended').default(false).notNull(),
  suspendedReason: text('suspended_reason').default('').notNull(),
  warningCount: integer('warning_count').default(0).notNull(),
  lastWarningMessage: text('last_warning_message').default('').notNull(),
  onboarded: boolean('onboarded').default(false).notNull(),
  twoStepPinHash: text('two_step_pin_hash'),
  twoStepHint: text('two_step_hint'),
  twoStepEnabled: boolean('two_step_enabled').default(false).notNull(),
  appLockEnabled: boolean('app_lock_enabled').default(false).notNull(),
  appLockTimeoutMin: integer('app_lock_timeout_min').default(5).notNull(),
  pushShowPreviews: boolean('push_show_previews').default(true).notNull(),
  pushMessagesEnabled: boolean('push_messages_enabled').default(true).notNull(),
  pushGroupsEnabled: boolean('push_groups_enabled').default(true).notNull(),
  pushCallsEnabled: boolean('push_calls_enabled').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const linkedDevices = pgTable(
  'linked_devices',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    deviceName: text('device_name').notNull(),
    platform: text('platform').notNull().default('web'),
    pairingToken: text('pairing_token').notNull().unique(),
    status: text('status').notNull().default('active'),
    lastActiveAt: timestamp('last_active_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('linked_devices_user_idx').on(table.userId)],
);

export const communities = pgTable(
  'communities',
  {
    id: serial('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description').default('').notNull(),
    avatarUrl: text('avatar_url'),
    createdBy: integer('created_by')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('communities_created_by_idx').on(table.createdBy)],
);

export const communityMembers = pgTable(
  'community_members',
  {
    id: serial('id').primaryKey(),
    communityId: integer('community_id')
      .references(() => communities.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    role: text('role').notNull().default('member'),
    joinedAt: timestamp('joined_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('community_member_unique_idx').on(table.communityId, table.userId),
    index('community_member_user_idx').on(table.userId),
  ],
);

export const conversations = pgTable(
  'conversations',
  {
    id: serial('id').primaryKey(),
    type: text('type').notNull().default('dm'), // 'dm' | 'self' | 'group' | 'channel'
    dmKey: text('dm_key').unique(),
    title: text('title'),
    description: text('description').default('').notNull(),
    avatarUrl: text('avatar_url'),
    communityId: integer('community_id').references(() => communities.id, {
      onDelete: 'set null',
    }),
    createdBy: integer('created_by')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    disappearingTtlSec: integer('disappearing_ttl_sec').default(0).notNull(),
    lastMessageAt: timestamp('last_message_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('conversations_last_msg_idx').on(table.lastMessageAt),
    index('conversations_community_idx').on(table.communityId),
  ],
);

export const conversationMembers = pgTable(
  'conversation_members',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id')
      .references(() => conversations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    role: text('role').notNull().default('member'), // 'owner' | 'admin' | 'member'
    pinnedAt: timestamp('pinned_at'),
    mutedUntil: timestamp('muted_until'),
    draftText: text('draft_text').default('').notNull(),
    chatWallpaper: text('chat_wallpaper'),
    lastReadMessageId: integer('last_read_message_id'),
    joinedAt: timestamp('joined_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('conv_member_unique_idx').on(table.conversationId, table.userId),
    index('conv_member_user_idx').on(table.userId),
  ],
);

export const inviteLinks = pgTable(
  'invite_links',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id')
      .references(() => conversations.id, { onDelete: 'cascade' })
      .notNull(),
    code: text('code').notNull().unique(),
    createdBy: integer('created_by')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    revokedAt: timestamp('revoked_at'),
    expiresAt: timestamp('expires_at'),
    useCount: integer('use_count').default(0).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('invite_links_conv_idx').on(table.conversationId)],
);

export const messages = pgTable(
  'messages',
  {
    id: serial('id').primaryKey(),
    clientMsgId: text('client_msg_id').notNull(),
    conversationId: integer('conversation_id')
      .references(() => conversations.id, { onDelete: 'cascade' })
      .notNull(),
    senderId: integer('sender_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    type: text('type').notNull().default('text'), // 'text' | 'image' | 'video' | 'audio' | 'file' | 'location' | 'contact' | 'sticker' | 'gif' | 'poll' | 'system'
    body: text('body').notNull(),
    encrypted: boolean('encrypted').default(false).notNull(),
    ciphertext: text('ciphertext'),
    metadata: text('metadata'), // JSON payload for structured rich types
    mentions: text('mentions'), // JSON array of mentioned usernames/userIds
    replyToId: integer('reply_to_id'),
    forwardedFromId: integer('forwarded_from_id'),
    isForwarded: boolean('is_forwarded').default(false).notNull(),
    editedAt: timestamp('edited_at'),
    deletedForEveryoneAt: timestamp('deleted_for_everyone_at'),
    expiresAt: timestamp('expires_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('messages_sender_client_id_idx').on(table.senderId, table.clientMsgId),
    index('messages_conv_created_idx').on(table.conversationId, table.createdAt),
    index('messages_expires_at_idx').on(table.expiresAt),
  ],
);

export const mediaAttachments = pgTable(
  'media_attachments',
  {
    id: serial('id').primaryKey(),
    uploadId: text('upload_id').notNull().unique(),
    messageId: integer('message_id').references(() => messages.id, { onDelete: 'cascade' }),
    uploaderId: integer('uploader_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    byteSize: integer('byte_size').notNull(),
    uploadedBytes: integer('uploaded_bytes').default(0).notNull(),
    width: integer('width'),
    height: integer('height'),
    durationMs: integer('duration_ms'),
    storageKey: text('storage_key').notNull(),
    status: text('status').notNull().default('uploading'), // 'uploading' | 'ready'
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('media_message_idx').on(table.messageId),
    index('media_uploader_idx').on(table.uploaderId),
  ],
);

export const polls = pgTable('polls', {
  id: serial('id').primaryKey(),
  messageId: integer('message_id')
    .references(() => messages.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  question: text('question').notNull(),
  allowMultiple: boolean('allow_multiple').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const pollOptions = pgTable(
  'poll_options',
  {
    id: serial('id').primaryKey(),
    pollId: integer('poll_id')
      .references(() => polls.id, { onDelete: 'cascade' })
      .notNull(),
    label: text('label').notNull(),
    sortOrder: integer('sort_order').default(0).notNull(),
  },
  (table) => [index('poll_options_poll_idx').on(table.pollId)],
);

export const pollVotes = pgTable(
  'poll_votes',
  {
    id: serial('id').primaryKey(),
    pollId: integer('poll_id')
      .references(() => polls.id, { onDelete: 'cascade' })
      .notNull(),
    optionId: integer('option_id')
      .references(() => pollOptions.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('poll_votes_unique_idx').on(table.pollId, table.optionId, table.userId),
    index('poll_votes_poll_idx').on(table.pollId),
  ],
);

export const messageReceipts = pgTable(
  'message_receipts',
  {
    id: serial('id').primaryKey(),
    messageId: integer('message_id')
      .references(() => messages.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    deliveredAt: timestamp('delivered_at'),
    readAt: timestamp('read_at'),
  },
  (table) => [
    uniqueIndex('receipt_msg_user_idx').on(table.messageId, table.userId),
    index('receipt_user_idx').on(table.userId),
  ],
);

export const messageReactions = pgTable(
  'message_reactions',
  {
    id: serial('id').primaryKey(),
    messageId: integer('message_id')
      .references(() => messages.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    emoji: text('emoji').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('reaction_msg_user_emoji_idx').on(table.messageId, table.userId, table.emoji),
    index('reaction_msg_idx').on(table.messageId),
  ],
);

export const starredMessages = pgTable(
  'starred_messages',
  {
    id: serial('id').primaryKey(),
    messageId: integer('message_id')
      .references(() => messages.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('starred_msg_user_idx').on(table.messageId, table.userId),
    index('starred_user_idx').on(table.userId),
  ],
);

export const pinnedMessages = pgTable(
  'pinned_messages',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id')
      .references(() => conversations.id, { onDelete: 'cascade' })
      .notNull(),
    messageId: integer('message_id')
      .references(() => messages.id, { onDelete: 'cascade' })
      .notNull(),
    pinnedBy: integer('pinned_by')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    pinnedAt: timestamp('pinned_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('pinned_conv_msg_idx').on(table.conversationId, table.messageId),
    index('pinned_conv_idx').on(table.conversationId),
  ],
);

export const deletedMessagesForUser = pgTable(
  'deleted_messages_for_user',
  {
    id: serial('id').primaryKey(),
    messageId: integer('message_id')
      .references(() => messages.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('deleted_for_user_idx').on(table.messageId, table.userId)],
);

export const calls = pgTable(
  'calls',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id')
      .references(() => conversations.id, { onDelete: 'cascade' })
      .notNull(),
    initiatorId: integer('initiator_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    kind: text('kind').notNull().default('voice'), // 'voice' | 'video'
    status: text('status').notNull().default('ringing'), // 'ringing' | 'active' | 'ended' | 'missed' | 'declined'
    isGroup: boolean('is_group').default(false).notNull(),
    startedAt: timestamp('started_at').defaultNow().notNull(),
    connectedAt: timestamp('connected_at'),
    endedAt: timestamp('ended_at'),
    durationSec: integer('duration_sec').default(0).notNull(),
  },
  (table) => [
    index('calls_conv_started_idx').on(table.conversationId, table.startedAt),
    index('calls_status_idx').on(table.status),
  ],
);

export const callParticipants = pgTable(
  'call_participants',
  {
    id: serial('id').primaryKey(),
    callId: integer('call_id')
      .references(() => calls.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    status: text('status').notNull().default('ringing'), // 'ringing' | 'joined' | 'declined' | 'left' | 'missed'
    muted: boolean('muted').default(false).notNull(),
    videoEnabled: boolean('video_enabled').default(false).notNull(),
    screenSharing: boolean('screen_sharing').default(false).notNull(),
    joinedAt: timestamp('joined_at'),
    leftAt: timestamp('left_at'),
  },
  (table) => [
    uniqueIndex('call_participant_unique_idx').on(table.callId, table.userId),
    index('call_participant_user_idx').on(table.userId),
  ],
);

export const statusStories = pgTable(
  'status_stories',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    kind: text('kind').notNull().default('text'), // 'text' | 'image' | 'video'
    caption: text('caption').default('').notNull(),
    background: text('background').default('indigo').notNull(),
    mediaUploadId: text('media_upload_id'),
    mediaMimeType: text('media_mime_type'),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('status_stories_user_exp_idx').on(table.userId, table.expiresAt),
    index('status_stories_exp_idx').on(table.expiresAt),
  ],
);

export const statusViews = pgTable(
  'status_views',
  {
    id: serial('id').primaryKey(),
    storyId: integer('story_id')
      .references(() => statusStories.id, { onDelete: 'cascade' })
      .notNull(),
    viewerId: integer('viewer_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    viewedAt: timestamp('viewed_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('status_views_unique_idx').on(table.storyId, table.viewerId),
    index('status_views_story_idx').on(table.storyId),
  ],
);

export const channels = pgTable(
  'channels',
  {
    id: serial('id').primaryKey(),
    handle: text('handle').notNull().unique(),
    name: text('name').notNull(),
    description: text('description').default('').notNull(),
    category: text('category').default('General').notNull(),
    avatarUrl: text('avatar_url'),
    verified: boolean('verified').default(false).notNull(),
    createdBy: integer('created_by')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    lastPostAt: timestamp('last_post_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('channels_last_post_idx').on(table.lastPostAt),
    index('channels_created_by_idx').on(table.createdBy),
  ],
);

export const channelSubscribers = pgTable(
  'channel_subscribers',
  {
    id: serial('id').primaryKey(),
    channelId: integer('channel_id')
      .references(() => channels.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    role: text('role').default('subscriber').notNull(), // 'owner' | 'admin' | 'subscriber'
    muted: boolean('muted').default(false).notNull(),
    joinedAt: timestamp('joined_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('channel_sub_unique_idx').on(table.channelId, table.userId),
    index('channel_sub_user_idx').on(table.userId),
  ],
);

export const channelPosts = pgTable(
  'channel_posts',
  {
    id: serial('id').primaryKey(),
    channelId: integer('channel_id')
      .references(() => channels.id, { onDelete: 'cascade' })
      .notNull(),
    authorId: integer('author_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    kind: text('kind').default('text').notNull(), // 'text' | 'image' | 'video'
    body: text('body').default('').notNull(),
    mediaUploadId: text('media_upload_id'),
    mediaMimeType: text('media_mime_type'),
    viewCount: integer('view_count').default(0).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('channel_posts_chan_created_idx').on(table.channelId, table.createdAt)],
);

export const channelPostReactions = pgTable(
  'channel_post_reactions',
  {
    id: serial('id').primaryKey(),
    postId: integer('post_id')
      .references(() => channelPosts.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    emoji: text('emoji').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('channel_post_react_unique_idx').on(table.postId, table.userId, table.emoji),
    index('channel_post_react_post_idx').on(table.postId),
  ],
);

export const deviceKeyBundles = pgTable(
  'device_key_bundles',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    deviceId: text('device_id').notNull(),
    deviceLabel: text('device_label').default('Pulse Web').notNull(),
    identityPublicKeyJwk: text('identity_public_key_jwk').notNull(),
    fingerprint: text('fingerprint').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('device_key_user_device_idx').on(table.userId, table.deviceId),
    index('device_key_user_idx').on(table.userId),
  ],
);

export const blockedUsers = pgTable(
  'blocked_users',
  {
    id: serial('id').primaryKey(),
    blockerId: integer('blocker_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    blockedId: integer('blocked_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('blocked_users_unique_idx').on(table.blockerId, table.blockedId),
    index('blocked_users_blocker_idx').on(table.blockerId),
  ],
);

export const safetyReports = pgTable(
  'safety_reports',
  {
    id: serial('id').primaryKey(),
    reporterId: integer('reporter_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    targetUserId: integer('target_user_id').references(() => users.id, { onDelete: 'set null' }),
    conversationId: integer('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    messageId: integer('message_id').references(() => messages.id, { onDelete: 'set null' }),
    reason: text('reason').notNull(),
    details: text('details').default('').notNull(),
    severity: text('severity').default('medium').notNull(), // 'low' | 'medium' | 'high' | 'critical'
    status: text('status').default('open').notNull(), // 'open' | 'resolved' | 'dismissed'
    adminNotes: text('admin_notes').default('').notNull(),
    resolutionAction: text('resolution_action').default('').notNull(),
    resolvedBy: integer('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    resolvedAt: timestamp('resolved_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('safety_reports_reporter_idx').on(table.reporterId),
    index('safety_reports_target_idx').on(table.targetUserId),
    index('safety_reports_status_idx').on(table.status),
  ],
);

export const encryptedBackups = pgTable(
  'encrypted_backups',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    saltBase64: text('salt_base64').notNull(),
    ivBase64: text('iv_base64').notNull(),
    ciphertext: text('ciphertext').notNull(),
    messageCount: integer('message_count').default(0).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('encrypted_backups_user_idx').on(table.userId, table.createdAt)],
);

export const usersRelations = relations(users, ({ many }) => ({
  memberships: many(conversationMembers),
  messages: many(messages),
  devices: many(linkedDevices),
  communityMemberships: many(communityMembers),
}));

export const communitiesRelations = relations(communities, ({ many }) => ({
  members: many(communityMembers),
  conversations: many(conversations),
}));

export const conversationsRelations = relations(conversations, ({ one, many }) => ({
  community: one(communities, {
    fields: [conversations.communityId],
    references: [communities.id],
  }),
  members: many(conversationMembers),
  messages: many(messages),
  pinnedMessages: many(pinnedMessages),
  inviteLinks: many(inviteLinks),
}));

export const conversationMembersRelations = relations(conversationMembers, ({ one }) => ({
  conversation: one(conversations, {
    fields: [conversationMembers.conversationId],
    references: [conversations.id],
  }),
  user: one(users, {
    fields: [conversationMembers.userId],
    references: [users.id],
  }),
}));

export const messagesRelations = relations(messages, ({ one, many }) => ({
  conversation: one(conversations, {
    fields: [messages.conversationId],
    references: [conversations.id],
  }),
  sender: one(users, {
    fields: [messages.senderId],
    references: [users.id],
  }),
  receipts: many(messageReceipts),
  reactions: many(messageReactions),
  attachments: many(mediaAttachments),
}));

export const callsRelations = relations(calls, ({ one, many }) => ({
  conversation: one(conversations, {
    fields: [calls.conversationId],
    references: [conversations.id],
  }),
  initiator: one(users, {
    fields: [calls.initiatorId],
    references: [users.id],
  }),
  participants: many(callParticipants),
}));

export const callParticipantsRelations = relations(callParticipants, ({ one }) => ({
  call: one(calls, {
    fields: [callParticipants.callId],
    references: [calls.id],
  }),
  user: one(users, {
    fields: [callParticipants.userId],
    references: [users.id],
  }),
}));

export const statusStoriesRelations = relations(statusStories, ({ one, many }) => ({
  user: one(users, {
    fields: [statusStories.userId],
    references: [users.id],
  }),
  views: many(statusViews),
}));

export const statusViewsRelations = relations(statusViews, ({ one }) => ({
  story: one(statusStories, {
    fields: [statusViews.storyId],
    references: [statusStories.id],
  }),
  viewer: one(users, {
    fields: [statusViews.viewerId],
    references: [users.id],
  }),
}));

export const channelsRelations = relations(channels, ({ one, many }) => ({
  creator: one(users, {
    fields: [channels.createdBy],
    references: [users.id],
  }),
  subscribers: many(channelSubscribers),
  posts: many(channelPosts),
}));

export const channelSubscribersRelations = relations(channelSubscribers, ({ one }) => ({
  channel: one(channels, {
    fields: [channelSubscribers.channelId],
    references: [channels.id],
  }),
  user: one(users, {
    fields: [channelSubscribers.userId],
    references: [users.id],
  }),
}));

export const channelPostsRelations = relations(channelPosts, ({ one, many }) => ({
  channel: one(channels, {
    fields: [channelPosts.channelId],
    references: [channels.id],
  }),
  author: one(users, {
    fields: [channelPosts.authorId],
    references: [users.id],
  }),
  reactions: many(channelPostReactions),
}));

export const channelPostReactionsRelations = relations(channelPostReactions, ({ one }) => ({
  post: one(channelPosts, {
    fields: [channelPostReactions.postId],
    references: [channelPosts.id],
  }),
  user: one(users, {
    fields: [channelPostReactions.userId],
    references: [users.id],
  }),
}));

// ---- Email OTP Auth, Server Sessions, System/SMTP Settings & Admin Audit Logs ----
export const emailOtpCodes = pgTable(
  'email_otp_codes',
  {
    id: serial('id').primaryKey(),
    email: text('email').notNull(),
    codeHash: text('code_hash').notNull(),
    attempts: integer('attempts').default(0).notNull(),
    maxAttempts: integer('max_attempts').default(5).notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    consumedAt: timestamp('consumed_at'),
    ipAddress: text('ip_address'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('email_otp_email_idx').on(table.email),
    index('email_otp_expires_idx').on(table.expiresAt),
  ],
);

export const authSessions = pgTable(
  'auth_sessions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    userAgent: text('user_agent').default('').notNull(),
    ipAddress: text('ip_address').default('').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    revokedAt: timestamp('revoked_at'),
    lastUsedAt: timestamp('last_used_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('auth_sessions_user_idx').on(table.userId),
    index('auth_sessions_expires_idx').on(table.expiresAt),
  ],
);

export const systemSettings = pgTable('system_settings', {
  id: integer('id').primaryKey().default(1),
  appName: text('app_name').default('Pulse').notNull(),
  appDomain: text('app_domain').default('pulse.allienticlab.in').notNull(),
  registrationOpen: boolean('registration_open').default(true).notNull(),
  maintenanceMode: boolean('maintenance_mode').default(false).notNull(),
  maintenanceNotice: text('maintenance_notice').default('').notNull(),
  callsEnabled: boolean('calls_enabled').default(true).notNull(),
  groupsEnabled: boolean('groups_enabled').default(true).notNull(),
  storiesEnabled: boolean('stories_enabled').default(true).notNull(),
  channelsEnabled: boolean('channels_enabled').default(true).notNull(),
  mediaUploadsEnabled: boolean('media_uploads_enabled').default(true).notNull(),
  maxUploadMb: integer('max_upload_mb').default(25).notNull(),
  androidMinVersion: text('android_min_version').default('1.0.0').notNull(),
  androidDownloadUrl: text('android_download_url').default('').notNull(),
  webPushEnabled: boolean('web_push_enabled').default(true).notNull(),
  smtpProvider: text('smtp_provider').default('zoho_in').notNull(), // 'zeptomail_in' | 'zeptomail_com' | 'zoho_in' | 'zoho_com' | 'zoho_eu' | 'custom'
  smtpHost: text('smtp_host').default('smtp.zoho.in').notNull(),
  smtpPort: integer('smtp_port').default(465).notNull(),
  smtpSecure: boolean('smtp_secure').default(true).notNull(),
  smtpUser: text('smtp_user').default('').notNull(),
  smtpPassEnc: text('smtp_pass_enc'),
  smtpFromName: text('smtp_from_name').default('Pulse Messenger').notNull(),
  smtpFromEmail: text('smtp_from_email').default('').notNull(),
  cfRealtimeAppId: text('cf_realtime_app_id').default('').notNull(),
  cfRealtimeAppTokenEnc: text('cf_realtime_app_token_enc'),
  cfRealtimeMode: text('cf_realtime_mode').default('auto').notNull(), // 'auto' | 'always' | 'fallback' | 'off'
  cfTurnKeyId: text('cf_turn_key_id').default('').notNull(),
  cfTurnApiTokenEnc: text('cf_turn_api_token_enc'),
  meteredDomain: text('metered_domain').default('').notNull(),
  meteredApiKeyEnc: text('metered_api_key_enc'),
  turnUrls: text('turn_urls').default('').notNull(),
  turnSecretEnc: text('turn_secret_enc'),
  turnUsername: text('turn_username').default('').notNull(),
  turnCredentialEnc: text('turn_credential_enc'),
  cdnBaseUrl: text('cdn_base_url').default('').notNull(),
  vapidPublicKey: text('vapid_public_key').default('').notNull(),
  vapidPrivateKeyEnc: text('vapid_private_key_enc'),
  vapidSubject: text('vapid_subject').default('').notNull(),
  updatedBy: integer('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    endpoint: text('endpoint').notNull().unique(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    userAgent: text('user_agent').default('').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    lastUsedAt: timestamp('last_used_at').defaultNow().notNull(),
  },
  (table) => [index('push_subscriptions_user_idx').on(table.userId)],
);

export const systemAnnouncements = pgTable(
  'system_announcements',
  {
    id: serial('id').primaryKey(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    level: text('level').default('info').notNull(), // 'info' | 'warning' | 'critical'
    targetPlatform: text('target_platform').default('all').notNull(), // 'all' | 'web' | 'android'
    active: boolean('active').default(true).notNull(),
    createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('system_announcements_active_idx').on(table.active, table.createdAt)],
);

export const adminAuditLogs = pgTable(
  'admin_audit_logs',
  {
    id: serial('id').primaryKey(),
    adminId: integer('admin_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    targetType: text('target_type').default('system').notNull(),
    targetId: text('target_id'),
    summary: text('summary').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('admin_audit_created_idx').on(table.createdAt)],
);
