import type { IncomingMessage, ServerResponse } from 'node:http';
import crypto from 'node:crypto';
import type { PoolClient } from '@neondatabase/serverless';
import type { CaseStage, UserRole } from '../src/types/cms.js';
import { authenticateRequest, getGoogleClientId, requireRole } from './_lib/auth.js';
import { getSql, withTransaction } from './_lib/db.js';
import {
  HttpError,
  getCorsHeaders,
  parsePagination,
  readJsonBody,
  readMultipartForm,
  sendError,
  sendJson,
  type AuthUser,
} from './_lib/http.js';
import {
  ALLOWED_UPLOAD_MIME_TYPES,
  MAX_UPLOAD_BYTES,
  asNonNegNumber,
  asNullableDate,
  asNullableNonNegNumber,
  assertStageTransitionAllowed,
  resolveStageSubStage,
  dateStr,
  extractDriveFolderId,
  findExactTmClassMatch,
  formatCaseSeriesRef,
  generateId,
  isSafeHttpUrl,
  isValidId,
  mapAuditRow,
  mapCasePlanRow,
  mapCaseRow,
  mapClientPaymentRow,
  mapClientRow,
  mapDocumentRow,
  mapJournalRow,
  mapLedgerRow,
  mapNotificationRow,
  mapOppositionRow,
  mapSavedViewRow,
  mapSettingsRow,
  mapUserRow,
  normalizeCaseSeries,
  normalizeServiceGroup,
  normalizeTmDigits,
  safeExtFromMime,
  sanitizeCustomRates,
  sanitizeFileName,
} from './_lib/mappers.js';
import {
  deletePrivateObject,
  getPrivateObject,
  isObjectStorageConfigured,
  putPrivateObject,
  resolvePrivateStorageDbLabel,
} from './_lib/storage.js';

// Disable Vercel's default body parser so JSON & multipart FormData share raw stream handling.
export const config = {
  api: {
    bodyParser: false,
  },
};

const ALL_STAFF: UserRole[] = ['admin', 'manager', 'associate', 'finance', 'viewer'];
const EDITORS: UserRole[] = ['admin', 'manager', 'associate'];
const FINANCE: UserRole[] = ['admin', 'manager', 'finance'];
const MANAGERS: UserRole[] = ['admin', 'manager'];

const CORRECTION_COLUMN_ALLOWLIST: Record<string, string> = {
  tmNumber: 'tm_number',
  markName: 'mark_name',
  markType: 'mark_type',
  niceClass: 'nice_class',
  city: 'city',
  filingDate: 'filing_date',
  statutoryDeadline: 'statutory_deadline',
  internalDeadline: 'internal_deadline',
  journalNumber: 'journal_number',
  notes: 'notes',
};

const ALLOWED_OPPOSITION_STATUSES = new Set([
  'active',
  'response_filed',
  'evidence_stage',
  'extension_requested',
  'hearing_scheduled',
  'dismissed',
  'sustained',
  'settled',
]);

async function writeAudit(
  client: PoolClient,
  user: AuthUser,
  entry: {
    caseId?: string | null;
    caseRef?: string;
    module: string;
    action: string;
    summary: string;
    fieldChanged?: string;
    previousValue?: string;
    newValue?: string;
    correctionReason?: string;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO audit_logs (
      id, case_id, case_ref, module, action, summary,
      field_changed, previous_value, new_value, correction_reason,
      actor_uid, actor_name, actor_email
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      generateId('AUD'),
      entry.caseId || null,
      entry.caseRef || '',
      entry.module,
      entry.action,
      entry.summary.slice(0, 600),
      entry.fieldChanged || '',
      (entry.previousValue || '').slice(0, 500),
      (entry.newValue || '').slice(0, 500),
      (entry.correctionReason || '').slice(0, 600),
      user.uid,
      user.displayName,
      user.email,
    ]
  );
}

async function ensureUniqueTmNumber(client: PoolClient, tmNumber: string, excludeCaseId: string | null = null) {
  const digits = normalizeTmDigits(tmNumber);
  if (digits.length < 4) return;
  // Same normalized number shares one transaction-scoped lock, including corrections.
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [digits]);
  const existing = await client.query(
    "SELECT case_ref, tm_number FROM cases WHERE regexp_replace(tm_number, '\\D', '', 'g') = $1 AND ($2::text IS NULL OR id <> $2) LIMIT 1",
    [digits, excludeCaseId]
  );
  if (existing.rows.length > 0) {
    throw new HttpError(409, `TM/CPR number matches existing case ${existing.rows[0].case_ref} (${existing.rows[0].tm_number}).`);
  }
}

