import crypto from 'node:crypto';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  isNull,
  lt,
  ne,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
import { db } from './index.ts';
import {
  conversationMembers,
  conversations,
  deletedMessagesForUser,
  linkedDevices,
  mediaAttachments,
  messageReactions,
  messageReceipts,
  messages,
  pinnedMessages,
  pollOptions,
  polls,
  pollVotes,
  starredMessages,
  users,
} from './schema.ts';
import { getBlockRelation, getBlockedSetsForUser } from './phase4Queries.ts';
import type {
  ConversationSummaryDTO,
  GroupMemberDTO,
  LinkedDeviceDTO,
  MediaAttachmentDTO,
  MessageDTO,
  MessageTickStatus,
  MessageType,
  PollDTO,
  ReactionDTO,
  SearchMessageHitDTO,
  UserProfile,
} from '../shared/types.ts';

function toIso(value: Date | string | null | undefined): string {
  if (!value) return new Date().toISOString();
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function mapUserRow(
  row: typeof users.$inferSelect,
  onlineUserIds?: Set<number>,
  forSelf = false,
): UserProfile {
  const isOnline = onlineUserIds ? onlineUserIds.has(row.id) : false;
  return {
    id: row.id,
    uid: row.uid,
    email: row.email,
    phone: row.phone ?? null,
    username: row.username ?? null,
    displayName: row.displayName,
    bio: row.bio,
    avatarUrl: row.avatarUrl ?? null,
    lastSeenAt: forSelf || row.showLastSeen ? toIso(row.lastSeenAt) : '',
    showLastSeen: row.showLastSeen,
    showReadReceipts: row.showReadReceipts,
    locale: row.locale,
    chatWallpaper: forSelf ? (row.chatWallpaper ?? 'default') : undefined,
    role: row.role === 'admin' ? 'admin' : 'user',
    verified: Boolean(row.verified),
    isSuspended: forSelf ? row.isSuspended : undefined,
    suspendedReason: forSelf ? row.suspendedReason : undefined,
    warningCount: forSelf ? row.warningCount : undefined,
    lastWarningMessage: forSelf ? row.lastWarningMessage : undefined,
    onboarded: row.onboarded,
    online: forSelf || row.showLastSeen ? isOnline : false,
    twoStepEnabled: forSelf ? row.twoStepEnabled : undefined,
    twoStepHint: forSelf ? (row.twoStepHint ?? null) : undefined,
    appLockEnabled: forSelf ? row.appLockEnabled : undefined,
    appLockTimeoutMin: forSelf ? row.appLockTimeoutMin : undefined,
    pushShowPreviews: forSelf ? row.pushShowPreviews : undefined,
    pushMessagesEnabled: forSelf ? row.pushMessagesEnabled : undefined,
    pushGroupsEnabled: forSelf ? row.pushGroupsEnabled : undefined,
    pushCallsEnabled: forSelf ? row.pushCallsEnabled : undefined,
  };
}

export async function upsertUserFromAuth(input: {
  uid: string;
  email: string;
  displayName?: string | null;
  avatarUrl?: string | null;
}): Promise<typeof users.$inferSelect> {
  try {
    const fallbackName =
      input.displayName?.trim() ||
      input.email.split('@')[0]?.replace(/[._-]+/g, ' ') ||
      'Pulse Member';

    const existing = await db.select().from(users).where(eq(users.uid, input.uid)).limit(1);

    let userRow: typeof users.$inferSelect;
    if (existing.length > 0) {
      const [updated] = await db
        .update(users)
        .set({
          email: input.email,
          lastSeenAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(users.uid, input.uid))
        .returning();
      userRow = updated;
    } else {
      const baseHandle = fallbackName
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
        .slice(0, 14) || 'pulse';
      const suffix = crypto.randomBytes(2).toString('hex');
      const [created] = await db
        .insert(users)
        .values({
          uid: input.uid,
          email: input.email,
          displayName: fallbackName,
          username: `${baseHandle}_${suffix}`,
          avatarUrl: input.avatarUrl ?? null,
          lastSeenAt: new Date(),
        })
        .onConflictDoUpdate({
          target: users.uid,
          set: { email: input.email, updatedAt: new Date() },
        })
        .returning();
      userRow = created;
    }

    await ensureSelfNotesConversation(userRow.id);
    return userRow;
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Could not sync user account. Please try again.', { cause: error });
  }
}

export async function ensureSelfNotesConversation(userId: number): Promise<number> {
  try {
    const dmKey = `self:${userId}`;
    const existing = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.dmKey, dmKey))
      .limit(1);

    if (existing.length > 0) {
      return existing[0].id;
    }

    const [created] = await db
      .insert(conversations)
      .values({
        type: 'self',
        dmKey,
        title: 'Saved Notes',
        createdBy: userId,
        lastMessageAt: new Date(),
      })
      .onConflictDoNothing({ target: conversations.dmKey })
      .returning({ id: conversations.id });

    const convId =
      created?.id ??
      (
        await db
          .select({ id: conversations.id })
          .from(conversations)
          .where(eq(conversations.dmKey, dmKey))
          .limit(1)
      )[0].id;

    await db
      .insert(conversationMembers)
      .values({
        conversationId: convId,
        userId,
        role: 'owner',
      })
      .onConflictDoNothing();

    return convId;
  } catch (error) {
    console.error('Failed to ensure Saved Notes conversation:', error);
    throw new Error('Could not initialize workspace.', { cause: error });
  }
}

