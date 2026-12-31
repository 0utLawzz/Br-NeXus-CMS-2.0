import type { IncomingMessage } from 'node:http';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { UserRole } from '../../src/types/cms.js';
import { getSql } from './db.js';
import { HttpError, type AuthUser } from './http.js';

const GOOGLE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/oauth2/v3/certs')
);

const DEFAULT_ADMIN_EMAIL = 'net2outlawzz@gmail.com';
const DEFAULT_VIEWER_EMAILS = ['brandex004@gmail.com', 'brandex786@gmail.com'];

interface VerifiedGoogleClaims {
  uid: string;
  email: string;
  name: string;
  picture: string;
}

export function getGoogleClientId(): string {
  return (process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || '').trim();
}

function parseEmailList(raw: string | undefined, fallback: string[]): string[] {
  const source = raw && raw.trim() ? raw : fallback.join(',');
  return source
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

async function verifyGoogleIdToken(token: string): Promise<VerifiedGoogleClaims> {
  const clientId = getGoogleClientId();
  if (!clientId) {
    throw new HttpError(500, 'GOOGLE_CLIENT_ID is not configured on the server.');
  }
  try {
    const { payload } = await jwtVerify(token, GOOGLE_JWKS, {
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      audience: clientId,
    });
    if (payload.email_verified !== true || typeof payload.email !== 'string' || !payload.sub) {
      throw new HttpError(401, 'A verified Google email address is required.');
    }
    return {
      uid: String(payload.sub),
      email: payload.email.trim().toLowerCase(),
      name: typeof payload.name === 'string' ? payload.name.trim() : '',
      picture: typeof payload.picture === 'string' ? payload.picture.trim() : '',
    };
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(401, 'Invalid or expired Google sign-in token. Please sign in again.');
  }
}

export async function authenticateRequest(req: IncomingMessage): Promise<AuthUser> {
  const header = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  if (!header.startsWith('Bearer ')) {
    throw new HttpError(401, 'Missing Bearer authorization header.');
  }
  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    throw new HttpError(401, 'Empty authentication token.');
  }

  const claims = await verifyGoogleIdToken(token);
  const adminEmail = (process.env.ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL).trim().toLowerCase();
  const allowedViewers = parseEmailList(process.env.ALLOWED_VIEWER_EMAILS, DEFAULT_VIEWER_EMAILS);
  const isBootstrapAdmin = claims.email === adminEmail;
  const isAllowedViewer = allowedViewers.includes(claims.email);

  const sql = getSql();
  const existingRows = await sql`
    SELECT uid, email, display_name, title, role, active, photo_url, created_at, updated_at
    FROM users
    WHERE uid = ${claims.uid} OR LOWER(email) = ${claims.email}
    LIMIT 1
  `;

  if (existingRows.length > 0) {
    const row = existingRows[0];
    if (!row.active && !isBootstrapAdmin) {
      throw new HttpError(403, 'Account is suspended. Contact the CEO / Director.');
    }
    const role: UserRole = isBootstrapAdmin ? 'admin' : (row.role as UserRole);
    const uid = String(row.uid);
    return {
      id: uid,
      uid,
      email: String(row.email),
      displayName: String(row.display_name),
      title: String(row.title || ''),
      role,
      active: isBootstrapAdmin ? true : Boolean(row.active),
      photoURL: String(row.photo_url || claims.picture || ''),
      createdAt: new Date(String(row.created_at)).toISOString(),
      updatedAt: new Date(String(row.updated_at)).toISOString(),
    };
  }

  if (!isBootstrapAdmin && !isAllowedViewer) {
    throw new HttpError(
      403,
      `Access restricted: ${claims.email} is not an authorized Brandex workspace account.`
    );
  }

  const role: UserRole = isBootstrapAdmin ? 'admin' : 'viewer';
  const displayName = isBootstrapAdmin
    ? 'EHTASHAM UD DIN SIDDIQUI'
    : claims.name || claims.email.split('@')[0] || 'Brandex Viewer';
  const title = isBootstrapAdmin
    ? 'Advocate (IP Attorney) · CEO / Director'
    : 'Viewer Account';

  const inserted = await sql`
    INSERT INTO users (uid, email, display_name, title, role, active, photo_url)
    VALUES (${claims.uid}, ${claims.email}, ${displayName}, ${title}, ${role}, TRUE, ${claims.picture})
    ON CONFLICT (email) DO UPDATE SET
      display_name = CASE WHEN users.role = 'admin' THEN users.display_name ELSE EXCLUDED.display_name END,
      photo_url = CASE WHEN EXCLUDED.photo_url <> '' THEN EXCLUDED.photo_url ELSE users.photo_url END,
      updated_at = NOW()
    RETURNING uid, email, display_name, title, role, active, photo_url, created_at, updated_at
  `;

  const row = inserted[0];
  const uid = String(row.uid);
  return {
    id: uid,
    uid,
    email: String(row.email),
    displayName: String(row.display_name),
    title: String(row.title || ''),
    role: row.role as UserRole,
    active: Boolean(row.active),
    photoURL: String(row.photo_url || ''),
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

export function requireRole(user: AuthUser, allowed: UserRole[]): void {
  if (!user.active || !allowed.includes(user.role)) {
    throw new HttpError(403, 'Insufficient permissions for this action.');
  }
}
