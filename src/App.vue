<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { Ban, Crown, Megaphone, MessageCircle, Phone, Settings, Users, Smartphone, Wrench, X } from 'lucide-vue-next';
import AdminVault from './components/AdminVault.vue';
import AuthScreen from './components/AuthScreen.vue';
import AvatarBadge from './components/AvatarBadge.vue';
import ChatListPane, { type ConversationSummary } from './components/ChatListPane.vue';
import ChatRoomPane from './components/ChatRoomPane.vue';
import CallsPane from './components/CallsPane.vue';
import PeoplePane from './components/PeoplePane.vue';
import SettingsPane from './components/SettingsPane.vue';
import VoiceCallOverlay from './components/VoiceCallOverlay.vue';
import { usePWAInstall } from './composables/usePWAInstall';
import { hashPassword, playUiTone } from './services/crypto';
import { COPY } from './services/i18n';
import { CHUNK_THRESHOLD_CHARS, DIRECT_MAX_BYTES, MAX_SYNC_MEDIA_BYTES, MEDIA_CHUNK_SIZE, ChatKingRealtime } from './services/realtime';
import {
  detectDeviceSummary,
  ejectToPublicRoot,
  isSecretAdminHash,
  isVaultLockedOut,
} from './services/security';
import {
  deleteMediaBlobPersistent,
  deleteProfilePersistent,
  loadAdminConfigPersistent,
  loadAllProfilesPersistent,
  loadAuditPersistent,
  loadCallsPersistent,
  loadChatTimersPersistent,
  loadChatsPersistent,
  loadMediaBlobPersistent,
  loadPinnedChatsPersistent,
  loadPublicMessagesPersistent,
  loadRelationshipsPersistent,
  loadWallpaperPersistent,
  loadUnreadPersistent,
  saveAdminConfigPersistent,
  saveAuditPersistent,
  saveCallsPersistent,
  saveChatTimersPersistent,
  saveChatsPersistent,
  saveMediaBlobPersistent,
  saveProfilePersistent,
  savePinnedChatsPersistent,
  savePublicMessagesPersistent,
  saveRelationshipsPersistent,
  saveWallpaperPersistent,
  saveUnreadPersistent,
} from './services/storage';
import { cancelCloudUpload, uploadLargeFileToCloud, type CloudUploadProgress } from './services/cloudUpload';
import { P2PFileTransferEngine, formatByteSize } from './services/p2pTransfer';
import { VoiceCallEngine } from './services/webrtc';
import {
  DEFAULT_ADMIN_CONFIG,
  PUBLIC_ROOM_ID,
  SYSTEM_USER_ID,
  type AccountSyncState,
  type AdminConfig,
  type ActiveCallState,
  type AuditEntry,
  type AuditEventType,
  type CallRecord,
  type ChatMessage,
  type ConnectionState,
  type MainTab,
  type P2PTransferState,
  type PresenceInfo,
  type RelationRecord,
  type RelationStatus,
  type RelationWirePacket,
  type RTCSignalPacket,
  type UserProfile,
  type UserSettings,
  type WallpaperSyncState,
} from './types/chat';

const SETTINGS_KEY = 'ck_settings_v1';
const SESSION_KEY = 'ck_session_user_id';
const AUDIT_KEY = 'ck_audit_log_v1';

const defaultSettings: UserSettings = {
  theme: 'dark',
  accent: 'gold',
  lang: 'fa',
  soundEnabled: true,
  vibrationEnabled: true,
  relayMode: 'cloud',
  customServerUrl: '',
  wallpaperDim: 35,
};

function loadSettings(): UserSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return { ...defaultSettings, ...JSON.parse(raw) };
  } catch {
    // ignore
  }
  return { ...defaultSettings };
}

function loadAuditLogSync(): AuditEntry[] {
  try {
    const raw = localStorage.getItem(AUDIT_KEY);
    if (raw) return JSON.parse(raw) as AuditEntry[];
  } catch {
    // ignore
  }
  return [];
}

const settings = ref<UserSettings>(loadSettings());
const currentUser = ref<UserProfile | null>(null);
const activeTab = ref<MainTab>('chats');
const activePeerId = ref<string | null>(null);
const isAdminVaultRoute = ref(false);
const adminConfig = ref<AdminConfig>({ ...DEFAULT_ADMIN_CONFIG });
const dismissedBannerKey = ref('');
const hideChatInstall = ref(false);
try {
  hideChatInstall.value = localStorage.getItem('ck_hide_chat_install_v1') === '1';
} catch {
  // ignore
}
function hideChatInstallBanner() {
  hideChatInstall.value = true;
  dismissInstallBanner.value = true;
  try {
    localStorage.setItem('ck_hide_chat_install_v1', '1');
  } catch {
    // ignore
  }
}
const mediaProgressMap = ref<Record<string, number>>({});
const mediaChunkBuffers = new Map<string, { total: number; parts: string[]; received: number }>();
const pendingReassembledMedia = new Map<string, string>();
const activeMediaUploads = new Set<string>();
const lastMediaReqAt = new Map<string, number>();
const wallpaperUpdatedAt = ref(0);
const wallpaperChunkId = ref('');
const wallpaperChunkCount = ref(0);
let pendingWallpaperChunkId = '';
let wallpaperDimPublishTimer: number | null = null;

