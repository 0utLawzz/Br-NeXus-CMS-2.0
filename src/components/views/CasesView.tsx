import { useMemo, useState } from 'react';
import {
  BookmarkPlus,
  Download,
  FileSpreadsheet,
  Filter,
  Lock,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  AgentRecord,
  CaseFilters,
  CaseRecord,
  ClientRecord,
  SavedView,
  UserProfile,
} from '../../types/cms';
import {
  DEFAULT_TAG_SUGGESTIONS,
  NICE_CLASSES,
  STAGE_SHORT_LABELS,
  SUB_STAGE_LABELS,
  defaultFilters,
  formatShortDate,
  getDaysRemaining,
  getPaymentSummaryStatus,
  getStageProgressPercent,
} from '../../lib/workflow';
import { deleteSavedView, saveFilterView } from '../../lib/cmsService';
import { exportCasesCsv } from '../../lib/exports';

interface CasesViewProps {
  cases: CaseRecord[];
  clients: ClientRecord[];
  agents: AgentRecord[];
  savedViews: SavedView[];
  profile: UserProfile;
  onOpenCase: (id: string) => void;
  onNewCase: () => void;
  onExportExcel: () => void;
  onRefresh: () => Promise<void>;
  notify: (msg: string, tone?: 'ok' | 'err') => void;
}

