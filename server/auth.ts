import crypto from 'crypto';
import type express from 'express';

const OWNER_SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours
const LOGIN_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const MAX_FAILED_LOGINS_PER_WINDOW = 10;

interface OwnerSession {
  token: string;
  createdAt: number;
  expiresAt: number;
  lastSeenAt: number;
}

interface ClaimedPinCredential {
  saltHex: string;
  hashHex: string;
  claimedAt: number;
}

const ownerSessions = new Map<string, OwnerSession>();
const failedLoginsByIp = new Map<string, number[]>();
let claimedPinCredential: ClaimedPinCredential | null = null;

function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

export function getEnvOwnerPin(): string {
  return (process.env.OWNER_PIN ?? '').trim();
}

export function isEnvPinConfigured(): boolean {
  return getEnvOwnerPin().length > 0;
}

export function getPinAuthState(): {
  pinSource: 'env' | 'setup' | 'none';
  needsSetup: boolean;
} {
  if (isEnvPinConfigured()) {
    return { pinSource: 'env', needsSetup: false };
  }
  if (claimedPinCredential) {
    return { pinSource: 'setup', needsSetup: false };
  }
  return { pinSource: 'none', needsSetup: true };
}

export function claimFirstRunOwnerPin(rawPin: string): { ok: boolean; error?: string } {
  if (isEnvPinConfigured() || claimedPinCredential) {
    return { ok: false, error: 'Owner PIN is already configured.' };
  }
  const pin = rawPin.trim();
  if (pin.length < 4 || pin.length > 32) {
    return { ok: false, error: 'Owner PIN must be between 4 and 32 characters.' };
  }
  const saltHex = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, saltHex, 64);
  claimedPinCredential = {
    saltHex,
    hashHex: derived.toString('hex'),
    claimedAt: Date.now(),
  };
  return { ok: true };
}

export function verifyOwnerPin(submittedPin: string): boolean {
  const candidate = submittedPin.trim();
  if (!candidate || candidate.length > 64) {
    return false;
  }

  // Configured OWNER_PIN env var ALWAYS overrides any first-run claimed fallback
  const envPin = getEnvOwnerPin();
  if (envPin.length > 0) {
    const expectedDigest = sha256Buffer(envPin);
    const candidateDigest = sha256Buffer(candidate);
    return crypto.timingSafeEqual(expectedDigest, candidateDigest);
  }

  if (claimedPinCredential) {
    const expectedHash = Buffer.from(claimedPinCredential.hashHex, 'hex');
    const derived = crypto.scryptSync(candidate, claimedPinCredential.saltHex, 64);
    if (derived.length !== expectedHash.length) {
      return false;
    }
    return crypto.timingSafeEqual(expectedHash, derived);
  }

  return false;
}

export function getClientIp(req: express.Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  if (Array.isArray(forwarded) && forwarded.length > 0 && forwarded[0].trim()) {
    return forwarded[0].split(',')[0].trim();
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

export function checkLoginRateLimit(ip: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const attempts = (failedLoginsByIp.get(ip) ?? []).filter((ts) => now - ts < LOGIN_WINDOW_MS);
  if (attempts.length === 0) {
    failedLoginsByIp.delete(ip);
  } else {
    failedLoginsByIp.set(ip, attempts);
  }

  if (attempts.length >= MAX_FAILED_LOGINS_PER_WINDOW) {
    const retryAfterSec = Math.max(1, Math.ceil((attempts[0] + LOGIN_WINDOW_MS - now) / 1000));
    return { allowed: false, retryAfterSec };
  }
  return { allowed: true };
}

export function recordFailedLogin(ip: string): void {
  const now = Date.now();
  const attempts = (failedLoginsByIp.get(ip) ?? []).filter((ts) => now - ts < LOGIN_WINDOW_MS);
  attempts.push(now);
  failedLoginsByIp.set(ip, attempts);

  if (failedLoginsByIp.size > 2000) {
    for (const [key, list] of failedLoginsByIp.entries()) {
      const fresh = list.filter((ts) => now - ts < LOGIN_WINDOW_MS);
      if (fresh.length === 0) {
        failedLoginsByIp.delete(key);
      } else {
        failedLoginsByIp.set(key, fresh);
      }
    }
  }
}

export function clearFailedLogins(ip: string): void {
  failedLoginsByIp.delete(ip);
}

export function createOwnerSession(): OwnerSession {
  const now = Date.now();
  // Prune expired sessions
  for (const [key, sess] of ownerSessions.entries()) {
    if (sess.expiresAt <= now) {
      ownerSessions.delete(key);
    }
  }
  const token = crypto.randomBytes(32).toString('hex');
  const session: OwnerSession = {
    token,
    createdAt: now,
    expiresAt: now + OWNER_SESSION_TTL_MS,
    lastSeenAt: now,
  };
  ownerSessions.set(token, session);
  return session;
}

export function extractBearerToken(req: express.Request): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = header.match(/^Bearer\s+([a-f0-9]{64})$/i);
  return match ? match[1] : null;
}

export function getValidOwnerSession(req: express.Request): OwnerSession | null {
  const token = extractBearerToken(req);
  if (!token) return null;
  const session = ownerSessions.get(token);
  if (!session) return null;
  const now = Date.now();
  if (session.expiresAt <= now) {
    ownerSessions.delete(token);
    return null;
  }
  session.lastSeenAt = now;
  session.expiresAt = now + OWNER_SESSION_TTL_MS;
  return session;
}

export function revokeOwnerSession(req: express.Request): void {
  const token = extractBearerToken(req);
  if (token) {
    ownerSessions.delete(token);
  }
}

/**
 * Strict server-side authorization middleware for EVERY owner endpoint.
 * Rejects unauthenticated or expired requests with HTTP 401 and "Not authorized".
 */
export function requireOwnerSession(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  res.setHeader('Cache-Control', 'no-store');
  const session = getValidOwnerSession(req);
  if (!session) {
    res.status(401).json({ error: 'Not authorized' });
    return;
  }
  next();
}
