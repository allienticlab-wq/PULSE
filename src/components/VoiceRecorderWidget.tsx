import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Loader2,
  Mic,
  Pause,
  Play,
  RotateCcw,
  SendHorizontal,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { formatDurationMs } from '../lib/mediaUpload.ts';
import {
  computeRmsLevel,
  MAX_VOICE_DURATION_MS,
  normalizeBaseAudioMime,
  pickSupportedAudioMimeType,
  resampleWaveformBars,
  resolveAudioDurationSec,
  VOICE_WAVEFORM_BAR_COUNT,
  type RecordedVoiceNote,
} from '../lib/voiceRecorder.ts';

type RecorderStatus = 'initializing' | 'recording' | 'paused' | 'review' | 'error';
type StopIntent = 'review' | 'send' | 'discard';

const PLAYBACK_RATES = [1, 1.5, 2] as const;
const LIVE_BAR_COUNT = VOICE_WAVEFORM_BAR_COUNT;

interface VoiceRecorderWidgetProps {
  onSend: (note: RecordedVoiceNote) => Promise<void> | void;
  onCancel: () => void;
  uploading?: boolean;
  uploadPercent?: number;
}

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

function describeMicError(err: unknown): string {
  if (err && typeof err === 'object' && 'name' in err) {
    const name = String((err as { name?: unknown }).name);
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return 'Microphone access was blocked. Allow microphone permission in your browser to record voice notes.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'No microphone was detected on this device.';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return 'Your microphone is currently in use by another app or call.';
    }
  }
  return 'Could not start audio recording. Check your microphone and try again.';
}

