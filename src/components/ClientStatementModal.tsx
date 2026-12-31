import { useMemo, useState } from 'react';
import { Printer, X } from 'lucide-react';
import {
  CaseRecord,
  ClientPayment,
  ClientRecord,
  LedgerEntry,
  ServiceGroup,
  SystemSettings,
} from '../types/cms';
import { formatCurrency, formatShortDate } from '../lib/workflow';
import { BrandMark } from './BrandMark';

const SERVICE_GROUPS: ServiceGroup[] = ['Trademark', 'Copyright', 'NTN/Tax', 'Company/SECP', 'Other'];

interface ClientStatementModalProps {
  client: ClientRecord;
  cases: CaseRecord[];
  ledger: LedgerEntry[];
  clientPayments: ClientPayment[];
  settings: SystemSettings;
  onClose: () => void;
}

export function ClientStatementModal({
  client,
  cases,
  ledger,
  clientPayments,
  settings,
  onClose,
}: ClientStatementModalProps) {
  const [scope, setScope] = useState<'full' | 'outstanding' | 'selected'>('full');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | ServiceGroup>('ALL');
  const [selectedIds, setSelectedIds] = useState<string[]>(() => cases.map((c) => c.id));

  const unappliedCredit = useMemo(
    () =>
      clientPayments
        .filter((p) => p.clientId === client.id && p.status !== 'void')
        .reduce((sum, p) => sum + (p.unappliedAmount || 0), 0),
    [client.id, clientPayments]
  );

  const enrichedCases = useMemo(() => {
    return cases
      .filter((c) => categoryFilter === 'ALL' || (c.serviceGroup || 'Trademark') === categoryFilter)
      .map((c) => {
        const fee = (c.s1Fee || 0) + (c.s2Fee || 0) + (c.s3Fee || 0) + (c.s4Fee || 0) + (c.deliveryFee || 0);
        const paid = (c.s1Paid || 0) + (c.s2Paid || 0) + (c.s3Paid || 0) + (c.s4Paid || 0) + (c.deliveryPaid || 0);
        const balance = c.financialsVerified === false ? 0 : Math.max(0, fee - paid);
        return { caseItem: c, fee, paid, balance };
      })
      .filter((row) => {
        if (scope === 'outstanding') return row.balance > 0;
        if (scope === 'selected') return selectedIds.includes(row.caseItem.id);
        return true;
      });
  }, [cases, categoryFilter, scope, selectedIds]);

  const totals = useMemo(() => {
    return enrichedCases.reduce(
      (acc, r) => ({
        fee: acc.fee + r.fee,
        paid: acc.paid + r.paid,
        balance: acc.balance + r.balance,
      }),
      { fee: 0, paid: 0, balance: 0 }
    );
  }, [enrichedCases]);

  const visibleLedger = useMemo(() => {
    const allowedCaseIds = new Set(enrichedCases.map((r) => r.caseItem.id));
    return ledger.filter(
      (l) =>
        allowedCaseIds.has(l.caseId) &&
        l.status !== 'void' &&
        (categoryFilter === 'ALL' || (l.serviceGroup || 'Trademark') === categoryFilter)
    );
  }, [ledger, enrichedCases, categoryFilter]);

  const toggleCaseSelection = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-start justify-center p-4 overflow-y-auto print:static print:bg-white print:p-0">
      <div className="w-full max-w-4xl bg-white text-[#1A1324] rounded-2xl shadow-2xl overflow-hidden my-4 print:shadow-none print:rounded-none print:my-0">
        {/* Controls */}
        <div className="no-print px-5 py-3.5 bg-[#20132E] text-white flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm font-display font-bold">
            Client Statement — {client.companyName || client.name}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#FF6418] hover:bg-[#e55612] text-white text-xs font-semibold cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"
              aria-label="Close statement"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scope & Category Filter Bar */}
        <div className="no-print px-6 py-3 bg-[#FAF8F5] border-b border-gray-200 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-1 bg-white border border-gray-200 rounded-lg p-0.5">
            {([
              { id: 'full', label: 'Full Statement' },
              { id: 'outstanding', label: 'Outstanding Only' },
              { id: 'selected', label: 'Selected Cases' },
            ] as const).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setScope(s.id)}
                className={`px-3 py-1 rounded-md font-medium cursor-pointer ${
                  scope === s.id ? 'bg-[#351354] text-white' : 'text-gray-600 hover:text-black'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'ALL' | ServiceGroup)}
            className="px-2.5 py-1.5 rounded-lg border border-gray-300 bg-white"
          >
            <option value="ALL">All Service Groups</option>
            {SERVICE_GROUPS.map((g) => (
              <option key={g} value={g}>{g}</option>
            ))}
          </select>
        </div>

        {scope === 'selected' && (
          <div className="no-print px-6 py-2.5 bg-gray-50 border-b border-gray-200 flex flex-wrap gap-2 text-[11px]">
            {cases.map((c) => {
              const checked = selectedIds.includes(c.id);
              return (
                <label key={c.id} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-gray-300 bg-white cursor-pointer">
                  <input type="checkbox" checked={checked} onChange={() => toggleCaseSelection(c.id)} />
                  <span className="font-mono font-semibold">{c.caseRef}</span>
                  <span className="text-gray-600">{c.markName}</span>
                </label>
              );
            })}
          </div>
        )}

        {/* A4 Printable Statement */}
        <div className="p-8 space-y-6 text-xs">
          <div className="flex items-start justify-between gap-4 border-b-2 border-[#351354] pb-4">
            <div>
              <BrandMark size="sm" variant="banner" showWordmark showTagline={false} />
              <div className="font-display font-bold text-sm text-[#351354] mt-2">
                {settings.firmName || 'BRANDEX LAW ASSOCIATE'}
              </div>
              <div className="text-[11px] text-gray-600">Statement of Account · {scope.toUpperCase()}</div>
            </div>
            <div className="text-right space-y-0.5">
              <div className="font-mono font-bold text-[#351354]">{client.clientCode}</div>
              <div className="font-semibold text-sm">{client.companyName || client.name}</div>
              <div className="text-gray-600">{client.city || '—'} · {formatShortDate(new Date().toISOString())}</div>
              {categoryFilter !== 'ALL' && <div className="text-[#FF6418] font-medium">Category: {categoryFilter}</div>}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 rounded-lg border border-gray-200 bg-gray-50">
              <div className="text-[11px] text-gray-600">Total Scheduled</div>
              <div className="font-mono font-bold text-sm mt-1">{formatCurrency(totals.fee, settings.currency)}</div>
            </div>
            <div className="p-3 rounded-lg border border-gray-200 bg-gray-50">
              <div className="text-[11px] text-gray-600">Cleared Receipts</div>
              <div className="font-mono font-bold text-sm mt-1 text-emerald-700">{formatCurrency(totals.paid, settings.currency)}</div>
            </div>
            <div className="p-3 rounded-lg border border-gray-200 bg-gray-50">
              <div className="text-[11px] text-gray-600">Outstanding Balance</div>
              <div className="font-mono font-bold text-sm mt-1 text-[#FF6418]">{formatCurrency(totals.balance, settings.currency)}</div>
            </div>
            <div className="p-3 rounded-lg border border-gray-200 bg-gray-50">
              <div className="text-[11px] text-gray-600">Unapplied Credit</div>
              <div className="font-mono font-bold text-sm mt-1 text-[#351354]">{formatCurrency(unappliedCredit, settings.currency)}</div>
            </div>
          </div>

          <div>
            <h3 className="font-display font-bold text-xs uppercase tracking-wider text-[#351354] mb-2">
              Case Balances ({enrichedCases.length})
            </h3>
            <table className="w-full border border-gray-300 text-[11px]">
              <thead className="bg-gray-100 text-gray-700">
                <tr>
                  <th className="text-left p-2.5 border-b border-gray-300">Case Ref</th>
                  <th className="text-left p-2.5 border-b border-gray-300">Mark / Matter</th>
                  <th className="text-left p-2.5 border-b border-gray-300">Service</th>
                  <th className="text-right p-2.5 border-b border-gray-300">Fees</th>
                  <th className="text-right p-2.5 border-b border-gray-300">Paid</th>
                  <th className="text-right p-2.5 border-b border-gray-300">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {enrichedCases.map(({ caseItem: c, fee, paid, balance }) => (
                  <tr key={c.id}>
                    <td className="p-2.5 font-mono font-semibold">{c.caseRef}</td>
                    <td className="p-2.5">
                      <div className="font-medium">{c.markName}</div>
                      <div className="text-gray-500 font-mono">{c.tmNumber || 'Pending'}</div>
                    </td>
                    <td className="p-2.5">{c.serviceGroup || 'Trademark'}</td>
                    <td className="p-2.5 text-right font-mono">{formatCurrency(fee, settings.currency)}</td>
                    <td className="p-2.5 text-right font-mono text-emerald-700">{formatCurrency(paid, settings.currency)}</td>
                    <td className="p-2.5 text-right font-mono font-bold">
                      {c.financialsVerified === false ? 'Pending Rec.' : formatCurrency(balance, settings.currency)}
                    </td>
                  </tr>
                ))}
                {enrichedCases.length === 0 && (
                  <tr>
                    <td colSpan={6} className="p-4 text-center text-gray-500">No cases match this statement scope.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {visibleLedger.length > 0 && (
            <div>
              <h3 className="font-display font-bold text-xs uppercase tracking-wider text-[#351354] mb-2">
                Ledger Entries ({visibleLedger.length})
              </h3>
              <table className="w-full border border-gray-300 text-[11px]">
                <thead className="bg-gray-100 text-gray-700">
                  <tr>
                    <th className="text-left p-2 border-b border-gray-300">Date</th>
                    <th className="text-left p-2 border-b border-gray-300">Case</th>
                    <th className="text-left p-2 border-b border-gray-300">Category</th>
                    <th className="text-left p-2 border-b border-gray-300">Receipt</th>
                    <th className="text-right p-2 border-b border-gray-300">Amount</th>
                    <th className="text-left p-2 border-b border-gray-300">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {visibleLedger.map((l) => (
                    <tr key={l.id}>
                      <td className="p-2 font-mono">{formatShortDate(l.entryDate || l.createdAt)}</td>
                      <td className="p-2 font-mono">{l.caseRef}</td>
                      <td className="p-2">{l.category} · {l.entryKind}</td>
                      <td className="p-2 font-mono">{l.receiptNumber || '—'}</td>
                      <td className="p-2 text-right font-mono">{formatCurrency(l.amount, settings.currency)}</td>
                      <td className="p-2 capitalize">{l.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="pt-6 border-t border-gray-200 flex items-center justify-between text-[11px] text-gray-600">
            <div>
              <strong>EHTASHAM UD DIN SIDDIQUI</strong> · Advocate (IP Attorney) · CEO / DIRECTOR
            </div>
            <div>{settings.firmName || 'BRANDEX LAW ASSOCIATE'}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
