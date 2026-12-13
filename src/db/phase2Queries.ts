import crypto from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  communities,
  communityMembers,
  conversationMembers,
  conversations,
  inviteLinks,
  messages,
  pollOptions,
  polls,
  pollVotes,
  users,
} from './schema.ts';
import type {
  CommunitySummaryDTO,
  InviteLinkDTO,
  MessageDTO,
  PollDTO,
} from '../shared/types.ts';
import { createMessage, getConversationMemberIds, isConversationMember } from './queries.ts';

function toIso(value: Date | string | null | undefined): string {
  if (!value) return new Date().toISOString();
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export async function getMemberRole(
  conversationId: number,
  userId: number,
): Promise<'owner' | 'admin' | 'member' | null> {
  try {
    const rows = await db
      .select({ role: conversationMembers.role })
      .from(conversationMembers)
      .where(
        and(
          eq(conversationMembers.conversationId, conversationId),
          eq(conversationMembers.userId, userId),
        ),
      )
      .limit(1);
    return (rows[0]?.role as 'owner' | 'admin' | 'member' | undefined) ?? null;
  } catch (error) {
    console.error('Failed to check member role:', error);
    throw new Error('Database query failed.', { cause: error });
  }
}

export async function createGroupConversation(input: {
  creatorId: number;
  title: string;
  description?: string;
  memberUserIds: number[];
  communityId?: number | null;
  avatarUrl?: string | null;
}): Promise<{ conversationId: number; memberIds: number[] }> {
  try {
    const uniqueMemberIds = Array.from(
      new Set([input.creatorId, ...input.memberUserIds.filter((id) => Number.isInteger(id) && id > 0)]),
    );

    // If attaching to a community, verify creator belongs to that community
    let validCommunityId: number | null = null;
    if (input.communityId) {
      const membership = await db
        .select({ id: communityMembers.id })
        .from(communityMembers)
        .where(
          and(
            eq(communityMembers.communityId, input.communityId),
            eq(communityMembers.userId, input.creatorId),
          ),
        )
        .limit(1);
      if (membership.length > 0) {
        validCommunityId = input.communityId;
      }
    }

    const now = new Date();
    const [created] = await db
      .insert(conversations)
      .values({
        type: 'group',
        title: input.title.trim(),
        description: (input.description ?? '').trim(),
        avatarUrl: input.avatarUrl ?? null,
        communityId: validCommunityId,
        createdBy: input.creatorId,
        lastMessageAt: now,
      })
      .returning({ id: conversations.id });

    await db
      .insert(conversationMembers)
      .values(
        uniqueMemberIds.map((uid) => ({
          conversationId: created.id,
          userId: uid,
          role: uid === input.creatorId ? 'owner' : 'member',
        })),
      )
      .onConflictDoNothing();

    if (validCommunityId) {
      await db
        .insert(communityMembers)
        .values(
          uniqueMemberIds.map((uid) => ({
            communityId: validCommunityId!,
            userId: uid,
            role: uid === input.creatorId ? 'owner' : 'member',
          })),
        )
        .onConflictDoNothing();
    }

    // Create an automatic initial invite link for convenience
    await db
      .insert(inviteLinks)
      .values({
        conversationId: created.id,
        code: crypto.randomBytes(6).toString('base64url'),
        createdBy: input.creatorId,
      })
      .onConflictDoNothing();

    // System welcome message
    await createMessage({
      conversationId: created.id,
      senderId: input.creatorId,
      clientMsgId: `sys-group-${created.id}-${Date.now()}`,
      type: 'system',
      body: `Created group "${input.title.trim()}"`,
    });

    return { conversationId: created.id, memberIds: uniqueMemberIds };
  } catch (error) {
    console.error('Failed to create group conversation:', error);
    throw new Error('Could not create group right now.', { cause: error });
  }
}

export async function updateGroupDetails(
  conversationId: number,
  actorUserId: number,
  patch: { title?: string; description?: string },
): Promise<void> {
  try {
    const role = await getMemberRole(conversationId, actorUserId);
    if (role !== 'owner' && role !== 'admin') {
      throw new Error('Only group admins can edit group details.');
    }

    const updates: Partial<typeof conversations.$inferInsert> = {};
    if (patch.title !== undefined) updates.title = patch.title.trim();
    if (patch.description !== undefined) updates.description = patch.description.trim();
    if (Object.keys(updates).length === 0) return;

    await db.update(conversations).set(updates).where(eq(conversations.id, conversationId));
  } catch (error) {
    if (error instanceof Error && error.message.includes('Only group admins')) throw error;
    console.error('Failed to update group details:', error);
    throw new Error('Could not update group details.', { cause: error });
  }
}

export async function addGroupMembers(
  conversationId: number,
  actorUserId: number,
  newUserIds: number[],
): Promise<number[]> {
  try {
    const role = await getMemberRole(conversationId, actorUserId);
    if (role !== 'owner' && role !== 'admin') {
      throw new Error('Only group admins can add members.');
    }

    const cleanIds = Array.from(new Set(newUserIds.filter((id) => Number.isInteger(id) && id > 0)));
    if (cleanIds.length === 0) return [];

    await db
      .insert(conversationMembers)
      .values(
        cleanIds.map((uid) => ({
          conversationId,
          userId: uid,
          role: 'member',
        })),
      )
      .onConflictDoNothing();

    return cleanIds;
  } catch (error) {
    if (error instanceof Error && error.message.includes('Only group admins')) throw error;
    console.error('Failed to add group members:', error);
    throw new Error('Could not add members to group.', { cause: error });
  }
}

export async function updateGroupMemberRole(
  conversationId: number,
  actorUserId: number,
  targetUserId: number,
  nextRole: 'admin' | 'member',
): Promise<void> {
  try {
    const actorRole = await getMemberRole(conversationId, actorUserId);
    if (actorRole !== 'owner' && actorRole !== 'admin') {
      throw new Error('Only group admins can change member roles.');
    }
    const targetRole = await getMemberRole(conversationId, targetUserId);
    if (!targetRole) throw new Error('Member not found in group.');
    if (targetRole === 'owner') throw new Error('Cannot change the group owner role.');

    await db
      .update(conversationMembers)
      .set({ role: nextRole })
      .where(
        and(
          eq(conversationMembers.conversationId, conversationId),
          eq(conversationMembers.userId, targetUserId),
        ),
      );
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Only group admins') ||
        error.message.includes('owner') ||
        error.message.includes('not found'))
    ) {
      throw error;
    }
    console.error('Failed to update member role:', error);
    throw new Error('Could not update member role.', { cause: error });
  }
}

