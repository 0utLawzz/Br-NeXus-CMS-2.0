export type SfxKind = 'click' | 'success' | 'upload' | 'advance' | 'error' | 'toggle';

const STORAGE_KEY = 'brandex-sfx';

let audioCtx: AudioContext | null = null;

function getContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return null;
  }
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function isSfxEnabled(): boolean {
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    return val !== 'off';
  } catch {
    return true;
  }
}

export function setSfxEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? 'on' : 'off');
  } catch {
    // ignore storage errors
  }
}

function tone(
  ctx: AudioContext,
  freq: number,
  startOffset: number,
  duration: number,
  gainPeak: number,
  type: OscillatorType = 'sine',
  endFreq?: number
) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  const t0 = ctx.currentTime + startOffset;
  osc.frequency.setValueAtTime(freq, t0);
  if (endFreq) {
    osc.frequency.exponentialRampToValueAtTime(endFreq, t0 + duration);
  }
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(gainPeak, t0 + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

export function playSfx(kind: SfxKind): void {
  if (!isSfxEnabled()) return;
  const ctx = getContext();
  if (!ctx) return;

  try {
    switch (kind) {
      case 'click':
        tone(ctx, 560, 0, 0.045, 0.025, 'triangle', 420);
        break;
      case 'toggle':
        tone(ctx, 420, 0, 0.05, 0.022, 'sine', 640);
        break;
      case 'upload':
        tone(ctx, 440, 0, 0.09, 0.032, 'sine', 660);
        tone(ctx, 660, 0.075, 0.13, 0.028, 'sine', 880);
        break;
      case 'success':
        tone(ctx, 523.25, 0, 0.1, 0.032, 'sine');
        tone(ctx, 659.25, 0.07, 0.12, 0.03, 'sine');
        tone(ctx, 783.99, 0.14, 0.18, 0.026, 'sine');
        break;
      case 'advance':
        tone(ctx, 392, 0, 0.08, 0.03, 'triangle');
        tone(ctx, 587.33, 0.075, 0.16, 0.032, 'sine', 784);
        break;
      case 'error':
        tone(ctx, 240, 0, 0.12, 0.035, 'sawtooth', 180);
        tone(ctx, 195, 0.09, 0.14, 0.028, 'triangle', 155);
        break;
    }
  } catch {
    // silently ignore audio failures
  }
}
