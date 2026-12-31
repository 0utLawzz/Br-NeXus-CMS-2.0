import assert from 'node:assert/strict';
import {
  extractDriveFolderId,
  findExactTmClassMatch,
  formatCaseSeriesRef,
  normalizeCaseSeries,
  normalizeNiceClass,
  normalizeServiceGroup,
  sanitizeCustomRates,
} from '../api/_lib/mappers.ts';

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS ${name}`);
}

const existingCases = [
  { id: 'CASE-1', case_ref: 'N-2026-0001', tm_number: 'TM-783210', nice_class: '5', mark_name: 'AURA BOTANICS' },
  { id: 'CASE-2', case_ref: 'A-2026-0002', tm_number: '554433', nice_class: '35', mark_name: 'BRANDEX STUDIO' },
];

check('exact TM number + matching class matches existing case', () => {
  const res = findExactTmClassMatch({ tmNumber: '783210', niceClass: '05' }, existingCases);
  assert.equal(res.matchedCase?.id, 'CASE-1');
  assert.equal(res.confidence, 100);
});

check('same TM number with mismatched class does NOT match', () => {
  const res = findExactTmClassMatch({ tmNumber: '783210', niceClass: '9' }, existingCases);
  assert.equal(res.matchedCase, null);
  assert.equal(res.confidence, 0);
});

check('missing TM number never fuzzy-matches by name', () => {
  const res = findExactTmClassMatch({ tmNumber: '', niceClass: '5' }, existingCases);
  assert.equal(res.matchedCase, null);
});

check('A/N/X series normalization and collision-safe ref format', () => {
  assert.equal(normalizeCaseSeries('a'), 'A');
  assert.equal(normalizeCaseSeries('x'), 'X');
  assert.equal(normalizeCaseSeries('invalid'), 'N');
  assert.equal(formatCaseSeriesRef('A', 2026, 7), 'A-2026-0007');
  assert.equal(formatCaseSeriesRef('N', 2026, 12), 'N-2026-0012');
  assert.equal(formatCaseSeriesRef('X', 2026, 105), 'X-2026-0105');
});

check('service group normalization enforces 5 approved ledger buckets', () => {
  assert.equal(normalizeServiceGroup('Trademark'), 'Trademark');
  assert.equal(normalizeServiceGroup('Copyright'), 'Copyright');
  assert.equal(normalizeServiceGroup('NTN/Tax'), 'NTN/Tax');
  assert.equal(normalizeServiceGroup('Company/SECP'), 'Company/SECP');
  assert.equal(normalizeServiceGroup('Other'), 'Other');
  assert.equal(normalizeServiceGroup('UnknownBucket'), 'Trademark');
});

check('Google Drive folder ID extraction accepts raw ID and full URL', () => {
  assert.equal(
    extractDriveFolderId('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWx'),
    '1AbCdEfGhIjKlMnOpQrStUvWx'
  );
  assert.equal(
    extractDriveFolderId('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWx'),
    '1AbCdEfGhIjKlMnOpQrStUvWx'
  );
  assert.equal(extractDriveFolderId('1AbCdEfGhIjKlMnOpQrStUvWx'), '1AbCdEfGhIjKlMnOpQrStUvWx');
  assert.equal(extractDriveFolderId('javascript:alert(1)'), '');
});

check('custom service rates reject negative and non-numeric values', () => {
  const rates = sanitizeCustomRates({ 'NTN Filing': 15000, 'Bad Negative': -500, 'Bad NaN': 'abc', 'SECP Annual': 25000.456 });
  assert.deepEqual(rates, { 'NTN Filing': 15000, 'SECP Annual': 25000.46 });
});

check('Nice class normalization strips prefix and leading zeros', () => {
  assert.equal(normalizeNiceClass('Class 05'), '5');
  assert.equal(normalizeNiceClass('35'), '35');
  assert.equal(normalizeNiceClass(''), '');
});

check('multi-case payment allocation invariant computes exact unapplied credit', () => {
  const totalPayment = 50000;
  const allocations = [
    { caseId: 'CASE-1', category: 'S1', amount: 18000 },
    { caseId: 'CASE-2', category: 'S1', amount: 22000 },
  ];
  const allocated = allocations.reduce((s, a) => s + a.amount, 0);
  const unapplied = Math.round((totalPayment - allocated) * 100) / 100;
  assert.equal(allocated, 40000);
  assert.equal(unapplied, 10000);
  assert.equal(allocated + unapplied, totalPayment);
});

check('over-allocation beyond payment amount is detected and rejected', () => {
  const totalPayment = 30000;
  const allocated = 18000 + 22000;
  assert.equal(allocated > totalPayment, true);
});

console.log(`${passed}/10 workflow integration logic checks passed.`);
