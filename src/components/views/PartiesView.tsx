import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import {
  CaseRecord,
  ClientRecord,
  LedgerEntry,
  SystemSettings,
  UserProfile,
} from '../../types/cms';
import { createClientRecord } from '../../lib/cmsService';
import { formatCurrency } from '../../lib/workflow';

interface PartiesViewProps {
  clients: ClientRecord[];
  cases: CaseRecord[];
  ledger: LedgerEntry[];
  settings: SystemSettings;
  profile: UserProfile;
  onOpenCase: (id: string) => void;
  onRefresh: () => Promise<void>;
  notify: (msg: string, tone?: 'ok' | 'err') => void;
}

export function PartiesView({
  clients,
  cases,
  ledger,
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
  const [extra, setExtra] = useState('');
  const [busy, setBusy] = useState(false);

  const canAdd = ['admin', 'manager', 'associate'].includes(profile.role);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim() || !name.trim()) return;
    setBusy(true);
    try {
      await createClientRecord(
        { clientCode: code, name, companyName: org, email, phone, city, country: 'Pakistan', notes: extra },
        profile
      );
      notify('Client account created.');
      setCode('');
      setName('');
      setOrg('');
      setEmail('');
      setPhone('');
      setCity('');
      setExtra('');
      setShowForm(false);
      await onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Save failed.', 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold">Client Directory &amp; Case References</h2>
          <p className="text-xs text-[var(--ink-muted)] mt-0.5">
            {clients.length} corporate &amp; individual applicants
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
          <input value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="Account notes" className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] sm:col-span-2" />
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
          return (
            <div key={cl.id} className="p-5 rounded-xl border border-[var(--line)] bg-[var(--surface)] space-y-3">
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
              <div className="text-xs text-[var(--ink-muted)] pt-2 border-t border-[var(--line)] flex items-center justify-between">
                <span>Cleared receipts</span>
                <span className="font-mono font-semibold text-[var(--ink)]">{formatCurrency(paid, settings.currency)}</span>
              </div>
              {clCases.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {clCases.slice(0, 4).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => onOpenCase(c.id)}
                      className="font-mono text-[11px] px-2 py-1 rounded bg-[var(--surface-subtle)] hover:text-[#FF6418] cursor-pointer"
                    >
                      {c.caseRef}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
