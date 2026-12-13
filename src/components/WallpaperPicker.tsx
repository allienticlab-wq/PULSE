import { useEffect, useState } from 'react';
import { Check, CheckCheck, RotateCcw, X } from 'lucide-react';
import {
  DEFAULT_WALLPAPER_ID,
  WALLPAPER_PRESETS,
  getWallpaperById,
  type WallpaperPreset,
} from '../lib/wallpapers.ts';

type FilterTab = 'all' | 'pattern' | 'gradient';

interface WallpaperGalleryProps {
  selectedId: string;
  onSelect: (wallpaperId: string) => void;
  previewContactName?: string;
  disabled?: boolean;
}

export function WallpaperGallery({
  selectedId,
  onSelect,
  previewContactName = 'Contact',
  disabled = false,
}: WallpaperGalleryProps) {
  const [filter, setFilter] = useState<FilterTab>('all');
  const activePreset = getWallpaperById(selectedId);

  const visiblePresets: readonly WallpaperPreset[] = WALLPAPER_PRESETS.filter((preset) => {
    if (filter === 'all') return true;
    if (filter === 'pattern') return preset.category === 'pattern' || preset.category === 'default';
    return preset.category === 'gradient' || preset.category === 'default';
  });

  const isCustomBg = activePreset.id !== DEFAULT_WALLPAPER_ID;

  return (
    <div className="space-y-5">
      {/* Live Thread Preview */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div
          className={`px-4 py-4 sm:px-5 sm:py-5 space-y-2.5 transition-colors duration-200 ${activePreset.className}`}
        >
          <div className="flex justify-center">
            <span
              className={`text-[11px] font-medium ${
                isCustomBg
                  ? 'px-2.5 py-0.5 rounded-lg bg-white/75 dark:bg-[#0F172A]/75 backdrop-blur-sm border border-slate-200/70 dark:border-slate-800/70 text-slate-600 dark:text-slate-300'
                  : 'text-slate-400 dark:text-slate-500'
              }`}
            >
              Today
            </span>
          </div>

          {/* Sample incoming bubble */}
          <div className="flex justify-start">
            <div className="max-w-[78%] rounded-2xl rounded-tl-md px-3.5 py-2 bg-white dark:bg-[#1E293B] border border-slate-200/80 dark:border-slate-700/70 shadow-2xs">
              <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
                {previewContactName}
              </p>
              <p className="mt-0.5 text-xs text-[#0F172A] dark:text-[#F8FAFC] leading-relaxed">
                This background feels calm and readable in both light and dark modes.
              </p>
              <span className="mt-1 block text-right text-[10px] font-mono tabular-nums text-slate-400">
                14:12
              </span>
            </div>
          </div>

          {/* Sample outgoing bubble */}
          <div className="flex justify-end">
            <div className="max-w-[78%] rounded-2xl rounded-tr-md px-3.5 py-2 bg-indigo-600 text-white shadow-2xs">
              <p className="text-xs leading-relaxed">
                Agreed — message contrast stays sharp without visual clutter.
              </p>
              <span className="mt-1 flex items-center justify-end gap-1 text-[10px] font-mono tabular-nums text-indigo-200">
                <span>14:14</span>
                <CheckCheck className="w-3 h-3 text-sky-200" />
              </span>
            </div>
          </div>
        </div>

        <div className="px-4 py-2.5 bg-white dark:bg-[#111827] border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC] truncate">
              {activePreset.name}
            </span>
            <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
              ·
            </span>
            <span className="text-slate-500 dark:text-slate-400 capitalize shrink-0">
              {activePreset.category === 'default' ? 'Neutral default' : activePreset.category}
            </span>
          </div>
          <span className="text-slate-400 dark:text-slate-500 hidden sm:inline truncate">
            {activePreset.subtitle}
          </span>
        </div>
      </div>

      {/* Category Filter Tabs */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div
          role="tablist"
          aria-label="Wallpaper style category"
          className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#090E1A] border border-slate-200/80 dark:border-slate-800"
        >
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'pattern', label: 'Patterns' },
              { id: 'gradient', label: 'Gradients' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={filter === tab.id}
              onClick={() => setFilter(tab.id)}
              className={`min-h-[34px] px-3.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filter === tab.id
                  ? 'bg-white dark:bg-[#1E293B] text-[#0F172A] dark:text-white shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <span className="text-xs font-mono tabular-nums text-slate-400">
          {visiblePresets.length} {visiblePresets.length === 1 ? 'style' : 'styles'}
        </span>
      </div>

      {/* Swatch Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {visiblePresets.map((preset) => {
          const isSelected = activePreset.id === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              disabled={disabled}
              aria-pressed={isSelected}
              onClick={() => onSelect(preset.id)}
              className={`group text-left rounded-xl p-1.5 border transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-60 ${
                isSelected
                  ? 'border-indigo-600 dark:border-indigo-400 bg-indigo-50/40 dark:bg-indigo-500/10'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-[#111827]'
              }`}
            >
              {/* Swatch Canvas with Mini Chat Silhouettes */}
              <div
                className={`relative h-20 rounded-lg border border-slate-200/70 dark:border-slate-800/70 p-2.5 flex flex-col justify-between overflow-hidden ${preset.className}`}
              >
                <div className="w-12 h-3 rounded-md bg-white/95 dark:bg-[#1E293B]/95 border border-slate-200/70 dark:border-slate-700/70 shadow-2xs" />
                <div className="self-end w-14 h-3 rounded-md bg-indigo-600/95 shadow-2xs" />

                {isSelected && (
                  <span className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-indigo-600 dark:bg-indigo-500 text-white flex items-center justify-center shadow-xs">
                    <Check className="w-3 h-3" />
                  </span>
                )}
              </div>

              <div className="px-1 pt-2 pb-0.5">
                <p className="text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC] truncate">
                  {preset.name}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {preset.subtitle}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface WallpaperPickerModalProps {
  open: boolean;
  conversationTitle: string;
  currentThreadWallpaper: string | null;
  defaultWallpaper: string;
  onClose: () => void;
  onApplyForThread: (wallpaperId: string | null) => Promise<void>;
  onApplyForAll: (wallpaperId: string) => Promise<void>;
}

export function WallpaperPickerModal({
  open,
  conversationTitle,
  currentThreadWallpaper,
  defaultWallpaper,
  onClose,
  onApplyForThread,
  onApplyForAll,
}: WallpaperPickerModalProps) {
  const effectiveInitial = currentThreadWallpaper ?? defaultWallpaper ?? DEFAULT_WALLPAPER_ID;
  const [selectedId, setSelectedId] = useState<string>(effectiveInitial);
  const [scope, setScope] = useState<'thread' | 'all'>('thread');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setSelectedId(currentThreadWallpaper ?? defaultWallpaper ?? DEFAULT_WALLPAPER_ID);
      setScope('thread');
    }
  }, [open, currentThreadWallpaper, defaultWallpaper]);

  if (!open) return null;

  async function handleApply() {
    setSaving(true);
    try {
      if (scope === 'all') {
        await onApplyForAll(selectedId);
      } else {
        await onApplyForThread(selectedId);
      }
      onClose();
    } finally {
      setSaving(false);
    }
  }

  async function handleResetToDefault() {
    setSaving(true);
    try {
      await onApplyForThread(null);
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/55 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wallpaper-modal-title"
    >
      <div className="w-full sm:max-w-2xl max-h-[90vh] flex flex-col bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2
              id="wallpaper-modal-title"
              className="font-display text-base font-semibold text-[#0F172A] dark:text-[#F8FAFC] truncate"
            >
              Chat wallpaper
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
              Customize background patterns or gradients for {conversationTitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
            aria-label="Close wallpaper picker"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Gallery Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-5">
          {/* Scope Selector */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#090E1A] border border-slate-200/80 dark:border-slate-800 self-start">
              <button
                type="button"
                onClick={() => setScope('thread')}
                className={`min-h-[34px] px-3.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  scope === 'thread'
                    ? 'bg-white dark:bg-[#1E293B] text-[#0F172A] dark:text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                This chat only
              </button>
              <button
                type="button"
                onClick={() => setScope('all')}
                className={`min-h-[34px] px-3.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  scope === 'all'
                    ? 'bg-white dark:bg-[#1E293B] text-[#0F172A] dark:text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                All chats (default)
              </button>
            </div>

            {currentThreadWallpaper && (
              <button
                type="button"
                disabled={saving}
                onClick={handleResetToDefault}
                className="min-h-[36px] px-3 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 self-start sm:self-auto cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset to default</span>
              </button>
            )}
          </div>

          <WallpaperGallery
            selectedId={selectedId}
            onSelect={setSelectedId}
            previewContactName={conversationTitle}
            disabled={saving}
          />
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 bg-slate-50/80 dark:bg-[#090E1A]/80 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleApply}
            className="min-h-[42px] px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
          >
            {saving
              ? 'Saving…'
              : scope === 'all'
                ? 'Apply to all chats'
                : 'Apply to this chat'}
          </button>
        </div>
      </div>
    </div>
  );
}