export async function getUserByUid(uid: string): Promise<typeof users.$inferSelect | null> {
  try {
    const rows = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Failed to load user by uid:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getUserById(id: number): Promise<typeof users.$inferSelect | null> {
  try {
    const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Failed to load user by id:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function updateUserProfile(
  userId: number,
  patch: {
    displayName?: string;
    username?: string | null;
    phone?: string | null;
    bio?: string;
    avatarUrl?: string | null;
    showLastSeen?: boolean;
    showReadReceipts?: boolean;
    locale?: string;
    chatWallpaper?: string;
    onboarded?: boolean;
    pushShowPreviews?: boolean;
    pushMessagesEnabled?: boolean;
    pushGroupsEnabled?: boolean;
    pushCallsEnabled?: boolean;
  },
): Promise<typeof users.$inferSelect> {
  try {
    const updates: Partial<typeof users.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (patch.displayName !== undefined) updates.displayName = patch.displayName.trim();
    if (patch.username !== undefined) {
      updates.username = patch.username ? patch.username.trim().toLowerCase().replace(/^@/, '') : null;
    }
    if (patch.phone !== undefined) {
      updates.phone = patch.phone ? patch.phone.trim() : null;
    }
    if (patch.bio !== undefined) updates.bio = patch.bio.trim();
    if (patch.avatarUrl !== undefined) updates.avatarUrl = patch.avatarUrl;
    if (patch.showLastSeen !== undefined) updates.showLastSeen = patch.showLastSeen;
    if (patch.showReadReceipts !== undefined) updates.showReadReceipts = patch.showReadReceipts;
    if (patch.locale !== undefined) updates.locale = patch.locale;
    if (patch.chatWallpaper !== undefined) updates.chatWallpaper = patch.chatWallpaper;
    if (patch.onboarded !== undefined) updates.onboarded = patch.onboarded;
    if (patch.pushShowPreviews !== undefined) updates.pushShowPreviews = patch.pushShowPreviews;
    if (patch.pushMessagesEnabled !== undefined) updates.pushMessagesEnabled = patch.pushMessagesEnabled;
    if (patch.pushGroupsEnabled !== undefined) updates.pushGroupsEnabled = patch.pushGroupsEnabled;
    if (patch.pushCallsEnabled !== undefined) updates.pushCallsEnabled = patch.pushCallsEnabled;

    const [updated] = await db
      .update(users)
      .set(updates)
      .where(eq(users.id, userId))
      .returning();

    return updated;
  } catch (error: unknown) {
    const pgCode =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code)
        : '';
    if (pgCode === '23505') {
      throw new Error('That username or phone number is already registered on Pulse.', {
        cause: error,
      });
    }
    console.error('Failed to update user profile:', error);
    throw new Error('Could not update profile. Please try again.', { cause: error });
  }
}

export async function touchUserLastSeen(userId: number): Promise<Date> {
  try {
    const now = new Date();
    await db.update(users).set({ lastSeenAt: now }).where(eq(users.id, userId));
    return now;
  } catch (error) {
    console.error('Failed to update lastSeenAt:', error);
    return new Date();
  }
}

export async function searchDirectoryUsers(
  query: string,
  excludeUserId: number,
  onlineUserIds?: Set<number>,
): Promise<UserProfile[]> {
  try {
    const trimmed = query.trim();
    const cleanHandle = trimmed.replace(/^@/, '');
    const rows = trimmed
      ? await db
          .select()
          .from(users)
          .where(
            and(
              ne(users.id, excludeUserId),
              eq(users.isSuspended, false),
              or(
                ilike(users.username, `%${cleanHandle}%`),
                ilike(users.displayName, `%${trimmed}%`),
                ilike(users.email, `%${trimmed}%`),
                ilike(users.phone, `%${trimmed}%`),
              ),
            ),
          )
          .orderBy(
            sql`CASE WHEN lower(${users.username}) = ${cleanHandle.toLowerCase()} THEN 0 WHEN lower(${users.username}) LIKE ${`${cleanHandle.toLowerCase()}%`} THEN 1 ELSE 2 END`,
            desc(users.lastSeenAt),
          )
          .limit(25)
      : await db
          .select()
          .from(users)
          .where(and(ne(users.id, excludeUserId), eq(users.isSuspended, false)))
          .orderBy(desc(users.lastSeenAt))
          .limit(20);

    return rows.map((row) => mapUserRow(row, onlineUserIds));
  } catch (error) {
    console.error('User search failed:', error);
    throw new Error('Could not search directory right now.', { cause: error });
  }
}

export async function listLinkedDevices(userId: number): Promise<LinkedDeviceDTO[]> {
  try {
    const rows = await db
      .select()
      .from(linkedDevices)
      .where(and(eq(linkedDevices.userId, userId), ne(linkedDevices.status, 'revoked')))
      .orderBy(desc(linkedDevices.lastActiveAt));

    return rows.map((row) => ({
      id: row.id,
      deviceName: row.deviceName,
      platform: row.platform,
      status: row.status,
      lastActiveAt: toIso(row.lastActiveAt),
      createdAt: toIso(row.createdAt),
    }));
  } catch (error) {
    console.error('Failed to list linked devices:', error);
    throw new Error('Could not load linked devices.', { cause: error });
  }
}

export async function createLinkedDevice(
  userId: number,
  deviceName: string,
  platform: string,
): Promise<{ device: LinkedDeviceDTO; pairingToken: string }> {
  try {
    const pairingToken = `pulse-link:${crypto.randomBytes(18).toString('base64url')}`;
    const [row] = await db
      .insert(linkedDevices)
      .values({
        userId,
        deviceName: deviceName.trim().slice(0, 80),
        platform: platform.trim().slice(0, 32),
        pairingToken,
        status: 'active',
        lastActiveAt: new Date(),
      })
      .returning();

    return {
      pairingToken,
      device: {
        id: row.id,
        deviceName: row.deviceName,
        platform: row.platform,
        status: row.status,
        lastActiveAt: toIso(row.lastActiveAt),
        createdAt: toIso(row.createdAt),
      },
    };
  } catch (error) {
    console.error('Failed to create linked device:', error);
    throw new Error('Could not register linked device.', { cause: error });
  }
}

export async function revokeLinkedDevice(userId: number, deviceId: number): Promise<boolean> {
  try {
    const deleted = await db
      .update(linkedDevices)
      .set({ status: 'revoked' })
      .where(and(eq(linkedDevices.id, deviceId), eq(linkedDevices.userId, userId)))
      .returning({ id: linkedDevices.id });
    return deleted.length > 0;
  } catch (error) {
    console.error('Failed to revoke linked device:', error);
    throw new Error('Could not unlink device.', { cause: error });
  }
}

export async function getOrCreateDmConversation(
  currentUserId: number,
  targetUserId: number,
): Promise<number> {
  try {
    if (currentUserId === targetUserId) {
      return ensureSelfNotesConversation(currentUserId);
    }

    const targetExists = await getUserById(targetUserId);
    if (!targetExists) {
      throw new Error('Recipient account not found.');
    }

    const low = Math.min(currentUserId, targetUserId);
    const high = Math.max(currentUserId, targetUserId);
    const dmKey = `dm:${low}:${high}`;

    const existing = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.dmKey, dmKey))
      .limit(1);

    if (existing.length > 0) {
      return existing[0].id;
    }

    const [created] = await db
      .insert(conversations)
      .values({
        type: 'dm',
        dmKey,
        createdBy: currentUserId,
        lastMessageAt: new Date(),
      })
      .onConflictDoNothing({ target: conversations.dmKey })
      .returning({ id: conversations.id });

    const convId =
      created?.id ??
      (
        await db
          .select({ id: conversations.id })
          .from(conversations)
          .where(eq(conversations.dmKey, dmKey))
          .limit(1)
      )[0].id;

    await db
      .insert(conversationMembers)
      .values([
        { conversationId: convId, userId: currentUserId, role: 'member' },
        { conversationId: convId, userId: targetUserId, role: 'member' },
      ])
      .onConflictDoNothing();

    return convId;
  } catch (error) {
    if (error instanceof Error && error.message === 'Recipient account not found.') {
      throw error;
    }
    console.error('Failed to create DM conversation:', error);
    throw new Error('Could not open conversation.', { cause: error });
  }
}

export async function isConversationMember(
  conversationId: number,
  userId: number,
): Promise<boolean> {
  try {
    const rows = await db
      .select({ id: conversationMembers.id })
      .from(conversationMembers)
      .where(
        and(
          eq(conversationMembers.conversationId, conversationId),
          eq(conversationMembers.userId, userId),
        ),
      )
      .limit(1);
    return rows.length > 0;
  } catch (error) {
    console.error('Membership check failed:', error);
    throw new Error('Database query failed.', { cause: error });
  }
}

export async function getConversationMemberIds(conversationId: number): Promise<number[]> {
  try {
    const rows = await db
      .select({ userId: conversationMembers.userId })
      .from(conversationMembers)
      .where(eq(conversationMembers.conversationId, conversationId));
    return rows.map((r) => r.userId);
  } catch (error) {
    console.error('Failed to load conversation member IDs:', error);
    throw new Error('Database query failed.', { cause: error });
  }
}

export async function getUserConversationIds(userId: number): Promise<number[]> {
  try {
    const rows = await db
      .select({ conversationId: conversationMembers.conversationId })
      .from(conversationMembers)
      .where(eq(conversationMembers.userId, userId));
    return rows.map((r) => r.conversationId);
  } catch (error) {
    console.error('Failed to load user conversation IDs:', error);
    return [];
  }
}

async function hydrateMessages(
  rawMessages: (typeof messages.$inferSelect)[],
  viewerUserId: number,
): Promise<MessageDTO[]> {
  if (rawMessages.length === 0) return [];

  const msgIds = rawMessages.map((m) => m.id);
  const senderIds = Array.from(new Set(rawMessages.map((m) => m.senderId)));
  const replyIds = Array.from(
    new Set(rawMessages.map((m) => m.replyToId).filter((id): id is number => id !== null)),
  );

  const [
    senderRows,
    replyRows,
    receiptRows,
    reactionRows,
    starredRows,
    pinnedRows,
    attachmentRows,
    pollRows,
  ] = await Promise.all([
    db.select().from(users).where(inArray(users.id, senderIds)),
    replyIds.length > 0
      ? db.select().from(messages).where(inArray(messages.id, replyIds))
      : Promise.resolve([]),
    db.select().from(messageReceipts).where(inArray(messageReceipts.messageId, msgIds)),
    db
      .select({
        messageId: messageReactions.messageId,
        emoji: messageReactions.emoji,
        userId: messageReactions.userId,
        userName: users.displayName,
      })
      .from(messageReactions)
      .innerJoin(users, eq(messageReactions.userId, users.id))
      .where(inArray(messageReactions.messageId, msgIds)),
    db
      .select({ messageId: starredMessages.messageId })
      .from(starredMessages)
      .where(
        and(eq(starredMessages.userId, viewerUserId), inArray(starredMessages.messageId, msgIds)),
      ),
    db
      .select({ messageId: pinnedMessages.messageId })
      .from(pinnedMessages)
      .where(inArray(pinnedMessages.messageId, msgIds)),
    db.select().from(mediaAttachments).where(inArray(mediaAttachments.messageId, msgIds)),
    db.select().from(polls).where(inArray(polls.messageId, msgIds)),
  ]);

  const pollIds = pollRows.map((p) => p.id);
  const [pollOptRows, pollVoteRows] =
    pollIds.length > 0
      ? await Promise.all([
          db
            .select()
            .from(pollOptions)
            .where(inArray(pollOptions.pollId, pollIds))
            .orderBy(asc(pollOptions.sortOrder), asc(pollOptions.id)),
          db
            .select({
              pollId: pollVotes.pollId,
              optionId: pollVotes.optionId,
              userId: pollVotes.userId,
              userName: users.displayName,
            })
            .from(pollVotes)
            .innerJoin(users, eq(pollVotes.userId, users.id))
            .where(inArray(pollVotes.pollId, pollIds)),
        ])
      : [[], []];

  const pollByMsgId = new Map<number, PollDTO>();
  for (const poll of pollRows) {
    const opts = pollOptRows.filter((o) => o.pollId === poll.id);
    const votes = pollVoteRows.filter((v) => v.pollId === poll.id);
    const uniqueVoters = new Set(votes.map((v) => v.userId));
    pollByMsgId.set(poll.messageId, {
      id: poll.id,
      question: poll.question,
      allowMultiple: poll.allowMultiple,
      totalVotes: uniqueVoters.size,
      options: opts.map((o) => {
        const optVotes = votes.filter((v) => v.optionId === o.id);
        return {
          id: o.id,
          label: o.label,
          voteCount: optVotes.length,
          votedByMe: optVotes.some((v) => v.userId === viewerUserId),
          voterNames: optVotes.map((v) => v.userName),
        };
      }),
    });
  }

  const attachmentByMsgId = new Map<number, MediaAttachmentDTO>();
  for (const att of attachmentRows) {
    if (att.messageId) {
      attachmentByMsgId.set(att.messageId, {
        id: att.id,
        uploadId: att.uploadId,
        fileName: att.fileName,
        mimeType: att.mimeType,
        byteSize: att.byteSize,
        width: att.width ?? null,
        height: att.height ?? null,
        durationMs: att.durationMs ?? null,
        status: att.status,
        url: `/api/media/${att.uploadId}/content`,
      });
    }
  }

  const replySenderIds = Array.from(
    new Set(replyRows.map((r) => r.senderId).filter((id) => !senderIds.includes(id))),
  );
  const extraSenders =
    replySenderIds.length > 0
      ? await db.select().from(users).where(inArray(users.id, replySenderIds))
      : [];

  const userMap = new Map<number, typeof users.$inferSelect>();
  for (const u of [...senderRows, ...extraSenders]) userMap.set(u.id, u);

  const replyMap = new Map<number, typeof messages.$inferSelect>();
  for (const r of replyRows) replyMap.set(r.id, r);

  const receiptsByMsg = new Map<number, (typeof messageReceipts.$inferSelect)[]>();
  for (const r of receiptRows) {
    const list = receiptsByMsg.get(r.messageId) ?? [];
    list.push(r);
    receiptsByMsg.set(r.messageId, list);
  }

  const reactionsByMsg = new Map<number, ReactionDTO[]>();
  for (const rx of reactionRows) {
    const list = reactionsByMsg.get(rx.messageId) ?? [];
    list.push({ emoji: rx.emoji, userId: rx.userId, userName: rx.userName });
    reactionsByMsg.set(rx.messageId, list);
  }

  const starredSet = new Set(starredRows.map((s) => s.messageId));
  const pinnedSet = new Set(pinnedRows.map((p) => p.messageId));

  return rawMessages.map((msg) => {
    const sender = userMap.get(msg.senderId);
    const replyTarget = msg.replyToId ? replyMap.get(msg.replyToId) : null;
    const replySender = replyTarget ? userMap.get(replyTarget.senderId) : null;
    const receipts = receiptsByMsg.get(msg.id) ?? [];

    let status: MessageTickStatus = 'sent';
    if (receipts.length > 0) {
      const anyRead = receipts.some((r) => r.readAt !== null);
      const anyDelivered = receipts.some((r) => r.deliveredAt !== null);
      if (anyRead) status = 'read';
      else if (anyDelivered) status = 'delivered';
    }

    let parsedMetadata: Record<string, unknown> | null = null;
    if (msg.metadata) {
      try {
        parsedMetadata = JSON.parse(msg.metadata);
      } catch {
        parsedMetadata = null;
      }
    }

    let parsedMentions: string[] = [];
    if (msg.mentions) {
      try {
        const arr = JSON.parse(msg.mentions);
        if (Array.isArray(arr)) parsedMentions = arr.map(String);
      } catch {
        parsedMentions = [];
      }
    }

    return {
      id: msg.id,
      clientMsgId: msg.clientMsgId,
      conversationId: msg.conversationId,
      senderId: msg.senderId,
      senderName: sender?.displayName ?? 'Pulse User',
      senderAvatarUrl: sender?.avatarUrl ?? null,
      senderVerified: Boolean(sender?.verified),
      type: (msg.type || 'text') as MessageType,
      body: msg.deletedForEveryoneAt ? '' : msg.body,
      encrypted: Boolean(msg.encrypted),
      ciphertext: msg.deletedForEveryoneAt ? null : (msg.ciphertext ?? null),
      expiresAt: msg.expiresAt ? toIso(msg.expiresAt) : null,
      metadata: msg.deletedForEveryoneAt ? null : parsedMetadata,
      mentions: msg.deletedForEveryoneAt ? [] : parsedMentions,
      attachment: msg.deletedForEveryoneAt ? null : (attachmentByMsgId.get(msg.id) ?? null),
      poll: msg.deletedForEveryoneAt ? null : (pollByMsgId.get(msg.id) ?? null),
      replyToId: msg.replyToId ?? null,
      replyTo: replyTarget
        ? {
            id: replyTarget.id,
            senderId: replyTarget.senderId,
            senderName: replySender?.displayName ?? 'Pulse User',
            senderVerified: Boolean(replySender?.verified),
            type: replyTarget.type,
            body: replyTarget.deletedForEveryoneAt
              ? ''
              : replyTarget.body || (replyTarget.encrypted ? 'End-to-end encrypted message' : ''),
            deletedForEveryoneAt: replyTarget.deletedForEveryoneAt
              ? toIso(replyTarget.deletedForEveryoneAt)
              : null,
          }
        : null,
      forwardedFromId: msg.forwardedFromId ?? null,
      isForwarded: msg.isForwarded,
      editedAt: msg.editedAt ? toIso(msg.editedAt) : null,
      deletedForEveryoneAt: msg.deletedForEveryoneAt ? toIso(msg.deletedForEveryoneAt) : null,
      createdAt: toIso(msg.createdAt),
      status,
      reactions: reactionsByMsg.get(msg.id) ?? [],
      isStarred: starredSet.has(msg.id),
      isPinned: pinnedSet.has(msg.id),
    };
  });
}

export async function listConversationsForUser(
  userId: number,
  onlineUserIds: Set<number>,
): Promise<ConversationSummaryDTO[]> {
  try {
    const memberships = await db
      .select({
        member: conversationMembers,
        conversation: conversations,
      })
      .from(conversationMembers)
      .innerJoin(conversations, eq(conversationMembers.conversationId, conversations.id))
      .where(eq(conversationMembers.userId, userId))
      .orderBy(desc(conversations.lastMessageAt));

    if (memberships.length === 0) return [];

    const convIds = memberships.map((m) => m.conversation.id);

    const now = new Date();
    const notExpiredFilter = or(isNull(messages.expiresAt), gt(messages.expiresAt, now));

    const [allMembers, hiddenRows, pinnedRows, blockedSets] = await Promise.all([
      db
        .select({
          conversationId: conversationMembers.conversationId,
          role: conversationMembers.role,
          joinedAt: conversationMembers.joinedAt,
          user: users,
        })
        .from(conversationMembers)
        .innerJoin(users, eq(conversationMembers.userId, users.id))
        .where(inArray(conversationMembers.conversationId, convIds)),
      db
        .select({ messageId: deletedMessagesForUser.messageId })
        .from(deletedMessagesForUser)
        .where(eq(deletedMessagesForUser.userId, userId)),
      db
        .select({
          conversationId: pinnedMessages.conversationId,
          message: messages,
        })
        .from(pinnedMessages)
        .innerJoin(messages, eq(pinnedMessages.messageId, messages.id))
        .where(and(inArray(pinnedMessages.conversationId, convIds), notExpiredFilter))
        .orderBy(desc(pinnedMessages.pinnedAt)),
      getBlockedSetsForUser(userId),
    ]);

    const hiddenSet = new Set(hiddenRows.map((h) => h.messageId));

    const membersByConv = new Map<
      number,
      Array<{ user: typeof users.$inferSelect; role: string; joinedAt: Date }>
    >();
    for (const row of allMembers) {
      const list = membersByConv.get(row.conversationId) ?? [];
      list.push({ user: row.user, role: row.role, joinedAt: row.joinedAt });
      membersByConv.set(row.conversationId, list);
    }

    const hydratedPins = await hydrateMessages(
      pinnedRows.map((p) => p.message),
      userId,
    );
    const pinsByConv = new Map<number, MessageDTO[]>();
    for (const pinMsg of hydratedPins) {
      const list = pinsByConv.get(pinMsg.conversationId) ?? [];
      list.push(pinMsg);
      pinsByConv.set(pinMsg.conversationId, list);
    }

    // Fetch latest message and unread count per conversation
    const summaries: ConversationSummaryDTO[] = [];

    for (const { member, conversation } of memberships) {
      const latestCandidates = await db
        .select()
        .from(messages)
        .where(and(eq(messages.conversationId, conversation.id), notExpiredFilter))
        .orderBy(desc(messages.createdAt), desc(messages.id))
        .limit(10);

      const visibleLatest = latestCandidates.find((m) => !hiddenSet.has(m.id)) ?? null;
      const hydratedLatest = visibleLatest
        ? (await hydrateMessages([visibleLatest], userId))[0]
        : null;

      // Count unread messages sent by others without a readAt receipt for userId
      const unreadResult = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(messages)
        .leftJoin(
          messageReceipts,
          and(eq(messageReceipts.messageId, messages.id), eq(messageReceipts.userId, userId)),
        )
        .where(
          and(
            eq(messages.conversationId, conversation.id),
            ne(messages.senderId, userId),
            isNull(messageReceipts.readAt),
            notExpiredFilter,
            hiddenSet.size > 0
              ? notInArray(messages.id, Array.from(hiddenSet))
              : sql`true`,
          ),
        );

      const convMemberEntries = membersByConv.get(conversation.id) ?? [];
      const otherEntry =
        conversation.type === 'dm'
          ? convMemberEntries.find((m) => m.user.id !== userId) ?? null
          : null;
      const otherRow = otherEntry?.user ?? null;

      const title =
        conversation.type === 'self'
          ? 'Saved Notes'
          : conversation.type === 'dm' && otherRow
            ? otherRow.displayName
            : conversation.title ?? 'Conversation';

      const avatarUrl =
        conversation.type === 'dm' && otherRow ? otherRow.avatarUrl ?? null : conversation.avatarUrl ?? null;

      const membersDto: GroupMemberDTO[] = convMemberEntries.map((entry) => ({
        userId: entry.user.id,
        displayName: entry.user.displayName,
        username: entry.user.username ?? null,
        avatarUrl: entry.user.avatarUrl ?? null,
        verified: Boolean(entry.user.verified),
        role: (entry.role as 'owner' | 'admin' | 'member') ?? 'member',
        online: entry.user.showLastSeen ? onlineUserIds.has(entry.user.id) : false,
        joinedAt: toIso(entry.joinedAt),
      }));

      summaries.push({
        id: conversation.id,
        type: conversation.type as ConversationSummaryDTO['type'],
        title,
        description: conversation.description ?? '',
        avatarUrl,
        communityId: conversation.communityId ?? null,
        myRole: (member.role as 'owner' | 'admin' | 'member') ?? 'member',
        memberCount: membersDto.length,
        members: membersDto,
        otherUser: otherRow ? mapUserRow(otherRow, onlineUserIds) : null,
        lastMessage: hydratedLatest
          ? {
              id: hydratedLatest.id,
              senderId: hydratedLatest.senderId,
              senderName: hydratedLatest.senderName,
              type: hydratedLatest.type,
              body: hydratedLatest.body,
              encrypted: hydratedLatest.encrypted,
              deletedForEveryoneAt: hydratedLatest.deletedForEveryoneAt,
              createdAt: hydratedLatest.createdAt,
              status: hydratedLatest.status,
            }
          : null,
        lastMessageAt: toIso(conversation.lastMessageAt),
        unreadCount: unreadResult[0]?.count ?? 0,
        pinnedAt: member.pinnedAt ? toIso(member.pinnedAt) : null,
        mutedUntil: member.mutedUntil ? toIso(member.mutedUntil) : null,
        draftText: member.draftText,
        chatWallpaper: member.chatWallpaper ?? null,
        disappearingTtlSec: conversation.disappearingTtlSec ?? 0,
        isBlockedByMe: otherRow ? blockedSets.blockedByMe.has(otherRow.id) : false,
        isBlockedByOther: otherRow ? blockedSets.blockedMe.has(otherRow.id) : false,
        pinnedMessages: pinsByConv.get(conversation.id) ?? [],
      });
    }

    summaries.sort((a, b) => {
      if (a.pinnedAt && !b.pinnedAt) return -1;
      if (!a.pinnedAt && b.pinnedAt) return 1;
      if (a.pinnedAt && b.pinnedAt) {
        return new Date(b.pinnedAt).getTime() - new Date(a.pinnedAt).getTime();
      }
      return new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime();
    });

    return summaries;
  } catch (error) {
    console.error('Failed to list conversations:', error);
    throw new Error('Could not load conversations. Please try again.', { cause: error });
  }
}

export async function getMessagesForConversation(
  conversationId: number,
  userId: number,
  options: { beforeId?: number; limit?: number } = {},
): Promise<MessageDTO[]> {
  try {
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
    const hiddenRows = await db
      .select({ messageId: deletedMessagesForUser.messageId })
      .from(deletedMessagesForUser)
      .where(eq(deletedMessagesForUser.userId, userId));
    const hiddenIds = hiddenRows.map((h) => h.messageId);

    const now = new Date();
    const conditions = [
      eq(messages.conversationId, conversationId),
      or(isNull(messages.expiresAt), gt(messages.expiresAt, now)),
    ];
    if (options.beforeId) {
      conditions.push(lt(messages.id, options.beforeId));
    }
    if (hiddenIds.length > 0) {
      conditions.push(notInArray(messages.id, hiddenIds));
    }

    const rows = await db
      .select()
      .from(messages)
      .where(and(...conditions))
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(limit);

    rows.reverse();
    return hydrateMessages(rows, userId);
  } catch (error) {
    console.error('Failed to load messages:', error);
    throw new Error('Could not load messages for this conversation.', { cause: error });
  }
}

export async function createMessage(input: {
  conversationId: number;
  senderId: number;
  clientMsgId: string;
  body: string;
  encrypted?: boolean;
  ciphertext?: string | null;
  type?: string;
  metadata?: Record<string, unknown> | null;
  mentions?: string[];
  uploadId?: string | null;
  replyToId?: number | null;
  forwardedFromId?: number | null;
  isForwarded?: boolean;
  onlineUserIds?: Set<number>;
}): Promise<{ message: MessageDTO; duplicate: boolean; memberIds: number[] }> {
  try {
    const existing = await db
      .select()
      .from(messages)
      .where(
        and(eq(messages.senderId, input.senderId), eq(messages.clientMsgId, input.clientMsgId)),
      )
      .limit(1);

    const memberIds = await getConversationMemberIds(input.conversationId);

    if (existing.length > 0) {
      const [hydrated] = await hydrateMessages([existing[0]], input.senderId);
      return { message: hydrated, duplicate: true, memberIds };
    }

    const [convRow] = await db
      .select({
        type: conversations.type,
        disappearingTtlSec: conversations.disappearingTtlSec,
      })
      .from(conversations)
      .where(eq(conversations.id, input.conversationId))
      .limit(1);

    if (convRow?.type === 'dm' && input.type !== 'system') {
      const otherId = memberIds.find((id) => id !== input.senderId);
      if (otherId) {
        const relation = await getBlockRelation(input.senderId, otherId);
        if (relation.aBlockedB) {
          throw new Error('You have blocked this contact. Unblock them to send messages.');
        }
        if (relation.bBlockedA) {
          throw new Error('You cannot send messages to this contact.');
        }
      }
    }

    let verifiedReplyToId: number | null = null;
    if (input.replyToId) {
      const replyTarget = await db
        .select({ id: messages.id })
        .from(messages)
        .where(
          and(
            eq(messages.id, input.replyToId),
            eq(messages.conversationId, input.conversationId),
          ),
        )
        .limit(1);
      verifiedReplyToId = replyTarget[0]?.id ?? null;
    }

    const now = new Date();
    const isEncrypted = Boolean(input.encrypted && input.ciphertext);
    const disappearingSec = convRow?.disappearingTtlSec ?? 0;
    const expiresAt =
      disappearingSec > 0 && input.type !== 'system'
        ? new Date(now.getTime() + disappearingSec * 1000)
        : null;

    const [inserted] = await db
      .insert(messages)
      .values({
        clientMsgId: input.clientMsgId,
        conversationId: input.conversationId,
        senderId: input.senderId,
        type: input.type ?? 'text',
        body: isEncrypted ? '' : input.body.trim(),
        encrypted: isEncrypted,
        ciphertext: isEncrypted ? (input.ciphertext ?? null) : null,
        metadata: input.metadata ? JSON.stringify(input.metadata) : null,
        mentions: input.mentions && input.mentions.length > 0 ? JSON.stringify(input.mentions) : null,
        replyToId: verifiedReplyToId,
        forwardedFromId: input.forwardedFromId ?? null,
        isForwarded: Boolean(input.isForwarded),
        expiresAt,
        createdAt: now,
      })
      .returning();

    if (input.uploadId) {
      await db
        .update(mediaAttachments)
        .set({ messageId: inserted.id })
        .where(
          and(
            eq(mediaAttachments.uploadId, input.uploadId),
            eq(mediaAttachments.uploaderId, input.senderId),
          ),
        );
    }

    await Promise.all([
      db
        .update(conversations)
        .set({ lastMessageAt: now })
        .where(eq(conversations.id, input.conversationId)),
      db
        .update(conversationMembers)
        .set({ draftText: '' })
        .where(
          and(
            eq(conversationMembers.conversationId, input.conversationId),
            eq(conversationMembers.userId, input.senderId),
          ),
        ),
    ]);

    const otherMemberIds = memberIds.filter((id) => id !== input.senderId);
    if (otherMemberIds.length === 0) {
      // Saved Notes (self conversation): mark delivered & read immediately
      await db
        .insert(messageReceipts)
        .values({
          messageId: inserted.id,
          userId: input.senderId,
          deliveredAt: now,
          readAt: now,
        })
        .onConflictDoNothing();
    } else {
      await db
        .insert(messageReceipts)
        .values(
          otherMemberIds.map((uid) => ({
            messageId: inserted.id,
            userId: uid,
            deliveredAt: input.onlineUserIds?.has(uid) ? now : null,
            readAt: null,
          })),
        )
        .onConflictDoNothing();
    }

    const [hydrated] = await hydrateMessages([inserted], input.senderId);
    return { message: hydrated, duplicate: false, memberIds };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('blocked') || error.message.includes('cannot send messages'))
    ) {
      throw error;
    }
    console.error('Failed to persist message:', error);
    throw new Error('Could not send message. Please try again.', { cause: error });
  }
}

