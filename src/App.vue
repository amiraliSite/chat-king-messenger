<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { Crown, MessageCircle, Phone, Settings, Users, Smartphone, X } from 'lucide-vue-next';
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
import { playUiTone } from './services/crypto';
import { COPY } from './services/i18n';
import { ChatKingRealtime } from './services/realtime';
import {
  detectDeviceSummary,
  ejectToPublicRoot,
  isSecretAdminHash,
  isVaultLockedOut,
} from './services/security';
import { VoiceCallEngine } from './services/webrtc';
import type {
  ActiveCallState,
  AuditEntry,
  AuditEventType,
  CallRecord,
  ChatMessage,
  ConnectionState,
  MainTab,
  PresenceInfo,
  RTCSignalPacket,
  UserProfile,
  UserSettings,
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
  customServerUrl: 'ws://localhost:3000/ws',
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

function loadAuditLog(): AuditEntry[] {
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

const directory = ref<Record<string, UserProfile>>({});
const presenceMap = ref<Record<string, PresenceInfo>>({});
const typingMap = ref<Record<string, boolean>>({});
const chatsMap = ref<Record<string, ChatMessage[]>>({});
const unreadMap = ref<Record<string, number>>({});
const callsLog = ref<CallRecord[]>([]);
const auditEntries = ref<AuditEntry[]>(loadAuditLog());

const connectionState = ref<ConnectionState>('connecting');
const connectedEndpoint = ref('');
const installHelpModal = ref<'none' | 'ios' | 'manual'>('none');

const { canPromptInstall, isInstalled, isNetworkOnline, triggerInstall } = usePWAInstall();
const t = computed(() => COPY[settings.value.lang]);

const realtime = new ChatKingRealtime();
const voiceEngine = new VoiceCallEngine();

let pendingIncomingOffer: RTCSignalPacket | null = null;
let callDurationTimer: number | null = null;

const callState = ref<ActiveCallState>({
  callId: '',
  peerId: '',
  peerName: '',
  peerAvatar: '',
  direction: 'outgoing',
  phase: 'idle',
  startedAt: null,
  durationSec: 0,
  muted: false,
  speakerBoost: true,
  errorMsg: '',
  spectrum: Array(12).fill(18),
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
    auditEntries.value = [entry, ...auditEntries.value].slice(0, 500);
    try {
      localStorage.setItem(AUDIT_KEY, JSON.stringify(auditEntries.value));
    } catch {
      // ignore quota
    }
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

function accountStorageKey(suffix: string): string {
  return `ck_acc_${currentUser.value?.id || 'guest'}_${suffix}`;
}

function loadAccountData(userId: string) {
  try {
    const savedChats = localStorage.getItem(`ck_acc_${userId}_chats`);
    chatsMap.value = savedChats ? JSON.parse(savedChats) : { [userId]: [] };
    if (!chatsMap.value[userId]) {
      chatsMap.value[userId] = [];
    }
    const savedUnread = localStorage.getItem(`ck_acc_${userId}_unread`);
    unreadMap.value = savedUnread ? JSON.parse(savedUnread) : {};
    const savedCalls = localStorage.getItem(`ck_acc_${userId}_calls`);
    callsLog.value = savedCalls ? JSON.parse(savedCalls) : [];
  } catch {
    chatsMap.value = { [userId]: [] };
    unreadMap.value = {};
    callsLog.value = [];
  }
}

function persistChats() {
  if (!currentUser.value) return;
  localStorage.setItem(accountStorageKey('chats'), JSON.stringify(chatsMap.value));
  localStorage.setItem(accountStorageKey('unread'), JSON.stringify(unreadMap.value));
}

function persistCalls() {
  if (!currentUser.value) return;
  localStorage.setItem(accountStorageKey('calls'), JSON.stringify(callsLog.value));
}

function ensurePeerConversation(peerId: string) {
  if (!chatsMap.value[peerId]) {
    chatsMap.value = { ...chatsMap.value, [peerId]: [] };
    persistChats();
  }
}

function setupRealtime(userId: string) {
  realtime.setListeners({
    onConnectionChange(state, endpoint) {
      connectionState.value = state;
      connectedEndpoint.value = endpoint;
    },
    onUserDirectoryUpdate(profile) {
      directory.value = { ...directory.value, [profile.id]: profile };
      localStorage.setItem(`ck_profile_${profile.id}`, JSON.stringify(profile));
    },
    onPresenceUpdate(presence) {
      presenceMap.value = { ...presenceMap.value, [presence.id]: presence };
    },
    onAuditEntry(entry) {
      saveAuditEntry(entry);
    },
    onInboxPacket(packet) {
      if (!currentUser.value) return;
      if (packet.type === 'message') {
        const msg = packet.message;
        const peerId = msg.fromId === currentUser.value.id ? msg.toId : msg.fromId;
        if (packet.senderProfile) {
          directory.value = { ...directory.value, [packet.senderProfile.id]: packet.senderProfile };
        }
        ensurePeerConversation(peerId);
        const list = chatsMap.value[peerId] ?? [];
        if (list.some((m) => m.id === msg.id)) return;

        const isViewing = activeTab.value === 'chats' && activePeerId.value === peerId;
        const nextMsg: ChatMessage = { ...msg, status: isViewing ? 'seen' : 'delivered' };
        chatsMap.value = {
          ...chatsMap.value,
          [peerId]: [...list, nextMsg],
        };

        if (!isViewing && msg.fromId !== currentUser.value.id) {
          unreadMap.value = {
            ...unreadMap.value,
            [peerId]: (unreadMap.value[peerId] || 0) + 1,
          };
          playUiTone('message', settings.value.soundEnabled);
          if (settings.value.vibrationEnabled && navigator.vibrate) {
            navigator.vibrate(60);
          }
        }

        if (msg.fromId !== currentUser.value.id) {
          realtime.sendInboxPacket(msg.fromId, {
            type: 'ack',
            messageIds: [msg.id],
            fromId: currentUser.value.id,
            toId: msg.fromId,
            status: isViewing ? 'seen' : 'delivered',
          });
        }
        persistChats();
      } else if (packet.type === 'ack') {
        const peerId = packet.fromId;
        const list = chatsMap.value[peerId];
        if (!list) return;
        const ids = new Set(packet.messageIds);
        chatsMap.value = {
          ...chatsMap.value,
          [peerId]: list.map((m) => (ids.has(m.id) ? { ...m, status: packet.status } : m)),
        };
        persistChats();
      } else if (packet.type === 'typing') {
        typingMap.value = { ...typingMap.value, [packet.fromId]: packet.isTyping };
      } else if (packet.type === 'reaction') {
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
      }
    },
    onRTCSignal(signal) {
      handleIncomingRTCSignal(signal);
    },
  });

  realtime.connect(userId, settings.value.relayMode, settings.value.customServerUrl, isAdminVaultRoute.value);
}

function handleAuthenticated(profile: UserProfile, isNew: boolean, recordAudit = true) {
  currentUser.value = profile;
  directory.value = { ...directory.value, [profile.id]: profile };
  localStorage.setItem(SESSION_KEY, profile.id);
  localStorage.setItem(`ck_profile_${profile.id}`, JSON.stringify(profile));
  loadAccountData(profile.id);
  setupRealtime(profile.id);
  realtime.publishUserProfile(profile);
  if (recordAudit) {
    recordClientTelemetry(isNew ? 'register' : 'login', profile.id, profile.displayName);
  }
  activeTab.value = 'chats';
}

function handleUpdateProfile(updated: UserProfile) {
  currentUser.value = updated;
  directory.value = { ...directory.value, [updated.id]: updated };
  localStorage.setItem(`ck_profile_${updated.id}`, JSON.stringify(updated));
  realtime.publishUserProfile(updated);
}

function handleUpdateSettings(updated: UserSettings) {
  const relayChanged =
    updated.relayMode !== settings.value.relayMode ||
    updated.customServerUrl !== settings.value.customServerUrl;
  settings.value = updated;
  if (relayChanged && currentUser.value) {
    setupRealtime(currentUser.value.id);
  }
}

function handleLogout() {
  realtime.disconnect();
  voiceEngine.cleanup();
  localStorage.removeItem(SESSION_KEY);
  currentUser.value = null;
  activePeerId.value = null;
  setupRealtime('');
}

async function handleInstallApp() {
  const result = await triggerInstall();
  if (result === 'ios') {
    installHelpModal.value = 'ios';
  } else if (result === 'manual') {
    installHelpModal.value = 'manual';
  }
}

const conversations = computed<ConversationSummary[]>(() => {
  if (!currentUser.value) return [];
  const entries = Object.keys(chatsMap.value).map((peerId) => {
    const isSaved = peerId === currentUser.value!.id;
    const peerProfile = directory.value[peerId];
    const msgs = chatsMap.value[peerId] || [];
    const lastMessage = msgs[msgs.length - 1];
    return {
      peerId,
      peerName: isSaved ? t.value.savedMessages : peerProfile?.displayName || `@${peerId}`,
      peerAvatar: isSaved ? '' : peerProfile?.avatarDataUrl || '',
      lastMessage,
      unreadCount: unreadMap.value[peerId] || 0,
      isSaved,
    };
  });

  return entries.sort((a, b) => {
    const aTime = a.lastMessage?.timestamp || 0;
    const bTime = b.lastMessage?.timestamp || 0;
    if (aTime !== bTime) return bTime - aTime;
    return a.isSaved ? -1 : b.isSaved ? 1 : 0;
  });
});

const totalUnread = computed(() =>
  Object.values(unreadMap.value).reduce((acc, n) => acc + n, 0)
);

function openChatWithPeer(peerId: string) {
  ensurePeerConversation(peerId);
  activePeerId.value = peerId;
  activeTab.value = 'chats';
  if (unreadMap.value[peerId]) {
    const prevMsgs = chatsMap.value[peerId] || [];
    const unseenIds = prevMsgs
      .filter((m) => m.fromId === peerId && m.status !== 'seen')
      .map((m) => m.id);
    unreadMap.value = { ...unreadMap.value, [peerId]: 0 };
    persistChats();
    if (unseenIds.length > 0 && currentUser.value && peerId !== currentUser.value.id) {
      realtime.sendInboxPacket(peerId, {
        type: 'ack',
        messageIds: unseenIds,
        fromId: currentUser.value.id,
        toId: peerId,
        status: 'seen',
      });
    }
  }
}

function sendChatMessage(
  kind: 'text' | 'voice' | 'image',
  text: string,
  extra?: { mediaDataUrl?: string; voiceDurationSec?: number; replyTo?: ChatMessage }
) {
  if (!currentUser.value || !activePeerId.value) return;
  const peerId = activePeerId.value;
  const isSelf = peerId === currentUser.value.id;

  const msg: ChatMessage = {
    id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    fromId: currentUser.value.id,
    toId: peerId,
    kind,
    text,
    mediaDataUrl: extra?.mediaDataUrl,
    voiceDurationSec: extra?.voiceDurationSec,
    replyToId: extra?.replyTo?.id,
    replyPreview: extra?.replyTo ? extra.replyTo.text || t.value.voiceNote : undefined,
    timestamp: Date.now(),
    status: isSelf ? 'seen' : 'sent',
  };

  ensurePeerConversation(peerId);
  chatsMap.value = {
    ...chatsMap.value,
    [peerId]: [...(chatsMap.value[peerId] || []), msg],
  };
  persistChats();
  playUiTone('send', settings.value.soundEnabled);

  if (!isSelf) {
    realtime.sendInboxPacket(peerId, {
      type: 'message',
      message: msg,
      senderProfile: currentUser.value,
    });
  }
}

function handleReaction(messageId: string, emoji: string) {
  if (!currentUser.value || !activePeerId.value) return;
  const peerId = activePeerId.value;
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
  if (peerId !== currentUser.value.id) {
    realtime.sendInboxPacket(peerId, {
      type: 'reaction',
      messageId,
      fromId: currentUser.value.id,
      toId: peerId,
      emoji,
    });
  }
}

function handleDeleteMessage(messageId: string) {
  if (!activePeerId.value) return;
  const peerId = activePeerId.value;
  chatsMap.value = {
    ...chatsMap.value,
    [peerId]: (chatsMap.value[peerId] || []).filter((m) => m.id !== messageId),
  };
  persistChats();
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

async function startVoiceCall(peerId: string) {
  if (!currentUser.value || peerId === currentUser.value.id) return;
  const peer = directory.value[peerId];
  const callId = `call_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  callState.value = {
    callId,
    peerId,
    peerName: peer?.displayName || `@${peerId}`,
    peerAvatar: peer?.avatarDataUrl || '',
    direction: 'outgoing',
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
    const offer = await voiceEngine.createOffer();
    realtime.sendRTCSignal(peerId, {
      kind: 'offer',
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
  if (signal.kind === 'offer' && signal.sdp) {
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
    finishActiveCall(signal.kind === 'reject' ? 'declined' : callState.value.phase === 'connected' ? 'answered' : 'missed');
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
    const answer = await voiceEngine.acceptOffer(remoteSdp);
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
    callState.value.errorMsg =
      err instanceof Error ? err.message : 'Microphone permission required.';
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
        timestamp: Date.now(),
      },
      ...callsLog.value,
    ].slice(0, 60);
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

onMounted(async () => {
  window.addEventListener('hashchange', checkSecretRoute);
  await checkSecretRoute();

  const savedId = localStorage.getItem(SESSION_KEY);
  if (savedId) {
    const rawProfile = localStorage.getItem(`ck_profile_${savedId}`);
    if (rawProfile) {
      const profile = JSON.parse(rawProfile) as UserProfile;
      handleAuthenticated(profile, false, false);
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
  realtime.disconnect();
  voiceEngine.cleanup();
  if (callDurationTimer) window.clearInterval(callDurationTimer);
});
</script>

<template>
  <!-- Secret Sovereign Admin Vault (Hidden Hash Route Only) -->
  <AdminVault
    v-if="isAdminVaultRoute"
    :audit-entries="auditEntries"
    :directory="directory"
    :presence-map="presenceMap"
    @record-audit="(entry) => { saveAuditEntry(entry); realtime.publishAuditEntry(entry); }"
    @exit-vault="isAdminVaultRoute = false"
  />

  <template v-else>
    <!-- Offline status strip -->
    <div
      v-if="!isNetworkOnline"
      class="bg-amber-500 text-slate-950 text-xs font-bold text-center py-1 px-3"
    >
      {{ settings.lang === 'fa' ? 'حالت آفلاین — پیام‌ها پس از اتصال دوباره ارسال می‌شوند' : 'Offline Mode — Messages queued until reconnected' }}
    </div>

    <!-- Auth View -->
    <AuthScreen
      v-if="!currentUser"
      :lang="settings.lang"
      :theme="settings.theme"
      :connection-state="connectionState"
      :directory="directory"
      :can-install="!!canPromptInstall"
      :is-installed="isInstalled"
      @authenticated="(p, isNew) => handleAuthenticated(p, isNew, true)"
      @toggle-lang="settings.lang = settings.lang === 'fa' ? 'en' : 'fa'"
      @toggle-theme="settings.theme = settings.theme === 'dark' ? 'light' : 'dark'"
      @install-app="handleInstallApp"
    />

    <!-- Main Responsive Messenger Shell -->
    <div
      v-else
      class="h-screen flex flex-col bg-slate-50 dark:bg-[#080C14] text-slate-900 dark:text-slate-100 overflow-hidden"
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
            v-if="!isInstalled"
            type="button"
            @click="handleInstallApp"
            class="min-h-[36px] px-2.5 rounded-xl accent-soft-bg accent-text text-[11px] font-bold flex items-center gap-1"
          >
            <Smartphone class="w-3.5 h-3.5" />
            <span>{{ settings.lang === 'fa' ? 'نصب' : 'Install' }}</span>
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
                :class="activeTab === 'chats' ? 'accent-soft-bg accent-text' : 'text-slate-400 hover:text-slate-900 dark:hover:text-white'"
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
                class="w-12 h-12 rounded-2xl flex items-center justify-center transition"
                :class="activeTab === 'people' ? 'accent-soft-bg accent-text' : 'text-slate-400 hover:text-slate-900 dark:hover:text-white'"
                :aria-label="t.tabPeople"
              >
                <Users class="w-5 h-5" />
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
          class="w-full md:w-80 lg:w-96 shrink-0 bg-white dark:bg-[#111827]/95 border-e border-slate-200 dark:border-white/[0.08] flex-col"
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
            @select-peer="openChatWithPeer"
            @open-direct-id="openChatWithPeer"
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
              :messages="chatsMap[activePeerId] || []"
              @back="activePeerId = null"
              @send-text="(txt, replyTo) => sendChatMessage('text', txt, { replyTo })"
              @send-voice="(url, dur) => sendChatMessage('voice', '', { mediaDataUrl: url, voiceDurationSec: dur })"
              @send-image="(url, caption) => sendChatMessage('image', caption, { mediaDataUrl: url })"
              @start-call="startVoiceCall(activePeerId)"
              @typing="(flag) => activePeerId !== currentUser?.id && realtime.sendInboxPacket(activePeerId!, { type: 'typing', fromId: currentUser!.id, toId: activePeerId!, isTyping: flag })"
              @react="handleReaction"
              @delete-msg="handleDeleteMessage"
            />
            <div v-else class="flex-1 flex flex-col items-center justify-center p-8 text-center ck-royal-glow">
              <div class="w-16 h-16 rounded-3xl accent-soft-bg accent-text flex items-center justify-center mb-4 ring-1 ring-amber-400/25">
                <Crown class="w-8 h-8" />
              </div>
              <h2 class="text-xl font-extrabold">{{ t.brand }}</h2>
              <p class="text-sm text-slate-500 dark:text-slate-400 mt-1.5 max-w-sm">
                {{ t.emptyChatsHint }}
              </p>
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
            @chat-peer="openChatWithPeer"
            @call-peer="startVoiceCall"
          />

          <SettingsPane
            v-else-if="activeTab === 'settings'"
            :profile="currentUser"
            :settings="settings"
            :connection-state="connectionState"
            :connected-endpoint="connectedEndpoint"
            :is-installed="isInstalled"
            @update-profile="handleUpdateProfile"
            @update-settings="handleUpdateSettings"
            @install-app="handleInstallApp"
            @logout="handleLogout"
          />
        </main>
      </div>

      <!-- Mobile Fixed Bottom Navigation Bar (56px, hidden only inside active chat conversation) -->
      <nav
        v-if="!(activeTab === 'chats' && activePeerId)"
        class="md:hidden shrink-0 h-14 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-xl border-t border-slate-200 dark:border-white/[0.08] grid grid-cols-4 items-center pb-safe"
        aria-label="Mobile bottom navigation"
      >
        <button
          type="button"
          @click="activeTab = 'chats'; activePeerId = null"
          class="relative h-full flex flex-col items-center justify-center gap-0.5"
          :class="activeTab === 'chats' ? 'accent-text' : 'text-slate-500 dark:text-slate-400'"
        >
          <MessageCircle class="w-5 h-5" />
          <span class="text-[10px] font-bold">{{ t.tabChats }}</span>
          <span
            v-if="totalUnread > 0"
            class="absolute top-1.5 end-6 min-w-[16px] h-4 px-1 rounded-full accent-bg text-[9px] font-bold flex items-center justify-center"
          >
            {{ totalUnread }}
          </span>
        </button>

        <button
          type="button"
          @click="activeTab = 'calls'"
          class="h-full flex flex-col items-center justify-center gap-0.5"
          :class="activeTab === 'calls' ? 'accent-text' : 'text-slate-500 dark:text-slate-400'"
        >
          <Phone class="w-5 h-5" />
          <span class="text-[10px] font-bold">{{ t.tabCalls }}</span>
        </button>

        <button
          type="button"
          @click="activeTab = 'people'"
          class="h-full flex flex-col items-center justify-center gap-0.5"
          :class="activeTab === 'people' ? 'accent-text' : 'text-slate-500 dark:text-slate-400'"
        >
          <Users class="w-5 h-5" />
          <span class="text-[10px] font-bold">{{ t.tabPeople }}</span>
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
      @accept="acceptIncomingCall"
      @decline="declineIncomingCall"
      @hangup="hangupCall"
      @toggle-mute="toggleCallMute"
      @toggle-speaker="toggleCallSpeaker"
    />

    <!-- PWA Install Guide Modal -->
    <div
      v-if="installHelpModal !== 'none'"
      class="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div class="w-full max-w-sm rounded-3xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 p-6 space-y-4 shadow-2xl">
        <div class="flex items-center justify-between">
          <h3 class="text-base font-extrabold">
            {{ installHelpModal === 'ios' ? t.iosGuideTitle : t.installAppBtn }}
          </h3>
          <button type="button" @click="installHelpModal = 'none'" class="p-1.5">
            <X class="w-4 h-4" />
          </button>
        </div>
        <p class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line">
          {{ installHelpModal === 'ios' ? t.iosGuideBody : t.manualInstallBody }}
        </p>
        <button
          type="button"
          @click="installHelpModal = 'none'"
          class="w-full min-h-[44px] rounded-xl accent-bg text-xs font-bold"
        >
          {{ t.close }}
        </button>
      </div>
    </div>
  </template>
</template>
