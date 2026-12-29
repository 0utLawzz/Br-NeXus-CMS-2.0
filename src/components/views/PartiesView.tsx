import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import {
  AgentRecord,
  CaseRecord,
  ClientRecord,
  LedgerEntry,
  SystemSettings,
  UserProfile,
} from '../../types/cms';
import { createAgentRecord, createClientRecord } from '../../lib/cmsService';
import { formatCurrency } from '../../lib/workflow';

interface PartiesViewProps {
  mode: 'clients' | 'agents';
  clients: ClientRecord[];
  agents: AgentRecord[];
  cases: CaseRecord[];
  ledger: LedgerEntry[];
  settings: SystemSettings;
  profile: UserProfile;
  onOpenCase: (id: string) => void;
  onRefresh: () => Promise<void>;
  notify: (msg: string, tone?: 'ok' | 'err') => void;
}

export function PartiesView({
  mode,
  clients,
  agents,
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

  const canAdd =
    mode === 'clients'
      ? ['admin', 'manager', 'associate'].includes(profile.role)
      : ['admin', 'manager'].includes(profile.role);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim() || !name.trim()) return;
    setBusy(true);
    try {
      if (mode === 'clients') {
        await createClientRecord(
          { clientCode: code, name, companyName: org, email, phone, city, country: 'Pakistan', notes: extra },
          profile
        );
        notify('Client account created.');
      } else {
        await createAgentRecord(
          { agentCode: code, name, firmName: org, email, phone, city, specialty: extra, active: true },
          profile
        );
        notify('External agent added.');
      }
      setCode(''); setName(''); setOrg(''); setEmail(''); setPhone(''); setCity(''); setExtra('');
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
          <h2 className="font-display text-lg font-bold">
            {mode === 'clients' ? 'Client Directory & Case References' : 'Agents & Agent Accounting'}
          </h2>
          <p className="text-xs text-[var(--ink-muted)] mt-0.5">
            {mode === 'clients'
              ? `${clients.length} corporate & individual applicants`
              : `${agents.length} external agents · Assignment strictly requires S2 clearance`}
          </p>
        </div>
        {canAdd && (
          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF6418] hover:bg-[#e55612] text-white text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {mode === 'clients' ? 'Add Client' : 'Add Agent'}
          </button>
        )}
      </div>

      {showForm && (
        <form onSubmit={handleSubmit} className="p-5 rounded-xl border border-[var(--line)] bg-[var(--surface)] grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <input required value={code} onChange={(e) => setCode(e.target.value)} placeholder={mode === 'clients' ? 'Client Code (e.g. CL-104) *' : 'Agent Code (e.g. AG-03) *'} className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono" />
          <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Contact / Counsel Name *" className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]" />
          <input value={org} onChange={(e) => setOrg(e.target.value)} placeholder={mode === 'clients' ? 'Company Name' : 'Law Firm / Chambers'} className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]" />
          <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]" />
          <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone" className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]" />
          <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="City" className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]" />
          <input value={extra} onChange={(e) => setExtra(e.target.value)} placeholder={mode === 'clients' ? 'Account notes' : 'Specialty (e.g. Hearings)'} className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] sm:col-span-2" />
          <button type="submit" disabled={busy} className="px-4 py-2 rounded-lg bg-[#351354] text-white font-semibold cursor-pointer">
            {busy ? 'Saving...' : 'Save Record'}
          </button>
        </form>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {mode === 'clients' &&
          clients.map((cl) => {
            const clCases = cases.filter((c) => c.clientId === cl.id);
            const paid = ledger
              .filter((l) => l.ledgerType === 'client' && l.partyId === cl.id && l.entryKind === 'receipt')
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

        {mode === 'agents' &&
          agents.map((ag) => {
            const agCases = cases.filter((c) => c.agentId === ag.id);
            const agPaid = ledger
              .filter((l) => l.ledgerType === 'agent' && l.partyId === ag.id && (l.entryKind === 'disbursement' || l.entryKind === 'receipt'))
              .reduce((s, l) => s + l.amount, 0);
            const agDue = ledger
              .filter((l) => l.ledgerType === 'agent' && l.partyId === ag.id && l.entryKind === 'request' && l.status === 'pending')
              .reduce((s, l) => s + l.amount, 0);
            return (
              <div key={ag.id} className="p-5 rounded-xl border border-[var(--line)] bg-[var(--surface)] space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono text-xs font-semibold text-[#C5A568]">{ag.agentCode}</div>
                    <h3 className="font-display font-bold text-base truncate">{ag.name}</h3>
                    <div className="text-xs text-[var(--ink-muted)]">{ag.firmName || 'Independent'} · {ag.city || '—'}</div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-display text-lg font-bold">{agCases.length}</div>
                    <div className="text-[10px] text-[var(--ink-muted)]">assigned</div>
                  </div>
                </div>
                {ag.specialty && <div className="text-xs text-[var(--ink-muted)]">{ag.specialty}</div>}
                <div className="text-xs pt-2 border-t border-[var(--line)] grid grid-cols-2 gap-2">
                  <div>
                    <div className="text-[11px] text-[var(--ink-muted)]">Disbursed</div>
                    <div className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">{formatCurrency(agPaid, settings.currency)}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[var(--ink-muted)]">Pending Fee</div>
                    <div className="font-mono font-semibold text-[#FF6418]">{formatCurrency(agDue, settings.currency)}</div>
                  </div>
                </div>
              </div>
            );
          })}
      </div>
    </div>
  );
}
