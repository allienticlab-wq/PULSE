export type WallpaperCategory = 'default' | 'pattern' | 'gradient';

export interface WallpaperPreset {
  id: string;
  name: string;
  category: WallpaperCategory;
  subtitle: string;
  className: string;
}

export const DEFAULT_WALLPAPER_ID = 'default';

export const WALLPAPER_PRESETS: readonly WallpaperPreset[] = [
  {
    id: 'default',
    name: 'Nordic Canvas',
    category: 'default',
    subtitle: 'Clean neutral surface',
    className: 'pulse-wp-default',
  },
  // Custom Geometric & Architectural Patterns
  {
    id: 'pattern-dots',
    name: 'Architectural Grid',
    category: 'pattern',
    subtitle: 'Micro-dot drafting matrix',
    className: 'pulse-wp-pattern-dots',
  },
  {
    id: 'pattern-topo',
    name: 'Fjord Contours',
    category: 'pattern',
    subtitle: 'Nordic topographic waves',
    className: 'pulse-wp-pattern-topo',
  },
  {
    id: 'pattern-doodle',
    name: 'Pulse Motifs',
    category: 'pattern',
    subtitle: 'Minimalist messenger line art',
    className: 'pulse-wp-pattern-doodle',
  },
  {
    id: 'pattern-mesh',
    name: 'Drafting Blueprint',
    category: 'pattern',
    subtitle: 'Fine architectural crosshatch',
    className: 'pulse-wp-pattern-mesh',
  },
  {
    id: 'pattern-chevron',
    name: 'Woven Herringbone',
    category: 'pattern',
    subtitle: 'Tactile Scandinavian weave',
    className: 'pulse-wp-pattern-chevron',
  },
  {
    id: 'pattern-prism',
    name: 'Isometric Cubes',
    category: 'pattern',
    subtitle: 'Geometric faceted lattice',
    className: 'pulse-wp-pattern-prism',
  },
  // Curated Solid Gradients
  {
    id: 'gradient-fjord',
    name: 'Fjord Mist',
    category: 'gradient',
    subtitle: 'Ice slate to cool indigo',
    className: 'pulse-wp-gradient-fjord',
  },
  {
    id: 'gradient-aurora',
    name: 'Arctic Aurora',
    category: 'gradient',
    subtitle: 'Soft eucalyptus to frost',
    className: 'pulse-wp-gradient-aurora',
  },
  {
    id: 'gradient-dusk',
    name: 'Nordic Dusk',
    category: 'gradient',
    subtitle: 'Twilight violet to deep slate',
    className: 'pulse-wp-gradient-dusk',
  },
  {
    id: 'gradient-amber',
    name: 'Solstice Sand',
    category: 'gradient',
    subtitle: 'Warm parchment to linen',
    className: 'pulse-wp-gradient-amber',
  },
  {
    id: 'gradient-rose',
    name: 'Alpine Blush',
    category: 'gradient',
    subtitle: 'Muted quartz to cool stone',
    className: 'pulse-wp-gradient-rose',
  },
  {
    id: 'gradient-graphite',
    name: 'Monolith Slate',
    category: 'gradient',
    subtitle: 'Silver stone to graphite',
    className: 'pulse-wp-gradient-graphite',
  },
] as const;

const WALLPAPER_ID_SET = new Set<string>(WALLPAPER_PRESETS.map((preset) => preset.id));

export const WALLPAPER_IDS = WALLPAPER_PRESETS.map((preset) => preset.id) as [
  string,
  ...string[],
];

export function isValidWallpaperId(value: unknown): value is string {
  return typeof value === 'string' && WALLPAPER_ID_SET.has(value);
}

export function getWallpaperById(id: string | null | undefined): WallpaperPreset {
  if (id && WALLPAPER_ID_SET.has(id)) {
    return WALLPAPER_PRESETS.find((preset) => preset.id === id) ?? WALLPAPER_PRESETS[0];
  }
  return WALLPAPER_PRESETS[0];
}

export function resolveThreadWallpaper(
  conversationWallpaper: string | null | undefined,
  userDefaultWallpaper: string | null | undefined,
): WallpaperPreset {
  if (conversationWallpaper && isValidWallpaperId(conversationWallpaper)) {
    return getWallpaperById(conversationWallpaper);
  }
  if (userDefaultWallpaper && isValidWallpaperId(userDefaultWallpaper)) {
    return getWallpaperById(userDefaultWallpaper);
  }
  return WALLPAPER_PRESETS[0];
}
