import crypto from 'node:crypto';
import type { IceServerConfigDTO } from '../shared/types.ts';

const METERED_DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;

export const GLOBAL_ANYCAST_STUN_SERVER: IceServerConfigDTO = {
  urls: [
    'stun:stun.cloudflare.com:3478',
    'stun:stun.l.google.com:19302',
    'stun:stun1.l.google.com:19302',
    'stun:stun2.l.google.com:19302',
  ],
};

/**
 * Validates an optional public CDN base URL (e.g. Cloudflare / BunnyCDN / CloudFront)
 * so only safe HTTPS origins are accepted.
 */
export function normalizeCdnBaseUrl(raw: string | undefined | null): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return '';
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

/**
 * Builds the baseline ICE server list from environment variables without external network I/O.
 * Supports self-hosted TURN (with RFC 5389 HMAC-SHA1 ephemeral credentials or static credentials)
 * and falls back to public STUN + OpenRelay when no dedicated TURN CDN is configured.
 */
export function buildBaseIceServersConfig(
  env: Record<string, string | undefined> = process.env,
  nowSec = Math.floor(Date.now() / 1000),
): { servers: IceServerConfigDTO[]; hasCustomTurn: boolean } {
  const servers: IceServerConfigDTO[] = [GLOBAL_ANYCAST_STUN_SERVER];

  const rawTurnUrls = (env['TURN_URLS'] || env['TURN_URL'] || '')
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean);

  if (rawTurnUrls.length > 0) {
    const turnSecret = env['TURN_SECRET']?.trim();
    if (turnSecret) {
      const expiresAt = nowSec + 12 * 3600;
      const username = `${expiresAt}:pulse`;
      const credential = crypto
        .createHmac('sha1', turnSecret)
        .update(username)
        .digest('base64');
      servers.push({ urls: rawTurnUrls, username, credential });
    } else {
      servers.push({
        urls: rawTurnUrls,
        username: env['TURN_USERNAME'] || undefined,
        credential: env['TURN_CREDENTIAL'] || undefined,
      });
    }
    return { servers, hasCustomTurn: true };
  }

  return { servers, hasCustomTurn: false };
}

function getFallbackPublicTurnServers(): IceServerConfigDTO[] {
  return [
    {
      urls: ['turn:openrelay.metered.ca:80', 'turn:openrelay.metered.ca:443'],
      username: 'openrelayproject',
      credential: 'openrelayproject',
    },
    {
      urls: [
        'turn:openrelay.metered.ca:80?transport=tcp',
        'turn:openrelay.metered.ca:443?transport=tcp',
        'turns:openrelay.metered.ca:443?transport=tcp',
      ],
      username: 'openrelayproject',
      credential: 'openrelayproject',
    },
  ];
}

function normalizeIceServerEntry(raw: unknown): IceServerConfigDTO | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as { urls?: unknown; username?: unknown; credential?: unknown };
  if (typeof obj.urls === 'string' && obj.urls.trim()) {
    return {
      urls: obj.urls.trim(),
      ...(typeof obj.username === 'string' ? { username: obj.username } : {}),
      ...(typeof obj.credential === 'string' ? { credential: obj.credential } : {}),
    };
  }
  if (Array.isArray(obj.urls)) {
    const clean = obj.urls.filter((u): u is string => typeof u === 'string' && u.trim().length > 0);
    if (clean.length === 0) return null;
    return {
      urls: clean,
      ...(typeof obj.username === 'string' ? { username: obj.username } : {}),
      ...(typeof obj.credential === 'string' ? { credential: obj.credential } : {}),
    };
  }
  return null;
}

let cachedEdgeIce: {
  key: string;
  servers: IceServerConfigDTO[];
  expiresAt: number;
} | null = null;

function computeCredentialCacheKey(env: Record<string, string | undefined>): string {
  const parts = [
    env['CLOUDFLARE_TURN_KEY_ID']?.trim() ?? '',
    env['CLOUDFLARE_TURN_API_TOKEN']?.trim() ?? '',
    env['METERED_DOMAIN']?.trim() ?? '',
    env['METERED_API_KEY']?.trim() ?? '',
    env['TURN_URLS']?.trim() ?? '',
    env['TURN_URL']?.trim() ?? '',
    env['TURN_USERNAME']?.trim() ?? '',
    env['TURN_SECRET']?.trim() ?? '',
    env['TURN_CREDENTIAL']?.trim() ?? '',
  ].join('|');
  return crypto.createHash('sha256').update(parts).digest('hex');
}

export function resetIceServerCache(): void {
  cachedEdgeIce = null;
}

