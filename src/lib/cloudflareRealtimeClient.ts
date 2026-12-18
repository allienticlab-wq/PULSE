import 'webrtc-adapter';
import type { Socket } from 'socket.io-client';
import type { IceServerConfigDTO } from '../shared/types.ts';
import { authFetch } from './firebase.ts';
import {
  enhanceSdpForResilience,
  type NetworkQuality,
  type RemotePeerState,
  type WebRTCManagerCallbacks,
} from './webrtc.ts';

export interface PublishedSfuTrackInfo {
  trackName: string;
  kind: 'audio' | 'video';
}

export interface RemoteSfuPeerAnnouncement {
  userId: number;
  displayName: string;
  avatarUrl: string | null;
  sessionId: string;
  tracks: PublishedSfuTrackInfo[];
  muted: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
}

interface RemotePeerEntry {
  state: RemotePeerState;
  sessionId: string;
  tracks: MediaStreamTrack[];
  remoteCombinedStream: MediaStream;
  remoteAudioStream: MediaStream;
  remoteVideoStream: MediaStream;
  subscribedMids: Set<string>;
  explicitVideoOff: boolean;
}

const VOICE_AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  channelCount: { ideal: 1 },
  sampleRate: { ideal: 48000 },
};

const SFU_VIDEO_CONSTRAINTS: MediaTrackConstraints = {
  width: { ideal: 640, max: 1280 },
  height: { ideal: 360, max: 720 },
  frameRate: { ideal: 20, max: 30 },
  facingMode: 'user',
};

export interface CloudflareRealtimeCallbacks extends WebRTCManagerCallbacks {
  onSfuFailed?: (reason: string) => void;
}

export class CloudflareRealtimeCallManager {
  private readonly callId: number;
  private readonly currentUserId: number;
  private readonly socket: Socket;
  private iceServers: RTCIceServer[];
  private readonly callbacks: CloudflareRealtimeCallbacks;

  private pc: RTCPeerConnection | null = null;
  private sessionId: string | null = null;
  private localStream: MediaStream | null = null;
  private screenStream: MediaStream | null = null;
  private cameraVideoTrack: MediaStreamTrack | null = null;
  private audioTransceiver: RTCRtpTransceiver | null = null;
  private videoTransceiver: RTCRtpTransceiver | null = null;
  private publishedTracks: PublishedSfuTrackInfo[] = [];

  private peers = new Map<number, RemotePeerEntry>();
  private midToPeer = new Map<string, { userId: number; kind: 'audio' | 'video'; trackName: string }>();
  private subscribedKeys = new Set<string>();
  private pendingAnnouncements: Array<RemoteSfuPeerAnnouncement & { callId: number }> = [];
  private opQueue: Promise<void> = Promise.resolve();

  private muted = false;
  private videoEnabled = false;
  private screenSharing = false;
  private destroyed = false;
  private statsTimer: number | null = null;
  private disconnectGraceTimer: number | null = null;
  private recoveringSession = false;
  private sfuRecoveryAttempts = 0;
  private trackNonce = 0;

  constructor(opts: {
    callId: number;
    currentUserId: number;
    socket: Socket;
    iceServers: IceServerConfigDTO[];
    callbacks: CloudflareRealtimeCallbacks;
  }) {
    this.callId = opts.callId;
    this.currentUserId = opts.currentUserId;
    this.socket = opts.socket;
    this.iceServers = opts.iceServers as RTCIceServer[];
    this.callbacks = opts.callbacks;
  }

  private enqueueOp<T>(op: () => Promise<T>): Promise<T> {
    const run = this.opQueue
      .catch(() => {})
      .then(async () => {
        if (this.destroyed) throw new Error('Destroyed');
        return op();
      });
    this.opQueue = run.then(
      () => {},
      () => {},
    );
    return run;
  }

  private nextTrackName(kind: 'audio' | 'video'): string {
    this.trackNonce += 1;
    return `u${this.currentUserId}-${kind}-${Date.now().toString(36)}-${this.trackNonce}`;
  }

