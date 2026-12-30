import React, { useState } from 'react';
import { X } from 'lucide-react';
import { CasePriority, CaseRecord, ClientRecord, MarkType, SystemSettings, UserProfile } from '../types/cms';
import { createCaseRecord, createDocumentRecord } from '../lib/cmsService';
import { DEFAULT_TAG_SUGGESTIONS, NICE_CLASSES, formatCurrency } from '../lib/workflow';
import { normalizeTmDigits } from '../lib/brandexUtils';
import { EMPTY_UPLOAD, FileUploadField, PendingUploadValue } from './FileUploadField';
import { playSfx } from '../lib/sfx';

interface NewCaseModalProps {
  clients: ClientRecord[];
  existingCases: CaseRecord[];
  settings: SystemSettings;
  profile: UserProfile;
  nextRefSuggestion: string;
  onClose: () => void;
  onCreated: (caseId: string) => void;
}

export function NewCaseModal({
  clients,
  existingCases,
  settings,
  profile,
  nextRefSuggestion,
  onClose,
  onCreated,
}: NewCaseModalProps) {
  const [caseRef, setCaseRef] = useState(nextRefSuggestion);
  const [tmNumber, setTmNumber] = useState('');
  const [markName, setMarkName] = useState('');
  const [markType, setMarkType] = useState<MarkType>('Word');
  const [niceClass, setNiceClass] = useState('5');
  const [city, setCity] = useState('Lahore');
  const [clientId, setClientId] = useState(clients[0]?.id || '');
  const [priority, setPriority] = useState<CasePriority>('Normal');
  const [filingDate, setFilingDate] = useState(new Date().toISOString().slice(0, 10));
  const [internalDeadline, setInternalDeadline] = useState('');
  const [statutoryDeadline, setStatutoryDeadline] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [s1Fee, setS1Fee] = useState(settings.defaultS1Fee);
  const [s2Fee, setS2Fee] = useState(settings.defaultS2Fee);
  const [s3Fee, setS3Fee] = useState(settings.defaultS3Fee);
  const [s4Fee, setS4Fee] = useState(settings.defaultS4Fee);
  const [deliveryFee, setDeliveryFee] = useState(settings.defaultDeliveryFee);
  const [notes, setNotes] = useState('');
  const [artwork, setArtwork] = useState<PendingUploadValue>(EMPTY_UPLOAD);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleTag = (tag: string) => {
    setTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : prev.length < 10 ? [...prev, tag] : prev
    );
  };

  const normTm = normalizeTmDigits(tmNumber);
  const duplicateTmCase =
    normTm.length >= 4
      ? existingCases.find((c) => normalizeTmDigits(c.tmNumber) === normTm)
      : undefined;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!markName.trim()) return setError('Mark name is required.');
    if (!clientId) return setError('Please select or create a client first.');
    if (duplicateTmCase) {
      return setError(
        `TM/CPR number matches existing case ${duplicateTmCase.caseRef} (${duplicateTmCase.tmNumber}). Digits-only duplicates are blocked to preserve legal identifier integrity.`
      );
    }
    const client = clients.find((c) => c.id === clientId);
    setSaving(true);
    try {
      const created = await createCaseRecord(
        {
          caseRef,
          tmNumber,
          markName,
          markType,
          niceClass,
          city,
          clientId,
          clientName: client?.companyName || client?.name || '',
          clientCode: client?.clientCode || '',
          priority,
          filingDate,
          internalDeadline,
          statutoryDeadline,
          tags,
          s1Fee,
          s2Fee,
          s3Fee,
          s4Fee,
          deliveryFee,
          notes,
        },
        profile
      );
      if (artwork.contentDataUrl || artwork.externalUrl || artwork.fileName) {
        await createDocumentRecord(
          {
            caseItem: created,
            stage: 'stage_1',
            subStage: 'application_filed',
            category: 'Mark Artwork / Logo',
            fileName: artwork.fileName || `${created.caseRef}-artwork`,
            mimeType: artwork.mimeType,
            fileSize: artwork.fileSize,
            externalUrl: artwork.externalUrl,
            contentDataUrl: artwork.contentDataUrl,
            notes: `Uploaded on case opening (${markType} mark).`,
          },
          profile
        );
      }
      playSfx('success');
      onCreated(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create case.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto animate-fade-in">
      <div className="w-full max-w-2xl rounded-2xl border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] shadow-2xl overflow-hidden my-6 animate-scale-in">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--line)] bg-[#351354] text-white">
          <div>
            <h2 className="font-display text-base font-bold">Open New Application</h2>
            <p className="text-xs text-white/75 mt-0.5">
              Enters at Stage 1 — Application Filed · REC &amp; Case Opening fees locked to {formatCurrency(0, settings.currency)}
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 max-h-[78vh] overflow-y-auto">
          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {clients.length === 0 && (
            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
              No clients exist yet. Add a client in the Clients module before opening a case.
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="block">
              <span className="text-xs font-medium text-[var(--ink-muted)]">Case Reference *</span>
              <input
                required
                value={caseRef}
                onChange={(e) => setCaseRef(e.target.value)}
                className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono text-sm focus:outline-none focus:ring-2 focus:ring-[#FF6418]"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-[var(--ink-muted)]">TM / CPR Number</span>
              <input
                value={tmNumber}
                onChange={(e) => setTmNumber(e.target.value)}
                placeholder="e.g. TM-783210"
                className={`mt-1 w-full px-3 py-2 rounded-lg border bg-[var(--canvas)] font-mono text-sm focus:outline-none focus:ring-2 ${
                  duplicateTmCase
                    ? 'border-red-500 focus:ring-red-500'
                    : 'border-[var(--line)] focus:ring-[#FF6418]'
                }`}
              />
              {duplicateTmCase && (
                <span className="block text-[11px] text-red-600 dark:text-red-400 mt-1">
                  Matches {duplicateTmCase.caseRef} ({duplicateTmCase.tmNumber})
                </span>
              )}
            </label>
            <label className="block">
              <span className="text-xs font-medium text-[var(--ink-muted)]">Priority</span>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as CasePriority)}
                className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] text-sm focus:outline-none focus:ring-2 focus:ring-[#FF6418]"
              >
                <option value="Normal">Normal</option>
                <option value="High">High</option>
                <option value="Urgent">Urgent</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="block sm:col-span-2">
              <span className="text-xs font-medium text-[var(--ink-muted)]">Trademark / Work Title *</span>
              <input
                required
                value={markName}
                onChange={(e) => setMarkName(e.target.value)}
                placeholder="e.g. AURA BOTANICS"
                className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] text-sm focus:outline-none focus:ring-2 focus:ring-[#FF6418]"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-[var(--ink-muted)]">Mark Type</span>
              <select
                value={markType}
                onChange={(e) => setMarkType(e.target.value as MarkType)}
                className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] text-sm focus:outline-none focus:ring-2 focus:ring-[#FF6418]"
              >
                <option value="Word">Word</option>
                <option value="Device">Device</option>
                <option value="Combined">Combined</option>
                <option value="Copyright">Copyright</option>
              </select>
            </label>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[var(--ink-muted)]">
                Mark Artwork / Logo / Design {markType !== 'Word' ? '(Recommended)' : '(Optional)'}
              </span>
              <span className="text-[11px] text-[var(--ink-muted)]">Auto-saved to Document Vault</span>
            </div>
            <FileUploadField
              value={artwork}
              onChange={setArtwork}
              imageOnly
              label="Upload trademark logo, device, or label design"
              hint="PNG, JPG, WEBP, SVG · Auto-compressed for preview & A4 print"
              onWarn={(msg) => setError(msg)}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="block sm:col-span-1">
              <span className="text-xs font-medium text-[var(--ink-muted)]">Client *</span>
              <select
                required
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] text-sm focus:outline-none focus:ring-2 focus:ring-[#FF6418]"
              >
                <option value="">Select client...</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.companyName || c.name} ({c.clientCode})
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-xs font-medium text-[var(--ink-muted)]">Nice Class</span>
              <select
                value={niceClass}
                onChange={(e) => setNiceClass(e.target.value)}
                className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono text-sm focus:outline-none focus:ring-2 focus:ring-[#FF6418]"
              >
                {NICE_CLASSES.map((n) => (
                  <option key={n} value={n}>
                    Class {n}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-xs font-medium text-[var(--ink-muted)]">Registry City</span>
              <input
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] text-sm focus:outline-none focus:ring-2 focus:ring-[#FF6418]"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="block">
              <span className="text-xs font-medium text-[var(--ink-muted)]">Filing Date</span>
              <input
                type="date"
                value={filingDate}
                onChange={(e) => setFilingDate(e.target.value)}
                className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono text-sm"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-[var(--ink-muted)]">Internal Target Date</span>
              <input
                type="date"
                value={internalDeadline}
                onChange={(e) => setInternalDeadline(e.target.value)}
                className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono text-sm"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-[#FF6418]">Statutory Legal Deadline</span>
              <input
                type="date"
                value={statutoryDeadline}
                onChange={(e) => setStatutoryDeadline(e.target.value)}
                className="mt-1 w-full px-3 py-2 rounded-lg border border-[#FF6418]/40 bg-[var(--canvas)] font-mono text-sm"
              />
            </label>
          </div>

          <div className="pt-4 border-t border-[var(--line)]">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-semibold font-display text-[var(--ink)]">
                Stage Payment Schedule ({settings.currency})
              </h3>
              <span className="text-[11px] text-[var(--ink-muted)] font-mono">
                REC: 0 · Opening: 0
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              {[
                { label: 'S1 Fee', val: s1Fee, set: setS1Fee },
                { label: 'S2 Fee', val: s2Fee, set: setS2Fee },
                { label: 'S3 Fee', val: s3Fee, set: setS3Fee },
                { label: 'S4 Fee', val: s4Fee, set: setS4Fee },
                { label: 'Delivery', val: deliveryFee, set: setDeliveryFee },
              ].map((f) => (
                <label key={f.label} className="block">
                  <span className="text-[11px] text-[var(--ink-muted)]">{f.label}</span>
                  <input
                    type="number"
                    min={0}
                    value={f.val}
                    onChange={(e) => f.set(Number(e.target.value) || 0)}
                    className="mt-1 w-full px-2.5 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono text-xs"
                  />
                </label>
              ))}
            </div>
          </div>

          <div>
            <div className="text-xs font-medium text-[var(--ink-muted)] mb-2">Tags (max 10)</div>
            <div className="flex flex-wrap gap-1.5">
              {DEFAULT_TAG_SUGGESTIONS.map((tag) => {
                const active = tags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTag(tag)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#351354] text-white dark:bg-[#FF6418]'
                        : 'bg-[var(--surface-subtle)] text-[var(--ink-muted)] hover:text-[var(--ink)]'
                    }`}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="block">
            <span className="text-xs font-medium text-[var(--ink-muted)]">Initial Case Notes</span>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] text-sm resize-none"
            />
          </label>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-[var(--line)]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-[var(--line)] text-sm font-medium hover:bg-[var(--surface-subtle)] transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || clients.length === 0}
              className="px-5 py-2 rounded-lg bg-[#FF6418] hover:bg-[#e55612] text-white text-sm font-semibold transition-colors disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Creating...' : 'Create Application'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
