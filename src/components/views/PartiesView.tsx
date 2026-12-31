import React, { useMemo, useState } from 'react';
import { ExternalLink, FolderOpen, Plus, Printer, Trash2, X } from 'lucide-react';
import {
  CaseRecord,
  ClientPayment,
  ClientRecord,
  LedgerEntry,
  ServiceGroup,
  SystemSettings,
  UserProfile,
} from '../../types/cms';
import { createClientRecord, updateClientRecord } from '../../lib/cmsService';
import { formatCurrency } from '../../lib/workflow';
import { ClientStatementModal } from '../ClientStatementModal';

const SERVICE_GROUPS: ServiceGroup[] = ['Trademark', 'Copyright', 'NTN/Tax', 'Company/SECP', 'Other'];

interface PartiesViewProps {
  clients: ClientRecord[];
  cases: CaseRecord[];
  ledger: LedgerEntry[];
  clientPayments: ClientPayment[];
  settings: SystemSettings;
  profile: UserProfile;
  onOpenCase: (id: string) => void;
  onRefresh: () => Promise<void>;
  notify: (msg: string, tone?: 'ok' | 'err') => void;
}

function parseFolderId(raw: string): string {
  const trimmed = raw.trim();
  const folderMatch = trimmed.match(/\/folders\/([A-Za-z0-9_-]{10,120})/);
  if (folderMatch) return folderMatch[1];
  const idMatch = trimmed.match(/[?&]id=([A-Za-z0-9_-]{10,120})/);
  if (idMatch) return idMatch[1];
  return trimmed;
}

