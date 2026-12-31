import type { P2PTransferState, RTCSignalPacket } from '../types/chat';

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

const CHUNK_BYTES = 64 * 1024; // 64 KB binary frames (safe across Chrome, Safari, Firefox WebRTC)
const HIGH_WATER_MARK = 4 * 1024 * 1024; // 4 MB buffer ceiling for high-speed throughput
const LOW_WATER_MARK = 1024 * 1024; // Resume at 1 MB
const CONNECT_TIMEOUT_MS = 18_000;
const DISK_STREAM_THRESHOLD = 150 * 1024 * 1024; // Offer direct-to-disk streaming above 150 MB

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round(bytes)} B`;
}

interface TransferSession {
  transferId: string;
  msgId: string;
  direction: 'send' | 'receive';
  peerUserId: string;
  peerDeviceId?: string;
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  pendingCandidates: RTCIceCandidateInit[];
  canceled: boolean;
  connectTimer: number | null;
  totalBytes: number;
  bytesDone: number;
  startedAt: number;
  lastEmitAt: number;
  file?: { blob: Blob; name: string; mime: string };
  fileName?: string;
  fileMime?: string;
  chunks?: Uint8Array[];
  writable?: FileSystemWritableFileStream | null;
  savedToDisk?: boolean;
}

interface FileMetaMsg {
  t: 'meta';
  msgId: string;
  name: string;
  size: number;
  mime: string;
}

interface FileControlMsg {
  t: 'done' | 'cancel';
  msgId: string;
}

export class P2PFileTransferEngine {
  private sessions = new Map<string, TransferSession>();
  private myUserId = '';
  private myDeviceId = '';

  public onSignal: ((targetUserId: string, packet: RTCSignalPacket) => void) | null = null;
  public onProgress: ((state: P2PTransferState) => void) | null = null;
  public onFileReceived: ((msgId: string, blob: Blob | null, fileName: string, savedToDisk: boolean) => void) | null = null;
  public getLocalFile: ((msgId: string) => Promise<{ blob: Blob; name: string; mime: string } | undefined> | { blob: Blob; name: string; mime: string } | undefined) | null = null;

  public setIdentity(userId: string, deviceId: string) {
    this.myUserId = userId;
    this.myDeviceId = deviceId;
  }

  private emitProgress(session: TransferSession, phase: P2PTransferState['phase'], error?: string) {
    const elapsedSec = Math.max(0.25, (Date.now() - session.startedAt) / 1000);
    const speedBps = session.bytesDone > 0 ? session.bytesDone / elapsedSec : 0;
    this.onProgress?.({
      msgId: session.msgId,
      direction: session.direction,
      phase,
      bytesDone: session.bytesDone,
      totalBytes: session.totalBytes,
      speedBps,
      error,
    });
  }

  private sendSignal(session: TransferSession, kind: RTCSignalPacket['kind'], extra?: Partial<RTCSignalPacket>) {
    if (!this.myUserId) return;
    this.onSignal?.(session.peerUserId, {
      kind,
      purpose: 'file',
      callId: session.transferId,
      fileMsgId: session.msgId,
      fromId: this.myUserId,
      toId: session.peerUserId,
      fromDeviceId: this.myDeviceId,
      toDeviceId: session.peerDeviceId,
      timestamp: Date.now(),
      ...extra,
    });
  }

  private clearConnectTimer(session: TransferSession) {
    if (session.connectTimer !== null) {
      window.clearTimeout(session.connectTimer);
      session.connectTimer = null;
    }
  }

  private closeSession(transferId: string) {
    const s = this.sessions.get(transferId);
    if (!s) return;
    this.clearConnectTimer(s);
    try { s.dc?.close(); } catch {}
    try { s.pc.close(); } catch {}
    s.chunks = undefined;
    this.sessions.delete(transferId);
  }

  private findSessionByMsgId(msgId: string): TransferSession | undefined {
    for (const s of this.sessions.values()) {
      if (s.msgId === msgId) return s;
    }
    return undefined;
  }

  public isTransferActive(msgId: string): boolean {
    const s = this.findSessionByMsgId(msgId);
    return !!s && !s.canceled;
  }

  public cancelTransfer(msgId: string) {
    const s = this.findSessionByMsgId(msgId);
    if (!s) return;
    s.canceled = true;
    this.sendSignal(s, 'file_cancel');
    if (s.dc && s.dc.readyState === 'open') {
      try { s.dc.send(JSON.stringify({ t: 'cancel', msgId: s.msgId } satisfies FileControlMsg)); } catch {}
    }
    if (s.writable) {
      s.writable.abort().catch(() => {});
      s.writable = null;
    }
    this.emitProgress(s, 'canceled');
    this.closeSession(s.transferId);
  }

  private async maybeOpenDiskWriter(fileName: string, totalBytes: number): Promise<FileSystemWritableFileStream | null> {
    if (totalBytes < DISK_STREAM_THRESHOLD) return null;
    const win = window as unknown as {
      showSaveFilePicker?: (opts: { suggestedName?: string }) => Promise<{
        createWritable: () => Promise<FileSystemWritableFileStream>;
      }>;
    };
    if (typeof win.showSaveFilePicker !== 'function') return null;
    try {
      const handle = await win.showSaveFilePicker({ suggestedName: fileName || 'file' });
      return await handle.createWritable();
    } catch {
      // User dismissed or browser blocked; fall back to in-memory Blob
      return null;
    }
  }

  public async requestFile(
    msgId: string,
    targetUserId: string,
    fileName: string,
    totalBytes: number,
    fileMime: string,
    targetDeviceId?: string
  ) {
    if (!this.myUserId || !targetUserId) return;
    // Cancel any stale attempt for this same message
    const existing = this.findSessionByMsgId(msgId);
    if (existing) this.closeSession(existing.transferId);

    const transferId = `fp2p_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const writable = await this.maybeOpenDiskWriter(fileName, totalBytes);
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });

    const session: TransferSession = {
      transferId,
      msgId,
      direction: 'receive',
      peerUserId: targetUserId,
      peerDeviceId: targetDeviceId,
      pc,
      dc: null,
      pendingCandidates: [],
      canceled: false,
      connectTimer: null,
      totalBytes: totalBytes || 0,
      bytesDone: 0,
      startedAt: Date.now(),
      lastEmitAt: 0,
      fileName,
      fileMime,
      chunks: writable ? undefined : [],
      writable,
      savedToDisk: !!writable,
    };

    this.sessions.set(transferId, session);
    this.emitProgress(session, 'connecting');

    session.connectTimer = window.setTimeout(() => {
      if (session.canceled) return;
      if (session.bytesDone === 0 && (!session.dc || session.dc.readyState !== 'open')) {
        if (session.writable) {
          session.writable.abort().catch(() => {});
          session.writable = null;
        }
        this.emitProgress(session, 'error', 'timeout');
        this.closeSession(transferId);
      }
    }, CONNECT_TIMEOUT_MS);

    pc.onicecandidate = (ev) => {
      if (ev.candidate && !session.canceled) {
        this.sendSignal(session, 'ice', { candidate: ev.candidate.toJSON() });
      }
    };

    pc.onconnectionstatechange = () => {
      if (session.canceled) return;
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        if (session.totalBytes === 0 || session.bytesDone < session.totalBytes) {
          if (session.writable) {
            session.writable.abort().catch(() => {});
            session.writable = null;
          }
          this.emitProgress(session, 'error', 'conn_failed');
          this.closeSession(transferId);
        }
      }
    };

    pc.ondatachannel = (ev) => {
      session.dc = ev.channel;
      session.dc.binaryType = 'arraybuffer';
      this.wireReceiverChannel(session, session.dc);
    };

    // Ask sender device to initiate WebRTC offer
    this.sendSignal(session, 'file_req');
  }

  private wireReceiverChannel(session: TransferSession, dc: RTCDataChannel) {
    let writeChain = Promise.resolve();

    dc.onopen = () => {
      if (session.canceled) return;
      this.clearConnectTimer(session);
      session.startedAt = Date.now();
      this.emitProgress(session, 'transferring');
    };

    dc.onmessage = (ev) => {
      if (session.canceled) return;
      if (typeof ev.data === 'string') {
        try {
          const msg = JSON.parse(ev.data) as FileMetaMsg | FileControlMsg;
          if (msg.t === 'meta') {
            session.fileName = msg.name || session.fileName || 'file';
            session.totalBytes = msg.size || session.totalBytes;
            session.fileMime = msg.mime || session.fileMime || 'application/octet-stream';
            this.emitProgress(session, 'transferring');
          } else if (msg.t === 'cancel') {
            session.canceled = true;
            if (session.writable) {
              session.writable.abort().catch(() => {});
              session.writable = null;
            }
            this.emitProgress(session, 'canceled');
            this.closeSession(session.transferId);
          } else if (msg.t === 'done') {
            writeChain = writeChain.then(async () => {
              if (session.canceled) return;
              if (session.writable) {
                await session.writable.close();
                session.writable = null;
                this.emitProgress(session, 'done');
                this.onFileReceived?.(session.msgId, null, session.fileName || 'file', true);
              } else {
                const blob = new Blob(session.chunks as unknown as BlobPart[], {
                  type: session.fileMime || 'application/octet-stream',
                });
                this.emitProgress(session, 'done');
                this.onFileReceived?.(session.msgId, blob, session.fileName || 'file', false);
              }
              this.closeSession(session.transferId);
            });
          }
        } catch {
          // ignore malformed control message
        }
        return;
      }

      if (ev.data instanceof ArrayBuffer) {
        const chunk = new Uint8Array(ev.data);
        session.bytesDone += chunk.byteLength;
        if (session.writable) {
          const copy = chunk;
          writeChain = writeChain.then(() => session.writable?.write(copy).catch(() => {}));
        } else if (session.chunks) {
          session.chunks.push(chunk);
        }
        const now = Date.now();
        if (now - session.lastEmitAt > 180 || session.bytesDone >= session.totalBytes) {
          session.lastEmitAt = now;
          this.emitProgress(session, 'transferring');
        }
      }
    };

    dc.onerror = () => {
      if (session.canceled) return;
      if (session.writable) {
        session.writable.abort().catch(() => {});
        session.writable = null;
      }
      this.emitProgress(session, 'error', 'dc_error');
      this.closeSession(session.transferId);
    };
  }

  private async startSendingFile(
    session: TransferSession,
    dc: RTCDataChannel,
    source: { blob: Blob; name: string; mime: string }
  ) {
    this.clearConnectTimer(session);
    session.startedAt = Date.now();
    this.emitProgress(session, 'transferring');

    const { blob, name, mime } = source;
    const meta: FileMetaMsg = {
      t: 'meta',
      msgId: session.msgId,
      name,
      size: blob.size,
      mime: mime || blob.type || 'application/octet-stream',
    };
    dc.send(JSON.stringify(meta));
    dc.bufferedAmountLowThreshold = LOW_WATER_MARK;

    const waitLow = () =>
      new Promise<void>((resolve) => {
        if (session.canceled || dc.readyState !== 'open' || dc.bufferedAmount <= LOW_WATER_MARK) {
          resolve();
          return;
        }
        const onLow = () => {
          dc.removeEventListener('bufferedamountlow', onLow);
          dc.removeEventListener('close', onLow);
          resolve();
        };
        dc.addEventListener('bufferedamountlow', onLow);
        dc.addEventListener('close', onLow);
      });

    let offset = 0;
    try {
      while (offset < blob.size) {
        if (session.canceled || dc.readyState !== 'open') break;
        if (dc.bufferedAmount > HIGH_WATER_MARK) {
          await waitLow();
          if (session.canceled || dc.readyState !== 'open') break;
        }
        const end = Math.min(blob.size, offset + CHUNK_BYTES);
        const buf = await blob.slice(offset, end).arrayBuffer();
        dc.send(buf);
        offset = end;
        session.bytesDone = offset;
        const now = Date.now();
        if (now - session.lastEmitAt > 180 || offset >= blob.size) {
          session.lastEmitAt = now;
          this.emitProgress(session, 'transferring');
        }
      }
      if (!session.canceled && dc.readyState === 'open') {
        dc.send(JSON.stringify({ t: 'done', msgId: session.msgId } satisfies FileControlMsg));
        this.emitProgress(session, 'done');
        // Keep channel alive briefly so the final frames flush cleanly
        window.setTimeout(() => this.closeSession(session.transferId), 1500);
      } else if (!session.canceled) {
        this.emitProgress(session, 'error', 'dc_closed');
        this.closeSession(session.transferId);
      }
    } catch {
      if (!session.canceled) {
        this.emitProgress(session, 'error', 'send_failed');
        this.closeSession(session.transferId);
      }
    }
  }

  public async handleSignal(signal: RTCSignalPacket) {
    if (signal.purpose !== 'file' || !this.myUserId) return;
    if (signal.fromDeviceId && signal.fromDeviceId === this.myDeviceId) return;
    if (signal.toDeviceId && signal.toDeviceId !== this.myDeviceId) return;

    if (signal.kind === 'file_cancel') {
      const s = this.sessions.get(signal.callId) || (signal.fileMsgId ? this.findSessionByMsgId(signal.fileMsgId) : undefined);
      if (s) {
        s.canceled = true;
        if (s.writable) {
          s.writable.abort().catch(() => {});
          s.writable = null;
        }
        this.emitProgress(s, 'canceled');
        this.closeSession(s.transferId);
      }
      return;
    }

    // Receiver asked us for a file we hold locally
    if (signal.kind === 'file_req' && signal.fileMsgId) {
      const source = await this.getLocalFile?.(signal.fileMsgId);
      if (!source || !source.blob) return;
      if (this.sessions.has(signal.callId)) return;

      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      const dc = pc.createDataChannel('ck_file', { ordered: true });
      dc.binaryType = 'arraybuffer';

      const session: TransferSession = {
        transferId: signal.callId,
        msgId: signal.fileMsgId,
        direction: 'send',
        peerUserId: signal.fromId,
        peerDeviceId: signal.fromDeviceId,
        pc,
        dc,
        pendingCandidates: [],
        canceled: false,
        connectTimer: null,
        totalBytes: source.blob.size,
        bytesDone: 0,
        startedAt: Date.now(),
        lastEmitAt: 0,
        file: source,
      };
      this.sessions.set(session.transferId, session);
      this.emitProgress(session, 'connecting');

      session.connectTimer = window.setTimeout(() => {
        if (session.canceled) return;
        if (session.bytesDone === 0 && dc.readyState !== 'open') {
          this.emitProgress(session, 'error', 'timeout');
          this.closeSession(session.transferId);
        }
      }, CONNECT_TIMEOUT_MS);

      pc.onicecandidate = (ev) => {
        if (ev.candidate && !session.canceled) {
          this.sendSignal(session, 'ice', { candidate: ev.candidate.toJSON() });
        }
      };

      dc.onopen = () => {
        if (!session.canceled) {
          void this.startSendingFile(session, dc, source);
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      this.sendSignal(session, 'offer', { sdp: offer });
      return;
    }

    const session = this.sessions.get(signal.callId);
    if (!session || session.canceled) return;

    if (signal.kind === 'offer' && signal.sdp && session.direction === 'receive') {
      session.peerDeviceId = signal.fromDeviceId || session.peerDeviceId;
      await session.pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
      for (const cand of session.pendingCandidates) {
        await session.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
      }
      session.pendingCandidates = [];
      const answer = await session.pc.createAnswer();
      await session.pc.setLocalDescription(answer);
      this.sendSignal(session, 'answer', { sdp: answer });
      return;
    }

    if (signal.kind === 'answer' && signal.sdp && session.direction === 'send') {
      await session.pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
      for (const cand of session.pendingCandidates) {
        await session.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
      }
      session.pendingCandidates = [];
      return;
    }

    if (signal.kind === 'ice' && signal.candidate) {
      if (session.pc.remoteDescription) {
        await session.pc.addIceCandidate(new RTCIceCandidate(signal.candidate)).catch(() => {});
      } else {
        session.pendingCandidates.push(signal.candidate);
      }
    }
  }

  public cleanup() {
    for (const id of Array.from(this.sessions.keys())) {
      const s = this.sessions.get(id);
      if (s?.writable) s.writable.abort().catch(() => {});
      this.closeSession(id);
    }
  }
}
