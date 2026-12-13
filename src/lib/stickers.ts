export interface StickerGifItem {
  id: string;
  label: string;
  kind: 'sticker' | 'gif';
  accent: string;
  bg: string;
  caption: string;
  glyph: string;
  motionClass?: string;
}

export const PULSE_STICKERS: StickerGifItem[] = [
  {
    id: 'nordic-wave',
    label: 'Hey there',
    kind: 'sticker',
    accent: '#4F46E5',
    bg: '#EEF2FF',
    caption: 'HEY THERE',
    glyph: '👋',
  },
  {
    id: 'ship-it',
    label: 'Shipped',
    kind: 'sticker',
    accent: '#059669',
    bg: '#ECFDF5',
    caption: 'SHIPPED',
    glyph: '🚀',
  },
  {
    id: 'on-my-way',
    label: 'On my way',
    kind: 'sticker',
    accent: '#0284C7',
    bg: '#F0F9FF',
    caption: 'ON MY WAY',
    glyph: '⚡',
  },
  {
    id: 'coffee-break',
    label: 'Coffee break',
    kind: 'sticker',
    accent: '#B45309',
    bg: '#FFFBEB',
    caption: 'FIKA TIME',
    glyph: '☕',
  },
  {
    id: 'high-five',
    label: 'Nice work',
    kind: 'sticker',
    accent: '#7C3AED',
    bg: '#F5F3FF',
    caption: 'NICE WORK',
    glyph: '🙌',
  },
  {
    id: 'confirmed',
    label: 'Locked in',
    kind: 'sticker',
    accent: '#0F172A',
    bg: '#F1F5F9',
    caption: 'LOCKED IN',
    glyph: '✓',
  },
];

export const PULSE_GIFS: StickerGifItem[] = [
  {
    id: 'gif-celebrate',
    label: 'Celebrate',
    kind: 'gif',
    accent: '#4F46E5',
    bg: 'from-indigo-600 via-violet-600 to-sky-500',
    caption: 'LET’S GO!',
    glyph: '🎉',
    motionClass: 'animate-bounce',
  },
  {
    id: 'gif-applause',
    label: 'Bravo',
    kind: 'gif',
    accent: '#059669',
    bg: 'from-emerald-600 via-teal-600 to-cyan-500',
    caption: 'BRILLIANT',
    glyph: '👏',
    motionClass: 'animate-pulse',
  },
  {
    id: 'gif-thinking',
    label: 'Thinking',
    kind: 'gif',
    accent: '#D97706',
    bg: 'from-slate-800 via-indigo-900 to-slate-900',
    caption: 'PROCESSING…',
    glyph: '🤔',
    motionClass: 'animate-pulse',
  },
  {
    id: 'gif-fire',
    label: 'On fire',
    kind: 'gif',
    accent: '#E11D48',
    bg: 'from-rose-600 via-orange-500 to-amber-500',
    caption: 'ON FIRE',
    glyph: '🔥',
    motionClass: 'animate-bounce',
  },
];

export function findStickerOrGif(itemId: string): StickerGifItem | undefined {
  return [...PULSE_STICKERS, ...PULSE_GIFS].find((item) => item.id === itemId);
}
