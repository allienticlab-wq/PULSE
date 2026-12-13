import { useEffect, useRef, useState } from 'react';
import {
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorUp,
  Phone,
  PhoneOff,
  RefreshCw,
  Users,
  Video,
  VideoOff,
  Volume2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type { CallSessionDTO, IceServerConfigDTO, UserProfile } from '../shared/types.ts';
import { authFetch } from '../lib/firebase.ts';
import { connectPulseSocket, getPulseSocket } from '../lib/socket.ts';
import {
  formatCallTimer,
  PulseWebRTCManager,
  startSubtleRingtone,
  type NetworkQuality,
  type RemotePeerState,
} from '../lib/webrtc.ts';
import { Avatar } from './Avatar.tsx';

function StreamVideo({
  stream,
  muted,
  mirrored,
  className,
}: {
  stream: MediaStream | null;
  muted?: boolean;
  mirrored?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const tryPlay = () => {
      if (el.srcObject !== stream) {
        el.srcObject = stream;
      }
      if (stream) {
        el.play().catch(() => {});
      }
    };

    tryPlay();

    const onLoadedMetadata = () => {
      el.play().catch(() => {});
    };

    el.addEventListener('loadedmetadata', onLoadedMetadata);
    stream?.addEventListener('addtrack', tryPlay);
    const tracks = stream?.getVideoTracks() ?? [];
    tracks.forEach((t) => t.addEventListener('unmute', tryPlay));

    return () => {
      el.removeEventListener('loadedmetadata', onLoadedMetadata);
      stream?.removeEventListener('addtrack', tryPlay);
      tracks.forEach((t) => t.removeEventListener('unmute', tryPlay));
    };
  }, [stream]);

  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted={muted}
      className={`${className ?? 'w-full h-full object-cover'} ${mirrored ? '-scale-x-100' : ''}`}
    />
  );
}

function StreamAudio({
  stream,
  unlockTick,
  onAutoplayBlocked,
}: {
  stream: MediaStream | null;
  unlockTick: number;
  onAutoplayBlocked?: () => void;
}) {
  const ref = useRef<HTMLAudioElement | null>(null);
  const onBlockedRef = useRef(onAutoplayBlocked);
  onBlockedRef.current = onAutoplayBlocked;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const tryPlay = () => {
      if (el.srcObject !== stream) {
        el.srcObject = stream;
      }
      if (stream && stream.getAudioTracks().length > 0) {
        el.volume = 1;
        el.muted = false;
        el.play().catch(() => {
          onBlockedRef.current?.();
        });
      }
    };

    tryPlay();

    const onAddTrack = (event: MediaStreamTrackEvent) => {
      if (event.track.kind === 'audio') {
        event.track.addEventListener('unmute', tryPlay);
      }
      tryPlay();
    };

    stream?.addEventListener('addtrack', onAddTrack);
    const tracks = stream?.getAudioTracks() ?? [];
    tracks.forEach((t) => t.addEventListener('unmute', tryPlay));

    return () => {
      stream?.removeEventListener('addtrack', onAddTrack);
      tracks.forEach((t) => t.removeEventListener('unmute', tryPlay));
    };
  }, [stream, unlockTick]);

  return <audio ref={ref} autoPlay playsInline className="hidden" />;
}

