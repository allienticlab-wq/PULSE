import type { Request, Response, NextFunction } from 'express';
import type { users } from '../db/schema.ts';
import { resolveSessionByToken } from '../db/adminQueries.ts';

export const SESSION_COOKIE_NAME = 'pulse_session';
const SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60; // 30 days

export interface AuthRequest extends Request {
  user?: {
    uid: string;
    email: string;
    userId: number;
    role: 'admin' | 'user';
  };
  userRow?: typeof users.$inferSelect;
  sessionToken?: string;
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

export function extractSessionToken(req: Request): {
  token: string | null;
  source: 'bearer' | 'cookie' | null;
} {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token) return { token, source: 'bearer' };
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME]?.trim();
  if (cookieToken) {
    return { token: cookieToken, source: 'cookie' };
  }
  return { token: null, source: null };
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    process.env['NODE_ENV'] === 'production';

  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${SESSION_MAX_AGE_SEC}`,
  ];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    process.env['NODE_ENV'] === 'production';

  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function passesCsrfOriginCheck(req: Request): boolean {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return true;
  }
  if (req.headers['x-requested-with'] === 'Pulse') {
    return true;
  }
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string) || req.headers.host;
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      return originHost === host;
    } catch {
      return false;
    }
  }
  return false;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const { token, source } = extractSessionToken(req);
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Please sign in with Email OTP.' });
    return;
  }

  // Enforce CSRF protection when authenticating solely via cookie on state-changing routes
  if (source === 'cookie' && !passesCsrfOriginCheck(req)) {
    res.status(403).json({ error: 'Forbidden: Cross-site request check failed.' });
    return;
  }

  try {
    const userRow = await resolveSessionByToken(token);
    if (!userRow) {
      res.status(401).json({ error: 'Unauthorized: Session expired or revoked.' });
      return;
    }
    if (userRow.isSuspended) {
      res.status(403).json({ error: 'Your account has been suspended by an administrator.' });
      return;
    }

    req.userRow = userRow;
    req.sessionToken = token;
    req.user = {
      uid: userRow.uid,
      email: userRow.email,
      userId: userRow.id,
      role: userRow.role === 'admin' ? 'admin' : 'user',
    };
    next();
  } catch (error) {
    console.error('Error verifying session token:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid session.' });
  }
};

export const requireAdmin = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  await requireAuth(req, res, () => {
    if (!req.userRow || req.userRow.role !== 'admin') {
      res.status(403).json({ error: 'Forbidden: Administrator access required.' });
      return;
    }
    next();
  });
};
