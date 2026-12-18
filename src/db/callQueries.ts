import { and, desc, eq, inArray, lt, or } from 'drizzle-orm';
import { db } from './index.ts';
import {
  callParticipants,
  calls,
  conversationMembers,
  conversations,
  users,
} from './schema.ts';
import { getConversationMemberIds, isConversationMember } from './queries.ts';
import { getBlockRelation } from './phase4Queries.ts';
import type {
  CallKind,
  CallParticipantDTO,
  CallParticipantStatus,
  CallSessionDTO,
  CallStatus,
} from '../shared/types.ts';

async function hydrateCalls(
  callRows: Array<typeof calls.$inferSelect>,
  viewerUserId: number,
): Promise<CallSessionDTO[]> {
  if (callRows.length === 0) return [];

  const callIds = callRows.map((c) => c.id);
  const convIds = Array.from(new Set(callRows.map((c) => c.conversationId)));

  const [convRows, participantRows, convMemberRows] = await Promise.all([
    db.select().from(conversations).where(inArray(conversations.id, convIds)),
    db
      .select({
        participant: callParticipants,
        user: users,
      })
      .from(callParticipants)
      .innerJoin(users, eq(callParticipants.userId, users.id))
      .where(inArray(callParticipants.callId, callIds)),
    db
      .select({
        conversationId: conversationMembers.conversationId,
        user: users,
      })
      .from(conversationMembers)
      .innerJoin(users, eq(conversationMembers.userId, users.id))
      .where(inArray(conversationMembers.conversationId, convIds)),
  ]);

  const convMap = new Map(convRows.map((c) => [c.id, c]));

  const participantsByCall = new Map<number, CallParticipantDTO[]>();
  const userLookup = new Map<number, typeof users.$inferSelect>();

  for (const row of convMemberRows) {
    userLookup.set(row.user.id, row.user);
  }

  for (const row of participantRows) {
    userLookup.set(row.user.id, row.user);
    const list = participantsByCall.get(row.participant.callId) ?? [];
    list.push({
      userId: row.user.id,
      displayName: row.user.displayName,
      username: row.user.username ?? null,
      avatarUrl: row.user.avatarUrl ?? null,
      verified: Boolean(row.user.verified),
      status: row.participant.status as CallParticipantStatus,
      muted: row.participant.muted,
      videoEnabled: row.participant.videoEnabled,
      screenSharing: row.participant.screenSharing,
      joinedAt: row.participant.joinedAt ? row.participant.joinedAt.toISOString() : null,
      leftAt: row.participant.leftAt ? row.participant.leftAt.toISOString() : null,
    });
    participantsByCall.set(row.participant.callId, list);
  }

  const dmOtherByConv = new Map<number, typeof users.$inferSelect>();
  for (const row of convMemberRows) {
    if (row.user.id !== viewerUserId && !dmOtherByConv.has(row.conversationId)) {
      dmOtherByConv.set(row.conversationId, row.user);
    }
  }

  return callRows.map((call) => {
    const conv = convMap.get(call.conversationId);
    const initiator = userLookup.get(call.initiatorId);
    const otherUser = dmOtherByConv.get(call.conversationId);

    const conversationTitle =
      conv?.type === 'group'
        ? conv.title || 'Group Call'
        : otherUser?.displayName || initiator?.displayName || 'Pulse Call';
    const conversationAvatarUrl =
      conv?.type === 'group'
        ? conv.avatarUrl ?? null
        : otherUser?.avatarUrl ?? initiator?.avatarUrl ?? null;

    return {
      id: call.id,
      conversationId: call.conversationId,
      conversationTitle,
      conversationAvatarUrl,
      conversationVerified: Boolean(conv?.type !== 'group' && (otherUser?.verified ?? initiator?.verified)),
      initiatorId: call.initiatorId,
      initiatorName: initiator?.displayName ?? 'Pulse User',
      initiatorAvatarUrl: initiator?.avatarUrl ?? null,
      initiatorVerified: Boolean(initiator?.verified),
      kind: (call.kind === 'video' ? 'video' : 'voice') as CallKind,
      status: call.status as CallStatus,
      isGroup: call.isGroup,
      direction: call.initiatorId === viewerUserId ? 'outgoing' : 'incoming',
      startedAt: call.startedAt.toISOString(),
      connectedAt: call.connectedAt ? call.connectedAt.toISOString() : null,
      endedAt: call.endedAt ? call.endedAt.toISOString() : null,
      durationSec: call.durationSec,
      participants: participantsByCall.get(call.id) ?? [],
    };
  });
}

