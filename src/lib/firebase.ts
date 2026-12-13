import type { PublicAppConfigDTO, UserProfile } from '../shared/types.ts';

// In-memory session token (never persisted to localStorage or sessionStorage).
// Page reloads restore the session via the server-set HttpOnly cookie on /api/auth/session.
let inMemoryToken: string | null = null;

export function setInMemoryToken(token: string | null): void {
  inMemoryToken = token;
}

export function getInMemoryToken(): string | null {
  return inMemoryToken;
}

export async function getFreshIdToken(): Promise<string> {
  if (inMemoryToken) {
    return inMemoryToken;
  }
  const session = await restoreSession();
  if (session?.token) {
    return session.token;
  }
  throw new Error('User must be signed in.');
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  headers.set('X-Requested-With', 'Pulse');
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, {
    ...init,
    credentials: 'include',
    headers,
  });
}

export async function restoreSession(): Promise<{
  user: UserProfile;
  token: string;
  maintenanceNotice?: string;
  appConfig?: PublicAppConfigDTO;
} | null> {
  try {
    const res = await fetch('/api/auth/session', {
      method: 'GET',
      credentials: 'include',
      headers: {
        ...(inMemoryToken ? { Authorization: `Bearer ${inMemoryToken}` } : {}),
        'X-Requested-With': 'Pulse',
      },
    });
    if (!res.ok) {
      inMemoryToken = null;
      return null;
    }
    const data = await res.json();
    if (data?.user && data?.token) {
      inMemoryToken = data.token;
      return {
        user: data.user as UserProfile,
        token: data.token as string,
        maintenanceNotice: typeof data.maintenanceNotice === 'string' ? data.maintenanceNotice : '',
        appConfig: data.appConfig as PublicAppConfigDTO | undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function requestEmailOtp(email: string): Promise<{
  ok: boolean;
  deliveredViaSmtp?: boolean;
  devPreviewOtp?: string;
  expiresInSec?: number;
  error?: string;
}> {
  const res = await fetch('/api/auth/otp/request', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'Pulse',
    },
    body: JSON.stringify({ email }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { ok: false, error: data.error ?? 'Could not send verification code.' };
  }
  return {
    ok: true,
    deliveredViaSmtp: Boolean(data.deliveredViaSmtp),
    devPreviewOtp: typeof data.devPreviewOtp === 'string' ? data.devPreviewOtp : undefined,
    expiresInSec: typeof data.expiresInSec === 'number' ? data.expiresInSec : 600,
  };
}

export async function verifyEmailOtp(
  email: string,
  code: string,
): Promise<{
  ok: boolean;
  user?: UserProfile;
  token?: string;
  error?: string;
}> {
  const res = await fetch('/api/auth/otp/verify', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'Pulse',
    },
    body: JSON.stringify({ email, code }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { ok: false, error: data.error ?? 'Invalid verification code.' };
  }
  if (data.token) {
    inMemoryToken = data.token;
  }
  return {
    ok: true,
    user: data.user as UserProfile,
    token: data.token as string,
  };
}

export async function logOut(): Promise<void> {
  try {
    await authFetch('/api/auth/logout', { method: 'POST' });
  } catch {
    // Clear local state regardless of network status
  } finally {
    inMemoryToken = null;
  }
}
