import { useEffect, useRef } from 'react';
import { Check, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import {
  ACCENT_THEMES,
  DEFAULT_ACCENT_THEME_ID,
  getAccentThemeById,
  type AccentThemeId,
} from '../lib/theme.ts';

interface AccentThemeGalleryProps {
  selectedId: AccentThemeId;
  onSelect: (accentId: AccentThemeId) => void;
}

/**
 * Full-width swatch gallery for Settings → Appearance.
 * Each preview block sets `data-accent={preset.id}` so Tailwind v4 tokens
 * render the true palette colors with zero inline styles.
 */
export function AccentThemeGallery({ selectedId, onSelect }: AccentThemeGalleryProps) {
  const activePreset = getAccentThemeById(selectedId);
  const isCustom = activePreset.id !== DEFAULT_ACCENT_THEME_ID;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h3 className="font-display font-semibold text-base text-[#0F172A] dark:text-[#F8FAFC]">
            Accent color theme
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Customize outgoing message bubbles, active navigation highlights, and primary actions.
          </p>
        </div>

        <div className="flex items-center gap-3 self-start sm:self-auto shrink-0">
          <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
            <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">
              {activePreset.name}
            </span>
            <span className="mx-1.5 text-slate-300 dark:text-slate-600" aria-hidden="true">
              ·
            </span>
            <span>{activePreset.isDefault ? 'Default' : 'Custom'}</span>
          </span>

          {isCustom && (
            <button
              type="button"
              onClick={() => onSelect(DEFAULT_ACCENT_THEME_ID)}
              className="min-h-[34px] px-2.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          )}
        </div>
      </div>

      <div
        role="radiogroup"
        aria-label="Accent color theme"
        className="grid grid-cols-2 sm:grid-cols-4 gap-3"
      >
        {ACCENT_THEMES.map((preset) => {
          const isSelected = activePreset.id === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => onSelect(preset.id)}
              className={`group text-left rounded-xl p-2 border transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                isSelected
                  ? 'border-indigo-600 dark:border-indigo-400 bg-indigo-50/45 dark:bg-indigo-500/10'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-[#111827]'
              }`}
            >
              {/* Scoped Palette Preview Surface */}
              <div
                data-accent={preset.id}
                className="relative h-16 rounded-lg bg-slate-50 dark:bg-[#090E1A] border border-slate-200/75 dark:border-slate-800/80 p-2 flex flex-col justify-between overflow-hidden"
              >
                {/* Top tonal strip showing primary + tint tokens */}
                <div className="flex items-center gap-1.5">
                  <span className="w-5 h-5 rounded-full bg-indigo-600 dark:bg-indigo-500 ring-2 ring-indigo-100 dark:ring-indigo-500/25 shrink-0" />
                  <span className="w-3 h-3 rounded-full bg-indigo-400/90 shrink-0" />
                  <span className="w-2.5 h-2.5 rounded-full bg-indigo-200 dark:bg-indigo-500/35 shrink-0" />
                </div>

                {/* Mini chat bubble pair preview */}
                <div className="flex items-center justify-between gap-1.5">
                  <span className="h-2.5 w-10 rounded-md bg-white dark:bg-[#1E293B] border border-slate-200/80 dark:border-slate-700/80" />
                  <span className="h-2.5 w-12 rounded-md bg-indigo-600 dark:bg-indigo-500" />
                </div>

                {isSelected && (
                  <span className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-indigo-600 dark:bg-indigo-500 text-white flex items-center justify-center shadow-2xs">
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

interface ChatHeaderAccentPopoverProps {
  open: boolean;
  selectedId: AccentThemeId;
  onSelect: (accentId: AccentThemeId) => void;
  onClose: () => void;
  onOpenAppearanceSettings?: () => void;
}

/**
 * Compact floating accent theme selector anchored to the Chat Header.
 * Applies themes live so users see messages and controls update immediately.
 */
export function ChatHeaderAccentPopover({
  open,
  selectedId,
  onSelect,
  onClose,
  onOpenAppearanceSettings,
}: ChatHeaderAccentPopoverProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const activePreset = getAccentThemeById(selectedId);
  const isCustom = activePreset.id !== DEFAULT_ACCENT_THEME_ID;

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <>
      <div
        className="fixed inset-0 z-20"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-label="Accent color themes"
        className="absolute right-0 top-12 z-30 w-[296px] sm:w-[316px] rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/90 shadow-2xl overflow-hidden animate-pulse-fade"
      >
        {/* Popover Header */}
        <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="font-display text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC] truncate">
              Accent theme
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
              {activePreset.name} · {activePreset.subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[34px] min-w-[34px] rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            aria-label="Close accent theme picker"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Swatch Grid */}
        <div
          role="radiogroup"
          aria-label="Select accent color theme"
          className="p-3 grid grid-cols-2 gap-2"
        >
          {ACCENT_THEMES.map((preset) => {
            const isSelected = activePreset.id === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                role="radio"
                aria-checked={isSelected}
                onClick={() => onSelect(preset.id)}
                className={`min-h-[42px] px-2.5 py-2 rounded-xl border text-left flex items-center gap-2.5 transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  isSelected
                    ? 'border-indigo-600 dark:border-indigo-400 bg-indigo-50/60 dark:bg-indigo-500/15'
                    : 'border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                <span
                  data-accent={preset.id}
                  className="w-5 h-5 rounded-full bg-indigo-600 dark:bg-indigo-500 ring-2 ring-indigo-100 dark:ring-indigo-500/25 flex items-center justify-center shrink-0"
                >
                  {isSelected && <Check className="w-3 h-3 text-white" />}
                </span>
                <span className="text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC] truncate">
                  {preset.name}
                </span>
              </button>
            );
          })}
        </div>

        {/* Footer Controls */}
        <div className="px-3 py-2.5 bg-slate-50/80 dark:bg-[#090E1A]/80 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
          {isCustom ? (
            <button
              type="button"
              onClick={() => onSelect(DEFAULT_ACCENT_THEME_ID)}
              className="min-h-[32px] px-2.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Nordic Ink</span>
            </button>
          ) : (
            <span className="text-[11px] text-slate-400 dark:text-slate-500 pl-1 whitespace-nowrap">
              Using default
            </span>
          )}

          {onOpenAppearanceSettings && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAppearanceSettings();
              }}
              className="min-h-[32px] px-2.5 rounded-lg text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Appearance</span>
            </button>
          )}
        </div>
      </div>
    </>
  );
}