function loadWallpaperMeta(userId: string): { ts: number; chunkId: string; chunkCount: number } {
  try {
    const raw = localStorage.getItem(`ck_wp_meta_${userId}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        ts: Number(parsed?.ts) || 0,
        chunkId: typeof parsed?.chunkId === 'string' ? parsed.chunkId : '',
        chunkCount: Number(parsed?.chunkCount) || 0,
      };
    }
  } catch {
    // ignore
  }
  return { ts: 0, chunkId: '', chunkCount: 0 };
}

function saveWallpaperMeta(userId: string, ts: number, chunkId = '', chunkCount = 0) {
  try {
    localStorage.setItem(`ck_wp_meta_${userId}`, JSON.stringify({ ts, chunkId, chunkCount }));
  } catch {
    // ignore
  }
}

function compareChatMessages(a: ChatMessage, b: ChatMessage): number {
  if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
  return a.id.localeCompare(b.id);
}

function setMediaProgress(msgId: string, pct: number | null) {
  const next = { ...mediaProgressMap.value };
  if (pct === null || pct >= 100) {
    delete next[msgId];
  } else {
    next[msgId] = Math.max(0, Math.min(99, pct));
  }
  mediaProgressMap.value = next;
}

function toWireMessage(msg: ChatMessage): ChatMessage {
  if (msg.p2p) {
    return { ...msg, mediaDataUrl: '', senderAvatar: undefined };
  }
  const isChunked = !!msg.chunked || (!!msg.mediaDataUrl && msg.mediaDataUrl.length > CHUNK_THRESHOLD_CHARS);
  if (!isChunked) return { ...msg, senderAvatar: undefined };
  return {
    ...msg,
    mediaDataUrl: '',
    chunked: true,
    chunkCount: msg.chunkCount || Math.ceil((msg.mediaDataUrl?.length || 0) / MEDIA_CHUNK_SIZE) || undefined,
    senderAvatar: undefined,
  };
}

function applyReassembledMedia(msgId: string, dataUrl: string) {
  if (msgId.startsWith('__wp_')) {
    if (msgId === pendingWallpaperChunkId || msgId === wallpaperChunkId.value) {
      pendingWallpaperChunkId = '';
      chatWallpaperUrl.value = dataUrl;
      saveWallpaperPersistent(dataUrl, currentUser.value?.id);
      pendingReassembledMedia.delete(msgId);
    } else {
      pendingReassembledMedia.set(msgId, dataUrl);
    }
    setMediaProgress(msgId, null);
    return;
  }
  let found = false;
  let changed = false;
  const nextMap: Record<string, ChatMessage[]> = {};
  for (const [peerId, list] of Object.entries(chatsMap.value)) {
    const idx = list.findIndex((m) => m.id === msgId);
    if (idx >= 0) {
      found = true;
      const target = list[idx];
      const isDeadBlob = !!target.mediaDataUrl && target.mediaDataUrl.startsWith('blob:');
      if (!target.mediaDataUrl || isDeadBlob || target.mediaDataUrl.length < dataUrl.length) {
        const nextList = [...list];
        nextList[idx] = { ...target, mediaDataUrl: dataUrl };
        nextMap[peerId] = nextList;
        changed = true;
        continue;
      }
    }
    nextMap[peerId] = list;
  }
  if (!found) {
    // Chunks arrived before the message header (common on initial MQTT retained sync)
    pendingReassembledMedia.set(msgId, dataUrl);
  } else {
    pendingReassembledMedia.delete(msgId);
  }
  if (changed) {
    chatsMap.value = nextMap;
    persistChats();
  }
  setMediaProgress(msgId, null);
}
function dismissBanner() {
  dismissedBannerKey.value = activeBannerKey.value;
  try {
    localStorage.setItem('ck_dismissed_banner_v1', activeBannerKey.value);
  } catch {
    // ignore
  }
}

const activeBannerKey = computed(() =>
  adminConfig.value.bannerEnabled && adminConfig.value.bannerText.trim()
    ? `${adminConfig.value.updatedAt}_${adminConfig.value.bannerText.trim()}`
    : ''
);
const showGlobalBanner = computed(
  () => !!activeBannerKey.value && dismissedBannerKey.value !== activeBannerKey.value
);
const isCurrentUserBanned = computed(
  () =>
    !!currentUser.value &&
    (adminConfig.value.bannedUserIds || []).includes(currentUser.value.id)
);
const isCurrentUserDeleted = computed(
  () =>
    !!currentUser.value &&
    (adminConfig.value.deletedUserIds || []).includes(currentUser.value.id)
);
const excludedUserIds = computed(() => [
  ...new Set([
    ...(adminConfig.value.deletedUserIds || []),
    ...(adminConfig.value.bannedUserIds || []),
  ]),
]);

function applyRemoteAdminConfig(incoming: AdminConfig) {
  if (!incoming || typeof incoming !== 'object') return;
  if (incoming.updatedAt < adminConfig.value.updatedAt) return;
  const merged: AdminConfig = {
    ...DEFAULT_ADMIN_CONFIG,
    ...incoming,
    bannedUserIds: Array.isArray(incoming.bannedUserIds) ? incoming.bannedUserIds : [],
    deletedUserIds: Array.isArray(incoming.deletedUserIds) ? incoming.deletedUserIds : [],
    badges: incoming.badges && typeof incoming.badges === 'object' ? incoming.badges : {},
  };
  adminConfig.value = merged;
  saveAdminConfigPersistent(merged);

  // Honor remote admin unlock signal for local vault lockouts without modifying security.ts
  if (merged.lockClearedAt > 0) {
    try {
      const lockRaw = localStorage.getItem('ck_vault_lock_until_v1') || sessionStorage.getItem('ck_vault_lock_until_v1');
      if (lockRaw) {
        const lockUntil = Number(lockRaw);
        const estimatedSetAt = lockUntil - 24 * 60 * 60 * 1000;
        if (Number.isFinite(lockUntil) && merged.lockClearedAt > estimatedSetAt) {
          localStorage.removeItem('ck_vault_lock_until_v1');
          sessionStorage.removeItem('ck_vault_lock_until_v1');
        }
      }
    } catch {
      // ignore storage limits
    }
  }
}

function handleUpdateAdminConfig(next: AdminConfig) {
  const normalized: AdminConfig = { ...next, updatedAt: Date.now() };
  adminConfig.value = normalized;
  saveAdminConfigPersistent(normalized);
  realtime.publishAdminConfig(normalized);
}

function handleAdminDeleteUser(userId: string) {
  const nextDeleted = Array.from(new Set([...(adminConfig.value.deletedUserIds || []), userId]));
  handleUpdateAdminConfig({ ...adminConfig.value, deletedUserIds: nextDeleted });
  const copy = { ...directory.value };
  delete copy[userId];
  directory.value = copy;
  deleteProfilePersistent(userId);
  realtime.deleteUserProfile(userId);
}

async function handleAdminResetPassword(userId: string, newPassword: string) {
  const existing = directory.value[userId];
  if (!existing || newPassword.length < 4) return;
  const passHash = await hashPassword(newPassword, userId);
  const updated: UserProfile = {
    ...existing,
    passwordHash: passHash,
    updatedAt: Date.now(),
  };
  directory.value = { ...directory.value, [userId]: updated };
  await saveProfilePersistent(updated);
  if (currentUser.value?.id === userId) {
    currentUser.value = updated;
    realtime.setCurrentProfile(updated);
  }
  realtime.publishUserProfile(updated);
  recordClientTelemetry('password_reset', userId, `بازنشانی رمز @${userId}`);
}

function handleAdminSendSystemMsg(targetUserId: string, text: string) {
  const msg: ChatMessage = {
    id: `sys_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    fromId: SYSTEM_USER_ID,
    toId: targetUserId,
    senderName: 'مدیریت زهرا پرنسس',
    kind: 'text',
    text,
    timestamp: Date.now(),
    status: 'sent',
  };
  realtime.publishHistoryMessage(targetUserId, msg);
  realtime.sendInboxPacket(targetUserId, { type: 'message', message: msg });
}

function handleAdminBroadcast(text: string) {
  for (const userId of Object.keys(directory.value)) {
    if (userId === currentUser.value?.id) continue;
    handleAdminSendSystemMsg(userId, text);
  }
}

function handleAdminDeleteAuditEntries(eventIds: string[]) {
  if (!eventIds.length) return;
  const delSet = new Set(eventIds);
  auditEntries.value = auditEntries.value.filter((e) => !delSet.has(e.eventId));
  saveAuditPersistent(auditEntries.value);
  for (const id of eventIds) {
    realtime.deleteAuditEntry(id);
  }
}
const directorySynced = ref(false);

const directory = ref<Record<string, UserProfile>>({});
const rawPresenceMap = ref<Record<string, PresenceInfo>>({});
const nowTick = ref(Date.now());
let presenceTickTimer: number | null = null;
const presenceMap = computed<Record<string, PresenceInfo>>(() => {
  const out: Record<string, PresenceInfo> = {};
  for (const [id, info] of Object.entries(rawPresenceMap.value)) {
    const fresh = info.online && nowTick.value - info.lastSeen < 45_000;
    out[id] = { ...info, online: fresh };
  }
  return out;
});
const typingMap = ref<Record<string, boolean>>({});
const dmTypingTimers: Record<string, number> = {};
const lastRetryByPeer: Record<string, number> = {};
const EDIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour strict edit window

function getRelationStatus(peerId: string): RelationStatus {
  if (!currentUser.value) return 'none';
  if (peerId === currentUser.value.id || peerId === SYSTEM_USER_ID) return 'accepted';
  return relationsMap.value[peerId]?.status || 'none';
}

function canCommunicateWith(peerId: string): boolean {
  if (!currentUser.value || !peerId || peerId === PUBLIC_ROOM_ID) return false;
  if (peerId === currentUser.value.id || peerId === SYSTEM_USER_ID) return true;
  return getRelationStatus(peerId) === 'accepted';
}

const MY_DEVICE_ID = `dev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
const pendingHistoryMsgs = new Map<string, ChatMessage>();
let lastSyncPushAt = 0;

function publishMyAccountState(updatedAt = Date.now()) {
  if (!currentUser.value) return;
  const hasData =
    Object.keys(relationsMap.value).length > 0 ||
    pinnedChatIds.value.length > 0 ||
    Object.keys(chatTimersMap.value).length > 0 ||
    !!chatWallpaperUrl.value;
  if (!hasData) return;
  realtime.publishAccountState(currentUser.value.id, {
    userId: currentUser.value.id,
    relations: relationsMap.value,
    pinnedChatIds: pinnedChatIds.value,
    chatTimersMap: chatTimersMap.value,
    wallpaperDim: settings.value.wallpaperDim ?? 35,
    updatedAt,
  });
}

function replayPendingHistoryMsgs() {
  if (!currentUser.value || pendingHistoryMsgs.size === 0) return;
  const myId = currentUser.value.id;
  for (const [id, msg] of Array.from(pendingHistoryMsgs.entries())) {
    const peerId = msg.fromId === myId ? msg.toId : msg.fromId;
    if (getRelationStatus(peerId) === 'blocked_by_me') {
      pendingHistoryMsgs.delete(id);
      continue;
    }
    const hasOutgoing = (chatsMap.value[peerId] || []).some((m) => m.fromId === myId);
    if (canCommunicateWith(peerId) || hasOutgoing) {
      pendingHistoryMsgs.delete(id);
      if (!canCommunicateWith(peerId) && hasOutgoing) {
        relationsMap.value = {
          ...relationsMap.value,
          [peerId]: {
            peerId,
            status: 'accepted',
            updatedAt: msg.timestamp,
            peerName: msg.senderName || directory.value[peerId]?.displayName,
          },
        };
        persistRelations();
      }
      upsertHistoryMessage(msg, false);
    }
  }
}

function mergeRemoteAccountState(remote: AccountSyncState) {
  if (!currentUser.value || !remote || remote.userId !== currentUser.value.id) return;
  let relChanged = false;
  const nextRels: Record<string, RelationRecord> = { ...relationsMap.value };
  if (remote.relations && typeof remote.relations === 'object') {
    for (const [peerId, rec] of Object.entries(remote.relations)) {
      if (!peerId || !rec || !rec.status) continue;
      const prev = nextRels[peerId];
      if (!prev || (rec.updatedAt || 0) >= (prev.updatedAt || 0)) {
        if (!prev || prev.status !== rec.status || prev.updatedAt !== rec.updatedAt) {
          nextRels[peerId] = rec;
          relChanged = true;
        }
      }
    }
  }
  if (relChanged) {
    relationsMap.value = nextRels;
    persistRelations();
  }
  if (Array.isArray(remote.pinnedChatIds) && remote.pinnedChatIds.length > 0) {
    const mergedPins = Array.from(new Set([...pinnedChatIds.value, ...remote.pinnedChatIds]));
    if (mergedPins.length !== pinnedChatIds.value.length) {
      pinnedChatIds.value = mergedPins;
      savePinnedChatsPersistent(currentUser.value.id, mergedPins);
    }
  }
  if (remote.chatTimersMap && typeof remote.chatTimersMap === 'object') {
    const nextTimers = { ...remote.chatTimersMap, ...chatTimersMap.value };
    chatTimersMap.value = nextTimers;
    saveChatTimersPersistent(currentUser.value.id, nextTimers);
  }
  if (
    typeof remote.wallpaperDim === 'number' &&
    remote.updatedAt > wallpaperUpdatedAt.value &&
    remote.wallpaperDim !== settings.value.wallpaperDim
  ) {
    settings.value = { ...settings.value, wallpaperDim: remote.wallpaperDim };
  }
  replayPendingHistoryMsgs();
}

let didInitialBackfillForUser = '';

async function pushLocalStateToOtherDevices(skipMediaIfLarge = false) {
  if (!currentUser.value) return;
  const now = Date.now();
  if (now - lastSyncPushAt < 8000) return;
  lastSyncPushAt = now;
  const myId = currentUser.value.id;

  publishMyAccountState(now);
  if (chatWallpaperUrl.value || wallpaperUpdatedAt.value > 0) {
    void publishMyWallpaper(wallpaperUpdatedAt.value || now);
  }
  await new Promise((r) => window.setTimeout(r, 150));

  const entries = Object.entries(chatsMap.value);
  const chunkJobs: Array<{ msgId: string; peerId: string; rawMedia: string; ts: number; kind: string }> = [];
  for (const [peerId, list] of entries) {
    if (!Array.isArray(list) || list.length === 0 || peerId === PUBLIC_ROOM_ID) continue;
    const recent = list.slice(-45);
    for (const m of recent) {
      if (m.expiresAt && now >= m.expiresAt) continue;
      const wireMsg = toWireMessage(m);
      realtime.publishHistoryMessage(myId, wireMsg);
      realtime.sendInboxPacket(myId, {
        type: 'message',
        message: wireMsg,
      });
      if (
        m.mediaDataUrl &&
        m.mediaDataUrl.length > CHUNK_THRESHOLD_CHARS &&
        !m.mediaDataUrl.startsWith('blob:') &&
        (!skipMediaIfLarge || m.mediaDataUrl.length <= 14_000_000) &&
        !activeMediaUploads.has(m.id)
      ) {
        chunkJobs.push({ msgId: m.id, peerId, rawMedia: m.mediaDataUrl, ts: m.timestamp, kind: m.kind });
      }
    }
  }
  // Prioritize recent videos & voice notes first, then images/files
  chunkJobs.sort((a, b) => {
    const prioA = a.kind === 'video' || a.kind === 'voice' ? 1 : 0;
    const prioB = b.kind === 'video' || b.kind === 'voice' ? 1 : 0;
    if (prioA !== prioB) return prioB - prioA;
    return b.ts - a.ts;
  });
  for (const job of chunkJobs.slice(0, 10)) {
    if (activeMediaUploads.has(job.msgId) || !currentUser.value || currentUser.value.id !== myId) continue;
    activeMediaUploads.add(job.msgId);
    try {
      await realtime.publishMediaChunks([myId], job.msgId, job.rawMedia);
    } finally {
      activeMediaUploads.delete(job.msgId);
    }
  }
}

function requestMissingMedia(onlyPeerId?: string, force = false, explicitMsgIds?: string[]) {
  if (!currentUser.value) return;
  const myId = currentUser.value.id;
  const now = Date.now();
  const selfIds = new Set<string>();
  const byPeer = new Map<string, Set<string>>();

  const consider = (m: ChatMessage) => {
    if (explicitMsgIds && !explicitMsgIds.includes(m.id)) return;
    if (!m.chunked) return;
    if (m.mediaDataUrl && !m.mediaDataUrl.startsWith('blob:')) return;
    if (m.kind !== 'video' && m.kind !== 'voice' && m.kind !== 'image' && m.kind !== 'file') return;
    const last = lastMediaReqAt.get(m.id) || 0;
    if (!force && now - last < 15_000) return;
    lastMediaReqAt.set(m.id, now);
    selfIds.add(m.id);
    if (m.fromId && m.fromId !== myId && canCommunicateWith(m.fromId)) {
      if (!byPeer.has(m.fromId)) byPeer.set(m.fromId, new Set());
      byPeer.get(m.fromId)!.add(m.id);
    }
  };

  if (onlyPeerId && chatsMap.value[onlyPeerId]) {
    for (const m of chatsMap.value[onlyPeerId]) consider(m);
  } else {
    for (const [pid, list] of Object.entries(chatsMap.value)) {
      if (pid === PUBLIC_ROOM_ID || !Array.isArray(list)) continue;
      for (const m of list.slice(-30)) consider(m);
    }
  }

  if (selfIds.size > 0) {
    realtime.sendInboxPacket(myId, {
      type: 'media_req',
      deviceId: MY_DEVICE_ID,
      requesterId: myId,
      msgIds: Array.from(selfIds).slice(0, 12),
    });
  }
  for (const [peerId, ids] of byPeer.entries()) {
    realtime.sendInboxPacket(peerId, {
      type: 'media_req',
      deviceId: MY_DEVICE_ID,
      requesterId: myId,
      msgIds: Array.from(ids).slice(0, 10),
    });
  }
}

async function fulfillMediaRequest(msgIds: string[], requesterId?: string) {
  if (!currentUser.value || !Array.isArray(msgIds) || msgIds.length === 0) return;
  const myId = currentUser.value.id;
  const idSet = new Set(msgIds);
  const targetOwners = requesterId && requesterId !== myId ? [myId, requesterId] : [myId];

  const found: ChatMessage[] = [];
  for (const [pid, list] of Object.entries(chatsMap.value)) {
    if (pid === PUBLIC_ROOM_ID || !Array.isArray(list)) continue;
    for (const m of list) {
      if (idSet.has(m.id) && m.mediaDataUrl && !m.mediaDataUrl.startsWith('blob:')) {
        found.push(m);
        idSet.delete(m.id);
      }
    }
  }
  for (const m of found) {
    if (!currentUser.value || currentUser.value.id !== myId) return;
    if (m.mediaDataUrl!.length <= CHUNK_THRESHOLD_CHARS) {
      const wire = { ...m, senderAvatar: undefined };
      for (const owner of targetOwners) {
        realtime.publishHistoryMessage(owner, wire);
        realtime.sendInboxPacket(owner, { type: 'message', message: wire });
      }
      continue;
    }
    if (activeMediaUploads.has(m.id)) continue;
    activeMediaUploads.add(m.id);
    setMediaProgress(m.id, 1);
    try {
      await realtime.publishMediaChunks(targetOwners, m.id, m.mediaDataUrl!, (pct) => {
        setMediaProgress(m.id, pct);
      });
    } finally {
      activeMediaUploads.delete(m.id);
      setMediaProgress(m.id, null);
    }
  }
}

function persistRelations() {
  if (!currentUser.value) return;
  saveRelationshipsPersistent(currentUser.value.id, relationsMap.value);
}

function setRelation(peerId: string, status: RelationStatus, timestamp = Date.now(), peerName?: string) {
  if (!currentUser.value || !peerId || peerId === currentUser.value.id || peerId === PUBLIC_ROOM_ID) return;
  const prev = relationsMap.value[peerId];
  relationsMap.value = {
    ...relationsMap.value,
    [peerId]: {
      peerId,
      status,
      updatedAt: timestamp,
      peerName: peerName || prev?.peerName || directory.value[peerId]?.displayName,
    },
  };
  persistRelations();
  publishMyAccountState(timestamp);
  replayPendingHistoryMsgs();
}

function applyIncomingRelation(packet: RelationWirePacket) {
  if (!currentUser.value || !packet || !packet.fromId || packet.fromId === currentUser.value.id) return;
  const peerId = packet.fromId;
  const prev = relationsMap.value[peerId];
  // Ignore stale updates
  if (prev && packet.timestamp && packet.timestamp < prev.updatedAt) return;

  if (packet.status === 'blocked') {
    // Never overwrite my own block decision with peer's
    if (prev?.status === 'blocked_by_me') return;
    setRelation(peerId, 'blocked_by_peer', packet.timestamp || Date.now(), packet.fromName);
    setPeerTyping(peerId, false);
    return;
  }

  if (packet.status === 'unblocked') {
    if (prev?.status === 'blocked_by_peer') {
      setRelation(peerId, 'none', packet.timestamp || Date.now(), packet.fromName);
    }
    return;
  }

  if (packet.status === 'accepted') {
    if (prev?.status === 'blocked_by_me') return;
    setRelation(peerId, 'accepted', packet.timestamp || Date.now(), packet.fromName);
    ensurePeerConversation(peerId);
    playUiTone('connect', settings.value.soundEnabled);
    return;
  }

  if (packet.status === 'pending') {
    if (prev?.status === 'blocked_by_me' || prev?.status === 'accepted') return;
    setRelation(peerId, 'pending_in', packet.timestamp || Date.now(), packet.fromName);
    ensurePeerConversation(peerId);
    if (Date.now() - (packet.timestamp || 0) < 60_000) {
      playUiTone('message', settings.value.soundEnabled);
      if (settings.value.vibrationEnabled && navigator.vibrate) navigator.vibrate(60);
    }
  }
}

function sendChatRequest(peerId: string) {
  if (!currentUser.value || !peerId || peerId === currentUser.value.id || peerId === PUBLIC_ROOM_ID) return;
  const current = getRelationStatus(peerId);
  if (current === 'accepted' || current === 'blocked_by_me' || current === 'blocked_by_peer' || current === 'pending_out') {
    return;
  }
  const now = Date.now();
  setRelation(peerId, 'pending_out', now);
  ensurePeerConversation(peerId);
  realtime.publishRelation(peerId, {
    fromId: currentUser.value.id,
    toId: peerId,
    status: 'pending',
    fromName: currentUser.value.displayName,
    timestamp: now,
  });
  playUiTone('send', settings.value.soundEnabled);
}

function acceptChatRequest(peerId: string) {
  if (!currentUser.value || !peerId || peerId === currentUser.value.id || peerId === PUBLIC_ROOM_ID) return;
  const now = Date.now();
  setRelation(peerId, 'accepted', now);
  ensurePeerConversation(peerId);
  realtime.publishRelation(peerId, {
    fromId: currentUser.value.id,
    toId: peerId,
    status: 'accepted',
    fromName: currentUser.value.displayName,
    timestamp: now,
  });
  playUiTone('connect', settings.value.soundEnabled);
}

function rejectAndBlockUser(peerId: string) {
  if (!currentUser.value || !peerId || peerId === currentUser.value.id || peerId === PUBLIC_ROOM_ID) return;
  const now = Date.now();
  setRelation(peerId, 'blocked_by_me', now);
  setPeerTyping(peerId, false);
  realtime.publishRelation(peerId, {
    fromId: currentUser.value.id,
    toId: peerId,
    status: 'blocked',
    fromName: currentUser.value.displayName,
    timestamp: now,
  });
}

function unblockUser(peerId: string) {
  if (!currentUser.value || !peerId || peerId === currentUser.value.id || peerId === PUBLIC_ROOM_ID) return;
  if (getRelationStatus(peerId) !== 'blocked_by_me') return;
  const now = Date.now();
  setRelation(peerId, 'none', now);
  realtime.publishRelation(peerId, {
    fromId: currentUser.value.id,
    toId: peerId,
    status: 'unblocked',
    fromName: currentUser.value.displayName,
    timestamp: now,
  });
}

const incomingRequestsCount = computed(
  () => Object.values(relationsMap.value).filter((r) => r.status === 'pending_in').length
);

function isCurrentlyViewingPeer(peerId: string): boolean {
  if (!peerId) return false;
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return false;
  return activeTab.value === 'chats' && activePeerId.value === peerId;
}

function applySeenCursor(peerId: string, seenUpTo: number) {
  if (!currentUser.value || !peerId || !seenUpTo) return;
  const prev = seenCursors.value[peerId] || 0;
  if (seenUpTo > prev) {
    seenCursors.value = { ...seenCursors.value, [peerId]: seenUpTo };
  }
  const effectiveUpTo = Math.max(prev, seenUpTo);
  const list = chatsMap.value[peerId];
  if (!list || !list.length) return;
  let changed = false;
  const nextList = list.map((m) => {
    if (m.fromId === currentUser.value!.id && m.status !== 'seen' && m.timestamp <= effectiveUpTo) {
      changed = true;
      return { ...m, status: 'seen' as const };
    }
    return m;
  });
  if (changed) {
    chatsMap.value = { ...chatsMap.value, [peerId]: nextList };
    persistChats();
  }
}

function markConversationSeen(peerId: string) {
  if (!currentUser.value || !peerId || peerId === PUBLIC_ROOM_ID || peerId === currentUser.value.id) return;
  const prevMsgs = chatsMap.value[peerId] || [];
  const unseenMsgs = prevMsgs.filter((m) => m.fromId === peerId && m.status !== 'seen');
  const hadUnread = !!unreadMap.value[peerId];

  if (hadUnread) {
    unreadMap.value = { ...unreadMap.value, [peerId]: 0 };
  }

  if (unseenMsgs.length > 0) {
    const unseenIds = unseenMsgs.map((m) => m.id);
    const unseenSet = new Set(unseenIds);
    const maxTs = unseenMsgs.reduce((acc, m) => Math.max(acc, m.timestamp), 0);
    chatsMap.value = {
      ...chatsMap.value,
      [peerId]: prevMsgs.map((m) => (unseenSet.has(m.id) ? { ...m, status: 'seen' } : m)),
    };
    persistChats();
    realtime.sendInboxPacket(peerId, {
      type: 'ack',
      messageIds: unseenIds,
      fromId: currentUser.value.id,
      toId: peerId,
      status: 'seen',
    });
    if (maxTs > 0) {
      realtime.publishSeenCursor(peerId, maxTs);
    }
  } else if (hadUnread) {
    persistChats();
  }
}

async function publishMyWallpaper(updatedAt = wallpaperUpdatedAt.value || Date.now()) {
  if (!currentUser.value) return;
  const myId = currentUser.value.id;
  const dataUrl = chatWallpaperUrl.value || '';
  const dim = settings.value.wallpaperDim ?? 35;
  const isChunked = dataUrl.length > CHUNK_THRESHOLD_CHARS && !dataUrl.startsWith('blob:');
  if (isChunked) {
    const chunkId = `__wp_${updatedAt}`;
    const chunkCount = Math.ceil(dataUrl.length / MEDIA_CHUNK_SIZE);
    wallpaperChunkId.value = chunkId;
    wallpaperChunkCount.value = chunkCount;
    saveWallpaperMeta(myId, updatedAt, chunkId, chunkCount);
    realtime.publishWallpaperState(myId, {
      userId: myId,
      dataUrl: '',
      dim,
      updatedAt,
      chunked: true,
      chunkId,
      chunkCount,
    });
    if (!activeMediaUploads.has(chunkId)) {
      activeMediaUploads.add(chunkId);
      try {
        await realtime.publishMediaChunks([myId], chunkId, dataUrl);
      } finally {
        activeMediaUploads.delete(chunkId);
      }
    }
  } else {
    wallpaperChunkId.value = '';
    wallpaperChunkCount.value = 0;
    saveWallpaperMeta(myId, updatedAt, '', 0);
    realtime.publishWallpaperState(myId, {
      userId: myId,
      dataUrl,
      dim,
      updatedAt,
    });
  }
}

function handleUpdateWallpaper(dataUrl: string) {
  const prevChunkId = wallpaperChunkId.value;
  const prevChunkCount = wallpaperChunkCount.value;
  const ts = Date.now();
  chatWallpaperUrl.value = dataUrl;
  wallpaperUpdatedAt.value = ts;
  pendingWallpaperChunkId = '';
  saveWallpaperPersistent(dataUrl, currentUser.value?.id);
  if (currentUser.value) {
    if (prevChunkId && prevChunkCount > 0) {
      realtime.deleteMediaChunks(currentUser.value.id, prevChunkId, prevChunkCount);
    }
    void publishMyWallpaper(ts);
  }
}

function applyRemoteWallpaperState(incoming: WallpaperSyncState) {
  if (!currentUser.value || !incoming || incoming.userId !== currentUser.value.id) return;
  if (incoming.updatedAt < wallpaperUpdatedAt.value) return;
  wallpaperUpdatedAt.value = incoming.updatedAt;
  if (typeof incoming.dim === 'number' && incoming.dim !== settings.value.wallpaperDim) {
    settings.value = { ...settings.value, wallpaperDim: incoming.dim };
  }
  if (incoming.chunked && incoming.chunkId) {
    wallpaperChunkId.value = incoming.chunkId;
    wallpaperChunkCount.value = incoming.chunkCount || 0;
    saveWallpaperMeta(currentUser.value.id, incoming.updatedAt, incoming.chunkId, incoming.chunkCount || 0);
    const cached = pendingReassembledMedia.get(incoming.chunkId);
    if (cached) {
      pendingReassembledMedia.delete(incoming.chunkId);
      pendingWallpaperChunkId = '';
      chatWallpaperUrl.value = cached;
      saveWallpaperPersistent(cached, currentUser.value.id);
    } else {
      pendingWallpaperChunkId = incoming.chunkId;
    }
    return;
  }
  pendingWallpaperChunkId = '';
  wallpaperChunkId.value = '';
  wallpaperChunkCount.value = 0;
  const nextUrl = incoming.dataUrl || '';
  chatWallpaperUrl.value = nextUrl;
  saveWallpaperPersistent(nextUrl, currentUser.value.id);
  saveWallpaperMeta(currentUser.value.id, incoming.updatedAt, '', 0);
}

let lastIdentitySyncAt = 0;

function syncOwnIdentityAndPendingRelations(force = false) {
  if (!currentUser.value) return;
  const now = Date.now();
  if (!force && now - lastIdentitySyncAt < 25_000) return;
  lastIdentitySyncAt = now;
  const me = currentUser.value;
  realtime.setCurrentProfile(me);
  realtime.publishUserProfile(me);
  for (const rel of Object.values(relationsMap.value)) {
    if (!rel || !rel.peerId || rel.peerId === me.id || rel.peerId === PUBLIC_ROOM_ID) continue;
    if (rel.status === 'pending_out') {
      realtime.publishRelation(
        rel.peerId,
        {
          fromId: me.id,
          toId: rel.peerId,
          status: 'pending',
          fromName: me.displayName,
          timestamp: rel.updatedAt || now,
        },
        true
      );
    }
  }
}

function handleForegroundVisibility() {
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
  realtime.refreshDirectoryAndRelations();
  syncOwnIdentityAndPendingRelations();
  if (activeTab.value === 'chats' && activePeerId.value && activePeerId.value !== PUBLIC_ROOM_ID) {
    markConversationSeen(activePeerId.value);
    requestMissingMedia(activePeerId.value);
  }
}

function setPeerTyping(peerId: string, isTyping: boolean) {
  if (!peerId) return;
  if (dmTypingTimers[peerId]) {
    window.clearTimeout(dmTypingTimers[peerId]);
    delete dmTypingTimers[peerId];
  }
  if (!isTyping) {
    if (typingMap.value[peerId]) {
      typingMap.value = { ...typingMap.value, [peerId]: false };
    }
    return;
  }
  typingMap.value = { ...typingMap.value, [peerId]: true };
  dmTypingTimers[peerId] = window.setTimeout(() => {
    delete dmTypingTimers[peerId];
    if (typingMap.value[peerId]) {
      typingMap.value = { ...typingMap.value, [peerId]: false };
    }
  }, 3500);
}

function clearPublicTyping(fromId: string) {
  const prev = publicTypingUsers.value[fromId];
  if (!prev) return;
  window.clearTimeout(prev.timer);
  const copy = { ...publicTypingUsers.value };
  delete copy[fromId];
  publicTypingUsers.value = copy;
}

function retryPendingMessagesForPeer(peerId: string) {
  if (!currentUser.value || !canCommunicateWith(peerId) || peerId === currentUser.value.id) return;
  const now = Date.now();
  if (now - (lastRetryByPeer[peerId] || 0) < 4000) return;
  const list = chatsMap.value[peerId];
  if (!list || !list.length) return;
  const pending = list
    .filter((m) => m.fromId === currentUser.value!.id && m.status === 'sent' && now - m.timestamp < 86_400_000)
    .slice(-15);
  if (!pending.length) return;
  lastRetryByPeer[peerId] = now;
  const lightProfile: UserProfile = { ...currentUser.value, avatarDataUrl: '' };
  for (const m of pending) {
    const wireMsg = toWireMessage(m);
    realtime.publishHistoryMessage(peerId, wireMsg);
    realtime.sendInboxPacket(peerId, {
      type: 'message',
      message: wireMsg,
      senderProfile: lightProfile,
    });
  }
}

function retryAllPendingMessages() {
  if (!currentUser.value) return;
  for (const peerId of Object.keys(chatsMap.value)) {
    retryPendingMessagesForPeer(peerId);
  }
}
const publicTypingUsers = ref<Record<string, { name: string; timer: number }>>({});
const chatsMap = ref<Record<string, ChatMessage[]>>({});
const publicMessages = ref<ChatMessage[]>([]);
const publicUnread = ref(0);
const unreadMap = ref<Record<string, number>>({});
const seenCursors = ref<Record<string, number>>({});
const chatWallpaperUrl = ref<string>('');
const relationsMap = ref<Record<string, RelationRecord>>({});
const pinnedChatIds = ref<string[]>([]);
const chatTimersMap = ref<Record<string, number>>({});
const localCallStream = shallowRef<MediaStream | null>(null);
const remoteCallStream = shallowRef<MediaStream | null>(null);
let expiryTimer: number | null = null;
const callsLog = ref<CallRecord[]>([]);
const auditEntries = ref<AuditEntry[]>(loadAuditLogSync());
const connectionState = ref<ConnectionState>('connecting');
const connectedEndpoint = ref('');
const installHelpModal = ref<'none' | 'ios' | 'inapp' | 'manual'>('none');
const installLinkCopied = ref(false);
const dismissInstallBanner = ref(false);

const { canPromptInstall, isInstalled, isNetworkOnline, triggerInstall } = usePWAInstall();
const t = computed(() => COPY[settings.value.lang]);

const realtime = new ChatKingRealtime();
const voiceEngine = new VoiceCallEngine();
const p2pEngine = new P2PFileTransferEngine();
const localP2PFiles = new Map<string, File>();
const p2pMediaUrls = ref<Record<string, string>>({});
const p2pTransfers = ref<Record<string, P2PTransferState>>({});
const p2pSavedToDisk = ref<Record<string, boolean>>({});
const cloudUploads = ref<Record<string, CloudUploadProgress>>({});
let deletedForMeIds = new Set<string>();

function loadDeletedForMe(userId: string) {
  try {
    const raw = localStorage.getItem(`ck_del_me_${userId}`);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        deletedForMeIds = new Set(arr.filter((x) => typeof x === 'string'));
        return;
      }
    }
  } catch {
    // ignore
  }
  deletedForMeIds = new Set();
}

function markDeletedForMe(userId: string, msgId: string) {
  deletedForMeIds.add(msgId);
  try {
    const list = Array.from(deletedForMeIds).slice(-600);
    localStorage.setItem(`ck_del_me_${userId}`, JSON.stringify(list));
  } catch {
    // ignore
  }
}

function revokeP2PUrl(msgId: string, purgeBlob = true) {
  const url = p2pMediaUrls.value[msgId];
  if (url) {
    try { URL.revokeObjectURL(url); } catch {}
    const next = { ...p2pMediaUrls.value };
    delete next[msgId];
    p2pMediaUrls.value = next;
  }
  localP2PFiles.delete(msgId);
  if (purgeBlob) {
    void deleteMediaBlobPersistent(msgId);
  }
}

const autoDirectAttemptAt = new Map<string, number>();
const directFallbackTimers = new Map<string, number>();

function clearDirectFallbackTimer(msgId: string) {
  const t = directFallbackTimers.get(msgId);
  if (t !== undefined) {
    window.clearTimeout(t);
    directFallbackTimers.delete(msgId);
  }
}

function isDirectOnlyMessage(msg: ChatMessage): boolean {
  return !!msg.p2p && !msg.cloudUrl && !!msg.directOnly;
}

async function hydrateSavedP2PBlobs(onlyPeerId?: string) {
  const peers = onlyPeerId ? [onlyPeerId] : Object.keys(chatsMap.value);
  for (const pid of peers) {
    if (pid === PUBLIC_ROOM_ID) continue;
    const list = chatsMap.value[pid] || [];
    for (const m of list.slice(-60)) {
      if (!m.p2p || m.cloudUrl || p2pMediaUrls.value[m.id]) continue;
      const stored = await loadMediaBlobPersistent(m.id);
      if (stored && !p2pMediaUrls.value[m.id]) {
        const url = URL.createObjectURL(stored.blob);
        p2pMediaUrls.value = { ...p2pMediaUrls.value, [m.id]: url };
      }
    }
  }
}

async function autoRequestDirectFile(msg: ChatMessage) {
  if (!currentUser.value || !isDirectOnlyMessage(msg)) return;
  const myId = currentUser.value.id;
  // Sender device already owns the file; other devices on same account or peer should receive it
  if (msg.fromId === myId && (!msg.senderDeviceId || msg.senderDeviceId === MY_DEVICE_ID)) return;
  if (p2pMediaUrls.value[msg.id] || p2pSavedToDisk.value[msg.id]) return;
  if (p2pEngine.isTransferActive(msg.id)) return;

  // Check IndexedDB first in case it's already saved locally from a previous session
  const stored = await loadMediaBlobPersistent(msg.id);
  if (stored) {
    if (!p2pMediaUrls.value[msg.id]) {
      const url = URL.createObjectURL(stored.blob);
      p2pMediaUrls.value = { ...p2pMediaUrls.value, [msg.id]: url };
    }
    return;
  }

  // Only attempt WebRTC when sender is online (or same-account self-sync)
  const senderOnline = msg.fromId === myId || !!presenceMap.value[msg.fromId]?.online;
  if (!senderOnline) return;

  const now = Date.now();
  const lastTry = autoDirectAttemptAt.get(msg.id) || 0;
  if (now - lastTry < 15_000) return;
  autoDirectAttemptAt.set(msg.id, now);

  requestP2PFile(msg);
}

function autoRequestPendingDirectFiles(onlyPeerId?: string) {
  if (!currentUser.value) return;
  const peers = onlyPeerId ? [onlyPeerId] : Object.keys(chatsMap.value);
  for (const pid of peers) {
    if (pid === PUBLIC_ROOM_ID) continue;
    const list = chatsMap.value[pid] || [];
    for (const m of list.slice(-25)) {
      if (isDirectOnlyMessage(m)) {
        void autoRequestDirectFile(m);
      }
    }
  }
}

function notifyPeerDirectFilesReady(peerId: string) {
  if (!currentUser.value || !peerId || peerId === PUBLIC_ROOM_ID) return;
  const myId = currentUser.value.id;
  const list = chatsMap.value[peerId] || [];
  const pendingIds = list
    .slice(-20)
    .filter((m) => m.fromId === myId && isDirectOnlyMessage(m))
    .map((m) => m.id);
  if (pendingIds.length > 0) {
    realtime.sendInboxPacket(peerId, {
      type: 'direct_ready',
      fromId: myId,
      deviceId: MY_DEVICE_ID,
      msgIds: pendingIds,
    });
  }
}

p2pEngine.getLocalFile = async (msgId) => {
  const cached = localP2PFiles.get(msgId);
  if (cached) {
    return {
      blob: cached,
      name: cached.name || 'file',
      mime: cached.type || 'application/octet-stream',
    };
  }
  const stored = await loadMediaBlobPersistent(msgId);
  if (stored) return stored;
  return undefined;
};
p2pEngine.onSignal = (targetUserId, packet) => {
  realtime.sendRTCSignal(targetUserId, packet);
};
p2pEngine.onProgress = (state) => {
  p2pTransfers.value = { ...p2pTransfers.value, [state.msgId]: state };
  if (state.phase === 'transferring' && state.bytesDone > 0) {
    clearDirectFallbackTimer(state.msgId);
  } else if (state.phase === 'done' || state.phase === 'canceled') {
    clearDirectFallbackTimer(state.msgId);
  } else if (state.phase === 'error' && state.direction === 'send') {
    clearDirectFallbackTimer(state.msgId);
    const file = localP2PFiles.get(state.msgId);
    if (file && !cloudUploads.value[state.msgId] && !activeMediaUploads.has(state.msgId)) {
      for (const [peerId, list] of Object.entries(chatsMap.value)) {
        const idx = list.findIndex((m) => m.id === state.msgId);
        if (idx >= 0) {
          const copy = [...list];
          copy[idx] = { ...list[idx], directOnly: undefined };
          chatsMap.value = { ...chatsMap.value, [peerId]: copy };
          persistChats();
          if (file.size <= MAX_SYNC_MEDIA_BYTES) {
            void fallbackToInlineMqtt(peerId, state.msgId, file);
          } else {
            void startCloudUpload(peerId, state.msgId, file);
          }
          break;
        }
      }
    }
  }
};
p2pEngine.onFileReceived = (msgId, blob, fileName, savedToDisk) => {
  if (savedToDisk) {
    p2pSavedToDisk.value = { ...p2pSavedToDisk.value, [msgId]: true };
    return;
  }
  if (!blob) return;
  void saveMediaBlobPersistent(msgId, blob, {
    name: fileName || 'file',
    mime: blob.type || 'application/octet-stream',
  });
  const oldUrl = p2pMediaUrls.value[msgId];
  if (oldUrl) {
    try { URL.revokeObjectURL(oldUrl); } catch {}
  }
  const url = URL.createObjectURL(blob);
  p2pMediaUrls.value = { ...p2pMediaUrls.value, [msgId]: url };
  // Auto-save non-video files once download completes
  const isVideo = blob.type.startsWith('video/');
  if (!isVideo) {
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName || 'file';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch {
      // ignore; user can tap the download button manually
    }
  }
};

async function fallbackToInlineMqtt(peerId: string, msgId: string, file: File) {
  if (!currentUser.value) return;
  const myId = currentUser.value.id;
  const isSelf = peerId === myId;
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('read_failed'));
    reader.readAsDataURL(file);
  });
  if (!currentUser.value || currentUser.value.id !== myId) return;
  const cleanUrl = dataUrl.replace(/^(data:[^;,]+);[^,]*;base64,/, '$1;base64,');
  const chunkCount = Math.ceil(cleanUrl.length / MEDIA_CHUNK_SIZE);
  const list = chatsMap.value[peerId] || [];
  const idx = list.findIndex((m) => m.id === msgId);
  if (idx < 0) return;
  const updated: ChatMessage = {
    ...list[idx],
    p2p: undefined,
    directOnly: undefined,
    mediaDataUrl: cleanUrl,
    chunked: true,
    chunkCount,
  };
  const nextList = [...list];
  nextList[idx] = updated;
  chatsMap.value = { ...chatsMap.value, [peerId]: nextList };
  persistChats();
  const wireMsg = toWireMessage(updated);
  const owners = isSelf ? [myId] : [myId, peerId];
  realtime.publishHistoryMessage(myId, wireMsg);
  realtime.sendInboxPacket(myId, { type: 'message', message: wireMsg });
  if (!isSelf) {
    realtime.publishHistoryMessage(peerId, wireMsg);
    realtime.sendInboxPacket(peerId, { type: 'message', message: wireMsg });
  }
  const nextCloud = { ...cloudUploads.value };
  delete nextCloud[msgId];
  cloudUploads.value = nextCloud;
  activeMediaUploads.add(msgId);
  setMediaProgress(msgId, 1);
  try {
    await realtime.publishMediaChunks(owners, msgId, cleanUrl, (pct) => setMediaProgress(msgId, pct));
  } finally {
    activeMediaUploads.delete(msgId);
    setMediaProgress(msgId, null);
  }
}

async function startCloudUpload(peerId: string, msgId: string, file: File) {
  if (!currentUser.value) return;
  const myId = currentUser.value.id;
  const isSelf = peerId === myId;
  try {
    const downloadUrl = await uploadLargeFileToCloud(msgId, file, (progress) => {
      cloudUploads.value = { ...cloudUploads.value, [msgId]: progress };
    });
    if (!currentUser.value || currentUser.value.id !== myId) return;
    const list = chatsMap.value[peerId] || [];
    const idx = list.findIndex((m) => m.id === msgId);
    if (idx < 0) return;
    const updated: ChatMessage = { ...list[idx], directOnly: undefined, cloudUrl: downloadUrl };
    const nextList = [...list];
    nextList[idx] = updated;
    chatsMap.value = { ...chatsMap.value, [peerId]: nextList };
    persistChats();

    const wireMsg = toWireMessage(updated);
    realtime.publishHistoryMessage(myId, wireMsg);
    realtime.sendInboxPacket(myId, { type: 'message', message: wireMsg });
    if (!isSelf) {
      realtime.publishHistoryMessage(peerId, wireMsg);
      realtime.sendInboxPacket(peerId, { type: 'message', message: wireMsg });
    }
  } catch (err) {
    // If upload fails for a file <= MAX_SYNC_MEDIA_BYTES (not canceled), automatically fall back to fast MQTT chunks
    const wasCanceled = err instanceof Error && err.message === 'canceled';
    if (!wasCanceled && file.size <= MAX_SYNC_MEDIA_BYTES && currentUser.value?.id === myId) {
      try {
        await fallbackToInlineMqtt(peerId, msgId, file);
      } catch {
        // Error state remains visible in cloudUploads for manual retry
      }
    }
  }
}

function retryCloudUpload(msgId: string) {
  if (!currentUser.value || !activePeerId.value) return;
  const file = localP2PFiles.get(msgId);
  if (!file) return;
  void startCloudUpload(activePeerId.value, msgId, file);
}

function sendP2PFile(file: File, kind: 'video' | 'file', caption: string) {
  if (!currentUser.value || !activePeerId.value) return;
  const peerId = activePeerId.value;
  const myId = currentUser.value.id;
  const isSelf = peerId === myId;
  if (peerId === PUBLIC_ROOM_ID || peerId === SYSTEM_USER_ID) return;
  if (isCurrentUserBanned.value || isCurrentUserDeleted.value) return;
  if (!isSelf && !canCommunicateWith(peerId)) return;

  const existingList = chatsMap.value[peerId] || [];
  const lastTs = existingList.length ? existingList[existingList.length - 1].timestamp : 0;
  const sendTs = Math.max(Date.now(), lastTs + 1);
  const msgId = `msg_${sendTs}_${Math.random().toString(36).slice(2, 7)}`;

  localP2PFiles.set(msgId, file);
  void saveMediaBlobPersistent(msgId, file, {
    name: file.name,
    mime: file.type || 'application/octet-stream',
  });
  const previewUrl = URL.createObjectURL(file);
  p2pMediaUrls.value = { ...p2pMediaUrls.value, [msgId]: previewUrl };

  const peerIsOnline = !isSelf && !!presenceMap.value[peerId]?.online;
  const tryDirectFirst = peerIsOnline && file.size <= DIRECT_MAX_BYTES;
  const msg: ChatMessage = {
    id: msgId,
    fromId: myId,
    toId: peerId,
    senderName: currentUser.value.displayName,
    kind,
    text: caption,
    p2p: true,
    directOnly: tryDirectFirst || undefined,
    fileName: file.name,
    fileSize: formatByteSize(file.size),
    fileBytes: file.size,
    fileMime: file.type || 'application/octet-stream',
    senderDeviceId: MY_DEVICE_ID,
    timestamp: sendTs,
    ttlSec: chatTimersMap.value[peerId] || undefined,
    expiresAt: chatTimersMap.value[peerId] ? sendTs + chatTimersMap.value[peerId] * 1000 : undefined,
    status: isSelf ? 'seen' : 'sent',
  };

  playUiTone('send', settings.value.soundEnabled);
  ensurePeerConversation(peerId);
  chatsMap.value = {
    ...chatsMap.value,
    [peerId]: [...(chatsMap.value[peerId] || []), msg].sort(compareChatMessages),
  };
  persistChats();

  const wireMsg = toWireMessage(msg);
  if (!isSelf) {
    const lightProfile: UserProfile = { ...currentUser.value, avatarDataUrl: '' };
    realtime.sendInboxPacket(peerId, {
      type: 'message',
      message: wireMsg,
      senderProfile: lightProfile,
    });
    realtime.publishHistoryMessage(peerId, wireMsg);
  }
  realtime.sendInboxPacket(myId, { type: 'message', message: wireMsg });
  realtime.publishHistoryMessage(myId, wireMsg);

  // When peer is online (<= 100 MB), try instant direct WebRTC first with automatic 8s offline/NAT fallback
  if (tryDirectFirst) {
    realtime.sendInboxPacket(peerId, {
      type: 'direct_ready',
      fromId: myId,
      deviceId: MY_DEVICE_ID,
      msgIds: [msgId],
    });
    const timer = window.setTimeout(() => {
      directFallbackTimers.delete(msgId);
      if (!currentUser.value || currentUser.value.id !== myId) return;
      const tState = p2pTransfers.value[msgId];
      if (tState?.phase === 'done' || tState?.phase === 'canceled') return;
      if (tState?.phase === 'transferring' && (tState.bytesDone || 0) > 0) return;

      p2pEngine.cancelTransfer(msgId);
      // Clear directOnly so message updates to offline-capable delivery
      const list = chatsMap.value[peerId] || [];
      const idx = list.findIndex((m) => m.id === msgId);
      if (idx < 0) return;
      const cleared: ChatMessage = { ...list[idx], directOnly: undefined };
      const copy = [...list];
      copy[idx] = cleared;
      chatsMap.value = { ...chatsMap.value, [peerId]: copy };
      persistChats();

      if (file.size <= MAX_SYNC_MEDIA_BYTES) {
        void fallbackToInlineMqtt(peerId, msgId, file);
      } else {
        void startCloudUpload(peerId, msgId, file);
      }
    }, 8000);
    directFallbackTimers.set(msgId, timer);
    return;
  }

  // Recipient offline (or > 100 MB): immediately deliver so sending never gets stuck waiting!
  if (file.size <= MAX_SYNC_MEDIA_BYTES) {
    void fallbackToInlineMqtt(peerId, msgId, file);
  } else {
    void startCloudUpload(peerId, msgId, file);
  }
}

function requestP2PFile(msg: ChatMessage) {
  if (!currentUser.value || !msg.p2p) return;
  p2pEngine.setIdentity(currentUser.value.id, MY_DEVICE_ID);
  void p2pEngine.requestFile(
    msg.id,
    msg.fromId,
    msg.fileName || (msg.kind === 'video' ? 'video.mp4' : 'file'),
    msg.fileBytes || 0,
    msg.fileMime || 'application/octet-stream',
    msg.senderDeviceId
  );
}

function cancelP2PTransfer(msgId: string) {
  clearDirectFallbackTimer(msgId);
  cancelCloudUpload(msgId);
  p2pEngine.cancelTransfer(msgId);
}

let pendingIncomingOffer: RTCSignalPacket | null = null;
let callDurationTimer: number | null = null;

const callState = ref<ActiveCallState>({
  callId: '',
  peerId: '',
  peerName: '',
  peerAvatar: '',
  direction: 'outgoing',
  callType: 'audio',
  cameraOff: false,
  phase: 'idle',
  startedAt: null,
  durationSec: 0,
  muted: false,
  speakerBoost: true,
  errorMsg: '',
  spectrum: Array(12).fill(18),
});

const publicTypingLabel = computed(() => {
  const names = Object.values(publicTypingUsers.value).map((x) => x.name);
  if (!names.length) return '';
  return settings.value.lang === 'fa'
    ? `${names[0]} در حال نوشتن...`
    : `${names[0]} is typing...`;
});

const memberCount = computed(() => {
  const ids = new Set(Object.keys(directory.value));
  if (currentUser.value) ids.add(currentUser.value.id);
  return Math.max(1, ids.size);
});

const onlineCount = computed(() => {
  let count = 0;
  for (const [id, info] of Object.entries(presenceMap.value)) {
    if (info?.online && id !== currentUser.value?.id) count++;
  }
  return count + (currentUser.value && connectionState.value === 'connected' ? 1 : 0);
});

function applyDomTheme() {
  const root = document.documentElement;
  if (settings.value.theme === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
  root.setAttribute('data-accent', settings.value.accent);
  root.lang = settings.value.lang;
  root.dir = settings.value.lang === 'fa' ? 'rtl' : 'ltr';
}

watch(
  settings,
  (val) => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(val));
    applyDomTheme();
  },
  { deep: true, immediate: true }
);

function saveAuditEntry(entry: AuditEntry) {
  if (!auditEntries.value.some((e) => e.eventId === entry.eventId)) {
    auditEntries.value = [entry, ...auditEntries.value].slice(0, 800);
    saveAuditPersistent(auditEntries.value);
  }
}

function recordClientTelemetry(type: AuditEventType, userId = '', displayName = '') {
  const entry: AuditEntry = {
    eventId: `${Date.now()}_${type}_${Math.random().toString(36).slice(2, 7)}`,
    type,
    userId,
    displayName,
    device: detectDeviceSummary(),
    screen: `${window.innerWidth}x${window.innerHeight}`,
    timestamp: Date.now(),
  };
  saveAuditEntry(entry);
  realtime.publishAuditEntry(entry);
}

async function checkSecretRoute() {
  const matched = await isSecretAdminHash(window.location.hash);
  if (matched) {
    if (isVaultLockedOut()) {
      ejectToPublicRoot();
      isAdminVaultRoute.value = false;
      return;
    }
    isAdminVaultRoute.value = true;
    realtime.subscribeAuditFeed();
  } else {
    isAdminVaultRoute.value = false;
  }
}

async function loadAccountData(userId: string) {
  const [savedChats, savedUnread, savedCalls, savedPub, savedRels, savedPins, savedTimers, savedWp] = await Promise.all([
    loadChatsPersistent(userId),
    loadUnreadPersistent(userId),
    loadCallsPersistent(userId),
    loadPublicMessagesPersistent(),
    loadRelationshipsPersistent(userId),
    loadPinnedChatsPersistent(userId),
    loadChatTimersPersistent(userId),
    loadWallpaperPersistent(userId),
  ]);
  relationsMap.value = savedRels;
  pinnedChatIds.value = savedPins;
  chatTimersMap.value = savedTimers;
  const wpMeta = loadWallpaperMeta(userId);
  if (wallpaperUpdatedAt.value === 0 || wpMeta.ts >= wallpaperUpdatedAt.value) {
    chatWallpaperUrl.value = savedWp || '';
    wallpaperUpdatedAt.value = wpMeta.ts;
    wallpaperChunkId.value = wpMeta.chunkId;
    wallpaperChunkCount.value = wpMeta.chunkCount;
  }

  const mergedChats: Record<string, ChatMessage[]> = {};
  for (const [pid, list] of Object.entries(savedChats)) {
    mergedChats[pid] = Array.isArray(list) ? [...list].sort(compareChatMessages) : [];
  }
  if (!mergedChats[userId]) mergedChats[userId] = [];
  chatsMap.value = mergedChats;
  unreadMap.value = savedUnread;
  callsLog.value = savedCalls;

  if (savedPub.length > 0) {
    const byId = new Map<string, ChatMessage>();
    for (const m of [...savedPub, ...publicMessages.value]) byId.set(m.id, m);
    publicMessages.value = Array.from(byId.values()).sort((a, b) => a.timestamp - b.timestamp);
  }
  void hydrateSavedP2PBlobs();
}

let persistChatsTimer: number | null = null;

function flushPersistChatsNow() {
  if (persistChatsTimer) {
    window.clearTimeout(persistChatsTimer);
    persistChatsTimer = null;
  }
  if (!currentUser.value) return;
  saveChatsPersistent(currentUser.value.id, chatsMap.value);
  saveUnreadPersistent(currentUser.value.id, unreadMap.value);
}

function persistChats() {
  if (!currentUser.value) return;
  if (persistChatsTimer) window.clearTimeout(persistChatsTimer);
  persistChatsTimer = window.setTimeout(() => {
    persistChatsTimer = null;
    if (!currentUser.value) return;
    saveChatsPersistent(currentUser.value.id, chatsMap.value);
    saveUnreadPersistent(currentUser.value.id, unreadMap.value);
  }, 650);
}

function persistPublic() {
  savePublicMessagesPersistent(publicMessages.value);
}

function persistCalls() {
  if (!currentUser.value) return;
  saveCallsPersistent(currentUser.value.id, callsLog.value);
}

function ensurePeerConversation(peerId: string) {
  if (peerId === PUBLIC_ROOM_ID) return;
  if (!chatsMap.value[peerId]) {
    chatsMap.value = { ...chatsMap.value, [peerId]: [] };
    persistChats();
  }
}

function mergeProfileIntoDirectory(profile: UserProfile) {
  if (profile?.id && (adminConfig.value.deletedUserIds || []).includes(profile.id)) return;
  if (!profile || !profile.id || profile.id === PUBLIC_ROOM_ID) return;
  const existing = directory.value[profile.id];
  // Protect original username owner from hijacking by newer duplicate registrations
  if (
    existing &&
    profile.createdAt > existing.createdAt &&
    profile.passwordHash !== existing.passwordHash
  ) {
    return;
  }
  if (!existing || profile.updatedAt >= existing.updatedAt) {
    const nextProfile: UserProfile =
      existing && existing.avatarDataUrl && !profile.avatarDataUrl
        ? { ...profile, avatarDataUrl: existing.avatarDataUrl }
        : profile;
    directory.value = { ...directory.value, [profile.id]: nextProfile };
    saveProfilePersistent(nextProfile);
  }
}

function upsertHistoryMessage(msg: ChatMessage, markUnreadIfIncoming = false) {
  if (!currentUser.value || !msg || !msg.id) return;
  if (deletedForMeIds.has(msg.id)) return;
  const myId = currentUser.value.id;
  const peerId = msg.fromId === myId ? msg.toId : msg.fromId;
  if (!peerId || peerId === PUBLIC_ROOM_ID) return;
  if (msg.expiresAt && Date.now() >= msg.expiresAt) return;

  if (msg.fromId !== myId) {
    setPeerTyping(msg.fromId, false);
  }
  ensurePeerConversation(peerId);
  const list = chatsMap.value[peerId] || [];
  const existingIdx = list.findIndex((m) => m.id === msg.id);
  const isViewing = isCurrentlyViewingPeer(peerId);

  if (existingIdx >= 0) {
    const existing = list[existingIdx];
    const nextReactions = { ...(existing.reactions || {}), ...(msg.reactions || {}) };
    const mergedStatus =
      existing.status === 'seen' || msg.status === 'seen'
        ? 'seen'
        : existing.status === 'delivered' || msg.status === 'delivered'
          ? 'delivered'
          : msg.status;
    const keepExistingEdit =
      existing.editedAt && (!msg.editedAt || existing.editedAt > msg.editedAt);
    const cachedMedia = pendingReassembledMedia.get(msg.id);
    if (cachedMedia) pendingReassembledMedia.delete(msg.id);
    const updated: ChatMessage = {
      ...existing,
      ...msg,
      mediaDataUrl: msg.mediaDataUrl || cachedMedia || existing.mediaDataUrl,
      cloudUrl: msg.cloudUrl || existing.cloudUrl,
      chunked: msg.chunked || existing.chunked,
      chunkCount: msg.chunkCount || existing.chunkCount,
      text: keepExistingEdit ? existing.text : msg.text,
      editedAt: keepExistingEdit ? existing.editedAt : msg.editedAt,
      senderAvatar: msg.senderAvatar || existing.senderAvatar,
      reactions: Object.keys(nextReactions).length > 0 ? nextReactions : undefined,
      status: mergedStatus,
    };
    const nextList = [...list];
    nextList[existingIdx] = updated;
    nextList.sort(compareChatMessages);
    chatsMap.value = { ...chatsMap.value, [peerId]: nextList };
    persistChats();
    return;
  }

  const cursorTs = seenCursors.value[peerId] || 0;
  const resolvedStatus =
    msg.fromId === myId
      ? cursorTs && msg.timestamp <= cursorTs
        ? 'seen'
        : msg.status
      : isViewing
        ? 'seen'
        : 'delivered';
  const cachedMedia = pendingReassembledMedia.get(msg.id);
  if (cachedMedia) pendingReassembledMedia.delete(msg.id);
  const nextMsg: ChatMessage = {
    ...msg,
    mediaDataUrl: msg.mediaDataUrl || cachedMedia,
    status: resolvedStatus,
  };
  const nextList = [...list, nextMsg].sort(compareChatMessages);
  chatsMap.value = { ...chatsMap.value, [peerId]: nextList };

  if (markUnreadIfIncoming && !isViewing && msg.fromId !== myId) {
    unreadMap.value = {
      ...unreadMap.value,
      [peerId]: (unreadMap.value[peerId] || 0) + 1,
    };
    playUiTone('message', settings.value.soundEnabled);
    if (settings.value.vibrationEnabled && navigator.vibrate) {
      navigator.vibrate(60);
    }
  }
  persistChats();

  if (isDirectOnlyMessage(nextMsg)) {
    void autoRequestDirectFile(nextMsg);
  }
}

function upsertPublicMessage(msg: ChatMessage, liveNotify = false) {
  if (!msg || !msg.id) return;
  if (msg.fromId) clearPublicTyping(msg.fromId);
  const idx = publicMessages.value.findIndex((m) => m.id === msg.id);
  if (idx >= 0) {
    const prev = publicMessages.value[idx];
    const mergedReactions = { ...(prev.reactions || {}), ...(msg.reactions || {}) };
    const next = [...publicMessages.value];
    next[idx] = {
      ...prev,
      ...msg,
      isPublic: true,
      reactions: Object.keys(mergedReactions).length > 0 ? mergedReactions : undefined,
    };
    publicMessages.value = next;
    persistPublic();
    return;
  }

  publicMessages.value = [...publicMessages.value, { ...msg, isPublic: true }].sort(
    (a, b) => a.timestamp - b.timestamp
  );
  persistPublic();

  const isViewingPublic = activeTab.value === 'chats' && activePeerId.value === PUBLIC_ROOM_ID;
  if (
    liveNotify &&
    currentUser.value &&
    msg.fromId !== currentUser.value.id &&
    !isViewingPublic &&
    Date.now() - msg.timestamp < 30_000
  ) {
    publicUnread.value++;
    playUiTone('message', settings.value.soundEnabled);
    if (settings.value.vibrationEnabled && navigator.vibrate) {
      navigator.vibrate(50);
    }
  }
}

function setupRealtime(userId: string) {
  directorySynced.value = false;
  realtime.setListeners({
    onConnectionChange(state, endpoint) {
      connectionState.value = state;
      connectedEndpoint.value = endpoint;
    },
    onDirectorySynced() {
      directorySynced.value = true;
      retryAllPendingMessages();
      if (currentUser.value) {
        const myId = currentUser.value.id;
        syncOwnIdentityAndPendingRelations(true);
        // Ask any other online device logged into this same account to push missing state/messages/media
        realtime.sendInboxPacket(myId, {
          type: 'sync_ping',
          deviceId: MY_DEVICE_ID,
          timestamp: Date.now(),
        });
        window.setTimeout(() => {
          if (currentUser.value?.id !== myId) return;
          replayPendingHistoryMsgs();
          requestMissingMedia();
          autoRequestPendingDirectFiles();
          if (didInitialBackfillForUser !== myId) {
            didInitialBackfillForUser = myId;
            const hasLocalData =
              !!chatWallpaperUrl.value ||
              Object.keys(relationsMap.value).length > 0 ||
              Object.values(chatsMap.value).some((list) => Array.isArray(list) && list.length > 0);
            if (hasLocalData) {
              void pushLocalStateToOtherDevices(true);
            }
          }
        }, 1600);
      }
    },
    onUserDirectoryUpdate(profile) {
      mergeProfileIntoDirectory(profile);
    },
    onPresenceUpdate(presence) {
      if (!presence || !presence.id) return;
      const prev = rawPresenceMap.value[presence.id];
      if (prev && presence.lastSeen < prev.lastSeen) return;
      // Equal timestamp tie-breaker: prefer online: true
      if (prev && presence.lastSeen === prev.lastSeen && prev.online && !presence.online) return;
      rawPresenceMap.value = { ...rawPresenceMap.value, [presence.id]: presence };
      if (presence.online && currentUser.value && presence.id !== currentUser.value.id) {
        retryPendingMessagesForPeer(presence.id);
        notifyPeerDirectFilesReady(presence.id);
        autoRequestPendingDirectFiles(presence.id);
      }
    },
    onAuditEntry(entry) {
      saveAuditEntry(entry);
    },
    onAuditDelete(eventId) {
      auditEntries.value = auditEntries.value.filter((e) => e.eventId !== eventId);
      saveAuditPersistent(auditEntries.value);
    },
    onAdminConfig(cfg) {
      applyRemoteAdminConfig(cfg);
    },
    onUserDirectoryDelete(uid) {
      const copy = { ...directory.value };
      delete copy[uid];
      directory.value = copy;
      deleteProfilePersistent(uid);
    },
    onPublicMessage(msg) {
      upsertPublicMessage(msg, true);
    },
    onPublicMessageDelete(msgId) {
      publicMessages.value = publicMessages.value.filter((m) => m.id !== msgId);
      persistPublic();
    },
    onPublicReaction(data) {
      const idx = publicMessages.value.findIndex((m) => m.id === data.messageId);
      if (idx < 0) return;
      const target = publicMessages.value[idx];
      const next = [...publicMessages.value];
      next[idx] = {
        ...target,
        reactions: { ...(target.reactions || {}), [data.fromId]: data.emoji },
      };
      publicMessages.value = next;
      persistPublic();
    },
    onPublicTyping(data) {
      if (!data.fromId) return;
      const prev = publicTypingUsers.value[data.fromId];
      if (prev) window.clearTimeout(prev.timer);
      if (!data.isTyping) {
        const copy = { ...publicTypingUsers.value };
        delete copy[data.fromId];
        publicTypingUsers.value = copy;
        return;
      }
      const timer = window.setTimeout(() => {
        const copy = { ...publicTypingUsers.value };
        delete copy[data.fromId];
        publicTypingUsers.value = copy;
      }, 3000);
      publicTypingUsers.value = {
        ...publicTypingUsers.value,
        [data.fromId]: { name: data.fromName || `@${data.fromId}`, timer },
      };
    },
    onHistoryMessage(msg) {
      if (!currentUser.value || !msg || !msg.id) return;
      if (deletedForMeIds.has(msg.id)) return;
      const myId = currentUser.value.id;
      if (msg.fromId !== myId) {
        const rel = getRelationStatus(msg.fromId);
        if (rel === 'blocked_by_me') return;
        const hasOutgoing = (chatsMap.value[msg.fromId] || []).some((m) => m.fromId === myId);
        if (!canCommunicateWith(msg.fromId) && !hasOutgoing) {
          // Buffer instead of dropping: acct_state or outgoing history may arrive moments later!
          pendingHistoryMsgs.set(msg.id, msg);
          return;
        }
        if (!canCommunicateWith(msg.fromId) && hasOutgoing) {
          relationsMap.value = {
            ...relationsMap.value,
            [msg.fromId]: {
              peerId: msg.fromId,
              status: 'accepted',
              updatedAt: msg.timestamp,
              peerName: msg.senderName || directory.value[msg.fromId]?.displayName,
            },
          };
          persistRelations();
        }
      }
      const isFreshIncoming =
        msg.fromId !== myId &&
        Date.now() - msg.timestamp < 90_000;
      upsertHistoryMessage(msg, isFreshIncoming);
      if (msg.fromId === myId && msg.toId !== myId) {
        replayPendingHistoryMsgs();
      }
      if (msg.fromId !== myId) {
        const alreadySeen = (chatsMap.value[msg.fromId] || []).some(
          (m) => m.id === msg.id && m.status === 'seen'
        );
        const viewingNow = isCurrentlyViewingPeer(msg.fromId);
        if (viewingNow) {
          realtime.publishSeenCursor(msg.fromId, msg.timestamp);
        }
        if (isFreshIncoming || viewingNow || alreadySeen) {
          realtime.sendInboxPacket(msg.fromId, {
            type: 'ack',
            messageIds: [msg.id],
            fromId: currentUser.value.id,
            toId: msg.fromId,
            status: viewingNow || alreadySeen ? 'seen' : 'delivered',
          });
        }
      }
    },
    onHistoryMessageDelete(msgId) {
      mediaChunkBuffers.delete(msgId);
      pendingReassembledMedia.delete(msgId);
      setMediaProgress(msgId, null);
      const nextMap: Record<string, ChatMessage[]> = {};
      let changed = false;
      for (const [peerId, list] of Object.entries(chatsMap.value)) {
        const filtered = list.filter((m) => m.id !== msgId);
        if (filtered.length !== list.length) changed = true;
        nextMap[peerId] = filtered;
      }
      if (changed) {
        chatsMap.value = nextMap;
        persistChats();
      }
    },
    onMediaChunk(chunk) {
      if (!chunk || !chunk.msgId || chunk.total <= 0) return;
      // Ignore chunks if this device already holds the complete media
      if (pendingReassembledMedia.has(chunk.msgId)) return;
      if (chunk.msgId.startsWith('__wp_')) {
        if (chunk.msgId === wallpaperChunkId.value && chatWallpaperUrl.value && !pendingWallpaperChunkId) {
          return;
        }
      } else {
        for (const list of Object.values(chatsMap.value)) {
          const existing = list.find((m) => m.id === chunk.msgId);
          if (
            existing &&
            existing.mediaDataUrl &&
            !existing.mediaDataUrl.startsWith('blob:') &&
            existing.mediaDataUrl.length > CHUNK_THRESHOLD_CHARS / 2
          ) {
            return;
          }
        }
      }
      let buf = mediaChunkBuffers.get(chunk.msgId);
      if (!buf || buf.total !== chunk.total) {
        buf = { total: chunk.total, parts: new Array(chunk.total).fill(''), received: 0 };
        mediaChunkBuffers.set(chunk.msgId, buf);
      }
      if (chunk.index < 0 || chunk.index >= buf.total) return;
      if (!buf.parts[chunk.index]) {
        buf.parts[chunk.index] = chunk.data;
        buf.received += 1;
      }
      const pct = Math.round((buf.received / buf.total) * 100);
      setMediaProgress(chunk.msgId, pct);
      if (buf.received >= buf.total) {
        const fullDataUrl = buf.parts.join('');
        mediaChunkBuffers.delete(chunk.msgId);
        applyReassembledMedia(chunk.msgId, fullDataUrl);
      }
    },
    onHistoryReaction(data) {
      const nextMap: Record<string, ChatMessage[]> = {};
      let changed = false;
      for (const [peerId, list] of Object.entries(chatsMap.value)) {
        const idx = list.findIndex((m) => m.id === data.messageId);
        if (idx >= 0) {
          changed = true;
          const copy = [...list];
          copy[idx] = {
            ...copy[idx],
            reactions: { ...(copy[idx].reactions || {}), [data.fromId]: data.emoji },
          };
          nextMap[peerId] = copy;
        } else {
          nextMap[peerId] = list;
        }
      }
      if (changed) {
        chatsMap.value = nextMap;
        persistChats();
      }
    },
    onSeenCursor(data) {
      applySeenCursor(data.peerId, data.seenUpTo);
    },
    onRelationUpdate(packet) {
      applyIncomingRelation(packet);
    },
    onAccountState(state) {
      mergeRemoteAccountState(state);
    },
    onWallpaperState(state) {
      applyRemoteWallpaperState(state);
    },
    onInboxPacket(packet) {
      if (!currentUser.value) return;
      if (packet.type === 'sync_ping') {
        if (packet.deviceId && packet.deviceId !== MY_DEVICE_ID) {
          void pushLocalStateToOtherDevices();
        }
        return;
      }
      if (packet.type === 'media_req') {
        if (packet.deviceId && packet.deviceId !== MY_DEVICE_ID) {
          void fulfillMediaRequest(packet.msgIds, packet.requesterId);
        }
        return;
      }
      if (packet.type === 'direct_ready') {
        if (packet.deviceId && packet.deviceId !== MY_DEVICE_ID && Array.isArray(packet.msgIds)) {
          const idSet = new Set(packet.msgIds);
          for (const list of Object.values(chatsMap.value)) {
            if (!Array.isArray(list)) continue;
            for (const m of list) {
              if (idSet.has(m.id) && isDirectOnlyMessage(m)) {
                void autoRequestDirectFile(m);
              }
            }
          }
        }
        return;
      }
      if (packet.type === 'relation') {
        applyIncomingRelation(packet.payload);
        return;
      }
      if (packet.type === 'message') {
        const msg = packet.message;
        if (msg.fromId !== currentUser.value.id && !canCommunicateWith(msg.fromId)) {
          return;
        }
        if (packet.senderProfile) {
          mergeProfileIntoDirectory(packet.senderProfile);
        }
        upsertHistoryMessage(msg, true);
        if (msg.fromId !== currentUser.value.id) {
          const viewingNow = isCurrentlyViewingPeer(msg.fromId);
          const alreadySeen = (chatsMap.value[msg.fromId] || []).some(
            (m) => m.id === msg.id && m.status === 'seen'
          );
          if (viewingNow) {
            realtime.publishSeenCursor(msg.fromId, msg.timestamp);
          }
          realtime.sendInboxPacket(msg.fromId, {
            type: 'ack',
            messageIds: [msg.id],
            fromId: currentUser.value.id,
            toId: msg.fromId,
            status: viewingNow || alreadySeen ? 'seen' : 'delivered',
          });
        }
      } else if (packet.type === 'ack') {
        const peerId = packet.fromId;
        const list = chatsMap.value[peerId];
        if (!list) return;
        const ids = new Set(packet.messageIds);
        chatsMap.value = {
          ...chatsMap.value,
          [peerId]: list.map((m) => {
            if (!ids.has(m.id)) return m;
            if (m.status === 'seen' && packet.status === 'delivered') return m;
            return { ...m, status: packet.status };
          }),
        };
        persistChats();
      } else if (packet.type === 'typing') {
        if (!canCommunicateWith(packet.fromId)) return;
        setPeerTyping(packet.fromId, !!packet.isTyping);
        if (packet.isTyping) retryPendingMessagesForPeer(packet.fromId);
      } else if (packet.type === 'reaction') {
        if (packet.fromId !== currentUser.value.id && !canCommunicateWith(packet.fromId)) return;
        const peerId = packet.fromId === currentUser.value.id ? packet.toId : packet.fromId;
        const list = chatsMap.value[peerId];
        if (!list) return;
        chatsMap.value = {
          ...chatsMap.value,
          [peerId]: list.map((m) =>
            m.id === packet.messageId
              ? { ...m, reactions: { ...(m.reactions || {}), [packet.fromId]: packet.emoji } }
              : m
          ),
        };
        persistChats();
      } else if (packet.type === 'edit') {
        if (packet.fromId !== currentUser.value.id && !canCommunicateWith(packet.fromId)) return;
        const peerId = packet.fromId === currentUser.value.id ? packet.toId : packet.fromId;
        const list = chatsMap.value[peerId];
        if (!list) return;
        const idx = list.findIndex((m) => m.id === packet.messageId);
        if (idx < 0) return;
        const target = list[idx];
        // Enforce author match + 1-hour edit window (1m clock-skew grace)
        if (target.fromId !== packet.fromId) return;
        if (Date.now() - target.timestamp > EDIT_WINDOW_MS + 60_000) return;
        if (target.editedAt && packet.editedAt < target.editedAt) return;
        const nextList = [...list];
        nextList[idx] = { ...target, text: packet.text, editedAt: packet.editedAt };
        chatsMap.value = { ...chatsMap.value, [peerId]: nextList };
        persistChats();
      } else if (packet.type === 'pin') {
        if (packet.fromId !== currentUser.value.id && !canCommunicateWith(packet.fromId)) return;
        const peerId = packet.fromId === currentUser.value.id ? packet.toId : packet.fromId;
        const list = chatsMap.value[peerId];
        if (!list) return;
        chatsMap.value = {
          ...chatsMap.value,
          [peerId]: list.map((m) => (m.id === packet.messageId ? { ...m, pinned: packet.pinned } : m)),
        };
        persistChats();
      } else if (packet.type === 'delete') {
        const peerId = packet.fromId === currentUser.value.id ? packet.toId : packet.fromId;
        const list = chatsMap.value[peerId];
        if (!list) return;
        const target = list.find((m) => m.id === packet.messageId);
        // Only allow remote delete for messages authored by the sender
        if (!target || target.fromId !== packet.fromId) return;
        if (target.p2p) {
          p2pEngine.cancelTransfer(packet.messageId);
          revokeP2PUrl(packet.messageId);
        }
        markDeletedForMe(currentUser.value.id, packet.messageId);
        chatsMap.value = {
          ...chatsMap.value,
          [peerId]: list.filter((m) => m.id !== packet.messageId),
        };
        persistChats();
      }
    },
    onRTCSignal(signal) {
      handleIncomingRTCSignal(signal);
    },
  });
  realtime.connect(userId, settings.value.relayMode, settings.value.customServerUrl, isAdminVaultRoute.value);
}

async function handleAuthenticated(profile: UserProfile, isNew: boolean, recordAudit = true) {
  currentUser.value = profile;
  mergeProfileIntoDirectory(profile);
  localStorage.setItem(SESSION_KEY, profile.id);
  await saveProfilePersistent(profile);
  loadDeletedForMe(profile.id);
  p2pEngine.setIdentity(profile.id, MY_DEVICE_ID);
  await loadAccountData(profile.id);
  realtime.setCurrentProfile(profile);
  setupRealtime(profile.id);
  realtime.publishUserProfile(profile);
  if (recordAudit) {
    recordClientTelemetry(isNew ? 'register' : 'login', profile.id, profile.displayName);
  }
  activeTab.value = 'chats';
  if (activePeerId.value === PUBLIC_ROOM_ID) activePeerId.value = null;
}

function handleUpdateProfile(updated: UserProfile) {
  currentUser.value = updated;
  directory.value = { ...directory.value, [updated.id]: updated };
  saveProfilePersistent(updated);
  realtime.setCurrentProfile(updated);
  realtime.publishUserProfile(updated);
}

function handleUpdateSettings(updated: UserSettings) {
  const relayChanged =
    updated.relayMode !== settings.value.relayMode ||
    updated.customServerUrl !== settings.value.customServerUrl;
  const dimChanged = (updated.wallpaperDim ?? 35) !== (settings.value.wallpaperDim ?? 35);
  settings.value = updated;
  if (relayChanged && currentUser.value) {
    setupRealtime(currentUser.value.id);
  }
  if (dimChanged && currentUser.value) {
    if (wallpaperDimPublishTimer) window.clearTimeout(wallpaperDimPublishTimer);
    wallpaperDimPublishTimer = window.setTimeout(() => {
      wallpaperDimPublishTimer = null;
      const ts = Date.now();
      wallpaperUpdatedAt.value = ts;
      void publishMyWallpaper(ts);
      publishMyAccountState(ts);
    }, 300);
  }
}

function handleLogout() {
  realtime.setCurrentProfile(null);
  realtime.disconnect();
  voiceEngine.cleanup();
  p2pEngine.cleanup();
  for (const id of Object.keys(cloudUploads.value)) cancelCloudUpload(id);
  for (const url of Object.values(p2pMediaUrls.value)) {
    try { URL.revokeObjectURL(url); } catch {}
  }
  localP2PFiles.clear();
  p2pMediaUrls.value = {};
  p2pTransfers.value = {};
  p2pSavedToDisk.value = {};
  cloudUploads.value = {};
  deletedForMeIds = new Set();
  localStorage.removeItem(SESSION_KEY);
  currentUser.value = null;
  activePeerId.value = null;
  seenCursors.value = {};
  relationsMap.value = {};
  pinnedChatIds.value = [];
  chatTimersMap.value = {};
  chatWallpaperUrl.value = '';
  wallpaperUpdatedAt.value = 0;
  wallpaperChunkId.value = '';
  wallpaperChunkCount.value = 0;
  pendingWallpaperChunkId = '';
  mediaProgressMap.value = {};
  mediaChunkBuffers.clear();
  pendingReassembledMedia.clear();
  pendingHistoryMsgs.clear();
  activeMediaUploads.clear();
  lastMediaReqAt.clear();
  if (wallpaperDimPublishTimer) {
    window.clearTimeout(wallpaperDimPublishTimer);
    wallpaperDimPublishTimer = null;
  }
  didInitialBackfillForUser = '';
  lastSyncPushAt = 0;
  lastIdentitySyncAt = 0;
  setupRealtime('');
}

async function handleInstallApp() {
  installLinkCopied.value = false;
  const result = await triggerInstall();
  if (result === 'installed' || result === 'dismissed') {
    installHelpModal.value = 'none';
  } else if (result === 'ios') {
    installHelpModal.value = 'ios';
  } else if (result === 'inapp') {
    installHelpModal.value = 'inapp';
  } else {
    installHelpModal.value = 'manual';
  }
}

async function copyAppUrlForBrowser() {
  try {
    await navigator.clipboard.writeText(window.location.href.split('#')[0]);
    installLinkCopied.value = true;
    window.setTimeout(() => { installLinkCopied.value = false; }, 2200);
  } catch {
    // ignore
  }
}

const conversations = computed<ConversationSummary[]>(() => {
  if (!currentUser.value) return [];

  const peerIds = new Set<string>([
    currentUser.value.id,
    ...Object.keys(chatsMap.value).filter((pid) => pid !== PUBLIC_ROOM_ID),
    ...Object.keys(relationsMap.value).filter(
      (pid) => relationsMap.value[pid]?.status === 'pending_in' || relationsMap.value[pid]?.status === 'pending_out' || relationsMap.value[pid]?.status === 'accepted'
    ),
  ]);

  return Array.from(peerIds)
    .filter((pid) => {
      if (pid === currentUser.value!.id) return true;
      const st = getRelationStatus(pid);
      return st !== 'blocked_by_me';
    })
    .map((peerId) => {
      const isSaved = peerId === currentUser.value!.id;
      const isSystem = peerId === SYSTEM_USER_ID;
      const peerProfile = directory.value[peerId];
      const rel = relationsMap.value[peerId];
      const msgs = chatsMap.value[peerId] || [];
      const lastMessage = msgs[msgs.length - 1];
      return {
        peerId,
        peerName: isSaved ? t.value.savedMessages : isSystem ? (settings.value.lang === 'fa' ? 'مدیریت زهرا پرنسس' : 'Official Admin') : peerProfile?.displayName || rel?.peerName || `@${peerId}`,
        peerAvatar: isSaved ? '' : peerProfile?.avatarDataUrl || '',
        lastMessage,
        unreadCount: unreadMap.value[peerId] || 0,
        isSaved,
        isPinned: pinnedChatIds.value.includes(peerId),
        relationStatus: isSaved ? 'accepted' as const : rel?.status || 'none',
      };
    })
    .sort((a, b) => {
      if (a.isPinned && !b.isPinned) return -1;
      if (b.isPinned && !a.isPinned) return 1;
      if (a.relationStatus === 'pending_in' && b.relationStatus !== 'pending_in') return -1;
      if (b.relationStatus === 'pending_in' && a.relationStatus !== 'pending_in') return 1;
      const aTime = a.lastMessage?.timestamp || relationsMap.value[a.peerId]?.updatedAt || 0;
      const bTime = b.lastMessage?.timestamp || relationsMap.value[b.peerId]?.updatedAt || 0;
      if (aTime !== bTime) return bTime - aTime;
      return a.isSaved ? -1 : b.isSaved ? 1 : 0;
    });
});

const activeMessages = computed<ChatMessage[]>(() => {
  if (!activePeerId.value) return [];
  if (activePeerId.value === PUBLIC_ROOM_ID) return publicMessages.value;
  const list = chatsMap.value[activePeerId.value] || [];
  return [...list].sort(compareChatMessages);
});

const totalUnread = computed(
  () => Object.values(unreadMap.value).reduce((acc, n) => acc + n, 0)
);

function openPublicRoom() {
  activeTab.value = 'chats';
  activePeerId.value = PUBLIC_ROOM_ID;
  publicUnread.value = 0;
}

function openChatWithPeer(peerId: string) {
  if (peerId === PUBLIC_ROOM_ID) return;
  ensurePeerConversation(peerId);
  activePeerId.value = peerId;
  activeTab.value = 'chats';
  markConversationSeen(peerId);
  requestMissingMedia(peerId);
  void hydrateSavedP2PBlobs(peerId).then(() => autoRequestPendingDirectFiles(peerId));
}

function sendChatMessage(
  kind: 'text' | 'voice' | 'image' | 'video' | 'file' | 'game' | 'location',
  text: string,
  extra?: {
    mediaDataUrl?: string;
    voiceDurationSec?: number;
    fileName?: string;
    fileSize?: string;
    gameData?: any;
    latitude?: number;
    longitude?: number;
    replyTo?: ChatMessage;
  }
) {
  if (!currentUser.value || !activePeerId.value) return;
  const peerId = activePeerId.value;
  const isPublic = peerId === PUBLIC_ROOM_ID;
  const isSelf = peerId === currentUser.value.id;
  if (isPublic) return;
  if (isCurrentUserBanned.value || isCurrentUserDeleted.value) return;
  if (peerId === SYSTEM_USER_ID) return;
  if (!isSelf && !canCommunicateWith(peerId)) return;
  if (kind === 'voice' && !adminConfig.value.voiceEnabled) return;
  if (kind === 'image' && !adminConfig.value.mediaEnabled) return;

  const existingList = chatsMap.value[peerId] || [];
  const lastTs = existingList.length ? existingList[existingList.length - 1].timestamp : 0;
  const sendTs = Math.max(Date.now(), lastTs + 1);
  const rawMedia = extra?.mediaDataUrl || '';
  const shouldChunk = !!rawMedia && rawMedia.length > CHUNK_THRESHOLD_CHARS && !rawMedia.startsWith('blob:');
  const chunkCount = shouldChunk ? Math.ceil(rawMedia.length / MEDIA_CHUNK_SIZE) : undefined;

  const msg: ChatMessage = {
    id: `msg_${sendTs}_${Math.random().toString(36).slice(2, 7)}`,
    fromId: currentUser.value.id,
    toId: peerId,
    senderName: currentUser.value.displayName,
    isPublic,
    kind,
    text,
    mediaDataUrl: extra?.mediaDataUrl,
    chunked: shouldChunk || undefined,
    chunkCount,
    voiceDurationSec: extra?.voiceDurationSec,
    fileName: extra?.fileName,
    fileSize: extra?.fileSize,
    gameData: extra?.gameData,
    latitude: extra?.latitude,
    longitude: extra?.longitude,
    replyToId: extra?.replyTo?.id,
    replyPreview: extra?.replyTo ? extra.replyTo.text || t.value.voiceNote : undefined,
    timestamp: sendTs,
    ttlSec: chatTimersMap.value[peerId] || undefined,
    expiresAt: chatTimersMap.value[peerId] ? sendTs + chatTimersMap.value[peerId] * 1000 : undefined,
    status: isSelf || isPublic ? 'seen' : 'sent',
  };

  playUiTone('send', settings.value.soundEnabled);

  if (isPublic) {
    upsertPublicMessage(msg, false);
    realtime.publishPublicMessage(msg);
    return;
  }

  ensurePeerConversation(peerId);
  chatsMap.value = {
    ...chatsMap.value,
    [peerId]: [...(chatsMap.value[peerId] || []), msg].sort(compareChatMessages),
  };
  persistChats();

  const wireMsg: ChatMessage = shouldChunk
    ? { ...msg, mediaDataUrl: '', chunked: true, chunkCount, senderAvatar: undefined }
    : { ...msg, senderAvatar: undefined };

  if (!isSelf) {
    // Instant QoS-0 live delivery first so message appears immediately, then retained persistent backup
    const lightProfile: UserProfile = { ...currentUser.value, avatarDataUrl: '' };
    realtime.sendInboxPacket(peerId, {
      type: 'message',
      message: wireMsg,
      senderProfile: lightProfile,
    });
    realtime.publishHistoryMessage(peerId, wireMsg);
  }

  // Same-account mirror + retained history backup
  realtime.sendInboxPacket(currentUser.value.id, {
    type: 'message',
    message: wireMsg,
  });
  realtime.publishHistoryMessage(currentUser.value.id, wireMsg);

  if (shouldChunk) {
    const owners = isSelf ? [currentUser.value.id] : [currentUser.value.id, peerId];
    activeMediaUploads.add(msg.id);
    setMediaProgress(msg.id, 1);
    realtime
      .publishMediaChunks(owners, msg.id, rawMedia, (pct) => {
        setMediaProgress(msg.id, pct);
      })
      .finally(() => {
        activeMediaUploads.delete(msg.id);
        setMediaProgress(msg.id, null);
      });
  }
}

function handleTypingEmit(isTyping: boolean) {
  if (!currentUser.value || !activePeerId.value) return;
  if (activePeerId.value === PUBLIC_ROOM_ID) return;
  if (activePeerId.value !== currentUser.value.id && canCommunicateWith(activePeerId.value)) {
    realtime.sendInboxPacket(activePeerId.value, {
      type: 'typing',
      fromId: currentUser.value.id,
      toId: activePeerId.value,
      isTyping,
    });
  }
}

function handleReaction(messageId: string, emoji: string) {
  if (!currentUser.value || !activePeerId.value) return;
  const peerId = activePeerId.value;
  if (peerId === PUBLIC_ROOM_ID || (peerId !== currentUser.value.id && !canCommunicateWith(peerId))) return;

  const list = chatsMap.value[peerId] || [];
  chatsMap.value = {
    ...chatsMap.value,
    [peerId]: list.map((m) =>
      m.id === messageId
        ? { ...m, reactions: { ...(m.reactions || {}), [currentUser.value!.id]: emoji } }
        : m
    ),
  };
  persistChats();
  realtime.publishHistoryReaction(currentUser.value.id, messageId, currentUser.value.id, emoji);
  realtime.sendInboxPacket(currentUser.value.id, {
    type: 'reaction',
    messageId,
    fromId: currentUser.value.id,
    toId: peerId,
    emoji,
  });

  if (peerId !== currentUser.value.id) {
    realtime.publishHistoryReaction(peerId, messageId, currentUser.value.id, emoji);
    realtime.sendInboxPacket(peerId, {
      type: 'reaction',
      messageId,
      fromId: currentUser.value.id,
      toId: peerId,
      emoji,
    });
  }
}

function handleEditMessage(messageId: string, newText: string) {
  if (!activePeerId.value || !currentUser.value) return;
  const peerId = activePeerId.value;
  const trimmed = newText.trim();
  if (!trimmed) return;
  const list = chatsMap.value[peerId] || [];
  const idx = list.findIndex((m) => m.id === messageId);
  if (idx < 0) return;
  const target = list[idx];
  if (target.fromId !== currentUser.value.id || target.kind !== 'text') return;
  if (Date.now() - target.timestamp >= EDIT_WINDOW_MS) return;

  const editedAt = Date.now();
  const updated: ChatMessage = { ...target, text: trimmed, editedAt };
  const nextList = [...list];
  nextList[idx] = updated;
  chatsMap.value = { ...chatsMap.value, [peerId]: nextList };
  persistChats();

  const wireMsg = toWireMessage(updated);
  realtime.publishHistoryMessage(currentUser.value.id, wireMsg);
  realtime.sendInboxPacket(currentUser.value.id, {
    type: 'edit',
    messageId,
    fromId: currentUser.value.id,
    toId: peerId,
    text: trimmed,
    editedAt,
  });
  if (peerId !== currentUser.value.id && canCommunicateWith(peerId)) {
    realtime.publishHistoryMessage(peerId, wireMsg);
    realtime.sendInboxPacket(peerId, {
      type: 'edit',
      messageId,
      fromId: currentUser.value.id,
      toId: peerId,
      text: trimmed,
      editedAt,
    });
  }
}

function handleDeleteMessage(messageId: string, scope: 'me' | 'both' = 'both') {
  if (!activePeerId.value || !currentUser.value) return;
  const myId = currentUser.value.id;
  const peerId = activePeerId.value;
  const list = chatsMap.value[peerId] || [];
  const target = list.find((m) => m.id === messageId);

  if (target?.p2p) {
    cancelCloudUpload(messageId);
    p2pEngine.cancelTransfer(messageId);
    revokeP2PUrl(messageId);
  }
  chatsMap.value = {
    ...chatsMap.value,
    [peerId]: list.filter((m) => m.id !== messageId),
  };
  persistChats();

  if (scope === 'me') {
    markDeletedForMe(myId, messageId);
    realtime.deleteHistoryMessage(myId, messageId, target?.chunkCount || 0);
    realtime.sendInboxPacket(myId, {
      type: 'delete',
      messageId,
      fromId: myId,
      toId: peerId,
    });
    return;
  }

  // Scope === 'both': delete for sender's own devices AND recipient
  markDeletedForMe(myId, messageId);
  realtime.deleteHistoryMessage(myId, messageId, target?.chunkCount || 0);
  realtime.sendInboxPacket(myId, {
    type: 'delete',
    messageId,
    fromId: myId,
    toId: peerId,
  });
  if (target && target.fromId === myId && peerId !== myId) {
    realtime.deleteHistoryMessage(peerId, messageId, target?.chunkCount || 0);
    realtime.sendInboxPacket(peerId, {
      type: 'delete',
      messageId,
      fromId: myId,
      toId: peerId,
    });
  }
}

function togglePinChat(peerId: string) {
  if (!currentUser.value || !peerId) return;
  const set = new Set(pinnedChatIds.value);
  if (set.has(peerId)) set.delete(peerId);
  else set.add(peerId);
  pinnedChatIds.value = Array.from(set);
  savePinnedChatsPersistent(currentUser.value.id, pinnedChatIds.value);
  publishMyAccountState();
}

function togglePinMessage(messageId: string) {
  if (!activePeerId.value || !currentUser.value) return;
  const peerId = activePeerId.value;
  if (peerId !== currentUser.value.id && !canCommunicateWith(peerId)) return;
  const list = chatsMap.value[peerId] || [];
  const idx = list.findIndex((m) => m.id === messageId);
  if (idx < 0) return;
  const target = list[idx];
  const nextPinned = !target.pinned;
  const updated: ChatMessage = { ...target, pinned: nextPinned };
  const nextList = [...list];
  nextList[idx] = updated;
  chatsMap.value = { ...chatsMap.value, [peerId]: nextList };
  persistChats();

  const wireMsg = toWireMessage(updated);
  realtime.publishHistoryMessage(currentUser.value.id, wireMsg);
  realtime.sendInboxPacket(currentUser.value.id, {
    type: 'pin',
    messageId,
    fromId: currentUser.value.id,
    toId: peerId,
    pinned: nextPinned,
  });
  if (peerId !== currentUser.value.id) {
    realtime.publishHistoryMessage(peerId, wireMsg);
    realtime.sendInboxPacket(peerId, {
      type: 'pin',
      messageId,
      fromId: currentUser.value.id,
      toId: peerId,
      pinned: nextPinned,
    });
  }
}

function setChatTimer(peerId: string, ttlSec: number) {
  if (!currentUser.value || !peerId) return;
  const next = { ...chatTimersMap.value };
  if (ttlSec > 0) next[peerId] = ttlSec;
  else delete next[peerId];
  chatTimersMap.value = next;
  saveChatTimersPersistent(currentUser.value.id, next);
  publishMyAccountState();
}

function purgeExpiredMessages() {
  if (!currentUser.value) return;
  const now = Date.now();
  let changed = false;
  const nextMap: Record<string, ChatMessage[]> = {};
  for (const [peerId, list] of Object.entries(chatsMap.value)) {
    const kept = list.filter((m) => {
      if (m.expiresAt && now >= m.expiresAt) {
        changed = true;
        realtime.deleteHistoryMessage(currentUser.value!.id, m.id, m.chunkCount || 0);
        return false;
      }
      return true;
    });
    nextMap[peerId] = kept;
  }
  if (changed) {
    chatsMap.value = nextMap;
    persistChats();
  }
}

function handleDeleteChat(peerId: string) {
  if (!currentUser.value || !peerId || peerId === PUBLIC_ROOM_ID) return;
  const msgs = chatsMap.value[peerId] || [];
  for (const m of msgs) {
    realtime.deleteHistoryMessage(currentUser.value.id, m.id, m.chunkCount || 0);
  }
  const nextChats = { ...chatsMap.value };
  if (peerId === currentUser.value.id) {
    nextChats[peerId] = [];
  } else {
    delete nextChats[peerId];
  }
  chatsMap.value = nextChats;

  const nextUnread = { ...unreadMap.value };
  delete nextUnread[peerId];
  unreadMap.value = nextUnread;
  persistChats();

  if (activePeerId.value === peerId && peerId !== currentUser.value.id) {
    activePeerId.value = null;
  }
}

function wireVoiceEngine(targetPeerId: string, callId: string) {
  voiceEngine.onIceCandidate = (candidate) => {
    if (!currentUser.value) return;
    realtime.sendRTCSignal(targetPeerId, {
      kind: 'ice',
      callId,
      fromId: currentUser.value.id,
      toId: targetPeerId,
      candidate,
      timestamp: Date.now(),
    });
  };
  voiceEngine.onLocalStream = (stream) => { localCallStream.value = stream; };
  voiceEngine.onRemoteStream = (stream) => { remoteCallStream.value = stream; };
  voiceEngine.onSpectrum = (bars) => {
    callState.value.spectrum = bars;
  };
  voiceEngine.onConnectionEstablished = () => {
    if (callState.value.phase === 'idle') return;
    callState.value.phase = 'connected';
    callState.value.startedAt = Date.now();
    playUiTone('connect', settings.value.soundEnabled);
    if (callDurationTimer) window.clearInterval(callDurationTimer);
    callDurationTimer = window.setInterval(() => {
      if (callState.value.phase === 'connected') {
        callState.value.durationSec++;
      }
    }, 1000);
  };
  voiceEngine.onConnectionClosed = () => {
    if (callState.value.phase === 'connected') {
      finishActiveCall('answered');
    }
  };
}

async function startVoiceCall(peerId: string, callType: 'audio' | 'video' = 'audio') {
  if (!currentUser.value || peerId === currentUser.value.id || peerId === SYSTEM_USER_ID || !canCommunicateWith(peerId)) return;
  if (isCurrentUserBanned.value || isCurrentUserDeleted.value) return;
  if (callType === 'video' && !adminConfig.value.videoCallsEnabled) return;
  if (callType === 'audio' && !adminConfig.value.callsEnabled) return;
  recordClientTelemetry('call', currentUser.value.id, `${currentUser.value.displayName} → @${peerId} (${callType === 'video' ? 'تصویری' : 'صوتی'})`);
  const peer = directory.value[peerId];
  const callId = `call_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  callState.value = {
    callId,
    peerId,
    peerName: peer?.displayName || `@${peerId}`,
    peerAvatar: peer?.avatarDataUrl || '',
    direction: 'outgoing',
    callType,
    cameraOff: false,
    phase: 'calling',
    startedAt: null,
    durationSec: 0,
    muted: false,
    speakerBoost: true,
    errorMsg: '',
    spectrum: Array(12).fill(18),
  };
  wireVoiceEngine(peerId, callId);
  voiceEngine.startTone('dialing', settings.value.soundEnabled);
  try {
    const offer = await voiceEngine.createOffer(callType === 'video');
    realtime.sendRTCSignal(peerId, {
      kind: 'offer',
      callType,
      callId,
      fromId: currentUser.value.id,
      toId: peerId,
      fromName: currentUser.value.displayName,
      fromAvatar: currentUser.value.avatarDataUrl,
      sdp: offer,
      timestamp: Date.now(),
    });
  } catch (err) {
    voiceEngine.stopTone();
    callState.value.errorMsg =
      err instanceof Error
        ? err.message
        : settings.value.lang === 'fa'
          ? 'امکان دسترسی به میکروفون وجود ندارد.'
          : 'Microphone unavailable.';
  }
}

