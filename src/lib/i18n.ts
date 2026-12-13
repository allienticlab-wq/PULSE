import type { PulseLocale } from '../shared/types.ts';

export interface LocaleOption {
  code: PulseLocale;
  label: string;
  nativeName: string;
}

export const PULSE_LOCALES: LocaleOption[] = [
  { code: 'en', label: 'English', nativeName: 'English' },
  { code: 'es', label: 'Spanish', nativeName: 'Español' },
  { code: 'fr', label: 'French', nativeName: 'Français' },
  { code: 'de', label: 'German', nativeName: 'Deutsch' },
  { code: 'ja', label: 'Japanese', nativeName: '日本語' },
];

export type TranslationKey =
  | 'nav.chats'
  | 'nav.updates'
  | 'nav.calls'
  | 'nav.settings'
  | 'updates.title'
  | 'updates.subtitle'
  | 'updates.myStatus'
  | 'updates.addStatus'
  | 'updates.recentUpdates'
  | 'updates.channels'
  | 'updates.discoverChannels'
  | 'updates.createChannel'
  | 'updates.follow'
  | 'updates.following'
  | 'updates.noStories'
  | 'updates.noChannels'
  | 'settings.title'
  | 'settings.language'
  | 'settings.languageHint'
  | 'settings.notifications'
  | 'settings.notificationsHint';

