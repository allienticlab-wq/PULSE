import type {
  AdminIntegrationProvider,
  AdminIntegrationTestResultDTO,
  CloudflareRealtimePolicy,
  IntegrationSource,
} from '../shared/types.ts';
import {
  createCloudflareSfuSession,
  normalizeCloudflareRealtimePolicy,
} from './cloudflareRealtimeServer.ts';
import { buildBaseIceServersConfig, resetIceServerCache } from './iceConfig.ts';
import { decryptSecret } from './mailer.ts';

const METERED_DOMAIN_RE =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;
const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const TURN_URI_RE =
  /^(?:turns?|stuns?):[a-zA-Z0-9._:[\]-]+(?:\?transport=(?:udp|tcp|tls))?$/i;

export interface SystemIntegrationRow {
  cfRealtimeAppId?: string | null;
  cfRealtimeAppTokenEnc?: string | null;
  cfRealtimeMode?: string | null;
  cfTurnKeyId?: string | null;
  cfTurnApiTokenEnc?: string | null;
  meteredDomain?: string | null;
  meteredApiKeyEnc?: string | null;
  turnUrls?: string | null;
  turnSecretEnc?: string | null;
  turnUsername?: string | null;
  turnCredentialEnc?: string | null;
  cdnBaseUrl?: string | null;
}

export interface ResolvedIntegrationsSummary {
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
}

export function isBlockedPrivateHostname(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa')
  ) {
    return true;
  }

  const ipv4Target = host.startsWith('::ffff:') ? host.slice('::ffff:'.length) : host;
  const ipv4Match = IPV4_RE.exec(ipv4Target);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    const c = Number(ipv4Match[3]);
    const d = Number(ipv4Match[4]);
    if ([a, b, c, d].some((n) => n > 255)) return true;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }

  // Block IPv6 unique local (fc00::/7), link-local (fe80::/10), loopback, and raw IPv6 literals
  if (host.includes(':')) {
    if (
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe8') ||
      host.startsWith('fe9') ||
      host.startsWith('fea') ||
      host.startsWith('feb') ||
      host === '::1'
    ) {
      return true;
    }
  }

  return false;
}

export function sanitizeMeteredDomain(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return '';
  if (!METERED_DOMAIN_RE.test(trimmed) || IPV4_RE.test(trimmed) || isBlockedPrivateHostname(trimmed)) {
    throw new Error('Metered domain must be a valid public hostname (e.g. myapp.metered.live).');
  }
  return trimmed;
}