async function handleIncomingRTCSignal(signal: RTCSignalPacket) {
  if (!currentUser.value) return;
  if (signal.purpose === 'file') {
    await p2pEngine.handleSignal(signal);
    return;
  }
  if (signal.kind === 'offer' && signal.sdp) {
    if (!canCommunicateWith(signal.fromId)) {
      realtime.sendRTCSignal(signal.fromId, {
        kind: 'reject',
        callId: signal.callId,
        fromId: currentUser.value.id,
        toId: signal.fromId,
        reason: 'blocked',
        timestamp: Date.now(),
      });
      return;
    }
    if (callState.value.phase !== 'idle') {
      realtime.sendRTCSignal(signal.fromId, {
        kind: 'reject',
        callId: signal.callId,
        fromId: currentUser.value.id,
        toId: signal.fromId,
        reason: 'busy',
        timestamp: Date.now(),
      });
      return;
    }
    pendingIncomingOffer = signal;
    const peer = directory.value[signal.fromId];
    callState.value = {
      callId: signal.callId,
      peerId: signal.fromId,
      peerName: signal.fromName || peer?.displayName || `@${signal.fromId}`,
      peerAvatar: signal.fromAvatar || peer?.avatarDataUrl || '',
      direction: 'incoming',
      callType: signal.callType === 'video' ? 'video' : 'audio',
      cameraOff: false,
      phase: 'ringing',
      startedAt: null,
      durationSec: 0,
      muted: false,
      speakerBoost: true,
      errorMsg: '',
      spectrum: Array(12).fill(20),
    };
    voiceEngine.startTone('ringing', settings.value.soundEnabled);
    if (settings.value.vibrationEnabled && navigator.vibrate) {
      navigator.vibrate([200, 120, 200]);
    }
    return;
  }
  if (signal.callId !== callState.value.callId) return;
  if (signal.kind === 'answer' || signal.kind === 'ice') {
    await voiceEngine.handleSignal(signal);
    if (signal.kind === 'answer') {
      voiceEngine.stopTone();
      if (callState.value.phase === 'calling') {
        callState.value.phase = 'connected';
        if (!callDurationTimer) {
          callDurationTimer = window.setInterval(() => {
            if (callState.value.phase === 'connected') callState.value.durationSec++;
          }, 1000);
        }
      }
    }
  } else if (signal.kind === 'hangup' || signal.kind === 'reject') {
    finishActiveCall(
      signal.kind === 'reject' ? 'declined' : callState.value.phase === 'connected' ? 'answered' : 'missed'
    );
  }
}

