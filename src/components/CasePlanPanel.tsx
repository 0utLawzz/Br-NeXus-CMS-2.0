import { useEffect, useState } from 'react';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { CalendarClock, CheckSquare, Save, Square } from 'lucide-react';
import { db, OperationType, handleFirestoreError } from '../lib/firebase';
import {
  APPLICANT_TYPE_DOCS,
  SUB_STAGE_TASKS,
  estimateFollowUpDate,
  getChecklistForStage,
} from '../lib/brandexUtils';
import { CaseRecord, UserProfile } from '../types/cms';
import { SUB_STAGE_LABELS } from '../lib/workflow';

interface CasePlanData {
  task?: string;
  disposition?: string;
  pendingWith?: string;
  applicantType?: string;
  nextAction?: string;
  actionDate?: string;
  followUpDate?: string;
  legalDeadlineDate?: string;
  checklist?: Record<string, boolean>;
  updatedBy?: string;
  updatedAt?: string;
}

interface CasePlanPanelProps {
  caseItem: CaseRecord;
  profile: UserProfile;
  canEdit: boolean;
  notify: (msg: string, tone?: 'ok' | 'err') => void;
}

export function CasePlanPanel({ caseItem, profile, canEdit, notify }: CasePlanPanelProps) {
  const [plan, setPlan] = useState<CasePlanData>({ checklist: {} });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const snap = await getDoc(doc(db, 'casePlans', caseItem.id));
        if (active && snap.exists()) {
          const data = snap.data() as CasePlanData;
          setPlan({ ...data, checklist: data.checklist || {} });
        } else if (active) {
          setPlan({ checklist: {} });
        }
      } catch (err) {
        if (active) {
          notify(err instanceof Error ? err.message : 'Unable to load case plan.', 'err');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [caseItem.id, notify]);

  const tasks = SUB_STAGE_TASKS[caseItem.subStage] || [SUB_STAGE_LABELS[caseItem.subStage] || caseItem.subStage];
  const currentTask = plan.task || tasks[0] || '';
  const suggestedDate = estimateFollowUpDate(currentTask, plan.actionDate || '');
  const checklistItems = getChecklistForStage(caseItem.stage, plan.applicantType);
  const checkedCount = checklistItems.filter((item) => Boolean(plan.checklist?.[item])).length;

  const toggleItem = (item: string) => {
    if (!canEdit) return;
    setPlan((prev) => ({
      ...prev,
      checklist: {
        ...(prev.checklist || {}),
        [item]: !prev.checklist?.[item],
      },
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const ts = new Date().toISOString();
      const payload = {
        caseId: caseItem.id,
        caseRef: caseItem.caseRef,
        task: currentTask,
        disposition: plan.disposition || 'Active',
        pendingWith: plan.pendingWith || '',
        applicantType: plan.applicantType || '',
        nextAction: (plan.nextAction || '').trim(),
        actionDate: plan.actionDate || '',
        followUpDate: plan.followUpDate || '',
        legalDeadlineDate: plan.legalDeadlineDate || '',
        checklist: plan.checklist || {},
        ownerId: caseItem.ownerId || profile.uid,
        updatedBy: profile.displayName,
        updatedAt: ts,
      };
      await setDoc(doc(db, 'casePlans', caseItem.id), payload);
      setPlan(payload);
      notify('Operational case plan & checklist saved.', 'ok');
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `casePlans/${caseItem.id}`);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="p-6 text-center text-xs text-[var(--ink-muted)]">Loading operational case plan…</div>;
  }

  return (
    <div className="space-y-5 text-xs">
      <div className="p-4 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h3 className="font-display text-sm font-bold">Operational Case Plan · {currentTask || 'Current Stage'}</h3>
          <p className="text-[11px] text-[var(--ink-muted)] mt-0.5">
            Track sub-tasks, applicant documents, and internal follow-ups. Formal stage progression and payment gates remain enforced in Workflow &amp; Gates.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#351354] hover:bg-[#461a6e] text-white font-semibold whitespace-nowrap disabled:opacity-50 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving…' : 'Save Plan'}
          </button>
        )}
      </div>

      <fieldset disabled={!canEdit || saving} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
        <label className="block">
          <span className="text-[11px] font-medium text-[var(--ink-muted)]">Operational Task</span>
          <select
            value={currentTask}
            onChange={(e) => setPlan((p) => ({ ...p, task: e.target.value }))}
            className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]"
          >
            {tasks.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="text-[11px] font-medium text-[var(--ink-muted)]">Disposition</span>
          <select
            value={plan.disposition || 'Active'}
            onChange={(e) => setPlan((p) => ({ ...p, disposition: e.target.value }))}
            className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]"
          >
            {['Active', 'On Hold', 'Refused', 'Abandoned', 'Withdrawn'].map((o) => (
              <option key={o} value={o}>{o}</option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="text-[11px] font-medium text-[var(--ink-muted)]">Pending With</span>
          <select
            value={plan.pendingWith || ''}
            onChange={(e) => setPlan((p) => ({ ...p, pendingWith: e.target.value }))}
            className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]"
          >
            <option value="">Choose…</option>
            {['Client', 'IPO', 'Staff'].map((o) => (
              <option key={o} value={o}>{o}</option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="text-[11px] font-medium text-[var(--ink-muted)]">Applicant Entity Type</span>
          <select
            value={plan.applicantType || ''}
            onChange={(e) => setPlan((p) => ({ ...p, applicantType: e.target.value }))}
            className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]"
          >
            <option value="">Choose…</option>
            {Object.keys(APPLICANT_TYPE_DOCS).map((o) => (
              <option key={o} value={o}>{o}</option>
            ))}
          </select>
        </label>

        <label className="block sm:col-span-2">
          <span className="text-[11px] font-medium text-[var(--ink-muted)]">Next Operational Action</span>
          <input
            value={plan.nextAction || ''}
            onChange={(e) => setPlan((p) => ({ ...p, nextAction: e.target.value }))}
            placeholder="e.g. Confirm TM-48 power of attorney signature with client"
            className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]"
          />
        </label>

        <label className="block">
          <span className="text-[11px] font-medium text-[var(--ink-muted)]">Action Start Date</span>
          <input
            type="date"
            value={plan.actionDate || ''}
            onChange={(e) => setPlan((p) => ({ ...p, actionDate: e.target.value }))}
            className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono"
          />
        </label>

        <label className="block">
          <span className="text-[11px] font-medium text-[var(--ink-muted)]">Internal Follow-Up Date</span>
          <input
            type="date"
            value={plan.followUpDate || ''}
            onChange={(e) => setPlan((p) => ({ ...p, followUpDate: e.target.value }))}
            className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono"
          />
        </label>

        <label className="block">
          <span className="text-[11px] font-medium text-[var(--ink-muted)]">Legal Deadline Date</span>
          <input
            type="date"
            value={plan.legalDeadlineDate || ''}
            onChange={(e) => setPlan((p) => ({ ...p, legalDeadlineDate: e.target.value }))}
            className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono"
          />
        </label>
      </fieldset>

      {suggestedDate && canEdit && (
        <button
          type="button"
          onClick={() => setPlan((p) => ({ ...p, followUpDate: suggestedDate }))}
          className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-[#C5A568]/50 bg-[#C5A568]/10 text-[#351354] dark:text-[#C5A568] font-medium hover:bg-[#C5A568]/20 cursor-pointer"
        >
          <CalendarClock className="w-3.5 h-3.5" />
          Apply estimated follow-up: <span className="font-mono font-bold">{suggestedDate}</span> (public holidays not adjusted)
        </button>
      )}

      {checklistItems.length > 0 && (
        <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] overflow-hidden">
          <div className="px-4 py-3 bg-[var(--surface-subtle)] border-b border-[var(--line)] flex items-center justify-between">
            <span className="font-semibold">Stage Document Checklist</span>
            <span className="font-mono text-[11px] text-[#FF6418] font-semibold">
              {checkedCount} / {checklistItems.length} checked
            </span>
          </div>
          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {checklistItems.map((item) => {
              const checked = Boolean(plan.checklist?.[item]);
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => toggleItem(item)}
                  disabled={!canEdit}
                  className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border text-left transition-colors ${
                    checked
                      ? 'border-emerald-300/70 dark:border-emerald-800/70 bg-emerald-50/40 dark:bg-emerald-950/20 text-emerald-900 dark:text-emerald-200'
                      : 'border-[var(--line)] bg-[var(--canvas)] hover:bg-[var(--surface-subtle)]'
                  } disabled:opacity-60 cursor-pointer`}
                >
                  {checked ? (
                    <CheckSquare className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <Square className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />
                  )}
                  <span className="truncate">{item}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {plan.updatedAt && (
        <div className="text-[11px] text-[var(--ink-muted)]">
          Last saved by {plan.updatedBy || 'Staff'} on {plan.updatedAt.slice(0, 10)}
        </div>
      )}
    </div>
  );
}
