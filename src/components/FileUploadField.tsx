import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Link2,
  Loader2,
  Paperclip,
  UploadCloud,
  X,
} from 'lucide-react';
import { CaseDocument } from '../types/cms';
import {
  formatBytes,
  isImageDataUrl,
  isImageMime,
  processUploadFile,
} from '../lib/uploadUtils';
import { nexusApi } from '../lib/apiClient';
import { playSfx } from '../lib/sfx';

export const MAX_STORAGE_UPLOAD_BYTES = 4 * 1024 * 1024; // 4 MB (Vercel serverless ceiling)

const SAFE_PREVIEW_IMAGE_RE = /\.(png|jpe?g|webp|gif)$/i;
const PDF_EXT_RE = /\.pdf$/i;

export function isStoredRasterImage(doc: CaseDocument): boolean {
  if (isImageDataUrl(doc.contentDataUrl)) return true;
  if (doc.storageBackend !== 'storage') return false;
  const mime = (doc.mimeType || '').toLowerCase();
  if (mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/webp' || mime === 'image/gif') {
    return true;
  }
  return SAFE_PREVIEW_IMAGE_RE.test(doc.fileName || '');
}

export function isStoredPdf(doc: CaseDocument): boolean {
  if (doc.contentDataUrl && doc.contentDataUrl.startsWith('data:application/pdf')) return true;
  if (doc.storageBackend !== 'storage') return false;
  const mime = (doc.mimeType || '').toLowerCase();
  return mime === 'application/pdf' || PDF_EXT_RE.test(doc.fileName || '');
}

export async function triggerAuthenticatedDownload(
  doc: CaseDocument,
  onError?: (msg: string) => void
): Promise<void> {
  try {
    if (doc.contentDataUrl) {
      const a = document.createElement('a');
      a.href = doc.contentDataUrl;
      a.download = doc.fileName || 'document';
      a.click();
      return;
    }
    if (doc.storageBackend === 'storage') {
      const blob = await nexusApi.fetchDocumentBlob(doc.id, false);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = doc.fileName || 'document';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      return;
    }
  } catch (err) {
    onError?.(err instanceof Error ? err.message : 'Unable to download document.');
  }
}

export function AuthenticatedDocThumb({
  doc,
  alt,
  className = 'w-full h-full object-contain',
}: {
  doc: CaseDocument;
  alt?: string;
  className?: string;
}) {
  const [src, setSrc] = useState<string>(isImageDataUrl(doc.contentDataUrl) ? doc.contentDataUrl || '' : '');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl = '';

    if (isImageDataUrl(doc.contentDataUrl)) {
      setSrc(doc.contentDataUrl || '');
      setFailed(false);
      return;
    }

    if (doc.storageBackend !== 'storage' || !isStoredRasterImage(doc)) {
      setSrc('');
      return;
    }

    setFailed(false);
    nexusApi
      .fetchDocumentBlob(doc.id, true)
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => {
        if (active) setFailed(true);
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [doc.id, doc.contentDataUrl, doc.storageBackend, doc.mimeType, doc.fileName]);

  if (failed || !src) {
    return <ImageIcon className="w-4 h-4 text-[#351354] dark:text-[#C5A568]" />;
  }

  return <img src={src} alt={alt || doc.fileName} className={className} />;
}

export interface PendingUploadValue {
  fileName: string;
  mimeType: string;
  fileSize: number;
  contentDataUrl: string;
  externalUrl: string;
  rawFile?: File | null;
}

export const EMPTY_UPLOAD: PendingUploadValue = {
  fileName: '',
  mimeType: '',
  fileSize: 0,
  contentDataUrl: '',
  externalUrl: '',
  rawFile: null,
};

interface FileUploadFieldProps {
  value: PendingUploadValue;
  onChange: (next: PendingUploadValue) => void;
  label?: string;
  hint?: string;
  accept?: string;
  compact?: boolean;
  allowExternalLink?: boolean;
  imageOnly?: boolean;
  disabled?: boolean;
  onWarn?: (msg: string) => void;
}

