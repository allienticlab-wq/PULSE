import { and, desc, eq, gt, inArray, lte, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  channelPostReactions,
  channelPosts,
  channels,
  channelSubscribers,
  mediaAttachments,
  statusStories,
  statusViews,
  users,
} from './schema.ts';
import type {
  ChannelCategory,
  ChannelPostDTO,
  ChannelReactionAggregateDTO,
  ChannelSummaryDTO,
  StatusAuthorGroupDTO,
  StatusBackgroundKey,
  StatusKind,
  StatusStoryDTO,
  StatusViewerDTO,
} from '../shared/types.ts';

const STATUS_TTL_MS = 24 * 60 * 60 * 1000;

export async function purgeExpiredStatusStories(): Promise<number> {
  try {
    const now = new Date();
    const deleted = await db
      .delete(statusStories)
      .where(lte(statusStories.expiresAt, now))
      .returning({ id: statusStories.id });
    return deleted.length;
  } catch (error) {
    console.error('Failed to purge expired status stories:', error);
    return 0;
  }
}

export async function listActiveStatusFeed(viewerUserId: number): Promise<{
  myStories: StatusStoryDTO[];
  contactGroups: StatusAuthorGroupDTO[];
}> {
  try {
    const now = new Date();
    const storyRows = await db
      .select({
        story: statusStories,
        authorName: users.displayName,
        authorUsername: users.username,
        authorAvatarUrl: users.avatarUrl,
        authorVerified: users.verified,
      })
      .from(statusStories)
      .innerJoin(users, eq(statusStories.userId, users.id))
      .where(gt(statusStories.expiresAt, now))
      .orderBy(statusStories.createdAt);

    if (storyRows.length === 0) {
      return { myStories: [], contactGroups: [] };
    }

    const storyIds = storyRows.map((r) => r.story.id);
    const viewRows = await db
      .select({
        storyId: statusViews.storyId,
        viewerId: statusViews.viewerId,
        viewedAt: statusViews.viewedAt,
        displayName: users.displayName,
        username: users.username,
        avatarUrl: users.avatarUrl,
        verified: users.verified,
      })
      .from(statusViews)
      .innerJoin(users, eq(statusViews.viewerId, users.id))
      .where(inArray(statusViews.storyId, storyIds))
      .orderBy(desc(statusViews.viewedAt));

    const viewsByStory = new Map<number, typeof viewRows>();
    for (const v of viewRows) {
      const list = viewsByStory.get(v.storyId) ?? [];
      list.push(v);
      viewsByStory.set(v.storyId, list);
    }

    const myStories: StatusStoryDTO[] = [];
    const groupsMap = new Map<number, StatusAuthorGroupDTO>();

    for (const row of storyRows) {
      const s = row.story;
      const isOwn = s.userId === viewerUserId;
      const storyViewsList = viewsByStory.get(s.id) ?? [];
      const hasViewed = isOwn || storyViewsList.some((v) => v.viewerId === viewerUserId);

      const dto: StatusStoryDTO = {
        id: s.id,
        userId: s.userId,
        authorName: row.authorName,
        authorUsername: row.authorUsername,
        authorAvatarUrl: row.authorAvatarUrl,
        authorVerified: Boolean(row.authorVerified),
        kind: s.kind as StatusKind,
        caption: s.caption,
        background: (s.background as StatusBackgroundKey) || 'indigo',
        mediaUploadId: s.mediaUploadId ?? null,
        mediaUrl: s.mediaUploadId ? `/api/media/${s.mediaUploadId}/content` : null,
        mediaMimeType: s.mediaMimeType ?? null,
        createdAt: s.createdAt.toISOString(),
        expiresAt: s.expiresAt.toISOString(),
        hasViewed,
        viewCount: storyViewsList.length,
        // Strictly restrict detailed viewer list to the story owner
        ...(isOwn
          ? {
              viewers: storyViewsList.map((v) => ({
                viewerId: v.viewerId,
                displayName: v.displayName,
                username: v.username,
                avatarUrl: v.avatarUrl,
                verified: Boolean(v.verified),
                viewedAt: v.viewedAt.toISOString(),
              })),
            }
          : {}),
      };

      if (isOwn) {
        myStories.push(dto);
      } else {
        const existing = groupsMap.get(s.userId);
        if (!existing) {
          groupsMap.set(s.userId, {
            userId: s.userId,
            displayName: row.authorName,
            username: row.authorUsername,
            avatarUrl: row.authorAvatarUrl,
            verified: Boolean(row.authorVerified),
            isOwn: false,
            latestAt: dto.createdAt,
            unseenCount: hasViewed ? 0 : 1,
            stories: [dto],
          });
        } else {
          existing.stories.push(dto);
          if (dto.createdAt > existing.latestAt) existing.latestAt = dto.createdAt;
          if (!hasViewed) existing.unseenCount += 1;
        }
      }
    }

    const contactGroups = Array.from(groupsMap.values()).sort((a, b) => {
      if (a.unseenCount > 0 && b.unseenCount === 0) return -1;
      if (a.unseenCount === 0 && b.unseenCount > 0) return 1;
      return b.latestAt.localeCompare(a.latestAt);
    });

    return { myStories, contactGroups };
  } catch (error) {
    console.error('Failed to list active status feed:', error);
    throw new Error('Could not load status stories.', { cause: error });
  }
}