export function CasesView({
  cases,
  clients,
  agents,
  savedViews,
  profile,
  onOpenCase,
  onNewCase,
  onExportExcel,
  onRefresh,
  notify,
}: CasesViewProps) {
  const [filters, setFilters] = useState<CaseFilters>(defaultFilters());
  const [showFilters, setShowFilters] = useState(false);
  const [viewName, setViewName] = useState('');

  const uniqueCities = useMemo(
    () => Array.from(new Set(cases.map((c) => c.city).filter(Boolean) as string[])).sort(),
    [cases]
  );

  const filtered = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    return cases.filter((c) => {
      if (q) {
        const hay = `${c.caseRef} ${c.tmNumber || ''} ${c.markName} ${c.clientName || ''} ${c.agentName || ''} ${c.city || ''} ${c.journalNumber || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filters.stage !== 'all' && c.stage !== filters.stage) return false;
      if (filters.subStage !== 'all' && c.subStage !== filters.subStage) return false;
      if (filters.clientId !== 'all' && c.clientId !== filters.clientId) return false;
      if (filters.agentId !== 'all' && c.agentId !== filters.agentId) return false;
      if (filters.niceClass && c.niceClass !== filters.niceClass) return false;
      if (filters.city && (c.city || '').toLowerCase() !== filters.city.toLowerCase()) return false;
      if (filters.journalNumber && !(c.journalNumber || '').includes(filters.journalNumber.trim())) return false;
      if (filters.paymentStatus !== 'all' && getPaymentSummaryStatus(c) !== filters.paymentStatus) return false;
      if (filters.filingFrom && (c.filingDate || '') < filters.filingFrom) return false;
      if (filters.filingTo && (c.filingDate || '') > filters.filingTo) return false;
      if (filters.deadlineState === 'overdue') {
        const s = getDaysRemaining(c.statutoryDeadline);
        const i = getDaysRemaining(c.internalDeadline);
        if (!((s !== null && s < 0) || (i !== null && i < 0))) return false;
      }
      if (filters.deadlineState === 'due_soon') {
        const s = getDaysRemaining(c.statutoryDeadline);
        const i = getDaysRemaining(c.internalDeadline);
        if (!((s !== null && s >= 0 && s <= 14) || (i !== null && i >= 0 && i <= 14))) return false;
      }
      if (filters.deadlineState === 'statutory' && !c.statutoryDeadline) return false;
      if (filters.tags.length > 0 && !filters.tags.every((t) => (c.tags || []).includes(t))) return false;
      return true;
    });
  }, [cases, filters]);

  const toggleFilterTag = (tag: string) => {
    setFilters((prev) => ({
      ...prev,
      tags: prev.tags.includes(tag) ? prev.tags.filter((t) => t !== tag) : [...prev.tags, tag],
    }));
  };

  const handleSaveView = async () => {
    if (!viewName.trim()) return;
    try {
      await saveFilterView(viewName, filters, false, profile);
      setViewName('');
      await onRefresh();
      notify('Saved view preset created.');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Unable to save view.', 'err');
    }
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-1 min-w-[260px] max-w-md items-center gap-2 px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)]">
          <Search className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />
          <input
            value={filters.search}
            onChange={(e) => setFilters({ ...filters, search: e.target.value })}
            placeholder="Search ref, TM/CPR, mark, client, agent, journal..."
            className="w-full bg-transparent text-sm focus:outline-none"
          />
          {filters.search && (
            <button type="button" onClick={() => setFilters({ ...filters, search: '' })} className="text-[var(--ink-muted)] cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
              showFilters
                ? 'border-[#351354] bg-[#351354] text-white dark:border-[#FF6418] dark:bg-[#FF6418]'
                : 'border-[var(--line)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)]'
            }`}
          >
            <Filter className="w-3.5 h-3.5" />
            Advanced Filters
          </button>
          <button
            type="button"
            onClick={() => exportCasesCsv(filtered)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)] text-xs font-medium cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>
          <button
            type="button"
            onClick={onExportExcel}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)] text-xs font-medium cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
            Excel
          </button>
          {['admin', 'manager', 'associate'].includes(profile.role) && (
            <button
              type="button"
              onClick={onNewCase}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF6418] hover:bg-[#e55612] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              New Case
            </button>
          )}
        </div>
      </div>

      {/* Saved Views Bar */}
      {savedViews.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-[var(--ink-muted)] font-medium">Saved views:</span>
          {savedViews.map((v) => (
            <div key={v.id} className="inline-flex items-center rounded-md border border-[var(--line)] bg-[var(--surface)] overflow-hidden">
              <button
                type="button"
                onClick={() => setFilters(v.filters)}
                className="px-2.5 py-1 hover:bg-[var(--surface-subtle)] font-medium cursor-pointer"
              >
                {v.name}
              </button>
              <button
                type="button"
                onClick={async () => {
                  await deleteSavedView(v.id);
                  await onRefresh();
                }}
                className="px-1.5 py-1 text-[var(--ink-muted)] hover:text-red-600 border-l border-[var(--line)] cursor-pointer"
                aria-label="Delete saved view"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Stage Quick Segmented Filter */}
      <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[var(--surface-subtle)] w-fit">
        {[
          { id: 'all', label: `All (${cases.length})` },
          { id: 'stage_1', label: 'Stage 1' },
          { id: 'stage_2', label: 'Stage 2' },
          { id: 'stage_3', label: 'Stage 3' },
          { id: 'stage_4', label: 'Stage 4' },
          { id: 'completed', label: 'Completed' },
          { id: 'stopped', label: 'Stopped' },
        ].map((st) => (
          <button
            key={st.id}
            type="button"
            onClick={() => setFilters({ ...filters, stage: st.id })}
            className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
              filters.stage === st.id
                ? 'bg-[var(--surface)] text-[#351354] dark:text-white shadow-sm'
                : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
            }`}
          >
            {st.label}
          </button>
        ))}
      </div>

      {/* Expandable Full Advanced Filter Panel */}
      {showFilters && (
        <div className="p-5 rounded-xl border border-[var(--line)] bg-[var(--surface)] space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <label className="block">
              <span className="text-[var(--ink-muted)]">Sub-Stage</span>
              <select
                value={filters.subStage}
                onChange={(e) => setFilters({ ...filters, subStage: e.target.value })}
                className="mt-1 w-full px-2.5 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]"
              >
                <option value="all">All Sub-Stages</option>
                {Object.entries(SUB_STAGE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-[var(--ink-muted)]">Client</span>
              <select
                value={filters.clientId}
                onChange={(e) => setFilters({ ...filters, clientId: e.target.value })}
                className="mt-1 w-full px-2.5 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]"
              >
                <option value="all">All Clients</option>
                {clients.map((cl) => (
                  <option key={cl.id} value={cl.id}>
                    {cl.companyName || cl.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-[var(--ink-muted)]">Agent</span>
              <select
                value={filters.agentId}
                onChange={(e) => setFilters({ ...filters, agentId: e.target.value })}
                className="mt-1 w-full px-2.5 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]"
              >
                <option value="all">All Agents</option>
                {agents.map((ag) => (
                  <option key={ag.id} value={ag.id}>
                    {ag.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-[var(--ink-muted)]">Payment Status</span>
              <select
                value={filters.paymentStatus}
                onChange={(e) => setFilters({ ...filters, paymentStatus: e.target.value as CaseFilters['paymentStatus'] })}
                className="mt-1 w-full px-2.5 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]"
              >
                <option value="all">All Statuses</option>
                <option value="cleared">Fully Cleared</option>
                <option value="blocked">Gate Blocked</option>
                <option value="pending">Pending Balance</option>
              </select>
            </label>
            <label className="block">
              <span className="text-[var(--ink-muted)]">Nice Class</span>
              <select
                value={filters.niceClass}
                onChange={(e) => setFilters({ ...filters, niceClass: e.target.value })}
                className="mt-1 w-full px-2.5 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono"
              >
                <option value="">All Classes</option>
                {NICE_CLASSES.map((n) => (
                  <option key={n} value={n}>
                    Class {n}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-[var(--ink-muted)]">City</span>
              <select
                value={filters.city}
                onChange={(e) => setFilters({ ...filters, city: e.target.value })}
                className="mt-1 w-full px-2.5 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]"
              >
                <option value="">All Cities</option>
                {uniqueCities.map((city) => (
                  <option key={city} value={city}>
                    {city}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-[var(--ink-muted)]">Journal No.</span>
              <input
                value={filters.journalNumber}
                onChange={(e) => setFilters({ ...filters, journalNumber: e.target.value })}
                placeholder="e.g. 912"
                className="mt-1 w-full px-2.5 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono"
              />
            </label>
            <label className="block">
              <span className="text-[var(--ink-muted)]">Deadlines</span>
              <select
                value={filters.deadlineState}
                onChange={(e) => setFilters({ ...filters, deadlineState: e.target.value as CaseFilters['deadlineState'] })}
                className="mt-1 w-full px-2.5 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]"
              >
                <option value="all">Any</option>
                <option value="overdue">Overdue</option>
                <option value="due_soon">Due Within 14 Days</option>
                <option value="statutory">Has Statutory Date</option>
              </select>
            </label>
            <label className="block">
              <span className="text-[var(--ink-muted)]">Filing From</span>
              <input
                type="date"
                value={filters.filingFrom}
                onChange={(e) => setFilters({ ...filters, filingFrom: e.target.value })}
                className="mt-1 w-full px-2.5 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono"
              />
            </label>
            <label className="block">
              <span className="text-[var(--ink-muted)]">Filing To</span>
              <input
                type="date"
                value={filters.filingTo}
                onChange={(e) => setFilters({ ...filters, filingTo: e.target.value })}
                className="mt-1 w-full px-2.5 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono"
              />
            </label>
          </div>

          <div>
            <div className="text-xs text-[var(--ink-muted)] mb-1.5">Filter by multiple tags</div>
            <div className="flex flex-wrap gap-1.5">
              {DEFAULT_TAG_SUGGESTIONS.map((tag) => {
                const active = filters.tags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleFilterTag(tag)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer ${
                      active
                        ? 'bg-[#351354] text-white dark:bg-[#FF6418]'
                        : 'bg-[var(--surface-subtle)] text-[var(--ink-muted)]'
                    }`}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[var(--line)]">
            <div className="flex items-center gap-2">
              <input
                value={viewName}
                onChange={(e) => setViewName(e.target.value)}
                placeholder="Save current filters as..."
                className="px-3 py-1.5 rounded-lg border border-[var(--line)] bg-[var(--canvas)] text-xs"
              />
              <button
                type="button"
                onClick={handleSaveView}
                disabled={!viewName.trim()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#351354] text-white text-xs font-medium disabled:opacity-40 cursor-pointer"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                Save View
              </button>
            </div>
            <button
              type="button"
              onClick={() => setFilters(defaultFilters())}
              className="text-xs text-[#FF6418] hover:underline font-medium cursor-pointer"
            >
              Reset All Filters
            </button>
          </div>
        </div>
      )}

      {/* Results Table */}
      <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[var(--surface-subtle)] text-[var(--ink-muted)] border-b border-[var(--line)]">
              <tr>
                <th className="text-left px-4 py-3 font-medium">Case Ref / TM</th>
                <th className="text-left px-4 py-3 font-medium">Mark &amp; Class</th>
                <th className="text-left px-4 py-3 font-medium">Client / City</th>
                <th className="text-left px-4 py-3 font-medium">Agent</th>
                <th className="text-left px-4 py-3 font-medium">Stage</th>
                <th className="text-left px-4 py-3 font-medium w-36">Progress</th>
                <th className="text-left px-4 py-3 font-medium">Statutory Due</th>
                <th className="text-left px-4 py-3 font-medium">Gate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {filtered.map((c) => {
                const prog = getStageProgressPercent(c);
                const pStatus = getPaymentSummaryStatus(c);
                const statDays = getDaysRemaining(c.statutoryDeadline);
                return (
                  <tr
                    key={c.id}
                    onClick={() => onOpenCase(c.id)}
                    className="hover:bg-[var(--surface-subtle)]/60 cursor-pointer transition-colors"
                  >
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="font-mono font-semibold text-[#351354] dark:text-[#C5A568]">{c.caseRef}</div>
                      <div className="font-mono text-[11px] text-[var(--ink-muted)]">{c.tmNumber || 'Pending'}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[var(--ink)]">{c.markName}</div>
                      <div className="text-[11px] text-[var(--ink-muted)]">
                        Class {c.niceClass || '—'} · {c.markType || 'Word'}
                        {c.tags && c.tags.length > 0 ? ` · ${c.tags.join(', ')}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div>{c.clientName || '—'}</div>
                      <div className="text-[11px] text-[var(--ink-muted)]">{c.city || '—'}</div>
                    </td>
                    <td className="px-4 py-3 text-[var(--ink-muted)]">{c.agentName || 'Unassigned'}</td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="font-medium">{STAGE_SHORT_LABELS[c.stage]}</div>
                      <div className="text-[11px] text-[var(--ink-muted)]">{SUB_STAGE_LABELS[c.subStage] || c.subStage}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-1.5 rounded-full bg-[var(--line)] overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${prog}%`,
                              backgroundColor: c.stage === 'stopped' ? '#DC2626' : c.stage === 'completed' ? '#16A34A' : '#FF6418',
                            }}
                          />
                        </div>
                        <span className="font-mono text-[11px]">{prog}%</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap font-mono">
                      <div className={statDays !== null && statDays < 0 ? 'text-red-600 font-semibold' : ''}>
                        {formatShortDate(c.statutoryDeadline)}
                      </div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap font-medium">
                      {pStatus === 'cleared' ? (
                        <span className="text-emerald-700 dark:text-emerald-400">Cleared</span>
                      ) : pStatus === 'blocked' ? (
                        <span className="text-[#FF6418] inline-flex items-center gap-1">
                          <Lock className="w-3 h-3" /> Blocked
                        </span>
                      ) : (
                        <span className="text-[var(--ink-muted)]">Pending</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-[var(--ink-muted)]">
                    No cases match your current filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-2.5 border-t border-[var(--line)] text-[11px] text-[var(--ink-muted)] flex items-center justify-between">
          <span>Showing {filtered.length} of {cases.length} cases</span>
          <span>Click any row to open Workbench</span>
        </div>
      </div>
    </div>
  );
}