export function IncomingCallModal({
  call,
  onAccept,
  onDecline,
}: {
  call: CallSessionDTO;
  onAccept: (call: CallSessionDTO, withVideo: boolean) => void;
  onDecline: (call: CallSessionDTO) => void;
}) {
  useEffect(() => {
    const stopRing = startSubtleRingtone();
    return () => stopRing();
  }, [call.id]);

  return (
    <div className="fixed inset-x-4 top-4 sm:inset-x-auto sm:right-5 sm:top-5 z-50 sm:w-[360px] rounded-2xl bg-[#0F172A] text-white border border-slate-700/80 shadow-2xl p-5">
      <div className="flex items-center gap-3.5">
        <Avatar
          name={call.conversationTitle}
          src={call.conversationAvatarUrl ?? call.initiatorAvatarUrl}
          size="md"
          isGroup={call.isGroup}
        />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-indigo-300">
            Incoming {call.isGroup ? 'group ' : ''}
            {call.kind} call
          </p>
          <h3 className="font-display font-semibold text-base truncate">
            {call.conversationTitle}
          </h3>
          {call.isGroup && (
            <p className="text-xs text-slate-400 truncate">Started by {call.initiatorName}</p>
          )}
        </div>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => onDecline(call)}
          className="min-h-[44px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <PhoneOff className="w-4 h-4" />
          <span>Decline</span>
        </button>
        <button
          type="button"
          onClick={() => onAccept(call, call.kind === 'video')}
          className="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          {call.kind === 'video' ? <Video className="w-4 h-4" /> : <Phone className="w-4 h-4" />}
          <span>Accept</span>
        </button>
      </div>
    </div>
  );
}

interface ActiveCallStudioProps {
  call: CallSessionDTO;
  currentUser: UserProfile;
  initialVideo: boolean;
  onEndCall: () => Promise<void>;
}