async function acceptIncomingCall() {
  if (!pendingIncomingOffer || !pendingIncomingOffer.sdp || !currentUser.value) return;
  const offerSig = pendingIncomingOffer;
  const remoteSdp = pendingIncomingOffer.sdp;
  pendingIncomingOffer = null;
  voiceEngine.stopTone();
  wireVoiceEngine(offerSig.fromId, offerSig.callId);
  try {
    const answer = await voiceEngine.acceptOffer(remoteSdp, offerSig.callType === 'video');
    callState.value.phase = 'connected';
    if (callDurationTimer) window.clearInterval(callDurationTimer);
    callDurationTimer = window.setInterval(() => {
      if (callState.value.phase === 'connected') callState.value.durationSec++;
    }, 1000);
    realtime.sendRTCSignal(offerSig.fromId, {
      kind: 'answer',
      callId: offerSig.callId,
      fromId: currentUser.value.id,
      toId: offerSig.fromId,
      sdp: answer,
      timestamp: Date.now(),
    });
  } catch (err) {
    callState.value.errorMsg = err instanceof Error ? err.message : 'Microphone permission required.';
  }
}

function declineIncomingCall() {
  if (!currentUser.value) return;
  if (callState.value.peerId) {
    realtime.sendRTCSignal(callState.value.peerId, {
      kind: 'reject',
      callId: callState.value.callId,
      fromId: currentUser.value.id,
      toId: callState.value.peerId,
      timestamp: Date.now(),
    });
  }
  pendingIncomingOffer = null;
  finishActiveCall('declined');
}