export async function createStatusStory(input: {
  userId: number;
  kind: StatusKind;
  caption: string;
  background?: StatusBackgroundKey;
  mediaUploadId?: string | null;
}): Promise<StatusStoryDTO> {
  try {
    let verifiedUploadId: string | null = null;
    let verifiedMimeType: string | null = null;

    if (input.kind !== 'text') {
      if (!input.mediaUploadId) {
        throw new Error('Media attachment is required for photo or video stories.');
      }
      const attRows = await db
        .select()
        .from(mediaAttachments)
        .where(
          and(
            eq(mediaAttachments.uploadId, input.mediaUploadId),
            eq(mediaAttachments.uploaderId, input.userId),
            eq(mediaAttachments.status, 'ready'),
          ),
        )
        .limit(1);
      if (attRows.length === 0) {
        throw new Error('Uploaded media not found or not ready.');
      }
      const att = attRows[0];
      if (input.kind === 'image' && !att.mimeType.startsWith('image/')) {
        throw new Error('Invalid image media attachment.');
      }
      if (input.kind === 'video' && !att.mimeType.startsWith('video/')) {
        throw new Error('Invalid video media attachment.');
      }
      verifiedUploadId = att.uploadId;
      verifiedMimeType = att.mimeType;
    } else if (!input.caption.trim()) {
      throw new Error('Text status cannot be empty.');
    }

    const expiresAt = new Date(Date.now() + STATUS_TTL_MS);
    const [created] = await db
      .insert(statusStories)
      .values({
        userId: input.userId,
        kind: input.kind,
        caption: input.caption.trim(),
        background: input.background ?? 'indigo',
        mediaUploadId: verifiedUploadId,
        mediaMimeType: verifiedMimeType,
        expiresAt,
      })
      .returning();

    const [author] = await db
      .select({
        displayName: users.displayName,
        username: users.username,
        avatarUrl: users.avatarUrl,
        verified: users.verified,
      })
      .from(users)
      .where(eq(users.id, input.userId))
      .limit(1);

    return {
      id: created.id,
      userId: created.userId,
      authorName: author?.displayName ?? 'Pulse User',
      authorUsername: author?.username ?? null,
      authorAvatarUrl: author?.avatarUrl ?? null,
      authorVerified: Boolean(author?.verified),
      kind: created.kind as StatusKind,
      caption: created.caption,
      background: created.background as StatusBackgroundKey,
      mediaUploadId: created.mediaUploadId ?? null,
      mediaUrl: created.mediaUploadId ? `/api/media/${created.mediaUploadId}/content` : null,
      mediaMimeType: created.mediaMimeType ?? null,
      createdAt: created.createdAt.toISOString(),
      expiresAt: created.expiresAt.toISOString(),
      hasViewed: true,
      viewCount: 0,
      viewers: [],
    };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('required') ||
        error.message.includes('not found') ||
        error.message.includes('Invalid') ||
        error.message.includes('empty'))
    ) {
      throw error;
    }
    console.error('Failed to create status story:', error);
    throw new Error('Could not publish status story.', { cause: error });
  }
}

