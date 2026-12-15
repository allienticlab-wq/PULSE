import type {
  CallKind,
  CallTransportConfigDTO,
  CallTransportMode,
  CloudflareRealtimePolicy,
} from '../shared/types.ts';

const CLOUDFLARE_SFU_BASE = 'https://rtc.live.cloudflare.com/v1/apps';
const SESSION_ID_RE = /^[a-zA-Z0-9_-]{8,128}$/;

export interface CloudflareRealtimeCredentials {
  appId: string;
  appToken: string;
  policy: CloudflareRealtimePolicy;
}

export interface CloudflareSessionDescription {
  type: 'offer' | 'answer';
  sdp: string;
}

export interface CloudflareTrackObject {
  location: 'local' | 'remote';
  mid?: string;
  trackName?: string;
  sessionId?: string;
}

export interface CloudflareTracksResponse {
  requiresImmediateRenegotiation?: boolean;
  sessionDescription?: CloudflareSessionDescription;
  tracks?: Array<{
    mid?: string;
    trackName?: string;
    sessionId?: string;
    errorCode?: string;
    errorDescription?: string;
  }>;
  errorCode?: string;
  errorDescription?: string;
}

export function normalizeCloudflareRealtimePolicy(
  raw: string | undefined | null,
): CloudflareRealtimePolicy {
  const value = (raw ?? 'auto').trim().toLowerCase();
  if (value === 'always' || value === 'fallback' || value === 'off') {
    return value;
  }
  return 'auto';
}

export function getCloudflareRealtimeConfig(
  env: Record<string, string | undefined> = process.env,
): CloudflareRealtimeCredentials | null {
  const policy = normalizeCloudflareRealtimePolicy(env['CLOUDFLARE_REALTIME_MODE']);
  if (policy === 'off') return null;

  const appId = (
    env['CLOUDFLARE_REALTIME_APP_ID'] ||
    env['CLOUDFLARE_CALLS_APP_ID'] ||
    ''
  ).trim();
  const appToken = (
    env['CLOUDFLARE_REALTIME_APP_TOKEN'] ||
    env['CLOUDFLARE_CALLS_APP_SECRET'] ||
    ''
  ).trim();

  if (!appId || !appToken) return null;
  return { appId, appToken, policy };
}

/**
 * Smart "when required" transport selector:
 * - 'off' or unconfigured credentials: always 'p2p'
 * - 'always': always 'cloudflare-sfu'
 * - 'fallback': start 'p2p', escalate to 'cloudflare-sfu' automatically if ICE stalls/fails
 * - 'auto' (default): use 'cloudflare-sfu' automatically for group calls and video calls
 *   (or when participant count >= 3); use direct 'p2p' for lightweight 1-on-1 voice calls
 *   with automatic escalation to Cloudflare Realtime SFU if P2P ICE fails or user upgrades to video.
 */
export function resolveCallTransportConfig(input: {
  kind: CallKind;
  isGroup: boolean;
  participantCount?: number;
  env?: Record<string, string | undefined>;
}): CallTransportConfigDTO {
  const policy = normalizeCloudflareRealtimePolicy(
    (input.env ?? process.env)['CLOUDFLARE_REALTIME_MODE'],
  );
  const creds = getCloudflareRealtimeConfig(input.env);
  if (!creds) {
    return {
      mode: 'p2p',
      cfRealtimeAvailable: false,
      policy,
    };
  }

  let mode: CallTransportMode = 'p2p';
  if (creds.policy === 'always') {
    mode = 'cloudflare-sfu';
  } else if (creds.policy === 'auto') {
    const isMultiParty = input.isGroup || (input.participantCount ?? 0) >= 3;
    const isVideo = input.kind === 'video';
    mode = isMultiParty || isVideo ? 'cloudflare-sfu' : 'p2p';
  } else {
    // 'fallback' starts direct P2P and upgrades automatically when ICE fails
    mode = 'p2p';
  }

  return {
    mode,
    cfRealtimeAvailable: true,
    policy: creds.policy,
  };
}

export function isValidCloudflareSessionId(sessionId: string): boolean {
  return SESSION_ID_RE.test(sessionId);
}

/**
 * Tracks ownership of Cloudflare Realtime SFU sessions (`sessionId -> { callId, userId }`)
 * so authenticated users can only manage their own SFU sessions within their authorized call.
 */
export class CloudflareSessionRegistry {
  private readonly sessions = new Map<
    string,
    { callId: number; userId: number; expiresAt: number }
  >();
  private readonly ttlMs: number;
  private readonly maxSessions: number;

  constructor(opts?: { ttlMs?: number; maxSessions?: number }) {
    this.ttlMs = opts?.ttlMs ?? 4 * 60 * 60 * 1000; // 4 hours max call lifetime
    this.maxSessions = opts?.maxSessions ?? 4000;
  }

  register(sessionId: string, callId: number, userId: number, now = Date.now()): void {
    if (!isValidCloudflareSessionId(sessionId)) return;
    this.pruneIfNeeded(now);
    this.sessions.set(sessionId, {
      callId,
      userId,
      expiresAt: now + this.ttlMs,
    });
  }