export function VoiceRecorderWidget({
  onSend,
  onCancel,
  uploading = false,
  uploadPercent,
}: VoiceRecorderWidgetProps) {
  const [status, setStatus] = useState<RecorderStatus>('initializing');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [canPause, setCanPause] = useState(true);
  const [liveBars, setLiveBars] = useState<number[]>(() =>
    Array.from({ length: LIVE_BAR_COUNT }, () => 14),
  );

  // Review playback state
  const [recordedNote, setRecordedNote] = useState<RecordedVoiceNote | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackMs, setPlaybackMs] = useState(0);
  const [playbackProgress, setPlaybackProgress] = useState(0);
  const [rateIndex, setRateIndex] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  const mountedRef = useRef(true);
  const sessionIdRef = useRef(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sampleBufRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const allSamplesRef = useRef<number[]>([]);
  const stopIntentRef = useRef<StopIntent>('discard');
  const accumulatedMsRef = useRef(0);
  const segmentStartRef = useRef<number | null>(null);
  const timerIntervalRef = useRef<number | null>(null);
  const meterIntervalRef = useRef<number | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const onSendRef = useRef(onSend);
  onSendRef.current = onSend;

  const stopTimers = useCallback(() => {
    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (meterIntervalRef.current !== null) {
      window.clearInterval(meterIntervalRef.current);
      meterIntervalRef.current = null;
    }
  }, []);

  const releaseCaptureResources = useCallback(() => {
    stopTimers();
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    analyserRef.current = null;
    sampleBufRef.current = null;
    if (audioCtxRef.current) {
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      ctx.close().catch(() => {});
    }
  }, [stopTimers]);

  const revokePreviewUrl = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreviewUrl(null);
  }, []);

  const computeElapsedMs = useCallback(() => {
    const running =
      segmentStartRef.current !== null ? Math.max(0, Date.now() - segmentStartRef.current) : 0;
    return accumulatedMsRef.current + running;
  }, []);

  const startMeterLoop = useCallback(() => {
    if (meterIntervalRef.current !== null) {
      window.clearInterval(meterIntervalRef.current);
    }
    meterIntervalRef.current = window.setInterval(() => {
      const analyser = analyserRef.current;
      const buf = sampleBufRef.current;
      let level = 0.16;
      if (analyser && buf) {
        analyser.getByteTimeDomainData(buf);
        level = computeRmsLevel(buf);
      }
      allSamplesRef.current.push(level);
      const heightPct = Math.round(Math.max(14, Math.min(100, level * 100)));
      setLiveBars((prev) => {
        const next = prev.slice(1);
        next.push(heightPct);
        return next;
      });
    }, 65);
  }, []);

  const startTimerLoop = useCallback(() => {
    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
    }
    timerIntervalRef.current = window.setInterval(() => {
      const ms = computeElapsedMs();
      setElapsedMs(ms);
      if (ms >= MAX_VOICE_DURATION_MS) {
        const recorder = recorderRef.current;
        if (recorder && recorder.state !== 'inactive') {
          stopIntentRef.current = 'review';
          recorder.stop();
        }
      }
    }, 100);
  }, [computeElapsedMs]);

  const beginCapture = useCallback(async () => {
    const currentSession = ++sessionIdRef.current;
    setStatus('initializing');
    setErrorMessage(null);
    setElapsedMs(0);
    setRecordedNote(null);
    setIsPlaying(false);
    setPlaybackMs(0);
    setPlaybackProgress(0);
    setRateIndex(0);
    setLiveBars(Array.from({ length: LIVE_BAR_COUNT }, () => 14));
    revokePreviewUrl();
    releaseCaptureResources();

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setErrorMessage('Voice recording is not supported in this browser.');
      setStatus('error');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      if (!mountedRef.current || sessionIdRef.current !== currentSession) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      streamRef.current = stream;

      // Setup Web Audio analyser for real-time waveform capture
      const AudioCtxCtor = getAudioContextConstructor();
      if (AudioCtxCtor) {
        try {
          const ctx = new AudioCtxCtor();
          if (ctx.state === 'suspended') {
            ctx.resume().catch(() => {});
          }
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          analyser.smoothingTimeConstant = 0.65;
          source.connect(analyser);
          audioCtxRef.current = ctx;
          analyserRef.current = analyser;
          sampleBufRef.current = new Uint8Array(new ArrayBuffer(analyser.fftSize));
        } catch {
          // Proceed with recording even if AudioContext analyser cannot attach
        }
      }

      const format = pickSupportedAudioMimeType(
        typeof MediaRecorder.isTypeSupported === 'function'
          ? (mime) => MediaRecorder.isTypeSupported(mime)
          : undefined,
      );

      const recorder = format.mimeType
        ? new MediaRecorder(stream, { mimeType: format.mimeType })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      allSamplesRef.current = [];
      accumulatedMsRef.current = 0;
      segmentStartRef.current = Date.now();
      stopIntentRef.current = 'discard';
      setCanPause(
        typeof recorder.pause === 'function' && typeof recorder.resume === 'function',
      );

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onerror = () => {
        if (!mountedRef.current || sessionIdRef.current !== currentSession) return;
        releaseCaptureResources();
        setErrorMessage('Recording was interrupted. Please try again.');
        setStatus('error');
      };

      recorder.onstop = () => {
        const finalDurationMs = Math.max(400, computeElapsedMs());
        const intent = stopIntentRef.current;
        const chunks = [...chunksRef.current];
        const samples = [...allSamplesRef.current];
        const rawMime = recorder.mimeType || format.mimeType || 'audio/webm';
        recorderRef.current = null;
        segmentStartRef.current = null;
        releaseCaptureResources();

        if (!mountedRef.current || sessionIdRef.current !== currentSession) return;
        if (intent === 'discard') return;

        if (chunks.length === 0) {
          setErrorMessage('No audio was captured. Speak into your microphone and try again.');
          setStatus('error');
          return;
        }

        const { baseMimeType, extension } = normalizeBaseAudioMime(rawMime);
        const blob = new Blob(chunks, { type: baseMimeType });
        const waveform = resampleWaveformBars(samples, VOICE_WAVEFORM_BAR_COUNT);
        const note: RecordedVoiceNote = {
          blob,
          mimeType: baseMimeType,
          fileName: `voice-note-${Date.now()}.${extension}`,
          durationMs: finalDurationMs,
          waveform,
        };

        if (intent === 'send') {
          setRecordedNote(note);
          setElapsedMs(finalDurationMs);
          setStatus('review');
          setSubmitting(true);
          Promise.resolve(onSendRef.current(note))
            .catch(() => {
              if (mountedRef.current) {
                setSubmitting(false);
              }
            });
          return;
        }

        const url = URL.createObjectURL(blob);
        previewUrlRef.current = url;
        setPreviewUrl(url);
        setRecordedNote(note);
        setElapsedMs(finalDurationMs);
        setPlaybackMs(0);
        setPlaybackProgress(0);
        setIsPlaying(false);
        setStatus('review');
      };

      recorderRef.current = recorder;
      recorder.start(250);
      setStatus('recording');
      startTimerLoop();
      startMeterLoop();
    } catch (err) {
      if (!mountedRef.current || sessionIdRef.current !== currentSession) return;
      releaseCaptureResources();
      setErrorMessage(describeMicError(err));
      setStatus('error');
    }
  }, [
    computeElapsedMs,
    releaseCaptureResources,
    revokePreviewUrl,
    startMeterLoop,
    startTimerLoop,
  ]);

  // Auto-start recording on mount, clean up everything on unmount
  useEffect(() => {
    mountedRef.current = true;
    void beginCapture();

    return () => {
      mountedRef.current = false;
      sessionIdRef.current += 1;
      stopIntentRef.current = 'discard';
      const rec = recorderRef.current;
      recorderRef.current = null;
      if (rec && rec.state !== 'inactive') {
        try {
          rec.stop();
        } catch {
          // Ignore stop error on teardown
        }
      }
      releaseCaptureResources();
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, [beginCapture, releaseCaptureResources]);

  function handlePauseOrResume() {
    const recorder = recorderRef.current;
    if (!recorder) return;

    if (status === 'recording' && recorder.state === 'recording') {
      try {
        recorder.pause();
        accumulatedMsRef.current = computeElapsedMs();
        segmentStartRef.current = null;
        stopTimers();
        setElapsedMs(accumulatedMsRef.current);
        setStatus('paused');
      } catch {
        setCanPause(false);
      }
    } else if (status === 'paused' && recorder.state === 'paused') {
      try {
        recorder.resume();
        segmentStartRef.current = Date.now();
        setStatus('recording');
        startTimerLoop();
        startMeterLoop();
      } catch {
        setCanPause(false);
      }
    }
  }

  function handleStopToReview() {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === 'inactive') return;
    stopIntentRef.current = 'review';
    recorder.stop();
  }

  function handleSendImmediately() {
    if (submitting || uploading) return;
    if (status === 'review' && recordedNote) {
      if (audioElRef.current && !audioElRef.current.paused) {
        audioElRef.current.pause();
        setIsPlaying(false);
      }
      setSubmitting(true);
      Promise.resolve(onSend(recordedNote)).catch(() => {
        if (mountedRef.current) {
          setSubmitting(false);
        }
      });
      return;
    }

    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      stopIntentRef.current = 'send';
      recorder.stop();
    }
  }

  function handleDiscard() {
    stopIntentRef.current = 'discard';
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // Ignore stop error on discard
      }
    }
    releaseCaptureResources();
    revokePreviewUrl();
    onCancel();
  }

  function handleReRecord() {
    if (submitting || uploading) return;
    if (audioElRef.current && !audioElRef.current.paused) {
      audioElRef.current.pause();
    }
    void beginCapture();
  }

  function togglePreviewPlayback() {
    const audio = audioElRef.current;
    if (!audio || !previewUrl) return;
    if (isPlaying) {
      audio.pause();
      setIsPlaying(false);
    } else {
      audio.playbackRate = PLAYBACK_RATES[rateIndex];
      audio
        .play()
        .then(() => setIsPlaying(true))
        .catch(() => setIsPlaying(false));
    }
  }

  function handleCycleRate() {
    const nextIdx = (rateIndex + 1) % PLAYBACK_RATES.length;
    setRateIndex(nextIdx);
    if (audioElRef.current) {
      audioElRef.current.playbackRate = PLAYBACK_RATES[nextIdx];
    }
  }

  function handleScrubPreview(e: React.MouseEvent<HTMLButtonElement>) {
    const audio = audioElRef.current;
    if (!audio || !recordedNote) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const totalSec = resolveAudioDurationSec(audio.duration, recordedNote.durationMs);
    if (totalSec > 0) {
      audio.currentTime = ratio * totalSec;
      setPlaybackProgress(ratio);
      setPlaybackMs(Math.round(ratio * totalSec * 1000));
    }
  }

  const busy = submitting || uploading;
  const activeRate = PLAYBACK_RATES[rateIndex];

  // Error State
  if (status === 'error') {
    return (
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 min-h-[48px] px-3.5 py-2.5 rounded-2xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 animate-pulse-fade">
        <div className="flex items-center gap-2.5 min-w-0">
          <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
          <p className="text-xs font-medium text-rose-800 dark:text-rose-200 leading-snug">
            {errorMessage || 'Microphone access is unavailable.'}
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-auto">
          <button
            type="button"
            onClick={() => void beginCapture()}
            className="min-h-[40px] px-3 rounded-xl bg-white dark:bg-slate-800 border border-rose-200 dark:border-rose-500/30 text-xs font-medium text-rose-700 dark:text-rose-200 hover:bg-rose-100/60 dark:hover:bg-slate-700 flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
          <button
            type="button"
            onClick={handleDiscard}
            className="min-h-[40px] min-w-[40px] rounded-xl text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-white/70 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
            aria-label="Close voice recorder"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  // Initializing State
  if (status === 'initializing') {
    return (
      <div className="flex items-center justify-between gap-3 min-h-[48px] px-3.5 py-2 rounded-2xl bg-slate-100 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 animate-pulse-fade">
        <div className="flex items-center gap-2.5 text-xs font-medium text-slate-600 dark:text-slate-300">
          <Loader2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400 animate-spin shrink-0" />
          <span>Starting microphone…</span>
        </div>
        <button
          type="button"
          onClick={handleDiscard}
          className="min-h-[40px] px-3 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
        >
          Cancel
        </button>
      </div>
    );
  }

  // Review / Preview State (before sending)
  if (status === 'review' && recordedNote) {
    const bars = recordedNote.waveform;
    const svgWidth = bars.length * 6 - 2;
    const svgHeight = 28;

    return (
      <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 sm:gap-2.5 min-h-[52px] px-2.5 sm:px-3 py-2 rounded-2xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-700/80 animate-pulse-fade">
        {previewUrl && (
          <audio
            ref={audioElRef}
            src={previewUrl}
            preload="metadata"
            onTimeUpdate={(e) => {
              const cur = e.currentTarget.currentTime;
              const totalSec = resolveAudioDurationSec(
                e.currentTarget.duration,
                recordedNote.durationMs,
              );
              setPlaybackMs(Math.round(cur * 1000));
              setPlaybackProgress(totalSec > 0 ? Math.min(1, cur / totalSec) : 0);
            }}
            onEnded={() => {
              setIsPlaying(false);
              setPlaybackProgress(0);
              setPlaybackMs(0);
            }}
          />
        )}

        {/* Discard */}
        <button
          type="button"
          onClick={handleDiscard}
          disabled={busy}
          className="min-h-[40px] min-w-[40px] rounded-xl text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 shrink-0"
          aria-label="Discard voice message"
          title="Discard"
        >
          <Trash2 className="w-4 h-4" />
        </button>

        {/* Play / Pause Preview */}
        <button
          type="button"
          onClick={togglePreviewPlayback}
          disabled={!previewUrl || busy}
          className="min-h-[40px] min-w-[40px] rounded-full bg-indigo-600 hover:bg-indigo-700 text-white flex items-center justify-center transition-all active:scale-95 cursor-pointer disabled:opacity-40 shrink-0"
          aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
          title={isPlaying ? 'Pause preview' : 'Play preview'}
        >
          {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
        </button>

        {/* Scrubbable Waveform + Timer */}
        <div className="flex-1 min-w-[140px] flex items-center gap-2.5">
          <button
            type="button"
            onClick={handleScrubPreview}
            disabled={!previewUrl || busy}
            className="flex-1 h-8 flex items-center cursor-pointer disabled:cursor-default focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded-md"
            aria-label="Seek voice message preview"
          >
            <svg
              viewBox={`0 0 ${svgWidth} ${svgHeight}`}
              preserveAspectRatio="none"
              className="w-full h-7"
              aria-hidden="true"
            >
              {bars.map((bar, idx) => {
                const barH = Math.max(4, Math.round((bar / 100) * svgHeight));
                const y = Math.round((svgHeight - barH) / 2);
                const filled =
                  playbackProgress > 0 && idx / Math.max(1, bars.length - 1) <= playbackProgress;
                return (
                  <rect
                    key={idx}
                    x={idx * 6}
                    y={y}
                    width={3.5}
                    height={barH}
                    rx={1.75}
                    className={
                      filled
                        ? 'fill-indigo-600 dark:fill-indigo-400 transition-colors'
                        : 'fill-slate-300 dark:fill-slate-600 transition-colors'
                    }
                  />
                );
              })}
            </svg>
          </button>

          <span className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300 shrink-0 min-w-[38px] text-right">
            {isPlaying || playbackMs > 0
              ? formatDurationMs(playbackMs)
              : formatDurationMs(recordedNote.durationMs)}
          </span>
        </div>

        {/* Speed Toggle + Re-record + Send */}
        <div className="flex items-center gap-1.5 ml-auto shrink-0">
          <button
            type="button"
            onClick={handleCycleRate}
            disabled={busy}
            className="min-h-[36px] px-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[11px] font-medium tabular-nums text-slate-600 dark:text-slate-300 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300 cursor-pointer disabled:opacity-40"
            aria-label={`Playback speed ${activeRate}x`}
            title="Change playback speed"
          >
            {activeRate}×
          </button>

          <button
            type="button"
            onClick={handleReRecord}
            disabled={busy}
            className="min-h-[40px] min-w-[40px] rounded-xl text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40"
            aria-label="Re-record voice message"
            title="Re-record"
          >
            <RotateCcw className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={handleSendImmediately}
            disabled={busy}
            className="min-h-[40px] px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-600 active:scale-95 text-white text-xs font-medium flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-60"
            aria-label="Send voice message"
          >
            {busy ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span className="font-mono tabular-nums">
                  {typeof uploadPercent === 'number' ? `${uploadPercent}%` : 'Sending'}
                </span>
              </>
            ) : (
              <>
                <SendHorizontal className="w-3.5 h-3.5" />
                <span>Send</span>
              </>
            )}
          </button>
        </div>
      </div>
    );
  }

  // Recording / Paused State
  const isPaused = status === 'paused';
  const svgWidth = liveBars.length * 6 - 2;
  const svgHeight = 28;

  return (
    <div
      className={`flex flex-wrap sm:flex-nowrap items-center gap-2 sm:gap-2.5 min-h-[52px] px-2.5 sm:px-3 py-2 rounded-2xl border animate-pulse-fade ${
        isPaused
          ? 'bg-slate-50 dark:bg-[#090E1A] border-slate-200 dark:border-slate-700'
          : 'bg-rose-50/75 dark:bg-rose-500/10 border-rose-200/90 dark:border-rose-500/30'
      }`}
    >
      {/* Discard */}
      <button
        type="button"
        onClick={handleDiscard}
        className="min-h-[40px] min-w-[40px] rounded-xl text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 hover:bg-white/80 dark:hover:bg-slate-800 flex items-center justify-center transition-colors cursor-pointer shrink-0"
        aria-label="Cancel voice recording"
        title="Discard"
      >
        <Trash2 className="w-4 h-4" />
      </button>

      {/* Live Status + Timer */}
      <div className="flex items-center gap-2 shrink-0">
        <span
          className={`w-2.5 h-2.5 rounded-full shrink-0 ${
            isPaused ? 'bg-slate-400 dark:bg-slate-500' : 'bg-rose-500 animate-pulse'
          }`}
          aria-hidden="true"
        />
        <span
          className={`font-mono text-xs font-semibold tabular-nums min-w-[38px] ${
            isPaused
              ? 'text-slate-600 dark:text-slate-300'
              : 'text-rose-700 dark:text-rose-300'
          }`}
        >
          {formatDurationMs(elapsedMs)}
        </span>
        {isPaused && (
          <span className="hidden md:inline text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Paused
          </span>
        )}
      </div>

      {/* Live Audio Waveform */}
      <div className="flex-1 min-w-[110px] h-8 flex items-center px-1" aria-hidden="true">
        <svg
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          preserveAspectRatio="none"
          className="w-full h-7"
        >
          {liveBars.map((bar, idx) => {
            const barH = Math.max(4, Math.round((bar / 100) * svgHeight));
            const y = Math.round((svgHeight - barH) / 2);
            return (
              <rect
                key={idx}
                x={idx * 6}
                y={y}
                width={3.5}
                height={barH}
                rx={1.75}
                className={
                  isPaused
                    ? 'fill-slate-400/75 dark:fill-slate-500'
                    : 'fill-rose-500/85 dark:fill-rose-400/90'
                }
              />
            );
          })}
        </svg>
      </div>

      {/* Controls: Pause/Resume, Stop & Preview, Send Now */}
      <div className="flex items-center gap-1.5 ml-auto shrink-0">
        {canPause && (
          <button
            type="button"
            onClick={handlePauseOrResume}
            className="min-h-[40px] min-w-[40px] rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300 flex items-center justify-center transition-colors cursor-pointer"
            aria-label={isPaused ? 'Resume recording' : 'Pause recording'}
            title={isPaused ? 'Resume' : 'Pause'}
          >
            {isPaused ? <Mic className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
          </button>
        )}

        <button
          type="button"
          onClick={handleStopToReview}
          className="min-h-[40px] px-2.5 sm:px-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300 flex items-center gap-1.5 transition-colors cursor-pointer"
          aria-label="Stop and preview voice message"
          title="Stop & preview"
        >
          <Square className="w-3.5 h-3.5 fill-current" />
          <span className="hidden sm:inline">Preview</span>
        </button>

        <button
          type="button"
          onClick={handleSendImmediately}
          className="min-h-[40px] px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-600 active:scale-95 text-white text-xs font-medium flex items-center gap-1.5 transition-all cursor-pointer"
          aria-label="Send voice message now"
        >
          <SendHorizontal className="w-3.5 h-3.5" />
          <span>Send</span>
        </button>
      </div>
    </div>
  );
}
