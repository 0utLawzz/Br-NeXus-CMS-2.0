export const MAX_INLINE_DATA_URL_BYTES = 340000;
export const MAX_RAW_NON_IMAGE_BYTES = 240 * 1024;

export const DOC_CATEGORIES = [
  'Mark Artwork / Logo',
  'Filing Receipt',
  'TM Application Form',
  'Power of Attorney',
  'Payment Receipt',
  'Examination Report',
  'Hearing Notice',
  'Journal Extract',
  'Demand Note',
  'Opposition Brief',
  'Evidence Bundle',
  'Registration Certificate',
  'Courier Receipt',
  'Client ID / NTN',
] as const;

export type DocCategory = (typeof DOC_CATEGORIES)[number];

export interface ProcessedUploadFile {
  fileName: string;
  mimeType: string;
  fileSize: number;
  contentDataUrl: string;
  compressed: boolean;
  exceededInlineLimit: boolean;
}

export function isImageMime(mimeType?: string, fileName?: string): boolean {
  if (mimeType && mimeType.startsWith('image/')) return true;
  if (!fileName) return false;
  return /\.(png|jpe?g|webp|gif|svg|bmp)$/i.test(fileName);
}

export function isImageDataUrl(dataUrl?: string): boolean {
  return Boolean(dataUrl && dataUrl.startsWith('data:image/'));
}

export function formatBytes(bytes?: number): string {
  const b = Number(bytes || 0);
  if (b <= 0) return '';
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

function compressImageToLimit(file: File): Promise<{ dataUrl: string; mimeType: string; compressed: boolean }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const maxDimSteps = [1200, 960, 760, 600, 480];
      const qualities = [0.85, 0.72, 0.6, 0.48];
      const hasAlpha = file.type === 'image/png' || file.type === 'image/webp';
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        readAsDataUrl(file).then((d) => resolve({ dataUrl: d, mimeType: file.type, compressed: false })).catch(reject);
        return;
      }

      // First try PNG preservation for small transparent logos
      for (const maxDim of maxDimSteps) {
        const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
        canvas.width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
        canvas.height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        if (hasAlpha && maxDim >= 760) {
          const pngUrl = canvas.toDataURL('image/png');
          if (pngUrl.length <= MAX_INLINE_DATA_URL_BYTES) {
            return resolve({ dataUrl: pngUrl, mimeType: 'image/png', compressed: true });
          }
        }

        // Fill white background for JPEG fallback
        ctx.save();
        ctx.globalCompositeOperation = 'destination-over';
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.restore();

        for (const q of qualities) {
          const webpOrJpg = canvas.toDataURL('image/jpeg', q);
          if (webpOrJpg.length <= MAX_INLINE_DATA_URL_BYTES) {
            return resolve({ dataUrl: webpOrJpg, mimeType: 'image/jpeg', compressed: true });
          }
        }
      }

      resolve({ dataUrl: '', mimeType: file.type || 'image/jpeg', compressed: true });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode selected image.'));
    };
    img.src = url;
  });
}

export async function processUploadFile(file: File): Promise<ProcessedUploadFile> {
  const isImg = isImageMime(file.type, file.name);
  const rawMime = file.type || 'application/octet-stream';

  // Keep SVG tiny or rasterize? Keep inline if small
  if (rawMime === 'image/svg+xml') {
    if (file.size <= MAX_RAW_NON_IMAGE_BYTES) {
      const dataUrl = await readAsDataUrl(file);
      if (dataUrl.length <= MAX_INLINE_DATA_URL_BYTES) {
        return {
          fileName: file.name,
          mimeType: rawMime,
          fileSize: file.size,
          contentDataUrl: dataUrl,
          compressed: false,
          exceededInlineLimit: false,
        };
      }
    }
    return {
      fileName: file.name,
      mimeType: rawMime,
      fileSize: file.size,
      contentDataUrl: '',
      compressed: false,
      exceededInlineLimit: true,
    };
  }

  // Try raw first if already comfortably small
  if (file.size <= MAX_RAW_NON_IMAGE_BYTES) {
    const dataUrl = await readAsDataUrl(file);
    if (dataUrl.length <= MAX_INLINE_DATA_URL_BYTES) {
      return {
        fileName: file.name,
        mimeType: rawMime,
        fileSize: file.size,
        contentDataUrl: dataUrl,
        compressed: false,
        exceededInlineLimit: false,
      };
    }
  }

  // Auto-compress larger images cleanly so phone/desktop logo uploads always succeed
  if (isImg) {
    const res = await compressImageToLimit(file);
    if (res.dataUrl) {
      return {
        fileName: file.name,
        mimeType: res.mimeType,
        fileSize: file.size,
        contentDataUrl: res.dataUrl,
        compressed: res.compressed,
        exceededInlineLimit: false,
      };
    }
  }

  return {
    fileName: file.name,
    mimeType: rawMime,
    fileSize: file.size,
    contentDataUrl: '',
    compressed: false,
    exceededInlineLimit: true,
  };
}
