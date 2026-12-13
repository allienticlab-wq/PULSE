import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface PulseAndroidNativeBridge {
  getPlatform: () => string;
  getAppVersion: () => string;
  getPackageName: () => string;
  hapticTap: () => void;
  shareText: (title: string, text: string) => void;
}

declare global {
  interface Window {
    PulseAndroid?: PulseAndroidNativeBridge;
  }
}

export type ClientPlatform = 'android' | 'ios' | 'web';

export function isRunningInNativeAndroid(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.PulseAndroid && typeof window.PulseAndroid.getPlatform === 'function') {
    return true;
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  return /PulseAndroid\//i.test(ua);
}

export function getNativeAndroidVersion(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    if (window.PulseAndroid && typeof window.PulseAndroid.getAppVersion === 'function') {
      return window.PulseAndroid.getAppVersion() || null;
    }
  } catch {
    // Fallback to User-Agent parsing
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const match = ua.match(/PulseAndroid\/([0-9]+(?:\.[0-9]+)*)/i);
  return match?.[1] ?? null;
}

export function triggerNativeHaptic(): void {
  try {
    if (typeof window !== 'undefined' && window.PulseAndroid?.hapticTap) {
      window.PulseAndroid.hapticTap();
    }
  } catch {
    // Ignore unsupported environments
  }
}

export async function shareViaNativeOrWeb(title: string, text: string): Promise<boolean> {
  try {
    if (typeof window !== 'undefined' && window.PulseAndroid?.shareText) {
      window.PulseAndroid.shareText(title, text);
      return true;
    }
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      await navigator.share({ title, text });
      return true;
    }
  } catch {
    // Ignore user cancellation
  }
  return false;
}

export function detectClientPlatform(): ClientPlatform {
  if (isRunningInNativeAndroid()) return 'android';
  if (typeof navigator === 'undefined') return 'web';
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return 'android';
  if (/iPad|iPhone|iPod/.test(ua) && !(window as unknown as { MSStream?: unknown }).MSStream) {
    return 'ios';
  }
  return 'web';
}

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return isOnline;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isNativeAndroid] = useState<boolean>(() => isRunningInNativeAndroid());
  const [nativeAppVersion] = useState<string | null>(() => getNativeAndroidVersion());
  const [isInstalled, setIsInstalled] = useState<boolean>(() => isRunningInNativeAndroid());
  const [platform] = useState<ClientPlatform>(() => detectClientPlatform());

  useEffect(() => {
    const standalone =
      isRunningInNativeAndroid() ||
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(standalone);

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  const promptInstall = useCallback(async (): Promise<boolean> => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  }, [deferredPrompt]);

  const isIOS = platform === 'ios';
  const isAndroid = platform === 'android';
  const canPromptNative = !isInstalled && deferredPrompt !== null;

  return {
    platform,
    isAndroid,
    isNativeAndroid,
    nativeAppVersion,
    isIOS,
    isInstalled,
    canPromptNative,
    canInstall: !isInstalled && (deferredPrompt !== null || isIOS || isAndroid),
    promptInstall,
  };
}
