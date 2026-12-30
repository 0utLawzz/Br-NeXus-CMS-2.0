import type { PoolClient } from '@neondatabase/serverless';
import type { CaseStage, UserRole } from '../src/types/cms';
import { authenticateRequest, requireRole } from './auth';
import { getSql, withTransaction } from './db';
import {
  HttpError,
  errorResponse,
  getCorsHeaders,
  jsonResponse,
  parsePagination,
  type AuthUser,
  type Env,
} from './env';
import {
  ALLOWED_UPLOAD_MIME_TYPES,
  MAX_UPLOAD_BYTES,
  asNonNegNumber,
  asNullableDate,
  assertStageTransitionAllowed,
  dateStr,
  generateId,
  isSafeHttpUrl,
  isValidId,
  iso,
  mapCaseRow,
  mapClientRow,
  mapDocumentRow,
  mapLedgerRow,
  safeExtFromMime,
  sanitizeFileName,
} from './mappers';

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new HttpError(400, 'Request body must be a JSON object.');
    }
    return body as Record<string, unknown>;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, 'Invalid JSON payload.');
  }
}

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
    const cleared = fee > 0 ? paid >= fee : paid > 0;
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

const CORRECTION_COLUMN_ALLOWLIST: Record<string, string> = {
  tmNumber: 'tm_number',
  markName: 'mark_name',
  niceClass: 'nice_class',
  city: 'city',
  filingDate: 'filing_date',
  statutoryDeadline: 'statutory_deadline',
  internalDeadline: 'internal_deadline',
  journalNumber: 'journal_number',
  notes: 'notes',
};