  isOwnedBy(sessionId: string, callId: number, userId: number, now = Date.now()): boolean {
    const entry = this.sessions.get(sessionId);
    if (!entry) return false;
    if (entry.expiresAt <= now) {
      this.sessions.delete(sessionId);
      return false;
    }
    return entry.callId === callId && entry.userId === userId;
  }

  belongsToCall(sessionId: string, callId: number, now = Date.now()): boolean {
    const entry = this.sessions.get(sessionId);
    if (!entry) return false;
    if (entry.expiresAt <= now) {
      this.sessions.delete(sessionId);
      return false;
    }
    return entry.callId === callId;
  }

  invalidateCall(callId: number): void {
    for (const [sid, entry] of this.sessions.entries()) {
      if (entry.callId === callId) {
        this.sessions.delete(sid);
      }
    }
  }

  private pruneIfNeeded(now: number): void {
    if (this.sessions.size < this.maxSessions) return;
    for (const [sid, entry] of this.sessions.entries()) {
      if (entry.expiresAt <= now) {
        this.sessions.delete(sid);
      }
    }
    while (this.sessions.size >= this.maxSessions) {
      const oldest = this.sessions.keys().next().value;
      if (oldest === undefined) break;
      this.sessions.delete(oldest);
    }
  }
}

async function cfRealtimeRequest<T>(
  creds: CloudflareRealtimeCredentials,
  method: 'POST' | 'PUT' | 'GET',
  subPath: string,
  body?: unknown,
  fetchImpl: typeof fetch = fetch,
): Promise<T> {
  const url = `${CLOUDFLARE_SFU_BASE}/${encodeURIComponent(creds.appId)}${subPath}`;
  const res = await fetchImpl(url, {
    method,
    headers: {
      Authorization: `Bearer ${creds.appToken}`,
      'Content-Type': 'application/json',
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(8000),
  });

  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const detail =
      typeof payload.errorDescription === 'string'
        ? payload.errorDescription
        : `Cloudflare Realtime request failed (${res.status})`;
    throw new Error(detail);
  }
  return payload as T;
}

export async function createCloudflareSfuSession(
  creds: CloudflareRealtimeCredentials,
  sessionDescription?: CloudflareSessionDescription,
  fetchImpl: typeof fetch = fetch,
): Promise<{ sessionId: string; sessionDescription?: CloudflareSessionDescription }> {
  const body = sessionDescription ? { sessionDescription } : undefined;
  const data = await cfRealtimeRequest<{
    sessionId?: string;
    sessionDescription?: CloudflareSessionDescription;
  }>(creds, 'POST', '/sessions/new', body, fetchImpl);

  if (!data.sessionId || !isValidCloudflareSessionId(data.sessionId)) {
    throw new Error('Cloudflare Realtime did not return a valid sessionId.');
  }
  return {
    sessionId: data.sessionId,
    ...(data.sessionDescription ? { sessionDescription: data.sessionDescription } : {}),
  };
}

export async function addCloudflareSfuTracks(
  creds: CloudflareRealtimeCredentials,
  sessionId: string,
  payload: {
    sessionDescription?: CloudflareSessionDescription;
    tracks: CloudflareTrackObject[];
  },
  fetchImpl: typeof fetch = fetch,
): Promise<CloudflareTracksResponse> {
  if (!isValidCloudflareSessionId(sessionId)) {
    throw new Error('Invalid Cloudflare session ID.');
  }
  return cfRealtimeRequest<CloudflareTracksResponse>(
    creds,
    'POST',
    `/sessions/${encodeURIComponent(sessionId)}/tracks/new`,
    payload,
    fetchImpl,
  );
}

export async function renegotiateCloudflareSfuSession(
  creds: CloudflareRealtimeCredentials,
  sessionId: string,
  sessionDescription: CloudflareSessionDescription,
  fetchImpl: typeof fetch = fetch,
): Promise<{ errorCode?: string; errorDescription?: string }> {
  if (!isValidCloudflareSessionId(sessionId)) {
    throw new Error('Invalid Cloudflare session ID.');
  }
  return cfRealtimeRequest(
    creds,
    'PUT',
    `/sessions/${encodeURIComponent(sessionId)}/renegotiate`,
    { sessionDescription },
    fetchImpl,
  );
}

export async function closeCloudflareSfuTracks(
  creds: CloudflareRealtimeCredentials,
  sessionId: string,
  payload: {
    tracks: Array<{ mid: string }>;
    sessionDescription?: CloudflareSessionDescription;
    force?: boolean;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<CloudflareTracksResponse> {
  if (!isValidCloudflareSessionId(sessionId)) {
    throw new Error('Invalid Cloudflare session ID.');
  }
  return cfRealtimeRequest<CloudflareTracksResponse>(
    creds,
    'PUT',
    `/sessions/${encodeURIComponent(sessionId)}/tracks/close`,
    payload,
    fetchImpl,
  );
}