export async function removeGroupMember(
  conversationId: number,
  actorUserId: number,
  targetUserId: number,
): Promise<void> {
  try {
    const actorRole = await getMemberRole(conversationId, actorUserId);
    if (!actorRole) throw new Error('Forbidden');

    if (actorUserId !== targetUserId && actorRole !== 'owner' && actorRole !== 'admin') {
      throw new Error('Only group admins can remove other members.');
    }
    const targetRole = await getMemberRole(conversationId, targetUserId);
    if (targetRole === 'owner' && actorUserId !== targetUserId) {
      throw new Error('Cannot remove the group owner.');
    }

    await db
      .delete(conversationMembers)
      .where(
        and(
          eq(conversationMembers.conversationId, conversationId),
          eq(conversationMembers.userId, targetUserId),
        ),
      );
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === 'Forbidden' ||
        error.message.includes('Only group admins') ||
        error.message.includes('owner'))
    ) {
      throw error;
    }
    console.error('Failed to remove member:', error);
    throw new Error('Could not remove member.', { cause: error });
  }
}

export async function getActiveInviteLink(
  conversationId: number,
  userId: number,
): Promise<InviteLinkDTO> {
  try {
    const allowed = await isConversationMember(conversationId, userId);
    if (!allowed) throw new Error('Forbidden');

    const existing = await db
      .select()
      .from(inviteLinks)
      .where(
        and(eq(inviteLinks.conversationId, conversationId), isNull(inviteLinks.revokedAt)),
      )
      .orderBy(desc(inviteLinks.createdAt))
      .limit(1);

    if (existing.length > 0) {
      const row = existing[0];
      return {
        id: row.id,
        code: row.code,
        useCount: row.useCount,
        createdAt: toIso(row.createdAt),
      };
    }

    const [created] = await db
      .insert(inviteLinks)
      .values({
        conversationId,
        code: crypto.randomBytes(6).toString('base64url'),
        createdBy: userId,
      })
      .returning();

    return {
      id: created.id,
      code: created.code,
      useCount: created.useCount,
      createdAt: toIso(created.createdAt),
    };
  } catch (error) {
    if (error instanceof Error && error.message === 'Forbidden') throw error;
    console.error('Failed to get invite link:', error);
    throw new Error('Could not load invite link.', { cause: error });
  }
}

