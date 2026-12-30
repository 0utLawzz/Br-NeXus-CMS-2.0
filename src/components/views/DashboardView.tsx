import {
  Bar,
  BarChart,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowUpRight,
  AlertCircle,
  BookOpenCheck,
  Database,
  Lock,
  Plus,
  Scale,
} from 'lucide-react';
import {
  CaseRecord,
  JournalEntry,
  LedgerEntry,
  ModuleKey,
  OppositionEvent,
  SystemSettings,
  UserProfile,
} from '../../types/cms';
import {
  STAGE_SHORT_LABELS,
  SUB_STAGE_LABELS,
  formatCurrency,
  formatShortDate,
  getDaysRemaining,
  getPaymentSummaryStatus,
  getStageProgressPercent,
} from '../../lib/workflow';
import { BrandMark } from '../BrandMark';

interface DashboardViewProps {
  cases: CaseRecord[];
  ledger: LedgerEntry[];
  oppositions: OppositionEvent[];
  journals: JournalEntry[];
  settings: SystemSettings;
  profile: UserProfile;
  seeding: boolean;
  onSeedSample: () => Promise<void>;
  onOpenCase: (id: string) => void;
  onNewCase: () => void;
  onNavigate: (m: ModuleKey) => void;
}

export function DashboardView({
  cases,
  ledger,
  oppositions,
  journals,
  settings,
  profile,
  seeding,
  onSeedSample,
  onOpenCase,
  onNewCase,
  onNavigate,
}: DashboardViewProps) {
  if (cases.length === 0) {
    return (
      <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-10 sm:p-14 text-center max-w-2xl mx-auto mt-10 shadow-sm animate-scale-in">
        <div className="flex justify-center mb-5">
          <BrandMark dark={false} size="lg" variant="banner" showWordmark showTagline={false} />
        </div>
        <h2 className="font-display text-2xl font-bold tracking-tight">
          Initialize Your Brandex Command Center
        </h2>
        <p className="text-sm text-[var(--ink-muted)] mt-2 max-w-lg mx-auto leading-relaxed">
          Your isolated development database is connected and ready. Open your first trademark
          application or load a realistic 8-case sample portfolio spanning all 4 workflow stages,
          payment gates, oppositions, journal matches, and certificates.
        </p>
        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          {profile.role === 'admin' && (
            <button
              type="button"
              onClick={onSeedSample}
              disabled={seeding}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#351354] hover:bg-[#44196b] text-white text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer"
            >
              <Database className="w-4 h-4" />
              {seeding ? 'Loading Portfolio...' : 'Load Sample Portfolio'}
            </button>
          )}
          <button
            type="button"
            onClick={onNewCase}
            disabled={!['admin', 'manager', 'associate'].includes(profile.role)}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#FF6418] hover:bg-[#e55612] text-white text-sm font-semibold transition-colors disabled:opacity-50 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Open First Case
          </button>
        </div>
      </div>
    );
  }

  const activeCases = cases.filter((c) => c.stage !== 'completed' && c.stage !== 'stopped');
  const blockedCases = activeCases.filter((c) => getPaymentSummaryStatus(c) === 'blocked');
  const activeOpps = oppositions.filter(
    (o) => !['dismissed', 'sustained', 'settled'].includes(o.status)
  );
  const suggestedMatches = journals.filter((j) => j.matchStatus === 'suggested');

  const clientPaid = ledger
    .filter((l) => l.ledgerType === 'client' && l.entryKind === 'receipt' && l.status !== 'void')
    .reduce((sum, l) => sum + l.amount, 0);
  const clientOutstanding = cases.reduce((sum, c) => {
    if (c.stage === 'stopped') return sum;
    const due = (c.s1Fee || 0) + (c.s2Fee || 0) + (c.s3Fee || 0) + (c.s4Fee || 0) + (c.deliveryFee || 0);
    const paid = (c.s1Paid || 0) + (c.s2Paid || 0) + (c.s3Paid || 0) + (c.s4Paid || 0) + (c.deliveryPaid || 0);
    return sum + Math.max(0, due - paid);
  }, 0);

  const stageCounts = [
    { name: 'Stage 1', count: cases.filter((c) => c.stage === 'stage_1').length, color: '#351354' },
    { name: 'Stage 2', count: cases.filter((c) => c.stage === 'stage_2').length, color: '#6D28D9' },
    { name: 'Stage 3', count: cases.filter((c) => c.stage === 'stage_3').length, color: '#FF6418' },
    { name: 'Stage 4', count: cases.filter((c) => c.stage === 'stage_4').length, color: '#C5A568' },
    { name: 'Completed', count: cases.filter((c) => c.stage === 'completed').length, color: '#16A34A' },
    { name: 'Stopped', count: cases.filter((c) => c.stage === 'stopped').length, color: '#DC2626' },
  ];

  const upcomingDeadlines = activeCases
    .flatMap((c) => {
      const items: Array<{ caseItem: CaseRecord; kind: 'Statutory' | 'Internal'; date: string; days: number }> = [];
      const stat = getDaysRemaining(c.statutoryDeadline);
      if (stat !== null && c.statutoryDeadline) {
        items.push({ caseItem: c, kind: 'Statutory', date: c.statutoryDeadline, days: stat });
      }
      const intl = getDaysRemaining(c.internalDeadline);
      if (intl !== null && c.internalDeadline) {
        items.push({ caseItem: c, kind: 'Internal', date: c.internalDeadline, days: intl });
      }
      return items;
    })
    .sort((a, b) => a.days - b.days)
    .slice(0, 6);

  return (
    <div className="space-y-6">
      {/* Top KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="p-5 rounded-xl border border-[var(--line)] bg-[var(--surface)] card-lift">
          <div className="text-xs font-medium text-[var(--ink-muted)]">Active Portfolio</div>
          <div className="font-display text-3xl font-bold mt-1.5 tabular-nums">{activeCases.length}</div>
          <div className="text-xs text-[var(--ink-muted)] mt-2 tabular-nums">
            {cases.length} total · {cases.filter((c) => c.stage === 'completed').length} completed
          </div>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('cases')}
          className="text-left p-5 rounded-xl border border-[var(--line)] bg-[var(--surface)] hover:border-[#FF6418]/60 card-lift cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-medium text-[var(--ink-muted)]">
            <span>Payment-Gated Hold</span>
            <Lock className="w-3.5 h-3.5 text-[#FF6418]" />
          </div>
          <div className="font-display text-3xl font-bold mt-1.5 text-[#FF6418] tabular-nums">
            {blockedCases.length}
          </div>
          <div className="text-xs text-[var(--ink-muted)] mt-2">
            Awaiting S1–S4 or delivery clearance
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('ledger')}
          className="text-left p-5 rounded-xl border border-[var(--line)] bg-[var(--surface)] hover:border-[#351354]/40 card-lift cursor-pointer"
        >
          <div className="text-xs font-medium text-[var(--ink-muted)]">Client Collections</div>
          <div className="font-mono text-2xl font-bold mt-2 tabular-nums text-[#351354] dark:text-[#C5A568]">
            {formatCurrency(clientPaid, settings.currency)}
          </div>
          <div className="text-xs text-[var(--ink-muted)] mt-2 font-mono tabular-nums">
            {formatCurrency(clientOutstanding, settings.currency)} scheduled balance
          </div>
        </button>

        <div className="p-5 rounded-xl border border-[var(--line)] bg-[var(--surface)] card-lift">
          <div className="text-xs font-medium text-[var(--ink-muted)]">Legal &amp; Journal Watch</div>
          <div className="flex items-baseline gap-4 mt-1.5">
            <div>
              <span className="font-display text-3xl font-bold tabular-nums">{activeOpps.length}</span>
              <span className="text-xs text-[var(--ink-muted)] ml-1.5">oppositions</span>
            </div>
            <div>
              <span className="font-display text-3xl font-bold tabular-nums text-[#C5A568]">
                {suggestedMatches.length}
              </span>
              <span className="text-xs text-[var(--ink-muted)] ml-1.5">matches</span>
            </div>
          </div>
          <div className="flex items-center gap-3 mt-2 text-xs">
            <button
              type="button"
              onClick={() => onNavigate('oppositions')}
              className="text-[#351354] dark:text-[#C5A568] hover:underline font-medium cursor-pointer"
            >
              Proceedings
            </button>
            <span className="text-[var(--line)]">·</span>
            <button
              type="button"
              onClick={() => onNavigate('journals')}
              className="text-[#FF6418] hover:underline font-medium cursor-pointer"
            >
              Review Matches
            </button>
          </div>
        </div>
      </div>

      {/* Main Split: Stage Pipeline Chart + Deadline Radar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 p-6 rounded-xl border border-[var(--line)] bg-[var(--surface)] flex flex-col">
          <div className="flex items-center justify-between mb-5">
            <div>
              <h3 className="font-display text-base font-bold">Workflow Stage Distribution</h3>
              <p className="text-xs text-[var(--ink-muted)] mt-0.5">
                Live count across Application, Processing, Publication, and Registration
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#351354] dark:text-[#C5A568] hover:underline cursor-pointer"
            >
              Analytics
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex-1 min-h-[240px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stageCounts} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: 'var(--ink-muted)' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: 'var(--ink-muted)' }} axisLine={false} tickLine={false} />
                <Tooltip
                  cursor={{ fill: 'var(--surface-subtle)' }}
                  contentStyle={{
                    backgroundColor: 'var(--surface)',
                    borderColor: 'var(--line)',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: 'var(--ink)',
                  }}
                />
                <Bar dataKey="count" radius={[6, 6, 0, 0]} maxBarSize={48}>
                  {stageCounts.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-5 p-6 rounded-xl border border-[var(--line)] bg-[var(--surface)] flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="font-display text-base font-bold">Deadline Radar</h3>
              <p className="text-xs text-[var(--ink-muted)] mt-0.5">
                Statutory legal deadlines distinguished from internal targets
              </p>
            </div>
            <AlertCircle className="w-4 h-4 text-[#FF6418]" />
          </div>

          <div className="divide-y divide-[var(--line)] flex-1">
            {upcomingDeadlines.map((d, idx) => (
              <button
                key={`${d.caseItem.id}-${d.kind}-${idx}`}
                type="button"
                onClick={() => onOpenCase(d.caseItem.id)}
                className="w-full text-left py-3 flex items-center justify-between gap-3 hover:bg-[var(--surface-subtle)]/50 px-2 -mx-2 rounded-lg transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate">{d.caseItem.markName}</div>
                  <div className="text-[11px] text-[var(--ink-muted)] font-mono mt-0.5">
                    {d.caseItem.caseRef} · {d.kind} · {formatShortDate(d.date)}
                  </div>
                </div>
                <div
                  className={`text-xs font-mono font-semibold whitespace-nowrap ${
                    d.days < 0
                      ? 'text-red-600 dark:text-red-400'
                      : d.days <= 7
                      ? 'text-[#FF6418]'
                      : 'text-[var(--ink-muted)]'
                  }`}
                >
                  {d.days < 0 ? `${Math.abs(d.days)}d overdue` : `${d.days}d left`}
                </div>
              </button>
            ))}
            {upcomingDeadlines.length === 0 && (
              <p className="text-xs text-[var(--ink-muted)] py-8 text-center">
                No upcoming deadlines scheduled.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Bottom: Active Case Snapshot & Payment Gate Queue */}
      <div className="p-6 rounded-xl border border-[var(--line)] bg-[var(--surface)]">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="font-display text-base font-bold">Priority Matters &amp; Payment Gates</h3>
            <p className="text-xs text-[var(--ink-muted)] mt-0.5">
              Click any case to inspect workflow progress, ledger clearance, or print its A4 datasheet
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <button
              type="button"
              onClick={() => onNavigate('cases')}
              className="font-semibold text-[#351354] dark:text-[#C5A568] hover:underline cursor-pointer"
            >
              Open Full Register
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[var(--line)] text-[var(--ink-muted)]">
                <th className="text-left py-2.5 pr-4 font-medium">Case / Mark</th>
                <th className="text-left py-2.5 pr-4 font-medium">Client</th>
                <th className="text-left py-2.5 pr-4 font-medium">Stage &amp; Sub-Stage</th>
                <th className="text-left py-2.5 pr-4 font-medium w-44">Progress</th>
                <th className="text-left py-2.5 font-medium">Payment Gate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {cases.slice(0, 6).map((c) => {
                const prog = getStageProgressPercent(c);
                const pStatus = getPaymentSummaryStatus(c);
                return (
                  <tr
                    key={c.id}
                    onClick={() => onOpenCase(c.id)}
                    className="hover:bg-[var(--surface-subtle)]/60 cursor-pointer transition-colors"
                  >
                    <td className="py-3 pr-4">
                      <div className="font-semibold text-[var(--ink)]">{c.markName}</div>
                      <div className="font-mono text-[11px] text-[var(--ink-muted)]">
                        {c.caseRef} · {c.tmNumber || 'TM Pending'} · Cl. {c.niceClass || '—'}
                      </div>
                    </td>
                    <td className="py-3 pr-4 text-[var(--ink-muted)]">{c.clientName || '—'}</td>
                    <td className="py-3 pr-4">
                      <div className="font-medium">{STAGE_SHORT_LABELS[c.stage]}</div>
                      <div className="text-[11px] text-[var(--ink-muted)]">
                        {SUB_STAGE_LABELS[c.subStage] || c.subStage}
                      </div>
                    </td>
                    <td className="py-3 pr-4">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-1.5 rounded-full bg-[var(--line)] overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-500 ${
                              c.stage !== 'stopped' && c.stage !== 'completed' ? 'progress-sheen' : ''
                            }`}
                            style={{
                              width: `${prog}%`,
                              backgroundColor: c.stage === 'stopped' ? '#DC2626' : c.stage === 'completed' ? '#16A34A' : '#FF6418',
                            }}
                          />
                        </div>
                        <span className="font-mono text-[11px] w-8 text-right">{prog}%</span>
                      </div>
                    </td>
                    <td className="py-3 font-medium">
                      {pStatus === 'cleared' ? (
                        <span className="text-emerald-700 dark:text-emerald-400">Cleared</span>
                      ) : pStatus === 'blocked' ? (
                        <span className="text-[#FF6418] inline-flex items-center gap-1">
                          <Lock className="w-3 h-3" /> Gate Locked
                        </span>
                      ) : (
                        <span className="text-[var(--ink-muted)]">Pending</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="mt-4 pt-4 border-t border-[var(--line)] flex flex-wrap items-center gap-4 text-[11px] text-[var(--ink-muted)]">
          <span className="inline-flex items-center gap-1.5">
            <Scale className="w-3.5 h-3.5 text-[#351354] dark:text-[#C5A568]" />
            Alternative Hearing &amp; Accepted paths active
          </span>
          <span className="inline-flex items-center gap-1.5">
            <BookOpenCheck className="w-3.5 h-3.5 text-[#C5A568]" />
            REC &amp; Case Opening Fee: {formatCurrency(0, settings.currency)}
          </span>
        </div>
      </div>
    </div>
  );
}
