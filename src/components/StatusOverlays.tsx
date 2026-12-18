import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  ImagePlus,
  Pause,
  Play,
  SendHorizontal,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import type {
  StatusAuthorGroupDTO,
  StatusBackgroundKey,
  StatusStoryDTO,
  StatusViewerDTO,
} from '../shared/types.ts';
import { authFetch } from '../lib/firebase.ts';
import {
  compressImageIfNeeded,
  formatFileSize,
  uploadMediaResumable,
} from '../lib/mediaUpload.ts';
import { formatConversationDate } from '../lib/offlineQueue.ts';
import { formatStoryExpiry } from '../lib/i18n.ts';
import { Avatar } from './Avatar.tsx';
import { VerifiedBadge } from './VerifiedBadge.tsx';

export const STATUS_BG_PRESETS: Array<{
  key: StatusBackgroundKey;
  label: string;
  surfaceClass: string;
  swatchClass: string;
}> = [
  {
    key: 'indigo',
    label: 'Nordic Indigo',
    surfaceClass: 'bg-gradient-to-br from-indigo-600 via-indigo-700 to-slate-900',
    swatchClass: 'bg-indigo-600',
  },
  {
    key: 'midnight',
    label: 'Midnight Ink',
    surfaceClass: 'bg-gradient-to-br from-slate-800 via-slate-900 to-black',
    swatchClass: 'bg-slate-900',
  },
  {
    key: 'slate',
    label: 'Fjord Slate',
    surfaceClass: 'bg-gradient-to-br from-slate-600 via-slate-700 to-slate-900',
    swatchClass: 'bg-slate-600',
  },
  {
    key: 'emerald',
    label: 'Pine Emerald',
    surfaceClass: 'bg-gradient-to-br from-emerald-600 via-teal-700 to-slate-900',
    swatchClass: 'bg-emerald-600',
  },
  {
    key: 'amber',
    label: 'Warm Amber',
    surfaceClass: 'bg-gradient-to-br from-amber-600 via-orange-700 to-slate-900',
    swatchClass: 'bg-amber-600',
  },
  {
    key: 'rose',
    label: 'Nordic Rose',
    surfaceClass: 'bg-gradient-to-br from-rose-600 via-pink-700 to-slate-900',
    swatchClass: 'bg-rose-600',
  },
];

export function getStatusBgClass(bg: StatusBackgroundKey): string {
  return STATUS_BG_PRESETS.find((p) => p.key === bg)?.surfaceClass ?? STATUS_BG_PRESETS[0].surfaceClass;
}

export function useAuthenticatedMediaUrl(mediaUrl: string | null): string | null {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!mediaUrl) {
      setBlobUrl(null);
      return;
    }
    let active = true;
    let createdUrl: string | null = null;

    authFetch(mediaUrl)
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!active || !blob) return;
        createdUrl = URL.createObjectURL(blob);
        setBlobUrl(createdUrl);
      })
      .catch(() => {
        if (active) setBlobUrl(null);
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [mediaUrl]);

  return blobUrl;
}

interface StatusComposerModalProps {
  open: boolean;
  onClose: () => void;
  onPublished: () => void;
}