export async function isCallParticipantAuthorized(
  callId: number,
  userId: number,
): Promise<{ authorized: boolean; call: typeof calls.$inferSelect | null }> {
  try {
    const rows = await db.select().from(calls).where(eq(calls.id, callId)).limit(1);
    if (rows.length === 0) return { authorized: false, call: null };
    const call = rows[0];
    const member = await isConversationMember(call.conversationId, userId);
    return { authorized: member, call };
  } catch (error) {
    console.error('Failed to authorize call participant:', error);
    return { authorized: false, call: null };
  }
}

export async function getCallByIdForUser(
  callId: number,
  viewerUserId: number,
): Promise<CallSessionDTO | null> {
  try {
    const { authorized, call } = await isCallParticipantAuthorized(callId, viewerUserId);
    if (!authorized || !call) return null;
    const hydrated = await hydrateCalls([call], viewerUserId);
    return hydrated[0] ?? null;
  } catch (error) {
    console.error('Failed to fetch call by id:', error);
    return null;
  }
}

export async function expireStaleCalls(options?: {
  conversationId?: number;
  forceExpireAll?: boolean;
  activeRoomCallIds?: Set<number>;
}): Promise<number> {
  try {
    const now = new Date();
    const baseWhere = options?.conversationId
      ? and(
          eq(calls.conversationId, options.conversationId),
          or(eq(calls.status, 'ringing'), eq(calls.status, 'active')),
        )
      : or(eq(calls.status, 'ringing'), eq(calls.status, 'active'));

    const candidates = await db.select().from(calls).where(baseWhere);
    if (candidates.length === 0) return 0;

    const ringingTimeoutMs = 75_000;
    const orphanGraceMs = 15_000;
    const staleCalls = candidates.filter((c) => {
      if (options?.forceExpireAll) return true;
      const ageMs = now.getTime() - new Date(c.startedAt).getTime();
      const hasLiveRoom = options?.activeRoomCallIds ? options.activeRoomCallIds.has(c.id) : true;
      if (c.status === 'ringing' && ageMs > ringingTimeoutMs) return true;
      if (options?.activeRoomCallIds && !hasLiveRoom && ageMs > orphanGraceMs) return true;
      return false;
    });

    if (staleCalls.length === 0) return 0;

    for (const stale of staleCalls) {
      const nextStatus: CallStatus = stale.connectedAt ? 'ended' : 'missed';
      const durationSec = stale.connectedAt
        ? Math.max(0, Math.round((now.getTime() - new Date(stale.connectedAt).getTime()) / 1000))
        : 0;
      await db
        .update(calls)
        .set({
          status: nextStatus,
          endedAt: now,
          durationSec,
        })
        .where(eq(calls.id, stale.id));
      await db
        .update(callParticipants)
        .set({
          status: stale.connectedAt ? 'left' : 'missed',
          leftAt: now,
        })
        .where(
          and(
            eq(callParticipants.callId, stale.id),
            or(eq(callParticipants.status, 'ringing'), eq(callParticipants.status, 'joined')),
          ),
        );
    }
    return staleCalls.length;
  } catch (error) {
    console.error('Failed to expire stale calls:', error);
    return 0;
  }
}