export async function rotateInviteLink(
  conversationId: number,
  actorUserId: number,
): Promise<InviteLinkDTO> {
  try {
    const role = await getMemberRole(conversationId, actorUserId);
    if (role !== 'owner' && role !== 'admin') {
      throw new Error('Only group admins can reset the invite link.');
    }

    await db
      .update(inviteLinks)
      .set({ revokedAt: new Date() })
      .where(and(eq(inviteLinks.conversationId, conversationId), isNull(inviteLinks.revokedAt)));

    const [created] = await db
      .insert(inviteLinks)
      .values({
        conversationId,
        code: crypto.randomBytes(6).toString('base64url'),
        createdBy: actorUserId,
      })
      .returning();

    return {
      id: created.id,
      code: created.code,
      useCount: created.useCount,
      createdAt: toIso(created.createdAt),
    };
  } catch (error) {
    if (error instanceof Error && error.message.includes('Only group admins')) throw error;
    console.error('Failed to rotate invite link:', error);
    throw new Error('Could not rotate invite link.', { cause: error });
  }
}

export async function joinGroupByInviteCode(
  code: string,
  userId: number,
): Promise<{ conversationId: number; title: string; memberIds: number[] }> {
  try {
    const cleanCode = code.trim();
    const rows = await db
      .select({
        link: inviteLinks,
        conv: conversations,
      })
      .from(inviteLinks)
      .innerJoin(conversations, eq(inviteLinks.conversationId, conversations.id))
      .where(and(eq(inviteLinks.code, cleanCode), isNull(inviteLinks.revokedAt)))
      .limit(1);

    if (rows.length === 0) {
      throw new Error('This invite link is invalid or has been revoked.');
    }

    const { link, conv } = rows[0];
    const alreadyMember = await isConversationMember(conv.id, userId);

    if (!alreadyMember) {
      await db
        .insert(conversationMembers)
        .values({
          conversationId: conv.id,
          userId,
          role: 'member',
        })
        .onConflictDoNothing();

      await db
        .update(inviteLinks)
        .set({ useCount: sql`${inviteLinks.useCount} + 1` })
        .where(eq(inviteLinks.id, link.id));

      if (conv.communityId) {
        await db
          .insert(communityMembers)
          .values({
            communityId: conv.communityId,
            userId,
            role: 'member',
          })
          .onConflictDoNothing();
      }
    }

    const memberIds = await getConversationMemberIds(conv.id);
    return {
      conversationId: conv.id,
      title: conv.title ?? 'Group',
      memberIds,
    };
  } catch (error) {
    if (error instanceof Error && error.message.includes('invalid or has been revoked')) {
      throw error;
    }
    console.error('Failed to join via invite code:', error);
    throw new Error('Could not join group.', { cause: error });
  }
}

// ---- Polls ----

export async function hydratePollsByMessageIds(
  messageIds: number[],
  viewerUserId: number,
): Promise<Map<number, PollDTO>> {
  const result = new Map<number, PollDTO>();
  if (messageIds.length === 0) return result;

  const pollRows = await db
    .select()
    .from(polls)
    .where(inArray(polls.messageId, messageIds));

  if (pollRows.length === 0) return result;
  const pollIds = pollRows.map((p) => p.id);

  const [optionRows, voteRows] = await Promise.all([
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
  ]);

  for (const poll of pollRows) {
    const optionsForPoll = optionRows.filter((o) => o.pollId === poll.id);
    const votesForPoll = voteRows.filter((v) => v.pollId === poll.id);
    const uniqueVoters = new Set(votesForPoll.map((v) => v.userId));

    result.set(poll.messageId, {
      id: poll.id,
      question: poll.question,
      allowMultiple: poll.allowMultiple,
      totalVotes: uniqueVoters.size,
      options: optionsForPoll.map((opt) => {
        const optVotes = votesForPoll.filter((v) => v.optionId === opt.id);
        return {
          id: opt.id,
          label: opt.label,
          voteCount: optVotes.length,
          votedByMe: optVotes.some((v) => v.userId === viewerUserId),
          voterNames: optVotes.map((v) => v.userName),
        };
      }),
    });
  }

  return result;
}

