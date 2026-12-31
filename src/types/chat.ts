export type AppLang = 'fa' | 'en';
export type AppTheme = 'dark' | 'light';
export type AccentTheme = 'gold' | 'sapphire' | 'emerald' | 'ruby';
export type MainTab = 'chats' | 'calls' | 'people' | 'settings';
export type RelayMode = 'cloud' | 'nextjs';
export type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'offline';

export const PUBLIC_ROOM_ID = '__public__';

export interface UserProfile {
  id: string;
  displayName: string;
  bio: string;
  avatarDataUrl: string;
  passwordHash: string;
  createdAt: number;
  updatedAt: number;
}

export interface PresenceInfo {
  id: string;
  online: boolean;
  lastSeen: number;
}

export type MessageKind = 'text' | 'voice' | 'image' | 'video' | 'file' | 'game' | 'location';
export type MessageStatus = 'sending' | 'sent' | 'delivered' | 'seen';

export interface ChatMessage {
  id: string;
  fromId: string;
  toId: string;
  senderName?: string;
  senderAvatar?: string;
  isPublic?: boolean;
  kind: MessageKind;
  text: string;
  mediaDataUrl?: string;
  chunked?: boolean;
  chunkCount?: number;
  voiceDurationSec?: number;
  replyToId?: string;
  replyPreview?: string;
  reactions?: Record<string, string>;
  timestamp: number;
  editedAt?: number;
  pinned?: boolean;
  ttlSec?: number;
  expiresAt?: number;
  fileName?: string;
  fileSize?: string;
  p2p?: boolean;
  directOnly?: boolean;
  cloudUrl?: string;
  fileBytes?: number;
  fileMime?: string;
  senderDeviceId?: string;
  gameData?: {
    board: (string | null)[];
    turn: string;
    status: 'playing' | 'draw' | 'won';
    winner?: string;
  };
  latitude?: number;
  longitude?: number;
  status: MessageStatus;
}

export interface P2PTransferState {
  msgId: string;
  direction: 'send' | 'receive';
  phase: 'connecting' | 'transferring' | 'done' | 'error' | 'canceled';
  bytesDone: number;
  totalBytes: number;
  speedBps: number;
  error?: string;
}

export interface CallRecord {
  id: string;
  peerId: string;
  peerName: string;
  peerAvatar: string;
  direction: 'outgoing' | 'incoming';
  outcome: 'answered' | 'missed' | 'declined';
  durationSec: number;
  callType?: 'audio' | 'video';
  timestamp: number;
}

export type CallPhase = 'idle' | 'calling' | 'ringing' | 'connected' | 'ended';

export interface ActiveCallState {
  callId: string;
  peerId: string;
  peerName: string;
  peerAvatar: string;
  direction: 'outgoing' | 'incoming';
  callType: 'audio' | 'video';
  cameraOff: boolean;
  phase: CallPhase;
  startedAt: number | null;
  durationSec: number;
  muted: boolean;
  speakerBoost: boolean;
  errorMsg: string;
  spectrum: number[];
}

export interface UserSettings {
  theme: AppTheme;
  accent: AccentTheme;
  lang: AppLang;
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  relayMode: RelayMode;
  customServerUrl: string;
  wallpaperDim?: number;
}

export interface RTCSignalPacket {
  kind: 'offer' | 'answer' | 'ice' | 'hangup' | 'reject' | 'file_req' | 'file_cancel';
  purpose?: 'call' | 'file';
  fileMsgId?: string;
  fromDeviceId?: string;
  toDeviceId?: string;
  callType?: 'audio' | 'video';
  callId: string;
  fromId: string;
  toId: string;
  fromName?: string;
  fromAvatar?: string;
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
  reason?: string;
  timestamp: number;
}

export type RelationStatus =
  | 'none'
  | 'pending_out'
  | 'pending_in'
  | 'accepted'
  | 'blocked_by_me'
  | 'blocked_by_peer';

export interface RelationRecord {
  peerId: string;
  status: RelationStatus;
  updatedAt: number;
  peerName?: string;
}

export interface RelationWirePacket {
  fromId: string;
  toId: string;
  status: 'pending' | 'accepted' | 'blocked' | 'unblocked';
  fromName?: string;
  timestamp: number;
}

export type InboxWirePacket =
  | {
      type: 'message';
      message: ChatMessage;
      senderProfile?: UserProfile;
    }
  | {
      type: 'ack';
      messageIds: string[];
      fromId: string;
      toId: string;
      status: 'delivered' | 'seen';
    }
  | {
      type: 'typing';
      fromId: string;
      toId: string;
      isTyping: boolean;
    }
  | {
      type: 'reaction';
      messageId: string;
      fromId: string;
      toId: string;
      emoji: string;
    }
  | {
      type: 'relation';
      payload: RelationWirePacket;
    }
  | {
      type: 'edit';
      messageId: string;
      fromId: string;
      toId: string;
      text: string;
      editedAt: number;
    }
  | {
      type: 'delete';
      messageId: string;
      fromId: string;
      toId: string;
    }
  | {
      type: 'pin';
      messageId: string;
      fromId: string;
      toId: string;
      pinned: boolean;
    }
  | {
      type: 'sync_ping';
      deviceId: string;
      timestamp: number;
    }
  | {
      type: 'media_req';
      deviceId: string;
      requesterId?: string;
      msgIds: string[];
    }
  | {
      type: 'direct_ready';
      fromId: string;
      deviceId: string;
      msgIds: string[];
    };

export interface AccountSyncState {
  userId: string;
  relations: Record<string, RelationRecord>;
  pinnedChatIds: string[];
  chatTimersMap: Record<string, number>;
  wallpaperDim?: number;
  updatedAt: number;
}

export interface WallpaperSyncState {
  userId: string;
  dataUrl: string;
  dim: number;
  updatedAt: number;
  chunked?: boolean;
  chunkId?: string;
  chunkCount?: number;
}

export const SYSTEM_USER_ID = '__system__';

export type AdminBadgeType = 'verified' | 'admin';

export interface AdminConfig {
  updatedAt: number;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  registrationOpen: boolean;
  callsEnabled: boolean;
  videoCallsEnabled: boolean;
  mediaEnabled: boolean;
  voiceEnabled: boolean;
  bannerEnabled: boolean;
  bannerText: string;
  bannerTone: 'info' | 'warning' | 'success';
  bannedUserIds: string[];
  deletedUserIds: string[];
  badges: Record<string, AdminBadgeType>;
  lockClearedAt: number;
}

export const DEFAULT_ADMIN_CONFIG: AdminConfig = {
  updatedAt: 0,
  maintenanceMode: false,
  maintenanceMessage: 'برنامه در حال به‌روزرسانی کوتاه است. لطفاً کمی بعد دوباره سر بزنید.',
  registrationOpen: true,
  callsEnabled: true,
  videoCallsEnabled: true,
  mediaEnabled: true,
  voiceEnabled: true,
  bannerEnabled: false,
  bannerText: '',
  bannerTone: 'info',
  bannedUserIds: [],
  deletedUserIds: [],
  badges: {},
  lockClearedAt: 0,
};

export type AuditEventType = 'visit' | 'register' | 'login' | 'admin_fail' | 'call' | 'password_reset';

export interface AuditEntry {
  eventId: string;
  type: AuditEventType;
  userId: string;
  displayName: string;
  device: string;
  screen: string;
  timestamp: number;
}