export async function markPendingMessagesDeliveredForUser(
  userId: number,
): Promise<Array<{ conversationId: number; messageIds: number[] }>> {
  try {
    const now = new Date();
    const undelivered = await db
      .select({
        receiptId: messageReceipts.id,
        messageId: messageReceipts.messageId,
        conversationId: messages.conversationId,
      })
      .from(messageReceipts)
      .innerJoin(messages, eq(messageReceipts.messageId, messages.id))
      .where(and(eq(messageReceipts.userId, userId), isNull(messageReceipts.deliveredAt)));

    if (undelivered.length === 0) return [];

    const receiptIds = undelivered.map((u) => u.receiptId);
    await db
      .update(messageReceipts)
      .set({ deliveredAt: now })
      .where(inArray(messageReceipts.id, receiptIds));

    const grouped = new Map<number, number[]>();
    for (const row of undelivered) {
      const list = grouped.get(row.conversationId) ?? [];
      list.push(row.messageId);
      grouped.set(row.conversationId, list);
    }

    return Array.from(grouped.entries()).map(([conversationId, messageIds]) => ({
      conversationId,
      messageIds,
    }));
  } catch (error) {
    console.error('Failed to mark pending delivered:', error);
    return [];
  }
}

export async function markConversationRead(
  userId: number,
  conversationId: number,
): Promise<{ messageIds: number[]; showReadReceipts: boolean }> {
  try {
    const userRow = await getUserById(userId);
    const showReadReceipts = userRow?.showReadReceipts ?? true;
    const now = new Date();

    const unreadMessages = await db
      .select({
        id: messages.id,
      })
      .from(messages)
      .leftJoin(
        messageReceipts,
        and(eq(messageReceipts.messageId, messages.id), eq(messageReceipts.userId, userId)),
      )
      .where(
        and(
          eq(messages.conversationId, conversationId),
          ne(messages.senderId, userId),
          isNull(messageReceipts.readAt),
        ),
      );

    if (unreadMessages.length === 0) {
      return { messageIds: [], showReadReceipts };
    }

    const msgIds = unreadMessages.map((m) => m.id);
    for (const messageId of msgIds) {
      await db
        .insert(messageReceipts)
        .values({
          messageId,
          userId,
          deliveredAt: now,
          readAt: now,
        })
        .onConflictDoUpdate({
          target: [messageReceipts.messageId, messageReceipts.userId],
          set: {
            deliveredAt: sql`COALESCE(${messageReceipts.deliveredAt}, ${now})`,
            readAt: now,
          },
        });
    }

    const maxId = Math.max(...msgIds);
    await db
      .update(conversationMembers)
      .set({ lastReadMessageId: maxId })
      .where(
        and(
          eq(conversationMembers.conversationId, conversationId),
          eq(conversationMembers.userId, userId),
        ),
      );

    return { messageIds: msgIds, showReadReceipts };
  } catch (error) {
    console.error('Failed to mark conversation read:', error);
    throw new Error('Could not update read status.', { cause: error });
  }
}

