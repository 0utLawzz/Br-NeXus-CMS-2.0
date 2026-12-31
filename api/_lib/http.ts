import type { IncomingMessage, ServerResponse } from 'node:http';
import type { UserRole } from '../../src/types/cms.js';

export interface AuthUser {
  id: string;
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

const DEFAULT_ALLOWED_ORIGINS = [
  'https://br-nexus-cms.vercel.app',
  'https://br-nexus.ai.studio',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
];

export function getCorsHeaders(req: IncomingMessage): Record<string, string> {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const extra = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  const allowed = new Set([...DEFAULT_ALLOWED_ORIGINS, ...extra]);

  if (origin && allowed.has(origin)) {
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

export function applyHeaders(res: ServerResponse, headers: Record<string, string>): void {
  for (const [k, v] of Object.entries(headers)) {
    res.setHeader(k, v);
  }
}

export function sendJson(
  res: ServerResponse,
  data: unknown,
  status: number,
  corsHeaders: Record<string, string>
): void {
  const body = JSON.stringify(data);
  res.statusCode = status;
  applyHeaders(res, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...corsHeaders,
  });
  res.end(body);
}

export function sendError(
  res: ServerResponse,
  err: unknown,
  corsHeaders: Record<string, string>
): void {
  if (err instanceof HttpError) {
    sendJson(res, { error: err.message }, err.status, corsHeaders);
    return;
  }
  const pgCode = (err as { code?: string } | null)?.code;
  if (pgCode === '23505') {
    sendJson(
      res,
      { error: 'Duplicate record rejected: reference, code, journal entry, or receipt already exists.' },
      409,
      corsHeaders
    );
    return;
  }
  if (pgCode === '23503') {
    sendJson(
      res,
      { error: 'Referenced parent record was not found or cannot be deleted.' },
      400,
      corsHeaders
    );
    return;
  }
  if (pgCode === '23514') {
    sendJson(
      res,
      { error: 'Business rule or payment gate constraint rejected this change.' },
      422,
      corsHeaders
    );
    return;
  }
  console.error('Vercel API error:', err instanceof Error ? err.message : String(err));
  sendJson(res, { error: 'Internal server error.' }, 500, corsHeaders);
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

export async function readRawBody(req: IncomingMessage, maxBytes = 5 * 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new HttpError(413, 'Request payload exceeds the maximum allowed upload size (4 MB).'));
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', (err) => reject(err));
  });
}

export async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const raw = await readRawBody(req, 1024 * 1024);
  if (raw.length === 0) return {};
  try {
    const parsed = JSON.parse(raw.toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new HttpError(400, 'Request body must be a JSON object.');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, 'Invalid JSON payload.');
  }
}

export async function readMultipartForm(
  req: IncomingMessage,
  maxBytes = 5 * 1024 * 1024
): Promise<FormData> {
  const contentType = typeof req.headers['content-type'] === 'string' ? req.headers['content-type'] : '';
  if (!contentType.toLowerCase().includes('multipart/form-data')) {
    throw new HttpError(400, 'Expected multipart/form-data upload.');
  }
  const raw = await readRawBody(req, maxBytes);
  const webReq = new Request('http://localhost/upload', {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body: new Uint8Array(raw),
  });
  return webReq.formData();
}
