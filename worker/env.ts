import type { UserRole } from '../src/types/cms';

export interface R2PutOptions {
  httpMetadata?: {
    contentType?: string;
    contentDisposition?: string;
  };
  customMetadata?: Record<string, string>;
}

export interface R2ObjectBody {
  body: ReadableStream<Uint8Array>;
  size: number;
  etag: string;
  httpMetadata?: {
    contentType?: string;
    contentDisposition?: string;
  };
  writeHttpMetadata(headers: Headers): void;
}

export interface R2Bucket {
  put(key: string, value: ArrayBuffer | ReadableStream<Uint8Array> | Uint8Array | string, options?: R2PutOptions): Promise<unknown>;
  get(key: string): Promise<R2ObjectBody | null>;
  delete(key: string): Promise<void>;
}

export interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  DATABASE_URL: string;
  GOOGLE_CLIENT_ID: string;
  FIREBASE_PROJECT_ID?: string;
  ADMIN_EMAIL: string;
  ALLOWED_VIEWER_EMAILS: string;
  ALLOWED_ORIGINS?: string;
  DOCS_BUCKET: R2Bucket;
  ASSETS?: AssetsBinding;
}

export interface AuthUser {
  uid: string;
  email: string;
  displayName: string;
  title: string;
  role: UserRole;
  active: boolean;
  photoURL: string;
  createdAt: string;
  updatedAt: string;
}

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function getCorsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  if (origin && allowed.includes(origin)) {
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, Idempotency-Key',
      'Vary': 'Origin',
    };
  }
  return { Vary: 'Origin' };
}

export function jsonResponse(
  data: unknown,
  status: number,
  corsHeaders: Record<string, string>
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...corsHeaders,
    },
  });
}

export function errorResponse(
  err: unknown,
  corsHeaders: Record<string, string>
): Response {
  if (err instanceof HttpError) {
    return jsonResponse({ error: err.message }, err.status, corsHeaders);
  }
  const pgCode = (err as { code?: string } | null)?.code;
  if (pgCode === '23505') {
    return jsonResponse(
      { error: 'Duplicate record rejected: reference, code, or receipt already exists.' },
      409,
      corsHeaders
    );
  }
  if (pgCode === '23503') {
    return jsonResponse(
      { error: 'Referenced parent record was not found or cannot be deleted.' },
      400,
      corsHeaders
    );
  }
  if (pgCode === '23514') {
    return jsonResponse(
      { error: 'Business rule or payment gate constraint rejected this change.' },
      422,
      corsHeaders
    );
  }
  console.error('Worker API error:', err instanceof Error ? err.message : String(err));
  return jsonResponse({ error: 'Internal server error.' }, 500, corsHeaders);
}

export function parsePagination(url: URL, defaultLimit = 50, maxLimit = 200) {
  const rawPage = Number(url.searchParams.get('page') || '1');
  const rawLimit = Number(url.searchParams.get('limit') || String(defaultLimit));
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.min(maxLimit, Math.floor(rawLimit))
      : defaultLimit;
  const offset = (page - 1) * limit;
  return { page, limit, offset };
}