export async function markStatusStoryViewed(
  storyId: number,
  viewerId: number,
): Promise<{ ownerUserId: number; viewCount: number }> {
  try {
    const now = new Date();
    const [story] = await db
      .select()
      .from(statusStories)
      .where(and(eq(statusStories.id, storyId), gt(statusStories.expiresAt, now)))
      .limit(1);

    if (!story) {
      throw new Error('Status story not found or expired.');
    }

    if (story.userId !== viewerId) {
      await db
        .insert(statusViews)
        .values({ storyId, viewerId })
        .onConflictDoNothing({ target: [statusViews.storyId, statusViews.viewerId] });
    }

    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(statusViews)
      .where(eq(statusViews.storyId, storyId));

    return { ownerUserId: story.userId, viewCount: count ?? 0 };
  } catch (error) {
    if (error instanceof Error && error.message.includes('not found')) throw error;
    console.error('Failed to record status view:', error);
    throw new Error('Could not mark status as viewed.', { cause: error });
  }
}

export async function getStatusStoryViewers(
  storyId: number,
  requesterId: number,
): Promise<StatusViewerDTO[]> {
  try {
    const [story] = await db
      .select({ id: statusStories.id, userId: statusStories.userId })
      .from(statusStories)
      .where(eq(statusStories.id, storyId))
      .limit(1);

    if (!story) throw new Error('Status story not found.');
    if (story.userId !== requesterId) throw new Error('Forbidden');

    const rows = await db
      .select({
        viewerId: statusViews.viewerId,
        viewedAt: statusViews.viewedAt,
        displayName: users.displayName,
        username: users.username,
        avatarUrl: users.avatarUrl,
        verified: users.verified,
      })
      .from(statusViews)
      .innerJoin(users, eq(statusViews.viewerId, users.id))
      .where(eq(statusViews.storyId, storyId))
      .orderBy(desc(statusViews.viewedAt));

    return rows.map((r) => ({
      viewerId: r.viewerId,
      displayName: r.displayName,
      username: r.username,
      avatarUrl: r.avatarUrl,
      verified: Boolean(r.verified),
      viewedAt: r.viewedAt.toISOString(),
    }));
  } catch (error) {
    if (error instanceof Error && (error.message === 'Forbidden' || error.message.includes('not found'))) {
      throw error;
    }
    console.error('Failed to load status viewers:', error);
    throw new Error('Could not load viewers.', { cause: error });
  }
}

export async function deleteStatusStory(storyId: number, requesterId: number): Promise<void> {
  try {
    const [story] = await db
      .select({ id: statusStories.id, userId: statusStories.userId })
      .from(statusStories)
      .where(eq(statusStories.id, storyId))
      .limit(1);

    if (!story) throw new Error('Status story not found.');
    if (story.userId !== requesterId) throw new Error('Forbidden');

    await db.delete(statusStories).where(eq(statusStories.id, storyId));
  } catch (error) {
    if (error instanceof Error && (error.message === 'Forbidden' || error.message.includes('not found'))) {
      throw error;
    }
    console.error('Failed to delete status story:', error);
    throw new Error('Could not delete status story.', { cause: error });
  }
}

// ---- Broadcast Channels ----

