import type { Socket } from 'socket.io-client';
import type { IceServerConfigDTO } from '../shared/types.ts';

export type NetworkQuality = 'good' | 'fair' | 'weak' | 'reconnecting';

export interface RemotePeerState {
  userId: number;
  displayName: string;
  avatarUrl: string | null;
  stream: MediaStream | null;
  muted: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
  connectionState: RTCPeerConnectionState | 'connecting';
  reconnecting: boolean;
}

interface SignalPayload {
  callId: number;
  fromUserId: number;
  fromDisplayName: string;
  fromAvatarUrl: string | null;
  description: RTCSessionDescriptionInit | null;
  candidate: RTCIceCandidateInit | null;
  iceRestart?: boolean;
}

export interface WebRTCManagerCallbacks {
  onPeersChanged: (peers: RemotePeerState[]) => void;
  onLocalStreamChanged: (stream: MediaStream | null) => void;
  onScreenShareChanged: (sharing: boolean) => void;
  onNetworkQualityChanged: (quality: NetworkQuality, rttMs: number | null) => void;
  onNotice: (message: string) => void;
}

interface InternalPeerEntry {
  pc: RTCPeerConnection;
  state: RemotePeerState;
  makingOffer: boolean;
  ignoreOffer: boolean;
  iceRestartAttempts: number;
  restartTimer: number | null;
}

