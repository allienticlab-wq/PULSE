export interface SelectedAudioFormat {
  mimeType: string;
  baseMimeType: string;
  extension: string;
}

export interface RecordedVoiceNote {
  blob: Blob;
  mimeType: string;
  fileName: string;
  durationMs: number;
  waveform: number[];
}

export const MAX_VOICE_DURATION_MS = 5 * 60 * 1000; // 5-minute safety cap
export const VOICE_WAVEFORM_BAR_COUNT = 28;

export const DEFAULT_VOICE_WAVEFORM: readonly number[] = [
  24, 42, 68, 36, 82, 58, 44, 92, 74, 38, 86, 62, 48, 78,
  54, 32, 70, 88, 46, 64, 80, 40, 56, 72, 42, 60, 34, 26,
];

const AUDIO_FORMAT_CANDIDATES: readonly SelectedAudioFormat[] = [
  { mimeType: 'audio/webm;codecs=opus', baseMimeType: 'audio/webm', extension: 'webm' },
  { mimeType: 'audio/webm', baseMimeType: 'audio/webm', extension: 'webm' },
  { mimeType: 'audio/mp4', baseMimeType: 'audio/mp4', extension: 'm4a' },
  { mimeType: 'audio/ogg;codecs=opus', baseMimeType: 'audio/ogg', extension: 'ogg' },
  { mimeType: 'audio/ogg', baseMimeType: 'audio/ogg', extension: 'ogg' },
];

export function pickSupportedAudioMimeType(
  isTypeSupported?: (mime: string) => boolean,
): SelectedAudioFormat {
  if (isTypeSupported) {
    for (const candidate of AUDIO_FORMAT_CANDIDATES) {
      try {
        if (isTypeSupported(candidate.mimeType)) {
          return candidate;
        }
      } catch {
        // Ignore browser-specific capability probe errors
      }
    }
  }
  return { mimeType: '', baseMimeType: 'audio/webm', extension: 'webm' };
}

export function normalizeBaseAudioMime(mimeType: string | null | undefined): {
  baseMimeType: string;
  extension: string;
} {
  const base = (mimeType || 'audio/webm').split(';')[0].trim().toLowerCase() || 'audio/webm';
  if (base.includes('mp4') || base.includes('aac') || base.includes('m4a')) {
    return { baseMimeType: 'audio/mp4', extension: 'm4a' };
  }
  if (base.includes('ogg')) {
    return { baseMimeType: 'audio/ogg', extension: 'ogg' };
  }
  if (base.includes('wav')) {
    return { baseMimeType: 'audio/wav', extension: 'wav' };
  }
  if (base.includes('mpeg') || base.includes('mp3')) {
    return { baseMimeType: 'audio/mpeg', extension: 'mp3' };
  }
  return { baseMimeType: 'audio/webm', extension: 'webm' };
}

/**
 * Computes a perceptually balanced amplitude level in [0.08, 1] from Web Audio
 * time-domain byte samples (0..255 centered at 128).
 */
export function computeRmsLevel(samples: ArrayLike<number>): number {
  if (samples.length === 0) return 0.08;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const centered = (samples[i] - 128) / 128;
    sumSq += centered * centered;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  // Apply gentle perceptual compression so normal speech fills the waveform clearly
  const boosted = Math.pow(Math.min(1, rms * 2.8), 0.72);
  return Math.max(0.08, Math.min(1, boosted));
}

/**
 * Resamples raw amplitude samples [0..1] into a fixed-length array of integer
 * bar heights [14..100] suitable for preview and persisted voice message metadata.
 */
export function resampleWaveformBars(
  samples: readonly number[],
  targetCount = VOICE_WAVEFORM_BAR_COUNT,
): number[] {
  const count = Math.max(8, Math.min(64, Math.floor(targetCount)));
  if (samples.length === 0) {
    return Array.from({ length: count }, (_, idx) => {
      const fallback = DEFAULT_VOICE_WAVEFORM[idx % DEFAULT_VOICE_WAVEFORM.length];
      return Math.round(fallback);
    });
  }

  const bars: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const start = Math.floor((i * samples.length) / count);
    const end = Math.max(start + 1, Math.floor(((i + 1) * samples.length) / count));
    let peak = 0;
    for (let j = start; j < Math.min(end, samples.length); j += 1) {
      const val = samples[j];
      if (val > peak) peak = val;
    }
    const clamped = Math.max(0.14, Math.min(1, Number.isFinite(peak) ? peak : 0.14));
    bars.push(Math.round(clamped * 100));
  }
  return bars;
}

/**
 * Guards against non-finite durations (such as Infinity on Chrome WebM MediaRecorder blobs)
 * by falling back cleanly to the recorded durationMs.
 */
export function resolveAudioDurationSec(
  elementDuration: number,
  fallbackMs: number | null | undefined,
): number {
  if (Number.isFinite(elementDuration) && elementDuration > 0) {
    return elementDuration;
  }
  if (typeof fallbackMs === 'number' && Number.isFinite(fallbackMs) && fallbackMs > 0) {
    return fallbackMs / 1000;
  }
  return 0;
}

export function extractWaveformFromMetadata(
  metadata: Record<string, unknown> | null | undefined,
): number[] {
  const raw = metadata?.waveform;
  if (!Array.isArray(raw) || raw.length < 4) {
    return [...DEFAULT_VOICE_WAVEFORM];
  }
  const cleaned = raw
    .slice(0, 48)
    .map((v) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(14, Math.min(100, Math.round(v))) : 28));
  return cleaned.length >= 4 ? cleaned : [...DEFAULT_VOICE_WAVEFORM];
}