export function sanitizePublicHttpsOrigin(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('CDN Base URL must be a valid https:// URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('CDN Base URL must use https://.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('CDN Base URL must not contain embedded credentials.');
  }
  if (parsed.search || parsed.hash) {
    throw new Error('CDN Base URL must not include query strings or fragments.');
  }
  if (!parsed.hostname.includes('.') || isBlockedPrivateHostname(parsed.hostname)) {
    throw new Error('CDN Base URL must point to a public hostname (private or local addresses are blocked).');
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${cleanPath === '/' ? '' : cleanPath}`;
}

export function sanitizeTurnUrls(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const entries = trimmed
    .split(/[\s,]+/)
    .map((item) => item.trim())
    .filter(Boolean);

  if (entries.length > 8) {
    throw new Error('Specify at most 8 TURN/STUN URLs.');
  }
  for (const entry of entries) {
    if (!TURN_URI_RE.test(entry)) {
      throw new Error(
        `Invalid TURN/STUN URL "${entry}". Use turn:, turns:, stun:, or stuns: URIs.`,
      );
    }
  }
  return entries.join(',');
}

/**
 * Merges DB-persisted (encrypted) integration overrides on top of process.env
 * without mutating process.env and returns both the effective runtime env map
 * and a sanitized non-secret summary for the Admin UI.
 */
export function resolveIntegrationsFromSettingsAndEnv(
  row: SystemIntegrationRow | null | undefined,
  env: Record<string, string | undefined> = process.env,
): {
  effectiveEnv: Record<string, string | undefined>;
  summary: ResolvedIntegrationsSummary;
} {
  const effectiveEnv: Record<string, string | undefined> = { ...env };

  // 1. Cloudflare Realtime SFU
  const dbCfAppId = (row?.cfRealtimeAppId ?? '').trim();
  const dbCfToken = (decryptSecret(row?.cfRealtimeAppTokenEnc ?? null) ?? '').trim();
  const envCfAppId = (
    env['CLOUDFLARE_REALTIME_APP_ID'] ||
    env['CLOUDFLARE_CALLS_APP_ID'] ||
    ''
  ).trim();
  const envCfToken = (
    env['CLOUDFLARE_REALTIME_APP_TOKEN'] ||
    env['CLOUDFLARE_CALLS_APP_SECRET'] ||
    ''
  ).trim();

  const effectiveCfAppId = dbCfAppId || envCfAppId;
  const effectiveCfToken = dbCfToken || envCfToken;
  const dbCfModeRaw = (row?.cfRealtimeMode ?? '').trim().toLowerCase();
  const hasExplicitDbCfMode =
    Boolean(dbCfAppId || dbCfToken) ||
    (dbCfModeRaw !== '' && dbCfModeRaw !== 'auto');
  const effectiveCfMode: CloudflareRealtimePolicy = hasExplicitDbCfMode
    ? normalizeCloudflareRealtimePolicy(row?.cfRealtimeMode)
    : normalizeCloudflareRealtimePolicy(env['CLOUDFLARE_REALTIME_MODE'] || row?.cfRealtimeMode);

  let cfRealtimeSource: IntegrationSource = 'unconfigured';
  if (effectiveCfAppId && effectiveCfToken) {
    cfRealtimeSource = dbCfAppId || dbCfToken ? 'database' : 'env';
  }
  effectiveEnv['CLOUDFLARE_REALTIME_APP_ID'] = effectiveCfAppId;
  effectiveEnv['CLOUDFLARE_REALTIME_APP_TOKEN'] = effectiveCfToken;
  effectiveEnv['CLOUDFLARE_REALTIME_MODE'] = effectiveCfMode;

  // 2. Cloudflare Global Anycast TURN CDN
  const dbTurnKeyId = (row?.cfTurnKeyId ?? '').trim();
  const dbTurnToken = (decryptSecret(row?.cfTurnApiTokenEnc ?? null) ?? '').trim();
  const envTurnKeyId = (env['CLOUDFLARE_TURN_KEY_ID'] || '').trim();
  const envTurnToken = (env['CLOUDFLARE_TURN_API_TOKEN'] || '').trim();

  const effectiveTurnKeyId = dbTurnKeyId || envTurnKeyId;
  const effectiveTurnToken = dbTurnToken || envTurnToken;
  let cfTurnSource: IntegrationSource = 'unconfigured';
  if (effectiveTurnKeyId && effectiveTurnToken) {
    cfTurnSource = dbTurnKeyId || dbTurnToken ? 'database' : 'env';
  }
  effectiveEnv['CLOUDFLARE_TURN_KEY_ID'] = effectiveTurnKeyId;
  effectiveEnv['CLOUDFLARE_TURN_API_TOKEN'] = effectiveTurnToken;

  // 3. Metered Global TURN CDN
  const dbMeteredDomain = (row?.meteredDomain ?? '').trim();
  const dbMeteredKey = (decryptSecret(row?.meteredApiKeyEnc ?? null) ?? '').trim();
  const envMeteredDomain = (env['METERED_DOMAIN'] || '').trim();
  const envMeteredKey = (env['METERED_API_KEY'] || '').trim();

  const effectiveMeteredDomain = dbMeteredDomain || envMeteredDomain;
  const effectiveMeteredKey = dbMeteredKey || envMeteredKey;
  let meteredSource: IntegrationSource = 'unconfigured';
  if (effectiveMeteredDomain && effectiveMeteredKey) {
    meteredSource = dbMeteredDomain || dbMeteredKey ? 'database' : 'env';
  }
  effectiveEnv['METERED_DOMAIN'] = effectiveMeteredDomain;
  effectiveEnv['METERED_API_KEY'] = effectiveMeteredKey;

  // 4. Custom / Self-Hosted TURN (coturn)
  const dbTurnUrls = (row?.turnUrls ?? '').trim();
  const dbTurnSecret = (decryptSecret(row?.turnSecretEnc ?? null) ?? '').trim();
  const dbTurnUsername = (row?.turnUsername ?? '').trim();
  const dbTurnCredential = (decryptSecret(row?.turnCredentialEnc ?? null) ?? '').trim();

  const envTurnUrls = (env['TURN_URLS'] || env['TURN_URL'] || '').trim();
  const envTurnSecret = (env['TURN_SECRET'] || '').trim();
  const envTurnUsername = (env['TURN_USERNAME'] || '').trim();
  const envTurnCredential = (env['TURN_CREDENTIAL'] || '').trim();

  const effectiveTurnUrls = dbTurnUrls || envTurnUrls;
  const effectiveTurnSecret = dbTurnSecret || envTurnSecret;
  const effectiveTurnUsername = dbTurnUsername || envTurnUsername;
  const effectiveTurnCredential = dbTurnCredential || envTurnCredential;

  let customTurnSource: IntegrationSource = 'unconfigured';
  if (effectiveTurnUrls) {
    customTurnSource = dbTurnUrls ? 'database' : 'env';
  }
  effectiveEnv['TURN_URLS'] = effectiveTurnUrls;
  effectiveEnv['TURN_SECRET'] = effectiveTurnSecret;
  effectiveEnv['TURN_USERNAME'] = effectiveTurnUsername;
  effectiveEnv['TURN_CREDENTIAL'] = effectiveTurnCredential;

  // 5. Static Asset CDN
  const dbCdnRaw = (row?.cdnBaseUrl ?? '').trim();
  const envCdnRaw = (env['CDN_BASE_URL'] || '').trim();
  let effectiveCdn = '';
  let cdnSource: IntegrationSource = 'unconfigured';
  if (dbCdnRaw) {
    try {
      effectiveCdn = sanitizePublicHttpsOrigin(dbCdnRaw);
      cdnSource = effectiveCdn ? 'database' : 'unconfigured';
    } catch {
      effectiveCdn = '';
    }
  } else if (envCdnRaw) {
    try {
      effectiveCdn = sanitizePublicHttpsOrigin(envCdnRaw);
      cdnSource = effectiveCdn ? 'env' : 'unconfigured';
    } catch {
      effectiveCdn = '';
    }
  }
  effectiveEnv['CDN_BASE_URL'] = effectiveCdn;

  return {
    effectiveEnv,
    summary: {
      cfRealtimeAppId: effectiveCfAppId,
      cfRealtimeTokenConfigured: Boolean(effectiveCfToken),
      cfRealtimeMode: effectiveCfMode,
      cfRealtimeSource,
      cfTurnKeyId: effectiveTurnKeyId,
      cfTurnTokenConfigured: Boolean(effectiveTurnToken),
      cfTurnSource,
      meteredDomain: effectiveMeteredDomain,
      meteredApiKeyConfigured: Boolean(effectiveMeteredKey),
      meteredSource,
      turnUrls: effectiveTurnUrls,
      turnUsername: effectiveTurnUsername,
      turnSecretConfigured: Boolean(effectiveTurnSecret),
      turnCredentialConfigured: Boolean(effectiveTurnCredential),
      customTurnSource,
      cdnBaseUrl: effectiveCdn,
      cdnSource,
    },
  };
}

/**
 * Live connection tester invoked by Admin Dashboard (`POST /api/admin/integrations/test`).
 * Never returns raw secrets in any message or detail string.
 */
export async function testIntegrationConnection(
  provider: AdminIntegrationProvider,
  effectiveEnv: Record<string, string | undefined>,
  fetchImpl: typeof fetch = fetch,
): Promise<AdminIntegrationTestResultDTO> {
  const startedAt = Date.now();
  const elapsed = () => Math.max(1, Date.now() - startedAt);

  if (provider === 'cloudflare_realtime') {
    const appId = (
      effectiveEnv['CLOUDFLARE_REALTIME_APP_ID'] ||
      effectiveEnv['CLOUDFLARE_CALLS_APP_ID'] ||
      ''
    ).trim();
    const appToken = (
      effectiveEnv['CLOUDFLARE_REALTIME_APP_TOKEN'] ||
      effectiveEnv['CLOUDFLARE_CALLS_APP_SECRET'] ||
      ''
    ).trim();
    const policy = normalizeCloudflareRealtimePolicy(effectiveEnv['CLOUDFLARE_REALTIME_MODE']);

    if (!appId || !appToken) {
      return {
        ok: false,
        provider,
        latencyMs: elapsed(),
        message: 'Cloudflare Realtime SFU is not configured.',
        details: 'Enter both an App ID and API Token, save, and test again.',
      };
    }

    try {
      const session = await createCloudflareSfuSession(
        { appId, appToken, policy: 'auto' },
        undefined,
        fetchImpl,
      );
      const modeNote =
        policy === 'off'
          ? 'Credentials verified, but routing mode is currently set to Off.'
          : `Routing policy "${policy}" active (session ${session.sessionId.slice(0, 10)}…).`;
      return {
        ok: true,
        provider,
        latencyMs: elapsed(),
        message: 'Cloudflare Realtime SFU connected',
        details: modeNote,
      };
    } catch (err) {
      return {
        ok: false,
        provider,
        latencyMs: elapsed(),
        message: err instanceof Error ? err.message : 'Cloudflare Realtime SFU connection failed.',
      };
    }
  }

  if (provider === 'cloudflare_turn') {
    const keyId = (effectiveEnv['CLOUDFLARE_TURN_KEY_ID'] || '').trim();
    const apiToken = (effectiveEnv['CLOUDFLARE_TURN_API_TOKEN'] || '').trim();
    if (!keyId || !apiToken) {
      return {
        ok: false,
        provider,
        latencyMs: elapsed(),
        message: 'Cloudflare TURN CDN is not configured.',
        details: 'Enter both a TURN Token ID and API Token, save, and test again.',
      };
    }

    try {
      const endpoint = `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`;
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ttl: 300 }),
        signal: AbortSignal.timeout(5000),
      });
      const data = (await res.json().catch(() => ({}))) as {
        iceServers?: unknown;
        errorDescription?: string;
        errors?: Array<{ message?: string }>;
      };
      if (!res.ok) {
        const errMsg =
          data.errorDescription ||
          data.errors?.[0]?.message ||
          `Cloudflare TURN rejected credentials (HTTP ${res.status}).`;
        return { ok: false, provider, latencyMs: elapsed(), message: errMsg };
      }
      const list = Array.isArray(data.iceServers)
        ? data.iceServers
        : data.iceServers
          ? [data.iceServers]
          : [];
      let urlCount = 0;
      for (const item of list) {
        if (item && typeof item === 'object' && 'urls' in item) {
          const urls = (item as { urls?: unknown }).urls;
          if (typeof urls === 'string') urlCount += 1;
          else if (Array.isArray(urls)) urlCount += urls.length;
        }
      }
      if (urlCount === 0) {
        return {
          ok: false,
          provider,
          latencyMs: elapsed(),
          message: 'Cloudflare TURN responded without any ICE server URLs.',
        };
      }
      return {
        ok: true,
        provider,
        latencyMs: elapsed(),
        message: 'Cloudflare Global TURN connected',
        details: `Generated ${urlCount} Anycast STUN/TURN edge endpoints.`,
      };
    } catch (err) {
      return {
        ok: false,
        provider,
        latencyMs: elapsed(),
        message: err instanceof Error ? err.message : 'Cloudflare TURN request failed.',
      };
    }
  }

  if (provider === 'metered_turn') {
    const rawDomain = (effectiveEnv['METERED_DOMAIN'] || '').trim();
    const apiKey = (effectiveEnv['METERED_API_KEY'] || '').trim();
    if (!rawDomain || !apiKey) {
      return {
        ok: false,
        provider,
        latencyMs: elapsed(),
        message: 'Metered TURN CDN is not configured.',
        details: 'Enter both a Metered domain and API key, save, and test again.',
      };
    }

    let domain: string;
    try {
      domain = sanitizeMeteredDomain(rawDomain);
    } catch (err) {
      return {
        ok: false,
        provider,
        latencyMs: elapsed(),
        message: err instanceof Error ? err.message : 'Invalid Metered domain.',
      };
    }

    try {
      const url = `https://${domain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(apiKey)}`;
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) {
        return {
          ok: false,
          provider,
          latencyMs: elapsed(),
          message: `Metered TURN returned HTTP ${res.status}.`,
        };
      }
      const list = (await res.json().catch(() => null)) as unknown;
      if (!Array.isArray(list) || list.length === 0) {
        return {
          ok: false,
          provider,
          latencyMs: elapsed(),
          message: 'Metered TURN did not return any ICE servers.',
        };
      }
      return {
        ok: true,
        provider,
        latencyMs: elapsed(),
        message: 'Metered Global TURN connected',
        details: `Received ${list.length} ICE server entries from ${domain}.`,
      };
    } catch (err) {
      return {
        ok: false,
        provider,
        latencyMs: elapsed(),
        message: err instanceof Error ? err.message : 'Metered TURN request failed.',
      };
    }
  }

  if (provider === 'custom_turn') {
    const rawUrls = (effectiveEnv['TURN_URLS'] || effectiveEnv['TURN_URL'] || '').trim();
    if (!rawUrls) {
      return {
        ok: false,
        provider,
        latencyMs: elapsed(),
        message: 'Custom TURN relay is not configured.',
        details: 'Add one or more turn:/turns: URIs and credentials, save, and test again.',
      };
    }
    try {
      const normalized = sanitizeTurnUrls(rawUrls);
      const count = normalized.split(',').length;
      const { hasCustomTurn } = buildBaseIceServersConfig(effectiveEnv);
      const authMode = effectiveEnv['TURN_SECRET']?.trim()
        ? 'HMAC-SHA1 ephemeral credentials'
        : effectiveEnv['TURN_USERNAME']?.trim()
          ? 'static username/credential'
          : 'unauthenticated';
      return {
        ok: hasCustomTurn,
        provider,
        latencyMs: elapsed(),
        message: hasCustomTurn
          ? 'Custom TURN relay configuration valid'
          : 'Custom TURN relay configuration incomplete',
        details: `${count} URI${count === 1 ? '' : 's'} validated (${authMode}).`,
      };
    } catch (err) {
      return {
        ok: false,
        provider,
        latencyMs: elapsed(),
        message: err instanceof Error ? err.message : 'Invalid custom TURN configuration.',
      };
    }
  }

  // provider === 'cdn'
  const rawCdn = (effectiveEnv['CDN_BASE_URL'] || '').trim();
  if (!rawCdn) {
    return {
      ok: false,
      provider,
      latencyMs: elapsed(),
      message: 'Static Asset CDN is not configured.',
      details: 'Enter a public https:// CDN origin URL, save, and test again.',
    };
  }
  let safeOrigin: string;
  try {
    safeOrigin = sanitizePublicHttpsOrigin(rawCdn);
  } catch (err) {
    return {
      ok: false,
      provider,
      latencyMs: elapsed(),
      message: err instanceof Error ? err.message : 'Invalid CDN URL.',
    };
  }

  try {
    const res = await fetchImpl(safeOrigin, {
      method: 'HEAD',
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    });
    const reachable = res.status < 500;
    return {
      ok: reachable,
      provider,
      latencyMs: elapsed(),
      message: reachable
        ? `CDN origin reachable (HTTP ${res.status})`
        : `CDN origin returned server error (HTTP ${res.status})`,
      details: safeOrigin,
    };
  } catch (err) {
    return {
      ok: false,
      provider,
      latencyMs: elapsed(),
      message: err instanceof Error ? err.message : 'CDN origin check failed.',
    };
  }
}

// Short-lived in-memory cache (15s) so real-time call/SFU endpoints avoid hitting PostgreSQL on every request.
let cachedIntegrations: {
  effectiveEnv: Record<string, string | undefined>;
  summary: ResolvedIntegrationsSummary;
  expiresAt: number;
} | null = null;

export function invalidateIntegrationsCache(): void {
  cachedIntegrations = null;
  resetIceServerCache();
}

export async function getCachedIntegrations(
  loadRow: () => Promise<SystemIntegrationRow | null | undefined>,
  ttlMs = 15_000,
): Promise<{
  effectiveEnv: Record<string, string | undefined>;
  summary: ResolvedIntegrationsSummary;
}> {
  const now = Date.now();
  if (cachedIntegrations && now < cachedIntegrations.expiresAt) {
    return {
      effectiveEnv: cachedIntegrations.effectiveEnv,
      summary: cachedIntegrations.summary,
    };
  }
  const row = await loadRow();
  const resolved = resolveIntegrationsFromSettingsAndEnv(row, process.env);
  cachedIntegrations = {
    effectiveEnv: resolved.effectiveEnv,
    summary: resolved.summary,
    expiresAt: now + ttlMs,
  };
  return resolved;
}