export function ActiveCallStudio({
  call,
  currentUser,
  initialVideo,
  onEndCall,
}: ActiveCallStudioProps) {
  const [minimized, setMinimized] = useState(false);
  const [muted, setMuted] = useState(false);
  const [videoEnabled, setVideoEnabled] = useState(initialVideo);
  const [screenSharing, setScreenSharing] = useState(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remotePeers, setRemotePeers] = useState<RemotePeerState[]>([]);
  const [networkQuality, setNetworkQuality] = useState<NetworkQuality>('good');
  const [rttMs, setRttMs] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [audioUnlockTick, setAudioUnlockTick] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [ending, setEnding] = useState(false);

  const managerRef = useRef<PulseWebRTCManager | null>(null);
  const initialVideoRef = useRef(initialVideo);

  // Elapsed timer while connected or waiting
  useEffect(() => {
    const baseMs = call.connectedAt
      ? new Date(call.connectedAt).getTime()
      : new Date(call.startedAt).getTime();

    const update = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - baseMs) / 1000)));
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [call.connectedAt, call.startedAt]);

  // Initialize WebRTC Peer Manager with guaranteed live Socket.IO + server ICE (STUN/TURN) config
  useEffect(() => {
    let active = true;

    async function boot() {
      let socket = getPulseSocket();
      if (!socket || !socket.connected) {
        try {
          socket = await connectPulseSocket();
        } catch {
          if (active) setNotice('Signaling connection unavailable — tap Reconnect to retry.');
          return;
        }
      }
      if (!active || !socket) return;

      let iceServers: IceServerConfigDTO[] = [
        { urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] },
      ];
      try {
        const res = await authFetch('/api/calls/ice-config');
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
            iceServers = data.iceServers;
          }
        }
      } catch {
        // Fallback STUN already set
      }

      if (!active || !socket) return;

      const mgr = new PulseWebRTCManager({
        callId: call.id,
        currentUserId: currentUser.id,
        socket,
        iceServers,
        callbacks: {
          onPeersChanged: (peers) => {
            if (active) setRemotePeers(peers);
          },
          onLocalStreamChanged: (stream) => {
            if (active) setLocalStream(stream);
          },
          onScreenShareChanged: (sharing) => {
            if (active) setScreenSharing(sharing);
          },
          onNetworkQualityChanged: (quality, rtt) => {
            if (active) {
              setNetworkQuality(quality);
              setRttMs(rtt);
            }
          },
          onNotice: (msg) => {
            if (active) setNotice(msg);
          },
        },
      });

      managerRef.current = mgr;
      const ready = await mgr.start(initialVideoRef.current);
      if (active) {
        setMuted(!ready.audioReady);
        setVideoEnabled(ready.videoReady);
      }
    }

    boot();

    return () => {
      active = false;
      managerRef.current?.destroy();
      managerRef.current = null;
    };
  }, [call.id, currentUser.id]);

  async function handleToggleMute() {
    const next = !muted;
    const actual = await managerRef.current?.setMuted(next);
    if (typeof actual === 'boolean') {
      setMuted(actual);
    } else {
      setMuted(next);
    }
  }

  async function handleToggleVideo() {
    const next = !videoEnabled;
    const actual = await managerRef.current?.toggleVideo(next);
    if (typeof actual === 'boolean') setVideoEnabled(actual);
  }

  async function handleToggleScreenShare() {
    if (screenSharing) {
      await managerRef.current?.stopScreenShare();
    } else {
      await managerRef.current?.startScreenShare();
    }
  }

  function handleUnlockAudio() {
    setAudioBlocked(false);
    setAudioUnlockTick((v) => v + 1);
  }

  async function handleHangup() {
    if (ending) return;
    setEnding(true);
    managerRef.current?.destroy();
    managerRef.current = null;
    await onEndCall();
  }

  const joinedParticipantCount = Math.max(
    remotePeers.length + 1,
    call.participants.filter((p) => p.status === 'joined').length,
  );
  const screenSharePeer = remotePeers.find((p) => p.screenSharing);
  const hasRemoteVideo = (peer: RemotePeerState) => {
    const videoTracks = peer.stream?.getVideoTracks().filter((t) => t.readyState === 'live') ?? [];
    if (videoTracks.length === 0) return false;
    return peer.videoEnabled || peer.screenSharing || videoTracks.some((t) => !t.muted);
  };

  const networkLabel =
    networkQuality === 'reconnecting'
      ? 'Reconnecting…'
      : networkQuality === 'weak'
        ? `Weak network${rttMs ? ` · ${rttMs}ms` : ''}`
        : networkQuality === 'fair'
          ? `Fair${rttMs ? ` · ${rttMs}ms` : ''}`
          : rttMs !== null
            ? `HD · ${rttMs}ms`
            : call.status === 'active' || remotePeers.length > 0
              ? 'Connected'
              : 'Ringing…';

  // Minimized floating bar (keeps audio/video WebRTC streams live while browsing chats)
  if (minimized) {
    return (
      <>
        {remotePeers.map((peer) => (
          <StreamAudio
            key={peer.userId}
            stream={peer.stream}
            unlockTick={audioUnlockTick}
            onAutoplayBlocked={() => setAudioBlocked(true)}
          />
        ))}
        <div className="fixed bottom-20 lg:bottom-5 right-4 z-50 w-[310px] rounded-2xl bg-[#0F172A] text-white border border-slate-700 shadow-2xl px-4 py-3 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setMinimized(false)}
            className="flex items-center gap-2.5 min-w-0 text-left flex-1 cursor-pointer"
          >
            <Avatar
              name={call.conversationTitle}
              src={call.conversationAvatarUrl}
              size="sm"
              isGroup={call.isGroup}
            />
            <div className="min-w-0">
              <p className="text-xs font-display font-semibold truncate">
                {call.conversationTitle}
              </p>
              <p className="text-[11px] font-mono tabular-nums text-emerald-400">
                {formatCallTimer(elapsedSec)} · {networkLabel}
              </p>
            </div>
          </button>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleToggleMute}
              className={`w-9 h-9 rounded-xl flex items-center justify-center cursor-pointer ${
                muted ? 'bg-rose-500/20 text-rose-300' : 'bg-slate-800 hover:bg-slate-700 text-white'
              }`}
              aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
            >
              {muted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => setMinimized(false)}
              className="w-9 h-9 rounded-xl bg-slate-800 hover:bg-slate-700 text-white flex items-center justify-center cursor-pointer"
              aria-label="Expand call"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleHangup}
              className="w-9 h-9 rounded-xl bg-rose-600 hover:bg-rose-700 text-white flex items-center justify-center cursor-pointer"
              aria-label="End call"
            >
              <PhoneOff className="w-4 h-4" />
            </button>
          </div>
        </div>
      </>
    );
  }

  const totalTiles = remotePeers.length + 1;
  const gridColsClass =
    totalTiles <= 1
      ? 'grid-cols-1 max-w-2xl'
      : totalTiles === 2
        ? 'grid-cols-1 md:grid-cols-2 max-w-5xl'
        : totalTiles <= 4
          ? 'grid-cols-1 sm:grid-cols-2 max-w-5xl'
          : 'grid-cols-2 lg:grid-cols-3 max-w-6xl';

  return (
    <div className="fixed inset-0 z-50 bg-[#090E1A] text-[#F8FAFC] flex flex-col">
      {/* Remote audio playback elements */}
      {remotePeers.map((peer) => (
        <StreamAudio
          key={peer.userId}
          stream={peer.stream}
          unlockTick={audioUnlockTick}
          onAutoplayBlocked={() => setAudioBlocked(true)}
        />
      ))}

      {/* Top Call Bar */}
      <header className="h-16 px-4 sm:px-6 border-b border-slate-800/80 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <Avatar
            name={call.conversationTitle}
            src={call.conversationAvatarUrl}
            size="sm"
            isGroup={call.isGroup}
          />
          <div className="min-w-0">
            <h2 className="font-display font-semibold text-sm sm:text-base truncate">
              {call.conversationTitle}
            </h2>
            <div className="flex items-center gap-2 text-xs text-slate-400 font-mono tabular-nums">
              <span>{formatCallTimer(elapsedSec)}</span>
              <span>·</span>
              <span className="inline-flex items-center gap-1">
                <Users className="w-3.5 h-3.5" />
                {joinedParticipantCount}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div
            className={`px-3 py-1.5 rounded-xl border text-xs font-mono tabular-nums inline-flex items-center gap-1.5 ${
              networkQuality === 'reconnecting' || networkQuality === 'weak'
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                : 'bg-slate-800/80 border-slate-700 text-slate-300'
            }`}
          >
            {networkQuality === 'reconnecting' || networkQuality === 'weak' ? (
              <WifiOff className="w-3.5 h-3.5" />
            ) : (
              <Wifi className="w-3.5 h-3.5 text-emerald-400" />
            )}
            <span className="hidden sm:inline">{networkLabel}</span>
          </div>

          {(networkQuality === 'weak' || networkQuality === 'reconnecting') && (
            <button
              type="button"
              onClick={() => managerRef.current?.triggerIceRestartAll()}
              className="min-h-[38px] px-3 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              title="Force ICE reconnect"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Reconnect</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setMinimized(true)}
            className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-200 flex items-center justify-center cursor-pointer"
            title="Minimize to chat"
            aria-label="Minimize call"
          >
            <Minimize2 className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Audio Autoplay Unlock Banner (iOS Safari / strict Chrome) */}
      {audioBlocked && (
        <button
          type="button"
          onClick={handleUnlockAudio}
          className="w-full px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
        >
          <Volume2 className="w-4 h-4" />
          <span>Browser muted call speaker — tap here to enable call audio</span>
        </button>
      )}

      {/* Active Self Screen Share Banner */}
      {screenSharing && (
        <div className="px-4 py-2 bg-emerald-500/15 border-b border-emerald-500/30 flex items-center justify-center gap-3 text-xs text-emerald-200">
          <span>You are sharing your screen</span>
          <button
            type="button"
            onClick={handleToggleScreenShare}
            className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer"
          >
            Stop sharing
          </button>
        </div>
      )}

      {/* Notice / Reconnection Banner */}
      {(notice || networkQuality === 'reconnecting') && (
        <div className="px-4 py-2 bg-amber-500/15 border-b border-amber-500/30 flex items-center justify-center gap-2 text-center text-xs text-amber-200">
          <span>
            {networkQuality === 'reconnecting'
              ? 'Connection interrupted — reconnecting media…'
              : notice}
          </span>
          {notice && networkQuality !== 'reconnecting' && (
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="p-0.5 rounded hover:bg-amber-500/20 text-amber-200 cursor-pointer"
              aria-label="Dismiss notice"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Main Stage */}
      <main className="flex-1 overflow-y-auto p-4 sm:p-6 flex items-center justify-center">
        {screenSharePeer ? (
          <div className="w-full max-w-6xl h-full flex flex-col lg:flex-row gap-4">
            {/* Screen Share Spotlight */}
            <div className="flex-1 min-h-[300px] rounded-2xl bg-[#111827] border border-slate-800 overflow-hidden relative flex items-center justify-center">
              <StreamVideo
                stream={screenSharePeer.stream}
                muted
                className="w-full h-full object-contain bg-black"
              />
              <div className="absolute bottom-3 left-3 px-3 py-1.5 rounded-xl bg-slate-950/75 text-xs font-medium">
                {screenSharePeer.displayName} is sharing screen
              </div>
            </div>

            {/* Side Participants Strip */}
            <div className="lg:w-64 flex lg:flex-col gap-3 overflow-x-auto lg:overflow-y-auto shrink-0">
              {remotePeers.map((peer) => (
                <div
                  key={peer.userId}
                  className="w-44 lg:w-full h-32 rounded-2xl bg-[#111827] border border-slate-800 overflow-hidden relative flex flex-col items-center justify-center shrink-0"
                >
                  <Avatar name={peer.displayName} src={peer.avatarUrl} size="md" />
                  <p className="mt-2 text-xs font-medium truncate max-w-[90%]">
                    {peer.displayName}
                  </p>
                </div>
              ))}
              <div className="w-44 lg:w-full h-32 rounded-2xl bg-[#111827] border border-slate-800 overflow-hidden relative flex flex-col items-center justify-center shrink-0">
                {videoEnabled && localStream ? (
                  <StreamVideo stream={localStream} muted mirrored />
                ) : (
                  <Avatar name={currentUser.displayName} src={currentUser.avatarUrl} size="md" />
                )}
                <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded-lg bg-slate-950/75 text-[11px]">
                  You
                </span>
              </div>
            </div>
          </div>
        ) : (
          <div className={`w-full mx-auto grid ${gridColsClass} gap-4`}>
            {/* Waiting state when no remote peer has joined yet */}
            {remotePeers.length === 0 && (
              <div className="aspect-video min-h-[260px] rounded-2xl bg-[#111827] border border-slate-800 flex flex-col items-center justify-center p-6 text-center">
                <Avatar
                  name={call.conversationTitle}
                  src={call.conversationAvatarUrl}
                  size="xl"
                  isGroup={call.isGroup}
                />
                <h3 className="mt-4 font-display font-semibold text-lg">
                  {call.conversationTitle}
                </h3>
                <p className="mt-1 text-xs text-slate-400">
                  {call.isGroup
                    ? 'Waiting for group members to join…'
                    : 'Ringing… waiting for answer'}
                </p>
              </div>
            )}

            {/* Remote Peer Tiles */}
            {remotePeers.map((peer) => (
              <div
                key={peer.userId}
                className="aspect-video min-h-[240px] rounded-2xl bg-[#111827] border border-slate-800 overflow-hidden relative flex flex-col items-center justify-center"
              >
                {hasRemoteVideo(peer) ? (
                  <StreamVideo stream={peer.stream} muted />
                ) : (
                  <div className="flex flex-col items-center justify-center p-6">
                    <Avatar name={peer.displayName} src={peer.avatarUrl} size="xl" />
                    <p className="mt-3 font-display font-semibold text-base">{peer.displayName}</p>
                    <p className="mt-0.5 text-xs text-slate-400">
                      {peer.reconnecting ? 'Reconnecting…' : 'Voice connected'}
                    </p>
                  </div>
                )}

                <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2">
                  <span className="px-2.5 py-1 rounded-lg bg-slate-950/75 text-xs font-medium truncate">
                    {peer.displayName}
                  </span>
                  {peer.muted && (
                    <span className="p-1.5 rounded-lg bg-rose-600/85 text-white" title="Muted">
                      <MicOff className="w-3.5 h-3.5" />
                    </span>
                  )}
                </div>
              </div>
            ))}

            {/* Local Self Tile */}
            <div className="aspect-video min-h-[240px] rounded-2xl bg-[#111827] border border-indigo-500/30 overflow-hidden relative flex flex-col items-center justify-center">
              {(videoEnabled || screenSharing) && localStream ? (
                <StreamVideo
                  stream={localStream}
                  muted
                  mirrored={!screenSharing}
                  className={screenSharing ? 'w-full h-full object-contain bg-black' : 'w-full h-full object-cover'}
                />
              ) : (
                <div className="flex flex-col items-center justify-center p-6">
                  <Avatar name={currentUser.displayName} src={currentUser.avatarUrl} size="xl" />
                  <p className="mt-3 font-display font-semibold text-base">
                    {currentUser.displayName} (You)
                  </p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {muted ? 'Microphone muted' : 'Camera off'}
                  </p>
                </div>
              )}

              <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2">
                <span className="px-2.5 py-1 rounded-lg bg-slate-950/75 text-xs font-medium">
                  You {screenSharing ? '· Sharing screen' : ''}
                </span>
                {muted && (
                  <span className="p-1.5 rounded-lg bg-rose-600/85 text-white" title="Muted">
                    <MicOff className="w-3.5 h-3.5" />
                  </span>
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Bottom Control Dock */}
      <footer className="px-4 py-5 border-t border-slate-800/80 flex items-center justify-center gap-3 shrink-0">
        <button
          type="button"
          onClick={handleToggleMute}
          className={`min-h-[48px] min-w-[48px] px-4 rounded-2xl text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
            muted
              ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
              : 'bg-slate-800 hover:bg-slate-700 text-white'
          }`}
          aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
        >
          {muted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
          <span className="hidden sm:inline">{muted ? 'Unmute' : 'Mute'}</span>
        </button>

        <button
          type="button"
          onClick={handleToggleVideo}
          className={`min-h-[48px] min-w-[48px] px-4 rounded-2xl text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
            videoEnabled
              ? 'bg-indigo-600 hover:bg-indigo-700 text-white'
              : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
          }`}
          aria-label={videoEnabled ? 'Turn camera off' : 'Turn camera on'}
        >
          {videoEnabled ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
          <span className="hidden sm:inline">{videoEnabled ? 'Camera on' : 'Camera'}</span>
        </button>

        <button
          type="button"
          onClick={handleToggleScreenShare}
          className={`min-h-[48px] min-w-[48px] px-4 rounded-2xl text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
            screenSharing
              ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
              : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
          }`}
          aria-label={screenSharing ? 'Stop screen sharing' : 'Share screen'}
        >
          {screenSharing ? <MonitorOff className="w-5 h-5" /> : <MonitorUp className="w-5 h-5" />}
          <span className="hidden sm:inline">{screenSharing ? 'Stop share' : 'Share screen'}</span>
        </button>

        <button
          type="button"
          onClick={handleHangup}
          disabled={ending}
          className="min-h-[48px] px-6 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
          aria-label="End call"
        >
          <PhoneOff className="w-5 h-5" />
          <span>{call.isGroup ? 'Leave' : 'End'}</span>
        </button>
      </footer>
    </div>
  );
}