export async function startCall(input: {
  conversationId: number;
  initiatorId: number;
  kind: CallKind;
  activeRoomCallIds?: Set<number>;
}): Promise<{ call: CallSessionDTO; reused: boolean; memberIds: number[] }> {
  try {
    const member = await isConversationMember(input.conversationId, input.initiatorId);
    if (!member) {
      throw new Error('Forbidden');
    }

    const convRows = await db
      .select()
      .from(conversations)
      .where(eq(conversations.id, input.conversationId))
      .limit(1);
    if (convRows.length === 0) {
      throw new Error('Conversation not found.');
    }
    const conv = convRows[0];
    if (conv.type === 'self') {
      throw new Error('Cannot place a call in Saved Notes.');
    }

    const memberIds = await getConversationMemberIds(input.conversationId);
    const isGroup = conv.type === 'group';

    if (conv.type === 'dm') {
      const otherId = memberIds.find((id) => id !== input.initiatorId);
      if (otherId) {
        const block = await getBlockRelation(input.initiatorId, otherId);
        if (block.aBlockedB || block.bBlockedA) {
          throw new Error('Cannot start a call because this contact is blocked.');
        }
      }
    }

    // Expire any stale/orphaned ringing or zombie active call in this conversation first
    await expireStaleCalls({
      conversationId: input.conversationId,
      activeRoomCallIds: input.activeRoomCallIds,
    });

    // Check for an existing genuinely live call in this conversation
    const existingLive = await db
      .select()
      .from(calls)
      .where(
        and(
          eq(calls.conversationId, input.conversationId),
          or(eq(calls.status, 'ringing'), eq(calls.status, 'active')),
        ),
      )
      .orderBy(desc(calls.startedAt))
      .limit(1);

    if (existingLive.length > 0) {
      const joined = await joinCall(existingLive[0].id, input.initiatorId, {
        videoEnabled: input.kind === 'video',
      });
      return { call: joined.call, reused: true, memberIds };
    }

    const now = new Date();
    const [created] = await db
      .insert(calls)
      .values({
        conversationId: input.conversationId,
        initiatorId: input.initiatorId,
        kind: input.kind,
        status: 'ringing',
        isGroup,
        startedAt: now,
      })
      .returning();

    await db.insert(callParticipants).values(
      memberIds.map((uid) => ({
        callId: created.id,
        userId: uid,
        status: uid === input.initiatorId ? 'joined' : 'ringing',
        muted: false,
        videoEnabled: uid === input.initiatorId ? input.kind === 'video' : false,
        screenSharing: false,
        joinedAt: uid === input.initiatorId ? now : null,
      })),
    );

    const [hydrated] = await hydrateCalls([created], input.initiatorId);
    return { call: hydrated, reused: false, memberIds };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === 'Forbidden' ||
        error.message.includes('Saved Notes') ||
        error.message.includes('not found') ||
        error.message.includes('blocked'))
    ) {
      throw error;
    }
    console.error('Failed to start call:', error);
    throw new Error('Could not start call.', { cause: error });
  }
}

export async function joinCall(
  callId: number,
  userId: number,
  options?: { videoEnabled?: boolean },
): Promise<{ call: CallSessionDTO; memberIds: number[] }> {
  try {
    const { authorized, call } = await isCallParticipantAuthorized(callId, userId);
    if (!authorized || !call) throw new Error('Forbidden');
    if (call.status !== 'ringing' && call.status !== 'active') {
      throw new Error('This call has already ended.');
    }

    const now = new Date();
    const videoEnabled = options?.videoEnabled ?? call.kind === 'video';

    await db
      .insert(callParticipants)
      .values({
        callId,
        userId,
        status: 'joined',
        muted: false,
        videoEnabled,
        screenSharing: false,
        joinedAt: now,
        leftAt: null,
      })
      .onConflictDoUpdate({
        target: [callParticipants.callId, callParticipants.userId],
        set: {
          status: 'joined',
          muted: false,
          videoEnabled,
          screenSharing: false,
          joinedAt: now,
          leftAt: null,
        },
      });

    let updatedCall = call;
    if (call.status === 'ringing' && userId !== call.initiatorId) {
      const [row] = await db
        .update(calls)
        .set({ status: 'active', connectedAt: now })
        .where(eq(calls.id, callId))
        .returning();
      if (row) updatedCall = row;
    }

    const memberIds = await getConversationMemberIds(call.conversationId);
    const [hydrated] = await hydrateCalls([updatedCall], userId);
    return { call: hydrated, memberIds };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === 'Forbidden' || error.message.includes('already ended'))
    ) {
      throw error;
    }
    console.error('Failed to join call:', error);
    throw new Error('Could not join call.', { cause: error });
  }
}