export async function editMessage(
  messageId: number,
  userId: number,
  newBody: string,
): Promise<MessageDTO> {
  try {
    const existing = await db.select().from(messages).where(eq(messages.id, messageId)).limit(1);
    if (existing.length === 0) throw new Error('Message not found.');
    if (existing[0].senderId !== userId) {
      throw new Error('You can only edit your own messages.');
    }
    if (existing[0].deletedForEveryoneAt) {
      throw new Error('Deleted messages cannot be edited.');
    }

    const [updated] = await db
      .update(messages)
      .set({
        body: newBody.trim(),
        editedAt: new Date(),
      })
      .where(eq(messages.id, messageId))
      .returning();

    const [hydrated] = await hydrateMessages([updated], userId);
    return hydrated;
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('not found') ||
        error.message.includes('only edit') ||
        error.message.includes('cannot be edited'))
    ) {
      throw error;
    }
    console.error('Failed to edit message:', error);
    throw new Error('Could not edit message.', { cause: error });
  }
}

export async function deleteMessageForEveryone(
  messageId: number,
  userId: number,
): Promise<MessageDTO> {
  try {
    const existing = await db.select().from(messages).where(eq(messages.id, messageId)).limit(1);
    if (existing.length === 0) throw new Error('Message not found.');
    if (existing[0].senderId !== userId) {
      throw new Error('You can only delete your own messages for everyone.');
    }

    const [updated] = await db
      .update(messages)
      .set({
        body: '',
        ciphertext: null,
        deletedForEveryoneAt: new Date(),
      })
      .where(eq(messages.id, messageId))
      .returning();

    await db.delete(pinnedMessages).where(eq(pinnedMessages.messageId, messageId));

    const [hydrated] = await hydrateMessages([updated], userId);
    return hydrated;
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('not found') || error.message.includes('only delete'))
    ) {
      throw error;
    }
    console.error('Failed to delete message for everyone:', error);
    throw new Error('Could not delete message.', { cause: error });
  }
}