export async function listChannelsForUser(
  userId: number,
  searchQuery?: string,
): Promise<ChannelSummaryDTO[]> {
  try {
    const allChannels = await db
      .select()
      .from(channels)
      .orderBy(desc(channels.lastPostAt));

    if (allChannels.length === 0) return [];

    const channelIds = allChannels.map((c) => c.id);

    const [subCounts, mySubs, latestPosts] = await Promise.all([
      db
        .select({
          channelId: channelSubscribers.channelId,
          count: sql<number>`count(*)::int`,
        })
        .from(channelSubscribers)
        .where(inArray(channelSubscribers.channelId, channelIds))
        .groupBy(channelSubscribers.channelId),
      db
        .select()
        .from(channelSubscribers)
        .where(
          and(
            inArray(channelSubscribers.channelId, channelIds),
            eq(channelSubscribers.userId, userId),
          ),
        ),
      db
        .select({
          channelId: channelPosts.channelId,
          kind: channelPosts.kind,
          body: channelPosts.body,
          createdAt: channelPosts.createdAt,
        })
        .from(channelPosts)
        .where(inArray(channelPosts.channelId, channelIds))
        .orderBy(desc(channelPosts.createdAt)),
    ]);

    const subCountMap = new Map(subCounts.map((s) => [s.channelId, s.count]));
    const mySubMap = new Map(mySubs.map((s) => [s.channelId, s]));
    const latestPostMap = new Map<number, string>();
    for (const p of latestPosts) {
      if (!latestPostMap.has(p.channelId)) {
        const preview =
          p.body.trim() || (p.kind === 'image' ? 'Photo broadcast' : p.kind === 'video' ? 'Video broadcast' : 'Update');
        latestPostMap.set(p.channelId, preview);
      }
    }

    const q = searchQuery?.trim().toLowerCase() ?? '';
    return allChannels
      .filter((c) => {
        if (!q) return true;
        return (
          c.name.toLowerCase().includes(q) ||
          c.handle.toLowerCase().includes(q) ||
          c.description.toLowerCase().includes(q) ||
          c.category.toLowerCase().includes(q)
        );
      })
      .map((c) => {
        const sub = mySubMap.get(c.id);
        return {
          id: c.id,
          handle: c.handle,
          name: c.name,
          description: c.description,
          category: (c.category as ChannelCategory) || 'General',
          avatarUrl: c.avatarUrl ?? null,
          verified: c.verified,
          createdBy: c.createdBy,
          subscriberCount: subCountMap.get(c.id) ?? 0,
          isSubscribed: Boolean(sub),
          myRole: (sub?.role as 'owner' | 'admin' | 'subscriber') ?? null,
          muted: Boolean(sub?.muted),
          lastPostPreview: latestPostMap.get(c.id) ?? null,
          lastPostAt: c.lastPostAt.toISOString(),
          createdAt: c.createdAt.toISOString(),
        };
      });
  } catch (error) {
    console.error('Failed to list channels:', error);
    throw new Error('Could not load channels.', { cause: error });
  }
}

export async function createChannel(input: {
  creatorId: number;
  name: string;
  handle: string;
  description?: string;
  category?: ChannelCategory;
}): Promise<ChannelSummaryDTO> {
  try {
    const cleanHandle = input.handle
      .trim()
      .toLowerCase()
      .replace(/^@+/, '')
      .replace(/[^a-z0-9-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');

    if (cleanHandle.length < 3 || cleanHandle.length > 32) {
      throw new Error('Channel handle must be 3 to 32 letters, numbers, or hyphens.');
    }

    const existing = await db
      .select({ id: channels.id })
      .from(channels)
      .where(eq(channels.handle, cleanHandle))
      .limit(1);

    if (existing.length > 0) {
      throw new Error('That channel handle is already taken.');
    }

    const [created] = await db
      .insert(channels)
      .values({
        handle: cleanHandle,
        name: input.name.trim(),
        description: (input.description ?? '').trim(),
        category: input.category ?? 'General',
        createdBy: input.creatorId,
      })
      .returning();

    await db.insert(channelSubscribers).values({
      channelId: created.id,
      userId: input.creatorId,
      role: 'owner',
      muted: false,
    });

    return {
      id: created.id,
      handle: created.handle,
      name: created.name,
      description: created.description,
      category: created.category as ChannelCategory,
      avatarUrl: created.avatarUrl ?? null,
      verified: created.verified,
      createdBy: created.createdBy,
      subscriberCount: 1,
      isSubscribed: true,
      myRole: 'owner',
      muted: false,
      lastPostPreview: null,
      lastPostAt: created.lastPostAt.toISOString(),
      createdAt: created.createdAt.toISOString(),
    };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('handle') || error.message.includes('taken'))
    ) {
      throw error;
    }
    console.error('Failed to create channel:', error);
    throw new Error('Could not create channel.', { cause: error });
  }
}

