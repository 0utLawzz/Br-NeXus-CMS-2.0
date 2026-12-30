import { CaseStage } from '../types/cms';

/**
 * Digits-only normalization for matching & duplicate checks across forms,
 * journals, and trademark records. NEVER overwrite the stored legal identifier.
 */
export function normalizeTmDigits(value: string | null | undefined): string {
  return String(value ?? '').replace(/\D/g, '');
}

/**
 * Accept YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY, or Excel serial dates.
 */
export function parseFlexibleDate(value: string | null | undefined): string | null {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const d = new Date(`${raw}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? null : raw;
  }
  const m = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (m) {
    const day = Number(m[1]);
    const month = Number(m[2]);
    let year = Number(m[3]);
    if (year < 100) year += year >= 70 ? 1900 : 2000;
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const d = new Date(`${iso}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? null : iso;
  }
  if (/^\d+(\.\d+)?$/.test(raw)) {
    const serial = Math.floor(Number(raw));
    if (serial > 20000 && serial < 80000) {
      const epoch = Date.UTC(1899, 11, 30);
      const d = new Date(epoch + serial * 86400000);
      if (!Number.isNaN(d.getTime())) {
        return d.toISOString().slice(0, 10);
      }
    }
  }
  return null;
}

/**
 * Minimal RFC4180 CSV parser supporting quoted fields, escaped quotes, and CRLF.
 */
export function parseCsv(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const matrix: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    const next = src[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && next === '\n') i++;
      row.push(cell.trim());
      if (row.some((v) => v !== '')) matrix.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((v) => v !== '')) matrix.push(row);

  if (matrix.length === 0) return { headers: [], rows: [] };
  const headers = matrix[0];
  const rows = matrix.slice(1).map((r) => {
    const rec: Record<string, string> = {};
    headers.forEach((h, idx) => {
      const key = h
        .trim()
        .toLowerCase()
        .replace(/[\s_-]+/g, ' ')
        .replace(/[^\w\s]/g, '')
        .trim();
      rec[key] = r[idx] ?? '';
    });
    return rec;
  });
  return { headers, rows };
}

/**
 * Operational task menus per sub-stage (adopted from BR-NeXuS-GPT-2.2 CasePlan).
 * Staff tracking only — never advances formal workflow milestones or ledger gates.
 */
export const SUB_STAGE_TASKS: Record<string, string[]> = {
  application_filed: [
    'New Case',
    'Classification',
    'Search Pending',
    'Search Filed',
    'Search Received',
    'Search Skipped',
    'Documents Pending',
    'Documents Complete',
    'Ready for Filing',
    'Filed',
    'Acknowledgment Pending',
  ],
  examination: ['Acknowledgment Pending', 'Awaiting Examination'],
  acknowledgement: ['Acknowledgment Received', 'Awaiting Examination'],
  assigned: [
    'Awaiting Examination',
    'Examination Report Received',
    'Show Cause Received',
    'Awaiting Assignment',
    'Assigned',
    'Reply Pending',
    'Reply Prepared',
    'Reply Submitted',
    'Awaiting Decision',
    'Hearing Scheduled',
  ],
  hearing: ['Hearing Scheduled', 'Hearing Attended', 'Re-Hearing', 'Awaiting Decision'],
  accepted: ['Accepted', 'Awaiting Publication'],
  published: [
    'Published',
    'Opposition Period',
    'Opposition Extended',
    'Opposition Cleared',
    'Awaiting Demand Note',
  ],
  demand_note_received: ['Demand Note Received', 'Payment Pending'],
  demand_note_submitted: ['Demand Note Submitted', 'Awaiting Certificate'],
  cer_acknowledgement: ['CER Acknowledge', 'Awaiting Certificate'],
  certificate_received: ['CER Received', 'Certificate Verification', 'Ready for Dispatch'],
  certificate_dispatched: ['CER Dispatch', 'Delivered', 'Completed'],
  certificate_delivered: ['Delivered', 'Completed'],
};

export const STAGE_DOCUMENT_CHECKLISTS: Record<string, string[]> = {
  stage_1: [
    'Brand name',
    'Logo if applicable',
    'Applicant details',
    'Address and contacts',
    'Goods and services',
    'Nice class',
    'TM-55 search if requested',
    'TM-48 if represented',
    'Prior use evidence if applicable',
    'Challan',
    'TM-1',
    'Acknowledgment',
  ],
  stage_2: [
    'Examination report',
    'Show cause notice',
    'Reply',
    'Supporting evidence',
    'Submission receipt',
    'Hearing notice',
    'Hearing order',
    'Acceptance letter',
  ],
  stage_3: [
    'Journal copy',
    'Opposition notice',
    'Counter-statement',
    'Opposition decision',
    'Demand note',
    'TM-11',
    'Government fee receipt',
    'Submission proof',
  ],
  stage_4: [
    'Certificate acknowledgment',
    'Certificate PDF',
    'Original certificate',
    'Courier receipt',
    'Delivery confirmation',
    'Final receipt',
  ],
};

export const APPLICANT_TYPE_DOCS: Record<string, string[]> = {
  Individual: ['CNIC'],
  'Sole proprietor': ['CNIC', 'Business details'],
  Partnership: ['Partnership deed', 'Partner CNICs'],
  Company: ['Incorporation certificate', 'MOA', 'AOA', 'Authorized director CNIC'],
};

/**
 * Operational follow-up date estimator (public holidays not adjusted).
 * - 15 weekdays (skipping Sat/Sun) for Search Filed / Filed / Acknowledgment Pending
 * - Calendar months for Awaiting Examination (4), Reply Submitted (3),
 *   Awaiting Publication (2), Opposition Period (2), Awaiting Certificate (3)
 * - 25 calendar days for CER Acknowledgement after Demand Note Submitted
 */
export function estimateFollowUpDate(task: string, startDate: string): string {
  if (!startDate) return '';
  const date = new Date(`${startDate}T00:00:00Z`);
  if (!Number.isFinite(date.getTime())) return '';

  const monthsByTask: Record<string, number> = {
    'Awaiting Examination': 4,
    'Reply Submitted': 3,
    'Awaiting Publication': 2,
    'Opposition Period': 2,
    'Awaiting Certificate': 3,
  };

  if (['Search Filed', 'Filed', 'Acknowledgment Pending'].includes(task)) {
    for (let left = 15; left > 0; ) {
      date.setUTCDate(date.getUTCDate() + 1);
      if (date.getUTCDay() !== 0 && date.getUTCDay() !== 6) left--;
    }
    return date.toISOString().slice(0, 10);
  }

  if (task === 'Demand Note Submitted') {
    date.setUTCDate(date.getUTCDate() + 25);
    return date.toISOString().slice(0, 10);
  }

  if (monthsByTask[task]) {
    const day = date.getUTCDate();
    date.setUTCMonth(date.getUTCMonth() + monthsByTask[task] + 1, 0);
    date.setUTCDate(Math.min(day, date.getUTCDate()));
    return date.toISOString().slice(0, 10);
  }

  return '';
}

export function getChecklistForStage(stage: CaseStage, applicantType?: string): string[] {
  const base = STAGE_DOCUMENT_CHECKLISTS[stage] || [];
  if (stage === 'stage_1' && applicantType && APPLICANT_TYPE_DOCS[applicantType]) {
    return [...base, ...APPLICANT_TYPE_DOCS[applicantType]];
  }
  return base;
}