  private async apiRequest<T>(path: string, method: 'POST' | 'PUT', body?: unknown): Promise<T> {
    const res = await authFetch(path, {
      method,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new Error(typeof data.error === 'string' ? data.error : `Cloudflare Realtime error (${res.status})`);
    }
    return data as T;
  }

  private hasTurnServer(): boolean {
    return this.iceServers.some((srv) => {
      const urls = Array.isArray(srv.urls) ? srv.urls : [srv.urls];
      return urls.some((u) => /^turns?:/i.test(u));
    });
  }

  /**
   * Smart ICE gathering for single-SDP Cloudflare Realtime SFU exchanges:
   * resolves immediately on 'complete', or once a TURN 'relay' candidate (when TURN
   * is configured) or STUN 'srflx' candidate has settled (+220ms for sibling candidates),
   * bounded by maxTimeoutMs so NAT/TURN calls never send host-only SDPs.
   */
  private async waitForIceGathering(pc: RTCPeerConnection, maxTimeoutMs = 2500): Promise<void> {
    if (pc.iceGatheringState === 'complete') return;
    const expectRelay = this.hasTurnServer();

    await new Promise<void>((resolve) => {
      let done = false;
      let settleTimer: number | null = null;
      let seenSrflx = false;

      const finish = () => {
        if (done) return;
        done = true;
        window.clearTimeout(maxTimer);
        if (settleTimer !== null) window.clearTimeout(settleTimer);
        pc.removeEventListener('icegatheringstatechange', onState);
        pc.removeEventListener('icecandidate', onCandidate);
        resolve();
      };

      const scheduleSettle = (ms: number) => {
        if (settleTimer !== null) window.clearTimeout(settleTimer);
        settleTimer = window.setTimeout(finish, ms);
      };

      const onState = () => {
        if (pc.iceGatheringState === 'complete') finish();
      };

      const onCandidate = (event: RTCPeerConnectionIceEvent) => {
        const candStr = event.candidate?.candidate;
        if (!candStr) {
          finish();
          return;
        }
        if (candStr.includes(' typ relay')) {
          scheduleSettle(220);
        } else if (candStr.includes(' typ srflx')) {
          seenSrflx = true;
          if (!expectRelay) {
            scheduleSettle(220);
          } else if (settleTimer === null) {
            // Give relay candidates up to 900ms after srflx appears
            scheduleSettle(900);
          }
        } else if (candStr.includes(' typ host') && !expectRelay && !seenSrflx && settleTimer === null) {
          scheduleSettle(800);
        }
      };

      const maxTimer = window.setTimeout(finish, maxTimeoutMs);
      pc.addEventListener('icegatheringstatechange', onState);
      pc.addEventListener('icecandidate', onCandidate);
    });
  }

  private applyContentHints(stream: MediaStream, isScreen = false) {
    for (const track of stream.getTracks()) {
      try {
        if ('contentHint' in track) {
          track.contentHint = track.kind === 'audio' ? 'speech' : isScreen ? 'detail' : 'motion';
        }
      } catch {
        // Ignore unsupported contentHint
      }
    }
  }

  private getActiveOutboundStream(): MediaStream | null {
    if (!this.localStream && !this.screenStream) return null;
    const composed = new MediaStream();
    const audioTrack = this.localStream?.getAudioTracks().find((t) => t.readyState !== 'ended');
    if (audioTrack) composed.addTrack(audioTrack);
    const videoTrack = this.screenSharing
      ? this.screenStream?.getVideoTracks().find((t) => t.readyState !== 'ended')
      : this.localStream?.getVideoTracks().find((t) => t.readyState !== 'ended');
    if (videoTrack) composed.addTrack(videoTrack);
    return composed;
  }

  private async acquireAudioStream(): Promise<MediaStream> {
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: VOICE_AUDIO_CONSTRAINTS });
    } catch {
      return await navigator.mediaDevices.getUserMedia({ audio: true });
    }
  }

  private async acquireCameraStream(): Promise<MediaStream> {
    try {
      return await navigator.mediaDevices.getUserMedia({ video: SFU_VIDEO_CONSTRAINTS });
    } catch {
      return await navigator.mediaDevices.getUserMedia({ video: true });
    }
  }

  async start(initialVideo: boolean): Promise<{ audioReady: boolean; videoReady: boolean }> {
    let audioReady = false;
    let videoReady = false;

    this.bindSocketListeners();

    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.mediaDevices?.getUserMedia === 'function'
    ) {
      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: VOICE_AUDIO_CONSTRAINTS,
            video: initialVideo ? SFU_VIDEO_CONSTRAINTS : false,
          });
        } catch (firstErr) {
          const errName = firstErr instanceof Error ? firstErr.name : '';
          if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
            throw firstErr;
          }
          if (errName === 'NotReadableError' || errName === 'TrackStartError') {
            await new Promise((r) => window.setTimeout(r, 280));
          }
          stream = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: initialVideo,
          });
        }
        this.localStream = stream;
        audioReady = stream.getAudioTracks().length > 0;
        videoReady = stream.getVideoTracks().length > 0;
        this.cameraVideoTrack = stream.getVideoTracks()[0] ?? null;
        this.applyContentHints(stream);
      } catch {
        if (initialVideo) {
          try {
            const audioOnly = await this.acquireAudioStream();
            this.localStream = audioOnly;
            audioReady = audioOnly.getAudioTracks().length > 0;
            this.applyContentHints(audioOnly);
            this.callbacks.onNotice('Camera unavailable — joined with microphone only.');
          } catch {
            this.callbacks.onNotice('Could not access camera/microphone — joined in listen-only mode.');
          }
        } else {
          this.callbacks.onNotice('Could not access microphone — joined in listen-only mode.');
        }
      }
    }

    if (this.destroyed) {
      this.cleanupMedia();
      return { audioReady: false, videoReady: false };
    }

    this.muted = !audioReady;
    this.videoEnabled = videoReady;
    this.callbacks.onLocalStreamChanged(this.getActiveOutboundStream());

    try {
      await this.initSfuConnection();
      this.flushPendingAnnouncements();
      this.emitJoinAndPublish();
      this.statsTimer = window.setInterval(() => {
        void this.pollStats();
      }, 2500);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Cloudflare Realtime SFU unavailable';
      this.callbacks.onSfuFailed?.(msg);
    }

    return { audioReady, videoReady };
  }

  private clearDisconnectGraceTimer() {
    if (this.disconnectGraceTimer !== null) {
      window.clearTimeout(this.disconnectGraceTimer);
      this.disconnectGraceTimer = null;
    }
  }

  private async initSfuConnection(): Promise<void> {
    if (this.destroyed) return;

    this.clearDisconnectGraceTimer();
    const prevPc = this.pc;
    if (prevPc) {
      prevPc.oniceconnectionstatechange = null;
      prevPc.onconnectionstatechange = null;
      prevPc.ontrack = null;
      prevPc.close();
    }

    this.pc = null;
    this.sessionId = null;
    this.audioTransceiver = null;
    this.videoTransceiver = null;
    this.publishedTracks = [];
    this.midToPeer.clear();
    this.subscribedKeys.clear();
    for (const entry of this.peers.values()) {
      entry.subscribedMids.clear();
      entry.state.reconnecting = false;
    }

    const pc = new RTCPeerConnection({
      iceServers: this.iceServers,
      iceCandidatePoolSize: 8,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
    });
    this.pc = pc;

    pc.ontrack = (event) => {
      if (this.pc !== pc) return;
      const mid = event.transceiver?.mid;
      if (!mid) return;
      const mapping = this.midToPeer.get(mid);
      if (!mapping) return;
      this.attachIncomingTrackToPeer(mapping.userId, event.track, event.receiver);
    };

    pc.oniceconnectionstatechange = () => {
      if (this.pc !== pc || this.destroyed) return;
      const state = pc.iceConnectionState;
      if (state === 'connected' || state === 'completed') {
        this.clearDisconnectGraceTimer();
        this.sfuRecoveryAttempts = 0;
        for (const entry of this.peers.values()) {
          entry.state.iceConnectionState = state;
          entry.state.connectionState = 'connected';
          entry.state.reconnecting = false;
        }
        this.callbacks.onNetworkQualityChanged('good', null);
        this.emitPeers();
      } else if (state === 'disconnected') {
        for (const entry of this.peers.values()) {
          entry.state.iceConnectionState = state;
        }
        if (this.disconnectGraceTimer === null) {
          this.disconnectGraceTimer = window.setTimeout(() => {
            this.disconnectGraceTimer = null;
            if (
              !this.destroyed &&
              this.pc === pc &&
              (pc.iceConnectionState === 'disconnected' || pc.iceConnectionState === 'failed')
            ) {
              for (const entry of this.peers.values()) {
                entry.state.reconnecting = true;
              }
              this.callbacks.onNetworkQualityChanged('reconnecting', null);
              this.emitPeers();
              void this.recoverSfuSession();
            }
          }, 2500);
        }
        this.emitPeers();
      } else if (state === 'failed') {
        this.clearDisconnectGraceTimer();
        for (const entry of this.peers.values()) {
          entry.state.iceConnectionState = state;
          entry.state.reconnecting = true;
        }
        this.callbacks.onNetworkQualityChanged('reconnecting', null);
        this.emitPeers();
        void this.recoverSfuSession();
      } else {
        for (const entry of this.peers.values()) {
          entry.state.iceConnectionState = state;
        }
        this.emitPeers();
      }
    };

    pc.onconnectionstatechange = () => {
      if (this.pc !== pc || this.destroyed) return;
      const state = pc.connectionState;
      for (const entry of this.peers.values()) {
        entry.state.connectionState = state;
        if (state === 'connected') {
          entry.state.reconnecting = false;
        }
      }
      if (state === 'failed') {
        this.callbacks.onNetworkQualityChanged('reconnecting', null);
        void this.recoverSfuSession();
      }
      this.emitPeers();
    };

    // 1. Create Cloudflare Realtime SFU session on server
    const sessionResp = await this.apiRequest<{ sessionId: string }>(
      `/api/calls/${this.callId}/cf-realtime/sessions`,
      'POST',
    );
    if (this.destroyed || this.pc !== pc) return;
    this.sessionId = sessionResp.sessionId;

    // 2. Publish any active local tracks right away
    const audioTrack = this.localStream?.getAudioTracks().find((t) => t.readyState !== 'ended') ?? null;
    const videoTrack = this.screenSharing
      ? (this.screenStream?.getVideoTracks().find((t) => t.readyState !== 'ended') ?? null)
      : this.videoEnabled
        ? (this.localStream?.getVideoTracks().find((t) => t.readyState !== 'ended') ?? null)
        : null;
    if (audioTrack || videoTrack) {
      await this.publishLocalTracks(audioTrack, videoTrack);
    }
  }

  private async publishLocalTracks(
    audioTrack: MediaStreamTrack | null,
    videoTrack: MediaStreamTrack | null,
  ): Promise<void> {
    await this.enqueueOp(async () => {
      const pc = this.pc;
      const sessionId = this.sessionId;
      if (!pc || !sessionId) return;

      const outbound = this.getActiveOutboundStream() ?? new MediaStream();
      const tracksToPublish: Array<{
        transceiver: RTCRtpTransceiver;
        kind: 'audio' | 'video';
        trackName: string;
      }> = [];

      if (audioTrack && !this.audioTransceiver) {
        const tx = pc.addTransceiver(audioTrack, {
          direction: 'sendonly',
          streams: [outbound],
        });
        this.audioTransceiver = tx;
        tracksToPublish.push({
          transceiver: tx,
          kind: 'audio',
          trackName: this.nextTrackName('audio'),
        });
      }

      if (videoTrack && !this.videoTransceiver) {
        const tx = pc.addTransceiver(videoTrack, {
          direction: 'sendonly',
          streams: [outbound],
        });
        this.videoTransceiver = tx;
        tracksToPublish.push({
          transceiver: tx,
          kind: 'video',
          trackName: this.nextTrackName('video'),
        });
      }

      if (tracksToPublish.length === 0) return;

      const rawOffer = await pc.createOffer();
      const tunedOffer: RTCSessionDescriptionInit = {
        type: rawOffer.type,
        sdp: rawOffer.sdp
          ? enhanceSdpForResilience(rawOffer.sdp, { opusMaxBitrateBps: 40_000 })
          : rawOffer.sdp,
      };
      try {
        await pc.setLocalDescription(tunedOffer);
      } catch {
        await pc.setLocalDescription(rawOffer);
      }

      await this.waitForIceGathering(pc, 2500);
      if (!pc.localDescription?.sdp) return;

      const payloadTracks = tracksToPublish
        .map((item) => ({
          location: 'local' as const,
          mid: item.transceiver.mid ?? undefined,
          trackName: item.trackName,
        }))
        .filter((t) => Boolean(t.mid));

      if (payloadTracks.length === 0) return;

      const resp = await this.apiRequest<{
        sessionDescription?: { type: 'answer' | 'offer'; sdp: string };
        tracks?: Array<{ mid?: string; trackName?: string; errorCode?: string }>;
      }>(`/api/calls/${this.callId}/cf-realtime/sessions/${encodeURIComponent(sessionId)}/tracks/new`, 'POST', {
        sessionDescription: {
          type: 'offer',
          sdp: pc.localDescription.sdp,
        },
        tracks: payloadTracks,
      });

      if (resp.sessionDescription) {
        await pc.setRemoteDescription(new RTCSessionDescription(resp.sessionDescription));
      }

      const rejectedNames = new Set(
        (resp.tracks ?? [])
          .filter((t) => Boolean(t.errorCode) && typeof t.trackName === 'string')
          .map((t) => t.trackName as string),
      );

      for (const item of tracksToPublish) {
        if (rejectedNames.has(item.trackName)) continue;
        if (!this.publishedTracks.some((p) => p.trackName === item.trackName)) {
          this.publishedTracks.push({ trackName: item.trackName, kind: item.kind });
        }
      }

      // Apply voice-first bitrate bounds on published senders
      this.tuneLocalSenders();
    });
  }

  private tuneLocalSenders() {
    if (this.audioTransceiver?.sender) {
      try {
        const params = this.audioTransceiver.sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
        params.encodings[0].maxBitrate = 48_000;
        params.encodings[0].priority = 'high';
        void this.audioTransceiver.sender.setParameters(params).catch(() => {});
      } catch {
        // Ignore unsupported sender parameter tuning
      }
    }
    if (this.videoTransceiver?.sender) {
      try {
        const params = this.videoTransceiver.sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
        params.encodings[0].maxBitrate = this.screenSharing ? 1_200_000 : 750_000;
        params.encodings[0].maxFramerate = this.screenSharing ? 20 : 24;
        void this.videoTransceiver.sender.setParameters(params).catch(() => {});
      } catch {
        // Ignore unsupported sender parameter tuning
      }
    }
  }

  private bindSocketListeners() {
    this.socket.on('call:sfu_peer_tracks', this.handleRemotePeerTracks);
    this.socket.on('call:sfu_peer_left', this.handleRemotePeerLeft);
    this.socket.on('call:media_state', this.handleRemoteMediaState);
    this.socket.on('connect', this.handleSocketReconnected);
  }

  private unbindSocketListeners() {
    this.socket.off('call:sfu_peer_tracks', this.handleRemotePeerTracks);
    this.socket.off('call:sfu_peer_left', this.handleRemotePeerLeft);
    this.socket.off('call:media_state', this.handleRemoteMediaState);
    this.socket.off('connect', this.handleSocketReconnected);
  }

  private handleSocketReconnected = () => {
    if (this.destroyed || !this.sessionId) return;
    this.emitJoinAndPublish();
  };

  private emitJoinAndPublish() {
    if (this.destroyed || !this.sessionId) return;
    this.socket.emit(
      'call:sfu_join',
      {
        callId: this.callId,
        sessionId: this.sessionId,
        tracks: this.publishedTracks,
        muted: this.muted,
        videoEnabled: this.videoEnabled,
        screenSharing: this.screenSharing,
      },
      (ack?: { ok?: boolean; peers?: RemoteSfuPeerAnnouncement[]; error?: string }) => {
        if (this.destroyed) return;
        if (ack?.ok && Array.isArray(ack.peers)) {
          for (const peer of ack.peers) {
            this.handleRemotePeerTracks({ ...peer, callId: this.callId });
          }
        }
      },
    );
  }

  private emitPublishedUpdate() {
    if (this.destroyed || !this.sessionId) return;
    this.socket.emit('call:sfu_publish', {
      callId: this.callId,
      sessionId: this.sessionId,
      tracks: this.publishedTracks,
      muted: this.muted,
      videoEnabled: this.videoEnabled,
      screenSharing: this.screenSharing,
    });
  }

  private getOrCreateRemotePeer(announcement: RemoteSfuPeerAnnouncement): RemotePeerEntry {
    const existing = this.peers.get(announcement.userId);
    if (existing) {
      existing.sessionId = announcement.sessionId;
      existing.state.displayName = announcement.displayName || existing.state.displayName;
      existing.state.avatarUrl = announcement.avatarUrl ?? existing.state.avatarUrl;
      existing.state.muted = announcement.muted;
      existing.state.videoEnabled = announcement.videoEnabled;
      existing.state.screenSharing = announcement.screenSharing;
      existing.explicitVideoOff = !announcement.videoEnabled && !announcement.screenSharing;
      this.emitPeers();
      return existing;
    }

    const entry: RemotePeerEntry = {
      sessionId: announcement.sessionId,
      state: {
        userId: announcement.userId,
        displayName: announcement.displayName,
        avatarUrl: announcement.avatarUrl,
        stream: null,
        audioStream: null,
        videoStream: null,
        streamVersion: 0,
        muted: announcement.muted,
        videoEnabled: announcement.videoEnabled,
        screenSharing: announcement.screenSharing,
        connectionState: this.pc?.connectionState ?? 'connecting',
        iceConnectionState: this.pc?.iceConnectionState ?? 'new',
        reconnecting: false,
      },
      tracks: [],
      remoteCombinedStream: new MediaStream(),
      remoteAudioStream: new MediaStream(),
      remoteVideoStream: new MediaStream(),
      subscribedMids: new Set(),
      explicitVideoOff: !announcement.videoEnabled && !announcement.screenSharing,
    };

    this.peers.set(announcement.userId, entry);
    this.emitPeers();
    return entry;
  }

  private flushPendingAnnouncements() {
    if (this.pendingAnnouncements.length === 0 || !this.sessionId) return;
    const queued = this.pendingAnnouncements.splice(0, this.pendingAnnouncements.length);
    for (const item of queued) {
      this.handleRemotePeerTracks(item);
    }
  }

  private handleRemotePeerTracks = (payload: RemoteSfuPeerAnnouncement & { callId: number }) => {
    if (
      this.destroyed ||
      payload.callId !== this.callId ||
      payload.userId === this.currentUserId ||
      !payload.sessionId
    ) {
      return;
    }

    const entry = this.getOrCreateRemotePeer(payload);

    // If Cloudflare session is still initializing, buffer announcement until sessionId exists
    if (!this.pc || !this.sessionId) {
      this.pendingAnnouncements.push(payload);
      return;
    }

    const pendingTracks = (payload.tracks ?? []).filter(
      (t) => !this.subscribedKeys.has(`${payload.sessionId}:${t.trackName}`),
    );
    if (pendingTracks.length === 0) return;

    void this.subscribeToPeerTracks(entry, payload.sessionId, pendingTracks);
  };

  private async subscribeToPeerTracks(
    entry: RemotePeerEntry,
    remoteSessionId: string,
    tracks: PublishedSfuTrackInfo[],
    attempt = 0,
  ): Promise<void> {
    let retryTracks: PublishedSfuTrackInfo[] = [];
    try {
      await this.enqueueOp(async () => {
        const pc = this.pc;
        const mySessionId = this.sessionId;
        if (!pc || !mySessionId || this.destroyed) {
          retryTracks = tracks;
          return;
        }

        const freshTracks = tracks.filter(
          (t) => !this.subscribedKeys.has(`${remoteSessionId}:${t.trackName}`),
        );
        if (freshTracks.length === 0) return;

        const resp = await this.apiRequest<{
          requiresImmediateRenegotiation?: boolean;
          sessionDescription?: { type: 'offer' | 'answer'; sdp: string };
          tracks?: Array<{ mid?: string; trackName?: string; sessionId?: string; errorCode?: string }>;
        }>(
          `/api/calls/${this.callId}/cf-realtime/sessions/${encodeURIComponent(mySessionId)}/tracks/new`,
          'POST',
          {
            tracks: freshTracks.map((t) => ({
              location: 'remote',
              sessionId: remoteSessionId,
              trackName: t.trackName,
            })),
          },
        );

        const kindByTrackName = new Map(freshTracks.map((t) => [t.trackName, t.kind]));
        const mappedMids: string[] = [];
        const succeededNames = new Set<string>();

        for (const returned of resp.tracks ?? []) {
          if (returned.errorCode || !returned.mid || !returned.trackName) continue;
          const kind = kindByTrackName.get(returned.trackName) ?? 'audio';
          this.midToPeer.set(returned.mid, {
            userId: entry.state.userId,
            kind,
            trackName: returned.trackName,
          });
          entry.subscribedMids.add(returned.mid);
          this.subscribedKeys.add(`${remoteSessionId}:${returned.trackName}`);
          succeededNames.add(returned.trackName);
          mappedMids.push(returned.mid);
        }

        retryTracks = freshTracks.filter((t) => !succeededNames.has(t.trackName));

        if (resp.requiresImmediateRenegotiation && resp.sessionDescription) {
          await pc.setRemoteDescription(new RTCSessionDescription(resp.sessionDescription));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          if (pc.iceConnectionState === 'new') {
            await this.waitForIceGathering(pc, 2200);
          }
          if (pc.localDescription?.sdp) {
            await this.apiRequest(
              `/api/calls/${this.callId}/cf-realtime/sessions/${encodeURIComponent(mySessionId)}/renegotiate`,
              'PUT',
              {
                sessionDescription: {
                  type: 'answer',
                  sdp: pc.localDescription.sdp,
                },
              },
            );
          }
        }

        // Sync any receiver tracks whose transceivers matched our newly subscribed mids
        for (const tx of pc.getTransceivers()) {
          if (tx.mid && mappedMids.includes(tx.mid) && tx.receiver.track) {
            this.attachIncomingTrackToPeer(entry.state.userId, tx.receiver.track, tx.receiver);
          }
        }
      });
    } catch (err) {
      console.warn('Cloudflare SFU subscribe error:', err);
      retryTracks = tracks;
    }

    if (retryTracks.length > 0 && attempt < 3 && !this.destroyed && this.peers.has(entry.state.userId)) {
      window.setTimeout(() => {
        if (!this.destroyed && this.peers.has(entry.state.userId)) {
          void this.subscribeToPeerTracks(entry, remoteSessionId, retryTracks, attempt + 1);
        }
      }, 900 * (attempt + 1));
    }
  }

  private attachIncomingTrackToPeer(
    userId: number,
    incomingTrack: MediaStreamTrack,
    receiver?: RTCRtpReceiver,
  ) {
    const entry = this.peers.get(userId);
    if (!entry) return;

    if (incomingTrack.kind === 'audio' && receiver) {
      const rx = receiver as RTCRtpReceiver & {
        playoutDelayHint?: number;
        jitterBufferTarget?: number;
      };
      try {
        if ('playoutDelayHint' in rx) rx.playoutDelayHint = 0.06;
        if ('jitterBufferTarget' in rx) rx.jitterBufferTarget = 60;
      } catch {
        // Ignore unsupported browser hint
      }
    }

    entry.tracks = entry.tracks.filter(
      (t) => t.id !== incomingTrack.id && t.readyState !== 'ended',
    );
    entry.tracks.push(incomingTrack);

    if (incomingTrack.kind === 'video' && !incomingTrack.muted && !entry.explicitVideoOff) {
      entry.state.videoEnabled = true;
    }

    incomingTrack.onunmute = () => {
      if (incomingTrack.kind === 'video' && !entry.explicitVideoOff) {
        entry.state.videoEnabled = true;
      }
      this.syncPeerStreams(entry);
    };

    incomingTrack.onended = () => {
      entry.tracks = entry.tracks.filter((t) => t.id !== incomingTrack.id);
      this.syncPeerStreams(entry);
    };

    this.syncPeerStreams(entry);
  }

  private syncPeerStreams(entry: RemotePeerEntry) {
    const live = entry.tracks.filter((t) => t.readyState !== 'ended');
    entry.tracks = live;

    const syncStream = (target: MediaStream, desired: MediaStreamTrack[]) => {
      const desiredIds = new Set(desired.map((t) => t.id));
      for (const existing of target.getTracks()) {
        if (!desiredIds.has(existing.id) || existing.readyState === 'ended') {
          target.removeTrack(existing);
        }
      }
      const existingIds = new Set(target.getTracks().map((t) => t.id));
      for (const track of desired) {
        if (!existingIds.has(track.id)) {
          target.addTrack(track);
        }
      }
    };

    const liveAudio = live.filter((t) => t.kind === 'audio');
    const liveVideo = live.filter((t) => t.kind === 'video');

    syncStream(entry.remoteCombinedStream, live);
    syncStream(entry.remoteAudioStream, liveAudio);
    syncStream(entry.remoteVideoStream, liveVideo);

    entry.state.stream = live.length > 0 ? entry.remoteCombinedStream : null;
    entry.state.audioStream = liveAudio.length > 0 ? entry.remoteAudioStream : null;
    entry.state.videoStream = liveVideo.length > 0 ? entry.remoteVideoStream : null;
    entry.state.streamVersion += 1;
    this.emitPeers();
  }

  private handleRemotePeerLeft = (payload: { callId: number; userId: number }) => {
    if (payload.callId !== this.callId) return;
    const entry = this.peers.get(payload.userId);
    if (!entry) return;

    const midsToClose = Array.from(entry.subscribedMids);
    for (const mid of midsToClose) {
      this.midToPeer.delete(mid);
    }
    this.peers.delete(payload.userId);
    this.emitPeers();

    if (midsToClose.length > 0 && this.sessionId && !this.destroyed) {
      const sid = this.sessionId;
      void this.enqueueOp(async () => {
        await this.apiRequest(
          `/api/calls/${this.callId}/cf-realtime/sessions/${encodeURIComponent(sid)}/tracks/close`,
          'PUT',
          {
            tracks: midsToClose.map((mid) => ({ mid })),
            force: true,
          },
        ).catch(() => {});
      });
    }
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
    if (payload.videoEnabled !== undefined) {
      entry.state.videoEnabled = payload.videoEnabled;
      entry.explicitVideoOff = !payload.videoEnabled && !entry.state.screenSharing;
    }
    if (payload.screenSharing !== undefined) {
      entry.state.screenSharing = payload.screenSharing;
      if (payload.screenSharing) entry.explicitVideoOff = false;
    }
    this.emitPeers();
  };

  async setMuted(nextMuted: boolean): Promise<boolean> {
    if (!nextMuted) {
      let audioTrack = this.localStream?.getAudioTracks().find((t) => t.readyState !== 'ended') ?? null;
      if (
        !audioTrack &&
        typeof navigator !== 'undefined' &&
        typeof navigator.mediaDevices?.getUserMedia === 'function'
      ) {
        try {
          const micStream = await this.acquireAudioStream();
          this.applyContentHints(micStream, false);
          audioTrack = micStream.getAudioTracks()[0] ?? null;
          if (audioTrack) {
            if (!this.localStream) {
              this.localStream = new MediaStream([audioTrack]);
            } else {
              this.localStream.getAudioTracks().forEach((old) => this.localStream?.removeTrack(old));
              this.localStream.addTrack(audioTrack);
            }
            if (this.audioTransceiver) {
              await this.enqueueOp(async () => {
                await this.audioTransceiver?.sender.replaceTrack(audioTrack).catch(() => {});
              });
            } else {
              await this.publishLocalTracks(audioTrack, null);
              this.emitPublishedUpdate();
            }
            this.callbacks.onLocalStreamChanged(this.getActiveOutboundStream());
          }
        } catch {
          this.muted = true;
          return true;
        }
      }
    }

    this.muted = nextMuted;
    this.localStream?.getAudioTracks().forEach((t) => {
      t.enabled = !nextMuted;
    });
    this.socket.emit('call:media_state', {
      callId: this.callId,
      muted: this.muted,
    });
    return this.muted;
  }

  async toggleVideo(enable: boolean): Promise<boolean> {
    if (this.screenSharing && enable) {
      await this.stopScreenShare();
    }

    if (enable) {
      let track = this.cameraVideoTrack;
      if (!track || track.readyState === 'ended') {
        try {
          const camStream = await this.acquireCameraStream();
          this.applyContentHints(camStream, false);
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
          this.callbacks.onNotice('Could not access camera — check browser permissions.');
          return false;
        }
      }
      if (track) {
        track.enabled = true;
        this.videoEnabled = true;
        if (this.videoTransceiver) {
          await this.enqueueOp(async () => {
            await this.videoTransceiver?.sender.replaceTrack(track).catch(() => {});
          });
        } else {
          await this.publishLocalTracks(null, track);
          this.emitPublishedUpdate();
        }
      }
    } else {
      this.localStream?.getVideoTracks().forEach((t) => {
        t.enabled = false;
      });
      this.videoEnabled = false;
      if (!this.screenSharing && this.videoTransceiver) {
        await this.enqueueOp(async () => {
          await this.videoTransceiver?.sender.replaceTrack(null).catch(() => {});
        });
      }
    }

    this.callbacks.onLocalStreamChanged(this.getActiveOutboundStream());
    this.socket.emit('call:media_state', {
      callId: this.callId,
      videoEnabled: this.videoEnabled,
    });
    return this.videoEnabled;
  }

  async startScreenShare(): Promise<boolean> {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getDisplayMedia !== 'function'
    ) {
      this.callbacks.onNotice(
        'Screen sharing requires a desktop browser (Chrome, Edge, Firefox, or Safari).',
      );
      return false;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { ideal: 1920, max: 1920 },
          height: { ideal: 1080, max: 1080 },
          frameRate: { ideal: 20, max: 30 },
        },
        audio: false,
      });
      this.applyContentHints(displayStream, true);
      const screenTrack = displayStream.getVideoTracks()[0];
      if (!screenTrack) return false;

      this.screenStream?.getTracks().forEach((t) => t.stop());
      this.screenStream = displayStream;
      this.screenSharing = true;

      screenTrack.onended = () => {
        void this.stopScreenShare();
      };

      if (this.videoTransceiver) {
        await this.enqueueOp(async () => {
          await this.videoTransceiver?.sender.replaceTrack(screenTrack).catch(() => {});
        });
      } else {
        await this.publishLocalTracks(null, screenTrack);
        this.emitPublishedUpdate();
      }
      this.tuneLocalSenders();
      this.callbacks.onScreenShareChanged(true);
      this.callbacks.onLocalStreamChanged(this.getActiveOutboundStream());
      this.socket.emit('call:media_state', {
        callId: this.callId,
        screenSharing: true,
        videoEnabled: true,
      });
      return true;
    } catch {
      this.callbacks.onNotice('Screen sharing was cancelled or blocked.');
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

    if (this.videoTransceiver) {
      await this.enqueueOp(async () => {
        await this.videoTransceiver?.sender.replaceTrack(fallbackTrack).catch(() => {});
      });
    }
    this.tuneLocalSenders();
    this.callbacks.onScreenShareChanged(false);
    this.callbacks.onLocalStreamChanged(this.getActiveOutboundStream());
    this.socket.emit('call:media_state', {
      callId: this.callId,
      screenSharing: false,
      videoEnabled: this.videoEnabled,
    });
  }

  private async recoverSfuSession(freshIceServers?: IceServerConfigDTO[]): Promise<void> {
    if (this.destroyed || this.recoveringSession) return;
    if (freshIceServers && freshIceServers.length > 0) {
      this.iceServers = freshIceServers as RTCIceServer[];
      this.sfuRecoveryAttempts = 0;
    }
    if (this.sfuRecoveryAttempts >= 3 && !freshIceServers) {
      this.callbacks.onSfuFailed?.('Cloudflare Realtime ICE connection failed repeatedly.');
      return;
    }
    this.recoveringSession = true;
    this.sfuRecoveryAttempts += 1;
    try {
      await this.initSfuConnection();
      this.flushPendingAnnouncements();
      this.emitJoinAndPublish();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Cloudflare Realtime SFU recovery failed';
      if (this.sfuRecoveryAttempts >= 3) {
        this.callbacks.onSfuFailed?.(msg);
      } else {
        this.callbacks.onNotice('Reconnecting Cloudflare Edge session…');
      }
    } finally {
      this.recoveringSession = false;
    }
  }

  triggerIceRestartAll(freshIceServers?: IceServerConfigDTO[]) {
    if (this.destroyed) return;
    this.sfuRecoveryAttempts = 0;
    void this.recoverSfuSession(freshIceServers);
  }

  private async pollStats() {
    if (this.destroyed || !this.pc) return;
    try {
      const stats = await this.pc.getStats();
      let rttMs: number | null = null;
      stats.forEach((report) => {
        if (
          report.type === 'candidate-pair' &&
          report.state === 'succeeded' &&
          typeof report.currentRoundTripTime === 'number'
        ) {
          const ms = Math.round(report.currentRoundTripTime * 1000);
          if (rttMs === null || ms < rttMs) rttMs = ms;
        }
      });
      let quality: NetworkQuality = 'good';
      const anyPeerReconnecting = Array.from(this.peers.values()).some((p) => p.state.reconnecting);
      if (this.pc.iceConnectionState === 'failed' || anyPeerReconnecting) {
        quality = 'reconnecting';
      } else if (rttMs !== null && rttMs > 280) {
        quality = 'weak';
      } else if (rttMs !== null && rttMs > 150) {
        quality = 'fair';
      }
      this.callbacks.onNetworkQualityChanged(quality, rttMs);
    } catch {
      // Ignore transient stats read error
    }
  }

  private emitPeers() {
    this.callbacks.onPeersChanged(
      Array.from(this.peers.values()).map((e) => ({ ...e.state })),
    );
  }

  private cleanupMedia() {
    this.localStream?.getTracks().forEach((t) => t.stop());
    this.screenStream?.getTracks().forEach((t) => t.stop());
    this.localStream = null;
    this.screenStream = null;
    this.cameraVideoTrack = null;
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clearDisconnectGraceTimer();
    if (this.statsTimer !== null) {
      window.clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    this.unbindSocketListeners();
    this.socket.emit('call:sfu_leave', { callId: this.callId });
    this.pc?.close();
    this.pc = null;
    this.sessionId = null;
    this.peers.clear();
    this.pendingAnnouncements = [];
    this.midToPeer.clear();
    this.subscribedKeys.clear();
    this.cleanupMedia();
  }
}