export async function deleteMessageForMe(messageId: number, userId: number): Promise<void> {
  try {
    await db
      .insert(deletedMessagesForUser)
      .values({ messageId, userId })
      .onConflictDoNothing();
  } catch (error) {
    console.error('Failed to delete message for user:', error);
    throw new Error('Could not hide message.', { cause: error });
  }
}

export async function toggleReaction(
  messageId: number,
  userId: number,
  emoji: string,
): Promise<{ conversationId: number; reactions: ReactionDTO[] }> {
  try {
    const msgRow = await db.select().from(messages).where(eq(messages.id, messageId)).limit(1);
    if (msgRow.length === 0) throw new Error('Message not found.');
    const allowed = await isConversationMember(msgRow[0].conversationId, userId);
    if (!allowed) throw new Error('Forbidden');

    const cleanEmoji = emoji.trim().slice(0, 12);
    const existing = await db
      .select({ id: messageReactions.id })
      .from(messageReactions)
      .where(
        and(
          eq(messageReactions.messageId, messageId),
          eq(messageReactions.userId, userId),
          eq(messageReactions.emoji, cleanEmoji),
        ),
      )
      .limit(1);

    if (existing.length > 0) {
      await db.delete(messageReactions).where(eq(messageReactions.id, existing[0].id));
    } else {
      await db
        .insert(messageReactions)
        .values({ messageId, userId, emoji: cleanEmoji })
        .onConflictDoNothing();
    }

    const updated = await db
      .select({
        emoji: messageReactions.emoji,
        userId: messageReactions.userId,
        userName: users.displayName,
      })
      .from(messageReactions)
      .innerJoin(users, eq(messageReactions.userId, users.id))
      .where(eq(messageReactions.messageId, messageId))
      .orderBy(asc(messageReactions.createdAt));

    return { conversationId: msgRow[0].conversationId, reactions: updated };
  } catch (error) {
    if (error instanceof Error && (error.message === 'Forbidden' || error.message === 'Message not found.')) {
      throw error;
    }
    console.error('Failed to toggle reaction:', error);
    throw new Error('Could not update reaction.', { cause: error });
  }
}

