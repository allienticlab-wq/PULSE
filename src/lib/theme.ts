export type ThemeMode = 'light' | 'dark';

export type AccentThemeId =
  | 'nordic-ink'
  | 'arctic-cobalt'
  | 'fjord-teal'
  | 'boreal-pine'
  | 'twilight-plum'
  | 'nordic-rose'
  | 'burnished-copper'
  | 'monolith-slate';

export interface AccentThemePreset {
  id: AccentThemeId;
  name: string;
  subtitle: string;
  themeColorLight: string;
  themeColorDark: string;
  isDefault?: boolean;
}

export const DEFAULT_ACCENT_THEME_ID: AccentThemeId = 'nordic-ink';

export const ACCENT_THEMES: readonly AccentThemePreset[] = [
  {
    id: 'nordic-ink',
    name: 'Nordic Ink',
    subtitle: 'Default indigo studio',
    themeColorLight: '#4F46E5',
    themeColorDark: '#6366F1',
    isDefault: true,
  },
  {
    id: 'arctic-cobalt',
    name: 'Arctic Cobalt',
    subtitle: 'Clear sapphire blue',
    themeColorLight: '#1D4ED8',
    themeColorDark: '#2563EB',
  },
  {
    id: 'fjord-teal',
    name: 'Fjord Teal',
    subtitle: 'Glacial sea glass',
    themeColorLight: '#0F766E',
    themeColorDark: '#0D8377',
  },
  {
    id: 'boreal-pine',
    name: 'Boreal Pine',
    subtitle: 'Calm forest emerald',
    themeColorLight: '#047857',
    themeColorDark: '#05865E',
  },
  {
    id: 'twilight-plum',
    name: 'Twilight Plum',
    subtitle: 'Soft Nordic violet',
    themeColorLight: '#6D28D9',
    themeColorDark: '#7C3AED',
  },
  {
    id: 'nordic-rose',
    name: 'Nordic Berry',
    subtitle: 'Deep crimson rose',
    themeColorLight: '#BE123C',
    themeColorDark: '#E11D48',
  },
  {
    id: 'burnished-copper',
    name: 'Solstice Copper',
    subtitle: 'Warm burnished sienna',
    themeColorLight: '#9A3412',
    themeColorDark: '#C2410C',
  },
  {
    id: 'monolith-slate',
    name: 'Monolith Slate',
    subtitle: 'Minimalist graphite',
    themeColorLight: '#334155',
    themeColorDark: '#475569',
  },
] as const;

const ACCENT_THEME_ID_SET = new Set<string>(ACCENT_THEMES.map((preset) => preset.id));

const THEME_STORAGE_KEY = 'pulse_theme_mode';
const ACCENT_STORAGE_KEY = 'pulse_accent_theme';

export function isValidAccentThemeId(value: unknown): value is AccentThemeId {
  return typeof value === 'string' && ACCENT_THEME_ID_SET.has(value);
}

export function getAccentThemeById(id: string | null | undefined): AccentThemePreset {
  if (id && isValidAccentThemeId(id)) {
    return ACCENT_THEMES.find((preset) => preset.id === id) ?? ACCENT_THEMES[0];
  }
  return ACCENT_THEMES[0];
}

export function getInitialTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'light';
  const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
  if (stored === 'dark' || stored === 'light') return stored;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function getInitialAccentTheme(): AccentThemeId {
  if (typeof window === 'undefined') return DEFAULT_ACCENT_THEME_ID;
  const stored = window.localStorage.getItem(ACCENT_STORAGE_KEY);
  return isValidAccentThemeId(stored) ? stored : DEFAULT_ACCENT_THEME_ID;
}

function syncBrowserThemeColor(mode: ThemeMode, accentId: AccentThemeId): void {
  if (typeof document === 'undefined') return;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) return;
  const preset = getAccentThemeById(accentId);
  meta.content = mode === 'dark' ? preset.themeColorDark : preset.themeColorLight;
}

export function applyTheme(mode: ThemeMode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('dark', mode === 'dark');
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota issues in private browsing
  }
  const activeAccent = document.documentElement.dataset.accent;
  syncBrowserThemeColor(mode, isValidAccentThemeId(activeAccent) ? activeAccent : getInitialAccentTheme());
}

export function applyAccentTheme(accentId: AccentThemeId): void {
  if (typeof document === 'undefined') return;
  const safeId: AccentThemeId = isValidAccentThemeId(accentId) ? accentId : DEFAULT_ACCENT_THEME_ID;
  document.documentElement.dataset.accent = safeId;
  try {
    window.localStorage.setItem(ACCENT_STORAGE_KEY, safeId);
  } catch {
    // Ignore storage quota issues in private browsing
  }
  const mode: ThemeMode = document.documentElement.classList.contains('dark') ? 'dark' : 'light';
  syncBrowserThemeColor(mode, safeId);
}