export async function followChannel(channelId: number, userId: number): Promise<void> {
  try {
    const [chan] = await db
      .select({ id: channels.id })
      .from(channels)
      .where(eq(channels.id, channelId))
      .limit(1);
    if (!chan) throw new Error('Channel not found.');

    await db
      .insert(channelSubscribers)
      .values({ channelId, userId, role: 'subscriber', muted: false })
      .onConflictDoNothing({
        target: [channelSubscribers.channelId, channelSubscribers.userId],
      });
  } catch (error) {
    if (error instanceof Error && error.message.includes('not found')) throw error;
    console.error('Failed to follow channel:', error);
    throw new Error('Could not follow channel.', { cause: error });
  }
}

export async function unfollowChannel(channelId: number, userId: number): Promise<void> {
  try {
    const [sub] = await db
      .select()
      .from(channelSubscribers)
      .where(
        and(eq(channelSubscribers.channelId, channelId), eq(channelSubscribers.userId, userId)),
      )
      .limit(1);
    if (!sub) return;
    if (sub.role === 'owner') {
      throw new Error('Channel owners cannot unfollow their own channel. Delete it instead.');
    }
    await db
      .delete(channelSubscribers)
      .where(
        and(eq(channelSubscribers.channelId, channelId), eq(channelSubscribers.userId, userId)),
      );
  } catch (error) {
    if (error instanceof Error && error.message.includes('owners cannot')) throw error;
    console.error('Failed to unfollow channel:', error);
    throw new Error('Could not unfollow channel.', { cause: error });
  }
}

export async function setChannelMute(
  channelId: number,
  userId: number,
  muted: boolean,
): Promise<boolean> {
  try {
    const updated = await db
      .update(channelSubscribers)
      .set({ muted })
      .where(
        and(eq(channelSubscribers.channelId, channelId), eq(channelSubscribers.userId, userId)),
      )
      .returning({ muted: channelSubscribers.muted });
    if (updated.length === 0) throw new Error('Follow this channel first.');
    return updated[0].muted;
  } catch (error) {
    if (error instanceof Error && error.message.includes('Follow')) throw error;
    console.error('Failed to update channel mute state:', error);
    throw new Error('Could not update notification preference.', { cause: error });
  }
}

export async function deleteChannel(channelId: number, requesterId: number): Promise<void> {
  try {
    const [chan] = await db
      .select({ id: channels.id, createdBy: channels.createdBy })
      .from(channels)
      .where(eq(channels.id, channelId))
      .limit(1);
    if (!chan) throw new Error('Channel not found.');
    if (chan.createdBy !== requesterId) throw new Error('Forbidden');
    await db.delete(channels).where(eq(channels.id, channelId));
  } catch (error) {
    if (error instanceof Error && (error.message === 'Forbidden' || error.message.includes('not found'))) {
      throw error;
    }
    console.error('Failed to delete channel:', error);
    throw new Error('Could not delete channel.', { cause: error });
  }
}