export async function toggleStarMessage(messageId: number, userId: number): Promise<boolean> {
  try {
    const msgRow = await db.select().from(messages).where(eq(messages.id, messageId)).limit(1);
    if (msgRow.length === 0) throw new Error('Message not found.');
    const allowed = await isConversationMember(msgRow[0].conversationId, userId);
    if (!allowed) throw new Error('Forbidden');

    const existing = await db
      .select({ id: starredMessages.id })
      .from(starredMessages)
      .where(and(eq(starredMessages.messageId, messageId), eq(starredMessages.userId, userId)))
      .limit(1);

    if (existing.length > 0) {
      await db.delete(starredMessages).where(eq(starredMessages.id, existing[0].id));
      return false;
    }

    await db.insert(starredMessages).values({ messageId, userId }).onConflictDoNothing();
    return true;
  } catch (error) {
    if (error instanceof Error && (error.message === 'Forbidden' || error.message === 'Message not found.')) {
      throw error;
    }
    console.error('Failed to toggle star:', error);
    throw new Error('Could not update starred message.', { cause: error });
  }
}

export async function listStarredMessagesForUser(userId: number): Promise<MessageDTO[]> {
  try {
    const rows = await db
      .select({ message: messages })
      .from(starredMessages)
      .innerJoin(messages, eq(starredMessages.messageId, messages.id))
      .where(eq(starredMessages.userId, userId))
      .orderBy(desc(starredMessages.createdAt))
      .limit(100);

    return hydrateMessages(
      rows.map((r) => r.message),
      userId,
    );
  } catch (error) {
    console.error('Failed to load starred messages:', error);
    throw new Error('Could not load starred messages.', { cause: error });
  }
}