async function recomputeAndSyncCaseFinancials(
  client: PoolClient,
  caseId: string,
  actorName: string
) {
  const caseRes = await client.query('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
  if (caseRes.rows.length === 0) throw new HttpError(404, 'Case not found.');
  const prev = caseRes.rows[0];

  const ledgerRes = await client.query(
    `SELECT category, entry_kind, COALESCE(SUM(amount), 0) AS total
     FROM ledger_entries
     WHERE case_id = $1 AND ledger_type = 'client' AND status <> 'void'
       AND (entry_kind <> 'receipt' OR status = 'cleared')
     GROUP BY category, entry_kind`,
    [caseId]
  );

  const sum = (cat: string, kind: string) => {
    const row = ledgerRes.rows.find((r) => r.category === cat && r.entry_kind === kind);
    return row ? Number(row.total) : 0;
  };

  const calc = (cat: string, fallbackFee: number) => {
    const requested = sum(cat, 'request');
    const fee = requested > 0 ? requested : fallbackFee;
    const paid = sum(cat, 'receipt');
    const cleared = prev.financials_verified !== false && (fee > 0 ? paid >= fee : paid > 0);
    return { fee, paid, cleared };
  };

  const s1 = calc('S1', Number(prev.s1_fee || 0));
  const s2 = calc('S2', Number(prev.s2_fee || 0));
  const s3 = calc('S3', Number(prev.s3_fee || 0));
  const s4 = calc('S4', Number(prev.s4_fee || 0));
  const del = calc('DELIVERY', Number(prev.delivery_fee || 0));

  const updated = await client.query(
    `UPDATE cases SET
      s1_fee = $2, s1_paid = $3, s1_cleared = $4,
      s2_fee = $5, s2_paid = $6, s2_cleared = $7,
      s3_fee = $8, s3_paid = $9, s3_cleared = $10,
      s4_fee = $11, s4_paid = $12, s4_cleared = $13,
      delivery_fee = $14, delivery_paid = $15, delivery_cleared = $16,
      updated_by = $17, updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [
      caseId,
      s1.fee, s1.paid, s1.cleared,
      s2.fee, s2.paid, s2.cleared,
      s3.fee, s3.paid, s3.cleared,
      s4.fee, s4.paid, s4.cleared,
      del.fee, del.paid, del.cleared,
      actorName,
    ]
  );

  return updated.rows[0];
}

function resolveRequestUrl(req: IncomingMessage): { url: URL; path: string } {
  const host = typeof req.headers.host === 'string' ? req.headers.host : 'br-nexus-cms.vercel.app';
  const rawUrl = req.url || '/api';
  const url = new URL(rawUrl, `https://${host}`);
  const rewritePath = url.searchParams.get('__path');
  let pathname = url.pathname;
  if (rewritePath !== null) {
    pathname = `/api/${rewritePath.replace(/^\/+/, '')}`;
    url.searchParams.delete('__path');
  }
  const normalized = pathname.replace(/\/+$/, '') || '/api';
  return { url, path: normalized };
}

function findBestMatchInRows(
  entry: { tmNumber: string; markName: string; niceClass: string; applicantName: string },
  rows: Record<string, unknown>[]
): { matchedCase: Record<string, unknown> | null; confidence: number } {
  return findExactTmClassMatch({ tmNumber: entry.tmNumber, niceClass: entry.niceClass }, rows);
}

async function computeNextSeriesRef(
  client: PoolClient,
  series: 'A' | 'N' | 'X',
  year: number
): Promise<string> {
  const prefix = `${series}-${year}-`;
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 17))', [prefix]);
  const res = await client.query(
    `SELECT case_ref FROM cases WHERE case_ref LIKE $1`,
    [`${prefix}%`]
  );
  let maxSeq = 0;
  for (const row of res.rows) {
    const ref = String(row.case_ref || '');
    const tail = ref.slice(prefix.length);
    if (/^\d+$/.test(tail)) {
      const n = Number(tail);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return formatCaseSeriesRef(series, year, maxSeq + 1);
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const cors = getCorsHeaders(req);
  const method = (req.method || 'GET').toUpperCase();
  const { url, path } = resolveRequestUrl(req);

  if (method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(cors)) res.setHeader(k, v);
    res.end();
    return;
  }

  try {
    // Public health check (no secrets)
    if (path === '/api/health' && method === 'GET') {
      let dbConnected = false;
      let schemaReady = false;
      try {
        const sql = getSql();
        const result = await sql`
          SELECT COUNT(*)::int = 12 AS ready
          FROM information_schema.tables
          WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
            AND table_name IN ('users','clients','cases','case_plans','ledger_entries',
              'documents','journals','oppositions','notifications','saved_views',
              'system_settings','audit_logs')
        `;
        dbConnected = true;
        schemaReady = result[0]?.ready === true;
      } catch {
        console.error('Nexus health check: database unavailable.');
      }
      const ready = dbConnected && schemaReady;
      sendJson(
        res,
        {
          ok: ready,
          runtime: 'vercel-serverless',
          db: 'neon-postgres',
          dbConnected,
          schemaReady,
          storageConfigured: isObjectStorageConfigured(),
          googleAuthConfigured: Boolean(getGoogleClientId()),
        },
        ready ? 200 : 503,
        cors
      );
      return;
    }

    // Public auth client config (Google Client ID is public by design)
    if (path === '/api/auth/config' && method === 'GET') {
      sendJson(
        res,
        {
          googleClientId: getGoogleClientId(),
          storageConfigured: isObjectStorageConfigured(),
          maxUploadBytes: MAX_UPLOAD_BYTES,
        },
        200,
        cors
      );
      return;
    }

    // Authenticate all remaining API endpoints
    const user = await authenticateRequest(req);
    requireRole(user, ALL_STAFF);
    const sql = getSql();

    // ---- Current User Profile ----
    if (path === '/api/me' && method === 'GET') {
      sendJson(res, user, 200, cors);
      return;
    }

    // ---- Dashboard Aggregations (zero row caps) ----
    if (path === '/api/dashboard/summary' && method === 'GET') {
      const [stageRows, kpiRows, deadlineRows] = await Promise.all([
        sql`SELECT stage, COUNT(*)::int AS count FROM cases GROUP BY stage`,
        sql`
          SELECT
            (SELECT COUNT(*)::int FROM cases) AS total_cases,
            (SELECT COUNT(*)::int FROM cases WHERE stage NOT IN ('completed', 'stopped')) AS active_cases,
            (SELECT COUNT(*)::int FROM cases WHERE stage = 'completed') AS completed_cases,
            (SELECT COUNT(*)::int FROM cases WHERE
              (stage NOT IN ('completed', 'stopped') AND financials_verified = FALSE) OR
              (stage = 'stage_1' AND NOT s1_cleared) OR
              (stage = 'stage_2' AND NOT s2_cleared) OR
              (stage = 'stage_3' AND NOT s3_cleared) OR
              (stage = 'stage_4' AND (NOT s4_cleared OR NOT delivery_cleared))
            ) AS blocked_cases,
            (SELECT COALESCE(SUM(amount), 0) FROM ledger_entries
              WHERE ledger_type = 'client' AND entry_kind = 'receipt' AND status = 'cleared') AS client_paid,
            (SELECT COALESCE(SUM(GREATEST(0,
              (s1_fee + s2_fee + s3_fee + s4_fee + delivery_fee) -
              (s1_paid + s2_paid + s3_paid + s4_paid + delivery_paid)
            )), 0) FROM cases WHERE stage <> 'stopped' AND financials_verified = TRUE) AS client_outstanding,
            (SELECT COUNT(*)::int FROM cases WHERE financials_verified = FALSE) AS unreconciled_cases,
            (SELECT COUNT(*)::int FROM oppositions
              WHERE status NOT IN ('dismissed', 'sustained', 'settled')) AS active_oppositions,
            (SELECT COUNT(*)::int FROM journals WHERE match_status = 'suggested') AS suggested_matches
        `,
        sql`
          SELECT id, case_ref, mark_name, 'Statutory' AS kind, statutory_deadline AS deadline_date
          FROM cases
          WHERE stage NOT IN ('completed', 'stopped') AND statutory_deadline IS NOT NULL
          UNION ALL
          SELECT id, case_ref, mark_name, 'Internal' AS kind, internal_deadline AS deadline_date
          FROM cases
          WHERE stage NOT IN ('completed', 'stopped') AND internal_deadline IS NOT NULL
          ORDER BY deadline_date ASC
          LIMIT 10
        `,
      ]);

      const kpi = kpiRows[0] || {};
      sendJson(
        res,
        {
          totalCases: Number(kpi.total_cases || 0),
          activeCases: Number(kpi.active_cases || 0),
          completedCases: Number(kpi.completed_cases || 0),
          blockedCases: Number(kpi.blocked_cases || 0),
          clientPaid: Number(kpi.client_paid || 0),
          clientOutstanding: Number(kpi.client_outstanding || 0),
          unreconciledCases: Number(kpi.unreconciled_cases || 0),
          activeOppositions: Number(kpi.active_oppositions || 0),
          suggestedMatches: Number(kpi.suggested_matches || 0),
          stageCounts: stageRows.map((r) => ({ stage: String(r.stage), count: Number(r.count) })),
          upcomingDeadlines: deadlineRows.map((r) => ({
            caseId: String(r.id),
            caseRef: String(r.case_ref),
            markName: String(r.mark_name),
            kind: String(r.kind),
            date: dateStr(r.deadline_date),
          })),
        },
        200,
        cors
      );
      return;
    }

    // ---- CLIENTS (Paginated & Unique client_code) ----
    if (path === '/api/clients' && method === 'GET') {
      const { page, limit, offset } = parsePagination(url, 50, 200);
      const search = (url.searchParams.get('search') || '').trim();
      const pattern = `%${search}%`;
      const [countRows, rows] = await Promise.all([
        search
          ? sql`SELECT COUNT(*)::int AS total FROM clients
                WHERE name ILIKE ${pattern} OR company_name ILIKE ${pattern} OR client_code ILIKE ${pattern} OR city ILIKE ${pattern}`
          : sql`SELECT COUNT(*)::int AS total FROM clients`,
        search
          ? sql`SELECT * FROM clients
                WHERE name ILIKE ${pattern} OR company_name ILIKE ${pattern} OR client_code ILIKE ${pattern} OR city ILIKE ${pattern}
                ORDER BY LOWER(name) ASC, id ASC LIMIT ${limit} OFFSET ${offset}`
          : sql`SELECT * FROM clients ORDER BY LOWER(name) ASC, id ASC LIMIT ${limit} OFFSET ${offset}`,
      ]);
      const total = Number(countRows[0]?.total || 0);
      sendJson(
        res,
        { items: rows.map(mapClientRow), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
        200,
        cors
      );
      return;
    }

    if (path === '/api/clients' && method === 'POST') {
      requireRole(user, EDITORS);
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      const clientCode = String(body.clientCode || '').trim().replace(/[^a-zA-Z0-9_-]/g, '-').toUpperCase();
      if (name.length < 2) throw new HttpError(400, 'Client name is required (min 2 chars).');
      if (!/^[A-Za-z0-9_-]{2,40}$/.test(clientCode)) {
        throw new HttpError(400, 'Client code must be 2–40 letters, digits, hyphens, or underscores.');
      }
      const id = generateId('CLI');
      const driveFolderId = extractDriveFolderId(body.driveFolderId);
      const customServiceRates = sanitizeCustomRates(body.customServiceRates);
      const created = await withTransaction(async (client) => {
        const resRow = await client.query(
          `INSERT INTO clients (
            id, client_code, name, company_name, email, phone, city, country, address,
            drive_folder_id, default_s1_fee, default_s2_fee, default_s3_fee, default_s4_fee,
            default_delivery_fee, custom_service_rates, notes, owner_id
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17,$18)
          RETURNING *`,
          [
            id,
            clientCode,
            name.slice(0, 160),
            String(body.companyName || '').trim().slice(0, 180),
            String(body.email || '').trim().slice(0, 200),
            String(body.phone || '').trim().slice(0, 60),
            String(body.city || '').trim().slice(0, 100),
            String(body.country || '').trim().slice(0, 100),
            String(body.address || '').trim().slice(0, 400),
            driveFolderId,
            asNullableNonNegNumber(body.defaultS1Fee),
            asNullableNonNegNumber(body.defaultS2Fee),
            asNullableNonNegNumber(body.defaultS3Fee),
            asNullableNonNegNumber(body.defaultS4Fee),
            asNullableNonNegNumber(body.defaultDeliveryFee),
            JSON.stringify(customServiceRates),
            String(body.notes || '').trim().slice(0, 1000),
            user.uid,
          ]
        );
        await writeAudit(client, user, {
          module: 'clients',
          action: 'CLIENT_CREATED',
          summary: `Created client ${clientCode} (${name}).`,
        });
        return resRow.rows[0];
      });
      sendJson(res, mapClientRow(created), 201, cors);
      return;
    }

    const clientPatchMatch = path.match(/^\/api\/clients\/([A-Za-z0-9_-]+)$/);
    if (clientPatchMatch && method === 'PATCH') {
      requireRole(user, EDITORS);
      const clientId = clientPatchMatch[1];
      const body = await readJsonBody(req);
      const updated = await withTransaction(async (client) => {
        const prevRes = await client.query('SELECT * FROM clients WHERE id = $1 FOR UPDATE', [clientId]);
        if (prevRes.rows.length === 0) throw new HttpError(404, 'Client not found.');
        const prev = prevRes.rows[0];
        const nextName = body.name !== undefined ? String(body.name).trim() : String(prev.name);
        if (nextName.length < 2) throw new HttpError(400, 'Client name is required.');
        const nextFolder =
          body.driveFolderId !== undefined
            ? extractDriveFolderId(body.driveFolderId)
            : String(prev.drive_folder_id || '');
        const nextRates =
          body.customServiceRates !== undefined
            ? sanitizeCustomRates(body.customServiceRates)
            : sanitizeCustomRates(prev.custom_service_rates);
        const resRow = await client.query(
          `UPDATE clients SET
            name = $2, company_name = $3, email = $4, phone = $5,
            city = $6, country = $7, address = $8, drive_folder_id = $9,
            default_s1_fee = $10, default_s2_fee = $11, default_s3_fee = $12,
            default_s4_fee = $13, default_delivery_fee = $14,
            custom_service_rates = $15::jsonb, notes = $16, updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [
            clientId,
            nextName.slice(0, 160),
            String(body.companyName ?? prev.company_name ?? '').trim().slice(0, 180),
            String(body.email ?? prev.email ?? '').trim().slice(0, 200),
            String(body.phone ?? prev.phone ?? '').trim().slice(0, 60),
            String(body.city ?? prev.city ?? '').trim().slice(0, 100),
            String(body.country ?? prev.country ?? '').trim().slice(0, 100),
            String(body.address ?? prev.address ?? '').trim().slice(0, 400),
            nextFolder,
            body.defaultS1Fee !== undefined ? asNullableNonNegNumber(body.defaultS1Fee) : prev.default_s1_fee,
            body.defaultS2Fee !== undefined ? asNullableNonNegNumber(body.defaultS2Fee) : prev.default_s2_fee,
            body.defaultS3Fee !== undefined ? asNullableNonNegNumber(body.defaultS3Fee) : prev.default_s3_fee,
            body.defaultS4Fee !== undefined ? asNullableNonNegNumber(body.defaultS4Fee) : prev.default_s4_fee,
            body.defaultDeliveryFee !== undefined ? asNullableNonNegNumber(body.defaultDeliveryFee) : prev.default_delivery_fee,
            JSON.stringify(nextRates),
            String(body.notes ?? prev.notes ?? '').trim().slice(0, 1000),
          ]
        );
        await writeAudit(client, user, {
          module: 'clients',
          action: 'CLIENT_UPDATED',
          summary: `Updated client ${prev.client_code} (${nextName}).`,
        });
        return resRow.rows[0];
      });
      sendJson(res, mapClientRow(updated), 200, cors);
      return;
    }

    // ---- CASES (Paginated, Targeted Filters, Transactional Gates) ----
    if (path === '/api/cases' && method === 'GET') {
      const { page, limit, offset } = parsePagination(url, 50, 200);
      const search = (url.searchParams.get('search') || '').trim();
      const stage = (url.searchParams.get('stage') || '').trim();
      const subStage = (url.searchParams.get('subStage') || '').trim();
      const clientId = (url.searchParams.get('clientId') || '').trim();
      const niceClass = (url.searchParams.get('niceClass') || '').trim();
      const city = (url.searchParams.get('city') || '').trim();
      const journalNumber = (url.searchParams.get('journalNumber') || '').trim();
      const paymentStatus = (url.searchParams.get('paymentStatus') || '').trim();
      const filingFrom = asNullableDate(url.searchParams.get('filingFrom'));
      const filingTo = asNullableDate(url.searchParams.get('filingTo'));

      const whereClauses: string[] = [];
      const params: unknown[] = [];
      const add = (val: unknown) => {
        params.push(val);
        return `$${params.length}`;
      };

      if (search) {
        const p = add(`%${search}%`);
        const digits = normalizeTmDigits(search);
        if (digits.length >= 3) {
          const pd = add(`%${digits}%`);
          whereClauses.push(
            `(mark_name ILIKE ${p} OR case_ref ILIKE ${p} OR tm_number ILIKE ${p} OR client_name ILIKE ${p} OR regexp_replace(tm_number, '\\D', '', 'g') LIKE ${pd})`
          );
        } else {
          whereClauses.push(`(mark_name ILIKE ${p} OR case_ref ILIKE ${p} OR tm_number ILIKE ${p} OR client_name ILIKE ${p})`);
        }
      }
      if (stage && stage !== 'all') whereClauses.push(`stage = ${add(stage)}`);
      if (subStage && subStage !== 'all') whereClauses.push(`sub_stage = ${add(subStage)}`);
      if (clientId && clientId !== 'all') whereClauses.push(`client_id = ${add(clientId)}`);
      if (niceClass) whereClauses.push(`nice_class = ${add(niceClass)}`);
      if (city) whereClauses.push(`city ILIKE ${add(`%${city}%`)}`);
      if (journalNumber) whereClauses.push(`journal_number = ${add(journalNumber)}`);
      if (filingFrom) whereClauses.push(`filing_date >= ${add(filingFrom)}`);
      if (filingTo) whereClauses.push(`filing_date <= ${add(filingTo)}`);

      if (paymentStatus === 'cleared') {
        whereClauses.push(`(financials_verified AND (stage = 'completed' OR (s1_cleared AND s2_cleared AND s3_cleared AND s4_cleared AND delivery_cleared)))`);
      } else if (paymentStatus === 'blocked') {
        whereClauses.push(`(
          (stage NOT IN ('completed', 'stopped') AND financials_verified = FALSE) OR
          (stage = 'stage_1' AND NOT s1_cleared) OR
          (stage = 'stage_2' AND NOT s2_cleared) OR
          (stage = 'stage_3' AND NOT s3_cleared) OR
          (stage = 'stage_4' AND (NOT s4_cleared OR NOT delivery_cleared))
        )`);
      } else if (paymentStatus === 'pending') {
        whereClauses.push(`(stage NOT IN ('completed', 'stopped') AND NOT (s1_cleared AND s2_cleared AND s3_cleared AND s4_cleared AND delivery_cleared))`);
      }

      const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';
      const result = await withTransaction(async (client) => {
        const countRes = await client.query(`SELECT COUNT(*)::int AS total FROM cases ${whereSql}`, params);
        const listParams = [...params, limit, offset];
        const rowsRes = await client.query(
          `SELECT * FROM cases ${whereSql} ORDER BY updated_at DESC, id ASC LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
          listParams
        );
        return { total: Number(countRes.rows[0]?.total || 0), rows: rowsRes.rows };
      });

      sendJson(
        res,
        {
          items: result.rows.map(mapCaseRow),
          total: result.total,
          page,
          limit,
          totalPages: Math.max(1, Math.ceil(result.total / limit)),
        },
        200,
        cors
      );
      return;
    }

    // Collision-safe A/N/X reference generator preview
    if (path === '/api/cases/next-ref' && method === 'GET') {
      requireRole(user, EDITORS);
      const series = normalizeCaseSeries(url.searchParams.get('series'));
      const year = new Date().getFullYear();
      const nextRef = await withTransaction((client) => computeNextSeriesRef(client, series, year));
      sendJson(res, { series, year, caseRef: nextRef }, 200, cors);
      return;
    }

    if (path === '/api/cases' && method === 'POST') {
      requireRole(user, EDITORS);
      const body = await readJsonBody(req);
      const rawCaseRef = String(body.caseRef || '').trim().replace(/[^a-zA-Z0-9_-]/g, '-').toUpperCase();
      const caseSeries = normalizeCaseSeries(body.caseSeries);
      const serviceGroup = normalizeServiceGroup(body.serviceGroup);
      const markName = String(body.markName || '').trim();
      const clientId = String(body.clientId || '').trim();
      const tmNumber = String(body.tmNumber || '').trim().slice(0, 80);
      const rawIdem = req.headers['idempotency-key'];
      const idempotencyKey =
        (typeof rawIdem === 'string' ? rawIdem : String(body.idempotencyKey || '')).trim().slice(0, 128) || null;
      if (!markName) throw new HttpError(400, 'Mark name is required.');
      if (!isValidId(clientId)) throw new HttpError(400, 'Valid clientId is required.');

      const result = await withTransaction(async (client) => {
        if (idempotencyKey) {
          const dup = await client.query('SELECT * FROM cases WHERE idempotency_key = $1', [idempotencyKey]);
          if (dup.rows.length > 0) {
            return { row: dup.rows[0], replayed: true };
          }
        }

        await ensureUniqueTmNumber(client, tmNumber);

        const cRes = await client.query(
          'SELECT id, name, company_name, client_code, drive_folder_id FROM clients WHERE id = $1',
          [clientId]
        );
        if (cRes.rows.length === 0) throw new HttpError(404, 'Client not found.');
        const cl = cRes.rows[0];
        const clientLabel = String(cl.company_name || cl.name);

        let caseRef = rawCaseRef;
        if (!caseRef) {
          caseRef = await computeNextSeriesRef(client, caseSeries, new Date().getFullYear());
        } else {
          if (!/^[A-Za-z0-9_-]{3,60}$/.test(caseRef)) {
            throw new HttpError(400, 'Valid unique caseRef (3–60 chars) is required.');
          }
          await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 19))', [caseRef]);
          const refDup = await client.query('SELECT id FROM cases WHERE LOWER(case_ref) = LOWER($1) LIMIT 1', [caseRef]);
          if (refDup.rows.length > 0) {
            throw new HttpError(409, `Case reference ${caseRef} already exists. Generate a new ${caseSeries}-series reference.`);
          }
        }

        const driveFolderId = extractDriveFolderId(body.driveFolderId || cl.drive_folder_id || '');
        const id = generateId('CASE');
        const tags = Array.isArray(body.tags)
          ? body.tags.map((t) => String(t).trim().slice(0, 40)).filter(Boolean).slice(0, 10)
          : [];
        const s1Fee = asNonNegNumber(body.s1Fee);
        const filingDate = asNullableDate(body.filingDate) || new Date().toISOString().slice(0, 10);

        const inserted = await client.query(
          `INSERT INTO cases (
            id, case_ref, tm_number, mark_name, mark_type, nice_class, city, jurisdiction,
            client_id, client_name, client_code, stage, sub_stage, priority,
            filing_date, internal_deadline, statutory_deadline, tags,
            drive_folder_id, service_group, case_series, idempotency_key,
            s1_fee, s2_fee, s3_fee, s4_fee, delivery_fee,
            rec_fee, case_opening_fee, notes, owner_id, created_by, updated_by
          ) VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,
            $9,$10,$11,'stage_1','application_filed',$12,
            $13,$14,$15,$16,
            $17,$18,$19,$20,
            $21,$22,$23,$24,$25,
            0,0,$26,$27,$28,$28
          ) RETURNING *`,
          [
            id,
            caseRef,
            tmNumber,
            markName.slice(0, 200),
            ['Word', 'Device', 'Combined', 'Copyright'].includes(String(body.markType)) ? String(body.markType) : 'Word',
            String(body.niceClass || '').trim().slice(0, 20),
            String(body.city || '').trim().slice(0, 100),
            String(body.jurisdiction || 'Pakistan IPO').trim().slice(0, 100),
            clientId,
            clientLabel,
            String(cl.client_code),
            ['Normal', 'High', 'Urgent'].includes(String(body.priority)) ? String(body.priority) : 'Normal',
            filingDate,
            asNullableDate(body.internalDeadline),
            asNullableDate(body.statutoryDeadline),
            tags,
            driveFolderId,
            serviceGroup,
            caseSeries,
            idempotencyKey,
            s1Fee,
            asNonNegNumber(body.s2Fee),
            asNonNegNumber(body.s3Fee),
            asNonNegNumber(body.s4Fee),
            asNonNegNumber(body.deliveryFee),
            String(body.notes || '').trim().slice(0, 2000),
            user.uid,
            user.displayName,
          ]
        );

        // Create initial S1 fee request in Ledger (source of truth) when fee > 0
        if (s1Fee > 0) {
          await client.query(
            `INSERT INTO ledger_entries (
              id, case_id, case_ref, ledger_type, category, service_group, entry_kind, amount, status,
              party_id, party_name, reference_note, recorded_by, entry_date, owner_id
            ) VALUES ($1,$2,$3,'client','S1',$4,'request',$5,'pending',$6,$7,$8,$9,$10,$11)`,
            [
              generateId('LED'),
              id,
              caseRef,
              serviceGroup,
              s1Fee,
              clientId,
              clientLabel,
              'Stage 1 — Application filing fee request (no REC/opening fee charged).',
              user.displayName,
              filingDate,
              user.uid,
            ]
          );
        }

        await writeAudit(client, user, {
          caseId: id,
          caseRef,
          module: 'cases',
          action: 'CASE_CREATED',
          summary: `Opened ${serviceGroup} case ${caseRef} (Series ${caseSeries}) for "${markName}" at Stage 1. REC/Opening fee: 0.`,
        });

        return { row: inserted.rows[0], replayed: false };
      });

      sendJson(res, mapCaseRow(result.row), result.replayed ? 200 : 201, cors);
      return;
    }

    // Single Case + Related Records (Targeted Query)
    const caseMatch = path.match(/^\/api\/cases\/([A-Za-z0-9_-]+)$/);
    if (caseMatch && method === 'GET') {
      const caseId = caseMatch[1];
      const [caseRows, ledgerRows, oppRows, docRows, auditRows, planRows] = await Promise.all([
        sql`SELECT * FROM cases WHERE id = ${caseId} LIMIT 1`,
        sql`SELECT * FROM ledger_entries WHERE case_id = ${caseId} ORDER BY created_at DESC LIMIT 200`,
        sql`SELECT * FROM oppositions WHERE case_id = ${caseId} ORDER BY created_at DESC LIMIT 100`,
        sql`SELECT * FROM documents WHERE case_id = ${caseId} ORDER BY created_at DESC LIMIT 200`,
        sql`SELECT * FROM audit_logs WHERE case_id = ${caseId} ORDER BY created_at DESC LIMIT 100`,
        sql`SELECT * FROM case_plans WHERE case_id = ${caseId} LIMIT 1`,
      ]);
      if (caseRows.length === 0) throw new HttpError(404, 'Case not found.');
      sendJson(
        res,
        {
          caseItem: mapCaseRow(caseRows[0]),
          ledger: ledgerRows.map(mapLedgerRow),
          oppositions: oppRows.map(mapOppositionRow),
          documents: docRows.map(mapDocumentRow),
          auditLogs: auditRows.map(mapAuditRow),
          plan: planRows[0] ? mapCasePlanRow(planRows[0]) : null,
        },
        200,
        cors
      );
      return;
    }

    // Stage Transition (Transactional + Row Lock + Payment Gates)
    const transitionMatch = path.match(/^\/api\/cases\/([A-Za-z0-9_-]+)\/transition$/);
    if (transitionMatch && method === 'POST') {
      requireRole(user, EDITORS);
      const caseId = transitionMatch[1];
      const body = await readJsonBody(req);
      const targetStage = String(body.targetStage || '') as CaseStage;
      const targetSubStage = String(body.targetSubStage || '').trim();
      const stoppedReason = String(body.stoppedReason || '').trim();

      const updated = await withTransaction(async (client) => {
        const prevRes = await client.query('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
        if (prevRes.rows.length === 0) throw new HttpError(404, 'Case not found.');
        const prev = prevRes.rows[0];
        // A transition request cannot fabricate the prior delivery-confirmation flag.
        assertStageTransitionAllowed(prev, targetStage, stoppedReason);
        const nextSub = resolveStageSubStage(targetStage, targetSubStage, Boolean(prev.delivery_confirmed));
        const resRow = await client.query(
          `UPDATE cases SET
            stage = $2,
            sub_stage = $3,
            stopped_reason = CASE WHEN $2 = 'stopped' THEN $4 ELSE stopped_reason END,
            stopped_at = CASE WHEN $2 = 'stopped' THEN NOW() ELSE stopped_at END,
            stopped_by = CASE WHEN $2 = 'stopped' THEN $5 ELSE stopped_by END,
            delivery_confirmed = CASE WHEN $2 = 'completed' THEN TRUE ELSE delivery_confirmed END,
            delivery_confirmed_at = CASE WHEN $2 = 'completed' AND delivery_confirmed_at IS NULL THEN NOW() ELSE delivery_confirmed_at END,
            updated_by = $5,
            updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [caseId, targetStage, nextSub, stoppedReason, user.displayName]
        );

        await writeAudit(client, user, {
          caseId,
          caseRef: String(prev.case_ref),
          module: 'workflow',
          action:
            targetStage === 'stopped'
              ? 'CASE_STOPPED'
              : targetStage === 'completed'
              ? 'CASE_COMPLETED'
              : 'STAGE_ADVANCED',
          summary:
            targetStage === 'stopped'
              ? `Case stopped from ${prev.stage}. Reason: ${stoppedReason}`
              : `Transitioned ${prev.stage} (${prev.sub_stage}) → ${targetStage} (${nextSub}).`,
          fieldChanged: 'stage',
          previousValue: `${prev.stage}/${prev.sub_stage}`,
          newValue: `${targetStage}/${nextSub}`,
          correctionReason: targetStage === 'stopped' ? stoppedReason : '',
        });

        return resRow.rows[0];
      });

      sendJson(res, mapCaseRow(updated), 200, cors);
      return;
    }

    // Sub-Stage Update
    const subStageMatch = path.match(/^\/api\/cases\/([A-Za-z0-9_-]+)\/substage$/);
    if (subStageMatch && method === 'PATCH') {
      requireRole(user, EDITORS);
      const caseId = subStageMatch[1];
      const body = await readJsonBody(req);
      const subStage = String(body.subStage || '').trim();
      if (!subStage) throw new HttpError(400, 'subStage is required.');

      const updated = await withTransaction(async (client) => {
        const prevRes = await client.query('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
        if (prevRes.rows.length === 0) throw new HttpError(404, 'Case not found.');
        const prev = prevRes.rows[0];
        if (prev.stage === 'completed' || prev.stage === 'stopped') {
          throw new HttpError(409, 'Case is locked in a terminal state.');
        }
        resolveStageSubStage(prev.stage as CaseStage, subStage, Boolean(prev.delivery_confirmed));
        const resRow = await client.query(
          `UPDATE cases SET sub_stage = $2, updated_by = $3, updated_at = NOW() WHERE id = $1 RETURNING *`,
          [caseId, subStage, user.displayName]
        );
        await writeAudit(client, user, {
          caseId,
          caseRef: String(prev.case_ref),
          module: 'workflow',
          action: 'SUBSTAGE_UPDATED',
          summary: `Updated sub-stage from ${prev.sub_stage} to ${subStage}.`,
          fieldChanged: 'subStage',
          previousValue: String(prev.sub_stage),
          newValue: subStage,
        });
        return resRow.rows[0];
      });

      sendJson(res, mapCaseRow(updated), 200, cors);
      return;
    }

    // Certificate & Dispatch Details
    const certMatch = path.match(/^\/api\/cases\/([A-Za-z0-9_-]+)\/certificate$/);
    if (certMatch && method === 'PATCH') {
      requireRole(user, EDITORS);
      const caseId = certMatch[1];
      const body = await readJsonBody(req);

      const updated = await withTransaction(async (client) => {
        const prevRes = await client.query('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
        if (prevRes.rows.length === 0) throw new HttpError(404, 'Case not found.');
        const prev = prevRes.rows[0];
        if (prev.stage === 'completed' || prev.stage === 'stopped') {
          throw new HttpError(409, 'Case is locked in a terminal state.');
        }
        if (prev.stage !== 'stage_4') {
          throw new HttpError(422, 'Certificate details and physical delivery are only available in Stage 4.');
        }
        const confirmDelivery = body.deliveryConfirmed === true;
        const explicitSubStage = body.subStage ? String(body.subStage).trim() : null;
        if (explicitSubStage) {
          resolveStageSubStage('stage_4', explicitSubStage, confirmDelivery || Boolean(prev.delivery_confirmed));
          if (confirmDelivery && explicitSubStage !== 'certificate_delivered') {
            throw new HttpError(422, 'Delivery confirmation requires certificate delivered status.');
          }
        }
        const resRow = await client.query(
          `UPDATE cases SET
            certificate_number = COALESCE($2, certificate_number),
            certificate_date = COALESCE($3, certificate_date),
            courier_name = COALESCE($4, courier_name),
            delivery_tracking_no = COALESCE($5, delivery_tracking_no),
            delivered_to = COALESCE($6, delivered_to),
            delivery_confirmed = CASE WHEN $7 THEN TRUE ELSE delivery_confirmed END,
            delivery_confirmed_at = CASE WHEN $7 AND delivery_confirmed_at IS NULL THEN NOW() ELSE delivery_confirmed_at END,
            sub_stage = COALESCE($8, sub_stage),
            updated_by = $9,
            updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [
            caseId,
            body.certificateNumber !== undefined ? String(body.certificateNumber).trim().slice(0, 100) : null,
            body.certificateDate !== undefined ? asNullableDate(body.certificateDate) : null,
            body.courierName !== undefined ? String(body.courierName).trim().slice(0, 100) : null,
            body.deliveryTrackingNo !== undefined ? String(body.deliveryTrackingNo).trim().slice(0, 120) : null,
            body.deliveredTo !== undefined ? String(body.deliveredTo).trim().slice(0, 160) : null,
            confirmDelivery,
            explicitSubStage || (confirmDelivery && prev.stage === 'stage_4' ? 'certificate_delivered' : null),
            user.displayName,
          ]
        );
        await writeAudit(client, user, {
          caseId,
          caseRef: String(prev.case_ref),
          module: 'certificates',
          action: confirmDelivery ? 'DELIVERY_CONFIRMED' : 'CERTIFICATE_UPDATED',
          summary: confirmDelivery
            ? `Confirmed certificate delivery for ${prev.case_ref}.`
            : `Updated certificate/dispatch details for ${prev.case_ref}.`,
        });
        return resRow.rows[0];
      });

      sendJson(res, mapCaseRow(updated), 200, cors);
      return;
    }

    // Admin Audited Correction
    const corrMatch = path.match(/^\/api\/cases\/([A-Za-z0-9_-]+)\/correction$/);
    if (corrMatch && method === 'POST') {
      requireRole(user, ['admin']);
      const caseId = corrMatch[1];
      const body = await readJsonBody(req);
      const field = String(body.field || '');
      const col = CORRECTION_COLUMN_ALLOWLIST[field];
      const reason = String(body.reason || '').trim();
      const value = String(body.value || '').trim();
      if (!col) throw new HttpError(400, 'Field is not eligible for controlled correction.');
      if (col === 'mark_type' && !['Word', 'Device', 'Combined', 'Copyright', 'Unknown'].includes(value)) {
        throw new HttpError(422, 'Select Word, Device, Combined, Copyright or Unknown.');
      }
      if (reason.length < 8) throw new HttpError(422, 'Audit reason must be at least 8 characters.');

      const updated = await withTransaction(async (client) => {
        const prevRes = await client.query('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
        if (prevRes.rows.length === 0) throw new HttpError(404, 'Case not found.');
        const prev = prevRes.rows[0];
        const prevVal = String(prev[col] ?? '');
        if (col === 'tm_number') await ensureUniqueTmNumber(client, value, caseId);
        const dbVal = col.endsWith('_date') || col.endsWith('_deadline') ? asNullableDate(value) : value;

        const resRow = await client.query(
          `UPDATE cases SET ${col} = $2, updated_by = $3, updated_at = NOW() WHERE id = $1 RETURNING *`,
          [caseId, dbVal, user.displayName]
        );
        await writeAudit(client, user, {
          caseId,
          caseRef: String(prev.case_ref),
          module: 'correction',
          action: 'CONTROLLED_CORRECTION',
          summary: `Audited correction on ${field} for ${prev.case_ref}.`,
          fieldChanged: field,
          previousValue: prevVal,
          newValue: value,
          correctionReason: reason,
        });
        return resRow.rows[0];
      });

      sendJson(res, mapCaseRow(updated), 200, cors);
      return;
    }

    // Case Plan GET / PUT
    const planMatch = path.match(/^\/api\/cases\/([A-Za-z0-9_-]+)\/plan$/);
    if (planMatch && method === 'GET') {
      const rows = await sql`SELECT * FROM case_plans WHERE case_id = ${planMatch[1]} LIMIT 1`;
      sendJson(res, rows[0] ? mapCasePlanRow(rows[0]) : null, 200, cors);
      return;
    }
    if (planMatch && method === 'PUT') {
      requireRole(user, EDITORS);
      const caseId = planMatch[1];
      const body = await readJsonBody(req);
      const saved = await withTransaction(async (client) => {
        const cRes = await client.query('SELECT case_ref FROM cases WHERE id = $1', [caseId]);
        if (cRes.rows.length === 0) throw new HttpError(404, 'Case not found.');
        const checklist =
          body.checklist && typeof body.checklist === 'object' && !Array.isArray(body.checklist)
            ? body.checklist
            : {};
        const resRow = await client.query(
          `INSERT INTO case_plans (
            case_id, case_ref, task, disposition, pending_with, applicant_type,
            next_action, action_date, follow_up_date, legal_deadline_date, checklist,
            owner_id, updated_by, updated_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,NOW())
          ON CONFLICT (case_id) DO UPDATE SET
            task = EXCLUDED.task,
            disposition = EXCLUDED.disposition,
            pending_with = EXCLUDED.pending_with,
            applicant_type = EXCLUDED.applicant_type,
            next_action = EXCLUDED.next_action,
            action_date = EXCLUDED.action_date,
            follow_up_date = EXCLUDED.follow_up_date,
            legal_deadline_date = EXCLUDED.legal_deadline_date,
            checklist = EXCLUDED.checklist,
            updated_by = EXCLUDED.updated_by,
            updated_at = NOW()
          RETURNING *`,
          [
            caseId,
            String(cRes.rows[0].case_ref),
            String(body.task || '').slice(0, 200),
            String(body.disposition || 'Active').slice(0, 60),
            String(body.pendingWith || '').slice(0, 120),
            String(body.applicantType || '').slice(0, 80),
            String(body.nextAction || '').slice(0, 500),
            asNullableDate(body.actionDate),
            asNullableDate(body.followUpDate),
            asNullableDate(body.legalDeadlineDate),
            JSON.stringify(checklist),
            user.uid,
            user.displayName,
          ]
        );
        return resRow.rows[0];
      });
      sendJson(res, mapCasePlanRow(saved), 200, cors);
      return;
    }

    // ---- LEDGER (Paginated, Unique receipt per case, Idempotent & Atomic Gate Sync) ----
    if (path === '/api/ledger' && method === 'GET') {
      const { page, limit, offset } = parsePagination(url, 50, 200);
      const caseId = (url.searchParams.get('caseId') || '').trim();
      const category = (url.searchParams.get('category') || '').trim();
      const status = (url.searchParams.get('status') || '').trim();
      const where: string[] = [];
      const params: unknown[] = [];
      const add = (v: unknown) => {
        params.push(v);
        return `$${params.length}`;
      };
      if (caseId) where.push(`case_id = ${add(caseId)}`);
      if (category && category !== 'all') where.push(`category = ${add(category)}`);
      if (status && status !== 'all') where.push(`status = ${add(status)}`);
      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

      const result = await withTransaction(async (client) => {
        const countRes = await client.query(`SELECT COUNT(*)::int AS total FROM ledger_entries ${whereSql}`, params);
        const listParams = [...params, limit, offset];
        const rowsRes = await client.query(
          `SELECT * FROM ledger_entries ${whereSql} ORDER BY created_at DESC, id ASC LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
          listParams
        );
        return { total: Number(countRes.rows[0]?.total || 0), rows: rowsRes.rows };
      });

      sendJson(
        res,
        {
          items: result.rows.map(mapLedgerRow),
          total: result.total,
          page,
          limit,
          totalPages: Math.max(1, Math.ceil(result.total / limit)),
        },
        200,
        cors
      );
      return;
    }

    if (path === '/api/ledger' && method === 'POST') {
      requireRole(user, FINANCE);
      const body = await readJsonBody(req);
      const caseId = String(body.caseId || '').trim();
      const category = String(body.category || '').trim();
      const entryKind = String(body.entryKind || '').trim();
      const amount = asNonNegNumber(body.amount, 0);
      const rawIdem = req.headers['idempotency-key'];
      const idempotencyKey =
        (typeof rawIdem === 'string' ? rawIdem : String(body.idempotencyKey || '')).trim() || null;

      if (!isValidId(caseId)) throw new HttpError(400, 'Valid caseId is required.');
      if (!['S1', 'S2', 'S3', 'S4', 'DELIVERY', 'OTHER'].includes(category)) {
        throw new HttpError(400, 'Invalid ledger category.');
      }
      if (!['request', 'receipt', 'disbursement', 'adjustment'].includes(entryKind)) {
        throw new HttpError(400, 'Invalid ledger entryKind.');
      }
      if (amount <= 0) throw new HttpError(400, 'Amount must be greater than zero.');

      const result = await withTransaction(async (client) => {
        if (idempotencyKey) {
          const dup = await client.query('SELECT * FROM ledger_entries WHERE idempotency_key = $1', [idempotencyKey]);
          if (dup.rows.length > 0) {
            const existing = dup.rows[0];
            if (String(existing.case_id) !== caseId || String(existing.category) !== category ||
                String(existing.entry_kind) !== entryKind || Number(existing.amount) !== amount) {
              throw new HttpError(409, 'Idempotency key already belongs to a different ledger transaction.');
            }
            const cRes = await client.query('SELECT * FROM cases WHERE id = $1', [dup.rows[0].case_id]);
            return { entry: dup.rows[0], caseRow: cRes.rows[0], replayed: true };
          }
        }

        const caseRes = await client.query('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
        if (caseRes.rows.length === 0) throw new HttpError(404, 'Case not found.');
        const caseRow = caseRes.rows[0];
        if (caseRow.financials_verified === false) throw new HttpError(422, 'Imported case finances must be reconciled before posting ledger entries.');
        const status = ['pending', 'partial', 'cleared', 'void'].includes(String(body.status))
          ? String(body.status)
          : entryKind === 'receipt' || entryKind === 'disbursement'
          ? 'cleared'
          : 'pending';

        const id = generateId('LED');
        const serviceGroup = body.serviceGroup
          ? normalizeServiceGroup(body.serviceGroup)
          : normalizeServiceGroup(caseRow.service_group);
        const inserted = await client.query(
          `INSERT INTO ledger_entries (
            id, case_id, case_ref, ledger_type, category, service_group, entry_kind, amount, status,
            receipt_number, payment_method, party_id, party_name, reference_note,
            recorded_by, entry_date, idempotency_key, owner_id
          ) VALUES ($1,$2,$3,'client',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,COALESCE($15,CURRENT_DATE),$16,$17)
          RETURNING *`,
          [
            id,
            caseId,
            String(caseRow.case_ref),
            category,
            serviceGroup,
            entryKind,
            amount,
            status,
            String(body.receiptNumber || '').trim().slice(0, 80),
            String(body.paymentMethod || '').trim().slice(0, 80),
            String(body.partyId || caseRow.client_id || '').trim().slice(0, 128),
            String(body.partyName || caseRow.client_name || '').trim().slice(0, 180),
            String(body.referenceNote || '').trim().slice(0, 600),
            user.displayName,
            asNullableDate(body.entryDate),
            idempotencyKey,
            user.uid,
          ]
        );

        const updatedCase = await recomputeAndSyncCaseFinancials(client, caseId, user.displayName);

        await writeAudit(client, user, {
          caseId,
          caseRef: String(caseRow.case_ref),
          module: 'ledger',
          action: `CLIENT_${entryKind.toUpperCase()}`,
          summary: `Recorded client ${entryKind} (${category}) of ${amount.toLocaleString()} for ${caseRow.case_ref}.`,
        });

        return { entry: inserted.rows[0], caseRow: updatedCase, replayed: false };
      });

      sendJson(
        res,
        {
          entry: mapLedgerRow(result.entry),
          caseItem: mapCaseRow(result.caseRow),
          replayed: result.replayed,
        },
        result.replayed ? 200 : 201,
        cors
      );
      return;
    }

    const voidMatch = path.match(/^\/api\/ledger\/([A-Za-z0-9_-]+)\/void$/);
    if (voidMatch && method === 'PATCH') {
      requireRole(user, MANAGERS);
      const entryId = voidMatch[1];
      const result = await withTransaction(async (client) => {
        const prevRes = await client.query('SELECT * FROM ledger_entries WHERE id = $1 FOR UPDATE', [entryId]);
        if (prevRes.rows.length === 0) throw new HttpError(404, 'Ledger entry not found.');
        const prev = prevRes.rows[0];
        const upd = await client.query(
          `UPDATE ledger_entries SET status = 'void', updated_at = NOW() WHERE id = $1 RETURNING *`,
          [entryId]
        );
        const caseRow = await recomputeAndSyncCaseFinancials(client, String(prev.case_id), user.displayName);
        await writeAudit(client, user, {
          caseId: String(prev.case_id),
          caseRef: String(prev.case_ref),
          module: 'ledger',
          action: 'LEDGER_VOIDED',
          summary: `Voided ledger entry ${entryId} (${prev.category} ${prev.amount}).`,
        });
        return { entry: upd.rows[0], caseRow };
      });
      sendJson(res, { entry: mapLedgerRow(result.entry), caseItem: mapCaseRow(result.caseRow) }, 200, cors);
      return;
    }

    // ---- MULTI-CASE CLIENT PAYMENTS & EXPLICIT ALLOCATIONS ----
    if (path === '/api/payments' && method === 'GET') {
      const { page, limit, offset } = parsePagination(url, 50, 200);
      const clientId = (url.searchParams.get('clientId') || '').trim();
      const [countRows, paymentRows] = await Promise.all([
        clientId
          ? sql`SELECT COUNT(*)::int AS total FROM client_payments WHERE client_id = ${clientId}`
          : sql`SELECT COUNT(*)::int AS total FROM client_payments`,
        clientId
          ? sql`SELECT * FROM client_payments WHERE client_id = ${clientId} ORDER BY created_at DESC, id ASC LIMIT ${limit} OFFSET ${offset}`
          : sql`SELECT * FROM client_payments ORDER BY created_at DESC, id ASC LIMIT ${limit} OFFSET ${offset}`,
      ]);
      const paymentIds = paymentRows.map((p) => String(p.id));
      const allocMap = new Map<string, Array<Record<string, unknown>>>();
      if (paymentIds.length > 0) {
        const allocRows = await sql`
          SELECT * FROM payment_allocations WHERE payment_id = ANY(${paymentIds}::text[]) ORDER BY created_at ASC
        `;
        for (const a of allocRows) {
          const pid = String(a.payment_id);
          const arr = allocMap.get(pid) || [];
          arr.push(a);
          allocMap.set(pid, arr);
        }
      }
      const total = Number(countRows[0]?.total || 0);
      sendJson(
        res,
        {
          items: paymentRows.map((p) => mapClientPaymentRow(p, allocMap.get(String(p.id)) || [])),
          total,
          page,
          limit,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
        200,
        cors
      );
      return;
    }

    if (path === '/api/payments/allocate' && method === 'POST') {
      requireRole(user, FINANCE);
      const body = await readJsonBody(req);
      const clientId = String(body.clientId || '').trim();
      const totalAmount = asNonNegNumber(body.amount, 0);
      const receiptNumber = String(body.receiptNumber || '').trim().slice(0, 80);
      const paymentMethod = String(body.paymentMethod || '').trim().slice(0, 80);
      const paymentDate = asNullableDate(body.paymentDate) || new Date().toISOString().slice(0, 10);
      const referenceNote = String(body.referenceNote || '').trim().slice(0, 600);
      const rawIdem = req.headers['idempotency-key'];
      const idempotencyKey =
        (typeof rawIdem === 'string' ? rawIdem : String(body.idempotencyKey || '')).trim().slice(0, 128) || null;
      const rawAllocs = Array.isArray(body.allocations) ? body.allocations : [];

      if (!isValidId(clientId)) throw new HttpError(400, 'Valid clientId is required.');
      if (totalAmount <= 0) throw new HttpError(400, 'Payment amount must be greater than zero.');

      const normalizedAllocs: Array<{ caseId: string; category: string; amount: number }> = [];
      for (const item of rawAllocs) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        const cid = String(rec.caseId || '').trim();
        const cat = String(rec.category || 'OTHER').trim().toUpperCase();
        const amt = asNonNegNumber(rec.amount, 0);
        if (!isValidId(cid)) throw new HttpError(400, 'Each allocation must specify a valid caseId.');
        if (!['S1', 'S2', 'S3', 'S4', 'DELIVERY', 'OTHER'].includes(cat)) {
          throw new HttpError(400, `Invalid allocation category: ${cat}`);
        }
        if (amt <= 0) throw new HttpError(400, 'Each allocation amount must be greater than zero.');
        normalizedAllocs.push({ caseId: cid, category: cat, amount: amt });
      }

      const allocatedTotal = Math.round(normalizedAllocs.reduce((acc, a) => acc + a.amount, 0) * 100) / 100;
      if (allocatedTotal > totalAmount) {
        throw new HttpError(422, 'Total allocations cannot exceed the received payment amount.');
      }
      const unappliedAmount = Math.round((totalAmount - allocatedTotal) * 100) / 100;

      const result = await withTransaction(async (client) => {
        if (idempotencyKey) {
          const dup = await client.query('SELECT * FROM client_payments WHERE idempotency_key = $1', [idempotencyKey]);
          if (dup.rows.length > 0) {
            const existingPay = dup.rows[0];
            if (String(existingPay.client_id) !== clientId || Number(existingPay.amount) !== totalAmount) {
              throw new HttpError(409, 'Idempotency key already belongs to a different client payment.');
            }
            const allocs = await client.query('SELECT * FROM payment_allocations WHERE payment_id = $1 ORDER BY created_at ASC', [existingPay.id]);
            return { payment: existingPay, allocations: allocs.rows, replayed: true };
          }
        }

        const clRes = await client.query('SELECT id, name, company_name FROM clients WHERE id = $1', [clientId]);
        if (clRes.rows.length === 0) throw new HttpError(404, 'Client not found.');
        const clientName = String(clRes.rows[0].company_name || clRes.rows[0].name);

        const paymentId = generateId('PAY');
        const payRes = await client.query(
          `INSERT INTO client_payments (
            id, client_id, client_name, receipt_number, amount, allocated_amount, unapplied_amount,
            payment_method, payment_date, reference_note, status, idempotency_key, recorded_by, owner_id
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'cleared',$11,$12,$13)
          RETURNING *`,
          [
            paymentId,
            clientId,
            clientName,
            receiptNumber,
            totalAmount,
            allocatedTotal,
            unappliedAmount,
            paymentMethod,
            paymentDate,
            referenceNote,
            idempotencyKey,
            user.displayName,
            user.uid,
          ]
        );

        const createdAllocs: Array<Record<string, unknown>> = [];
        const touchedCases = new Set<string>();
        for (let i = 0; i < normalizedAllocs.length; i += 1) {
          const alloc = normalizedAllocs[i];
          const cRes = await client.query('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [alloc.caseId]);
          if (cRes.rows.length === 0) throw new HttpError(404, `Allocated case ${alloc.caseId} not found.`);
          const cRow = cRes.rows[0];
          if (String(cRow.client_id) !== clientId) {
            throw new HttpError(422, `Case ${cRow.case_ref} does not belong to the selected client.`);
          }
          if (cRow.financials_verified === false) {
            throw new HttpError(422, `Case ${cRow.case_ref} finances must be reconciled before allocating payments.`);
          }
          const svcGroup = normalizeServiceGroup(cRow.service_group);
          const ledgerId = generateId('LED');
          const allocReceipt = receiptNumber ? `${receiptNumber}-A${i + 1}` : '';
          await client.query(
            `INSERT INTO ledger_entries (
              id, case_id, case_ref, ledger_type, category, service_group, entry_kind, amount, status,
              receipt_number, payment_method, party_id, party_name, reference_note,
              recorded_by, entry_date, owner_id
            ) VALUES ($1,$2,$3,'client',$4,$5,'receipt',$6,'cleared',$7,$8,$9,$10,$11,$12,$13,$14)`,
            [
              ledgerId,
              alloc.caseId,
              String(cRow.case_ref),
              alloc.category,
              svcGroup,
              alloc.amount,
              allocReceipt,
              paymentMethod,
              clientId,
              clientName,
              `Allocated from receipt ${receiptNumber || paymentId}${referenceNote ? ` · ${referenceNote}` : ''}`,
              user.displayName,
              paymentDate,
              user.uid,
            ]
          );
          const aRes = await client.query(
            `INSERT INTO payment_allocations (
              id, payment_id, case_id, case_ref, category, service_group, amount, ledger_entry_id
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
            [
              generateId('PAL'),
              paymentId,
              alloc.caseId,
              String(cRow.case_ref),
              alloc.category,
              svcGroup,
              alloc.amount,
              ledgerId,
            ]
          );
          createdAllocs.push(aRes.rows[0]);
          touchedCases.add(alloc.caseId);
        }

        for (const cid of touchedCases) {
          await recomputeAndSyncCaseFinancials(client, cid, user.displayName);
        }

        await writeAudit(client, user, {
          module: 'ledger',
          action: 'CLIENT_PAYMENT_ALLOCATED',
          summary: `Recorded payment ${receiptNumber || paymentId} (${totalAmount.toLocaleString()}) for ${clientName}: allocated ${allocatedTotal.toLocaleString()} across ${normalizedAllocs.length} line(s), unapplied credit ${unappliedAmount.toLocaleString()}.`,
        });

        return { payment: payRes.rows[0], allocations: createdAllocs, replayed: false };
      });

      sendJson(
        res,
        { payment: mapClientPaymentRow(result.payment, result.allocations), replayed: result.replayed },
        result.replayed ? 200 : 201,
        cors
      );
      return;
    }

    // ---- DOCUMENTS (Private Neon Object Storage + Google Drive Link Fallback — NO Base64 in DB) ----
    if (path === '/api/documents' && method === 'GET') {
      const { page, limit, offset } = parsePagination(url, 50, 200);
      const caseId = (url.searchParams.get('caseId') || '').trim();
      const [countRows, rows] = await Promise.all([
        caseId
          ? sql`SELECT COUNT(*)::int AS total FROM documents WHERE case_id = ${caseId}`
          : sql`SELECT COUNT(*)::int AS total FROM documents`,
        caseId
          ? sql`SELECT * FROM documents WHERE case_id = ${caseId} ORDER BY created_at DESC, id ASC LIMIT ${limit} OFFSET ${offset}`
          : sql`SELECT * FROM documents ORDER BY created_at DESC, id ASC LIMIT ${limit} OFFSET ${offset}`,
      ]);
      const total = Number(countRows[0]?.total || 0);
      sendJson(
        res,
        { items: rows.map(mapDocumentRow), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
        200,
        cors
      );
      return;
    }

    if (path === '/api/documents/upload' && method === 'POST') {
      requireRole(user, EDITORS);
      const form = await readMultipartForm(req, 5 * 1024 * 1024);
      const file = form.get('file');
      const caseId = String(form.get('caseId') || '').trim();
      const category = String(form.get('category') || 'Document').trim().slice(0, 80);
      const notes = String(form.get('notes') || '').trim().slice(0, 600);
      const customName = String(form.get('fileName') || '').trim();
      const stageOverride = String(form.get('stage') || '').trim();
      const subStageOverride = String(form.get('subStage') || '').trim();

      if (!isValidId(caseId)) throw new HttpError(400, 'Valid caseId is required.');
      if (!(file instanceof File)) throw new HttpError(400, 'File field is required.');
      if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
        throw new HttpError(
          413,
          'Direct uploads support up to 4 MB. Please attach a Google Drive link for larger files.'
        );
      }
      const mimeType = file.type || 'application/octet-stream';
      if (!ALLOWED_UPLOAD_MIME_TYPES.has(mimeType)) {
        throw new HttpError(415, 'Unsupported file type. Upload PNG, JPG, WEBP, GIF, SVG, PDF, CSV, DOC, or XLSX.');
      }

      const cRows = await sql`SELECT id, case_ref, stage, sub_stage FROM cases WHERE id = ${caseId} LIMIT 1`;
      if (cRows.length === 0) throw new HttpError(404, 'Case not found.');
      const targetCase = cRows[0];

      const bodyBuf = Buffer.from(await file.arrayBuffer());
      const fileName = sanitizeFileName(customName || file.name);
      const ext = safeExtFromMime(mimeType, fileName);
      const objectKey = `cases/${caseId}/${crypto.randomUUID()}.${ext}`;
      const docId = generateId('DOC');

      const { sha256 } = await putPrivateObject({
        objectKey,
        body: bodyBuf,
        contentType: mimeType,
        contentDisposition: `attachment; filename="${fileName.replace(/"/g, '')}"`,
      });

      try {
        const inserted = await withTransaction(async (client) => {
          const storageLabel = await resolvePrivateStorageDbLabel(client);
          const docStage = stageOverride || String(targetCase.stage);
          const docSubStage = subStageOverride || String(targetCase.sub_stage);
          const resRow = await client.query(
            `INSERT INTO documents (
              id, case_id, case_ref, stage, sub_stage, category, file_name,
              mime_type, file_size, storage_backend, object_key, sha256_hex,
              notes, uploaded_by, owner_id
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
            RETURNING *`,
            [
              docId,
              caseId,
              String(targetCase.case_ref),
              docStage,
              docSubStage,
              category,
              fileName,
              mimeType,
              file.size,
              storageLabel,
              objectKey,
              sha256,
              notes,
              user.displayName,
              user.uid,
            ]
          );
          await writeAudit(client, user, {
            caseId,
            caseRef: String(targetCase.case_ref),
            module: 'documents',
            action: 'DOCUMENT_UPLOADED',
            summary: `Uploaded ${category}: ${fileName} (${file.size} bytes) to private object storage.`,
          });
          return resRow.rows[0];
        });
        sendJson(res, mapDocumentRow(inserted), 201, cors);
      } catch (err) {
        await deletePrivateObject(objectKey);
        throw err;
      }
      return;
    }

    if (path === '/api/documents/link' && method === 'POST') {
      requireRole(user, EDITORS);
      const body = await readJsonBody(req);
      const caseId = String(body.caseId || '').trim();
      const externalUrl = String(body.externalUrl || '').trim();
      const category = String(body.category || 'Document').trim().slice(0, 80);
      const fileName = sanitizeFileName(String(body.fileName || category));
      const stageOverride = String(body.stage || '').trim();
      const subStageOverride = String(body.subStage || '').trim();
      if (!isValidId(caseId)) throw new HttpError(400, 'Valid caseId is required.');
      if (!isSafeHttpUrl(externalUrl)) {
        throw new HttpError(400, 'External document link must start with https:// or http://.');
      }

      const inserted = await withTransaction(async (client) => {
        const cRes = await client.query('SELECT case_ref, stage, sub_stage FROM cases WHERE id = $1', [caseId]);
        if (cRes.rows.length === 0) throw new HttpError(404, 'Case not found.');
        const c = cRes.rows[0];
        const rawTemplate = String(body.templateCode || '').trim().toUpperCase();
        const templateCode = rawTemplate === 'TM-1' || rawTemplate === 'TM-48' ? rawTemplate : '';
        const resRow = await client.query(
          `INSERT INTO documents (
            id, case_id, case_ref, stage, sub_stage, category, file_name,
            mime_type, file_size, storage_backend, external_url, template_code, notes, uploaded_by, owner_id
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'external',$10,$11,$12,$13,$14)
          RETURNING *`,
          [
            generateId('DOC'),
            caseId,
            String(c.case_ref),
            stageOverride || String(c.stage),
            subStageOverride || String(c.sub_stage),
            category,
            fileName,
            String(body.mimeType || '').trim().slice(0, 120) || 'application/octet-stream',
            asNonNegNumber(body.fileSize, 0),
            externalUrl,
            templateCode,
            String(body.notes || '').trim().slice(0, 600),
            user.displayName,
            user.uid,
          ]
        );
        await writeAudit(client, user, {
          caseId,
          caseRef: String(c.case_ref),
          module: 'documents',
          action: 'DOCUMENT_LINKED',
          summary: `Attached external link for ${category}: ${fileName}.`,
        });
        return resRow.rows[0];
      });
      sendJson(res, mapDocumentRow(inserted), 201, cors);
      return;
    }

    const docDlMatch = path.match(/^\/api\/documents\/([A-Za-z0-9_-]+)\/download$/);
    if (docDlMatch && method === 'GET') {
      const docId = docDlMatch[1];
      const rows = await sql`SELECT * FROM documents WHERE id = ${docId} LIMIT 1`;
      if (rows.length === 0) throw new HttpError(404, 'Document not found.');
      const meta = rows[0];
      if (String(meta.storage_backend) === 'external' || !meta.object_key) {
        throw new HttpError(400, 'Document is stored as an external link.');
      }
      const obj = await getPrivateObject(String(meta.object_key));
      const mimeType = String(meta.mime_type || obj.contentType || 'application/octet-stream');
      const safeName = sanitizeFileName(String(meta.file_name)).replace(/"/g, '');
      const allowInline =
        url.searchParams.get('inline') === '1' &&
        (mimeType.startsWith('image/png') ||
          mimeType.startsWith('image/jpeg') ||
          mimeType.startsWith('image/webp') ||
          mimeType.startsWith('image/gif') ||
          mimeType === 'application/pdf');
      const disposition = allowInline ? 'inline' : 'attachment';

      res.statusCode = 200;
      for (const [k, v] of Object.entries(cors)) res.setHeader(k, v);
      res.setHeader('Content-Type', mimeType);
      res.setHeader('Content-Disposition', `${disposition}; filename="${safeName}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.end(obj.body);
      return;
    }

    const docDelMatch = path.match(/^\/api\/documents\/([A-Za-z0-9_-]+)$/);
    if (docDelMatch && method === 'DELETE') {
      requireRole(user, MANAGERS);
      const docId = docDelMatch[1];
      const removed = await withTransaction(async (client) => {
        const prevRes = await client.query('SELECT * FROM documents WHERE id = $1 FOR UPDATE', [docId]);
        if (prevRes.rows.length === 0) throw new HttpError(404, 'Document not found.');
        const prev = prevRes.rows[0];
        await client.query('DELETE FROM documents WHERE id = $1', [docId]);
        await writeAudit(client, user, {
          caseId: String(prev.case_id),
          caseRef: String(prev.case_ref),
          module: 'documents',
          action: 'DOCUMENT_REMOVED',
          summary: `Removed document "${prev.file_name}" from ${prev.case_ref}.`,
        });
        return prev;
      });
      if (String(removed.storage_backend) !== 'external' && removed.object_key) {
        await deletePrivateObject(String(removed.object_key));
      }
      sendJson(res, { deleted: true, id: docId }, 200, cors);
      return;
    }

    // ---- OPPOSITIONS ----
    if (path === '/api/oppositions' && method === 'GET') {
      const { page, limit, offset } = parsePagination(url, 50, 200);
      const [countRows, rows] = await Promise.all([
        sql`SELECT COUNT(*)::int AS total FROM oppositions`,
        sql`SELECT * FROM oppositions ORDER BY created_at DESC, id ASC LIMIT ${limit} OFFSET ${offset}`,
      ]);
      const total = Number(countRows[0]?.total || 0);
      sendJson(
        res,
        { items: rows.map(mapOppositionRow), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
        200,
        cors
      );
      return;
    }

    if (path === '/api/oppositions' && method === 'POST') {
      requireRole(user, EDITORS);
      const body = await readJsonBody(req);
      const caseId = String(body.caseId || '').trim();
      const opponentName = String(body.opponentName || '').trim();
      if (!isValidId(caseId) || opponentName.length < 2) {
        throw new HttpError(400, 'Valid caseId and opponentName are required.');
      }
      const inserted = await withTransaction(async (client) => {
        const cRes = await client.query('SELECT case_ref FROM cases WHERE id = $1', [caseId]);
        if (cRes.rows.length === 0) throw new HttpError(404, 'Case not found.');
        const status = ALLOWED_OPPOSITION_STATUSES.has(String(body.status)) ? String(body.status) : 'active';
        const resRow = await client.query(
          `INSERT INTO oppositions (
            id, case_id, case_ref, opponent_name, opponent_counsel, notice_number,
            notice_date, statutory_deadline, hearing_date, extension_until,
            status, response_summary, evidence_notes, outcome_notes, owner_id
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
          RETURNING *`,
          [
            generateId('OPP'),
            caseId,
            String(cRes.rows[0].case_ref),
            opponentName.slice(0, 200),
            String(body.opponentCounsel || '').trim().slice(0, 200),
            String(body.noticeNumber || '').trim().slice(0, 80),
            asNullableDate(body.noticeDate),
            asNullableDate(body.statutoryDeadline),
            asNullableDate(body.hearingDate),
            asNullableDate(body.extensionUntil),
            status,
            String(body.responseSummary || '').trim().slice(0, 1500),
            String(body.evidenceNotes || '').trim().slice(0, 1500),
            String(body.outcomeNotes || '').trim().slice(0, 1500),
            user.uid,
          ]
        );
        await writeAudit(client, user, {
          caseId,
          caseRef: String(cRes.rows[0].case_ref),
          module: 'oppositions',
          action: 'OPPOSITION_OPENED',
          summary: `Logged opposition proceeding against ${cRes.rows[0].case_ref} by ${opponentName}.`,
        });
        return resRow.rows[0];
      });
      sendJson(res, mapOppositionRow(inserted), 201, cors);
      return;
    }

    const oppPatchMatch = path.match(/^\/api\/oppositions\/([A-Za-z0-9_-]+)$/);
    if (oppPatchMatch && method === 'PATCH') {
      requireRole(user, EDITORS);
      const oppId = oppPatchMatch[1];
      const body = await readJsonBody(req);
      const updated = await withTransaction(async (client) => {
        const prevRes = await client.query('SELECT * FROM oppositions WHERE id = $1 FOR UPDATE', [oppId]);
        if (prevRes.rows.length === 0) throw new HttpError(404, 'Opposition record not found.');
        const prev = prevRes.rows[0];
        const nextStatus =
          body.status !== undefined && ALLOWED_OPPOSITION_STATUSES.has(String(body.status))
            ? String(body.status)
            : String(prev.status);
        const resRow = await client.query(
          `UPDATE oppositions SET
            status = $2,
            hearing_date = COALESCE($3, hearing_date),
            extension_until = COALESCE($4, extension_until),
            response_summary = COALESCE($5, response_summary),
            evidence_notes = COALESCE($6, evidence_notes),
            outcome_notes = COALESCE($7, outcome_notes),
            updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [
            oppId,
            nextStatus,
            body.hearingDate !== undefined ? asNullableDate(body.hearingDate) : null,
            body.extensionUntil !== undefined ? asNullableDate(body.extensionUntil) : null,
            body.responseSummary !== undefined ? String(body.responseSummary).trim().slice(0, 1500) : null,
            body.evidenceNotes !== undefined ? String(body.evidenceNotes).trim().slice(0, 1500) : null,
            body.outcomeNotes !== undefined ? String(body.outcomeNotes).trim().slice(0, 1500) : null,
          ]
        );
        await writeAudit(client, user, {
          caseId: String(prev.case_id),
          caseRef: String(prev.case_ref),
          module: 'oppositions',
          action: 'OPPOSITION_UPDATED',
          summary: `Updated opposition (${prev.opponent_name}) status to ${nextStatus}.`,
        });
        return resRow.rows[0];
      });
      sendJson(res, mapOppositionRow(updated), 200, cors);
      return;
    }

    // ---- JOURNALS (Server-side auto-match across all cases) ----
    if (path === '/api/journals' && method === 'GET') {
      const { page, limit, offset } = parsePagination(url, 50, 200);
      const [countRows, rows] = await Promise.all([
        sql`SELECT COUNT(*)::int AS total FROM journals`,
        sql`SELECT * FROM journals ORDER BY created_at DESC, id ASC LIMIT ${limit} OFFSET ${offset}`,
      ]);
      const total = Number(countRows[0]?.total || 0);
      sendJson(
        res,
        { items: rows.map(mapJournalRow), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
        200,
        cors
      );
      return;
    }

    if (path === '/api/journals' && method === 'POST') {
      requireRole(user, EDITORS);
      const body = await readJsonBody(req);
      const journalNumber = String(body.journalNumber || '').trim();
      const markName = String(body.markName || '').trim();
      const tmNumber = String(body.tmNumber || '').trim();
      const niceClass = String(body.niceClass || '').trim();
      const applicantName = String(body.applicantName || '').trim();
      const pageNumber = String(body.pageNumber || '').trim();
      const publishDate = asNullableDate(body.publishDate) || new Date().toISOString().slice(0, 10);

      if (!journalNumber || !markName) {
        throw new HttpError(400, 'Journal number and mark name are required.');
      }

      const inserted = await withTransaction(async (client) => {
        const candidateCases = await client.query(
          `SELECT id, case_ref, tm_number, mark_name, nice_class, client_name FROM cases`
        );
        const { matchedCase, confidence } = findBestMatchInRows(
          { tmNumber, markName, niceClass, applicantName },
          candidateCases.rows
        );
        const resRow = await client.query(
          `INSERT INTO journals (
            id, journal_number, publish_date, tm_number, mark_name, nice_class,
            applicant_name, page_number, matched_case_id, matched_case_ref,
            match_confidence, match_status, notes, owner_id
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
          RETURNING *`,
          [
            generateId('JRN'),
            journalNumber.slice(0, 60),
            publishDate,
            tmNumber.slice(0, 80),
            markName.slice(0, 200),
            niceClass.slice(0, 20),
            applicantName.slice(0, 180),
            pageNumber.slice(0, 40),
            matchedCase ? String(matchedCase.id) : null,
            matchedCase ? String(matchedCase.case_ref) : '',
            confidence,
            matchedCase ? 'suggested' : 'unmatched',
            String(body.notes || '').trim().slice(0, 800),
            user.uid,
          ]
        );
        return resRow.rows[0];
      });

      sendJson(res, mapJournalRow(inserted), 201, cors);
      return;
    }

    const journalConfirmMatch = path.match(/^\/api\/journals\/([A-Za-z0-9_-]+)\/confirm$/);
    if (journalConfirmMatch && method === 'POST') {
      requireRole(user, EDITORS);
      const journalId = journalConfirmMatch[1];
      const body = await readJsonBody(req);
      const caseId = String(body.caseId || '').trim();
      if (!isValidId(caseId)) throw new HttpError(400, 'Valid caseId is required.');

      const result = await withTransaction(async (client) => {
        const jRes = await client.query('SELECT * FROM journals WHERE id = $1 FOR UPDATE', [journalId]);
        if (jRes.rows.length === 0) throw new HttpError(404, 'Journal entry not found.');
        const cRes = await client.query('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
        if (cRes.rows.length === 0) throw new HttpError(404, 'Case not found.');
        const j = jRes.rows[0];
        const c = cRes.rows[0];

        const updJ = await client.query(
          `UPDATE journals SET
            matched_case_id = $2, matched_case_ref = $3,
            match_confidence = 100, match_status = 'confirmed', updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [journalId, caseId, String(c.case_ref)]
        );
        const updC = await client.query(
          `UPDATE cases SET
            journal_number = $2, journal_date = COALESCE($3, CURRENT_DATE),
            journal_page = $4, updated_by = $5, updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [caseId, String(j.journal_number), j.publish_date ? dateStr(j.publish_date) : null, String(j.page_number || ''), user.displayName]
        );
        await writeAudit(client, user, {
          caseId,
          caseRef: String(c.case_ref),
          module: 'journals',
          action: 'JOURNAL_MATCH_CONFIRMED',
          summary: `Confirmed Journal #${j.journal_number} publication match for ${c.case_ref}.`,
        });
        return { journal: updJ.rows[0], caseRow: updC.rows[0] };
      });

      sendJson(
        res,
        { journal: mapJournalRow(result.journal), caseItem: mapCaseRow(result.caseRow) },
        200,
        cors
      );
      return;
    }

    // ---- SAVED VIEWS ----
    if (path === '/api/saved-views' && method === 'GET') {
      const rows =
        user.role === 'admin'
          ? await sql`SELECT * FROM saved_views ORDER BY created_at DESC LIMIT 100`
          : await sql`SELECT * FROM saved_views WHERE user_id = ${user.uid} OR is_shared = TRUE ORDER BY created_at DESC LIMIT 100`;
      sendJson(res, { items: rows.map(mapSavedViewRow) }, 200, cors);
      return;
    }

    if (path === '/api/saved-views' && method === 'POST') {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim().slice(0, 100);
      if (!name) throw new HttpError(400, 'Saved view name is required.');
      const filters = body.filters && typeof body.filters === 'object' ? body.filters : {};
      const isShared = Boolean(body.isShared) && (user.role === 'admin' || user.role === 'manager');
      const rows = await sql`
        INSERT INTO saved_views (id, name, user_id, is_shared, filters)
        VALUES (${generateId('VW')}, ${name}, ${user.uid}, ${isShared}, ${JSON.stringify(filters)}::jsonb)
        RETURNING *
      `;
      sendJson(res, mapSavedViewRow(rows[0]), 201, cors);
      return;
    }

    const viewDelMatch = path.match(/^\/api\/saved-views\/([A-Za-z0-9_-]+)$/);
    if (viewDelMatch && method === 'DELETE') {
      const viewId = viewDelMatch[1];
      const existing = await sql`SELECT id, user_id FROM saved_views WHERE id = ${viewId} LIMIT 1`;
      if (existing.length === 0) throw new HttpError(404, 'Saved view not found.');
      if (String(existing[0].user_id) !== user.uid && user.role !== 'admin') {
        throw new HttpError(403, 'You can only delete your own saved views.');
      }
      await sql`DELETE FROM saved_views WHERE id = ${viewId}`;
      sendJson(res, { deleted: true, id: viewId }, 200, cors);
      return;
    }

    // ---- NOTIFICATIONS ----
    if (path === '/api/notifications' && method === 'GET') {
      const rows =
        user.role === 'admin'
          ? await sql`SELECT * FROM notifications ORDER BY created_at DESC LIMIT 100`
          : await sql`SELECT * FROM notifications WHERE user_id = ${user.uid} ORDER BY created_at DESC LIMIT 100`;
      sendJson(res, { items: rows.map(mapNotificationRow) }, 200, cors);
      return;
    }

    const notifReadMatch = path.match(/^\/api\/notifications\/([A-Za-z0-9_-]+)\/read$/);
    if (notifReadMatch && method === 'PATCH') {
      const notifId = notifReadMatch[1];
      const rows = await sql`
        UPDATE notifications SET read = TRUE
        WHERE id = ${notifId} AND (user_id = ${user.uid} OR ${user.role === 'admin'})
        RETURNING *
      `;
      if (rows.length === 0) throw new HttpError(404, 'Notification not found.');
      sendJson(res, mapNotificationRow(rows[0]), 200, cors);
      return;
    }

    // ---- AUDIT LOGS (Strictly Read-Only API) ----
    if (path === '/api/audit' && method === 'GET') {
      const { page, limit, offset } = parsePagination(url, 50, 200);
      const caseId = (url.searchParams.get('caseId') || '').trim();
      const [countRows, rows] = await Promise.all([
        caseId
          ? sql`SELECT COUNT(*)::int AS total FROM audit_logs WHERE case_id = ${caseId}`
          : sql`SELECT COUNT(*)::int AS total FROM audit_logs`,
        caseId
          ? sql`SELECT * FROM audit_logs WHERE case_id = ${caseId} ORDER BY created_at DESC, id ASC LIMIT ${limit} OFFSET ${offset}`
          : sql`SELECT * FROM audit_logs ORDER BY created_at DESC, id ASC LIMIT ${limit} OFFSET ${offset}`,
      ]);
      const total = Number(countRows[0]?.total || 0);
      sendJson(
        res,
        { items: rows.map(mapAuditRow), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
        200,
        cors
      );
      return;
    }

    // ---- SETTINGS ----
    if (path === '/api/settings' && method === 'GET') {
      const rows = await sql`SELECT * FROM system_settings WHERE id = 'workspace' LIMIT 1`;
      sendJson(res, rows[0] ? mapSettingsRow(rows[0]) : null, 200, cors);
      return;
    }

    if (path === '/api/settings' && method === 'PUT') {
      requireRole(user, ['admin']);
      const body = await readJsonBody(req);
      const sheetsUrl = String(body.googleSheetsUrl || '').trim();
      const driveUrl = String(body.driveFolderUrl || '').trim();
      if (sheetsUrl && !isSafeHttpUrl(sheetsUrl)) throw new HttpError(400, 'Invalid Google Sheets URL.');
      if (driveUrl && !isSafeHttpUrl(driveUrl)) throw new HttpError(400, 'Invalid Google Drive URL.');

      const rows = await sql`
        UPDATE system_settings SET
          firm_name = ${String(body.firmName || 'BRANDEX LAW ASSOCIATE').trim().slice(0, 180)},
          currency = ${String(body.currency || 'PKR').trim().toUpperCase().slice(0, 12)},
          default_s1_fee = ${asNonNegNumber(body.defaultS1Fee)},
          default_s2_fee = ${asNonNegNumber(body.defaultS2Fee)},
          default_s3_fee = ${asNonNegNumber(body.defaultS3Fee)},
          default_s4_fee = ${asNonNegNumber(body.defaultS4Fee)},
          default_delivery_fee = ${asNonNegNumber(body.defaultDeliveryFee)},
          deadline_warning_days = ${Math.max(1, Math.min(365, Math.floor(Number(body.deadlineWarningDays) || 14)))},
          google_sheets_url = ${sheetsUrl},
          drive_folder_url = ${driveUrl},
          updated_by = ${user.displayName},
          updated_at = NOW()
        WHERE id = 'workspace'
        RETURNING *
      `;
      sendJson(res, mapSettingsRow(rows[0]), 200, cors);
      return;
    }

    // ---- USERS (Admin/Manager view; Admin updates role) ----
    if (path === '/api/users' && method === 'GET') {
      if (user.role === 'admin' || user.role === 'manager') {
        const rows = await sql`SELECT * FROM users ORDER BY created_at ASC LIMIT 200`;
        sendJson(res, { items: rows.map(mapUserRow) }, 200, cors);
        return;
      }
      sendJson(res, { items: [user] }, 200, cors);
      return;
    }

    const userPatchMatch = path.match(/^\/api\/users\/([A-Za-z0-9_-]+)$/);
    if (userPatchMatch && method === 'PATCH') {
      requireRole(user, ['admin']);
      const targetUid = userPatchMatch[1];
      const body = await readJsonBody(req);
      const role = String(body.role || '') as UserRole;
      const active = typeof body.active === 'boolean' ? body.active : true;
      if (!['admin', 'manager', 'associate', 'finance', 'viewer'].includes(role)) {
        throw new HttpError(400, 'Invalid role.');
      }
      if (targetUid === user.uid && (role !== 'admin' || !active)) {
        throw new HttpError(409, 'You cannot remove your own admin access.');
      }
      const updated = await withTransaction(async (client) => {
        const resRow = await client.query(
          `UPDATE users SET role = $2, active = $3, updated_at = NOW() WHERE uid = $1 RETURNING *`,
          [targetUid, role, active]
        );
        if (resRow.rows.length === 0) throw new HttpError(404, 'User not found.');
        await writeAudit(client, user, {
          module: 'settings',
          action: 'ROLE_UPDATED',
          summary: `Updated ${resRow.rows[0].email} role to ${role} (active: ${active}).`,
          fieldChanged: 'role',
          newValue: role,
        });
        return resRow.rows[0];
      });
      sendJson(res, mapUserRow(updated), 200, cors);
      return;
    }

    // ---- ADMIN LEGACY SAMPLE CLEANUP ----
    if (path === '/api/admin/sample-data' && method === 'DELETE') {
      requireRole(user, ['admin']);
      const removedCount = await withTransaction(async (client) => {
        let count = 0;
        const r1 = await client.query(`DELETE FROM documents WHERE id LIKE '%-SAMPLE-%'`);
        count += r1.rowCount || 0;
        const r2 = await client.query(`DELETE FROM oppositions WHERE id LIKE '%-SAMPLE-%'`);
        count += r2.rowCount || 0;
        const r3 = await client.query(`DELETE FROM journals WHERE id LIKE '%-SAMPLE-%'`);
        count += r3.rowCount || 0;
        const r4 = await client.query(`DELETE FROM ledger_entries WHERE id LIKE '%-SAMPLE-%'`);
        count += r4.rowCount || 0;
        const r5 = await client.query(`DELETE FROM cases WHERE id LIKE '%-SAMPLE-%'`);
        count += r5.rowCount || 0;
        const r6 = await client.query(`DELETE FROM clients WHERE id LIKE '%-SAMPLE-%'`);
        count += r6.rowCount || 0;
        if (count > 0) {
          await writeAudit(client, user, {
            module: 'settings',
            action: 'SAMPLE_DATA_REMOVED',
            summary: `Removed ${count} legacy sample records from database.`,
          });
        }
        return count;
      });
      sendJson(res, { removedCount }, 200, cors);
      return;
    }

    sendJson(res, { error: `Route not found: ${method} ${path}` }, 404, cors);
  } catch (err) {
    sendError(res, err, cors);
  }
}