export function FileUploadField({
  value,
  onChange,
  label = 'Upload File or Artwork',
  hint = 'PNG, JPG, WEBP, SVG or PDF (max 4 MB) · Drive link for larger files',
  accept = 'image/*,.pdf,.doc,.docx,.csv,.xlsx',
  compact = false,
  allowExternalLink = true,
  imageOnly = false,
  disabled = false,
  onWarn,
}: FileUploadFieldProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [showLinkInput, setShowLinkInput] = useState(Boolean(value.externalUrl));

  const effectiveAccept = imageOnly ? 'image/*' : accept;

  const handleFile = async (file?: File | null) => {
    if (!file || disabled) return;
    setProcessing(true);
    try {
      if (file.size > MAX_STORAGE_UPLOAD_BYTES) {
        onWarn?.(
          'File exceeds the 4 MB direct upload limit — paste a Google Drive / cloud URL to attach it.'
        );
        setShowLinkInput(true);
        onChange({
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          fileSize: file.size,
          contentDataUrl: '',
          externalUrl: value.externalUrl,
          rawFile: null,
        });
        return;
      }

      // Generate an in-memory thumbnail preview for raster images; rawFile is uploaded as multipart binary.
      let previewDataUrl = '';
      if (
        file.type.startsWith('image/') &&
        file.type !== 'image/svg+xml' &&
        !file.name.toLowerCase().endsWith('.svg')
      ) {
        const processed = await processUploadFile(file).catch(() => null);
        if (processed && processed.contentDataUrl && isImageDataUrl(processed.contentDataUrl)) {
          previewDataUrl = processed.contentDataUrl;
        }
      }

      playSfx('upload');
      onChange({
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        fileSize: file.size,
        contentDataUrl: previewDataUrl,
        externalUrl: value.externalUrl,
        rawFile: file,
      });
    } catch (err) {
      playSfx('error');
      onWarn?.(err instanceof Error ? err.message : 'Unable to process file.');
    } finally {
      setProcessing(false);
    }
  };

  const hasFile = Boolean(value.rawFile || value.fileName || value.contentDataUrl || value.externalUrl);
  const showImageThumb = isImageDataUrl(value.contentDataUrl);

  if (compact) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={inputRef}
          type="file"
          accept={effectiveAccept}
          className="hidden"
          disabled={disabled || processing}
          onChange={(e) => {
            handleFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          disabled={disabled || processing}
          onClick={() => inputRef.current?.click()}
          className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium transition-all duration-150 cursor-pointer disabled:opacity-50 ${
            hasFile
              ? 'border-emerald-400/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
              : 'border-[var(--line)] bg-[var(--surface)] hover:border-[#FF6418]/60 hover:bg-[var(--surface-subtle)]'
          }`}
        >
          {processing ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF6418]" />
          ) : hasFile ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <Paperclip className="w-3.5 h-3.5 text-[#FF6418]" />
          )}
          <span className="max-w-[160px] truncate">
            {processing ? 'Processing...' : value.fileName || label}
          </span>
        </button>

        {showImageThumb && (
          <img
            src={value.contentDataUrl}
            alt={value.fileName || 'Preview'}
            className="w-8 h-8 rounded-md object-contain bg-white border border-[var(--line)] p-0.5 animate-scale-in"
          />
        )}

        {allowExternalLink && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => setShowLinkInput((s) => !s)}
            className="p-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)] text-[var(--ink-muted)] cursor-pointer"
            title="Attach Google Drive / cloud link"
          >
            <Link2 className="w-3.5 h-3.5" />
          </button>
        )}

        {hasFile && (
          <button
            type="button"
            onClick={() => {
              onChange(EMPTY_UPLOAD);
              setShowLinkInput(false);
            }}
            className="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
            title="Remove attachment"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}

        {showLinkInput && (
          <input
            value={value.externalUrl}
            onChange={(e) =>
              onChange({
                ...value,
                externalUrl: e.target.value,
                fileName: value.fileName || (e.target.value ? 'Linked File' : ''),
              })
            }
            placeholder="https://drive.google.com/..."
            className="w-full sm:w-64 px-2.5 py-1.5 rounded-lg border border-[var(--line)] bg-[var(--canvas)] text-xs"
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleFile(e.dataTransfer.files?.[0]);
        }}
        className={`relative rounded-xl border-2 border-dashed transition-all duration-200 p-4 ${
          dragging
            ? 'border-[#FF6418] bg-[#FF6418]/10 scale-[1.01]'
            : hasFile
            ? 'border-emerald-400/60 bg-emerald-50/30 dark:bg-emerald-950/15'
            : 'border-[var(--line)] bg-[var(--canvas)] hover:border-[#351354]/40 dark:hover:border-[#C5A568]/50'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept={effectiveAccept}
          className="hidden"
          disabled={disabled || processing}
          onChange={(e) => {
            handleFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />

        {hasFile && !processing ? (
          <div className="flex items-center gap-3.5 animate-fade-up">
            {showImageThumb ? (
              <div className="w-16 h-16 rounded-lg border border-[var(--line)] bg-white p-1 flex items-center justify-center shrink-0 overflow-hidden shadow-xs">
                <img
                  src={value.contentDataUrl}
                  alt={value.fileName}
                  className="max-w-full max-h-full object-contain"
                />
              </div>
            ) : (
              <div className="w-12 h-12 rounded-lg bg-[#351354]/10 dark:bg-[#C5A568]/15 text-[#351354] dark:text-[#C5A568] flex items-center justify-center shrink-0">
                {isImageMime(value.mimeType, value.fileName) ? (
                  <ImageIcon className="w-5 h-5" />
                ) : (
                  <FileText className="w-5 h-5" />
                )}
              </div>
            )}

            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold truncate">{value.fileName || 'Attachment ready'}</div>
              <div className="text-[11px] text-[var(--ink-muted)] mt-0.5 flex flex-wrap items-center gap-2">
                {(value.rawFile || value.contentDataUrl) && (
                  <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                    Ready to upload
                  </span>
                )}
                {value.fileSize > 0 && <span className="font-mono">{formatBytes(value.fileSize)}</span>}
                {value.externalUrl && <span className="text-[#FF6418]">Drive link attached</span>}
              </div>
              <div className="flex items-center gap-3 mt-1.5">
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="text-[11px] font-medium text-[#351354] dark:text-[#C5A568] hover:underline cursor-pointer"
                >
                  Replace file
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onChange(EMPTY_UPLOAD);
                    setShowLinkInput(false);
                  }}
                  className="text-[11px] font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                >
                  Remove
                </button>
              </div>
            </div>
          </div>
        ) : (
          <button
            type="button"
            disabled={disabled || processing}
            onClick={() => inputRef.current?.click()}
            className="w-full flex flex-col sm:flex-row items-center justify-center gap-3 py-2 text-center sm:text-left cursor-pointer disabled:opacity-50"
          >
            <div className="w-10 h-10 rounded-xl bg-[#FF6418]/12 text-[#FF6418] flex items-center justify-center shrink-0">
              {processing ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : imageOnly ? (
                <ImageIcon className="w-5 h-5" />
              ) : (
                <UploadCloud className="w-5 h-5" />
              )}
            </div>
            <div>
              <div className="text-xs font-semibold text-[var(--ink)]">
                {processing ? 'Optimizing file for upload...' : label}
              </div>
              <div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
                Drag &amp; drop here or click to browse · {hint}
              </div>
            </div>
          </button>
        )}
      </div>

      {allowExternalLink && (
        <div className="flex items-center gap-2">
          <Link2 className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
          <input
            value={value.externalUrl}
            disabled={disabled}
            onChange={(e) =>
              onChange({
                ...value,
                externalUrl: e.target.value,
                fileName: value.fileName || (e.target.value ? 'External Link' : ''),
              })
            }
            placeholder="Or paste Google Drive / cloud URL (https://...)"
            className="w-full px-3 py-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface)] text-xs focus:outline-none focus:ring-2 focus:ring-[#FF6418]/40"
          />
        </div>
      )}
    </div>
  );
}

interface DocumentPreviewModalProps {
  doc: CaseDocument | null;
  onClose: () => void;
}

export function DocumentPreviewModal({ doc, onClose }: DocumentPreviewModalProps) {
  const [blobUrl, setBlobUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isImg = doc ? isStoredRasterImage(doc) : false;
  const isPdf = doc ? isStoredPdf(doc) : false;
  const isPrivateStored = doc?.storageBackend === 'storage' && !doc?.contentDataUrl;

  useEffect(() => {
    let active = true;
    let createdUrl = '';

    setError(null);
    if (!doc) {
      setBlobUrl('');
      setLoading(false);
      return;
    }

    if (doc.contentDataUrl) {
      setBlobUrl(doc.contentDataUrl);
      setLoading(false);
      return;
    }

    if (!isPrivateStored || (!isImg && !isPdf)) {
      setBlobUrl('');
      setLoading(false);
      return;
    }

    setLoading(true);
    nexusApi
      .fetchDocumentBlob(doc.id, true)
      .then((blob) => {
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setBlobUrl(createdUrl);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load preview.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [doc, isImg, isPdf, isPrivateStored]);

  if (!doc) return null;

  const canDownload = Boolean(doc.contentDataUrl || doc.storageBackend === 'storage');

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[88vh] rounded-2xl border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] shadow-2xl overflow-hidden flex flex-col animate-scale-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 bg-[#20132E] text-white flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-display font-bold truncate">{doc.fileName}</div>
            <div className="text-[11px] text-[#C5A568] truncate">
              {doc.caseRef} · {doc.category} {doc.fileSize ? `· ${formatBytes(doc.fileSize)}` : ''}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {canDownload && (
              <button
                type="button"
                onClick={() => triggerAuthenticatedDownload(doc, setError)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FF6418] hover:bg-[#e55612] text-white text-xs font-semibold cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download
              </button>
            )}
            {doc.externalUrl && (
              <a
                href={doc.externalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Link
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-white/10 text-white/80 cursor-pointer"
              aria-label="Close preview"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto p-6 flex items-center justify-center bg-[var(--canvas)] min-h-[280px]">
          {loading ? (
            <div className="flex flex-col items-center gap-2 text-xs text-[var(--ink-muted)] py-10">
              <Loader2 className="w-6 h-6 animate-spin text-[#FF6418]" />
              <span>Loading secure preview...</span>
            </div>
          ) : error ? (
            <div className="text-center space-y-2 py-10 text-xs text-red-600 dark:text-red-400">
              <FileText className="w-10 h-10 mx-auto opacity-70" />
              <div className="font-semibold">{error}</div>
            </div>
          ) : isImg && blobUrl ? (
            <img
              src={blobUrl}
              alt={doc.fileName}
              className="max-w-full max-h-[68vh] object-contain rounded-lg bg-white shadow-md border border-[var(--line)] p-2"
            />
          ) : isPdf && blobUrl ? (
            <iframe
              src={blobUrl}
              title={doc.fileName}
              className="w-full h-[68vh] rounded-lg border border-[var(--line)] bg-white"
            />
          ) : (
            <div className="text-center space-y-2 py-10">
              <FileText className="w-10 h-10 text-[#C5A568] mx-auto" />
              <div className="text-sm font-semibold">{doc.fileName}</div>
              <p className="text-xs text-[var(--ink-muted)] max-w-sm">
                Inline preview is available for images and PDFs. Use the buttons above to download or open the linked file.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
