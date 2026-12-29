import type { RTCSignalPacket } from '../types/chat';

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

export class VoiceCallEngine {
  private pc: RTCPeerConnection | null = null;
  private localStream: MediaStream | null = null;
  private remoteAudio: HTMLAudioElement | null = null;
  private pendingCandidates: RTCIceCandidateInit[] = [];
  private toneInterval: number | null = null;
  private toneCtx: AudioContext | null = null;
  private analyserCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private spectrumTimer: number | null = null;
  private currentFacing: 'user' | 'environment' = 'user';
  private hasVideo = false;

  public onIceCandidate: ((candidate: RTCIceCandidateInit) => void) | null = null;
  public onConnectionEstablished: (() => void) | null = null;
  public onConnectionClosed: ((reason: string) => void) | null = null;
  public onSpectrum: ((bars: number[]) => void) | null = null;
  public onLocalStream: ((stream: MediaStream | null) => void) | null = null;
  public onRemoteStream: ((stream: MediaStream | null) => void) | null = null;

  public async acquireMedia(video = false): Promise<MediaStream> {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Microphone/camera access requires HTTPS or a supported mobile browser.');
    }
    if (this.localStream && (!video || this.localStream.getVideoTracks().length > 0)) {
      this.onLocalStream?.(this.localStream);
      return this.localStream;
    }
    if (this.localStream) {
      for (const t of this.localStream.getTracks()) t.stop();
      this.localStream = null;
    }
    this.currentFacing = 'user';
    this.hasVideo = video;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: video
        ? { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }
        : false,
    });
    this.localStream = stream;
    this.onLocalStream?.(stream);
    this.startLocalSpectrum(stream);
    return stream;
  }

  private startLocalSpectrum(stream: MediaStream) {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.analyserCtx = new AudioCtx();
      const source = this.analyserCtx.createMediaStreamSource(stream);
      this.analyser = this.analyserCtx.createAnalyser();
      this.analyser.fftSize = 32;
      source.connect(this.analyser);

      const data = new Uint8Array(this.analyser.frequencyBinCount);
      if (this.spectrumTimer) window.clearInterval(this.spectrumTimer);
      this.spectrumTimer = window.setInterval(() => {
        if (!this.analyser) return;
        this.analyser.getByteFrequencyData(data);
        const bars: number[] = [];
        for (let i = 0; i < 12; i++) {
          const val = data[i % data.length] ?? 0;
          bars.push(Math.max(12, Math.min(100, Math.round((val / 255) * 100))));
        }
        this.onSpectrum?.(bars);
      }, 90);
    } catch {
      // Fallback silent bars
    }
  }

  public startTone(mode: 'ringing' | 'dialing', enabled: boolean) {
    this.stopTone();
    if (!enabled || typeof window === 'undefined') return;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.toneCtx = new AudioCtx();

      const triggerPulse = () => {
        if (!this.toneCtx) return;
        const now = this.toneCtx.currentTime;
        const osc = this.toneCtx.createOscillator();
        const gain = this.toneCtx.createGain();
        osc.connect(gain);
        gain.connect(this.toneCtx.destination);

        if (mode === 'ringing') {
          osc.type = 'sine';
          osc.frequency.setValueAtTime(523.25, now);
          osc.frequency.setValueAtTime(659.25, now + 0.14);
          osc.frequency.setValueAtTime(783.99, now + 0.28);
          gain.gain.setValueAtTime(0.08, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.52);
          osc.start(now);
          osc.stop(now + 0.54);
        } else {
          osc.type = 'sine';
          osc.frequency.setValueAtTime(425, now);
          gain.gain.setValueAtTime(0.045, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
          osc.start(now);
          osc.stop(now + 0.72);
        }
      };

      triggerPulse();
      this.toneInterval = window.setInterval(triggerPulse, mode === 'ringing' ? 1800 : 2400);
    } catch {
      // Audio playback blocked before interaction
    }
  }

  public stopTone() {
    if (this.toneInterval !== null) {
      window.clearInterval(this.toneInterval);
      this.toneInterval = null;
    }
    if (this.toneCtx) {
      this.toneCtx.close().catch(() => {});
      this.toneCtx = null;
    }
  }

  private createPeerConnection(): RTCPeerConnection {
    if (this.pc) {
      this.pc.close();
    }
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.pendingCandidates = [];

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.onIceCandidate?.(event.candidate.toJSON());
      }
    };

    pc.ontrack = (event) => {
      const [remoteStream] = event.streams;
      if (!remoteStream) return;
      if (!this.remoteAudio) {
        this.remoteAudio = new Audio();
        this.remoteAudio.autoplay = true;
      }
      this.remoteAudio.srcObject = remoteStream;
      this.remoteAudio.play().catch(() => {});
      this.onRemoteStream?.(remoteStream);
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        this.stopTone();
        this.onConnectionEstablished?.();
      } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed' || pc.connectionState === 'disconnected') {
        this.onConnectionClosed?.(pc.connectionState);
      }
    };

    this.pc = pc;
    return pc;
  }

  public async createOffer(video = false): Promise<RTCSessionDescriptionInit> {
    await this.acquireMedia(video);
    const pc = this.createPeerConnection();
    const offer = await pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: video });
    await pc.setLocalDescription(offer);
    return offer;
  }

  public async acceptOffer(remoteOffer: RTCSessionDescriptionInit, video = false): Promise<RTCSessionDescriptionInit> {
    await this.acquireMedia(video);
    const pc = this.createPeerConnection();
    await pc.setRemoteDescription(new RTCSessionDescription(remoteOffer));
    for (const cand of this.pendingCandidates) {
      await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
    }
    this.pendingCandidates = [];
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    return answer;
  }

  public async handleSignal(signal: RTCSignalPacket) {
    if (signal.kind === 'answer' && signal.sdp && this.pc) {
      await this.pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
      for (const cand of this.pendingCandidates) {
        await this.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
      }
      this.pendingCandidates = [];
    } else if (signal.kind === 'ice' && signal.candidate) {
      if (this.pc && this.pc.remoteDescription) {
        await this.pc.addIceCandidate(new RTCIceCandidate(signal.candidate)).catch(() => {});
      } else {
        this.pendingCandidates.push(signal.candidate);
      }
    }
  }

  public setMuted(muted: boolean) {
    if (!this.localStream) return;
    for (const track of this.localStream.getAudioTracks()) {
      track.enabled = !muted;
    }
  }

  public setCameraOff(off: boolean) {
    if (!this.localStream) return;
    for (const track of this.localStream.getVideoTracks()) {
      track.enabled = !off;
    }
  }

  public async switchCamera() {
    if (!this.hasVideo || !this.localStream || !navigator.mediaDevices?.getUserMedia) return;
    const nextFacing = this.currentFacing === 'user' ? 'environment' : 'user';
    try {
      const nextCam = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: nextFacing, width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      const newTrack = nextCam.getVideoTracks()[0];
      if (!newTrack) return;
      const oldTrack = this.localStream.getVideoTracks()[0];
      const sender = this.pc?.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) await sender.replaceTrack(newTrack);
      if (oldTrack) {
        oldTrack.stop();
        this.localStream.removeTrack(oldTrack);
      }
      this.localStream.addTrack(newTrack);
      this.currentFacing = nextFacing;
      this.onLocalStream?.(this.localStream);
    } catch {
      // ignore if device only has one camera
    }
  }

  public setSpeakerBoost(boost: boolean) {
    if (this.remoteAudio) {
      this.remoteAudio.volume = boost ? 1.0 : 0.72;
    }
  }

  public cleanup() {
    this.stopTone();
    if (this.spectrumTimer !== null) {
      window.clearInterval(this.spectrumTimer);
      this.spectrumTimer = null;
    }
    if (this.analyserCtx) {
      this.analyserCtx.close().catch(() => {});
      this.analyserCtx = null;
      this.analyser = null;
    }
    if (this.pc) {
      this.pc.close();
      this.pc = null;
    }
    if (this.localStream) {
      for (const t of this.localStream.getTracks()) {
        t.stop();
      }
      this.localStream = null;
    }
    if (this.remoteAudio) {
      this.remoteAudio.pause();
      this.remoteAudio.srcObject = null;
    }
    this.hasVideo = false;
    this.onLocalStream?.(null);
    this.onRemoteStream?.(null);
    this.pendingCandidates = [];
  }
}