function hangupCall() {
  if (!currentUser.value) return;
  if (callState.value.peerId) {
    realtime.sendRTCSignal(callState.value.peerId, {
      kind: 'hangup',
      callId: callState.value.callId,
      fromId: currentUser.value.id,
      toId: callState.value.peerId,
      timestamp: Date.now(),
    });
  }
  finishActiveCall(callState.value.phase === 'connected' ? 'answered' : 'missed');
}

function finishActiveCall(outcome: CallRecord['outcome']) {
  if (callDurationTimer) {
    window.clearInterval(callDurationTimer);
    callDurationTimer = null;
  }
  if (callState.value.phase !== 'idle' && callState.value.peerId) {
    callsLog.value = [
      {
        id: callState.value.callId,
        peerId: callState.value.peerId,
        peerName: callState.value.peerName,
        peerAvatar: callState.value.peerAvatar,
        direction: callState.value.direction,
        outcome,
        durationSec: callState.value.durationSec,
        callType: callState.value.callType,
        timestamp: Date.now(),
      },
      ...callsLog.value,
    ].slice(0, 100);
    persistCalls();
  }
  voiceEngine.cleanup();
  pendingIncomingOffer = null;
  callState.value.phase = 'idle';
  callState.value.durationSec = 0;
}

function toggleCallMute() {
  callState.value.muted = !callState.value.muted;
  voiceEngine.setMuted(callState.value.muted);
}