export function PartiesView({
  clients,
  cases,
  ledger,
  clientPayments,
  settings,
  profile,
  onOpenCase,
  onRefresh,
  notify,
}: PartiesViewProps) {
  const [showForm, setShowForm] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [org, setOrg] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const [driveFolderId, setDriveFolderId] = useState('');
  const [extra, setExtra] = useState('');
  const [busy, setBusy] = useState(false);

  // Selected client detail drawer & category filter
  const [activeClientId, setActiveClientId] = useState<string | null>(null);
  const [detailCategory, setDetailCategory] = useState<'ALL' | ServiceGroup>('ALL');
  const [statementClient, setStatementClient] = useState<ClientRecord | null>(null);

  // Editable client fee & folder state
  const [editFolder, setEditFolder] = useState('');
  const [editS1, setEditS1] = useState('');
  const [editS2, setEditS2] = useState('');
  const [editS3, setEditS3] = useState('');
  const [editS4, setEditS4] = useState('');
  const [editDel, setEditDel] = useState('');
  const [editRates, setEditRates] = useState<Array<{ key: string; value: string }>>([]);
  const [newRateName, setNewRateName] = useState('');
  const [newRateAmount, setNewRateAmount] = useState('');

  const canAdd = ['admin', 'manager', 'associate'].includes(profile.role);

  const openClientDetail = (cl: ClientRecord) => {
    setActiveClientId(cl.id);
    setDetailCategory('ALL');
    setEditFolder(cl.driveFolderId || '');
    setEditS1(cl.defaultS1Fee !== null && cl.defaultS1Fee !== undefined ? String(cl.defaultS1Fee) : '');
    setEditS2(cl.defaultS2Fee !== null && cl.defaultS2Fee !== undefined ? String(cl.defaultS2Fee) : '');
    setEditS3(cl.defaultS3Fee !== null && cl.defaultS3Fee !== undefined ? String(cl.defaultS3Fee) : '');
    setEditS4(cl.defaultS4Fee !== null && cl.defaultS4Fee !== undefined ? String(cl.defaultS4Fee) : '');
    setEditDel(
      cl.defaultDeliveryFee !== null && cl.defaultDeliveryFee !== undefined
        ? String(cl.defaultDeliveryFee)
        : ''
    );
    setEditRates(
      Object.entries(cl.customServiceRates || {}).map(([key, value]) => ({
        key,
        value: String(value),
      }))
    );
  };

  const activeClient = useMemo(
    () => clients.find((c) => c.id === activeClientId) || null,
    [clients, activeClientId]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim() || !name.trim()) return;
    setBusy(true);
    try {
      await createClientRecord(
        {
          clientCode: code,
          name,
          companyName: org,
          email,
          phone,
          city,
          country: 'Pakistan',
          driveFolderId: parseFolderId(driveFolderId),
          notes: extra,
        },
        profile
      );
      notify('Client account created.');
      setCode('');
      setName('');
      setOrg('');
      setEmail('');
      setPhone('');
      setCity('');
      setDriveFolderId('');
      setExtra('');
      setShowForm(false);
      await onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Save failed.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveClientSettings = async () => {
    if (!activeClient) return;
    setBusy(true);
    try {
      const customServiceRates: Record<string, number> = {};
      for (const r of editRates) {
        const k = r.key.trim();
        const v = Number(r.value);
        if (k && Number.isFinite(v) && v >= 0) customServiceRates[k] = v;
      }
      const optNum = (s: string) => (s.trim() === '' ? null : Number(s));
      await updateClientRecord(
        activeClient.id,
        {
          driveFolderId: parseFolderId(editFolder),
          defaultS1Fee: optNum(editS1),
          defaultS2Fee: optNum(editS2),
          defaultS3Fee: optNum(editS3),
          defaultS4Fee: optNum(editS4),
          defaultDeliveryFee: optNum(editDel),
          customServiceRates,
        },
        profile
      );
      await onRefresh();
      notify('Client folder ID and fee schedule updated.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Update failed.', 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold">Client Directory, Rates &amp; Statements</h2>
          <p className="text-xs text-[var(--ink-muted)] mt-0.5">
            {clients.length} corporate &amp; individual applicants · click any client for history, balances &amp; PDF statement
          </p>
        </div>
        {canAdd && (
          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF6418] hover:bg-[#e55612] text-white text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Client
          </button>
        )}
      </div>

      {showForm && (
        <form onSubmit={handleSubmit} className="p-5 rounded-xl border border-[var(--line)] bg-[var(--surface)] grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <input required value={code} onChange={(e) => setCode(e.target.value)} placeholder="Client Code (e.g. CL-104) *" className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono" />
          <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Contact / Applicant Name *" className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]" />
          <input value={org} onChange={(e) => setOrg(e.target.value)} placeholder="Company Name" className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]" />
          <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]" />
          <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone" className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]" />
          <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="City" className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]" />
          <input value={driveFolderId} onChange={(e) => setDriveFolderId(e.target.value)} placeholder="Google Drive Folder ID or URL" className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono" />
          <input value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="Account notes" className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]" />
          <button type="submit" disabled={busy} className="px-4 py-2 rounded-lg bg-[#351354] text-white font-semibold cursor-pointer">
            {busy ? 'Saving...' : 'Save Record'}
          </button>
        </form>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {clients.map((cl) => {
          const clCases = cases.filter((c) => c.clientId === cl.id);
          const paid = ledger
            .filter((l) => l.ledgerType === 'client' && l.partyId === cl.id && l.entryKind === 'receipt' && l.status === 'cleared')
            .reduce((s, l) => s + l.amount, 0);
          const balance = clCases
            .filter((c) => c.stage !== 'stopped' && c.financialsVerified !== false)
            .reduce((sum, c) => {
              const due = (c.s1Fee || 0) + (c.s2Fee || 0) + (c.s3Fee || 0) + (c.s4Fee || 0) + (c.deliveryFee || 0);
              const clp = (c.s1Paid || 0) + (c.s2Paid || 0) + (c.s3Paid || 0) + (c.s4Paid || 0) + (c.deliveryPaid || 0);
              return sum + Math.max(0, due - clp);
            }, 0);
          const credit = clientPayments
            .filter((p) => p.clientId === cl.id && p.status !== 'void')
            .reduce((s, p) => s + (p.unappliedAmount || 0), 0);

          return (
            <div
              key={cl.id}
              onClick={() => openClientDetail(cl)}
              className="p-5 rounded-xl border border-[var(--line)] bg-[var(--surface)] space-y-3 cursor-pointer hover:border-[#351354] dark:hover:border-[#C5A568] transition-colors"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-mono text-xs font-semibold text-[#C5A568]">{cl.clientCode}</div>
                  <h3 className="font-display font-bold text-base truncate">{cl.companyName || cl.name}</h3>
                  <div className="text-xs text-[var(--ink-muted)]">{cl.name} · {cl.city || '—'}</div>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-display text-lg font-bold">{clCases.length}</div>
                  <div className="text-[10px] text-[var(--ink-muted)]">cases</div>
                </div>
              </div>
              <div className="text-xs pt-2 border-t border-[var(--line)] grid grid-cols-2 gap-2">
                <div>
                  <span className="text-[var(--ink-muted)] block text-[10px]">Cleared</span>
                  <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                    {formatCurrency(paid, settings.currency)}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-[var(--ink-muted)] block text-[10px]">Balance Due</span>
                  <span className="font-mono font-semibold text-[#FF6418]">
                    {formatCurrency(balance, settings.currency)}
                  </span>
                </div>
              </div>
              {(cl.driveFolderId || credit > 0) && (
                <div className="flex items-center justify-between text-[11px] text-[var(--ink-muted)]">
                  <span>{cl.driveFolderId ? 'Drive folder assigned' : 'No folder ID'}</span>
                  {credit > 0 && (
                    <span className="font-mono text-[#351354] dark:text-[#C5A568] font-medium">
                      Credit: {formatCurrency(credit, settings.currency)}
                    </span>
                  )}
                </div>
              )}
              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap gap-1.5">
                  {clCases.slice(0, 3).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenCase(c.id);
                      }}
                      className="font-mono text-[11px] px-2 py-0.5 rounded bg-[var(--surface-subtle)] hover:text-[#FF6418] cursor-pointer"
                    >
                      {c.caseRef}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setStatementClient(cl);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[var(--line)] hover:border-[#FF6418] text-[11px] font-medium shrink-0 cursor-pointer"
                >
                  <Printer className="w-3 h-3 text-[#FF6418]" />
                  Statement
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Client Detail Drawer (Rates, Folder ID, Case History, Balances, Category Filter) */}
      {activeClient && (() => {
        const clCases = cases.filter(
          (c) =>
            c.clientId === activeClient.id &&
            (detailCategory === 'ALL' || (c.serviceGroup || 'Trademark') === detailCategory)
        );
        const totalFee = clCases.reduce(
          (s, c) => s + (c.s1Fee || 0) + (c.s2Fee || 0) + (c.s3Fee || 0) + (c.s4Fee || 0) + (c.deliveryFee || 0),
          0
        );
        const totalPaid = clCases.reduce(
          (s, c) => s + (c.s1Paid || 0) + (c.s2Paid || 0) + (c.s3Paid || 0) + (c.s4Paid || 0) + (c.deliveryPaid || 0),
          0
        );
        const unapplied = clientPayments
          .filter((p) => p.clientId === activeClient.id && p.status !== 'void')
          .reduce((s, p) => s + (p.unappliedAmount || 0), 0);

        return (
          <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex justify-end">
            <div className="w-full max-w-2xl h-full bg-[var(--surface)] border-l border-[var(--line)] shadow-2xl flex flex-col overflow-hidden">
              <div className="px-6 py-4 bg-[#20132E] text-white flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-mono text-xs text-[#C5A568]">{activeClient.clientCode}</div>
                  <h3 className="font-display text-base font-bold truncate">
                    {activeClient.companyName || activeClient.name}
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setStatementClient(activeClient)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FF6418] text-white text-xs font-semibold cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Print / PDF Statement
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveClientId(null)}
                    className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-6 space-y-6 text-xs">
                {/* Summary KPIs */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3 rounded-lg border border-[var(--line)] bg-[var(--canvas)]">
                    <div className="text-[11px] text-[var(--ink-muted)]">Cases</div>
                    <div className="font-display font-bold text-lg mt-0.5">{clCases.length}</div>
                  </div>
                  <div className="p-3 rounded-lg border border-[var(--line)] bg-[var(--canvas)]">
                    <div className="text-[11px] text-[var(--ink-muted)]">Scheduled</div>
                    <div className="font-mono font-bold text-sm mt-1">{formatCurrency(totalFee, settings.currency)}</div>
                  </div>
                  <div className="p-3 rounded-lg border border-[var(--line)] bg-[var(--canvas)]">
                    <div className="text-[11px] text-[var(--ink-muted)]">Cleared</div>
                    <div className="font-mono font-bold text-sm mt-1 text-emerald-700 dark:text-emerald-400">
                      {formatCurrency(totalPaid, settings.currency)}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg border border-[var(--line)] bg-[var(--canvas)]">
                    <div className="text-[11px] text-[var(--ink-muted)]">Unapplied Credit</div>
                    <div className="font-mono font-bold text-sm mt-1 text-[#351354] dark:text-[#C5A568]">
                      {formatCurrency(unapplied, settings.currency)}
                    </div>
                  </div>
                </div>

                {/* Browse / Assign Drive Folder ID */}
                <div className="p-4 rounded-xl border border-[var(--line)] bg-[var(--canvas)] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="font-semibold flex items-center gap-1.5">
                      <FolderOpen className="w-4 h-4 text-[#FF6418]" />
                      Google Drive Folder Assignment
                    </div>
                    {editFolder.trim() && (
                      <a
                        href={`https://drive.google.com/drive/folders/${encodeURIComponent(parseFolderId(editFolder))}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[#FF6418] hover:underline font-medium"
                      >
                        Open Folder <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                  <input
                    disabled={!canAdd}
                    value={editFolder}
                    onChange={(e) => setEditFolder(e.target.value)}
                    placeholder="Paste Google Drive Folder ID or full URL"
                    className="w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] font-mono"
                  />
                </div>

                {/* Client-Specific S1/S2/S3/S4/Delivery Fees & Custom Service Rates */}
                <div className="p-4 rounded-xl border border-[var(--line)] bg-[var(--canvas)] space-y-3">
                  <div className="font-semibold">Client-Specific Fee Schedule ({settings.currency})</div>
                  <p className="text-[11px] text-[var(--ink-muted)]">
                    Leave blank to fall back to workspace defaults. Applied automatically on new applications for this client.
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                    {[
                      { label: 'S1 Fee', val: editS1, set: setEditS1 },
                      { label: 'S2 Fee', val: editS2, set: setEditS2 },
                      { label: 'S3 Fee', val: editS3, set: setEditS3 },
                      { label: 'S4 Fee', val: editS4, set: setEditS4 },
                      { label: 'Delivery', val: editDel, set: setEditDel },
                    ].map((f) => (
                      <label key={f.label} className="block">
                        <span className="text-[10px] text-[var(--ink-muted)]">{f.label}</span>
                        <input
                          type="number"
                          min={0}
                          disabled={!canAdd}
                          value={f.val}
                          onChange={(e) => f.set(e.target.value)}
                          placeholder="Default"
                          className="mt-1 w-full px-2 py-1.5 rounded border border-[var(--line)] bg-[var(--surface)] font-mono"
                        />
                      </label>
                    ))}
                  </div>

                  <div className="pt-2 border-t border-[var(--line)] space-y-2">
                    <div className="font-medium text-[var(--ink-muted)]">Custom Service Rates</div>
                    {editRates.map((rate, idx) => (
                      <div key={`${rate.key}-${idx}`} className="flex items-center gap-2">
                        <input
                          disabled={!canAdd}
                          value={rate.key}
                          onChange={(e) =>
                            setEditRates((prev) => prev.map((r, i) => (i === idx ? { ...r, key: e.target.value } : r)))
                          }
                          className="flex-1 px-2.5 py-1.5 rounded border border-[var(--line)] bg-[var(--surface)]"
                        />
                        <input
                          type="number"
                          min={0}
                          disabled={!canAdd}
                          value={rate.value}
                          onChange={(e) =>
                            setEditRates((prev) => prev.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r)))
                          }
                          className="w-28 px-2.5 py-1.5 rounded border border-[var(--line)] bg-[var(--surface)] font-mono"
                        />
                        {canAdd && (
                          <button
                            type="button"
                            onClick={() => setEditRates((prev) => prev.filter((_, i) => i !== idx))}
                            className="p-1.5 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 rounded cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                    {canAdd && (
                      <div className="flex items-center gap-2">
                        <input
                          value={newRateName}
                          onChange={(e) => setNewRateName(e.target.value)}
                          placeholder="Service (e.g. NTN Filing / SECP Return)"
                          className="flex-1 px-2.5 py-1.5 rounded border border-[var(--line)] bg-[var(--surface)]"
                        />
                        <input
                          type="number"
                          min={0}
                          value={newRateAmount}
                          onChange={(e) => setNewRateAmount(e.target.value)}
                          placeholder="Rate"
                          className="w-28 px-2.5 py-1.5 rounded border border-[var(--line)] bg-[var(--surface)] font-mono"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (!newRateName.trim() || !newRateAmount.trim()) return;
                            setEditRates((prev) => [...prev, { key: newRateName.trim(), value: newRateAmount.trim() }]);
                            setNewRateName('');
                            setNewRateAmount('');
                          }}
                          className="px-3 py-1.5 rounded bg-[var(--surface-subtle)] border border-[var(--line)] font-medium cursor-pointer"
                        >
                          Add
                        </button>
                      </div>
                    )}
                  </div>

                  {canAdd && (
                    <div className="flex justify-end pt-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleSaveClientSettings}
                        className="px-4 py-2 rounded-lg bg-[#351354] hover:bg-[#4b1f75] text-white font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {busy ? 'Saving...' : 'Save Folder & Rates'}
                      </button>
                    </div>
                  )}
                </div>

                {/* Case History with Category Filter */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-display font-bold text-sm">Case History ({clCases.length})</h4>
                    <select
                      value={detailCategory}
                      onChange={(e) => setDetailCategory(e.target.value as 'ALL' | ServiceGroup)}
                      className="px-2.5 py-1 rounded border border-[var(--line)] bg-[var(--canvas)]"
                    >
                      <option value="ALL">All Categories</option>
                      {SERVICE_GROUPS.map((g) => (
                        <option key={g} value={g}>{g}</option>
                      ))}
                    </select>
                  </div>
                  <div className="border border-[var(--line)] rounded-xl divide-y divide-[var(--line)] overflow-hidden">
                    {clCases.map((c) => {
                      const due = (c.s1Fee || 0) + (c.s2Fee || 0) + (c.s3Fee || 0) + (c.s4Fee || 0) + (c.deliveryFee || 0);
                      const paid = (c.s1Paid || 0) + (c.s2Paid || 0) + (c.s3Paid || 0) + (c.s4Paid || 0) + (c.deliveryPaid || 0);
                      const bal = c.financialsVerified === false ? 0 : Math.max(0, due - paid);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => onOpenCase(c.id)}
                          className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[var(--surface-subtle)]/60 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="font-mono font-semibold text-[#351354] dark:text-[#C5A568]">
                              {c.caseRef} · <span className="font-sans text-[11px] font-normal text-[var(--ink-muted)]">{c.serviceGroup || 'Trademark'}</span>
                            </div>
                            <div className="font-medium truncate">{c.markName}</div>
                          </div>
                          <div className="text-right shrink-0 font-mono">
                            <div className="text-[11px] text-[var(--ink-muted)]">{c.stage.replace('_', ' ')}</div>
                            <div className={bal > 0 ? 'text-[#FF6418] font-bold' : 'text-emerald-700 dark:text-emerald-400'}>
                              {c.financialsVerified === false ? 'Pending Rec.' : bal > 0 ? formatCurrency(bal, settings.currency) : 'Settled'}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                    {clCases.length === 0 && (
                      <div className="p-6 text-center text-[var(--ink-muted)]">No cases in this category yet.</div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {statementClient && (
        <ClientStatementModal
          client={statementClient}
          cases={cases.filter((c) => c.clientId === statementClient.id)}
          ledger={ledger}
          clientPayments={clientPayments}
          settings={settings}
          onClose={() => setStatementClient(null)}
        />
      )}
    </div>
  );
}