export async function createPollMessage(input: {
  conversationId: number;
  senderId: number;
  clientMsgId: string;
  question: string;
  options: string[];
  allowMultiple: boolean;
  onlineUserIds?: Set<number>;
}): Promise<{ message: MessageDTO; memberIds: number[] }> {
  try {
    const cleanOptions = input.options.map((o) => o.trim()).filter(Boolean).slice(0, 8);
    if (cleanOptions.length < 2) {
      throw new Error('A poll needs at least 2 options.');
    }

    const created = await createMessage({
      conversationId: input.conversationId,
      senderId: input.senderId,
      clientMsgId: input.clientMsgId,
      type: 'poll',
      body: input.question.trim(),
      onlineUserIds: input.onlineUserIds,
    });

    const [pollRow] = await db
      .insert(polls)
      .values({
        messageId: created.message.id,
        question: input.question.trim(),
        allowMultiple: input.allowMultiple,
      })
      .onConflictDoNothing()
      .returning();

    if (pollRow) {
      await db.insert(pollOptions).values(
        cleanOptions.map((label, idx) => ({
          pollId: pollRow.id,
          label,
          sortOrder: idx,
        })),
      );
    }

    const hydratedPollMap = await hydratePollsByMessageIds([created.message.id], input.senderId);
    created.message.poll = hydratedPollMap.get(created.message.id) ?? null;

    return { message: created.message, memberIds: created.memberIds };
  } catch (error) {
    if (error instanceof Error && error.message.includes('at least 2 options')) throw error;
    console.error('Failed to create poll message:', error);
    throw new Error('Could not create poll.', { cause: error });
  }
}

export async function togglePollVote(
  pollId: number,
  optionId: number,
  userId: number,
): Promise<{ conversationId: number; messageId: number; poll: PollDTO }> {
  try {
    const pollRows = await db
      .select({
        poll: polls,
        conversationId: messages.conversationId,
      })
      .from(polls)
      .innerJoin(messages, eq(polls.messageId, messages.id))
      .where(eq(polls.id, pollId))
      .limit(1);

    if (pollRows.length === 0) throw new Error('Poll not found.');
    const { poll, conversationId } = pollRows[0];

    const allowed = await isConversationMember(conversationId, userId);
    if (!allowed) throw new Error('Forbidden');

    const optExists = await db
      .select({ id: pollOptions.id })
      .from(pollOptions)
      .where(and(eq(pollOptions.id, optionId), eq(pollOptions.pollId, pollId)))
      .limit(1);
    if (optExists.length === 0) throw new Error('Poll option not found.');

    const existing = await db
      .select({ id: pollVotes.id })
      .from(pollVotes)
      .where(
        and(
          eq(pollVotes.pollId, pollId),
          eq(pollVotes.optionId, optionId),
          eq(pollVotes.userId, userId),
        ),
      )
      .limit(1);

    if (existing.length > 0) {
      await db.delete(pollVotes).where(eq(pollVotes.id, existing[0].id));
    } else {
      if (!poll.allowMultiple) {
        await db
          .delete(pollVotes)
          .where(and(eq(pollVotes.pollId, pollId), eq(pollVotes.userId, userId)));
      }
      await db
        .insert(pollVotes)
        .values({ pollId, optionId, userId })
        .onConflictDoNothing();
    }

    const hydrated = await hydratePollsByMessageIds([poll.messageId], userId);
    const updatedPoll = hydrated.get(poll.messageId)!;
    return { conversationId, messageId: poll.messageId, poll: updatedPoll };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === 'Forbidden' || error.message.includes('not found'))
    ) {
      throw error;
    }
    console.error('Failed to toggle poll vote:', error);
    throw new Error('Could not submit vote.', { cause: error });
  }
}

// ---- Communities ----