function toggleCallSpeaker() {
  callState.value.speakerBoost = !callState.value.speakerBoost;
  voiceEngine.setSpeakerBoost(callState.value.speakerBoost);
}

function toggleCallCamera() {
  callState.value.cameraOff = !callState.value.cameraOff;
  voiceEngine.setCameraOff(callState.value.cameraOff);
}

function switchCallCamera() {
  voiceEngine.switchCamera();
}

onMounted(async () => {
  presenceTickTimer = window.setInterval(() => {
    nowTick.value = Date.now();
  }, 8000);
  expiryTimer = window.setInterval(purgeExpiredMessages, 5000);
  window.addEventListener('hashchange', checkSecretRoute);
  await checkSecretRoute();

  // Hydrate persistent profiles, public messages, and audit entries from IndexedDB
  document.addEventListener('visibilitychange', handleForegroundVisibility);
  window.addEventListener('focus', handleForegroundVisibility);
  window.addEventListener('pagehide', flushPersistChatsNow);

  try {
    dismissedBannerKey.value = localStorage.getItem('ck_dismissed_banner_v1') || '';
  } catch {}
  const [persistedProfiles, persistedPublic, persistedAudit, persistedWallpaper, persistedAdminCfg] = await Promise.all([
    loadAllProfilesPersistent(),
    loadPublicMessagesPersistent(),
    loadAuditPersistent(),
    loadWallpaperPersistent(),
    loadAdminConfigPersistent(),
  ]);
  if (persistedAdminCfg) applyRemoteAdminConfig(persistedAdminCfg);
  if (persistedWallpaper && !chatWallpaperUrl.value && wallpaperUpdatedAt.value === 0) {
    chatWallpaperUrl.value = persistedWallpaper;
  }
  directory.value = { ...persistedProfiles, ...directory.value };
  if (persistedPublic.length > 0) publicMessages.value = persistedPublic;
  if (persistedAudit.length > 0) {
    const byId = new Map<string, AuditEntry>();
    for (const e of [...persistedAudit, ...auditEntries.value]) byId.set(e.eventId, e);
    auditEntries.value = Array.from(byId.values()).sort((a, b) => b.timestamp - a.timestamp);
  }

  const savedId = localStorage.getItem(SESSION_KEY);
  if (savedId) {
    const profile = directory.value[savedId];
    if (profile) {
      await handleAuthenticated(profile, false, false);
      if (!isAdminVaultRoute.value && !sessionStorage.getItem('ck_visit_logged')) {
        sessionStorage.setItem('ck_visit_logged', '1');
        recordClientTelemetry('visit', profile.id, profile.displayName);
      }
      return;
    }
  }

  setupRealtime('');
  if (!isAdminVaultRoute.value && !sessionStorage.getItem('ck_visit_logged')) {
    sessionStorage.setItem('ck_visit_logged', '1');
    recordClientTelemetry('visit', '', 'بازدیدکننده مهمان');
  }
});

