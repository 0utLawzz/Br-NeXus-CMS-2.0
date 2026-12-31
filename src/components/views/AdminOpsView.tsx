import React, { useMemo, useState } from 'react';
import {
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';
import {
  AlertTriangle,
  BellRing,
  CheckCheck,
  FileSpreadsheet,
  Save,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  AuditLog,
  CaseDocument,
  CaseRecord,
  JournalEntry,
  LedgerEntry,
  NotificationItem,
  SystemSettings,
  UserProfile,
  UserRole,
} from '../../types/cms';
import {
  STAGE_SHORT_LABELS,
  formatCurrency,
  formatShortDate,
  getDaysRemaining,
  getPaymentSummaryStatus,
} from '../../lib/workflow';
import {
  markNotificationRead,
  removeLegacySampleData,
  saveSystemSettings,
  updateUserRole,
} from '../../lib/cmsService';
import { AUTHORIZED_VIEWER_EMAILS } from '../../lib/authConfig';

interface AdminOpsViewProps {
  mode: 'notifications' | 'reports' | 'audit' | 'settings';
  cases: CaseRecord[];
  ledger: LedgerEntry[];
  journals: JournalEntry[];
  documents: CaseDocument[];
  auditLogs: AuditLog[];
  notifications: NotificationItem[];
  users: UserProfile[];
  settings: SystemSettings;
  profile: UserProfile;
  onOpenCase: (id: string) => void;
  onExportExcel: () => void;
  onRefresh: () => Promise<void>;
  notify: (msg: string, tone?: 'ok' | 'err') => void;
}

export function AdminOpsView({
  mode,
  cases,
  ledger,
  journals,
  documents,
  auditLogs,
  notifications,
  users,
  settings,
  profile,
  onOpenCase,
  onExportExcel,
  onRefresh,
  notify,
}: AdminOpsViewProps) {
  const [formSettings, setFormSettings] = useState(settings);
  const [saving, setSaving] = useState(false);

  // Live synthesized alerts for Notification Center
  const liveAlerts = useMemo(() => {
    const out: Array<{ id: string; caseId?: string; severity: 'critical' | 'warning' | 'info'; kind: string; title: string; detail: string }> = [];

    cases.forEach((c) => {
      if (c.stage === 'stopped' || c.stage === 'completed') return;
      const statDays = getDaysRemaining(c.statutoryDeadline);
      if (statDays !== null && statDays < 0) {
        out.push({
          id: `ov-${c.id}`,
          caseId: c.id,
          severity: 'critical',
          kind: 'Statutory Overdue',
          title: `${c.caseRef} — ${c.markName}`,
          detail: `Statutory legal deadline overdue by ${Math.abs(statDays)} days (${formatShortDate(c.statutoryDeadline)}).`,
        });
      } else if (statDays !== null && statDays <= settings.deadlineWarningDays) {
        out.push({
          id: `due-${c.id}`,
          caseId: c.id,
          severity: 'warning',
          kind: 'Upcoming Statutory Deadline',
          title: `${c.caseRef} — ${c.markName}`,
          detail: `Due in ${statDays} days (${formatShortDate(c.statutoryDeadline)}).`,
        });
      }
      if (getPaymentSummaryStatus(c) === 'blocked') {
        out.push({
          id: `pay-${c.id}`,
          caseId: c.id,
          severity: 'warning',
          kind: 'Payment Gate Pending',
          title: `${c.caseRef} blocked at ${STAGE_SHORT_LABELS[c.stage]}`,
          detail: `Required fee clearance not yet posted in ledger.`,
        });
      }
      const hasDoc = documents.some((d) => d.caseId === c.id);
      if (!hasDoc) {
        out.push({
          id: `doc-${c.id}`,
          caseId: c.id,
          severity: 'info',
          kind: 'Missing Document',
          title: `${c.caseRef} has no stage document`,
          detail: `Upload acknowledgement, receipt, or scan to the Document Vault.`,
        });
      }
      if (c.stage === 'stage_4' && !c.deliveryConfirmed) {
        out.push({
          id: `cert-${c.id}`,
          caseId: c.id,
          severity: 'info',
          kind: 'Certificate Delivery',
          title: `${c.caseRef} awaiting delivery confirmation`,
          detail: `Certificate status: ${c.subStage.replace(/_/g, ' ')}.`,
        });
      }
    });

    journals
      .filter((j) => j.matchStatus === 'suggested')
      .forEach((j) => {
        out.push({
          id: `jrn-${j.id}`,
          caseId: j.matchedCaseId,
          severity: 'info',
          kind: 'Journal Match',
          title: `Journal #${j.journalNumber} matched ${j.matchedCaseRef}`,
          detail: `"${j.markName}" matched with ${j.matchConfidence}% confidence — review & confirm.`,
        });
      });

    return out;
  }, [cases, documents, journals, settings.deadlineWarningDays]);

  if (mode === 'notifications') {
    return (
      <div className="space-y-6">
        <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] overflow-hidden">
          <div className="px-5 py-4 border-b border-[var(--line)] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <BellRing className="w-4 h-4 text-[#FF6418]" />
              <h3 className="font-display text-sm font-bold">Live Actionable Alerts ({liveAlerts.length})</h3>
            </div>
            <span className="text-xs text-[var(--ink-muted)]">Deadlines, payments, matches &amp; missing docs</span>
          </div>
          <div className="divide-y divide-[var(--line)]">
            {liveAlerts.map((a) => (
              <div
                key={a.id}
                onClick={() => a.caseId && onOpenCase(a.caseId)}
                className={`px-5 py-3.5 flex items-start justify-between gap-4 hover:bg-[var(--surface-subtle)]/50 ${
                  a.caseId ? 'cursor-pointer' : ''
                }`}
              >
                <div className="flex items-start gap-3">
                  <AlertTriangle
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      a.severity === 'critical'
                        ? 'text-red-600'
                        : a.severity === 'warning'
                        ? 'text-[#FF6418]'
                        : 'text-[#C5A568]'
                    }`}
                  />
                  <div>
                    <div className="text-xs font-semibold">{a.title}</div>
                    <div className="text-[11px] text-[var(--ink-muted)] mt-0.5">{a.detail}</div>
                  </div>
                </div>
                <span className="text-[11px] font-medium whitespace-nowrap text-[var(--ink-muted)]">
                  {a.kind}
                </span>
              </div>
            ))}
            {liveAlerts.length === 0 && (
              <div className="p-8 text-center text-xs text-[var(--ink-muted)]">
                All cases clear — no active reminders right now.
              </div>
            )}
          </div>
        </div>

        {notifications.length > 0 && (
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[var(--line)] text-xs font-bold font-display">
              Recorded Notifications
            </div>
            <div className="divide-y divide-[var(--line)]">
              {notifications.map((n) => (
                <div key={n.id} className="px-5 py-3 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <div className={n.read ? 'text-[var(--ink-muted)]' : 'font-semibold'}>{n.title}</div>
                    <div className="text-[11px] text-[var(--ink-muted)]">{n.message}</div>
                  </div>
                  {!n.read && (
                    <button
                      type="button"
                      onClick={async () => {
                        await markNotificationRead(n.id);
                        await onRefresh();
                      }}
                      className="inline-flex items-center gap-1 text-[#351354] dark:text-[#C5A568] font-medium cursor-pointer shrink-0"
                    >
                      <CheckCheck className="w-3.5 h-3.5" /> Mark Read
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  if (mode === 'reports') {
    const stageData = [
      { name: 'Stage 1', value: cases.filter((c) => c.stage === 'stage_1').length, color: '#351354' },
      { name: 'Stage 2', value: cases.filter((c) => c.stage === 'stage_2').length, color: '#6D28D9' },
      { name: 'Stage 3', value: cases.filter((c) => c.stage === 'stage_3').length, color: '#FF6418' },
      { name: 'Stage 4', value: cases.filter((c) => c.stage === 'stage_4').length, color: '#C5A568' },
      { name: 'Completed', value: cases.filter((c) => c.stage === 'completed').length, color: '#16A34A' },
      { name: 'Stopped', value: cases.filter((c) => c.stage === 'stopped').length, color: '#DC2626' },
    ].filter((d) => d.value > 0);

    const byClass = Object.entries(
      cases.reduce<Record<string, number>>((acc, c) => {
        const key = c.niceClass ? `Class ${c.niceClass}` : 'Unassigned';
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      }, {})
    ).sort((a, b) => b[1] - a[1]);

    const clientCollected = ledger
      .filter((l) => l.ledgerType === 'client' && l.entryKind === 'receipt' && l.status === 'cleared')
      .reduce((s, l) => s + l.amount, 0);
    const clientOutstanding = cases
      .filter((c) => c.stage !== 'stopped')
      .reduce((sum, c) => {
        const due = (c.s1Fee || 0) + (c.s2Fee || 0) + (c.s3Fee || 0) + (c.s4Fee || 0) + (c.deliveryFee || 0);
        const paid = (c.s1Paid || 0) + (c.s2Paid || 0) + (c.s3Paid || 0) + (c.s4Paid || 0) + (c.deliveryPaid || 0);
        return sum + Math.max(0, due - paid);
      }, 0);

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold">Reports &amp; Portfolio Analytics</h2>
            <p className="text-xs text-[var(--ink-muted)] mt-0.5">
              Export full multi-sheet Excel workbook including Cases, Ledger, Oppositions, Journals &amp; Audit History
            </p>
          </div>
          <button
            type="button"
            onClick={onExportExcel}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#351354] hover:bg-[#44196b] text-white text-xs font-semibold cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Export Excel Workbook (.xlsx)
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-6 p-6 rounded-xl border border-[var(--line)] bg-[var(--surface)]">
            <h3 className="font-display text-sm font-bold mb-4">Portfolio Mix by Stage</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={stageData} dataKey="value" nameKey="name" innerRadius={58} outerRadius={88} paddingAngle={2}>
                    {stageData.map((d) => <Cell key={d.name} fill={d.color} />)}
                  </Pie>
                  <Tooltip contentStyle={{ background: 'var(--surface)', borderColor: 'var(--line)', borderRadius: 8, fontSize: 12 }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="flex flex-wrap gap-4 justify-center text-xs mt-2">
              {stageData.map((d) => (
                <span key={d.name} className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: d.color }} />
                  {d.name}: <strong className="font-mono">{d.value}</strong>
                </span>
              ))}
            </div>
          </div>

          <div className="lg:col-span-6 p-6 rounded-xl border border-[var(--line)] bg-[var(--surface)] space-y-5">
            <div>
              <h3 className="font-display text-sm font-bold mb-3">Financial Summary</h3>
              <div className="grid grid-cols-2 gap-4 text-xs">
                <div className="p-4 rounded-lg bg-[var(--canvas)] border border-[var(--line)]">
                  <div className="text-[var(--ink-muted)]">Client Receipts</div>
                  <div className="font-mono text-lg font-bold text-emerald-700 dark:text-emerald-400 mt-1">
                    {formatCurrency(clientCollected, settings.currency)}
                  </div>
                </div>
                <div className="p-4 rounded-lg bg-[var(--canvas)] border border-[var(--line)]">
                  <div className="text-[var(--ink-muted)]">Outstanding Balance</div>
                  <div className="font-mono text-lg font-bold text-[#FF6418] mt-1">
                    {formatCurrency(clientOutstanding, settings.currency)}
                  </div>
                </div>
              </div>
            </div>

            <div>
              <h4 className="font-display text-xs font-bold mb-2 text-[var(--ink-muted)]">Distribution by Nice Class</h4>
              <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                {byClass.map(([cls, count]) => (
                  <div key={cls} className="flex items-center gap-3 text-xs">
                    <span className="w-20 font-mono text-[var(--ink-muted)]">{cls}</span>
                    <div className="flex-1 h-2 rounded-full bg-[var(--surface-subtle)] overflow-hidden">
                      <div
                        className="h-full bg-[#FF6418] rounded-full"
                        style={{ width: `${Math.min(100, (count / Math.max(1, cases.length)) * 100)}%` }}
                      />
                    </div>
                    <span className="font-mono font-semibold w-6 text-right">{count}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (mode === 'audit') {
    return (
      <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--line)] flex items-center justify-between">
          <div>
            <h3 className="font-display text-sm font-bold">Immutable Audit Log &amp; Application History</h3>
            <p className="text-xs text-[var(--ink-muted)] mt-0.5">
              Append-only compliance ledger enforced by database rules — updates and deletions blocked
            </p>
          </div>
          <ShieldCheck className="w-4 h-4 text-[#C5A568]" />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[var(--surface-subtle)] text-[var(--ink-muted)] border-b border-[var(--line)]">
              <tr>
                <th className="text-left px-4 py-3 font-medium">Timestamp</th>
                <th className="text-left px-4 py-3 font-medium">Case</th>
                <th className="text-left px-4 py-3 font-medium">Action</th>
                <th className="text-left px-4 py-3 font-medium">Summary &amp; Reason</th>
                <th className="text-left px-4 py-3 font-medium">Actor</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {auditLogs.map((a) => (
                <tr key={a.id} className="hover:bg-[var(--surface-subtle)]/40">
                  <td className="px-4 py-3 font-mono whitespace-nowrap">{formatShortDate(a.createdAt)}</td>
                  <td className="px-4 py-3 font-mono">
                    {a.caseId ? (
                      <button type="button" onClick={() => onOpenCase(a.caseId!)} className="text-[#351354] dark:text-[#C5A568] hover:underline cursor-pointer">
                        {a.caseRef || a.caseId}
                      </button>
                    ) : '—'}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap font-semibold">{a.action.replace(/_/g, ' ')}</td>
                  <td className="px-4 py-3">
                    <div>{a.summary}</div>
                    {a.correctionReason && <div className="text-[11px] text-[#FF6418] mt-0.5">Reason: {a.correctionReason}</div>}
                  </td>
                  <td className="px-4 py-3 text-[var(--ink-muted)] whitespace-nowrap">{a.actorName || a.actorEmail}</td>
                </tr>
              ))}
              {auditLogs.length === 0 && (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-[var(--ink-muted)]">No audit events recorded yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // Settings & RBAC
  const isAdmin = profile.role === 'admin';
  const hasLegacySampleRecords =
    cases.some((c) => c.id.includes('-SAMPLE-')) ||
    ledger.some((l) => l.id.includes('-SAMPLE-')) ||
    journals.some((j) => j.id.includes('-SAMPLE-')) ||
    documents.some((d) => d.id.includes('-SAMPLE-'));
  const pendingViewers = AUTHORIZED_VIEWER_EMAILS.filter(
    (email) => !users.some((u) => u.email.toLowerCase() === email.toLowerCase())
  );

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await saveSystemSettings(formSettings, profile);
      await onRefresh();
      notify('System settings updated.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to save settings.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveSampleRecords = async () => {
    setSaving(true);
    try {
      const removed = await removeLegacySampleData(profile);
      await onRefresh();
      notify(
        removed > 0
          ? `Removed ${removed} legacy sample records from database.`
          : 'No legacy sample records remained.'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to remove sample records.', 'err');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={handleSaveSettings} className="p-6 rounded-xl border border-[var(--line)] bg-[var(--surface)] space-y-5">
        <div>
          <h3 className="font-display text-base font-bold">Workspace &amp; Default Fee Schedule</h3>
          <p className="text-xs text-[var(--ink-muted)] mt-0.5">
            REC and Case Opening charges remain permanently disabled (0) under revised Brandex policy.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <label className="block sm:col-span-2">
            <span className="text-[var(--ink-muted)]">Firm Name</span>
            <input disabled={!isAdmin} value={formSettings.firmName} onChange={(e) => setFormSettings({ ...formSettings, firmName: e.target.value })} className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] disabled:opacity-60" />
          </label>
          <label className="block">
            <span className="text-[var(--ink-muted)]">Currency Code</span>
            <input disabled={!isAdmin} value={formSettings.currency} onChange={(e) => setFormSettings({ ...formSettings, currency: e.target.value })} className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono disabled:opacity-60" />
          </label>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 text-xs">
          {[
            { label: 'Default S1', key: 'defaultS1Fee' as const },
            { label: 'Default S2', key: 'defaultS2Fee' as const },
            { label: 'Default S3', key: 'defaultS3Fee' as const },
            { label: 'Default S4', key: 'defaultS4Fee' as const },
            { label: 'Delivery', key: 'defaultDeliveryFee' as const },
            { label: 'Alert Days', key: 'deadlineWarningDays' as const },
          ].map((f) => (
            <label key={f.key} className="block">
              <span className="text-[var(--ink-muted)]">{f.label}</span>
              <input
                type="number"
                min={0}
                disabled={!isAdmin}
                value={formSettings[f.key]}
                onChange={(e) => setFormSettings({ ...formSettings, [f.key]: Number(e.target.value) || 0 })}
                className="mt-1 w-full px-2.5 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono disabled:opacity-60"
              />
            </label>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <label className="block">
            <span className="text-[var(--ink-muted)]">Google Sheets Mirror URL (Optional)</span>
            <input disabled={!isAdmin} value={formSettings.googleSheetsUrl || ''} onChange={(e) => setFormSettings({ ...formSettings, googleSheetsUrl: e.target.value })} placeholder="https://docs.google.com/spreadsheets/..." className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] disabled:opacity-60" />
          </label>
          <label className="block">
            <span className="text-[var(--ink-muted)]">Google Drive Archive Folder URL (Optional)</span>
            <input disabled={!isAdmin} value={formSettings.driveFolderUrl || ''} onChange={(e) => setFormSettings({ ...formSettings, driveFolderUrl: e.target.value })} placeholder="https://drive.google.com/drive/folders/..." className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] disabled:opacity-60" />
          </label>
        </div>

        {isAdmin && (
          <div className="flex justify-end">
            <button type="submit" disabled={saving} className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#351354] hover:bg-[#44196b] text-white text-xs font-semibold cursor-pointer">
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        )}
      </form>

      {/* User Roles & RBAC */}
      <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--line)]">
          <h3 className="font-display text-sm font-bold">User Roles &amp; Access Control</h3>
          <p className="text-xs text-[var(--ink-muted)] mt-0.5">
            Admin: full + controlled corrections · Manager: docs/cases · Associate: case ops · Finance: ledger · Viewer: read-only
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[var(--surface-subtle)] text-[var(--ink-muted)] border-b border-[var(--line)]">
              <tr>
                <th className="text-left px-4 py-3 font-medium">Staff Member</th>
                <th className="text-left px-4 py-3 font-medium">Email</th>
                <th className="text-left px-4 py-3 font-medium">Role</th>
                <th className="text-left px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {users.map((u) => (
                <tr key={u.uid}>
                  <td className="px-4 py-3 font-semibold">{u.displayName}</td>
                  <td className="px-4 py-3 font-mono text-[var(--ink-muted)]">{u.email}</td>
                  <td className="px-4 py-3">
                    {isAdmin && u.uid !== profile.uid ? (
                      <select
                        value={u.role}
                        onChange={async (e) => {
                          await updateUserRole(u, e.target.value as UserRole, u.active, profile);
                          await onRefresh();
                          notify(`Updated ${u.displayName}'s role.`);
                        }}
                        className="px-2.5 py-1.5 rounded border border-[var(--line)] bg-[var(--canvas)]"
                      >
                        <option value="admin">Admin</option>
                        <option value="manager">Manager</option>
                        <option value="associate">Associate</option>
                        <option value="finance">Finance</option>
                        <option value="viewer">Viewer</option>
                      </select>
                    ) : (
                      <span className="capitalize font-medium">{u.role}</span>
                    )}
                  </td>
                  <td className="px-4 py-3">{u.active ? 'Active' : 'Suspended'}</td>
                </tr>
              ))}
              {pendingViewers.map((email) => (
                <tr key={email} className="bg-[var(--surface-subtle)]/30">
                  <td className="px-4 py-3 font-medium text-[var(--ink-muted)]">Pre-authorized Viewer</td>
                  <td className="px-4 py-3 font-mono text-[var(--ink-muted)]">{email}</td>
                  <td className="px-4 py-3 capitalize font-medium">viewer</td>
                  <td className="px-4 py-3 text-[#C5A568] font-medium">Pending first sign-in</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {isAdmin && hasLegacySampleRecords && (
        <div className="p-5 rounded-xl border border-red-300/70 dark:border-red-900/70 bg-red-50/40 dark:bg-red-950/20 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h4 className="font-display text-sm font-bold text-red-700 dark:text-red-300">
              Existing Sample Records Detected
            </h4>
            <p className="text-xs text-[var(--ink-muted)] mt-0.5">
              Remove previously loaded sample cases, clients, ledger entries, oppositions, journals, and documents. Real records are untouched.
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={handleRemoveSampleRecords}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {saving ? 'Removing...' : 'Delete Sample Data'}
          </button>
        </div>
      )}
    </div>
  );
}