export async function togglePinMessage(
  conversationId: number,
  messageId: number,
  userId: number,
): Promise<{ pinned: boolean; pinnedMessages: MessageDTO[] }> {
  try {
    const allowed = await isConversationMember(conversationId, userId);
    if (!allowed) throw new Error('Forbidden');

    const existing = await db
      .select({ id: pinnedMessages.id })
      .from(pinnedMessages)
      .where(
        and(
          eq(pinnedMessages.conversationId, conversationId),
          eq(pinnedMessages.messageId, messageId),
        ),
      )
      .limit(1);

    let pinned = false;
    if (existing.length > 0) {
      await db.delete(pinnedMessages).where(eq(pinnedMessages.id, existing[0].id));
      pinned = false;
    } else {
      await db
        .insert(pinnedMessages)
        .values({ conversationId, messageId, pinnedBy: userId })
        .onConflictDoNothing();
      pinned = true;
    }

    const pinRows = await db
      .select({ message: messages })
      .from(pinnedMessages)
      .innerJoin(messages, eq(pinnedMessages.messageId, messages.id))
      .where(eq(pinnedMessages.conversationId, conversationId))
      .orderBy(desc(pinnedMessages.pinnedAt));

    const hydrated = await hydrateMessages(
      pinRows.map((p) => p.message),
      userId,
    );
    return { pinned, pinnedMessages: hydrated };
  } catch (error) {
    if (error instanceof Error && error.message === 'Forbidden') throw error;
    console.error('Failed to toggle pinned message:', error);
    throw new Error('Could not update pinned message.', { cause: error });
  }
}

