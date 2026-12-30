# BRANDEX NEXUS CMS 2.0 — Neon PostgreSQL + Cloudflare Workers Migration Guide

Firebase remains **active and untouched** in the current preview so nothing is disrupted before cutover verification.

## Files Added
- `db/schema.sql` — Complete Neon PostgreSQL schema with:
  - Unique constraints on `clients.client_code`, `cases.case_ref`, non-void `(case_id, receipt_number)`, and journal entries
  - Database `CHECK` constraints enforcing `rec_fee = 0`, `case_opening_fee = 0`, stopped-case reason, and completed-case delivery/payment gates
  - Append-only trigger on `audit_logs`
  - Private object-storage metadata (`object_key`, `sha256_hex`) on `documents` — **zero base64 in database rows**
  - Indexes supporting paginated/targeted queries (no 200/400 record caps)
- `worker/index.ts`, `worker/auth.ts`, `worker/db.ts`, `worker/mappers.ts`, `worker/env.ts` — Cloudflare Workers `/api/*` backend:
  - Google OIDC ID-token verification via JWKS (`jose`) + optional Firebase ID-token bridge during dual-run cutover
  - Authorized accounts enforced (`net2outlawzz@gmail.com` admin; `brandex004@gmail.com`, `brandex786@gmail.com` viewer)
  - Transactional writes (`BEGIN` / `SELECT ... FOR UPDATE` / `COMMIT` / `ROLLBACK`) with `Idempotency-Key` support for ledger entries
  - Private Cloudflare R2 streaming upload, download (`nosniff`, staff-only), and delete (`DOCS_BUCKET`)
  - SQL-aggregated `/api/dashboard/summary` and paginated endpoints across cases, clients, ledger, oppositions, journals, documents, and audit logs
- `wrangler.jsonc` — Cloudflare Workers configuration (SPA asset serving + `/api/*` worker-first + private R2 binding)
- `src/lib/apiClient.ts` — Typed frontend client with in-memory Bearer token (ready for UI cutover after backend verification)
- `scripts/migrate-from-firestore.ts` — Idempotent dry-run / commit migration utility that extracts legacy base64 files for R2 upload

## Deployment Steps (Run on Your Machine / CI)
1. **Create Neon PostgreSQL database** in the Neon console and copy your pooled connection string (`DATABASE_URL`).
2. **Apply schema**:
   ```sh
   psql "$DATABASE_URL" -f db/schema.sql
   ```
3. **Create private Cloudflare R2 bucket** (public access OFF):
   ```sh
   npx wrangler r2 bucket create brandex-nexus-private-docs
   ```
4. **Configure Worker secrets** (never commit to Git):
   ```sh
   npx wrangler secret put DATABASE_URL
   npx wrangler secret put GOOGLE_CLIENT_ID
   # Optional during dual-run cutover from Firebase Auth:
   npx wrangler secret put FIREBASE_PROJECT_ID
   ```
5. **Update `ALLOWED_ORIGINS`** in `wrangler.jsonc` to your live Workers domain / custom domain.
6. **Build & deploy**:
   ```sh
   npm run build
   npx wrangler deploy
   ```
7. **Migrate existing Firestore data** (after exporting JSON dump locally):
   ```sh
   node --import tsx scripts/migrate-from-firestore.ts ./tmp/firestore-export.json
   DATABASE_URL="postgres://..." node --import tsx scripts/migrate-from-firestore.ts ./tmp/firestore-export.json --commit
   ```
   Upload extracted files listed in `tmp/r2-upload/manifest.json` using `wrangler r2 object put`.

## End-to-End Verification Checklist Before Disconnecting Firebase
- [ ] `GET /api/health` returns `{ ok: true }`
- [ ] Sign-in works for `net2outlawzz@gmail.com` (`admin`) and `brandex004@gmail.com` / `brandex786@gmail.com` (`viewer`); unlisted Google account gets HTTP `403`
- [ ] Case creation rejects duplicate `caseRef` with HTTP `409`
- [ ] Stage 1 → Stage 2 transition is blocked (HTTP `422`) until S1 receipt is posted in ledger
- [ ] Duplicate receipt # on the same case or replayed `Idempotency-Key` prevents double-posting
- [ ] Uploading a logo/PDF stores binary in private R2 (`DOCS_BUCKET`), zero base64 in `documents` table, and downloads only for signed-in staff
- [ ] Pagination (`?page=1&limit=50`, `?page=2&limit=50`) and `/api/dashboard/summary` work accurately past 200 cases / 400 ledger rows
- [ ] Only after all checks pass, switch `src/App.tsx` / `cmsService.ts` calls to `src/lib/apiClient.ts` and retire Firebase
