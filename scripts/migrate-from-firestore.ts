/**
 * Firestore -> Neon PostgreSQL (+ R2 export manifest) migration utility.
 *
 * Usage (run locally outside Git with env vars set — never commit secrets):
 *   1. Export your existing Firestore JSON dump to ./tmp/firestore-export.json
 *      (containing arrays for: users, clients, cases, casePlans, ledger,
 *       oppositions, journals, documents, auditLogs, savedViews, notifications, settings).
 *   2. Dry-run (default, makes zero writes):
 *        node --import tsx scripts/migrate-from-firestore.ts ./tmp/firestore-export.json
 *   3. Commit to Neon PostgreSQL + extract legacy base64 files into ./tmp/r2-upload/:
 *        DATABASE_URL="postgres://..." node --import tsx scripts/migrate-from-firestore.ts ./tmp/firestore-export.json --commit
 *   4. Upload files listed in ./tmp/r2-upload/manifest.json to your private R2 bucket:
 *        wrangler r2 object put brandex-nexus-private-docs/<objectKey> --file ./tmp/r2-upload/<localFile>
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Pool } from '@neondatabase/serverless';

interface ExportBundle {
  users?: Array<Record<string, unknown>>;
  clients?: Array<Record<string, unknown>>;
  cases?: Array<Record<string, unknown>>;
  casePlans?: Array<Record<string, unknown>>;
  ledger?: Array<Record<string, unknown>>;
  oppositions?: Array<Record<string, unknown>>;
  journals?: Array<Record<string, unknown>>;
  documents?: Array<Record<string, unknown>>;
  auditLogs?: Array<Record<string, unknown>>;
  settings?: Array<Record<string, unknown>>;
}

function asDate(v: unknown): string | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  const s = v.trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function asTs(v: unknown): string {
  if (typeof v === 'string' && v.trim()) {
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return new Date().toISOString();
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function decodeDataUrl(dataUrl: string): { mime: string; bytes: Buffer; ext: string } | null {
  const m = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!m) return null;
  const mime = m[1];
  const bytes = Buffer.from(m[2], 'base64');
  const extMap: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/svg+xml': 'svg',
    'application/pdf': 'pdf',
  };
  return { mime, bytes, ext: extMap[mime] || 'bin' };
}

async function main() {
  const inputPath = process.argv[2];
  const commit = process.argv.includes('--commit');
  if (!inputPath) {
    console.error('Usage: node --import tsx scripts/migrate-from-firestore.ts <export.json> [--commit]');
    process.exit(1);
  }

  const resolvedInput = path.resolve(inputPath);
  const raw = fs.readFileSync(resolvedInput, 'utf8');
  const data = JSON.parse(raw) as ExportBundle;

  const summary = {
    users: (data.users || []).length,
    clients: (data.clients || []).length,
    cases: (data.cases || []).length,
    casePlans: (data.casePlans || []).length,
    ledger: (data.ledger || []).length,
    oppositions: (data.oppositions || []).length,
    journals: (data.journals || []).length,
    documents: (data.documents || []).length,
    auditLogs: (data.auditLogs || []).length,
  };

  console.log('Migration bundle summary:', summary);
  console.log(`Mode: ${commit ? 'COMMIT (writing to Neon)' : 'DRY-RUN (no writes)'}`);

  if (!commit) {
    console.log('Dry-run complete. Re-run with --commit and DATABASE_URL set to execute migration.');
    return;
  }

  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    throw new Error('DATABASE_URL environment variable is required with --commit.');
  }

  const r2OutDir = path.resolve('tmp', 'r2-upload');
  fs.mkdirSync(r2OutDir, { recursive: true });
  const r2Manifest: Array<{ docId: string; objectKey: string; localFile: string; mimeType: string; sha256: string }> = [];

  const pool = new Pool({ connectionString: dbUrl });
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    for (const u of data.users || []) {
      await client.query(
        `INSERT INTO users (uid, email, display_name, title, role, active, photo_url, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (uid) DO NOTHING`,
        [
          String(u.uid || u.id),
          String(u.email || '').toLowerCase(),
          String(u.displayName || 'Brandex User'),
          String(u.title || ''),
          String(u.role || 'viewer'),
          u.active !== false,
          String(u.photoURL || ''),
          asTs(u.createdAt),
          asTs(u.updatedAt),
        ]
      );
    }

    for (const cl of data.clients || []) {
      await client.query(
        `INSERT INTO clients (id, client_code, name, company_name, email, phone, city, country, address, notes, owner_id, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         ON CONFLICT (id) DO NOTHING`,
        [
          String(cl.id),
          String(cl.clientCode),
          String(cl.name),
          String(cl.companyName || ''),
          String(cl.email || ''),
          String(cl.phone || ''),
          String(cl.city || ''),
          String(cl.country || ''),
          String(cl.address || ''),
          String(cl.notes || ''),
          String(cl.ownerId),
          asTs(cl.createdAt),
          asTs(cl.updatedAt),
        ]
      );
    }

    for (const c of data.cases || []) {
      await client.query(
        `INSERT INTO cases (
          id, case_ref, tm_number, mark_name, mark_type, nice_class, city, jurisdiction,
          client_id, client_name, client_code, stage, sub_stage, priority,
          filing_date, internal_deadline, statutory_deadline, journal_number, journal_date, journal_page, tags,
          s1_fee, s1_paid, s1_cleared, s2_fee, s2_paid, s2_cleared,
          s3_fee, s3_paid, s3_cleared, s4_fee, s4_paid, s4_cleared,
          delivery_fee, delivery_paid, delivery_cleared, rec_fee, case_opening_fee,
          delivery_confirmed, delivery_confirmed_at, courier_name, delivery_tracking_no, delivered_to,
          certificate_number, certificate_date, stopped_reason, stopped_at, stopped_by,
          notes, owner_id, created_by, updated_by, created_at, updated_at
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,
          $22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36,0,0,
          $37,$38,$39,$40,$41,$42,$43,$44,$45,$46,$47,$48,$49,$50,$51,$52
        ) ON CONFLICT (id) DO NOTHING`,
        [
          String(c.id), String(c.caseRef), String(c.tmNumber || ''), String(c.markName),
          String(c.markType || 'Word'), String(c.niceClass || ''), String(c.city || ''),
          String(c.jurisdiction || 'Pakistan IPO'), String(c.clientId), String(c.clientName || ''),
          String(c.clientCode || ''), String(c.stage), String(c.subStage), String(c.priority || 'Normal'),
          asDate(c.filingDate), asDate(c.internalDeadline), asDate(c.statutoryDeadline),
          String(c.journalNumber || ''), asDate(c.journalDate), String(c.journalPage || ''),
          Array.isArray(c.tags) ? c.tags.map(String).slice(0, 10) : [],
          num(c.s1Fee), num(c.s1Paid), Boolean(c.s1Cleared),
          num(c.s2Fee), num(c.s2Paid), Boolean(c.s2Cleared),
          num(c.s3Fee), num(c.s3Paid), Boolean(c.s3Cleared),
          num(c.s4Fee), num(c.s4Paid), Boolean(c.s4Cleared),
          num(c.deliveryFee), num(c.deliveryPaid), Boolean(c.deliveryCleared),
          Boolean(c.deliveryConfirmed), c.deliveryConfirmedAt ? asTs(c.deliveryConfirmedAt) : null,
          String(c.courierName || ''), String(c.deliveryTrackingNo || ''), String(c.deliveredTo || ''),
          String(c.certificateNumber || ''), asDate(c.certificateDate),
          String(c.stoppedReason || ''), c.stoppedAt ? asTs(c.stoppedAt) : null, String(c.stoppedBy || ''),
          String(c.notes || ''), String(c.ownerId), String(c.createdBy || ''), String(c.updatedBy || ''),
          asTs(c.createdAt), asTs(c.updatedAt),
        ]
      );
    }

    // Migrate documents by extracting base64 payloads into tmp/r2-upload/ (zero base64 stored in Postgres!)
    for (const d of data.documents || []) {
      const docId = String(d.id);
      const caseId = String(d.caseId);
      const dataUrl = typeof d.contentDataUrl === 'string' ? d.contentDataUrl : '';
      const extUrl = typeof d.externalUrl === 'string' ? d.externalUrl : '';

      if (dataUrl.startsWith('data:')) {
        const decoded = decodeDataUrl(dataUrl);
        if (!decoded) continue;
        const sha = crypto.createHash('sha256').update(decoded.bytes).digest('hex');
        const objectKey = `cases/${caseId}/${docId}.${decoded.ext}`;
        const localFile = `${docId}.${decoded.ext}`;
        fs.writeFileSync(path.join(r2OutDir, localFile), decoded.bytes);
        r2Manifest.push({ docId, objectKey, localFile, mimeType: decoded.mime, sha256: sha });

        await client.query(
          `INSERT INTO documents (
            id, case_id, case_ref, stage, sub_stage, category, file_name,
            mime_type, file_size, storage_backend, object_key, sha256_hex,
            notes, uploaded_by, owner_id, created_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'r2',$10,$11,$12,$13,$14,$15)
          ON CONFLICT (id) DO NOTHING`,
          [
            docId, caseId, String(d.caseRef || ''), String(d.stage || 'stage_1'),
            String(d.subStage || ''), String(d.category || 'Document'), String(d.fileName || localFile),
            decoded.mime, decoded.bytes.length, objectKey, sha,
            String(d.notes || ''), String(d.uploadedBy || ''), String(d.ownerId), asTs(d.createdAt),
          ]
        );
      } else if (extUrl) {
        await client.query(
          `INSERT INTO documents (
            id, case_id, case_ref, stage, sub_stage, category, file_name,
            storage_backend, external_url, notes, uploaded_by, owner_id, created_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,'external',$8,$9,$10,$11,$12)
          ON CONFLICT (id) DO NOTHING`,
          [
            docId, caseId, String(d.caseRef || ''), String(d.stage || 'stage_1'),
            String(d.subStage || ''), String(d.category || 'Document'), String(d.fileName || 'External Link'),
            extUrl, String(d.notes || ''), String(d.uploadedBy || ''), String(d.ownerId), asTs(d.createdAt),
          ]
        );
      }
    }

    for (const l of data.ledger || []) {
      if (l.ledgerType === 'agent') continue;
      await client.query(
        `INSERT INTO ledger_entries (
          id, case_id, case_ref, ledger_type, category, entry_kind, amount, status,
          receipt_number, payment_method, party_id, party_name, reference_note,
          recorded_by, entry_date, owner_id, created_at, updated_at
        ) VALUES ($1,$2,$3,'client',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,COALESCE($14,CURRENT_DATE),$15,$16,$17)
        ON CONFLICT (id) DO NOTHING`,
        [
          String(l.id), String(l.caseId), String(l.caseRef),
          String(l.category === 'AGENT_FEE' || l.category === 'AGENT_EXPENSE' ? 'OTHER' : l.category),
          String(l.entryKind), num(l.amount), String(l.status),
          String(l.receiptNumber || ''), String(l.paymentMethod || ''),
          String(l.partyId || ''), String(l.partyName || ''), String(l.referenceNote || ''),
          String(l.recordedBy || ''), asDate(l.entryDate), String(l.ownerId),
          asTs(l.createdAt), asTs(l.updatedAt),
        ]
      );
    }

    for (const a of data.auditLogs || []) {
      await client.query(
        `INSERT INTO audit_logs (
          id, case_id, case_ref, module, action, summary,
          field_changed, previous_value, new_value, correction_reason,
          actor_uid, actor_name, actor_email, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
        ON CONFLICT (id) DO NOTHING`,
        [
          String(a.id), a.caseId ? String(a.caseId) : null, String(a.caseRef || ''),
          String(a.module || 'system'), String(a.action || 'MIGRATED'), String(a.summary || ''),
          String(a.fieldChanged || ''), String(a.previousValue || ''), String(a.newValue || ''),
          String(a.correctionReason || ''), String(a.actorUid || ''),
          String(a.actorName || ''), String(a.actorEmail || ''), asTs(a.createdAt),
        ]
      );
    }

    await client.query('COMMIT');
    fs.writeFileSync(path.join(r2OutDir, 'manifest.json'), JSON.stringify(r2Manifest, null, 2));
    console.log(`Migration committed. Extracted ${r2Manifest.length} binary files to ${r2OutDir}/manifest.json for R2 upload.`);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