/**
 * Resolves global low-latency ICE servers in priority order:
 *  1. Cloudflare Calls / Realtime Global Anycast TURN CDN (300+ PoPs) — keeps 100% of media off Oracle VPS
 *  2. Metered Global TURN CDN
 *  3. Custom TURN_URLS / TURN_URL (self-hosted coturn)
 *  4. Global Anycast STUN + OpenRelay fallback
 */
export async function resolveIceServersConfig(opts?: {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  forceRefresh?: boolean;
}): Promise<IceServerConfigDTO[]> {
  const env = opts?.env ?? process.env;
  const fetchFn = opts?.fetchImpl ?? fetch;
  const now = Date.now();
  const cacheKey = computeCredentialCacheKey(env);

  if (!opts?.forceRefresh && cachedEdgeIce && cachedEdgeIce.key === cacheKey && now < cachedEdgeIce.expiresAt) {
    return cachedEdgeIce.servers;
  }

  const { servers: base, hasCustomTurn } = buildBaseIceServersConfig(env);

  // 1. Cloudflare Calls / Realtime Global Anycast TURN CDN
  const cfKeyId = env['CLOUDFLARE_TURN_KEY_ID']?.trim();
  const cfApiToken = env['CLOUDFLARE_TURN_API_TOKEN']?.trim();
  const hasPrimaryEdgeTurn = Boolean(cfKeyId && cfApiToken);
  if (cfKeyId && cfApiToken) {
    try {
      const ttl = 21_600; // 6 hours
      const endpoint = `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(cfKeyId)}/credentials/generate-ice-servers`;
      const response = await fetchFn(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfApiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ttl }),
        signal: AbortSignal.timeout(3500),
      });
      if (response.ok) {
        const data = (await response.json()) as { iceServers?: unknown };
        const rawList = Array.isArray(data.iceServers)
          ? data.iceServers
          : data.iceServers
            ? [data.iceServers]
            : [];
        const normalized = rawList
          .map(normalizeIceServerEntry)
          .filter((item): item is IceServerConfigDTO => item !== null);
        if (normalized.length > 0) {
          const merged = [GLOBAL_ANYCAST_STUN_SERVER, ...normalized];
          cachedEdgeIce = { key: cacheKey, servers: merged, expiresAt: now + 10 * 60 * 1000 };
          return merged;
        }
      }
    } catch {
      // Fall through cleanly if Cloudflare API is temporarily unreachable
    }
  }

  // 2. Metered Global TURN CDN (strict hostname validation to prevent SSRF)
  const meteredDomain = env['METERED_DOMAIN']?.trim();
  const meteredApiKey = env['METERED_API_KEY']?.trim();
  const hasMeteredTurn = Boolean(meteredDomain && meteredApiKey && METERED_DOMAIN_RE.test(meteredDomain));
  if (meteredDomain && meteredApiKey && METERED_DOMAIN_RE.test(meteredDomain)) {
    try {
      const url = `https://${meteredDomain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(meteredApiKey)}`;
      const response = await fetchFn(url, { signal: AbortSignal.timeout(3500) });
      if (response.ok) {
        const rawList = (await response.json()) as unknown;
        if (Array.isArray(rawList)) {
          const normalized = rawList
            .map(normalizeIceServerEntry)
            .filter((item): item is IceServerConfigDTO => item !== null);
          if (normalized.length > 0) {
            const merged = [GLOBAL_ANYCAST_STUN_SERVER, ...normalized];
            cachedEdgeIce = { key: cacheKey, servers: merged, expiresAt: now + 10 * 60 * 1000 };
            return merged;
          }
        }
      }
    } catch {
      // Fall through cleanly if Metered API is temporarily unreachable
    }
  }

  // 3. Self-hosted TURN if configured
  if (hasCustomTurn) {
    // Use short TTL if primary cloud TURN is configured but transiently unavailable
    const ttlMs = hasPrimaryEdgeTurn || hasMeteredTurn ? 25_000 : 5 * 60 * 1000;
    cachedEdgeIce = { key: cacheKey, servers: base, expiresAt: now + ttlMs };
    return base;
  }

  // 4. Default Global Anycast STUN + public fallback TURN
  const fallback = [...base, ...getFallbackPublicTurnServers()];
  const fallbackTtlMs = hasPrimaryEdgeTurn || hasMeteredTurn ? 25_000 : 5 * 60 * 1000;
  cachedEdgeIce = { key: cacheKey, servers: fallback, expiresAt: now + fallbackTtlMs };
  return fallback;
}
