import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { UserRole } from '../src/types/cms';
import { getSql } from './db';
import { HttpError, type AuthUser, type Env } from './env';

const GOOGLE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/oauth2/v3/certs')
);

const FIREBASE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/robot/v1/metadata/jwk/securetoken@system.gserviceaccount.com')
);

interface VerifiedClaims {
  uid: string;
  email: string;
  name: string;
  picture: string;
}

async function verifyBearerToken(token: string, env: Env): Promise<VerifiedClaims> {
  // Primary: standard Google OIDC ID token (for Neon + Cloudflare Workers standalone auth)
  if (env.GOOGLE_CLIENT_ID) {
    try {
      const { payload } = await jwtVerify(token, GOOGLE_JWKS, {
        issuer: ['https://accounts.google.com', 'accounts.google.com'],
        audience: env.GOOGLE_CLIENT_ID,
      });
      if (payload.email_verified !== true || typeof payload.email !== 'string' || !payload.sub) {
        throw new HttpError(401, 'Verified Google email required.');
      }
      return {
        uid: String(payload.sub),
        email: payload.email.toLowerCase(),
        name: typeof payload.name === 'string' ? payload.name : '',
        picture: typeof payload.picture === 'string' ? payload.picture : '',
      };
    } catch {
      // Fall through to optional Firebase token check during dual-run transition
    }
  }

  // Optional dual-run bridge: verifies Firebase Auth ID tokens during migration cutover
  if (env.FIREBASE_PROJECT_ID) {
    const { payload } = await jwtVerify(token, FIREBASE_JWKS, {
      issuer: `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`,
      audience: env.FIREBASE_PROJECT_ID,
    });
    if (payload.email_verified !== true || typeof payload.email !== 'string' || !payload.sub) {
      throw new HttpError(401, 'Verified email required.');
    }
    return {
      uid: String(payload.sub),
      email: payload.email.toLowerCase(),
      name: typeof payload.name === 'string' ? payload.name : '',
      picture: typeof payload.picture === 'string' ? payload.picture : '',
    };
  }

  throw new HttpError(401, 'Invalid or expired authentication token.');
}

function parseEmailList(raw?: string): string[] {
  return (raw || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export async function authenticateRequest(request: Request, env: Env): Promise<AuthUser> {
  const authHeader = request.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    throw new HttpError(401, 'Missing Bearer authorization header.');
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    throw new HttpError(401, 'Empty authentication token.');
  }

  const claims = await verifyBearerToken(token, env);
  const adminEmail = (env.ADMIN_EMAIL || 'net2outlawzz@gmail.com').trim().toLowerCase();
  const allowedViewers = parseEmailList(env.ALLOWED_VIEWER_EMAILS);
  const isBootstrapAdmin = claims.email === adminEmail;
  const isAllowedViewer = allowedViewers.includes(claims.email);

  const sql = getSql(env);
  const existingRows = await sql`
    SELECT uid, email, display_name, title, role, active, photo_url, created_at, updated_at
    FROM users
    WHERE uid = ${claims.uid} OR LOWER(email) = ${claims.email}
    LIMIT 1
  `;

  if (existingRows.length > 0) {
    const row = existingRows[0];
    if (!row.active && !isBootstrapAdmin) {
      throw new HttpError(403, 'Account is suspended.');
    }
    const role: UserRole = isBootstrapAdmin ? 'admin' : (row.role as UserRole);
    return {
      uid: String(row.uid),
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
      display_name = EXCLUDED.display_name,
      photo_url = CASE WHEN EXCLUDED.photo_url <> '' THEN EXCLUDED.photo_url ELSE users.photo_url END,
      updated_at = NOW()
    RETURNING uid, email, display_name, title, role, active, photo_url, created_at, updated_at
  `;

  const row = inserted[0];
  return {
    uid: String(row.uid),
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
