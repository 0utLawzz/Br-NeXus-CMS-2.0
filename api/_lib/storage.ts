import crypto from 'node:crypto';
import type { PoolClient } from '@neondatabase/serverless';
import { HttpError } from './http.js';

export interface ObjectStorageConfig {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export function getObjectStorageConfig(): ObjectStorageConfig | null {
  const endpoint = (
    process.env.OBJECT_STORAGE_ENDPOINT ||
    process.env.NEON_STORAGE_ENDPOINT ||
    process.env.S3_ENDPOINT ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');
  const bucket = (
    process.env.OBJECT_STORAGE_BUCKET ||
    process.env.NEON_STORAGE_BUCKET ||
    process.env.S3_BUCKET ||
    ''
  ).trim();
  const accessKeyId = (
    process.env.OBJECT_STORAGE_ACCESS_KEY_ID ||
    process.env.NEON_STORAGE_ACCESS_KEY_ID ||
    process.env.S3_ACCESS_KEY_ID ||
    process.env.AWS_ACCESS_KEY_ID ||
    ''
  ).trim();
  const secretAccessKey = (
    process.env.OBJECT_STORAGE_SECRET_ACCESS_KEY ||
    process.env.NEON_STORAGE_SECRET_ACCESS_KEY ||
    process.env.S3_SECRET_ACCESS_KEY ||
    process.env.AWS_SECRET_ACCESS_KEY ||
    ''
  ).trim();
  const region = (
    process.env.OBJECT_STORAGE_REGION ||
    process.env.NEON_STORAGE_REGION ||
    process.env.S3_REGION ||
    process.env.AWS_REGION ||
    'auto'
  ).trim();

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    return null;
  }

  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  } catch {
    return null;
  }

  return { endpoint, bucket, region, accessKeyId, secretAccessKey };
}

export function isObjectStorageConfigured(): boolean {
  return getObjectStorageConfig() !== null;
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmac(key: Buffer | string, msg: string): Buffer {
  return crypto.createHmac('sha256', key).update(msg, 'utf8').digest();
}

function encodeS3Path(key: string): string {
  return key
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function signS3Request(params: {
  cfg: ObjectStorageConfig;
  method: 'PUT' | 'GET' | 'DELETE';
  objectKey: string;
  payloadHash: string;
  extraHeaders?: Record<string, string>;
}): { url: string; headers: Record<string, string> } {
  const { cfg, method, objectKey, payloadHash, extraHeaders = {} } = params;
  const endpointUrl = new URL(cfg.endpoint);
  const pathPrefix = endpointUrl.pathname.replace(/\/+$/, '');
  const canonicalUri = `${pathPrefix}/${encodeURIComponent(cfg.bucket)}/${encodeS3Path(objectKey)}`;
  const url = `${endpointUrl.origin}${canonicalUri}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);

  const allHeaders: Record<string, string> = {
    host: endpointUrl.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  for (const [k, v] of Object.entries(extraHeaders)) {
    allHeaders[k.toLowerCase()] = v.trim();
  }

  const sortedKeys = Object.keys(allHeaders).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${allHeaders[k]}\n`).join('');
  const signedHeaders = sortedKeys.join(';');

  const canonicalRequest = [
    method,
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmac(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, cfg.region);
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const authorization = `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const outHeaders: Record<string, string> = {
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: authorization,
  };
  for (const [k, v] of Object.entries(extraHeaders)) {
    outHeaders[k] = v;
  }

  return { url, headers: outHeaders };
}

export async function putPrivateObject(params: {
  objectKey: string;
  body: Buffer;
  contentType: string;
  contentDisposition: string;
}): Promise<{ sha256: string }> {
  const cfg = getObjectStorageConfig();
  if (!cfg) {
    throw new HttpError(
      503,
      'Private object storage is not configured on this deployment. Attach a Google Drive / cloud URL instead, or configure OBJECT_STORAGE_* environment variables in Vercel.'
    );
  }
  const digest = sha256Hex(params.body);
  const { url, headers } = signS3Request({
    cfg,
    method: 'PUT',
    objectKey: params.objectKey,
    payloadHash: digest,
    extraHeaders: {
      'Content-Type': params.contentType,
      'Content-Disposition': params.contentDisposition,
      'Content-Length': String(params.body.length),
    },
  });

  const res = await fetch(url, {
    method: 'PUT',
    headers,
    body: new Uint8Array(params.body),
  });
  if (!res.ok) {
    throw new HttpError(502, `Private object storage upload failed (${res.status}).`);
  }
  return { sha256: digest };
}

export async function getPrivateObject(objectKey: string): Promise<{ body: Buffer; contentType: string }> {
  const cfg = getObjectStorageConfig();
  if (!cfg) {
    throw new HttpError(503, 'Private object storage is not configured on this deployment.');
  }
  const { url, headers } = signS3Request({
    cfg,
    method: 'GET',
    objectKey,
    payloadHash: 'UNSIGNED-PAYLOAD',
  });
  const res = await fetch(url, { method: 'GET', headers });
  if (res.status === 404) {
    throw new HttpError(404, 'Stored document object was not found.');
  }
  if (!res.ok) {
    throw new HttpError(502, `Private object storage read failed (${res.status}).`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  return {
    body: buf,
    contentType: res.headers.get('content-type') || 'application/octet-stream',
  };
}

export async function deletePrivateObject(objectKey: string): Promise<void> {
  const cfg = getObjectStorageConfig();
  if (!cfg) return;
  const { url, headers } = signS3Request({
    cfg,
    method: 'DELETE',
    objectKey,
    payloadHash: 'UNSIGNED-PAYLOAD',
  });
  await fetch(url, { method: 'DELETE', headers }).catch(() => {});
}

let cachedStorageBackendValue: string | null = null;

/**
 * Resolves the database check-constraint label for private object storage rows.
 * Allows seamless compatibility with existing Neon schemas without altering tables.
 */
export async function resolvePrivateStorageDbLabel(client: PoolClient): Promise<string> {
  if (cachedStorageBackendValue) return cachedStorageBackendValue;
  const forced = (process.env.DOCUMENT_STORAGE_BACKEND_VALUE || '').trim();
  if (forced) {
    cachedStorageBackendValue = forced;
    return forced;
  }
  try {
    const res = await client.query(
      `SELECT pg_get_constraintdef(c.oid) AS def
       FROM pg_constraint c
       JOIN pg_class t ON c.conrelid = t.oid
       WHERE t.relname = 'documents' AND c.conname = 'documents_storage_backend_check'
       LIMIT 1`
    );
    const def = String(res.rows[0]?.def || '');
    if (def.includes("'object'")) {
      cachedStorageBackendValue = 'object';
    } else if (def.includes("'s3'")) {
      cachedStorageBackendValue = 's3';
    } else if (def.includes("'neon'")) {
      cachedStorageBackendValue = 'neon';
    } else {
      cachedStorageBackendValue = 'r2';
    }
  } catch {
    cachedStorageBackendValue = 'r2';
  }
  return cachedStorageBackendValue;
}