export async function declineCall(
  callId: number,
  userId: number,
): Promise<{ call: CallSessionDTO; ended: boolean; memberIds: number[] }> {
  try {
    const { authorized, call } = await isCallParticipantAuthorized(callId, userId);
    if (!authorized || !call) throw new Error('Forbidden');

    const now = new Date();
    await db
      .update(callParticipants)
      .set({ status: 'declined', leftAt: now })
      .where(and(eq(callParticipants.callId, callId), eq(callParticipants.userId, userId)));

    let updatedCall = call;
    let ended = false;

    if (!call.isGroup && (call.status === 'ringing' || call.status === 'active')) {
      const [row] = await db
        .update(calls)
        .set({ status: 'declined', endedAt: now, durationSec: 0 })
        .where(eq(calls.id, callId))
        .returning();
      if (row) updatedCall = row;
      ended = true;
    }

    const memberIds = await getConversationMemberIds(call.conversationId);
    const [hydrated] = await hydrateCalls([updatedCall], userId);
    return { call: hydrated, ended, memberIds };
  } catch (error) {
    if (error instanceof Error && error.message === 'Forbidden') throw error;
    console.error('Failed to decline call:', error);
    throw new Error('Could not decline call.', { cause: error });
  }
}

export async function leaveOrEndCall(
  callId: number,
  userId: number,
): Promise<{ call: CallSessionDTO; ended: boolean; memberIds: number[] }> {
  try {
    const { authorized, call } = await isCallParticipantAuthorized(callId, userId);
    if (!authorized || !call) throw new Error('Forbidden');

    const now = new Date();
    await db
      .update(callParticipants)
      .set({ status: 'left', leftAt: now, screenSharing: false })
      .where(and(eq(callParticipants.callId, callId), eq(callParticipants.userId, userId)));

    const activeParticipants = await db
      .select()
      .from(callParticipants)
      .where(and(eq(callParticipants.callId, callId), eq(callParticipants.status, 'joined')));

    let updatedCall = call;
    let ended = false;

    const shouldEnd =
      (call.status === 'ringing' || call.status === 'active') &&
      (!call.isGroup || activeParticipants.length === 0);

    if (shouldEnd) {
      const durationSec = call.connectedAt
        ? Math.max(1, Math.round((now.getTime() - call.connectedAt.getTime()) / 1000))
        : 0;
      const finalStatus: CallStatus = call.connectedAt ? 'ended' : 'missed';

      const [row] = await db
        .update(calls)
        .set({ status: finalStatus, endedAt: now, durationSec })
        .where(eq(calls.id, callId))
        .returning();
      if (row) updatedCall = row;

      // Mark any remaining ringing participants as missed
      await db
        .update(callParticipants)
        .set({ status: 'missed', leftAt: now })
        .where(and(eq(callParticipants.callId, callId), eq(callParticipants.status, 'ringing')));

      ended = true;
    }

    const memberIds = await getConversationMemberIds(call.conversationId);
    const [hydrated] = await hydrateCalls([updatedCall], userId);
    return { call: hydrated, ended, memberIds };
  } catch (error) {
    if (error instanceof Error && error.message === 'Forbidden') throw error;
    console.error('Failed to end call:', error);
    throw new Error('Could not leave call.', { cause: error });
  }
}