async function aggregatePostReactions(
  postIds: number[],
  viewerId: number,
): Promise<Map<number, ChannelReactionAggregateDTO[]>> {
  const result = new Map<number, ChannelReactionAggregateDTO[]>();
  if (postIds.length === 0) return result;

  const rows = await db
    .select()
    .from(channelPostReactions)
    .where(inArray(channelPostReactions.postId, postIds));

  const perPost = new Map<number, Map<string, { count: number; reactedByMe: boolean }>>();
  for (const r of rows) {
    let emojiMap = perPost.get(r.postId);
    if (!emojiMap) {
      emojiMap = new Map();
      perPost.set(r.postId, emojiMap);
    }
    const prev = emojiMap.get(r.emoji) ?? { count: 0, reactedByMe: false };
    prev.count += 1;
    if (r.userId === viewerId) prev.reactedByMe = true;
    emojiMap.set(r.emoji, prev);
  }

  for (const [postId, emojiMap] of perPost.entries()) {
    const list: ChannelReactionAggregateDTO[] = Array.from(emojiMap.entries())
      .map(([emoji, stats]) => ({
        emoji,
        count: stats.count,
        reactedByMe: stats.reactedByMe,
      }))
      .sort((a, b) => b.count - a.count);
    result.set(postId, list);
  }
  return result;
}

export async function listChannelPosts(
  channelId: number,
  viewerId: number,
  limit = 40,
): Promise<ChannelPostDTO[]> {
  try {
    const [chan] = await db
      .select({ id: channels.id })
      .from(channels)
      .where(eq(channels.id, channelId))
      .limit(1);
    if (!chan) throw new Error('Channel not found.');

    const rows = await db
      .select({
        post: channelPosts,
        authorName: users.displayName,
      })
      .from(channelPosts)
      .innerJoin(users, eq(channelPosts.authorId, users.id))
      .where(eq(channelPosts.channelId, channelId))
      .orderBy(desc(channelPosts.createdAt))
      .limit(limit);

    if (rows.length === 0) return [];

    const postIds = rows.map((r) => r.post.id);

    // Increment view counts for recent posts viewed by non-authors
    await db
      .update(channelPosts)
      .set({ viewCount: sql`${channelPosts.viewCount} + 1` })
      .where(inArray(channelPosts.id, postIds));

    const reactionsMap = await aggregatePostReactions(postIds, viewerId);

    return rows.reverse().map((r) => ({
      id: r.post.id,
      channelId: r.post.channelId,
      authorId: r.post.authorId,
      authorName: r.authorName,
      kind: r.post.kind as StatusKind,
      body: r.post.body,
      mediaUploadId: r.post.mediaUploadId ?? null,
      mediaUrl: r.post.mediaUploadId ? `/api/media/${r.post.mediaUploadId}/content` : null,
      mediaMimeType: r.post.mediaMimeType ?? null,
      viewCount: r.post.viewCount + 1,
      reactions: reactionsMap.get(r.post.id) ?? [],
      createdAt: r.post.createdAt.toISOString(),
    }));
  } catch (error) {
    if (error instanceof Error && error.message.includes('not found')) throw error;
    console.error('Failed to list channel posts:', error);
    throw new Error('Could not load channel broadcasts.', { cause: error });
  }
}

