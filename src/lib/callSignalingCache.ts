/**
 * Bounded in-memory authorization cache for live WebRTC call rooms.
 *
 * Eliminates repeated PostgreSQL round-trips on high-frequency real-time
 * signaling events (`call:signal` ICE candidates/SDP, `call:network_hint`,
 * and `call:media_state`), keeping call setup and media transitions instant
 * and strictly preserving WebSocket event ordering.
 */

interface CallRoomAuthEntry {
  memberIds: Set<number>;
  expiresAt: number;
}

const DEFAULT_TTL_MS = 15 * 60 * 1000; // 15 minutes
const DEFAULT_MAX_ROOMS = 2000;

export class CallRoomAuthCache {
  private readonly rooms = new Map<number, CallRoomAuthEntry>();
  private readonly ttlMs: number;
  private readonly maxRooms: number;

  constructor(opts?: { ttlMs?: number; maxRooms?: number }) {
    this.ttlMs = opts?.ttlMs ?? DEFAULT_TTL_MS;
    this.maxRooms = opts?.maxRooms ?? DEFAULT_MAX_ROOMS;
  }

  /**
   * Seeds or refreshes the full authorized participant list for a call room
   * (called right after PostgreSQL verifies membership in startCall / joinCall).
   */
  setRoomMembers(callId: number, memberIds: Iterable<number>, now = Date.now()): void {
    if (!Number.isInteger(callId) || callId <= 0) return;
    this.pruneIfNeeded(now);
    const existing = this.rooms.get(callId);
    const merged = existing && existing.expiresAt > now ? new Set(existing.memberIds) : new Set<number>();
    for (const id of memberIds) {
      if (Number.isInteger(id) && id > 0) {
        merged.add(id);
      }
    }
    this.rooms.set(callId, {
      memberIds: merged,
      expiresAt: now + this.ttlMs,
    });
  }

  /**
   * Records a single DB-verified participant for a call room (e.g. on call:join_room).
   */
  grantParticipant(callId: number, userId: number, now = Date.now()): void {
    if (!Number.isInteger(callId) || callId <= 0 || !Number.isInteger(userId) || userId <= 0) {
      return;
    }
    this.pruneIfNeeded(now);
    const existing = this.rooms.get(callId);
    if (existing && existing.expiresAt > now) {
      existing.memberIds.add(userId);
      existing.expiresAt = now + this.ttlMs;
      return;
    }
    this.rooms.set(callId, {
      memberIds: new Set([userId]),
      expiresAt: now + this.ttlMs,
    });
  }

  /**
   * Synchronous O(1) authorization check for a single participant.
   */
  isParticipantCached(callId: number, userId: number, now = Date.now()): boolean {
    const entry = this.rooms.get(callId);
    if (!entry) return false;
    if (entry.expiresAt <= now) {
      this.rooms.delete(callId);
      return false;
    }
    return entry.memberIds.has(userId);
  }

  /**
   * Synchronous O(1) authorization check for a peer-to-peer call signal.
   */
  areBothParticipantsCached(
    callId: number,
    senderId: number,
    targetId: number,
    now = Date.now(),
  ): boolean {
    const entry = this.rooms.get(callId);
    if (!entry) return false;
    if (entry.expiresAt <= now) {
      this.rooms.delete(callId);
      return false;
    }
    return entry.memberIds.has(senderId) && entry.memberIds.has(targetId);
  }

  /**
   * Immediately revokes a call room's cached authorization when a call ends.
   */
  invalidateCall(callId: number): void {
    this.rooms.delete(callId);
  }

  size(): number {
    return this.rooms.size;
  }

  private pruneIfNeeded(now: number): void {
    if (this.rooms.size < this.maxRooms) return;
    for (const [id, entry] of this.rooms.entries()) {
      if (entry.expiresAt <= now) {
        this.rooms.delete(id);
      }
    }
    // Evict oldest insertion entries if still at capacity
    while (this.rooms.size >= this.maxRooms) {
      const oldestKey = this.rooms.keys().next().value;
      if (oldestKey === undefined) break;
      this.rooms.delete(oldestKey);
    }
  }
}