export async function updateCallParticipantMedia(
  callId: number,
  userId: number,
  patch: { muted?: boolean; videoEnabled?: boolean; screenSharing?: boolean },
): Promise<boolean> {
  try {
    const { authorized } = await isCallParticipantAuthorized(callId, userId);
    if (!authorized) return false;

    const updates: Partial<typeof callParticipants.$inferInsert> = {};
    if (patch.muted !== undefined) updates.muted = patch.muted;
    if (patch.videoEnabled !== undefined) updates.videoEnabled = patch.videoEnabled;
    if (patch.screenSharing !== undefined) updates.screenSharing = patch.screenSharing;

    if (Object.keys(updates).length > 0) {
      await db
        .update(callParticipants)
        .set(updates)
        .where(and(eq(callParticipants.callId, callId), eq(callParticipants.userId, userId)));
    }
    return true;
  } catch (error) {
    console.error('Failed to update participant media state:', error);
    return false;
  }
}

export async function listCallHistoryForUser(
  userId: number,
  limit = 50,
): Promise<CallSessionDTO[]> {
  try {
    const memberships = await db
      .select({ conversationId: conversationMembers.conversationId })
      .from(conversationMembers)
      .where(eq(conversationMembers.userId, userId));

    const convIds = memberships.map((m) => m.conversationId);
    if (convIds.length === 0) return [];

    const rows = await db
      .select()
      .from(calls)
      .where(inArray(calls.conversationId, convIds))
      .orderBy(desc(calls.startedAt))
      .limit(limit);

    return hydrateCalls(rows, userId);
  } catch (error) {
    console.error('Failed to list call history:', error);
    throw new Error('Could not load call history.', { cause: error });
  }
}

export async function listActiveCallsForUser(userId: number): Promise<CallSessionDTO[]> {
  try {
    const staleThreshold = new Date(Date.now() - 75_000);
    // Lazily clean up unanswered ringing calls older than 75s
    await db
      .update(calls)
      .set({ status: 'missed', endedAt: new Date() })
      .where(and(eq(calls.status, 'ringing'), lt(calls.startedAt, staleThreshold)));

    const memberships = await db
      .select({ conversationId: conversationMembers.conversationId })
      .from(conversationMembers)
      .where(eq(conversationMembers.userId, userId));

    const convIds = memberships.map((m) => m.conversationId);
    if (convIds.length === 0) return [];

    const rows = await db
      .select()
      .from(calls)
      .where(
        and(
          inArray(calls.conversationId, convIds),
          or(eq(calls.status, 'ringing'), eq(calls.status, 'active')),
        ),
      )
      .orderBy(desc(calls.startedAt))
      .limit(10);

    return hydrateCalls(rows, userId);
  } catch (error) {
    console.error('Failed to list active calls:', error);
    return [];
  }
}

export async function handleUserDisconnectFromCalls(
  userId: number,
): Promise<Array<{ call: CallSessionDTO; ended: boolean; memberIds: number[] }>> {
  try {
    const activeRows = await db
      .select({ callId: callParticipants.callId })
      .from(callParticipants)
      .innerJoin(calls, eq(callParticipants.callId, calls.id))
      .where(
        and(
          eq(callParticipants.userId, userId),
          eq(callParticipants.status, 'joined'),
          or(eq(calls.status, 'ringing'), eq(calls.status, 'active')),
        ),
      );

    const results: Array<{ call: CallSessionDTO; ended: boolean; memberIds: number[] }> = [];
    for (const row of activeRows) {
      const res = await leaveOrEndCall(row.callId, userId);
      results.push(res);
    }
    return results;
  } catch (error) {
    console.error('Failed to clean up calls on user disconnect:', error);
    return [];
  }
}