onUnmounted(() => {
  window.removeEventListener('hashchange', checkSecretRoute);
  document.removeEventListener('visibilitychange', handleForegroundVisibility);
  window.removeEventListener('focus', handleForegroundVisibility);
  window.removeEventListener('pagehide', flushPersistChatsNow);
  flushPersistChatsNow();
  realtime.disconnect();
  voiceEngine.cleanup();
  p2pEngine.cleanup();
  for (const id of Object.keys(cloudUploads.value)) cancelCloudUpload(id);
  for (const url of Object.values(p2pMediaUrls.value)) {
    try { URL.revokeObjectURL(url); } catch {}
  }
  localP2PFiles.clear();
  if (presenceTickTimer) window.clearInterval(presenceTickTimer);
  if (expiryTimer) window.clearInterval(expiryTimer);
  if (callDurationTimer) window.clearInterval(callDurationTimer);
  if (wallpaperDimPublishTimer) window.clearTimeout(wallpaperDimPublishTimer);
  for (const timer of Object.values(dmTypingTimers)) {
    window.clearTimeout(timer);
  }
});
</script>

<template>
  <!-- Secret Sovereign Admin Vault (Hidden Hash Route Only) -->
  <AdminVault
    v-if="isAdminVaultRoute"
    :audit-entries="auditEntries"
    :directory="directory"
    :presence-map="presenceMap"
    :admin-config="adminConfig"
    @record-audit="(entry) => { saveAuditEntry(entry); realtime.publishAuditEntry(entry); }"
    @update-admin-config="handleUpdateAdminConfig"
    @broadcast="handleAdminBroadcast"
    @delete-user="handleAdminDeleteUser"
    @reset-password="handleAdminResetPassword"
    @send-system-msg="handleAdminSendSystemMsg"
    @delete-audit-entries="handleAdminDeleteAuditEntries"
    @exit-vault="isAdminVaultRoute = false"
  />

  <template v-else>
    <!-- Maintenance Mode Screen (for non-admin visitors & users) -->
    <div
      v-if="adminConfig.maintenanceMode"
      dir="rtl"
      class="app-viewport bg-[#080C14] text-slate-100 flex flex-col items-center justify-center p-6 text-center"
    >
      <div class="w-16 h-16 rounded-2xl bg-amber-400/15 border border-amber-400/30 text-amber-400 flex items-center justify-center mb-4">
        <Wrench class="w-8 h-8" />
      </div>
      <h1 class="text-xl font-extrabold mb-2">زهرا پرنسس · در حال به‌روزرسانی</h1>
      <p class="text-sm text-slate-400 max-w-sm leading-relaxed">
        {{ adminConfig.maintenanceMessage || 'برنامه در حال به‌روزرسانی کوتاه است. لطفاً کمی بعد دوباره سر بزنید.' }}
      </p>
    </div>

    <!-- Banned / Deleted Account Screen -->
    <div
      v-else-if="isCurrentUserBanned || isCurrentUserDeleted"
      dir="rtl"
      class="app-viewport bg-[#080C14] text-slate-100 flex flex-col items-center justify-center p-6 text-center"
    >
      <div class="w-16 h-16 rounded-2xl bg-rose-500/15 border border-rose-500/30 text-rose-400 flex items-center justify-center mb-4">
        <Ban class="w-8 h-8" />
      </div>
      <h1 class="text-xl font-extrabold mb-2">
        {{ isCurrentUserDeleted ? 'حساب شما حذف شده است' : 'حساب شما مسدود شده است' }}
      </h1>
      <p class="text-sm text-slate-400 max-w-sm leading-relaxed mb-5">
        {{ isCurrentUserDeleted ? 'این حساب توسط مدیریت برنامه حذف شده است.' : 'دسترسی این حساب توسط مدیریت برنامه محدود شده است.' }}
      </p>
      <button
        type="button"
        @click="handleLogout"
        class="min-h-[44px] px-6 rounded-xl bg-rose-500 text-white text-sm font-bold hover:opacity-90"
      >
        خروج از حساب
      </button>
    </div>

    <template v-else>
    <!-- Global Admin Announcement Banner -->
    <div
      v-if="showGlobalBanner"
      class="shrink-0 z-40 px-3 py-2 text-xs font-bold flex items-center justify-between gap-2"
      :class="adminConfig.bannerTone === 'warning' ? 'bg-amber-500 text-slate-950' : adminConfig.bannerTone === 'success' ? 'bg-emerald-500 text-slate-950' : 'bg-sky-500 text-slate-950'"
    >
      <div class="flex items-center gap-2 min-w-0">
        <Megaphone class="w-4 h-4 shrink-0" />
        <span class="leading-snug">{{ adminConfig.bannerText }}</span>
      </div>
      <button
        type="button"
        @click="dismissBanner"
        class="p-1 rounded-lg hover:bg-black/10 shrink-0"
        aria-label="Close banner"
      >
        <X class="w-3.5 h-3.5" />
      </button>
    </div>

    <!-- Offline status strip -->
    <div
      v-if="!isNetworkOnline"
      class="bg-amber-500 text-slate-950 text-xs font-bold text-center py-1 px-3"
    >
      {{
        settings.lang === 'fa'
          ? 'حالت آفلاین — پیام‌ها در حافظه دائمی ذخیره و پس از اتصال ارسال می‌شوند'
          : 'Offline Mode — Saved locally & queued until reconnected'
      }}
    </div>

    <!-- Auth View -->
    <AuthScreen
      v-if="!currentUser"
      :lang="settings.lang"
      :theme="settings.theme"
      :connection-state="connectionState"
      :directory-synced="directorySynced"
      :directory="directory"
      :can-install="!!canPromptInstall"
      :is-installed="isInstalled"
      :wait-for-sync="() => realtime.waitForInitialSync(2000)"
      :registration-open="adminConfig.registrationOpen"
      :banned-user-ids="adminConfig.bannedUserIds"
      :deleted-user-ids="adminConfig.deletedUserIds"
      @authenticated="(p, isNew) => handleAuthenticated(p, isNew, true)"
      @toggle-lang="settings.lang = settings.lang === 'fa' ? 'en' : 'fa'"
      @toggle-theme="settings.theme = settings.theme === 'dark' ? 'light' : 'dark'"
      @install-app="handleInstallApp"
    />

    <!-- Main Responsive Messenger Shell -->
    <div
      v-else
      :data-accent="settings.accent || 'gold'" class="app-viewport flex flex-col bg-slate-50 dark:bg-[#080C14] text-slate-900 dark:text-slate-100 overflow-hidden"
    >
      <!-- Mobile Compact Sticky Header (52px) when NOT inside an open mobile chat -->
      <header
        v-if="!(activeTab === 'chats' && activePeerId)"
        class="md:hidden shrink-0 h-13 px-4 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-xl border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between gap-3 pt-safe"
      >
        <div class="flex items-center gap-2.5 min-w-0">
          <div class="w-8 h-8 rounded-xl accent-bg flex items-center justify-center shrink-0 shadow-sm shadow-amber-500/20">
            <Crown class="w-4 h-4" />
          </div>
          <span class="text-base font-extrabold truncate">{{ t.brand }}</span>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <button
            v-if="!isInstalled && !hideChatInstall && activeTab !== 'chats'"
            type="button"
            @click="handleInstallApp"
            class="min-h-[36px] px-2.5 rounded-xl accent-soft-bg accent-text text-[11px] font-bold flex items-center gap-1"
          >
            <Smartphone class="w-3.5 h-3.5" />
            <span>{{ settings.lang === 'fa' ? 'نصب وب‌اپ' : 'Install' }}</span>
          </button>
          <button type="button" @click="activeTab = 'settings'" class="rounded-full">
            <AvatarBadge
              :name="currentUser.displayName"
              :avatar="currentUser.avatarDataUrl"
              size="sm"
              :show-presence="true"
              :online="connectionState === 'connected'"
            />
          </button>
        </div>
      </header>

      <!-- Desktop Split Pane + Mobile Body -->
      <div class="flex-1 flex min-h-0 overflow-hidden">
        <!-- Desktop Navigation Rail -->
        <aside class="hidden md:flex w-20 shrink-0 flex-col items-center justify-between py-4 bg-white dark:bg-[#0C121E] border-e border-slate-200 dark:border-white/[0.08]">
          <div class="flex flex-col items-center gap-5">
            <div class="w-11 h-11 rounded-2xl accent-bg flex items-center justify-center shadow-lg shadow-amber-500/15">
              <Crown class="w-6 h-6" />
            </div>
            <nav class="flex flex-col items-center gap-2">

              <button
                type="button"
                @click="activeTab = 'chats'"
                class="relative w-12 h-12 rounded-2xl flex items-center justify-center transition"
                :class="activeTab === 'chats' && activePeerId !== PUBLIC_ROOM_ID ? 'accent-soft-bg accent-text' : 'text-slate-400 hover:text-slate-900 dark:hover:text-white'"
                :aria-label="t.tabChats"
              >
                <MessageCircle class="w-5 h-5" />
                <span
                  v-if="totalUnread > 0"
                  class="absolute top-1.5 end-1.5 min-w-[18px] h-[18px] px-1 rounded-full accent-bg text-[10px] font-bold flex items-center justify-center"
                >
                  {{ totalUnread }}
                </span>
              </button>
              <button
                type="button"
                @click="activeTab = 'calls'"
                class="w-12 h-12 rounded-2xl flex items-center justify-center transition"
                :class="activeTab === 'calls' ? 'accent-soft-bg accent-text' : 'text-slate-400 hover:text-slate-900 dark:hover:text-white'"
                :aria-label="t.tabCalls"
              >
                <Phone class="w-5 h-5" />
              </button>
              <button
                type="button"
                @click="activeTab = 'people'"
                class="relative w-12 h-12 rounded-2xl flex items-center justify-center transition"
                :class="activeTab === 'people' ? 'accent-soft-bg accent-text' : 'text-slate-400 hover:text-slate-900 dark:hover:text-white'"
                :aria-label="t.tabPeople"
              >
                <Users class="w-5 h-5" />
                <span
                  v-if="incomingRequestsCount > 0"
                  class="absolute top-1.5 end-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center"
                >
                  {{ incomingRequestsCount }}
                </span>
              </button>
              <button
                type="button"
                @click="activeTab = 'settings'"
                class="w-12 h-12 rounded-2xl flex items-center justify-center transition"
                :class="activeTab === 'settings' ? 'accent-soft-bg accent-text' : 'text-slate-400 hover:text-slate-900 dark:hover:text-white'"
                :aria-label="t.tabSettings"
              >
                <Settings class="w-5 h-5" />
              </button>
            </nav>
          </div>
          <div class="flex flex-col items-center gap-3">
            <button
              v-if="!isInstalled"
              type="button"
              @click="handleInstallApp"
              class="w-11 h-11 rounded-2xl accent-soft-bg accent-text flex items-center justify-center hover:opacity-90"
              :aria-label="t.installAppBtn"
            >
              <Smartphone class="w-5 h-5" />
            </button>
            <button type="button" @click="activeTab = 'settings'" class="rounded-full">
              <AvatarBadge
                :name="currentUser.displayName"
                :avatar="currentUser.avatarDataUrl"
                size="md"
                :show-presence="true"
                :online="connectionState === 'connected'"
              />
            </button>
          </div>
        </aside>

        <!-- Desktop Sidebar List OR Active Mobile Tab -->
        <aside
          v-if="activeTab === 'chats'"
          class="w-full md:w-80 lg:w-96 flex-1 md:flex-none min-h-0 shrink-0 bg-white dark:bg-[#111827]/95 border-e border-slate-200 dark:border-white/[0.08] flex-col overflow-hidden"
          :class="activePeerId ? 'hidden md:flex' : 'flex'"
        >
          <div class="hidden md:flex items-center justify-between px-4 h-14 border-b border-slate-200 dark:border-white/[0.08]">
            <h1 class="text-base font-extrabold">{{ t.brand }} · {{ t.tabChats }}</h1>
            <span class="text-[11px] font-semibold text-slate-400 flex items-center gap-1.5">
              <span
                class="w-2 h-2 rounded-full"
                :class="connectionState === 'connected' ? 'bg-emerald-500' : 'bg-amber-500'"
              />
              <span>{{ connectionState === 'connected' ? t.online : '...' }}</span>
            </span>
          </div>
          <ChatListPane
            :lang="settings.lang"
            :current-user="currentUser"
            :conversations="conversations"
            :active-peer-id="activePeerId"
            :presence-map="presenceMap"
            :typing-map="typingMap"
            :directory="directory"
            :badges="adminConfig.badges"
            :show-install-btn="!isInstalled && !hideChatInstall"
            :can-direct-install="!!canPromptInstall"
            @select-peer="openChatWithPeer"
            @open-direct-id="openChatWithPeer"
            @install-app="handleInstallApp"
            @hide-install="hideChatInstallBanner"
          />
        </aside>

        <!-- Main Stage -->
        <main
          class="flex-1 min-w-0 h-full overflow-hidden"
          :class="activeTab === 'chats' && !activePeerId ? 'hidden md:flex md:flex-col' : 'flex flex-col'"
        >
          <template v-if="activeTab === 'chats'">
            <ChatRoomPane
              v-if="activePeerId"
              :lang="settings.lang"
              :current-user="currentUser"
              :peer-id="activePeerId"
              :peer-profile="directory[activePeerId]"
              :presence="presenceMap[activePeerId]"
              :is-typing="!!typingMap[activePeerId]"
              :messages="activeMessages"
              :directory="directory"
              :relation-status="getRelationStatus(activePeerId)"
              :is-chat-pinned="pinnedChatIds.includes(activePeerId)"
              :timer-sec="chatTimersMap[activePeerId] || 0"
              :wallpaper-url="chatWallpaperUrl"
              :wallpaper-dim="settings.wallpaperDim ?? 35"
              :peer-badge="adminConfig.badges?.[activePeerId]"
              :calls-enabled="adminConfig.callsEnabled"
              :video-calls-enabled="adminConfig.videoCallsEnabled"
              :voice-enabled="adminConfig.voiceEnabled"
              :media-enabled="adminConfig.mediaEnabled"
              :media-progress="mediaProgressMap"
              :p2p-transfers="p2pTransfers"
              :p2p-media-urls="p2pMediaUrls"
              :p2p-saved-to-disk="p2pSavedToDisk"
              :cloud-uploads="cloudUploads"
              @back="activePeerId = null"
              @send-text="(txt, replyTo) => sendChatMessage('text', txt, { replyTo })"
              @send-voice="(url, dur) => sendChatMessage('voice', '', { mediaDataUrl: url, voiceDurationSec: dur })"
              @send-image="(url, caption) => sendChatMessage('image', caption, { mediaDataUrl: url })"
              @send-video="(url, caption) => sendChatMessage('video', caption, { mediaDataUrl: url })"
              @send-file="(url, name, size, caption) => sendChatMessage('file', caption, { mediaDataUrl: url, fileName: name, fileSize: size })"
              @send-p2p-file="sendP2PFile"
              @request-p2p="requestP2PFile"
              @cancel-p2p="cancelP2PTransfer"
              @retry-cloud-upload="retryCloudUpload"
              @send-game="(gameData) => sendChatMessage('game', 'Tic-Tac-Toe Game', { gameData })"
              @send-location="(lat, lng, caption) => sendChatMessage('location', caption, { latitude: lat, longitude: lng })"
              @start-call="(ctype) => activePeerId && startVoiceCall(activePeerId, ctype)"
              @open-peer="openChatWithPeer"
              @typing="handleTypingEmit"
              @react="handleReaction"
              @edit-msg="handleEditMessage"
              @delete-msg="handleDeleteMessage"
              @delete-chat="activePeerId && handleDeleteChat(activePeerId)"
              @toggle-pin-chat="activePeerId && togglePinChat(activePeerId)"
              @toggle-pin-msg="togglePinMessage"
              @set-timer="(sec) => activePeerId && setChatTimer(activePeerId, sec)"
              @update-wallpaper="handleUpdateWallpaper"
              @update-wallpaper-dim="(d) => handleUpdateSettings({ ...settings, wallpaperDim: d })"
              @send-request="activePeerId && sendChatRequest(activePeerId)"
              @accept-request="activePeerId && acceptChatRequest(activePeerId)"
              @reject-block="activePeerId && rejectAndBlockUser(activePeerId)"
              @unblock="activePeerId && unblockUser(activePeerId)"
              @retry-media="(msgId) => requestMissingMedia(activePeerId || undefined, true, [msgId])"
            />
            <div v-else class="flex-1 flex flex-col items-center justify-center p-8 text-center">
              <div class="w-16 h-16 rounded-2xl accent-soft-bg accent-text flex items-center justify-center mb-4">
                <Crown class="w-8 h-8" />
              </div>
              <h2 class="text-xl font-extrabold">{{ t.brand }}</h2>
              <p class="text-sm text-slate-500 dark:text-slate-400 mt-1.5 max-w-sm">
                {{ t.emptyChatsHint }}
              </p>
              <button
                type="button"
                @click="activeTab = 'people'"
                class="mt-5 px-5 py-2.5 rounded-xl accent-bg text-xs font-bold flex items-center gap-2 hover:opacity-90"
              >
                <Users class="w-4 h-4" />
                <span>{{ t.searchUserTitle }}</span>
              </button>
            </div>
          </template>

          <CallsPane
            v-else-if="activeTab === 'calls'"
            :lang="settings.lang"
            :calls="callsLog"
            @call-peer="startVoiceCall"
          />

          <PeoplePane
            v-else-if="activeTab === 'people'"
            :lang="settings.lang"
            :current-user="currentUser"
            :directory="directory"
            :presence-map="presenceMap"
            :relations-map="relationsMap"
            :badges="adminConfig.badges"
            :excluded-ids="excludedUserIds"
            @chat-peer="openChatWithPeer"
            @call-peer="startVoiceCall"
            @send-request="sendChatRequest"
            @accept-request="acceptChatRequest"
            @reject-block="rejectAndBlockUser"
            @unblock="unblockUser"
            @refresh-directory="() => { realtime.refreshDirectoryAndRelations(); syncOwnIdentityAndPendingRelations(true); }"
          />

          <SettingsPane
            v-else-if="activeTab === 'settings'"
            :profile="currentUser"
            :settings="settings"
            :connection-state="connectionState"
            :connected-endpoint="connectedEndpoint"
            :is-installed="isInstalled"
            :wallpaper-url="chatWallpaperUrl"
            @update-profile="handleUpdateProfile"
            @update-settings="handleUpdateSettings"
            @update-wallpaper="handleUpdateWallpaper"
            @install-app="handleInstallApp"
            @logout="handleLogout"
          />
        </main>
      </div>

      <!-- Mobile Bottom Navigation Bar (4 tabs, always anchored inside 100dvh viewport) -->
      <nav
        v-if="!(activeTab === 'chats' && activePeerId)"
        class="md:hidden shrink-0 z-30 min-h-[58px] bg-white/95 dark:bg-[#111827]/95 backdrop-blur-xl border-t border-slate-200 dark:border-white/[0.08] grid grid-cols-4 items-center pb-safe"
        aria-label="Mobile bottom navigation"
      >
        <button
          type="button"
          @click="activeTab = 'chats'; activePeerId = null"
          class="relative h-full py-1.5 flex flex-col items-center justify-center gap-0.5"
          :class="activeTab === 'chats' ? 'accent-text' : 'text-slate-500 dark:text-slate-400'"
        >
          <MessageCircle class="w-5 h-5" />
          <span class="text-[10px] font-bold">{{ t.tabChats }}</span>
          <span
            v-if="totalUnread > 0"
            class="absolute top-1 end-4 min-w-[16px] h-4 px-1 rounded-full accent-bg text-[9px] font-bold flex items-center justify-center"
          >
            {{ totalUnread }}
          </span>
        </button>
        <button
          type="button"
          @click="activeTab = 'calls'"
          class="h-full py-1.5 flex flex-col items-center justify-center gap-0.5"
          :class="activeTab === 'calls' ? 'accent-text' : 'text-slate-500 dark:text-slate-400'"
        >
          <Phone class="w-5 h-5" />
          <span class="text-[10px] font-bold">{{ t.tabCalls }}</span>
        </button>
        <button
          type="button"
          @click="activeTab = 'people'"
          class="relative h-full py-1.5 flex flex-col items-center justify-center gap-0.5"
          :class="activeTab === 'people' ? 'accent-text' : 'text-slate-500 dark:text-slate-400'"
        >
          <Users class="w-5 h-5" />
          <span class="text-[10px] font-bold">{{ t.tabPeople }}</span>
          <span
            v-if="incomingRequestsCount > 0"
            class="absolute top-1 end-4 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center"
          >
            {{ incomingRequestsCount }}
          </span>
        </button>
        <button
          type="button"
          @click="activeTab = 'settings'"
          class="h-full flex flex-col items-center justify-center gap-0.5"
          :class="activeTab === 'settings' ? 'accent-text' : 'text-slate-500 dark:text-slate-400'"
        >
          <Settings class="w-5 h-5" />
          <span class="text-[10px] font-bold">{{ t.tabSettings }}</span>
        </button>
      </nav>
    </div>

    <!-- Live Voice Call Overlay -->
    <VoiceCallOverlay
      :lang="settings.lang"
      :call-state="callState"
      :local-stream="localCallStream"
      :remote-stream="remoteCallStream"
      @accept="acceptIncomingCall"
      @decline="declineIncomingCall"
      @hangup="hangupCall"
      @toggle-mute="toggleCallMute"
      @toggle-speaker="toggleCallSpeaker"
      @toggle-camera="toggleCallCamera"
      @switch-camera="switchCallCamera"
    />

    <!-- PWA Install Guide Modal -->
    <div
      v-if="installHelpModal !== 'none'"
      @click="installHelpModal = 'none'"
      class="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        @click.stop
        class="w-full max-w-sm rounded-3xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 p-6 space-y-4 shadow-2xl"
      >
        <div class="flex items-center justify-between">
          <h3 class="text-base font-extrabold">
            {{
              installHelpModal === 'ios'
                ? t.iosGuideTitle
                : installHelpModal === 'inapp'
                  ? (settings.lang === 'fa' ? 'باز کردن در مرورگر کروم' : 'Open in Browser')
                  : t.installAppBtn
            }}
          </h3>
          <button type="button" @click="installHelpModal = 'none'" class="p-1.5">
            <X class="w-4 h-4" />
          </button>
        </div>
        <p class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line">
          {{
            installHelpModal === 'ios'
              ? t.iosGuideBody
              : installHelpModal === 'inapp'
                ? (settings.lang === 'fa'
                    ? 'شما داخل مرورگر داخلی (مثل تلگرام یا اینستاگرام) هستید که اجازه نصب مستقیم نمی‌دهد. لینک زیر را کپی کنید و در کروم باز کنید تا دکمه نصب مستقیم فعال شود.'
                    : 'You are inside an in-app browser which blocks direct installation. Copy the link below and open it in Chrome to install directly.')
                : (settings.lang === 'fa'
                    ? 'مرورگر این گوشی هنوز پنجره نصب خودکار را فعال نکرده است (مثلاً در حالت ناشناس/Incognito یا پس از رد کردن قبلی).\n۱. در منوی سه‌نقطه بالای کروم گزینه «Install app / نصب برنامه» یا «Add to Home screen» را بزنید.\n۲. اگر گزینه نبود، یک‌بار صفحه را رفرش کنید یا در مرورگر اصلی کروم (خارج از حالت ناشناس) باز کنید.'
                    : t.manualInstallBody)
          }}
        </p>
        <button
          v-if="installHelpModal === 'inapp'"
          type="button"
          @click="copyAppUrlForBrowser"
          class="w-full min-h-[44px] rounded-xl accent-bg text-xs font-bold"
        >
          {{
            installLinkCopied
              ? (settings.lang === 'fa' ? 'لینک کپی شد! در کروم باز کنید' : 'Copied! Open in Chrome')
              : (settings.lang === 'fa' ? 'کپی لینک برنامه' : 'Copy App Link')
          }}
        </button>
        <button
          type="button"
          @click="installHelpModal = 'none'"
          class="w-full min-h-[44px] rounded-xl text-xs font-bold"
          :class="installHelpModal === 'inapp' ? 'border border-slate-200 dark:border-slate-700' : 'accent-bg'"
        >
          {{ t.close }}
        </button>
      </div>
    </div>
    </template>
  </template>
</template>