const DICTIONARY: Record<PulseLocale, Record<TranslationKey, string>> = {
  en: {
    'nav.chats': 'Chats',
    'nav.updates': 'Status',
    'nav.calls': 'Calls',
    'nav.settings': 'Settings',
    'updates.title': 'Status & Channels',
    'updates.subtitle': '24-hour stories and one-way broadcast channels',
    'updates.myStatus': 'My status',
    'updates.addStatus': 'New story',
    'updates.recentUpdates': 'Recent updates',
    'updates.channels': 'Channels',
    'updates.discoverChannels': 'Discover channels',
    'updates.createChannel': 'New channel',
    'updates.follow': 'Follow',
    'updates.following': 'Following',
    'updates.noStories': 'Share a 24-hour photo, video, or text update.',
    'updates.noChannels': 'Create a channel or follow public broadcasts.',
    'settings.title': 'Settings',
    'settings.language': 'App language',
    'settings.languageHint': 'Choose the display language for Pulse navigation and menus.',
    'settings.notifications': 'Desktop notifications',
    'settings.notificationsHint': 'Show alerts for incoming calls and broadcasts while this tab is open.',
  },
  es: {
    'nav.chats': 'Chats',
    'nav.updates': 'Estados',
    'nav.calls': 'Llamadas',
    'nav.settings': 'Ajustes',
    'updates.title': 'Estados y Canales',
    'updates.subtitle': 'Historias de 24 horas y canales de difusión',
    'updates.myStatus': 'Mi estado',
    'updates.addStatus': 'Nueva historia',
    'updates.recentUpdates': 'Recientes',
    'updates.channels': 'Canales',
    'updates.discoverChannels': 'Explorar canales',
    'updates.createChannel': 'Nuevo canal',
    'updates.follow': 'Seguir',
    'updates.following': 'Siguiendo',
    'updates.noStories': 'Comparte una foto, video o texto por 24 horas.',
    'updates.noChannels': 'Crea un canal o sigue difusiones públicas.',
    'settings.title': 'Ajustes',
    'settings.language': 'Idioma de la app',
    'settings.languageHint': 'Elige el idioma de navegación y menús de Pulse.',
    'settings.notifications': 'Notificaciones de escritorio',
    'settings.notificationsHint': 'Muestra alertas para llamadas y anuncios en esta pestaña.',
  },
  fr: {
    'nav.chats': 'Discussions',
    'nav.updates': 'Statut',
    'nav.calls': 'Appels',
    'nav.settings': 'Paramètres',
    'updates.title': 'Statut et Chaînes',
    'updates.subtitle': 'Stories de 24 heures et chaînes de diffusion',
    'updates.myStatus': 'Mon statut',
    'updates.addStatus': 'Nouvelle story',
    'updates.recentUpdates': 'Récentes',
    'updates.channels': 'Chaînes',
    'updates.discoverChannels': 'Découvrir',
    'updates.createChannel': 'Nouvelle chaîne',
    'updates.follow': 'Suivre',
    'updates.following': 'Suivi',
    'updates.noStories': 'Partagez une photo, vidéo ou texte pendant 24 h.',
    'updates.noChannels': 'Créez une chaîne ou suivez des diffusions publiques.',
    'settings.title': 'Paramètres',
    'settings.language': 'Langue',
    'settings.languageHint': 'Choisissez la langue des menus et de la navigation Pulse.',
    'settings.notifications': 'Notifications bureau',
    'settings.notificationsHint': 'Affichez des alertes pour les appels et annonces.',
  },
  de: {
    'nav.chats': 'Chats',
    'nav.updates': 'Status',
    'nav.calls': 'Anrufe',
    'nav.settings': 'Einstellungen',
    'updates.title': 'Status & Kanäle',
    'updates.subtitle': '24-Stunden-Storys und Broadcast-Kanäle',
    'updates.myStatus': 'Mein Status',
    'updates.addStatus': 'Neue Story',
    'updates.recentUpdates': 'Neueste',
    'updates.channels': 'Kanäle',
    'updates.discoverChannels': 'Kanäle entdecken',
    'updates.createChannel': 'Neuer Kanal',
    'updates.follow': 'Folgen',
    'updates.following': 'Gefolgt',
    'updates.noStories': 'Teile Fotos, Videos oder Text für 24 Stunden.',
    'updates.noChannels': 'Erstelle einen Kanal oder folge öffentlichen Kanälen.',
    'settings.title': 'Einstellungen',
    'settings.language': 'App-Sprache',
    'settings.languageHint': 'Wähle die Anzeigesprache für Pulse.',
    'settings.notifications': 'Desktop-Benachrichtigungen',
    'settings.notificationsHint': 'Hinweise für eingehende Anrufe und Kanal-Updates.',
  },
  ja: {
    'nav.chats': 'チャット',
    'nav.updates': 'ステータス',
    'nav.calls': '通話',
    'nav.settings': '設定',
    'updates.title': 'ステータスとチャンネル',
    'updates.subtitle': '24時間ストーリーとブロードキャストチャンネル',
    'updates.myStatus': 'マイステータス',
    'updates.addStatus': 'ストーリー作成',
    'updates.recentUpdates': '最近の更新',
    'updates.channels': 'チャンネル',
    'updates.discoverChannels': 'チャンネルを探す',
    'updates.createChannel': 'チャンネル作成',
    'updates.follow': 'フォロー',
    'updates.following': 'フォロー中',
    'updates.noStories': '24時間で消える写真・動画・テキストを共有できます。',
    'updates.noChannels': 'チャンネルを作成するか公開チャンネルをフォローしましょう。',
    'settings.title': '設定',
    'settings.language': '表示言語',
    'settings.languageHint': 'Pulseのナビゲーションとメニューの言語を選択します。',
    'settings.notifications': 'デスクトップ通知',
    'settings.notificationsHint': '着信やチャンネル更新のアラートを表示します。',
  },
};

export function normalizeLocale(raw?: string | null): PulseLocale {
  if (raw === 'es' || raw === 'fr' || raw === 'de' || raw === 'ja') return raw;
  return 'en';
}

export function t(locale: string | null | undefined, key: TranslationKey): string {
  const code = normalizeLocale(locale);
  return DICTIONARY[code][key] ?? DICTIONARY.en[key];
}

export function formatStoryExpiry(expiresAtIso: string): string {
  const diffMs = new Date(expiresAtIso).getTime() - Date.now();
  if (diffMs <= 0) return 'Expired';
  const hours = Math.floor(diffMs / 3_600_000);
  const mins = Math.max(1, Math.floor((diffMs % 3_600_000) / 60_000));
  if (hours >= 1) return `${hours}h left`;
  return `${mins}m left`;
}