export async function updateMemberPreferences(
  conversationId: number,
  userId: number,
  patch: {
    pinned?: boolean;
    mutedUntil?: string | null;
    draftText?: string;
    chatWallpaper?: string | null;
  },
): Promise<void> {
  try {
    const updates: Partial<typeof conversationMembers.$inferInsert> = {};
    if (patch.pinned !== undefined) {
      updates.pinnedAt = patch.pinned ? new Date() : null;
    }
    if (patch.mutedUntil !== undefined) {
      updates.mutedUntil = patch.mutedUntil ? new Date(patch.mutedUntil) : null;
    }
    if (patch.draftText !== undefined) {
      updates.draftText = patch.draftText.slice(0, 4000);
    }
    if (patch.chatWallpaper !== undefined) {
      updates.chatWallpaper = patch.chatWallpaper;
    }

    if (Object.keys(updates).length === 0) return;

    await db
      .update(conversationMembers)
      .set(updates)
      .where(
        and(
          eq(conversationMembers.conversationId, conversationId),
          eq(conversationMembers.userId, userId),
        ),
      );
  } catch (error) {
    console.error('Failed to update member preferences:', error);
    throw new Error('Could not save conversation settings.', { cause: error });
  }
}

export async function searchMessagesForUser(
  userId: number,
  query: string,
  conversationId?: number,
): Promise<SearchMessageHitDTO[]> {
  try {
    const trimmed = query.trim();
    if (!trimmed) return [];

    const memberConvIds = await getUserConversationIds(userId);
    if (memberConvIds.length === 0) return [];

    if (conversationId && !memberConvIds.includes(conversationId)) {
      return [];
    }

    const targetConvIds = conversationId ? [conversationId] : memberConvIds;
    const hiddenRows = await db
      .select({ messageId: deletedMessagesForUser.messageId })
      .from(deletedMessagesForUser)
      .where(eq(deletedMessagesForUser.userId, userId));
    const hiddenIds = hiddenRows.map((h) => h.messageId);

    const conditions = [
      inArray(messages.conversationId, targetConvIds),
      isNull(messages.deletedForEveryoneAt),
      ilike(messages.body, `%${trimmed}%`),
    ];
    if (hiddenIds.length > 0) {
      conditions.push(notInArray(messages.id, hiddenIds));
    }

    const rows = await db
      .select({
        id: messages.id,
        conversationId: messages.conversationId,
        senderId: messages.senderId,
        senderName: users.displayName,
        senderVerified: users.verified,
        body: messages.body,
        createdAt: messages.createdAt,
        convType: conversations.type,
        convTitle: conversations.title,
      })
      .from(messages)
      .innerJoin(users, eq(messages.senderId, users.id))
      .innerJoin(conversations, eq(messages.conversationId, conversations.id))
      .where(and(...conditions))
      .orderBy(desc(messages.createdAt))
      .limit(40);

    // Resolve DM display titles
    const convIdsInHits = Array.from(new Set(rows.map((r) => r.conversationId)));
    const otherMembers =
      convIdsInHits.length > 0
        ? await db
            .select({
              conversationId: conversationMembers.conversationId,
              userId: users.id,
              displayName: users.displayName,
            })
            .from(conversationMembers)
            .innerJoin(users, eq(conversationMembers.userId, users.id))
            .where(inArray(conversationMembers.conversationId, convIdsInHits))
        : [];

    const titleByConv = new Map<number, string>();
    for (const row of rows) {
      if (row.convType === 'self') {
        titleByConv.set(row.conversationId, 'Saved Notes');
      } else if (row.convType === 'dm') {
        const other = otherMembers.find(
          (m) => m.conversationId === row.conversationId && m.userId !== userId,
        );
        titleByConv.set(row.conversationId, other?.displayName ?? 'Direct Chat');
      } else {
        titleByConv.set(row.conversationId, row.convTitle ?? 'Conversation');
      }
    }

    return rows.map((r) => ({
      id: r.id,
      conversationId: r.conversationId,
      conversationTitle: titleByConv.get(r.conversationId) ?? 'Chat',
      senderId: r.senderId,
      senderName: r.senderName,
      senderVerified: Boolean(r.senderVerified),
      body: r.body,
      createdAt: toIso(r.createdAt),
    }));
  } catch (error) {
    console.error('Message search failed:', error);
    throw new Error('Could not search messages right now.', { cause: error });
  }
}