export async function createChannelPost(input: {
  channelId: number;
  authorId: number;
  kind: StatusKind;
  body: string;
  mediaUploadId?: string | null;
}): Promise<ChannelPostDTO> {
  try {
    const [sub] = await db
      .select()
      .from(channelSubscribers)
      .where(
        and(
          eq(channelSubscribers.channelId, input.channelId),
          eq(channelSubscribers.userId, input.authorId),
        ),
      )
      .limit(1);

    if (!sub || (sub.role !== 'owner' && sub.role !== 'admin')) {
      throw new Error('Only channel owners and admins can publish broadcasts.');
    }

    let verifiedUploadId: string | null = null;
    let verifiedMimeType: string | null = null;
    if (input.kind !== 'text' && input.mediaUploadId) {
      const [att] = await db
        .select()
        .from(mediaAttachments)
        .where(
          and(
            eq(mediaAttachments.uploadId, input.mediaUploadId),
            eq(mediaAttachments.uploaderId, input.authorId),
            eq(mediaAttachments.status, 'ready'),
          ),
        )
        .limit(1);
      if (!att) throw new Error('Uploaded media attachment not found.');
      verifiedUploadId = att.uploadId;
      verifiedMimeType = att.mimeType;
    }

    if (!input.body.trim() && !verifiedUploadId) {
      throw new Error('Broadcast post cannot be empty.');
    }

    const [created] = await db
      .insert(channelPosts)
      .values({
        channelId: input.channelId,
        authorId: input.authorId,
        kind: verifiedUploadId ? input.kind : 'text',
        body: input.body.trim(),
        mediaUploadId: verifiedUploadId,
        mediaMimeType: verifiedMimeType,
        viewCount: 1,
      })
      .returning();

    await db
      .update(channels)
      .set({ lastPostAt: created.createdAt })
      .where(eq(channels.id, input.channelId));

    const [author] = await db
      .select({ displayName: users.displayName })
      .from(users)
      .where(eq(users.id, input.authorId))
      .limit(1);

    return {
      id: created.id,
      channelId: created.channelId,
      authorId: created.authorId,
      authorName: author?.displayName ?? 'Channel Admin',
      kind: created.kind as StatusKind,
      body: created.body,
      mediaUploadId: created.mediaUploadId ?? null,
      mediaUrl: created.mediaUploadId ? `/api/media/${created.mediaUploadId}/content` : null,
      mediaMimeType: created.mediaMimeType ?? null,
      viewCount: created.viewCount,
      reactions: [],
      createdAt: created.createdAt.toISOString(),
    };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Only channel') ||
        error.message.includes('not found') ||
        error.message.includes('empty'))
    ) {
      throw error;
    }
    console.error('Failed to publish channel post:', error);
    throw new Error('Could not publish broadcast.', { cause: error });
  }
}

export async function deleteChannelPost(
  channelId: number,
  postId: number,
  requesterId: number,
): Promise<void> {
  try {
    const [sub] = await db
      .select()
      .from(channelSubscribers)
      .where(
        and(
          eq(channelSubscribers.channelId, channelId),
          eq(channelSubscribers.userId, requesterId),
        ),
      )
      .limit(1);
    if (!sub || (sub.role !== 'owner' && sub.role !== 'admin')) {
      throw new Error('Forbidden');
    }
    await db
      .delete(channelPosts)
      .where(and(eq(channelPosts.id, postId), eq(channelPosts.channelId, channelId)));
  } catch (error) {
    if (error instanceof Error && error.message === 'Forbidden') throw error;
    console.error('Failed to delete channel post:', error);
    throw new Error('Could not delete post.', { cause: error });
  }
}

export async function toggleChannelPostReaction(
  postId: number,
  userId: number,
  emoji: string,
): Promise<{ channelId: number; postId: number; reactions: ChannelReactionAggregateDTO[] }> {
  try {
    const [post] = await db
      .select({ id: channelPosts.id, channelId: channelPosts.channelId })
      .from(channelPosts)
      .where(eq(channelPosts.id, postId))
      .limit(1);
    if (!post) throw new Error('Broadcast post not found.');

    const existing = await db
      .select()
      .from(channelPostReactions)
      .where(
        and(
          eq(channelPostReactions.postId, postId),
          eq(channelPostReactions.userId, userId),
          eq(channelPostReactions.emoji, emoji),
        ),
      )
      .limit(1);

    if (existing.length > 0) {
      await db.delete(channelPostReactions).where(eq(channelPostReactions.id, existing[0].id));
    } else {
      await db.insert(channelPostReactions).values({ postId, userId, emoji });
    }

    const reactionsMap = await aggregatePostReactions([postId], userId);
    return {
      channelId: post.channelId,
      postId,
      reactions: reactionsMap.get(postId) ?? [],
    };
  } catch (error) {
    if (error instanceof Error && error.message.includes('not found')) throw error;
    console.error('Failed to toggle channel reaction:', error);
    throw new Error('Could not update reaction.', { cause: error });
  }
}