export async function createCommunity(input: {
  creatorId: number;
  name: string;
  description?: string;
}): Promise<{ communityId: number; announcementGroupId: number }> {
  try {
    const [created] = await db
      .insert(communities)
      .values({
        name: input.name.trim(),
        description: (input.description ?? '').trim(),
        createdBy: input.creatorId,
      })
      .returning({ id: communities.id });

    await db
      .insert(communityMembers)
      .values({
        communityId: created.id,
        userId: input.creatorId,
        role: 'owner',
      })
      .onConflictDoNothing();

    // Auto-create an Announcements group inside the new community
    const { conversationId } = await createGroupConversation({
      creatorId: input.creatorId,
      title: `${input.name.trim()} · Announcements`,
      description: `Official updates for ${input.name.trim()}`,
      memberUserIds: [input.creatorId],
      communityId: created.id,
    });

    return { communityId: created.id, announcementGroupId: conversationId };
  } catch (error) {
    console.error('Failed to create community:', error);
    throw new Error('Could not create community.', { cause: error });
  }
}

export async function listCommunitiesForUser(userId: number): Promise<CommunitySummaryDTO[]> {
  try {
    const myMemberships = await db
      .select({
        community: communities,
        role: communityMembers.role,
      })
      .from(communityMembers)
      .innerJoin(communities, eq(communityMembers.communityId, communities.id))
      .where(eq(communityMembers.userId, userId))
      .orderBy(desc(communities.createdAt));

    if (myMemberships.length === 0) return [];
    const commIds = myMemberships.map((m) => m.community.id);

    const [memberCounts, commGroups] = await Promise.all([
      db
        .select({
          communityId: communityMembers.communityId,
          count: sql<number>`count(*)::int`,
        })
        .from(communityMembers)
        .where(inArray(communityMembers.communityId, commIds))
        .groupBy(communityMembers.communityId),
      db
        .select()
        .from(conversations)
        .where(inArray(conversations.communityId, commIds))
        .orderBy(asc(conversations.createdAt)),
    ]);

    const groupIds = commGroups.map((g) => g.id);
    const [groupMemberCounts, myGroupRows] =
      groupIds.length > 0
        ? await Promise.all([
            db
              .select({
                conversationId: conversationMembers.conversationId,
                count: sql<number>`count(*)::int`,
              })
              .from(conversationMembers)
              .where(inArray(conversationMembers.conversationId, groupIds))
              .groupBy(conversationMembers.conversationId),
            db
              .select({ conversationId: conversationMembers.conversationId })
              .from(conversationMembers)
              .where(
                and(
                  inArray(conversationMembers.conversationId, groupIds),
                  eq(conversationMembers.userId, userId),
                ),
              ),
          ])
        : [[], []];

    const commCountMap = new Map(memberCounts.map((c) => [c.communityId, c.count]));
    const groupCountMap = new Map(groupMemberCounts.map((g) => [g.conversationId, g.count]));
    const myGroupSet = new Set(myGroupRows.map((g) => g.conversationId));

    return myMemberships.map(({ community, role }) => ({
      id: community.id,
      name: community.name,
      description: community.description,
      avatarUrl: community.avatarUrl ?? null,
      myRole: role as 'owner' | 'admin' | 'member',
      memberCount: commCountMap.get(community.id) ?? 1,
      groups: commGroups
        .filter((g) => g.communityId === community.id)
        .map((g) => ({
          id: g.id,
          title: g.title ?? 'Group',
          description: g.description,
          memberCount: groupCountMap.get(g.id) ?? 1,
          isMember: myGroupSet.has(g.id),
        })),
      createdAt: toIso(community.createdAt),
    }));
  } catch (error) {
    console.error('Failed to list communities:', error);
    throw new Error('Could not load communities.', { cause: error });
  }
}

export async function joinCommunityGroup(
  communityId: number,
  groupId: number,
  userId: number,
): Promise<boolean> {
  try {
    const inComm = await db
      .select({ id: communityMembers.id })
      .from(communityMembers)
      .where(
        and(eq(communityMembers.communityId, communityId), eq(communityMembers.userId, userId)),
      )
      .limit(1);
    if (inComm.length === 0) throw new Error('Forbidden');

    const groupRows = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.id, groupId), eq(conversations.communityId, communityId)))
      .limit(1);
    if (groupRows.length === 0) throw new Error('Group not found in community.');

    await db
      .insert(conversationMembers)
      .values({ conversationId: groupId, userId, role: 'member' })
      .onConflictDoNothing();

    return true;
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === 'Forbidden' || error.message.includes('not found'))
    ) {
      throw error;
    }
    console.error('Failed to join community group:', error);
    throw new Error('Could not join group.', { cause: error });
  }
}
