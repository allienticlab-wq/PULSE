import React, { useState } from 'react';
import { Download, Smartphone, CheckCircle2, WifiOff, Share2, X, ExternalLink, Monitor } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../lib/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'card';
  androidDownloadUrl?: string;
  androidMinVersion?: string;
  className?: string;
}

function isSafeExternalHttpUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'compact',
  androidDownloadUrl,
  androidMinVersion,
  className = '',
}) => {
  const {
    platform,
    isAndroid,
    isNativeAndroid,
    nativeAppVersion,
    isIOS,
    isInstalled,
    canPromptNative,
    promptInstall,
  } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);
  const [installing, setInstalling] = useState(false);

  const safeAndroidUrl = isSafeExternalHttpUrl(androidDownloadUrl) ? androidDownloadUrl : undefined;

  const handleInstallClick = async () => {
    if (canPromptNative) {
      setInstalling(true);
      try {
        await promptInstall();
      } finally {
        setInstalling(false);
      }
      return;
    }
    setShowGuideModal(true);
  };

  if (variant === 'compact') {
    if (isInstalled) return null;
    if (!canPromptNative && !isIOS && !isAndroid && !safeAndroidUrl) return null;

    return (
      <>
        <button
          type="button"
          onClick={handleInstallClick}
          disabled={installing}
          title={isAndroid ? 'Install Pulse on Android' : 'Install Pulse App'}
          className={`inline-flex items-center gap-1.5 rounded-xl bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 dark:bg-indigo-500/15 dark:text-indigo-300 dark:hover:bg-indigo-500/25 ${className}`}
        >
          {isAndroid ? <Smartphone className="h-3.5 w-3.5" /> : <Download className="h-3.5 w-3.5" />}
          <span>{isAndroid ? 'Android App' : 'Install App'}</span>
        </button>
        {showGuideModal && (
          <InstallGuideModal
            platform={platform}
            safeAndroidUrl={safeAndroidUrl}
            onClose={() => setShowGuideModal(false)}
          />
        )}
      </>
    );
  }

  return (
    <>
      <div
        className={`rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 ${className}`}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-600/10 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
              {isAndroid ? <Smartphone className="h-5 w-5" /> : <Monitor className="h-5 w-5" />}
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Web &amp; Android App
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {isNativeAndroid
                  ? `Running inside the native Pulse Android app${nativeAppVersion ? ` (v${nativeAppVersion})` : ''}.`
                  : isInstalled
                    ? 'Pulse is installed and running in standalone app mode.'
                    : 'Install Pulse on Android, iOS, or desktop for full-screen messaging and faster reconnects.'}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <span className="rounded-md bg-slate-100 px-2 py-0.5 dark:bg-slate-800">
                  Platform:{' '}
                  {isNativeAndroid
                    ? 'Android Native App'
                    : platform === 'android'
                      ? 'Android Web'
                      : platform === 'ios'
                        ? 'iOS'
                        : 'Desktop Web'}
                </span>
                {androidMinVersion && (
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 dark:bg-slate-800">
                    Android v{androidMinVersion}+
                  </span>
                )}
                {isInstalled && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" /> {isNativeAndroid ? 'Native APK' : 'Installed'}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isInstalled && (
              <button
                type="button"
                onClick={handleInstallClick}
                disabled={installing}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60"
              >
                <Download className="h-4 w-4" />
                <span>{canPromptNative ? 'Install Now' : isAndroid ? 'Install on Android' : 'Install Guide'}</span>
              </button>
            )}
            {safeAndroidUrl && (
              <a
                href={safeAndroidUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <Smartphone className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <span>Android APK / Play</span>
                <ExternalLink className="h-3 w-3 opacity-70" />
              </a>
            )}
          </div>
        </div>
      </div>

      {showGuideModal && (
        <InstallGuideModal
          platform={platform}
          safeAndroidUrl={safeAndroidUrl}
          onClose={() => setShowGuideModal(false)}
        />
      )}
    </>
  );
};

const InstallGuideModal: React.FC<{
  platform: 'android' | 'ios' | 'web';
  safeAndroidUrl?: string;
  onClose: () => void;
}> = ({ platform, safeAndroidUrl, onClose }) => {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white">
              <Smartphone className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Install Pulse App
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {platform === 'ios'
                  ? 'Add to your iPhone or iPad Home Screen'
                  : platform === 'android'
                    ? 'Install directly on Android'
                    : 'Install as a standalone desktop or mobile app'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-3 text-sm text-slate-600 dark:text-slate-300">
          {platform === 'ios' ? (
            <ol className="space-y-2.5 rounded-xl bg-slate-50 p-3.5 text-xs leading-relaxed dark:bg-slate-800/70">
              <li className="flex items-start gap-2">
                <span className="font-bold text-indigo-600 dark:text-indigo-400">1.</span>
                <span>
                  Tap the <Share2 className="mx-0.5 inline h-3.5 w-3.5" /> <strong>Share</strong> button in Safari.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="font-bold text-indigo-600 dark:text-indigo-400">2.</span>
                <span>
                  Scroll down and tap <strong>Add to Home Screen</strong>.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="font-bold text-indigo-600 dark:text-indigo-400">3.</span>
                <span>
                  Tap <strong>Add</strong> in the top-right corner to launch Pulse full-screen.
                </span>
              </li>
            </ol>
          ) : platform === 'android' ? (
            <ol className="space-y-2.5 rounded-xl bg-slate-50 p-3.5 text-xs leading-relaxed dark:bg-slate-800/70">
              <li className="flex items-start gap-2">
                <span className="font-bold text-indigo-600 dark:text-indigo-400">1.</span>
                <span>Open Chrome&apos;s menu (three dots in the top-right corner).</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="font-bold text-indigo-600 dark:text-indigo-400">2.</span>
                <span>
                  Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="font-bold text-indigo-600 dark:text-indigo-400">3.</span>
                <span>Pulse will appear in your Android app drawer with full-screen messaging and calls.</span>
              </li>
            </ol>
          ) : (
            <ol className="space-y-2.5 rounded-xl bg-slate-50 p-3.5 text-xs leading-relaxed dark:bg-slate-800/70">
              <li className="flex items-start gap-2">
                <span className="font-bold text-indigo-600 dark:text-indigo-400">1.</span>
                <span>Look for the install icon in your browser&apos;s address bar (Chrome, Edge, or Brave).</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="font-bold text-indigo-600 dark:text-indigo-400">2.</span>
                <span>Click <strong>Install Pulse</strong> to run it in a dedicated app window.</span>
              </li>
            </ol>
          )}

          {safeAndroidUrl && (
            <a
              href={safeAndroidUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-emerald-700"
            >
              <Smartphone className="h-4 w-4" />
              <span>Download Android Package</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
      </div>
    </div>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-xl border border-amber-300/60 bg-amber-950/95 px-4 py-2 text-xs font-semibold text-amber-100 shadow-lg backdrop-blur">
      <WifiOff className="h-3.5 w-3.5 text-amber-400" />
      <span>You are offline — messages will send once your connection returns</span>
    </div>
  );
};