const ALL_STAFF: UserRole[] = ['admin', 'manager', 'associate', 'finance', 'viewer'];
const EDITORS: UserRole[] = ['admin', 'manager', 'associate'];
const FINANCE: UserRole[] = ['admin', 'manager', 'finance'];
const MANAGERS: UserRole[] = ['admin', 'manager'];

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const cors = getCorsHeaders(request, env);

    // Serve SPA assets directly for non-API routes
    if (!url.pathname.startsWith('/api/')) {
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return new Response('Not Found', { status: 404 });
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const path = url.pathname.replace(/\/+$/, '');
    const method = request.method.toUpperCase();

    try {
      // Public health check
      if (path === '/api/health' && method === 'GET') {
        return jsonResponse({ ok: true, runtime: 'cloudflare-workers', db: 'neon-postgres' }, 200, cors);
      }

      // Authenticate all remaining API endpoints
      const user = await authenticateRequest(request, env);
      requireRole(user, ALL_STAFF);
      const sql = getSql(env);

      // ---- Current User Profile ----
      if (path === '/api/me' && method === 'GET') {
        return jsonResponse({ id: user.uid, ...user }, 200, cors);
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
                (stage = 'stage_1' AND NOT s1_cleared) OR
                (stage = 'stage_2' AND NOT s2_cleared) OR
                (stage = 'stage_3' AND NOT s3_cleared) OR
                (stage = 'stage_4' AND (NOT s4_cleared OR NOT delivery_cleared))
              ) AS blocked_cases,
              (SELECT COALESCE(SUM(amount), 0) FROM ledger_entries
                WHERE ledger_type = 'client' AND entry_kind = 'receipt' AND status <> 'void') AS client_paid,
              (SELECT COALESCE(SUM(GREATEST(0,
                (s1_fee + s2_fee + s3_fee + s4_fee + delivery_fee) -
                (s1_paid + s2_paid + s3_paid + s4_paid + delivery_paid)
              )), 0) FROM cases WHERE stage <> 'stopped') AS client_outstanding,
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
        return jsonResponse(
          {
            totalCases: Number(kpi.total_cases || 0),
            activeCases: Number(kpi.active_cases || 0),
            completedCases: Number(kpi.completed_cases || 0),
            blockedCases: Number(kpi.blocked_cases || 0),
            clientPaid: Number(kpi.client_paid || 0),
            clientOutstanding: Number(kpi.client_outstanding || 0),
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
        return jsonResponse(
          { items: rows.map(mapClientRow), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
          200,
          cors
        );
      }

      if (path === '/api/clients' && method === 'POST') {
        requireRole(user, EDITORS);
        const body = await readJson(request);
        const name = String(body.name || '').trim();
        const clientCode = String(body.clientCode || '').trim().toUpperCase();
        if (name.length < 2) throw new HttpError(400, 'Client name is required (min 2 chars).');
        if (!/^[A-Za-z0-9_-]{2,40}$/.test(clientCode)) {
          throw new HttpError(400, 'Client code must be 2–40 letters, digits, hyphens, or underscores.');
        }
        const id = generateId('CLI');
        const created = await withTransaction(env, async (client) => {
          const res = await client.query(
            `INSERT INTO clients (
              id, client_code, name, company_name, email, phone, city, country, address, notes, owner_id
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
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
              String(body.notes || '').trim().slice(0, 1000),
              user.uid,
            ]
          );
          await writeAudit(client, user, {
            module: 'clients',
            action: 'CLIENT_CREATED',
            summary: `Created client ${clientCode} (${name}).`,
          });
          return res.rows[0];
        });
        return jsonResponse(mapClientRow(created), 201, cors);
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
          const digits = search.replace(/\D/g, '');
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
          whereClauses.push(`(stage = 'completed' OR (s1_cleared AND s2_cleared AND s3_cleared AND s4_cleared AND delivery_cleared))`);
        } else if (paymentStatus === 'blocked') {
          whereClauses.push(`(
            (stage = 'stage_1' AND NOT s1_cleared) OR
            (stage = 'stage_2' AND NOT s2_cleared) OR
            (stage = 'stage_3' AND NOT s3_cleared) OR
            (stage = 'stage_4' AND (NOT s4_cleared OR NOT delivery_cleared))
          )`);
        }

        const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';
        const result = await withTransaction(env, async (client) => {
          const countRes = await client.query(`SELECT COUNT(*)::int AS total FROM cases ${whereSql}`, params);
          const listParams = [...params, limit, offset];
          const rowsRes = await client.query(
            `SELECT * FROM cases ${whereSql} ORDER BY updated_at DESC, id ASC LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
            listParams
          );
          return { total: Number(countRes.rows[0]?.total || 0), rows: rowsRes.rows };
        });

        return jsonResponse(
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
      }

      if (path === '/api/cases' && method === 'POST') {
        requireRole(user, EDITORS);
        const body = await readJson(request);
        const caseRef = String(body.caseRef || '').trim().toUpperCase();
        const markName = String(body.markName || '').trim();
        const clientId = String(body.clientId || '').trim();
        if (!/^[A-Za-z0-9_-]{3,60}$/.test(caseRef)) {
          throw new HttpError(400, 'Valid unique caseRef (3–60 chars) is required.');
        }
        if (!markName) throw new HttpError(400, 'Mark name is required.');
        if (!isValidId(clientId)) throw new HttpError(400, 'Valid clientId is required.');

        const created = await withTransaction(env, async (client) => {
          const cRes = await client.query('SELECT id, name, company_name, client_code FROM clients WHERE id = $1', [clientId]);
          if (cRes.rows.length === 0) throw new HttpError(404, 'Client not found.');
          const cl = cRes.rows[0];
          const clientLabel = String(cl.company_name || cl.name);
          const id = generateId('CASE');
          const tags = Array.isArray(body.tags)
            ? body.tags.map((t) => String(t).trim().slice(0, 40)).filter(Boolean).slice(0, 10)
            : [];

          const inserted = await client.query(
            `INSERT INTO cases (
              id, case_ref, tm_number, mark_name, mark_type, nice_class, city, jurisdiction,
              client_id, client_name, client_code, stage, sub_stage, priority,
              filing_date, internal_deadline, statutory_deadline, tags,
              s1_fee, s2_fee, s3_fee, s4_fee, delivery_fee,
              rec_fee, case_opening_fee, notes, owner_id, created_by, updated_by
            ) VALUES (
              $1,$2,$3,$4,$5,$6,$7,$8,
              $9,$10,$11,'stage_1',$12,$13,
              $14,$15,$16,$17,
              $18,$19,$20,$21,$22,
              0,0,$23,$24,$25,$25
            ) RETURNING *`,
            [
              id,
              caseRef,
              String(body.tmNumber || '').trim().slice(0, 80),
              markName.slice(0, 200),
              ['Word', 'Device', 'Combined', 'Copyright'].includes(String(body.markType)) ? String(body.markType) : 'Word',
              String(body.niceClass || '').trim().slice(0, 20),
              String(body.city || '').trim().slice(0, 100),
              String(body.jurisdiction || 'Pakistan IPO').trim().slice(0, 100),
              clientId,
              clientLabel,
              String(cl.client_code),
              ['application_filed', 'examination', 'acknowledgement'].includes(String(body.subStage)) ? String(body.subStage) : 'application_filed',
              ['Normal', 'High', 'Urgent'].includes(String(body.priority)) ? String(body.priority) : 'Normal',
              asNullableDate(body.filingDate),
              asNullableDate(body.internalDeadline),
              asNullableDate(body.statutoryDeadline),
              tags,
              asNonNegNumber(body.s1Fee),
              asNonNegNumber(body.s2Fee),
              asNonNegNumber(body.s3Fee),
              asNonNegNumber(body.s4Fee),
              asNonNegNumber(body.deliveryFee),
              String(body.notes || '').trim().slice(0, 2000),
              user.uid,
              user.displayName,
            ]
          );

          await writeAudit(client, user, {
            caseId: id,
            caseRef,
            module: 'cases',
            action: 'CASE_CREATED',
            summary: `Opened case ${caseRef} (${markName}) for ${clientLabel}.`,
          });

          return inserted.rows[0];
        });

        return jsonResponse(mapCaseRow(created), 201, cors);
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
        return jsonResponse(
          {
            caseItem: mapCaseRow(caseRows[0]),
            ledger: ledgerRows.map(mapLedgerRow),
            oppositions: oppRows,
            documents: docRows.map(mapDocumentRow),
            auditLogs: auditRows,
            plan: planRows[0] || null,
          },
          200,
          cors
        );
      }

      // Stage Transition (Transactional + Row Lock + Payment Gates)
      const transitionMatch = path.match(/^\/api\/cases\/([A-Za-z0-9_-]+)\/transition$/);
      if (transitionMatch && method === 'POST') {
        requireRole(user, EDITORS);
        const caseId = transitionMatch[1];
        const body = await readJson(request);
        const targetStage = String(body.targetStage || '') as CaseStage;
        const targetSubStage = String(body.targetSubStage || '').trim();
        const stoppedReason = String(body.stoppedReason || '').trim();

        const updated = await withTransaction(env, async (client) => {
          const prevRes = await client.query('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
          if (prevRes.rows.length === 0) throw new HttpError(404, 'Case not found.');
          const prev = prevRes.rows[0];
          assertStageTransitionAllowed(prev, targetStage, stoppedReason);

          const res = await client.query(
            `UPDATE cases SET
              stage = $2,
              sub_stage = $3,
              stopped_reason = CASE WHEN $2 = 'stopped' THEN $4 ELSE stopped_reason END,
              stopped_at = CASE WHEN $2 = 'stopped' THEN NOW() ELSE stopped_at END,
              stopped_by = CASE WHEN $2 = 'stopped' THEN $5 ELSE stopped_by END,
              updated_by = $5,
              updated_at = NOW()
             WHERE id = $1
             RETURNING *`,
            [caseId, targetStage, targetSubStage || targetStage, stoppedReason, user.displayName]
          );

          await writeAudit(client, user, {
            caseId,
            caseRef: String(prev.case_ref),
            module: 'cases',
            action: targetStage === 'stopped' ? 'CASE_STOPPED' : 'STAGE_TRANSITION',
            summary: `Moved ${prev.case_ref} from ${prev.stage} to ${targetStage} (${targetSubStage || targetStage}).`,
            fieldChanged: 'stage',
            previousValue: String(prev.stage),
            newValue: targetStage,
            correctionReason: targetStage === 'stopped' ? stoppedReason : '',
          });

          return res.rows[0];
        });

        return jsonResponse(mapCaseRow(updated), 200, cors);
      }

      // Sub-Stage Update
      const subStageMatch = path.match(/^\/api\/cases\/([A-Za-z0-9_-]+)\/substage$/);
      if (subStageMatch && method === 'PATCH') {
        requireRole(user, EDITORS);
        const caseId = subStageMatch[1];
        const body = await readJson(request);
        const subStage = String(body.subStage || '').trim();
        if (!subStage) throw new HttpError(400, 'subStage is required.');

        const updated = await withTransaction(env, async (client) => {
          const prevRes = await client.query('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
          if (prevRes.rows.length === 0) throw new HttpError(404, 'Case not found.');
          const prev = prevRes.rows[0];
          if (prev.stage === 'completed' || prev.stage === 'stopped') {
            throw new HttpError(409, 'Case is locked in a terminal state.');
          }
          const res = await client.query(
            `UPDATE cases SET sub_stage = $2, updated_by = $3, updated_at = NOW() WHERE id = $1 RETURNING *`,
            [caseId, subStage, user.displayName]
          );
          await writeAudit(client, user, {
            caseId,
            caseRef: String(prev.case_ref),
            module: 'cases',
            action: 'SUBSTAGE_UPDATED',
            summary: `Updated sub-stage to ${subStage}.`,
            fieldChanged: 'subStage',
            previousValue: String(prev.sub_stage),
            newValue: subStage,
          });
          return res.rows[0];
        });

        return jsonResponse(mapCaseRow(updated), 200, cors);
      }

      // Certificate & Dispatch Details
      const certMatch = path.match(/^\/api\/cases\/([A-Za-z0-9_-]+)\/certificate$/);
      if (certMatch && method === 'PATCH') {
        requireRole(user, EDITORS);
        const caseId = certMatch[1];
        const body = await readJson(request);

        const updated = await withTransaction(env, async (client) => {
          const prevRes = await client.query('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
          if (prevRes.rows.length === 0) throw new HttpError(404, 'Case not found.');
          const prev = prevRes.rows[0];
          if (prev.stage === 'completed' || prev.stage === 'stopped') {
            throw new HttpError(409, 'Case is locked in a terminal state.');
          }
          const confirmDelivery = body.deliveryConfirmed === true;
          const res = await client.query(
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
              confirmDelivery && prev.stage === 'stage_4' ? 'certificate_delivered' : null,
              user.displayName,
            ]
          );
          await writeAudit(client, user, {
            caseId,
            caseRef: String(prev.case_ref),
            module: 'certificates',
            action: confirmDelivery ? 'DELIVERY_CONFIRMED' : 'CERTIFICATE_UPDATED',
            summary: confirmDelivery ? 'Physical delivery confirmed.' : 'Certificate & courier details updated.',
          });
          return res.rows[0];
        });

        return jsonResponse(mapCaseRow(updated), 200, cors);
      }

      // Admin Audited Correction
      const corrMatch = path.match(/^\/api\/cases\/([A-Za-z0-9_-]+)\/correction$/);
      if (corrMatch && method === 'POST') {
        requireRole(user, ['admin']);
        const caseId = corrMatch[1];
        const body = await readJson(request);
        const field = String(body.field || '');
        const col = CORRECTION_COLUMN_ALLOWLIST[field];
        const reason = String(body.reason || '').trim();
        const value = String(body.value || '').trim();
        if (!col) throw new HttpError(400, 'Field is not eligible for controlled correction.');
        if (reason.length < 8) throw new HttpError(422, 'Audit reason must be at least 8 characters.');

        const updated = await withTransaction(env, async (client) => {
          const prevRes = await client.query('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
          if (prevRes.rows.length === 0) throw new HttpError(404, 'Case not found.');
          const prev = prevRes.rows[0];
          const prevVal = String(prev[col] ?? '');
          const dbVal = col.endsWith('_date') || col.endsWith('_deadline') ? asNullableDate(value) : value;

          const res = await client.query(
            `UPDATE cases SET ${col} = $2, updated_by = $3, updated_at = NOW() WHERE id = $1 RETURNING *`,
            [caseId, dbVal, user.displayName]
          );
          await writeAudit(client, user, {
            caseId,
            caseRef: String(prev.case_ref),
            module: 'cases',
            action: 'CONTROLLED_CORRECTION',
            summary: `Admin corrected ${field} on ${prev.case_ref}.`,
            fieldChanged: field,
            previousValue: prevVal,
            newValue: value,
            correctionReason: reason,
          });
          return res.rows[0];
        });

        return jsonResponse(mapCaseRow(updated), 200, cors);
      }

      // Case Plan GET / PUT
      const planMatch = path.match(/^\/api\/cases\/([A-Za-z0-9_-]+)\/plan$/);
      if (planMatch && method === 'GET') {
        const rows = await sql`SELECT * FROM case_plans WHERE case_id = ${planMatch[1]} LIMIT 1`;
        return jsonResponse(rows[0] || null, 200, cors);
      }
      if (planMatch && method === 'PUT') {
        requireRole(user, EDITORS);
        const caseId = planMatch[1];
        const body = await readJson(request);
        const saved = await withTransaction(env, async (client) => {
          const cRes = await client.query('SELECT case_ref FROM cases WHERE id = $1', [caseId]);
          if (cRes.rows.length === 0) throw new HttpError(404, 'Case not found.');
          const checklist = body.checklist && typeof body.checklist === 'object' && !Array.isArray(body.checklist)
            ? body.checklist
            : {};
          const res = await client.query(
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
          return res.rows[0];
        });
        return jsonResponse(saved, 200, cors);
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

        const result = await withTransaction(env, async (client) => {
          const countRes = await client.query(`SELECT COUNT(*)::int AS total FROM ledger_entries ${whereSql}`, params);
          const listParams = [...params, limit, offset];
          const rowsRes = await client.query(
            `SELECT * FROM ledger_entries ${whereSql} ORDER BY created_at DESC, id ASC LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
            listParams
          );
          return { total: Number(countRes.rows[0]?.total || 0), rows: rowsRes.rows };
        });

        return jsonResponse(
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
      }

      if (path === '/api/ledger' && method === 'POST') {
        requireRole(user, FINANCE);
        const body = await readJson(request);
        const caseId = String(body.caseId || '').trim();
        const category = String(body.category || '').trim();
        const entryKind = String(body.entryKind || '').trim();
        const amount = asNonNegNumber(body.amount, 0);
        const idempotencyKey = (request.headers.get('Idempotency-Key') || String(body.idempotencyKey || '')).trim() || null;

        if (!isValidId(caseId)) throw new HttpError(400, 'Valid caseId is required.');
        if (!['S1', 'S2', 'S3', 'S4', 'DELIVERY', 'OTHER'].includes(category)) {
          throw new HttpError(400, 'Invalid ledger category.');
        }
        if (!['request', 'receipt', 'disbursement', 'adjustment'].includes(entryKind)) {
          throw new HttpError(400, 'Invalid ledger entryKind.');
        }
        if (amount <= 0) throw new HttpError(400, 'Amount must be greater than zero.');

        const result = await withTransaction(env, async (client) => {
          if (idempotencyKey) {
            const dup = await client.query('SELECT * FROM ledger_entries WHERE idempotency_key = $1', [idempotencyKey]);
            if (dup.rows.length > 0) {
              const caseRes = await client.query('SELECT * FROM cases WHERE id = $1', [dup.rows[0].case_id]);
              return { entry: dup.rows[0], caseRow: caseRes.rows[0], replayed: true };
            }
          }

          const caseRes = await client.query('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
          if (caseRes.rows.length === 0) throw new HttpError(404, 'Case not found.');
          const caseRow = caseRes.rows[0];
          const status = ['pending', 'partial', 'cleared', 'void'].includes(String(body.status))
            ? String(body.status)
            : entryKind === 'receipt' || entryKind === 'disbursement'
            ? 'cleared'
            : 'pending';

          const id = generateId('LED');
          const inserted = await client.query(
            `INSERT INTO ledger_entries (
              id, case_id, case_ref, ledger_type, category, entry_kind, amount, status,
              receipt_number, payment_method, party_id, party_name, reference_note,
              recorded_by, entry_date, idempotency_key, owner_id
            ) VALUES ($1,$2,$3,'client',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,COALESCE($14,CURRENT_DATE),$15,$16)
            RETURNING *`,
            [
              id,
              caseId,
              String(caseRow.case_ref),
              category,
              entryKind,
              amount,
              status,
              String(body.receiptNumber || '').trim().slice(0, 80),
              String(body.paymentMethod || '').trim().slice(0, 80),
              String(body.partyId || '').trim().slice(0, 128),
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
            action: 'LEDGER_POSTED',
            summary: `Posted ${category} ${entryKind} of ${amount} on ${caseRow.case_ref}.`,
          });

          return { entry: inserted.rows[0], caseRow: updatedCase, replayed: false };
        });

        return jsonResponse(
          {
            entry: mapLedgerRow(result.entry),
            caseItem: mapCaseRow(result.caseRow),
            replayed: result.replayed,
          },
          result.replayed ? 200 : 201,
          cors
        );
      }

      const voidMatch = path.match(/^\/api\/ledger\/([A-Za-z0-9_-]+)\/void$/);
      if (voidMatch && method === 'PATCH') {
        requireRole(user, MANAGERS);
        const entryId = voidMatch[1];
        const result = await withTransaction(env, async (client) => {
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
        return jsonResponse({ entry: mapLedgerRow(result.entry), caseItem: mapCaseRow(result.caseRow) }, 200, cors);
      }

      // ---- DOCUMENTS (Private Cloudflare R2 Storage — ZERO Base64 in PostgreSQL) ----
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
        return jsonResponse(
          { items: rows.map(mapDocumentRow), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
          200,
          cors
        );
      }

      if (path === '/api/documents/upload' && method === 'POST') {
        requireRole(user, EDITORS);
        const form = await request.formData();
        const file = form.get('file');
        const caseId = String(form.get('caseId') || '').trim();
        const category = String(form.get('category') || 'Document').trim().slice(0, 80);
        const notes = String(form.get('notes') || '').trim().slice(0, 600);
        const customName = String(form.get('fileName') || '').trim();

        if (!isValidId(caseId)) throw new HttpError(400, 'Valid caseId is required.');
        if (!(file instanceof File)) throw new HttpError(400, 'File field is required.');
        if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
          throw new HttpError(413, 'File size must be between 1 byte and 15 MB.');
        }
        const mimeType = file.type || 'application/octet-stream';
        if (!ALLOWED_UPLOAD_MIME_TYPES.has(mimeType)) {
          throw new HttpError(415, 'Unsupported file type. Upload PNG, JPG, WEBP, SVG, PDF, CSV, DOC, or XLSX.');
        }

        const cRows = await sql`SELECT id, case_ref, stage, sub_stage FROM cases WHERE id = ${caseId} LIMIT 1`;
        if (cRows.length === 0) throw new HttpError(404, 'Case not found.');
        const targetCase = cRows[0];

        const bytes = await file.arrayBuffer();
        const digest = await sha256Hex(bytes);
        const fileName = sanitizeFileName(customName || file.name);
        const ext = safeExtFromMime(mimeType, fileName);
        const objectKey = `cases/${caseId}/${crypto.randomUUID()}.${ext}`;
        const docId = generateId('DOC');

        await env.DOCS_BUCKET.put(objectKey, bytes, {
          httpMetadata: {
            contentType: mimeType,
            contentDisposition: `attachment; filename="${fileName.replace(/"/g, '')}"`,
          },
          customMetadata: {
            caseId,
            caseRef: String(targetCase.case_ref),
            sha256: digest,
            uploadedBy: user.uid,
          },
        });

        try {
          const inserted = await withTransaction(env, async (client) => {
            const res = await client.query(
              `INSERT INTO documents (
                id, case_id, case_ref, stage, sub_stage, category, file_name,
                mime_type, file_size, storage_backend, object_key, sha256_hex,
                notes, uploaded_by, owner_id
              ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'r2',$10,$11,$12,$13,$14)
              RETURNING *`,
              [
                docId,
                caseId,
                String(targetCase.case_ref),
                String(targetCase.stage),
                String(targetCase.sub_stage),
                category,
                fileName,
                mimeType,
                file.size,
                objectKey,
                digest,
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
              summary: `Uploaded ${category}: ${fileName} (${file.size} bytes) to private R2 storage.`,
            });
            return res.rows[0];
          });
          return jsonResponse(mapDocumentRow(inserted), 201, cors);
        } catch (err) {
          await env.DOCS_BUCKET.delete(objectKey).catch(() => {});
          throw err;
        }
      }

      if (path === '/api/documents/link' && method === 'POST') {
        requireRole(user, EDITORS);
        const body = await readJson(request);
        const caseId = String(body.caseId || '').trim();
        const externalUrl = String(body.externalUrl || '').trim();
        const category = String(body.category || 'Document').trim().slice(0, 80);
        const fileName = sanitizeFileName(String(body.fileName || category));
        if (!isValidId(caseId)) throw new HttpError(400, 'Valid caseId is required.');
        if (!isSafeHttpUrl(externalUrl)) throw new HttpError(400, 'External URL must start with https:// or http://.');

        const inserted = await withTransaction(env, async (client) => {
          const cRes = await client.query('SELECT case_ref, stage, sub_stage FROM cases WHERE id = $1', [caseId]);
          if (cRes.rows.length === 0) throw new HttpError(404, 'Case not found.');
          const c = cRes.rows[0];
          const res = await client.query(
            `INSERT INTO documents (
              id, case_id, case_ref, stage, sub_stage, category, file_name,
              storage_backend, external_url, notes, uploaded_by, owner_id
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,'external',$8,$9,$10,$11)
            RETURNING *`,
            [
              generateId('DOC'),
              caseId,
              String(c.case_ref),
              String(c.stage),
              String(c.sub_stage),
              category,
              fileName,
              externalUrl,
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
          return res.rows[0];
        });
        return jsonResponse(mapDocumentRow(inserted), 201, cors);
      }

      const docDlMatch = path.match(/^\/api\/documents\/([A-Za-z0-9_-]+)\/download$/);
      if (docDlMatch && method === 'GET') {
        const docId = docDlMatch[1];
        const rows = await sql`SELECT * FROM documents WHERE id = ${docId} LIMIT 1`;
        if (rows.length === 0) throw new HttpError(404, 'Document not found.');
        const meta = rows[0];
        if (meta.storage_backend !== 'r2' || !meta.object_key) {
          throw new HttpError(400, 'Document is stored as an external link.');
        }
        const obj = await env.DOCS_BUCKET.get(String(meta.object_key));
        if (!obj) throw new HttpError(404, 'Stored file object not found.');

        const headers = new Headers(cors);
        headers.set('Content-Type', String(meta.mime_type || 'application/octet-stream'));
        const safeName = sanitizeFileName(String(meta.file_name)).replace(/"/g, '');
        const disposition = url.searchParams.get('inline') === '1' && !String(meta.mime_type).includes('svg')
          ? 'inline'
          : 'attachment';
        headers.set('Content-Disposition', `${disposition}; filename="${safeName}"`);
        headers.set('X-Content-Type-Options', 'nosniff');
        headers.set('Cache-Control', 'private, no-store');
        return new Response(obj.body, { status: 200, headers });
      }

      const docDelMatch = path.match(/^\/api\/documents\/([A-Za-z0-9_-]+)$/);
      if (docDelMatch && method === 'DELETE') {
        requireRole(user, MANAGERS);
        const docId = docDelMatch[1];
        const removed = await withTransaction(env, async (client) => {
          const prevRes = await client.query('SELECT * FROM documents WHERE id = $1 FOR UPDATE', [docId]);
          if (prevRes.rows.length === 0) throw new HttpError(404, 'Document not found.');
          const prev = prevRes.rows[0];
          await client.query('DELETE FROM documents WHERE id = $1', [docId]);
          await writeAudit(client, user, {
            caseId: String(prev.case_id),
            caseRef: String(prev.case_ref),
            module: 'documents',
            action: 'DOCUMENT_DELETED',
            summary: `Removed ${prev.category}: ${prev.file_name}.`,
          });
          return prev;
        });
        if (removed.storage_backend === 'r2' && removed.object_key) {
          await env.DOCS_BUCKET.delete(String(removed.object_key)).catch(() => {});
        }
        return jsonResponse({ deleted: true, id: docId }, 200, cors);
      }

      // ---- OPPOSITIONS ----
      if (path === '/api/oppositions' && method === 'GET') {
        const { page, limit, offset } = parsePagination(url, 50, 200);
        const [countRows, rows] = await Promise.all([
          sql`SELECT COUNT(*)::int AS total FROM oppositions`,
          sql`SELECT * FROM oppositions ORDER BY created_at DESC, id ASC LIMIT ${limit} OFFSET ${offset}`,
        ]);
        const total = Number(countRows[0]?.total || 0);
        return jsonResponse({ items: rows, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) }, 200, cors);
      }

      if (path === '/api/oppositions' && method === 'POST') {
        requireRole(user, EDITORS);
        const body = await readJson(request);
        const caseId = String(body.caseId || '').trim();
        const opponentName = String(body.opponentName || '').trim();
        if (!isValidId(caseId) || opponentName.length < 2) {
          throw new HttpError(400, 'Valid caseId and opponentName are required.');
        }
        const inserted = await withTransaction(env, async (client) => {
          const cRes = await client.query('SELECT case_ref FROM cases WHERE id = $1', [caseId]);
          if (cRes.rows.length === 0) throw new HttpError(404, 'Case not found.');
          const res = await client.query(
            `INSERT INTO oppositions (
              id, case_id, case_ref, opponent_name, opponent_counsel, notice_number,
              notice_date, statutory_deadline, status, owner_id
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'active',$9)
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
              user.uid,
            ]
          );
          await writeAudit(client, user, {
            caseId,
            caseRef: String(cRes.rows[0].case_ref),
            module: 'oppositions',
            action: 'OPPOSITION_LOGGED',
            summary: `Logged opposition by ${opponentName}.`,
          });
          return res.rows[0];
        });
        return jsonResponse(inserted, 201, cors);
      }

      // ---- JOURNALS ----
      if (path === '/api/journals' && method === 'GET') {
        const { page, limit, offset } = parsePagination(url, 50, 200);
        const [countRows, rows] = await Promise.all([
          sql`SELECT COUNT(*)::int AS total FROM journals`,
          sql`SELECT * FROM journals ORDER BY created_at DESC, id ASC LIMIT ${limit} OFFSET ${offset}`,
        ]);
        const total = Number(countRows[0]?.total || 0);
        return jsonResponse({ items: rows, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) }, 200, cors);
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
        return jsonResponse({ items: rows, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) }, 200, cors);
      }

      // ---- SETTINGS ----
      if (path === '/api/settings' && method === 'GET') {
        const rows = await sql`SELECT * FROM system_settings WHERE id = 'workspace' LIMIT 1`;
        const r = rows[0];
        return jsonResponse(
          r
            ? {
                id: 'workspace',
                firmName: String(r.firm_name),
                currency: String(r.currency),
                defaultS1Fee: Number(r.default_s1_fee),
                defaultS2Fee: Number(r.default_s2_fee),
                defaultS3Fee: Number(r.default_s3_fee),
                defaultS4Fee: Number(r.default_s4_fee),
                defaultDeliveryFee: Number(r.default_delivery_fee),
                deadlineWarningDays: Number(r.deadline_warning_days),
                googleSheetsUrl: String(r.google_sheets_url || ''),
                driveFolderUrl: String(r.drive_folder_url || ''),
                updatedBy: String(r.updated_by || ''),
                updatedAt: iso(r.updated_at),
              }
            : null,
          200,
          cors
        );
      }

      if (path === '/api/settings' && method === 'PUT') {
        requireRole(user, ['admin']);
        const body = await readJson(request);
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
        return jsonResponse(rows[0], 200, cors);
      }

      // ---- USERS (Admin/Manager view; Admin updates role) ----
      if (path === '/api/users' && method === 'GET') {
        if (user.role === 'admin' || user.role === 'manager') {
          const rows = await sql`SELECT * FROM users ORDER BY created_at ASC LIMIT 200`;
          return jsonResponse({ items: rows }, 200, cors);
        }
        return jsonResponse({ items: [user] }, 200, cors);
      }

      const userPatchMatch = path.match(/^\/api\/users\/([A-Za-z0-9_-]+)$/);
      if (userPatchMatch && method === 'PATCH') {
        requireRole(user, ['admin']);
        const targetUid = userPatchMatch[1];
        const body = await readJson(request);
        const role = String(body.role || '') as UserRole;
        const active = typeof body.active === 'boolean' ? body.active : true;
        if (!['admin', 'manager', 'associate', 'finance', 'viewer'].includes(role)) {
          throw new HttpError(400, 'Invalid role.');
        }
        if (targetUid === user.uid && (role !== 'admin' || !active)) {
          throw new HttpError(409, 'You cannot remove your own admin access.');
        }
        const updated = await withTransaction(env, async (client) => {
          const res = await client.query(
            `UPDATE users SET role = $2, active = $3, updated_at = NOW() WHERE uid = $1 RETURNING *`,
            [targetUid, role, active]
          );
          if (res.rows.length === 0) throw new HttpError(404, 'User not found.');
          await writeAudit(client, user, {
            module: 'settings',
            action: 'ROLE_UPDATED',
            summary: `Updated ${res.rows[0].email} role to ${role} (active: ${active}).`,
            fieldChanged: 'role',
            newValue: role,
          });
          return res.rows[0];
        });
        return jsonResponse(updated, 200, cors);
      }

      return jsonResponse({ error: `Route not found: ${method} ${path}` }, 404, cors);
    } catch (err) {
      return errorResponse(err, cors);
    }
  },
};