export function StatusComposerModal({ open, onClose, onPublished }: StatusComposerModalProps) {
  const [mode, setMode] = useState<'text' | 'media'>('text');
  const [caption, setCaption] = useState('');
  const [background, setBackground] = useState<StatusBackgroundKey>('indigo');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!selectedFile) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(selectedFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedFile]);

  if (!open) return null;

  function resetAndClose() {
    setCaption('');
    setSelectedFile(null);
    setUploadPercent(null);
    setError(null);
    setMode('text');
    onClose();
  }

  async function handlePublish(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (mode === 'text' && !caption.trim()) {
      setError('Write a short update to publish your status.');
      return;
    }
    if (mode === 'media' && !selectedFile) {
      setError('Choose a photo or video first.');
      return;
    }

    setSubmitting(true);
    try {
      let kind: 'text' | 'image' | 'video' = 'text';
      let mediaUploadId: string | null = null;

      if (mode === 'media' && selectedFile) {
        const isVideo = selectedFile.type.startsWith('video/');
        kind = isVideo ? 'video' : 'image';
        let uploadBlob: Blob = selectedFile;
        let fileName = selectedFile.name;
        let mimeType = selectedFile.type || 'image/jpeg';
        let width: number | null = null;
        let height: number | null = null;

        if (!isVideo) {
          const compressed = await compressImageIfNeeded(selectedFile);
          uploadBlob = compressed.blob;
          fileName = compressed.fileName;
          mimeType = compressed.mimeType;
          width = compressed.width;
          height = compressed.height;
        }

        setUploadPercent(8);
        const attachment = await uploadMediaResumable({
          blob: uploadBlob,
          fileName,
          mimeType,
          width,
          height,
          onProgress: (pct) => setUploadPercent(pct),
        });
        mediaUploadId = attachment.uploadId;
      }

      const res = await authFetch('/api/status', {
        method: 'POST',
        body: JSON.stringify({
          kind,
          caption: caption.trim(),
          background,
          mediaUploadId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Could not publish status.');
        return;
      }
      onPublished();
      resetAndClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to publish status.');
    } finally {
      setSubmitting(false);
      setUploadPercent(null);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="font-display font-semibold text-base text-[#0F172A] dark:text-[#F8FAFC]">
              New 24-hour status
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Automatically disappears after 24 hours
            </p>
          </div>
          <button
            type="button"
            onClick={resetAndClose}
            className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Close composer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handlePublish} className="p-5 space-y-4">
          {/* Mode Switch */}
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#090E1A]">
            <button
              type="button"
              onClick={() => {
                setMode('text');
                setError(null);
              }}
              className={`min-h-[40px] rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                mode === 'text'
                  ? 'bg-white dark:bg-[#1E293B] text-[#0F172A] dark:text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Type className="w-3.5 h-3.5" />
              <span>Text story</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('media');
                setError(null);
              }}
              className={`min-h-[40px] rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                mode === 'media'
                  ? 'bg-white dark:bg-[#1E293B] text-[#0F172A] dark:text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <ImagePlus className="w-3.5 h-3.5" />
              <span>Photo or video</span>
            </button>
          </div>

          {mode === 'text' ? (
            <>
              <div
                className={`rounded-2xl p-6 min-h-[220px] flex items-center justify-center text-center ${getStatusBgClass(background)}`}
              >
                <textarea
                  rows={4}
                  maxLength={600}
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  placeholder="Share a quick thought or update…"
                  className="w-full bg-transparent text-white placeholder:text-white/60 text-lg font-display font-medium text-center resize-none focus:outline-none leading-relaxed"
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {STATUS_BG_PRESETS.map((preset) => (
                    <button
                      key={preset.key}
                      type="button"
                      onClick={() => setBackground(preset.key)}
                      aria-label={preset.label}
                      title={preset.label}
                      className={`w-7 h-7 rounded-full ${preset.swatchClass} transition-transform cursor-pointer ${
                        background === preset.key
                          ? 'ring-2 ring-offset-2 ring-indigo-500 dark:ring-offset-[#111827] scale-110'
                          : 'opacity-80 hover:opacity-100'
                      }`}
                    />
                  ))}
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-400">
                  {caption.length}/600
                </span>
              </div>
            </>
          ) : (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  setSelectedFile(file);
                  setError(null);
                }}
              />

              {previewUrl && selectedFile ? (
                <div className="relative rounded-2xl overflow-hidden bg-slate-950 max-h-64 flex items-center justify-center">
                  {selectedFile.type.startsWith('video/') ? (
                    <video
                      src={previewUrl}
                      controls
                      className="max-h-64 w-full object-contain"
                    />
                  ) : (
                    <img
                      src={previewUrl}
                      alt="Selected story media"
                      className="max-h-64 w-full object-contain"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedFile(null)}
                    className="absolute top-2.5 right-2.5 min-h-[34px] px-2.5 rounded-lg bg-slate-900/80 text-white text-xs cursor-pointer"
                  >
                    Replace
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full min-h-[180px] rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090E1A] hover:border-indigo-500 flex flex-col items-center justify-center gap-2 text-slate-500 dark:text-slate-400 transition-colors cursor-pointer"
                >
                  <ImagePlus className="w-6 h-6 text-indigo-600 dark:text-indigo-400" />
                  <span className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                    Choose a photo or video
                  </span>
                  <span className="text-xs text-slate-400">
                    JPG, PNG, WebP, MP4, or WebM · up to 25 MB
                  </span>
                </button>
              )}

              {selectedFile && (
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                  {selectedFile.name} · {formatFileSize(selectedFile.size)}
                </p>
              )}

              <input
                type="text"
                maxLength={300}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="Add an optional caption…"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm text-[#0F172A] dark:text-[#F8FAFC] placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
              />
            </>
          )}

          {uploadPercent !== null && (
            <div className="space-y-1">
              <div className="flex justify-between text-xs text-slate-500">
                <span>Uploading story media…</span>
                <span className="font-mono tabular-nums">{uploadPercent}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  style={{ width: `${uploadPercent}%` }}
                  className="h-full bg-indigo-600 transition-all duration-150"
                />
              </div>
            </div>
          )}

          {error && (
            <div className="px-3.5 py-2 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={resetAndClose}
              className="min-h-[42px] px-4 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[42px] px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-600 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <SendHorizontal className="w-3.5 h-3.5" />
              <span>{submitting ? 'Publishing…' : 'Publish status'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface StatusViewerModalProps {
  group: StatusAuthorGroupDTO | null;
  initialIndex?: number;
  onClose: () => void;
  onStoryViewed: (storyId: number) => void;
  onDeleteStory: (storyId: number) => Promise<void>;
}

export function StatusViewerModal({
  group,
  initialIndex = 0,
  onClose,
  onStoryViewed,
  onDeleteStory,
}: StatusViewerModalProps) {
  const [index, setIndex] = useState(initialIndex);
  const [paused, setPaused] = useState(false);
  const [progress, setProgress] = useState(0);
  const [viewersOpen, setViewersOpen] = useState(false);
  const [viewers, setViewers] = useState<StatusViewerDTO[]>([]);
  const [loadingViewers, setLoadingViewers] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const stories = group?.stories ?? [];
  const currentStory: StatusStoryDTO | null = stories[index] ?? null;
  const mediaBlobUrl = useAuthenticatedMediaUrl(currentStory?.mediaUrl ?? null);

  useEffect(() => {
    setIndex(initialIndex);
    setProgress(0);
    setPaused(false);
    setViewersOpen(false);
  }, [group?.userId, initialIndex]);

  // Record view receipt when displaying someone else's story
  useEffect(() => {
    if (!currentStory || !group || group.isOwn) return;
    authFetch(`/api/status/${currentStory.id}/view`, { method: 'POST' })
      .then((res) => {
        if (res.ok) onStoryViewed(currentStory.id);
      })
      .catch(() => {});
  }, [currentStory?.id, group?.isOwn, onStoryViewed]);

  // Auto-advance timer (6 seconds per text/image slide; videos advance on onEnded)
  useEffect(() => {
    if (!currentStory || paused || viewersOpen || currentStory.kind === 'video') return;
    setProgress(0);
    const durationMs = 6000;
    const stepMs = 100;
    let elapsed = 0;

    const timer = window.setInterval(() => {
      elapsed += stepMs;
      const pct = Math.min(100, Math.round((elapsed / durationMs) * 100));
      setProgress(pct);
      if (elapsed >= durationMs) {
        window.clearInterval(timer);
        if (index + 1 < stories.length) {
          setIndex((i) => i + 1);
        } else {
          onClose();
        }
      }
    }, stepMs);

    return () => window.clearInterval(timer);
  }, [currentStory?.id, currentStory?.kind, paused, viewersOpen, index, stories.length, onClose]);

  // Keyboard navigation
  useEffect(() => {
    if (!group) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') {
        if (index + 1 < stories.length) setIndex((i) => i + 1);
        else onClose();
      }
      if (e.key === 'ArrowLeft' && index > 0) {
        setIndex((i) => i - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [group, index, stories.length, onClose]);

  if (!group || !currentStory) return null;

  async function openViewers() {
    if (!currentStory) return;
    setViewersOpen(true);
    setPaused(true);
    setLoadingViewers(true);
    try {
      const res = await authFetch(`/api/status/${currentStory.id}/viewers`);
      if (res.ok) {
        const data = await res.json();
        setViewers(data.viewers ?? []);
      } else {
        setViewers(currentStory.viewers ?? []);
      }
    } finally {
      setLoadingViewers(false);
    }
  }

  async function handleDelete() {
    if (!currentStory) return;
    setDeleting(true);
    try {
      await onDeleteStory(currentStory.id);
      if (stories.length <= 1) {
        onClose();
      } else {
        setIndex((prev) => Math.max(0, Math.min(prev, stories.length - 2)));
      }
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/95 flex items-center justify-center p-0 sm:p-6">
      <div className="relative w-full h-full sm:max-w-[440px] sm:max-h-[820px] sm:rounded-3xl overflow-hidden bg-slate-900 border border-slate-800 flex flex-col shadow-2xl">
        {/* Progress Bars */}
        <div className="absolute top-0 inset-x-0 z-20 p-3.5 bg-gradient-to-b from-black/70 via-black/30 to-transparent space-y-3">
          <div className="flex items-center gap-1.5">
            {stories.map((s, i) => (
              <div key={s.id} className="flex-1 h-1 rounded-full bg-white/25 overflow-hidden">
                <div
                  style={{
                    width: i < index ? '100%' : i === index ? `${progress}%` : '0%',
                  }}
                  className="h-full bg-white transition-all duration-100"
                />
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <Avatar name={group.displayName} src={group.avatarUrl} size="sm" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-white truncate flex items-center gap-1">
                  <span className="truncate">{group.isOwn ? 'My status' : group.displayName}</span>
                  {(group.isOwn ? currentStory.authorVerified : group.verified) && (
                    <VerifiedBadge size="xs" />
                  )}
                </p>
                <p className="text-[11px] text-white/75 flex items-center gap-1.5 tabular-nums">
                  <span>{formatConversationDate(currentStory.createdAt)}</span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    {formatStoryExpiry(currentStory.expiresAt)}
                  </span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {currentStory.kind !== 'video' && (
                <button
                  type="button"
                  onClick={() => setPaused((p) => !p)}
                  className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-white/85 hover:bg-white/10 cursor-pointer"
                  aria-label={paused ? 'Resume story' : 'Pause story'}
                >
                  {paused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                </button>
              )}
              {group.isOwn && (
                <button
                  type="button"
                  disabled={deleting}
                  onClick={handleDelete}
                  className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-white/85 hover:bg-rose-500/30 cursor-pointer disabled:opacity-40"
                  aria-label="Delete status"
                  title="Delete status"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-white/85 hover:bg-white/10 cursor-pointer"
                aria-label="Close status viewer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Story Canvas */}
        <div className="relative flex-1 flex items-center justify-center overflow-hidden">
          {currentStory.kind === 'text' ? (
            <div
              className={`w-full h-full flex items-center justify-center p-8 text-center ${getStatusBgClass(currentStory.background)}`}
            >
              <p className="font-display text-2xl sm:text-3xl font-semibold text-white leading-snug whitespace-pre-wrap break-words max-w-sm">
                {currentStory.caption}
              </p>
            </div>
          ) : currentStory.kind === 'video' ? (
            <div className="w-full h-full bg-black flex items-center justify-center">
              {mediaBlobUrl ? (
                <video
                  key={currentStory.id}
                  src={mediaBlobUrl}
                  autoPlay
                  playsInline
                  controls
                  onTimeUpdate={(e) => {
                    const el = e.currentTarget;
                    if (el.duration > 0) {
                      setProgress(Math.round((el.currentTime / el.duration) * 100));
                    }
                  }}
                  onEnded={() => {
                    if (index + 1 < stories.length) setIndex((i) => i + 1);
                    else onClose();
                  }}
                  className="max-h-full max-w-full object-contain"
                />
              ) : (
                <div className="text-xs text-slate-400">Loading video…</div>
              )}
            </div>
          ) : (
            <div className="w-full h-full bg-black flex items-center justify-center">
              {mediaBlobUrl ? (
                <img
                  src={mediaBlobUrl}
                  alt={currentStory.caption || 'Status photo'}
                  referrerPolicy="no-referrer"
                  className="max-h-full max-w-full object-contain"
                />
              ) : (
                <div className="text-xs text-slate-400">Loading photo…</div>
              )}
            </div>
          )}

          {/* Left / Right Nav Controls */}
          {index > 0 && (
            <button
              type="button"
              onClick={() => setIndex((i) => i - 1)}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 z-10 min-h-[42px] min-w-[42px] rounded-full bg-black/40 hover:bg-black/60 text-white flex items-center justify-center cursor-pointer"
              aria-label="Previous story"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}
          {index + 1 < stories.length && (
            <button
              type="button"
              onClick={() => setIndex((i) => i + 1)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 z-10 min-h-[42px] min-w-[42px] rounded-full bg-black/40 hover:bg-black/60 text-white flex items-center justify-center cursor-pointer"
              aria-label="Next story"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Bottom Caption + Owner Viewers Trigger */}
        <div className="z-20 px-5 py-4 bg-gradient-to-t from-black/85 via-black/50 to-transparent space-y-2.5">
          {currentStory.kind !== 'text' && currentStory.caption && (
            <p className="text-sm text-white text-center leading-relaxed">
              {currentStory.caption}
            </p>
          )}

          {group.isOwn && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={openViewers}
                className="min-h-[40px] px-4 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-medium inline-flex items-center gap-2 backdrop-blur-xs cursor-pointer"
              >
                <Eye className="w-4 h-4" />
                <span className="tabular-nums">
                  {currentStory.viewCount}{' '}
                  {currentStory.viewCount === 1 ? 'viewer' : 'viewers'}
                </span>
              </button>
            </div>
          )}
        </div>

        {/* Owner Viewers Bottom Sheet */}
        {viewersOpen && group.isOwn && (
          <div className="absolute inset-x-0 bottom-0 z-30 max-h-[60%] bg-white dark:bg-[#111827] rounded-t-3xl border-t border-slate-200 dark:border-slate-800 flex flex-col shadow-2xl">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-display font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                <Eye className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <span className="tabular-nums">Viewed by {viewers.length}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setViewersOpen(false);
                  setPaused(false);
                }}
                className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close viewers list"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-1">
              {loadingViewers ? (
                <p className="text-xs text-slate-400 p-3">Loading viewers…</p>
              ) : viewers.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 p-3">
                  No one has viewed this story yet.
                </p>
              ) : (
                viewers.map((v) => (
                  <div
                    key={v.viewerId}
                    className="flex items-center justify-between gap-3 px-2.5 py-2 rounded-xl"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar name={v.displayName} src={v.avatarUrl} size="sm" />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC] truncate flex items-center gap-1">
                          <span className="truncate">{v.displayName}</span>
                          {v.verified && <VerifiedBadge size="xs" />}
                        </p>
                        {v.username && (
                          <p className="text-xs font-mono text-slate-400 truncate">
                            @{v.username}
                          </p>
                        )}
                      </div>
                    </div>
                    <span className="text-xs font-mono tabular-nums text-slate-400 shrink-0">
                      {formatConversationDate(v.viewedAt)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