export function formatCallTimer(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

export class PulseWebRTCManager {
  private readonly callId: number;
  private readonly currentUserId: number;
  private readonly socket: Socket;
  private readonly iceServers: RTCIceServer[];
  private readonly callbacks: WebRTCManagerCallbacks;

  private peers = new Map<number, InternalPeerEntry>();
  private localStream: MediaStream | null = null;
  private screenStream: MediaStream | null = null;
  private cameraVideoTrack: MediaStreamTrack | null = null;
  private muted = false;
  private videoEnabled = false;
  private screenSharing = false;
  private destroyed = false;
  private statsTimer: number | null = null;

  constructor(opts: {
    callId: number;
    currentUserId: number;
    socket: Socket;
    iceServers: IceServerConfigDTO[];
    callbacks: WebRTCManagerCallbacks;
  }) {
    this.callId = opts.callId;
    this.currentUserId = opts.currentUserId;
    this.socket = opts.socket;
    this.iceServers = opts.iceServers as RTCIceServer[];
    this.callbacks = opts.callbacks;
  }

  async start(initialVideo: boolean): Promise<{ audioReady: boolean; videoReady: boolean }> {
    let audioReady = false;
    let videoReady = false;

    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: initialVideo
            ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }
            : false,
        });
        this.localStream = stream;
        audioReady = stream.getAudioTracks().length > 0;
        videoReady = stream.getVideoTracks().length > 0;
        this.cameraVideoTrack = stream.getVideoTracks()[0] ?? null;
      } catch {
        // Fallback to audio-only if camera failed
        if (initialVideo) {
          try {
            const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true });
            this.localStream = audioOnly;
            audioReady = true;
            this.callbacks.onNotice('Camera unavailable — joined with microphone only.');
          } catch {
            this.callbacks.onNotice(
              'Microphone/camera permission unavailable — joined in listen-only mode.',
            );
          }
        } else {
          this.callbacks.onNotice(
            'Microphone unavailable — joined in listen-only mode.',
          );
        }
      }
    } else {
      this.callbacks.onNotice('Media devices are unavailable in this browser.');
    }

    this.muted = !audioReady;
    this.videoEnabled = videoReady;
    this.callbacks.onLocalStreamChanged(this.localStream);

    this.bindSocketListeners();
    this.socket.emit('call:join_room', {
      callId: this.callId,
      muted: this.muted,
      videoEnabled: this.videoEnabled,
      screenSharing: false,
    });

    this.statsTimer = window.setInterval(() => {
      this.pollNetworkStats();
    }, 3500);

    return { audioReady, videoReady };
  }

  private bindSocketListeners() {
    this.socket.on('call:peer_ready', this.handlePeerReady);
    this.socket.on('call:peer_left', this.handlePeerLeft);
    this.socket.on('call:signal', this.handleSignal);
    this.socket.on('call:media_state', this.handleRemoteMediaState);
    this.socket.on('connect', this.handleSocketReconnected);
  }

  private unbindSocketListeners() {
    this.socket.off('call:peer_ready', this.handlePeerReady);
    this.socket.off('call:peer_left', this.handlePeerLeft);
    this.socket.off('call:signal', this.handleSignal);
    this.socket.off('call:media_state', this.handleRemoteMediaState);
    this.socket.off('connect', this.handleSocketReconnected);
  }

  private handleSocketReconnected = () => {
    if (this.destroyed) return;
    this.socket.emit('call:join_room', {
      callId: this.callId,
      muted: this.muted,
      videoEnabled: this.videoEnabled,
      screenSharing: this.screenSharing,
    });
    this.triggerIceRestartAll();
  };

  private handlePeerReady = async (payload: {
    callId: number;
    userId: number;
    displayName: string;
    avatarUrl: string | null;
    muted: boolean;
    videoEnabled: boolean;
    screenSharing: boolean;
  }) => {
    if (this.destroyed || payload.callId !== this.callId || payload.userId === this.currentUserId) {
      return;
    }

    const entry = this.getOrCreatePeer(payload.userId, {
      displayName: payload.displayName,
      avatarUrl: payload.avatarUrl,
      muted: payload.muted,
      videoEnabled: payload.videoEnabled,
      screenSharing: payload.screenSharing,
    });

    // Newly arrived peer announces itself; existing peers initiate an offer
    await this.createAndSendOffer(entry, false);
  };

  private handlePeerLeft = (payload: { callId: number; userId: number }) => {
    if (payload.callId !== this.callId) return;
    this.removePeer(payload.userId);
  };

  private handleRemoteMediaState = (payload: {
    callId: number;
    userId: number;
    muted?: boolean;
    videoEnabled?: boolean;
    screenSharing?: boolean;
  }) => {
    if (payload.callId !== this.callId) return;
    const entry = this.peers.get(payload.userId);
    if (!entry) return;
    if (payload.muted !== undefined) entry.state.muted = payload.muted;
    if (payload.videoEnabled !== undefined) entry.state.videoEnabled = payload.videoEnabled;
    if (payload.screenSharing !== undefined) entry.state.screenSharing = payload.screenSharing;
    this.emitPeers();
  };

  private handleSignal = async (payload: SignalPayload) => {
    if (this.destroyed || payload.callId !== this.callId || payload.fromUserId === this.currentUserId) {
      return;
    }

    const entry = this.getOrCreatePeer(payload.fromUserId, {
      displayName: payload.fromDisplayName,
      avatarUrl: payload.fromAvatarUrl,
      muted: false,
      videoEnabled: false,
      screenSharing: false,
    });

    const pc = entry.pc;
    const polite = this.currentUserId < payload.fromUserId;

    try {
      if (payload.description) {
        const offerCollision =
          payload.description.type === 'offer' &&
          (entry.makingOffer || pc.signalingState !== 'stable');

        entry.ignoreOffer = !polite && offerCollision;
        if (entry.ignoreOffer) return;

        await pc.setRemoteDescription(new RTCSessionDescription(payload.description));
        if (payload.description.type === 'offer') {
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          this.socket.emit('call:signal', {
            callId: this.callId,
            targetUserId: payload.fromUserId,
            description: pc.localDescription,
          });
        }
      } else if (payload.candidate) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
        } catch {
          if (!entry.ignoreOffer) {
            // Ignore late/stale candidate
          }
        }
      }
    } catch {
      // Trigger clean ICE restart if signaling collided during weak network
      if (!this.destroyed) {
        this.scheduleIceRestart(entry);
      }
    }
  };

  private getOrCreatePeer(
    userId: number,
    meta: {
      displayName: string;
      avatarUrl: string | null;
      muted: boolean;
      videoEnabled: boolean;
      screenSharing: boolean;
    },
  ): InternalPeerEntry {
    const existing = this.peers.get(userId);
    if (existing) {
      existing.state.displayName = meta.displayName || existing.state.displayName;
      existing.state.avatarUrl = meta.avatarUrl ?? existing.state.avatarUrl;
      return existing;
    }

    const pc = new RTCPeerConnection({
      iceServers: this.iceServers,
      iceCandidatePoolSize: 4,
    });

    const remoteStream = new MediaStream();
    const entry: InternalPeerEntry = {
      pc,
      state: {
        userId,
        displayName: meta.displayName,
        avatarUrl: meta.avatarUrl,
        stream: remoteStream,
        muted: meta.muted,
        videoEnabled: meta.videoEnabled,
        screenSharing: meta.screenSharing,
        connectionState: 'connecting',
        reconnecting: false,
      },
      makingOffer: false,
      ignoreOffer: false,
      iceRestartAttempts: 0,
      restartTimer: null,
    };

    // Attach local audio/video/screen tracks
    const activeStream = this.getActiveOutboundStream();
    if (activeStream) {
      for (const track of activeStream.getTracks()) {
        pc.addTrack(track, activeStream);
      }
    }

    pc.onicecandidate = (event) => {
      if (event.candidate && !this.destroyed) {
        this.socket.emit('call:signal', {
          callId: this.callId,
          targetUserId: userId,
          candidate: event.candidate.toJSON(),
        });
      }
    };

    pc.ontrack = (event) => {
      const incomingStream = event.streams[0];
      if (incomingStream) {
        entry.state.stream = incomingStream;
      } else {
        remoteStream.addTrack(event.track);
        entry.state.stream = remoteStream;
      }
      if (event.track.kind === 'video') {
        entry.state.videoEnabled = true;
      }
      this.emitPeers();
    };

    pc.oniceconnectionstatechange = () => {
      const iceState = pc.iceConnectionState;
      if (iceState === 'connected' || iceState === 'completed') {
        entry.iceRestartAttempts = 0;
        entry.state.reconnecting = false;
        if (entry.restartTimer) {
          window.clearTimeout(entry.restartTimer);
          entry.restartTimer = null;
        }
        this.emitPeers();
      } else if (iceState === 'disconnected' || iceState === 'failed') {
        entry.state.reconnecting = true;
        this.callbacks.onNetworkQualityChanged('reconnecting', null);
        this.emitPeers();
        this.scheduleIceRestart(entry);
      }
    };

    pc.onconnectionstatechange = () => {
      entry.state.connectionState = pc.connectionState;
      if (pc.connectionState === 'connected') {
        entry.state.reconnecting = false;
      } else if (pc.connectionState === 'failed') {
        entry.state.reconnecting = true;
        this.scheduleIceRestart(entry);
      }
      this.emitPeers();
    };

    this.peers.set(userId, entry);
    this.emitPeers();
    return entry;
  }

  private getActiveOutboundStream(): MediaStream | null {
    if (!this.localStream && !this.screenStream) return null;
    const composed = new MediaStream();
    const audioTrack = this.localStream?.getAudioTracks()[0];
    if (audioTrack) composed.addTrack(audioTrack);
    const videoTrack = this.screenSharing
      ? this.screenStream?.getVideoTracks()[0]
      : this.localStream?.getVideoTracks()[0];
    if (videoTrack) composed.addTrack(videoTrack);
    return composed;
  }

  private async createAndSendOffer(entry: InternalPeerEntry, iceRestart: boolean) {
    if (this.destroyed) return;
    try {
      entry.makingOffer = true;
      const offer = await entry.pc.createOffer({
        iceRestart,
        offerToReceiveAudio: true,
        offerToReceiveVideo: true,
      });
      await entry.pc.setLocalDescription(offer);
      this.socket.emit('call:signal', {
        callId: this.callId,
        targetUserId: entry.state.userId,
        description: entry.pc.localDescription,
        iceRestart,
      });
    } catch {
      // Offer race handled gracefully
    } finally {
      entry.makingOffer = false;
    }
  }

  private scheduleIceRestart(entry: InternalPeerEntry) {
    if (this.destroyed || entry.restartTimer || entry.iceRestartAttempts >= 4) return;
    const delayMs = Math.min(8000, 1200 * 2 ** entry.iceRestartAttempts);
    entry.iceRestartAttempts += 1;
    entry.restartTimer = window.setTimeout(() => {
      entry.restartTimer = null;
      if (
        !this.destroyed &&
        (entry.pc.iceConnectionState === 'disconnected' ||
          entry.pc.iceConnectionState === 'failed')
      ) {
        this.createAndSendOffer(entry, true);
      }
    }, delayMs);
  }

  triggerIceRestartAll() {
    for (const entry of this.peers.values()) {
      entry.iceRestartAttempts = 0;
      entry.state.reconnecting = true;
      this.createAndSendOffer(entry, true);
    }
    this.emitPeers();
  }

  setMuted(nextMuted: boolean) {
    this.muted = nextMuted;
    this.localStream?.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });
    this.socket.emit('call:media_state', {
      callId: this.callId,
      muted: this.muted,
    });
  }

  async toggleVideo(enable: boolean): Promise<boolean> {
    if (this.screenSharing && enable) {
      await this.stopScreenShare();
    }

    if (enable) {
      let track = this.cameraVideoTrack;
      if (!track || track.readyState === 'ended') {
        try {
          const camStream = await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
          });
          track = camStream.getVideoTracks()[0] ?? null;
          this.cameraVideoTrack = track;
          if (track) {
            if (!this.localStream) {
              this.localStream = new MediaStream([track]);
            } else {
              this.localStream.getVideoTracks().forEach((old) => this.localStream?.removeTrack(old));
              this.localStream.addTrack(track);
            }
          }
        } catch {
          this.callbacks.onNotice('Could not access camera.');
          return false;
        }
      }
      if (track) {
        track.enabled = true;
        await this.replaceOrAddVideoTrack(track);
        this.videoEnabled = true;
      }
    } else {
      this.localStream?.getVideoTracks().forEach((t) => {
        t.enabled = false;
      });
      this.videoEnabled = false;
    }

    this.callbacks.onLocalStreamChanged(this.getActiveOutboundStream());
    this.socket.emit('call:media_state', {
      callId: this.callId,
      videoEnabled: this.videoEnabled,
    });
    return this.videoEnabled;
  }

  async startScreenShare(): Promise<boolean> {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      this.callbacks.onNotice('Screen sharing is not supported in this browser.');
      return false;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 24, max: 30 } },
        audio: false,
      });
      const screenTrack = displayStream.getVideoTracks()[0];
      if (!screenTrack) return false;

      this.screenStream = displayStream;
      this.screenSharing = true;

      screenTrack.onended = () => {
        this.stopScreenShare();
      };

      await this.replaceOrAddVideoTrack(screenTrack);
      this.callbacks.onScreenShareChanged(true);
      this.callbacks.onLocalStreamChanged(this.getActiveOutboundStream());
      this.socket.emit('call:media_state', {
        callId: this.callId,
        screenSharing: true,
        videoEnabled: true,
      });
      return true;
    } catch {
      return false;
    }
  }

  async stopScreenShare(): Promise<void> {
    if (!this.screenSharing) return;
    this.screenStream?.getTracks().forEach((t) => t.stop());
    this.screenStream = null;
    this.screenSharing = false;

    const fallbackTrack =
      this.videoEnabled && this.cameraVideoTrack && this.cameraVideoTrack.readyState !== 'ended'
        ? this.cameraVideoTrack
        : null;

    await this.replaceOrAddVideoTrack(fallbackTrack);
    this.callbacks.onScreenShareChanged(false);
    this.callbacks.onLocalStreamChanged(this.getActiveOutboundStream());
    this.socket.emit('call:media_state', {
      callId: this.callId,
      screenSharing: false,
      videoEnabled: this.videoEnabled,
    });
  }

  private async replaceOrAddVideoTrack(track: MediaStreamTrack | null) {
    const outbound = this.getActiveOutboundStream() ?? new MediaStream();
    for (const entry of this.peers.values()) {
      const sender = entry.pc.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) {
        await sender.replaceTrack(track);
      } else if (track) {
        entry.pc.addTrack(track, outbound);
        await this.createAndSendOffer(entry, false);
      }
    }
  }

  private async pollNetworkStats() {
    if (this.destroyed || this.peers.size === 0) return;

    let worstRttMs: number | null = null;
    let anyReconnecting = false;

    for (const entry of this.peers.values()) {
      if (entry.state.reconnecting) {
        anyReconnecting = true;
        continue;
      }
      try {
        const stats = await entry.pc.getStats();
        stats.forEach((report) => {
          if (
            report.type === 'candidate-pair' &&
            report.state === 'succeeded' &&
            typeof report.currentRoundTripTime === 'number'
          ) {
            const ms = Math.round(report.currentRoundTripTime * 1000);
            if (worstRttMs === null || ms > worstRttMs) {
              worstRttMs = ms;
            }
          }
        });
      } catch {
        // Ignore transient stats error
      }
    }

    if (anyReconnecting) {
      this.callbacks.onNetworkQualityChanged('reconnecting', worstRttMs);
    } else if (worstRttMs === null) {
      this.callbacks.onNetworkQualityChanged('good', null);
    } else if (worstRttMs > 420) {
      this.callbacks.onNetworkQualityChanged('weak', worstRttMs);
    } else if (worstRttMs > 200) {
      this.callbacks.onNetworkQualityChanged('fair', worstRttMs);
    } else {
      this.callbacks.onNetworkQualityChanged('good', worstRttMs);
    }
  }

  private removePeer(userId: number) {
    const entry = this.peers.get(userId);
    if (!entry) return;
    if (entry.restartTimer) window.clearTimeout(entry.restartTimer);
    entry.pc.close();
    this.peers.delete(userId);
    this.emitPeers();
  }

  private emitPeers() {
    this.callbacks.onPeersChanged(
      Array.from(this.peers.values()).map((e) => ({ ...e.state })),
    );
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.statsTimer) {
      window.clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    this.unbindSocketListeners();
    this.socket.emit('call:leave_room', { callId: this.callId });
    for (const entry of this.peers.values()) {
      if (entry.restartTimer) window.clearTimeout(entry.restartTimer);
      entry.pc.close();
    }
    this.peers.clear();
    this.localStream?.getTracks().forEach((t) => t.stop());
    this.screenStream?.getTracks().forEach((t) => t.stop());
    this.localStream = null;
    this.screenStream = null;
    this.cameraVideoTrack = null;
  }
}

export function startSubtleRingtone(): () => void {
  if (typeof window === 'undefined' || typeof AudioContext === 'undefined') {
    return () => {};
  }
  let ctx: AudioContext | null = null;
  let timer: number | null = null;

  const playChime = () => {
    try {
      if (!ctx) ctx = new AudioContext();
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, now); // C5
      osc.frequency.setValueAtTime(659.25, now + 0.18); // E5
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.06, now + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.58);
    } catch {
      // Browser autoplay policy may suppress tone until user interaction
    }
  };

  playChime();
  timer = window.setInterval(playChime, 2400);

  return () => {
    if (timer) window.clearInterval(timer);
    ctx?.close().catch(() => {});
  };
}
