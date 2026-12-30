# BRANDEX NEXUS CMS 2.0 — Vercel + Neon PostgreSQL Deployment Guide

Single frontend and API origin: **`https://br-nexus-cms.vercel.app`**

This project runs React + Vite as a static frontend (`dist/`) and `/api/*` as a Vercel Node.js serverless function (`api/index.ts`, routed by `vercel.json`) backed by **Neon PostgreSQL** and private S3-compatible **Neon Object Storage** (with Google Drive `https://` link fallback).

## 1. Vercel Environment Variables

Set these in **Vercel Project Settings → Environment Variables** (Production & Preview). Never commit real values to Git.

| Variable | Required | Notes |
| --- | --- | --- |
| `DATABASE_URL` | Yes | Pooled Neon PostgreSQL connection string (`sslmode=require`). |
| `GOOGLE_CLIENT_ID` | Yes | Google OAuth 2.0 Web Client ID used to verify Google ID tokens server-side. |
| `ADMIN_EMAIL` | Yes | Default: `net2outlawzz@gmail.com`. |
| `ALLOWED_VIEWER_EMAILS` | Yes | Comma-separated read-only allowlist: `brandex004@gmail.com,brandex786@gmail.com`. |
| `ALLOWED_ORIGINS` | Yes | `https://br-nexus-cms.vercel.app` (local dev origins `http://localhost:3000` are also allowed). |
| `OBJECT_STORAGE_ENDPOINT` | Optional | Private Neon Object Storage S3-compatible endpoint URL. |
| `OBJECT_STORAGE_BUCKET` | Optional | Private bucket name (keep bucket private; downloads stream through `/api/documents/:id/download`). |
| `OBJECT_STORAGE_REGION` | Optional | Storage region (default `auto`). |
| `OBJECT_STORAGE_ACCESS_KEY_ID` | Optional | Access key for the private bucket. |
| `OBJECT_STORAGE_SECRET_ACCESS_KEY` | Optional | Secret key for the private bucket. |
| `VITE_GOOGLE_CLIENT_ID` | Optional | Public Web Client ID for Google Sign-In button (the app also reads it from `/api/auth/config`). |
| `VITE_API_BASE_URL` | Optional | Leave empty so frontend and `/api/*` stay on `https://br-nexus-cms.vercel.app`. |

## 2. Google Cloud OAuth Client Configuration

1. In **Google Cloud Console → Credentials**, open your OAuth 2.0 Web Client ID.
2. Under **Authorized JavaScript origins**, add:
   - `https://br-nexus-cms.vercel.app`
   - `http://localhost:3000` (for local development)
3. Keep the OAuth consent screen configured for Google Sign-In (only `email` and `profile` are requested; no client secret is used in the browser).

## 3. Deploy to Vercel via GitHub

1. Push this repository to GitHub (use the GitHub sync button in AI Studio).
2. Confirm Vercel is connected to that repository with:
   - Build Command: `npm run build`
   - Output Directory: `dist`
3. Trigger a production deploy and wait until `https://br-nexus-cms.vercel.app` finishes building.

## 4. End-to-End Verification Checklist

1. **Health check**: Open `https://br-nexus-cms.vercel.app/api/health` and confirm `ok: true`, `db: "neon-postgres"`, `googleAuthConfigured: true`, and `storageConfigured` matches your object storage setup.
2. **Auth & RBAC**:
   - Sign in with `net2outlawzz@gmail.com` → full admin access.
   - Sign in with `brandex004@gmail.com` and `brandex786@gmail.com` → read-only viewer access (create/edit actions rejected with `403`).
   - Attempt sign-in with any unlisted Google account → rejected with `403`.
3. **Clients & Cases**: Create a client, open a case at Stage 1 (`REC = 0`, `Opening = 0`), and verify duplicate digits-only TM/CPR numbers are blocked.
4. **Payment Gates & Ledger**: Post an S1 receipt with a receipt number, confirm the S1 gate clears atomically, verify duplicate receipt submission is prevented, and advance to Stage 2.
5. **Document Uploads**:
   - Upload a logo image or PDF (≤ 4 MB) → confirm thumbnail and preview load via `/api/documents/:id/download` and no base64 is stored in PostgreSQL.
   - Attach a Google Drive `https://` URL fallback → confirm it opens cleanly.
6. **Pagination**: Confirm portfolios with > 200 clients/cases or > 400 ledger entries load completely across paginated API requests.
7. **Legacy Retirement**: Only disconnect Firebase after steps 1–6 pass on `https://br-nexus-cms.vercel.app`.
