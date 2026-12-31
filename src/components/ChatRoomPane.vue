<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import {
  ArrowLeft,
  ArrowRight,
  Phone,
  Send,
  Mic,
  Square,
  Image as ImageIcon,
  ImagePlus,
  Check,
  CheckCheck,
  Reply,
  X,
  Trash2,
  Ban,
  Clock,
  ShieldCheck,
  Calendar,
  Copy,
  Download,
  Pencil,
  Pin,
  PinOff,
  Timer,
  UserPlus,
  Video,
  Paperclip,
  Gamepad2,
  MapPin,
  FileText,
  Loader2,
  Plus,
} from 'lucide-vue-next';
import AvatarBadge from './AvatarBadge.vue';
import VerifiedBadge from './VerifiedBadge.vue';
import { compressImageFile, formatClockTime, formatDuration } from '../services/crypto';
import { DIRECT_MAX_BYTES, FAST_INLINE_MEDIA_BYTES, MAX_SYNC_MEDIA_BYTES } from '../services/realtime';
import { warmCloudUpload, type CloudUploadProgress } from '../services/cloudUpload';
import { formatByteSize } from '../services/p2pTransfer';
import { COPY } from '../services/i18n';
import { SYSTEM_USER_ID, type AdminBadgeType, type AppLang, type ChatMessage, type P2PTransferState, type PresenceInfo, type RelationStatus, type UserProfile } from '../types/chat';

const props = defineProps<{
  lang: AppLang;
  currentUser: UserProfile;
  peerId: string;
  peerProfile?: UserProfile;
  presence?: PresenceInfo;
  isTyping: boolean;
  messages: ChatMessage[];
  directory?: Record<string, UserProfile>;
  relationStatus?: RelationStatus;
  isChatPinned?: boolean;
  timerSec?: number;
  wallpaperUrl?: string;
  wallpaperDim?: number;
  peerBadge?: AdminBadgeType;
  callsEnabled?: boolean;
  videoCallsEnabled?: boolean;
  voiceEnabled?: boolean;
  mediaEnabled?: boolean;
  mediaProgress?: Record<string, number>;
  p2pTransfers?: Record<string, P2PTransferState>;
  p2pMediaUrls?: Record<string, string>;
  p2pSavedToDisk?: Record<string, boolean>;
  cloudUploads?: Record<string, CloudUploadProgress>;
}>();

const emit = defineEmits<{
  (e: 'back'): void;
  (e: 'send-text', text: string, replyTo?: ChatMessage): void;
  (e: 'send-voice', dataUrl: string, durationSec: number): void;
  (e: 'send-image', dataUrl: string, caption: string): void;
  (e: 'send-video', dataUrl: string, caption: string): void;
  (e: 'send-file', dataUrl: string, fileName: string, fileSize: string, caption: string): void;
  (e: 'send-p2p-file', file: File, kind: 'video' | 'file', caption: string): void;
  (e: 'request-p2p', msg: ChatMessage): void;
  (e: 'cancel-p2p', messageId: string): void;
  (e: 'retry-cloud-upload', messageId: string): void;
  (e: 'send-game', gameData: any): void;
  (e: 'send-location', lat: number, lng: number, caption: string): void;
  (e: 'start-call', callType: 'audio' | 'video'): void;
  (e: 'open-peer', peerId: string): void;
  (e: 'typing', isTyping: boolean): void;
  (e: 'react', messageId: string, emoji: string): void;
  (e: 'edit-msg', messageId: string, text: string): void;
  (e: 'delete-msg', messageId: string, scope: 'me' | 'both'): void;
  (e: 'delete-chat'): void;
  (e: 'toggle-pin-chat'): void;
  (e: 'toggle-pin-msg', messageId: string): void;
  (e: 'set-timer', ttlSec: number): void;
  (e: 'update-wallpaper', dataUrl: string): void;
  (e: 'update-wallpaper-dim', dim: number): void;
  (e: 'send-request'): void;
  (e: 'accept-request'): void;
  (e: 'reject-block'): void;
  (e: 'unblock'): void;
  (e: 'retry-media', messageId: string): void;
}>();


const mediaError = ref('');
const mediaPlaybackErrors = ref<Record<string, boolean>>({});

function onMediaPlaybackError(msgId: string) {
  mediaPlaybackErrors.value = { ...mediaPlaybackErrors.value, [msgId]: true };
}

function getP2PTransfer(id: string): P2PTransferState | undefined {
  return props.p2pTransfers?.[id];
}

function getP2PMediaUrl(id: string): string {
  return props.p2pMediaUrls?.[id] || '';
}

function getCloudUpload(id: string): CloudUploadProgress | undefined {
  return props.cloudUploads?.[id];
}

function isDirectOnly(msg: ChatMessage): boolean {
  return !!msg.p2p && !msg.cloudUrl && (!!msg.directOnly || (msg.fileBytes || 0) <= DIRECT_MAX_BYTES);
}

function formatEta(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '';
  if (sec < 60) return props.lang === 'fa' ? `${sec} ثانیه` : `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return props.lang === 'fa' ? `${m}:${String(s).padStart(2, '0')} د` : `${m}m ${s}s`;
}

function cloudPercent(state?: CloudUploadProgress): number {
  if (!state || !state.totalBytes) return 0;
  return Math.max(0, Math.min(100, Math.round((state.bytesDone / state.totalBytes) * 100)));
}

onMounted(() => {
  warmCloudUpload();
});

function p2pPercent(state?: P2PTransferState): number {
  if (!state || !state.totalBytes) return 0;
  return Math.max(0, Math.min(100, Math.round((state.bytesDone / state.totalBytes) * 100)));
}

function p2pErrorText(code?: string): string {
  if (props.lang === 'fa') {
    if (code === 'timeout') return 'دستگاه مقابل پاسخ نداد. مطمئن شوید هر دو گوشی آنلاین و داخل برنامه هستند.';
    if (code === 'conn_failed' || code === 'dc_error' || code === 'dc_closed') return 'ارتباط مستقیم قطع شد. دوباره تلاش کنید.';
    return 'ارسال یا دریافت مستقیم انجام نشد.';
  }
  if (code === 'timeout') return 'Peer did not respond. Keep both devices online in the app.';
  return 'Direct transfer failed. Please retry.';
}

const deleteModalMsg = ref<ChatMessage | null>(null);

function requestDeleteMessage(msg: ChatMessage) {
  activeMenuMsgId.value = null;
  if (!isSaved.value && !isSystem.value && msg.fromId === props.currentUser.id) {
    deleteModalMsg.value = msg;
    return;
  }
  emit('delete-msg', msg.id, 'me');
}

function confirmDeleteMessage(scope: 'me' | 'both') {
  const target = deleteModalMsg.value;
  deleteModalMsg.value = null;
  if (!target) return;
  emit('delete-msg', target.id, scope);
}

function isDeadBlobMedia(msg: ChatMessage): boolean {
  return !msg.p2p && !!msg.mediaDataUrl && msg.mediaDataUrl.startsWith('blob:');
}

function getMediaProgress(id: string): number | undefined {
  return props.mediaProgress?.[id];
}

function isMediaUploading(msg: ChatMessage): boolean {
  if (!msg.mediaDataUrl) return false;
  const pct = getMediaProgress(msg.id);
  return pct !== undefined && pct < 100;
}

function isMediaDownloading(msg: ChatMessage): boolean {
  return (
    (msg.kind === 'video' || msg.kind === 'file' || msg.kind === 'image' || msg.kind === 'voice') &&
    !!msg.chunked &&
    (!msg.mediaDataUrl || msg.mediaDataUrl.startsWith('blob:'))
  );
}

function chunkedMediaLabel(msg: ChatMessage): string {
  const isFa = props.lang === 'fa';
  if (msg.kind === 'video') return isFa ? 'در حال دریافت ویدیو...' : 'Receiving video...';
  if (msg.kind === 'image') return isFa ? 'در حال دریافت تصویر...' : 'Receiving photo...';
  if (msg.kind === 'voice') return isFa ? 'در حال دریافت پیام صوتی...' : 'Receiving voice note...';
  return isFa ? `در حال دریافت فایل ${msg.fileName || ''}...` : `Receiving ${msg.fileName || 'file'}...`;
}

function handleFilePick(e: Event) {
  const target = e.target as HTMLInputElement;
  const file = target.files?.[0];
  if (!file) return;
  target.value = '';
  mediaError.value = '';
  // Over 10 MB (always) OR over 2 MB when recipient is online: send directly via WebRTC DataChannel
  const useFastDirectOnline = !isSaved.value && !!props.presence?.online && file.size > FAST_INLINE_MEDIA_BYTES;
  if (file.size > MAX_SYNC_MEDIA_BYTES || useFastDirectOnline) {
    emit('send-p2p-file', file, 'file', draftText.value.trim());
    draftText.value = '';
    return;
  }
  const sizeText = formatByteSize(file.size);
  const reader = new FileReader();
  reader.onload = () => {
    emit('send-file', reader.result as string, file.name, sizeText, draftText.value.trim());
    draftText.value = '';
  };
  reader.onerror = () => {
    mediaError.value = props.lang === 'fa' ? 'خطا در خواندن فایل.' : 'Could not read file.';
  };
  reader.readAsDataURL(file);
}

function sendNewGame() {
  const gameData = {
    board: Array(9).fill(null),
    turn: props.currentUser.id,
    status: 'playing' as const,
  };
  emit('send-game', gameData);
}

function makeGameMove(msg: ChatMessage, index: number) {
  if (!msg.gameData || msg.gameData.status !== 'playing') return;
  if (msg.gameData.board[index] !== null) return;
  const isMyTurn = msg.gameData.turn === props.currentUser.id;
  if (!isMyTurn) return;

  const nextBoard = [...msg.gameData.board];
  const symbol = props.currentUser.id; // or X/O
  nextBoard[index] = symbol;

  // check win or draw
  const lines = [
    [0,1,2], [3,4,5], [6,7,8],
    [0,3,6], [1,4,7], [2,5,8],
    [0,4,8], [2,4,6]
  ];
  let winner: string | undefined = undefined;
  for (const [a, b, c] of lines) {
    if (nextBoard[a] && nextBoard[a] === nextBoard[b] && nextBoard[a] === nextBoard[c]) {
      winner = nextBoard[a];
      break;
    }
  }
  const isDraw = !winner && nextBoard.every((cell) => cell !== null);
  const nextStatus = winner ? 'won' : isDraw ? 'draw' : 'playing';
  const nextTurn = nextBoard.filter(Boolean).length % 2 === 0 ? props.currentUser.id : (msg.fromId === props.currentUser.id ? props.peerId : msg.fromId);

  const updatedGame = {
    ...msg.gameData,
    board: nextBoard,
    turn: nextTurn,
    status: nextStatus,
    winner,
  };
  // Emit edit or reaction or game update
  emit('edit-msg', msg.id, JSON.stringify(updatedGame)); // stored in text or gameData
}

function sendCurrentLocation() {
  if (!navigator.geolocation) {
    alert(props.lang === 'fa' ? 'مرورگر شما از لوکیشن پشتیبانی نمی‌کند.' : 'Geolocation not supported.');
    return;
  }
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      emit('send-location', pos.coords.latitude, pos.coords.longitude, draftText.value.trim());
      draftText.value = '';
    },
    () => {
      alert(props.lang === 'fa' ? 'دسترسی به موقعیت مکانی داده نشد.' : 'Location permission denied.');
    }
  );
}

const t = computed(() => COPY[props.lang]);
const isSaved = computed(() => props.peerId === props.currentUser.id);
const isSystem = computed(() => props.peerId === SYSTEM_USER_ID);
const effectiveRelation = computed<RelationStatus>(() =>
  isSaved.value || isSystem.value ? 'accepted' : props.relationStatus || 'none'
);
const canChat = computed(() => isSaved.value || isSystem.value || effectiveRelation.value === 'accepted');
const peerName = computed(() =>
  isSaved.value ? t.value.savedMessages : isSystem.value ? (props.lang === 'fa' ? 'مدیریت زهرا پرنسس' : 'Official Admin') : props.peerProfile?.displayName || `@${props.peerId}`
);
const peerAvatar = computed(() => (isSaved.value ? '' : props.peerProfile?.avatarDataUrl || ''));

const EDIT_WINDOW_MS = 60 * 60 * 1000;
const draftText = ref('');
const replyTarget = ref<ChatMessage | null>(null);
const editTarget = ref<ChatMessage | null>(null);
const confirmDeleteChat = ref(false);
const showTimerMenu = ref(false);
const showAttachMenu = ref(false);
const highlightedMsgId = ref<string | null>(null);
const voiceSpeeds = ref<Record<string, number>>({});
const audioRefs = new Map<string, HTMLAudioElement>();
let cancelRecordingFlag = false;

const timerOptions = computed(() => [
  { sec: 0, label: t.value.timerOff, short: '' },
  { sec: 30, label: t.value.timer30s, short: '30s' },
  { sec: 300, label: t.value.timer5m, short: '5m' },
  { sec: 3600, label: t.value.timer1h, short: '1h' },
  { sec: 86400, label: t.value.timer24h, short: '24h' },
]);

const activeTimerShort = computed(() => {
  const found = timerOptions.value.find((o) => o.sec === (props.timerSec || 0));
  return found?.short || '';
});

const pinnedMessage = computed(() => {
  const pinned = props.messages.filter((m) => m.pinned);
  return pinned.length > 0 ? pinned[pinned.length - 1] : null;
});

function formatTtlShort(sec?: number): string {
  if (!sec) return '';
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.round(sec / 60)}m`;
  if (sec < 86400) return `${Math.round(sec / 3600)}h`;
  return `${Math.round(sec / 86400)}d`;
}

function setAudioEl(id: string, el: unknown) {
  if (el instanceof HTMLAudioElement) {
    audioRefs.set(id, el);
    const rate = voiceSpeeds.value[id] || 1;
    if (el.playbackRate !== rate) el.playbackRate = rate;
  } else {
    audioRefs.delete(id);
  }
}

function cycleVoiceSpeed(id: string) {
  const curr = voiceSpeeds.value[id] || 1;
  const next = curr === 1 ? 1.5 : curr === 1.5 ? 2 : 1;
  voiceSpeeds.value = { ...voiceSpeeds.value, [id]: next };
  const el = audioRefs.get(id);
  if (el) el.playbackRate = next;
}

function jumpToMessage(msgId: string) {
  const el = document.getElementById(`ck-msg-${msgId}`);
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  highlightedMsgId.value = msgId;
  window.setTimeout(() => {
    if (highlightedMsgId.value === msgId) highlightedMsgId.value = null;
  }, 1600);
}

function cancelRecording() {
  if (!mediaRecorder || mediaRecorder.state !== 'recording') return;
  cancelRecordingFlag = true;
  mediaRecorder.stop();
}
const nowTick = ref(Date.now());
let clockTickTimer: number | null = window.setInterval(() => { nowTick.value = Date.now(); }, 30_000);

function canEditMessage(msg: ChatMessage): boolean {
  if (!canChat.value) return false;
  if (msg.fromId !== props.currentUser.id) return false;
  if (msg.kind !== 'text') return false;
  return nowTick.value - msg.timestamp < EDIT_WINDOW_MS;
}

function startEditMessage(msg: ChatMessage) {
  if (!canEditMessage(msg)) return;
  activeMenuMsgId.value = null;
  replyTarget.value = null;
  editTarget.value = msg;
  draftText.value = msg.text;
}

function cancelEdit() {
  editTarget.value = null;
  draftText.value = '';
}

function downloadPeerAvatar() {
  if (!peerAvatar.value) return;
  const a = document.createElement('a');
  a.href = peerAvatar.value;
  a.download = `zahra-princess-${props.peerId}.jpg`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
const scrollArea = ref<HTMLElement | null>(null);
const activeMenuMsgId = ref<string | null>(null);
const showWallpaperMenu = ref(false);
const showProfileModal = ref(false);
const avatarFullscreen = ref(false);
const idCopied = ref(false);
let copyTimer: number | null = null;

const peerBio = computed(() => (props.peerProfile?.bio || '').trim());
const peerJoinedText = computed(() => {
  const ts = props.peerProfile?.createdAt;
  if (!ts) return '';
  try {
    return new Intl.DateTimeFormat(props.lang === 'fa' ? 'fa-IR' : 'en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(new Date(ts));
  } catch {
    return '';
  }
});
const peerLastSeenText = computed(() => {
  if (props.presence?.online) return t.value.online;
  const ts = props.presence?.lastSeen;
  if (!ts) return t.value.offline;
  try {
    const time = formatClockTime(ts, props.lang);
    const date = new Intl.DateTimeFormat(props.lang === 'fa' ? 'fa-IR' : 'en-US', {
      month: 'short',
      day: 'numeric',
    }).format(new Date(ts));
    return `${t.value.profileLastSeenLabel}: ${date} · ${time}`;
  } catch {
    return t.value.offline;
  }
});

function openPeerProfile() {
  if (isSaved.value) return;
  showWallpaperMenu.value = false;
  showProfileModal.value = true;
}

async function copyPeerId() {
  try {
    await navigator.clipboard.writeText(`@${props.peerId}`);
    idCopied.value = true;
    if (copyTimer) window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => { idCopied.value = false; }, 1800);
  } catch {
    // ignore
  }
}
const quickEmojis = ['❤️', '👍', '🔥', '😂', '👑'];

// Voice recorder state
const isRecording = ref(false);
const recordSec = ref(0);
const micError = ref('');
let mediaRecorder: MediaRecorder | null = null;
let recordChunks: Blob[] = [];
let recordTimer: number | null = null;
let typingDebounce: number | null = null;
let lastTypingSentAt = 0;



watch(() => props.peerId, () => { stopTypingNow(); mediaError.value = ''; replyTarget.value = null; editTarget.value = null; confirmDeleteChat.value = false; activeMenuMsgId.value = null; showWallpaperMenu.value = false; showTimerMenu.value = false; showAttachMenu.value = false; showProfileModal.value = false; avatarFullscreen.value = false; });

watch(
  () => [props.peerId, props.messages.length],
  async () => {
    await nextTick();
    if (scrollArea.value) {
      scrollArea.value.scrollTop = scrollArea.value.scrollHeight;
    }
  },
  { immediate: true }
);

function stopTypingNow() {
  if (typingDebounce) {
    window.clearTimeout(typingDebounce);
    typingDebounce = null;
  }
  if (lastTypingSentAt > 0) {
    lastTypingSentAt = 0;
    emit('typing', false);
  }
}

function onDraftInput() {
  const hasText = draftText.value.trim().length > 0;
  if (!hasText) {
    stopTypingNow();
    return;
  }
  const now = Date.now();
  if (now - lastTypingSentAt > 1200) {
    lastTypingSentAt = now;
    emit('typing', true);
  }
  if (typingDebounce) window.clearTimeout(typingDebounce);
  if (copyTimer) window.clearTimeout(copyTimer);
  typingDebounce = window.setTimeout(() => {
    lastTypingSentAt = 0;
    emit('typing', false);
  }, 2000);
}

async function handleMediaPick(e: Event) {
  const target = e.target as HTMLInputElement;
  const file = target.files?.[0];
  if (!file) return;
  target.value = '';
  mediaError.value = '';

  const isVideo = file.type.startsWith('video/');
  if (isVideo) {
    // Over 10 MB (always) OR over 2 MB when recipient is online: direct WebRTC P2P (no Base64 bloat)
    const useFastDirectOnline = !isSaved.value && !!props.presence?.online && file.size > FAST_INLINE_MEDIA_BYTES;
    if (file.size > MAX_SYNC_MEDIA_BYTES || useFastDirectOnline) {
      emit('send-p2p-file', file, 'video', draftText.value.trim());
      draftText.value = '';
      return;
    }
    try {
      const rawUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('read_failed'));
        reader.readAsDataURL(file);
      });
      // Normalize data URL MIME (strip ;codecs=... before ;base64 for mobile Safari/Chrome compatibility)
      const mediaUrl = rawUrl.replace(/^(data:[^;,]+);[^,]*;base64,/, '$1;base64,');
      emit('send-video', mediaUrl, draftText.value.trim());
      draftText.value = '';
    } catch {
      mediaError.value = props.lang === 'fa' ? 'خطا در خواندن ویدیو.' : 'Could not read video.';
    }
    return;
  }

  try {
    const compressed = await compressImageFile(file, 1280, 0.82);
    emit('send-image', compressed, draftText.value.trim());
    draftText.value = '';
  } catch {
    const reader = new FileReader();
    reader.onload = () => {
      emit('send-image', reader.result as string, draftText.value.trim());
      draftText.value = '';
    };
    reader.onerror = () => {
      mediaError.value = props.lang === 'fa' ? 'خطا در خواندن تصویر.' : 'Could not read image.';
    };
    reader.readAsDataURL(file);
  }
}

function submitText() {
  const txt = draftText.value.trim();
  if (!txt) return;
  stopTypingNow();
  if (editTarget.value) {
    if (canEditMessage(editTarget.value)) {
      emit('edit-msg', editTarget.value.id, txt);
    }
    editTarget.value = null;
    draftText.value = '';
    return;
  }
  emit('send-text', txt, replyTarget.value ?? undefined);
  draftText.value = '';
  replyTarget.value = null;
  emit('typing', false);
}

async function handleWallpaperPick(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    const compressed = await compressImageFile(file, 800, 0.65, false);
    emit('update-wallpaper', compressed);
    showWallpaperMenu.value = false;
  } catch {
    // ignore
  }
  input.value = '';
}

async function handleImagePick(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    // Slightly tighter compression so images sync reliably across cloud retained topics
    const compressed = await compressImageFile(file, 560, 0.68, false);
    emit('send-image', compressed, draftText.value.trim());
    draftText.value = '';
  } catch {
    micError.value = props.lang === 'fa' ? 'خطا در آماده‌سازی تصویر.' : 'Image compression failed.';
  }
  input.value = '';
}

async function toggleRecording() {
  micError.value = '';
  if (isRecording.value && mediaRecorder) {
    mediaRecorder.stop();
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    micError.value = props.lang === 'fa' ? 'ضبط صدا در این مرورگر پشتیبانی نمی‌شود.' : 'Voice recording unavailable here.';
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recordChunks = [];
    recordSec.value = 0;
    // Prefer audio/mp4 when supported (plays natively on both iOS Safari and Android Chrome)
    const mimeType = MediaRecorder.isTypeSupported('audio/mp4')
      ? 'audio/mp4'
      : MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';
    mediaRecorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    mediaRecorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) recordChunks.push(ev.data);
    };
    cancelRecordingFlag = false;
    mediaRecorder.onstop = () => {
      const duration = Math.max(1, recordSec.value);
      const wasCanceled = cancelRecordingFlag;
      cancelRecordingFlag = false;
      if (recordTimer) {
        window.clearInterval(recordTimer);
        recordTimer = null;
      }
      isRecording.value = false;
      stream.getTracks().forEach((tr) => tr.stop());
      if (wasCanceled || recordChunks.length === 0) {
        recordChunks = [];
        return;
      }
      // Strip ;codecs=... before building Blob so data URLs stay clean (data:audio/webm;base64,...)
      const rawMime = mediaRecorder?.mimeType || mimeType || 'audio/webm';
      const baseMime = rawMime.split(';')[0].trim() || 'audio/webm';
      const blob = new Blob(recordChunks, { type: baseMime });
      const reader = new FileReader();
      reader.onload = () => {
        const rawUrl = String(reader.result || '');
        const cleanUrl = rawUrl.replace(/^(data:[^;,]+);[^,]*;base64,/, '$1;base64,');
        if (cleanUrl.startsWith('data:')) {
          emit('send-voice', cleanUrl, duration);
        }
      };
      reader.readAsDataURL(blob);
    };
    mediaRecorder.start();
    isRecording.value = true;
    recordTimer = window.setInterval(() => {
      recordSec.value++;
      if (recordSec.value >= 30 && mediaRecorder?.state === 'recording') {
        mediaRecorder.stop();
      }
    }, 1000);
  } catch {
    micError.value = props.lang === 'fa' ? 'دسترسی میکروفون داده نشد.' : 'Microphone permission denied.';
    isRecording.value = false;
  }
}

onUnmounted(() => {
  stopTypingNow();
  if (clockTickTimer) window.clearInterval(clockTickTimer);
  if (copyTimer) window.clearTimeout(copyTimer);
  if (recordTimer) window.clearInterval(recordTimer);
  if (typingDebounce) window.clearTimeout(typingDebounce);
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    cancelRecordingFlag = true;
    mediaRecorder.stop();
  }
});
</script>

<template>
  <div class="relative flex flex-col h-full w-full max-w-full bg-slate-100/70 dark:bg-[#080C14] ck-royal-glow overflow-hidden">
    <!-- Custom Chat Wallpaper Layer -->
    <div
      v-if="wallpaperUrl"
      class="absolute inset-0 bg-cover bg-center pointer-events-none z-0"
      :style="{ backgroundImage: `url(${wallpaperUrl})` }"
    />
    <div
      v-if="wallpaperUrl"
      class="absolute inset-0 pointer-events-none z-0"
      :style="{ backgroundColor: `rgba(8, 12, 20, ${(wallpaperDim ?? 35) / 100})` }"
    />
    <!-- Top Conversation Header -->
    <header class="relative z-20 shrink-0 h-14 px-2 sm:px-4 bg-white/90 dark:bg-[#131A26]/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-1.5 sm:gap-3 w-full max-w-full">
      <div class="flex items-center gap-1.5 sm:gap-2.5 min-w-0 flex-1">
        <button
          type="button"
          @click="emit('back')"
          class="md:hidden min-w-[34px] min-h-[34px] rounded-xl flex items-center justify-center hover:bg-slate-100 dark:hover:bg-white/5 shrink-0"
          aria-label="Back"
        >
          <ArrowRight v-if="lang === 'fa'" class="w-5 h-5" />
          <ArrowLeft v-else class="w-5 h-5" />
        </button>

        <button
          type="button"
          @click="openPeerProfile"
          class="flex items-center gap-2 min-w-0 flex-1 text-start rounded-xl px-1 py-0.5 transition"
          :class="!isSaved ? 'hover:bg-slate-100/80 dark:hover:bg-white/5 active:scale-[0.99] cursor-pointer' : 'cursor-default'"
          :aria-label="!isSaved ? t.profileInfoTitle : peerName"
        >
          <AvatarBadge
            :name="peerName"
            :avatar="peerAvatar"
            size="sm"
            :is-saved="isSaved"
            :show-presence="!isSaved && canChat"
            :online="!!presence?.online"
          />

          <div class="min-w-0 flex-1">
            <p class="text-sm font-bold truncate flex items-center gap-1"><span class="truncate">{{ peerName }}</span><VerifiedBadge v-if="isSystem" badge="admin" size="xs" /><VerifiedBadge v-else-if="!isSaved" :badge="peerBadge" size="xs" /></p>
            <p
              class="text-[11px] truncate"
              :class="isTyping && canChat ? 'accent-text font-semibold' : 'text-slate-500 dark:text-slate-400'"
            >
              <template v-if="isSaved">{{ t.savedSub }}</template>
              <template v-else-if="effectiveRelation === 'pending_in'">{{ t.newRequestPreview }}</template>
              <template v-else-if="effectiveRelation === 'pending_out'">{{ t.requestSentBadge }}</template>
              <template v-else-if="effectiveRelation === 'blocked_by_me' || effectiveRelation === 'blocked_by_peer'">{{ t.blockedPreview }}</template>
              <template v-else-if="isTyping && canChat">{{ t.typing }}</template>
              <template v-else-if="canChat">
                <span dir="ltr" class="font-latin">@{{ peerId }}</span>
                <span class="mx-1">·</span>
                <span>{{ presence?.online ? t.online : t.offline }}</span>
              </template>
              <template v-else>
                <span dir="ltr" class="font-latin">@{{ peerId }}</span>
              </template>
            </p>
          </div>
        </button>
      </div>

      <div class="flex items-center gap-1 sm:gap-1.5 shrink-0">
        <!-- Pin Chat Button -->
        <button
          type="button"
          @click.stop="emit('toggle-pin-chat')"
          class="min-w-[34px] min-h-[34px] sm:min-w-[38px] sm:min-h-[38px] rounded-xl flex items-center justify-center transition"
          :class="isChatPinned ? 'accent-soft-bg accent-text' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10'"
          :aria-label="isChatPinned ? t.unpinChatBtn : t.pinChatBtn"
          :title="isChatPinned ? t.unpinChatBtn : t.pinChatBtn"
        >
          <PinOff v-if="isChatPinned" class="w-4 h-4" />
          <Pin v-else class="w-4 h-4" />
        </button>

        <!-- Delete Whole Chat Button -->
        <button
          v-if="messages.length > 0"
          type="button"
          @click.stop="showWallpaperMenu = false; confirmDeleteChat = true"
          class="min-w-[34px] min-h-[34px] sm:min-w-[40px] sm:min-h-[40px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-rose-500/10 hover:text-rose-500 transition"
          :aria-label="t.deleteChatBtn"
          :title="t.deleteChatBtn"
        >
          <Trash2 class="w-4 h-4" />
        </button>

        <!-- Anytime Wallpaper Button -->
        <div class="relative">
          <button
            type="button"
            @click.stop="showWallpaperMenu = !showWallpaperMenu"
            class="min-w-[34px] min-h-[34px] sm:min-w-[40px] sm:min-h-[40px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10 transition"
            :aria-label="t.wallpaperPick"
            :title="t.wallpaperPick"
          >
            <ImagePlus class="w-4 h-4" />
          </button>
          <div
            v-if="showWallpaperMenu"
            @click.stop
            class="absolute end-0 top-12 w-60 max-w-[calc(100vw-2rem)] rounded-2xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-700 shadow-2xl p-3.5 space-y-3 z-40"
          >
            <p class="text-xs font-extrabold">{{ t.wallpaperSection }}</p>
            <label class="w-full min-h-[40px] px-3 rounded-xl accent-bg text-xs font-bold flex items-center justify-center gap-2 cursor-pointer hover:opacity-95">
              <ImagePlus class="w-4 h-4" />
              <span>{{ wallpaperUrl ? t.wallpaperChange : t.wallpaperPick }}</span>
              <input type="file" accept="image/*" class="hidden" @change="handleWallpaperPick" />
            </label>
            <div v-if="wallpaperUrl" class="space-y-1.5">
              <div class="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <span>{{ t.wallpaperDim }}</span>
                <span class="font-mono-num">{{ wallpaperDim ?? 35 }}%</span>
              </div>
              <input
                type="range"
                min="0"
                max="80"
                :value="wallpaperDim ?? 35"
                @input="emit('update-wallpaper-dim', Number(($event.target as HTMLInputElement).value))"
                class="w-full accent-amber-500"
              />
              <button
                type="button"
                @click="emit('update-wallpaper', ''); showWallpaperMenu = false"
                class="w-full min-h-[36px] rounded-xl bg-rose-500/10 text-rose-500 text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-rose-500/15"
              >
                <Trash2 class="w-3.5 h-3.5" />
                <span>{{ t.wallpaperRemove }}</span>
              </button>
            </div>
          </div>
        </div>

        <button
          v-if="!isSaved && !isSystem && canChat && videoCallsEnabled !== false"
          type="button"
          @click="emit('start-call', 'video')"
          class="min-w-[34px] min-h-[34px] sm:min-w-[38px] sm:min-h-[40px] sm:px-3 rounded-xl accent-soft-bg accent-text font-bold text-xs flex items-center justify-center gap-1.5 hover:opacity-90 active:scale-95 transition shrink-0"
          :aria-label="t.videoCall"
          :title="t.videoCall"
        >
          <Video class="w-4 h-4" />
          <span class="hidden lg:inline">{{ t.videoCall }}</span>
        </button>
        <button
          v-if="!isSaved && !isSystem && canChat && callsEnabled !== false"
          type="button"
          @click="emit('start-call', 'audio')"
          class="min-w-[34px] min-h-[34px] sm:min-w-[38px] sm:min-h-[40px] sm:px-3 rounded-xl accent-soft-bg accent-text font-bold text-xs flex items-center justify-center gap-1.5 hover:opacity-90 active:scale-95 transition shrink-0"
          :aria-label="t.voiceCall"
          :title="t.voiceCall"
        >
          <Phone class="w-4 h-4" />
          <span class="hidden lg:inline">{{ t.voiceCall }}</span>
        </button>
      </div>
    </header>

    <!-- Sticky Pinned Message Banner -->
    <div
      v-if="pinnedMessage"
      class="relative z-20 shrink-0 px-3.5 py-2 bg-white/95 dark:bg-[#131A26]/95 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2.5"
    >
      <button
        type="button"
        @click="jumpToMessage(pinnedMessage.id)"
        class="flex items-center gap-2.5 min-w-0 flex-1 text-start"
      >
        <Pin class="w-4 h-4 accent-text shrink-0" />
        <div class="min-w-0">
          <p class="text-[10px] font-extrabold accent-text">{{ t.pinnedMessageLabel }}</p>
          <p class="text-xs text-slate-700 dark:text-slate-200 truncate">
            {{ pinnedMessage.text || (pinnedMessage.kind === 'voice' ? t.voiceNote : t.photoNote) }}
          </p>
        </div>
      </button>
      <button
        v-if="canChat"
        type="button"
        @click="emit('toggle-pin-msg', pinnedMessage.id)"
        class="min-w-[32px] min-h-[32px] rounded-lg flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-white/10 shrink-0"
        :aria-label="t.unpinMessageBtn"
      >
        <X class="w-4 h-4" />
      </button>
    </div>

    <!-- Message Stream -->
    <div ref="scrollArea" class="relative z-10 flex-1 overflow-y-auto overflow-x-hidden p-3 sm:p-5 space-y-3" @click="activeMenuMsgId = null; showWallpaperMenu = false; showTimerMenu = false; showAttachMenu = false">
      <div v-if="messages.length === 0" class="h-full flex flex-col items-center justify-center text-center px-6 py-12">
        <AvatarBadge :name="peerName" :avatar="peerAvatar" size="xl" :is-saved="isSaved" />
        <p class="text-base font-bold mt-4" :class="wallpaperUrl ? 'text-white drop-shadow' : ''">{{ peerName }}</p>
        <p class="text-xs mt-1 max-w-xs leading-relaxed" :class="wallpaperUrl ? 'text-white/85 drop-shadow' : 'text-slate-500 dark:text-slate-400'">
          {{
            isSaved
              ? (lang === 'fa' ? 'اینجا می‌توانید پیام‌های مهم، عکس یا پیام صوتی آزمایشی خود را ذخیره کنید.' : 'Save notes, test voice recordings, and store media privately.')
              : effectiveRelation === 'accepted'
                ? (lang === 'fa' ? 'اولین پیام یا تماس صوتی زنده را با این کاربر آغاز کنید.' : 'Start messaging or place a live WebRTC voice call.')
                : effectiveRelation === 'pending_in'
                  ? t.incomingRequestHint
                  : effectiveRelation === 'pending_out'
                    ? t.requestPendingHint
                    : effectiveRelation === 'blocked_by_me'
                      ? t.blockedByMeHint
                      : effectiveRelation === 'blocked_by_peer'
                        ? t.blockedByPeerHint
                        : t.needRequestHint
          }}
        </p>
      </div>

      <div
        v-for="msg in messages"
        :key="msg.id"
        :id="`ck-msg-${msg.id}`"
        class="flex flex-col rounded-2xl transition-all duration-300"
        :class="[
          msg.fromId === currentUser.id ? 'items-end' : 'items-start',
          highlightedMsgId === msg.id ? 'ring-2 ring-amber-400 bg-amber-400/10 p-1' : '',
        ]"
      >


        <div
          @click.stop="activeMenuMsgId = activeMenuMsgId === msg.id ? null : msg.id"
          class="relative max-w-[84%] sm:max-w-[70%] rounded-2xl px-3.5 py-2.5 shadow-sm cursor-pointer transition"
          :class="
            msg.fromId === currentUser.id
              ? 'accent-bg rounded-ee-sm'
              : 'bg-white dark:bg-[#141C2B]/95 border border-slate-200/90 dark:border-white/[0.08] rounded-es-sm shadow-md shadow-black/5 dark:shadow-black/30'
          "
        >
          <!-- Reply quote -->
          <div
            v-if="msg.replyPreview"
            class="mb-1.5 px-2.5 py-1 rounded-lg text-[11px] opacity-85 bg-black/10 dark:bg-white/10 truncate"
          >
            {{ msg.replyPreview }}
          </div>


          <!-- Large Video / File Card (Cloud Offline Delivery + P2P Fallback, 1 GB+ supported) -->
          <div
            v-if="msg.p2p"
            class="mb-1.5 p-3 rounded-xl bg-black/10 dark:bg-white/10 space-y-2 min-w-0 w-full max-w-[270px]"
          >
            <video
              v-if="msg.kind === 'video' && getP2PMediaUrl(msg.id)"
              :src="getP2PMediaUrl(msg.id)"
              controls
              playsinline
              preload="metadata"
              class="rounded-lg max-h-64 w-full object-cover bg-black"
            />
            <div class="flex items-center justify-between gap-2 min-w-0">
              <div class="flex items-center gap-2 min-w-0">
                <Video v-if="msg.kind === 'video'" class="w-5 h-5 shrink-0 opacity-90" />
                <FileText v-else class="w-5 h-5 shrink-0 opacity-90" />
                <div class="min-w-0">
                  <p class="text-xs font-bold truncate">{{ msg.fileName || (msg.kind === 'video' ? 'Video' : 'File') }}</p>
                  <p class="text-[10px] opacity-80 font-mono-num">
                    {{ msg.fileSize || formatByteSize(msg.fileBytes || 0) }} ·
                    {{
                      isDirectOnly(msg)
                        ? (lang === 'fa' ? 'ارسال مستقیم' : 'Direct transfer')
                        : msg.cloudUrl
                          ? (lang === 'fa' ? 'آماده دریافت' : 'Ready')
                          : (msg.kind === 'video' ? (lang === 'fa' ? 'ویدیو' : 'Video') : (lang === 'fa' ? 'فایل' : 'File'))
                    }}
                  </p>
                </div>
              </div>
              <a
                v-if="getP2PMediaUrl(msg.id)"
                :href="getP2PMediaUrl(msg.id)"
                :download="msg.fileName || 'file'"
                @click.stop
                class="p-2 rounded-lg bg-black/20 dark:bg-white/20 text-xs font-bold flex items-center justify-center shrink-0 hover:opacity-90"
                :aria-label="lang === 'fa' ? 'ذخیره فایل' : 'Save file'"
              >
                <Download class="w-4 h-4" />
              </a>
            </div>

            <!-- Cloud upload in progress (only for > 100 MB) -->
            <template v-if="getCloudUpload(msg.id)?.phase === 'uploading'">
              <div class="space-y-1">
                <div class="flex items-center justify-between gap-2 text-[10px] font-bold">
                  <span class="flex items-center gap-1.5 min-w-0">
                    <Loader2 class="w-3 h-3 animate-spin shrink-0" />
                    <span class="truncate">{{ msg.kind === 'video' ? (lang === 'fa' ? 'در حال ارسال ویدیو...' : 'Sending video...') : (lang === 'fa' ? 'در حال ارسال فایل...' : 'Sending file...') }}</span>
                  </span>
                  <span class="font-mono-num shrink-0">{{ cloudPercent(getCloudUpload(msg.id)) }}%</span>
                </div>
                <div class="w-full h-1.5 rounded-full bg-black/15 dark:bg-white/15 overflow-hidden">
                  <div
                    class="h-full rounded-full bg-current transition-all duration-150"
                    :style="{ width: `${Math.max(3, cloudPercent(getCloudUpload(msg.id)))}%` }"
                  />
                </div>
                <div class="flex items-center justify-between text-[10px] opacity-80 font-mono-num gap-2">
                  <span class="truncate">{{ formatByteSize(getCloudUpload(msg.id)?.bytesDone || 0) }} / {{ formatByteSize(getCloudUpload(msg.id)?.totalBytes || msg.fileBytes || 0) }}</span>
                  <span v-if="(getCloudUpload(msg.id)?.speedBps || 0) > 0" class="shrink-0">
                    {{ formatByteSize(getCloudUpload(msg.id)!.speedBps) }}/s<template v-if="getCloudUpload(msg.id)?.etaSec"> · {{ formatEta(getCloudUpload(msg.id)?.etaSec) }}</template>
                  </span>
                </div>
                <button
                  type="button"
                  @click.stop="emit('cancel-p2p', msg.id)"
                  class="w-full py-1.5 rounded-lg bg-black/20 dark:bg-white/20 text-[11px] font-bold hover:opacity-90"
                >
                  {{ lang === 'fa' ? 'لغو ارسال' : 'Cancel' }}
                </button>
              </div>
            </template>

            <!-- Cloud download ready (> 100 MB) -->
            <div v-else-if="msg.cloudUrl" class="space-y-1.5">
              <a
                :href="msg.cloudUrl"
                target="_blank"
                rel="noopener noreferrer"
                @click.stop
                class="w-full py-2 rounded-lg bg-black/25 dark:bg-white/20 text-xs font-bold flex items-center justify-center gap-1.5 hover:opacity-90"
              >
                <Download class="w-4 h-4" />
                <span>{{ msg.kind === 'video' ? (lang === 'fa' ? 'دانلود / مشاهده ویدیو' : 'Download / Watch video') : (lang === 'fa' ? 'دانلود فایل' : 'Download file') }}</span>
              </a>
              <p class="text-[10px] opacity-75 leading-relaxed">
                {{ lang === 'fa' ? 'آماده پخش و دانلود در هر زمان' : 'Ready to download anytime.' }}
              </p>
            </div>

            <!-- Upload error or canceled (only for > 100 MB) -->
            <div
              v-else-if="getCloudUpload(msg.id)?.phase === 'error' || getCloudUpload(msg.id)?.phase === 'canceled'"
              class="space-y-1.5"
            >
              <p class="text-[10px] opacity-90 leading-relaxed">
                {{
                  getCloudUpload(msg.id)?.phase === 'canceled'
                    ? (lang === 'fa' ? 'ارسال لغو شد.' : 'Sending canceled.')
                    : (lang === 'fa' ? 'ارسال انجام نشد. اینترنت را بررسی کنید و دوباره تلاش کنید.' : 'Sending failed. Check connection and retry.')
                }}
              </p>
              <button
                v-if="msg.fromId === currentUser.id && getP2PMediaUrl(msg.id)"
                type="button"
                @click.stop="emit('retry-cloud-upload', msg.id)"
                class="w-full py-1.5 rounded-lg bg-black/20 dark:bg-white/20 text-[11px] font-bold"
              >
                {{ lang === 'fa' ? 'تلاش مجدد' : 'Retry' }}
              </button>
              <button
                v-else-if="!getP2PMediaUrl(msg.id)"
                type="button"
                @click.stop="emit('request-p2p', msg)"
                class="w-full py-1.5 rounded-lg bg-black/20 dark:bg-white/20 text-[11px] font-bold"
              >
                {{ lang === 'fa' ? 'دریافت مستقیم' : 'Download direct' }}
              </button>
            </div>

            <!-- Direct P2P transfer progress (<= 100 MB automatic direct transfer, or manual P2P) -->
            <template v-else-if="getP2PTransfer(msg.id)?.phase === 'connecting' || getP2PTransfer(msg.id)?.phase === 'transferring'">
              <div class="space-y-1">
                <div class="flex items-center justify-between gap-2 text-[10px] font-bold">
                  <span class="flex items-center gap-1.5 min-w-0">
                    <Loader2 class="w-3 h-3 animate-spin shrink-0" />
                    <span class="truncate">
                      {{
                        getP2PTransfer(msg.id)?.phase === 'connecting'
                          ? (lang === 'fa' ? 'در حال اتصال مستقیم...' : 'Connecting directly...')
                          : getP2PTransfer(msg.id)?.direction === 'send'
                            ? (lang === 'fa' ? 'در حال ارسال مستقیم...' : 'Sending directly...')
                            : (lang === 'fa' ? 'در حال دریافت مستقیم...' : 'Receiving directly...')
                      }}
                    </span>
                  </span>
                  <span class="font-mono-num shrink-0">{{ p2pPercent(getP2PTransfer(msg.id)) }}%</span>
                </div>
                <div class="w-full h-1.5 rounded-full bg-black/15 dark:bg-white/15 overflow-hidden">
                  <div class="h-full rounded-full bg-current transition-all duration-150" :style="{ width: `${Math.max(3, p2pPercent(getP2PTransfer(msg.id)))}%` }" />
                </div>
                <div class="flex items-center justify-between text-[10px] opacity-80 font-mono-num gap-2">
                  <span class="truncate">{{ formatByteSize(getP2PTransfer(msg.id)?.bytesDone || 0) }} / {{ formatByteSize(getP2PTransfer(msg.id)?.totalBytes || msg.fileBytes || 0) }}</span>
                  <span v-if="(getP2PTransfer(msg.id)?.speedBps || 0) > 0" class="shrink-0">
                    {{ formatByteSize(getP2PTransfer(msg.id)!.speedBps) }}/s
                  </span>
                </div>
                <button
                  type="button"
                  @click.stop="emit('cancel-p2p', msg.id)"
                  class="w-full py-1.5 rounded-lg bg-black/20 dark:bg-white/20 text-[11px] font-bold"
                >
                  {{ lang === 'fa' ? 'لغو' : 'Cancel' }}
                </button>
              </div>
            </template>

            <!-- Direct P2P error or canceled (receiver retry) -->
            <div
              v-else-if="(getP2PTransfer(msg.id)?.phase === 'error' || getP2PTransfer(msg.id)?.phase === 'canceled') && !getP2PMediaUrl(msg.id)"
              class="space-y-1.5"
            >
              <p class="text-[10px] opacity-90 leading-relaxed">
                {{
                  getP2PTransfer(msg.id)?.phase === 'canceled'
                    ? (lang === 'fa' ? 'انتقال مستقیم لغو شد.' : 'Direct transfer canceled.')
                    : p2pErrorText(getP2PTransfer(msg.id)?.error)
                }}
              </p>
              <button
                type="button"
                @click.stop="emit('request-p2p', msg)"
                class="w-full py-1.5 rounded-lg bg-black/20 dark:bg-white/20 text-[11px] font-bold flex items-center justify-center gap-1.5"
              >
                <Download class="w-3.5 h-3.5" />
                <span>{{ lang === 'fa' ? 'تلاش مجدد دریافت مستقیم' : 'Retry direct receive' }}</span>
              </button>
            </div>

            <!-- Completed to disk -->
            <p v-else-if="p2pSavedToDisk?.[msg.id]" class="text-[11px] font-bold opacity-90">
              {{ lang === 'fa' ? 'فایل مستقیم روی حافظه دستگاه ذخیره شد.' : 'Saved directly to device storage.' }}
            </p>

            <!-- Sender waiting for recipient to come online / receive directly -->
            <p
              v-else-if="isDirectOnly(msg) && msg.fromId === currentUser.id && getP2PMediaUrl(msg.id) && !isSaved"
              class="text-[10px] opacity-75 leading-relaxed"
            >
              {{
                getP2PTransfer(msg.id)?.phase === 'done'
                  ? (lang === 'fa' ? 'ارسال مستقیم با موفقیت انجام شد.' : 'Sent directly.')
                  : presence?.online
                    ? (lang === 'fa' ? 'آماده ارسال مستقیم به گیرنده آنلاین' : 'Ready for direct transfer')
                    : (lang === 'fa' ? 'در انتظار آنلاین شدن گیرنده برای ارسال مستقیم...' : 'Waiting for recipient to come online...')
              }}
            </p>

            <!-- Receiver waiting or ready to receive directly -->
            <div v-else-if="!getP2PMediaUrl(msg.id)" class="space-y-1.5">
              <p class="text-[10px] opacity-85 leading-relaxed">
                {{
                  isDirectOnly(msg)
                    ? (presence?.online
                        ? (lang === 'fa' ? 'در حال شروع دریافت مستقیم...' : 'Starting direct receive...')
                        : (lang === 'fa' ? 'برای دریافت مستقیم، فرستنده باید آنلاین باشد.' : 'Sender must be online for direct transfer.'))
                    : (lang === 'fa' ? 'در حال آماده‌سازی فایل توسط فرستنده...' : 'Sender is preparing the file...')
                }}
              </p>
              <button
                type="button"
                @click.stop="emit('request-p2p', msg)"
                class="w-full py-1.5 rounded-lg bg-black/20 dark:bg-white/20 text-[11px] font-bold flex items-center justify-center gap-1.5"
              >
                <Download class="w-3.5 h-3.5" />
                <span>{{ lang === 'fa' ? 'دریافت مستقیم' : 'Receive directly' }}</span>
              </button>
            </div>
          </div>

          <!-- Chunked media receiving progress -->
          <div
            v-else-if="isMediaDownloading(msg)"
            class="mb-1.5 p-3 rounded-xl bg-black/10 dark:bg-white/10 min-w-0 w-full max-w-[260px] space-y-2"
          >
            <div class="flex items-center justify-between gap-2 text-xs font-bold">
              <span class="flex items-center gap-2 min-w-0">
                <Loader2 class="w-4 h-4 shrink-0 animate-spin" />
                <span class="truncate">{{ chunkedMediaLabel(msg) }}</span>
              </span>
              <span class="font-mono-num shrink-0">{{ getMediaProgress(msg.id) ?? 0 }}%</span>
            </div>
            <div class="w-full h-1.5 rounded-full bg-black/15 dark:bg-white/15 overflow-hidden">
              <div
                class="h-full rounded-full bg-current transition-all duration-200"
                :style="{ width: `${Math.max(4, getMediaProgress(msg.id) ?? 0)}%` }"
              />
            </div>
            <button
              type="button"
              @click.stop="emit('retry-media', msg.id)"
              class="w-full py-1.5 rounded-lg bg-black/15 dark:bg-white/15 text-[11px] font-bold hover:opacity-90 transition"
            >
              {{ lang === 'fa' ? 'دریافت مجدد' : 'Retry download' }}
            </button>
          </div>

          <!-- Legacy expired blob media notice -->
          <div
            v-else-if="isDeadBlobMedia(msg) && (msg.kind === 'video' || msg.kind === 'voice' || msg.kind === 'image' || msg.kind === 'file')"
            class="mb-1.5 px-3 py-2 rounded-xl bg-black/10 dark:bg-white/10 text-[11px] opacity-85"
          >
            {{ lang === 'fa' ? 'این فایل از نسخه قبلی است و روی این دستگاه در دسترس نیست.' : 'This legacy media file is unavailable on this device.' }}
          </div>

          <!-- File attachment -->
          <div v-else-if="msg.kind === 'file' && msg.mediaDataUrl" class="mb-1.5 p-3 rounded-xl bg-black/10 dark:bg-white/10 flex items-center justify-between gap-2.5 min-w-0 w-full max-w-[260px]">
            <div class="flex items-center gap-2.5 min-w-0">
              <FileText class="w-6 h-6 shrink-0 accent-text" />
              <div class="min-w-0">
                <p class="text-xs font-bold truncate">{{ msg.fileName || 'Document' }}</p>
                <p class="text-[10px] opacity-75">{{ msg.fileSize || 'File' }}</p>
              </div>
            </div>
            <a :href="msg.mediaDataUrl" :download="msg.fileName || 'file'" class="p-2 rounded-lg accent-bg text-xs font-bold flex items-center justify-center shrink-0">
              <Download class="w-4 h-4" />
            </a>
          </div>

          <!-- Tic-Tac-Toe Game attachment -->
          <div v-if="msg.kind === 'game' && msg.gameData" class="mb-1.5 p-3 rounded-xl bg-black/10 dark:bg-white/10 text-center space-y-2 min-w-0 w-full max-w-[240px]">
            <p class="text-xs font-bold">بازی دوز (Tic-Tac-Toe)</p>
            <div class="grid grid-cols-3 gap-1.5 max-w-[180px] mx-auto">
              <button
                v-for="(cell, idx) in msg.gameData.board"
                :key="idx"
                type="button"
                @click="makeGameMove(msg, idx)"
                class="w-12 h-12 rounded-lg bg-white/20 dark:bg-black/30 font-extrabold text-base flex items-center justify-center hover:bg-white/30 transition"
              >
                {{ cell === currentUser.id ? '✕' : cell ? '◯' : '' }}
              </button>
            </div>
            <p class="text-[10px] font-semibold opacity-90">
              {{ msg.gameData.status === 'won' ? (msg.gameData.winner === currentUser.id ? 'شما برنده شدید! 🎉' : 'طرف مقابل برنده شد!') : msg.gameData.status === 'draw' ? 'بازی مساوی شد!' : (msg.gameData.turn === currentUser.id ? 'نوبت شماست' : 'نوبت حریف...') }}
            </p>
          </div>

          <!-- Location attachment -->
          <div v-if="msg.kind === 'location' && msg.latitude && msg.longitude" class="mb-1.5 p-3 rounded-xl bg-black/10 dark:bg-white/10 space-y-2 min-w-0 w-full max-w-[260px]">
            <div class="flex items-center gap-2 text-xs font-bold">
              <MapPin class="w-4 h-4 accent-text shrink-0" />
              <span>موقعیت مکانی (Location)</span>
            </div>
            <a
              :href="`https://maps.google.com/?q=${msg.latitude},${msg.longitude}`"
              target="_blank"
              rel="noopener noreferrer"
              class="block text-center py-2 rounded-lg accent-bg text-xs font-bold"
            >
              مشاهده روی نقشه گوگل
            </a>
          </div>

          <!-- Image attachment -->
          <img
            v-if="msg.kind === 'image' && msg.mediaDataUrl && !isDeadBlobMedia(msg)"
            :src="msg.mediaDataUrl"
            alt="Chat photo"
            class="rounded-xl max-h-64 max-w-full w-auto object-cover mb-1.5"
          />
          <!-- Video attachment -->
          <template v-if="msg.kind === 'video' && msg.mediaDataUrl && !isDeadBlobMedia(msg)">
            <div
              v-if="mediaPlaybackErrors[msg.id]"
              class="mb-1.5 px-3 py-2 rounded-xl bg-black/10 dark:bg-white/10 text-[11px] space-y-1.5"
            >
              <p>{{ lang === 'fa' ? 'پخش این ویدیو در این مرورگر پشتیبانی نمی‌شود.' : 'This video format cannot play in this browser.' }}</p>
              <a :href="msg.mediaDataUrl" :download="msg.fileName || 'video.mp4'" class="inline-flex items-center gap-1 underline font-bold">
                <Download class="w-3.5 h-3.5" />
                <span>{{ lang === 'fa' ? 'دانلود ویدیو' : 'Download video' }}</span>
              </a>
            </div>
            <video
              v-else
              :src="msg.mediaDataUrl"
              controls
              playsinline
              preload="metadata"
              @error="onMediaPlaybackError(msg.id)"
              class="rounded-xl max-h-72 w-full max-w-full object-cover mb-1.5 bg-black"
            />
          </template>

          <!-- Voice attachment with 1x / 1.5x / 2x speed control -->
          <template v-if="msg.kind === 'voice' && msg.mediaDataUrl && !isDeadBlobMedia(msg)">
            <div
              v-if="mediaPlaybackErrors[msg.id]"
              class="mb-1.5 px-3 py-2 rounded-xl bg-black/10 dark:bg-white/10 text-[11px] space-y-1"
            >
              <p>{{ lang === 'fa' ? 'فرمت این ویس در این مرورگر قابل پخش نیست.' : 'Voice format unsupported here.' }}</p>
              <a :href="msg.mediaDataUrl" :download="msg.fileName || 'voice.m4a'" class="inline-flex items-center gap-1 underline font-bold">
                <Download class="w-3.5 h-3.5" />
                <span>{{ lang === 'fa' ? 'دانلود ویس' : 'Download voice' }}</span>
              </a>
            </div>
            <div v-else class="flex items-center gap-1.5 py-1 min-w-0 w-full max-w-[260px]">
              <audio
                :ref="(el) => setAudioEl(msg.id, el)"
                :src="msg.mediaDataUrl"
                controls
                preload="metadata"
                @error="onMediaPlaybackError(msg.id)"
                class="h-8 flex-1 min-w-0 max-w-[190px]"
              />
              <button
                type="button"
                @click.stop="cycleVoiceSpeed(msg.id)"
                class="min-w-[32px] h-7 px-1 rounded-lg bg-black/15 dark:bg-white/15 text-[10px] font-mono-num font-bold shrink-0 hover:opacity-90"
                aria-label="Playback speed"
              >
                {{ voiceSpeeds[msg.id] || 1 }}x
              </button>
              <span v-if="msg.voiceDurationSec" class="text-[10px] font-mono-num opacity-80 shrink-0">
                {{ formatDuration(msg.voiceDurationSec) }}
              </span>
            </div>
          </template>

          <!-- Sender chunked upload progress indicator -->
          <div
            v-if="isMediaUploading(msg)"
            class="mb-1.5 px-2.5 py-1.5 rounded-lg bg-black/15 dark:bg-white/10 space-y-1 min-w-0 w-full max-w-[240px]"
          >
            <div class="flex items-center justify-between gap-2 text-[10px] font-bold opacity-95">
              <span class="flex items-center gap-1.5">
                <Loader2 class="w-3 h-3 animate-spin" />
                <span>{{ lang === 'fa' ? 'در حال ارسال...' : 'Syncing...' }}</span>
              </span>
              <span class="font-mono-num">{{ getMediaProgress(msg.id) }}%</span>
            </div>
            <div class="w-full h-1 rounded-full bg-black/15 dark:bg-white/15 overflow-hidden">
              <div
                class="h-full rounded-full bg-current transition-all duration-200"
                :style="{ width: `${Math.max(4, getMediaProgress(msg.id) || 0)}%` }"
              />
            </div>
          </div>

          <!-- Text -->
          <p v-if="msg.text" class="text-sm leading-relaxed whitespace-pre-wrap break-words">
            {{ msg.text }}
          </p>

          <!-- Meta row -->
          <div class="flex items-center justify-end gap-1.5 mt-1 text-[10px] opacity-75">
            <Pin v-if="msg.pinned" class="w-3 h-3 opacity-85" />
            <span v-if="msg.ttlSec" class="inline-flex items-center gap-0.5 text-[9px] font-mono-num opacity-85">
              <Timer class="w-3 h-3" />{{ formatTtlShort(msg.ttlSec) }}
            </span>
            <span v-if="msg.editedAt" class="text-[9px] font-semibold opacity-85">{{ t.editedBadge }}</span>
            <span class="font-mono-num">{{ formatClockTime(msg.timestamp, lang) }}</span>
            <template v-if="msg.fromId === currentUser.id">
              <span
                v-if="msg.status === 'seen'"
                class="inline-flex items-center ck-tick-seen"
                :title="t.tickSeen"
              >
                <CheckCheck class="w-4 h-4 stroke-[2.5]" />
              </span>
              <span
                v-else
                class="inline-flex items-center opacity-75"
                :title="t.tickSent"
              >
                <Check class="w-3.5 h-3.5" />
              </span>
            </template>
          </div>

          <!-- Reactions -->
          <div v-if="msg.reactions && Object.keys(msg.reactions).length > 0" class="flex flex-wrap gap-1 mt-1.5">
            <span
              v-for="(emoji, uid) in msg.reactions"
              :key="uid"
              class="text-xs px-1.5 py-0.5 rounded-full bg-black/15 dark:bg-white/15"
            >
              {{ emoji }}
            </span>
          </div>
        </div>

        <!-- Quick Reaction & Reply Popover -->
        <div
          v-if="activeMenuMsgId === msg.id"
          class="mt-1 flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#1A2232] border border-slate-200 dark:border-slate-700 shadow-lg z-10"
        >
          <button
            v-for="em in quickEmojis"
            :key="em"
            type="button"
            @click="emit('react', msg.id, em); activeMenuMsgId = null"
            class="w-8 h-8 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 text-sm flex items-center justify-center"
          >
            {{ em }}
          </button>
          <span class="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-0.5" />
          <button
            type="button"
            @click="replyTarget = msg; activeMenuMsgId = null"
            class="w-8 h-8 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 flex items-center justify-center"
            aria-label="Reply"
          >
            <Reply class="w-4 h-4" />
          </button>
          <button
            v-if="canChat"
            type="button"
            @click="emit('toggle-pin-msg', msg.id); activeMenuMsgId = null"
            class="w-8 h-8 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 flex items-center justify-center"
            :class="msg.pinned ? 'accent-text' : ''"
            :aria-label="msg.pinned ? t.unpinMessageBtn : t.pinMessageBtn"
            :title="msg.pinned ? t.unpinMessageBtn : t.pinMessageBtn"
          >
            <PinOff v-if="msg.pinned" class="w-4 h-4" />
            <Pin v-else class="w-4 h-4" />
          </button>
          <button
            v-if="canEditMessage(msg)"
            type="button"
            @click="startEditMessage(msg)"
            class="w-8 h-8 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 accent-text flex items-center justify-center"
            :aria-label="t.editMessage"
            :title="t.editMessage"
          >
            <Pencil class="w-4 h-4" />
          </button>
          <button
            v-if="canChat"
            type="button"
            @click="requestDeleteMessage(msg)"
            class="w-8 h-8 rounded-lg hover:bg-rose-500/10 text-rose-500 flex items-center justify-center"
            aria-label="Delete"
          >
            <Trash2 class="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>

    <!-- Reply & Error Banners -->
    <div v-if="mediaError" class="relative z-20 px-4 py-2 bg-rose-500/10 text-rose-500 text-xs flex items-center justify-between gap-2">
      <span>{{ mediaError }}</span>
      <button type="button" @click="mediaError = ''" class="p-1 shrink-0"><X class="w-3.5 h-3.5" /></button>
    </div>

    <div v-if="micError" class="relative z-20 px-4 py-2 bg-rose-500/10 text-rose-500 text-xs flex items-center justify-between">
      <span>{{ micError }}</span>
      <button type="button" @click="micError = ''" class="p-1"><X class="w-3.5 h-3.5" /></button>
    </div>

    <div
      v-if="editTarget"
      class="relative z-20 px-4 py-2 bg-white dark:bg-[#131A26] border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3"
    >
      <div class="min-w-0 flex items-center gap-2">
        <Pencil class="w-4 h-4 accent-text shrink-0" />
        <div class="min-w-0">
          <p class="text-[11px] font-bold accent-text">{{ t.editingLabel }}</p>
          <p class="text-xs text-slate-500 truncate">{{ editTarget.text }}</p>
        </div>
      </div>
      <button type="button" @click="cancelEdit" class="min-w-[36px] min-h-[36px] flex items-center justify-center">
        <X class="w-4 h-4" />
      </button>
    </div>

    <div
      v-if="replyTarget"
      class="relative z-20 px-4 py-2 bg-white dark:bg-[#131A26] border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3"
    >
      <div class="min-w-0">
        <p class="text-[11px] font-bold accent-text">{{ t.replyingTo }}</p>
        <p class="text-xs text-slate-500 truncate">{{ replyTarget.text || t.voiceNote }}</p>
      </div>
      <button type="button" @click="replyTarget = null" class="min-w-[36px] min-h-[36px] flex items-center justify-center">
        <X class="w-4 h-4" />
      </button>
    </div>

    <!-- Request / Block Gate (replaces composer until accepted!) -->
    <div
      v-if="!canChat"
      class="relative z-20 shrink-0 p-3.5 sm:p-4 bg-white/95 dark:bg-[#131A26]/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-safe"
    >
      <div v-if="effectiveRelation === 'none'" class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{{ t.needRequestHint }}</p>
        <button
          type="button"
          @click="emit('send-request')"
          class="min-h-[44px] px-5 rounded-xl accent-bg text-xs font-bold flex items-center justify-center gap-2 shrink-0 hover:opacity-95"
        >
          <UserPlus class="w-4 h-4" />
          <span>{{ t.sendRequestBtn }}</span>
        </button>
      </div>

      <div v-else-if="effectiveRelation === 'pending_out'" class="flex items-center justify-center gap-2 py-1 text-xs font-bold text-amber-600 dark:text-amber-400">
        <Clock class="w-4 h-4 shrink-0" />
        <span class="text-center leading-relaxed">{{ t.requestPendingHint }}</span>
      </div>

      <div v-else-if="effectiveRelation === 'pending_in'" class="space-y-2.5">
        <div class="text-center">
          <p class="text-xs font-extrabold">{{ t.incomingRequestTitle }}</p>
          <p class="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{{ t.incomingRequestHint }}</p>
        </div>
        <div class="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            @click="emit('accept-request')"
            class="min-h-[44px] px-4 rounded-xl bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 hover:opacity-95"
          >
            <Check class="w-4 h-4" />
            <span>{{ t.acceptRequestBtn }}</span>
          </button>
          <button
            type="button"
            @click="emit('reject-block')"
            class="min-h-[44px] px-4 rounded-xl bg-rose-500/10 text-rose-500 text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-rose-500/20"
          >
            <Ban class="w-4 h-4" />
            <span>{{ t.rejectBlockBtn }}</span>
          </button>
        </div>
      </div>

      <div v-else-if="effectiveRelation === 'blocked_by_me'" class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div class="flex items-center gap-2 text-rose-500">
          <Ban class="w-4 h-4 shrink-0" />
          <div>
            <p class="text-xs font-bold">{{ t.blockedByMeTitle }}</p>
            <p class="text-[11px] opacity-80">{{ t.blockedByMeHint }}</p>
          </div>
        </div>
        <button
          type="button"
          @click="emit('unblock')"
          class="min-h-[40px] px-4 rounded-xl bg-slate-100 dark:bg-[#0B0F17] text-xs font-bold flex items-center justify-center gap-1.5 shrink-0"
        >
          <ShieldCheck class="w-4 h-4" />
          <span>{{ t.unblockBtn }}</span>
        </button>
      </div>

      <div v-else class="flex items-center justify-center gap-2 py-1 text-rose-500 text-xs font-bold">
        <Ban class="w-4 h-4 shrink-0" />
        <span class="text-center">{{ t.blockedByPeerHint }}</span>
      </div>
    </div>

    <!-- Composer Bar (ONLY unlocked when accepted or Saved Messages!) -->
    <div
      v-else-if="isSystem"
      class="relative z-20 shrink-0 p-3 bg-white/95 dark:bg-[#131A26]/95 border-t border-slate-200 dark:border-slate-800 text-center text-xs font-bold text-amber-500 pb-safe"
    >
      {{ lang === 'fa' ? 'این کانال پیام رسمی مدیریت است (فقط خواندنی).' : 'Official read-only admin announcement channel.' }}
    </div>
    <!-- Mobile-safe Attach Tray (File / Location / Game / Timer) -->
    <div
      v-if="showAttachMenu && canChat && !isSystem && !isRecording"
      @click.stop
      class="relative z-30 shrink-0 px-2.5 pt-2.5 pb-2 bg-white/98 dark:bg-[#131A26] border-t border-slate-200 dark:border-slate-800 grid grid-cols-4 gap-2 w-full max-w-full"
    >
      <label
        v-if="mediaEnabled !== false"
        class="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-xl bg-slate-100 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-200 text-[10px] font-bold cursor-pointer active:scale-95 transition"
      >
        <Paperclip class="w-4 h-4 accent-text" />
        <span class="truncate max-w-full">{{ lang === 'fa' ? 'فایل' : 'File' }}</span>
        <input type="file" class="hidden" @change="(ev) => { showAttachMenu = false; handleFilePick(ev); }" />
      </label>
      <button
        type="button"
        @click="showAttachMenu = false; sendCurrentLocation()"
        class="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-xl bg-slate-100 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-200 text-[10px] font-bold active:scale-95 transition"
      >
        <MapPin class="w-4 h-4 accent-text" />
        <span class="truncate max-w-full">{{ lang === 'fa' ? 'لوکیشن' : 'Location' }}</span>
      </button>
      <button
        type="button"
        @click="showAttachMenu = false; sendNewGame()"
        class="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-xl bg-slate-100 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-200 text-[10px] font-bold active:scale-95 transition"
      >
        <Gamepad2 class="w-4 h-4 accent-text" />
        <span class="truncate max-w-full">{{ lang === 'fa' ? 'بازی دوز' : 'Game' }}</span>
      </button>
      <button
        type="button"
        @click="showAttachMenu = false; showTimerMenu = !showTimerMenu"
        class="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-xl text-[10px] font-bold active:scale-95 transition"
        :class="timerSec ? 'accent-soft-bg accent-text' : 'bg-slate-100 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-200'"
      >
        <Timer class="w-4 h-4 accent-text" />
        <span class="truncate max-w-full">{{ activeTimerShort || (lang === 'fa' ? 'زمان‌سنج' : 'Timer') }}</span>
      </button>
    </div>

    <!-- Disappearing Timer Popover (shared by mobile tray & desktop icon) -->
    <div
      v-if="showTimerMenu && canChat && !isSystem"
      @click.stop
      class="relative z-30 shrink-0 px-2.5 pt-2 pb-1 bg-white/98 dark:bg-[#131A26] border-t border-slate-200 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto w-full max-w-full"
    >
      <Timer class="w-4 h-4 accent-text shrink-0" />
      <button
        v-for="opt in timerOptions"
        :key="opt.sec"
        type="button"
        @click="emit('set-timer', opt.sec); showTimerMenu = false"
        class="shrink-0 min-h-[32px] px-2.5 rounded-lg text-[11px] font-bold transition"
        :class="(timerSec || 0) === opt.sec ? 'accent-bg' : 'bg-slate-100 dark:bg-[#0B0F17] text-slate-600 dark:text-slate-300'"
      >
        {{ opt.label }}
      </button>
    </div>

    <form
      v-if="canChat && !isSystem"
      @submit.prevent="submitText"
      class="relative z-20 shrink-0 p-2 sm:p-3 bg-white/95 dark:bg-[#131A26]/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 flex items-center gap-1.5 sm:gap-2 pb-safe w-full max-w-full overflow-hidden"
    >
      <!-- Mobile '+' Attach Toggle -->
      <button
        v-if="!isRecording"
        type="button"
        @click.stop="showTimerMenu = false; showAttachMenu = !showAttachMenu"
        class="sm:hidden min-w-[38px] min-h-[42px] rounded-xl flex items-center justify-center transition shrink-0"
        :class="showAttachMenu ? 'accent-soft-bg accent-text' : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5'"
        :aria-label="lang === 'fa' ? 'افزودن پیوست' : 'Attachments'"
      >
        <Plus class="w-5 h-5 transition-transform" :class="showAttachMenu ? 'rotate-45' : ''" />
      </button>

      <!-- Desktop Inline Attachment Buttons -->
      <label
        v-if="!isRecording && mediaEnabled !== false"
        class="hidden sm:flex min-w-[36px] min-h-[42px] rounded-xl items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5 cursor-pointer shrink-0"
        title="ارسال سند یا فایل"
      >
        <Paperclip class="w-4 h-4" />
        <input type="file" class="hidden" @change="handleFilePick" />
      </label>

      <button
        v-if="!isRecording"
        type="button"
        @click="sendNewGame"
        class="hidden sm:flex min-w-[36px] min-h-[42px] rounded-xl items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5 shrink-0"
        title="شروع بازی دوز"
      >
        <Gamepad2 class="w-4 h-4" />
      </button>

      <button
        v-if="!isRecording"
        type="button"
        @click="sendCurrentLocation"
        class="hidden sm:flex min-w-[36px] min-h-[42px] rounded-xl items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5 shrink-0"
        title="ارسال لوکیشن"
      >
        <MapPin class="w-4 h-4" />
      </button>

      <!-- Quick Photo / Video Upload (always accessible on mobile & desktop) -->
      <label
        v-if="!isRecording && mediaEnabled !== false"
        class="min-w-[38px] min-h-[42px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5 cursor-pointer shrink-0"
        title="ارسال عکس یا ویدیو"
      >
        <ImageIcon class="w-5 h-5" />
        <input type="file" accept="image/*,video/*" class="hidden" @change="handleMediaPick" />
      </label>

      <!-- Desktop Disappearing Timer Button -->
      <button
        v-if="!isRecording"
        type="button"
        @click.stop="showAttachMenu = false; showTimerMenu = !showTimerMenu"
        class="hidden sm:flex min-w-[38px] min-h-[42px] px-1 rounded-xl items-center justify-center gap-0.5 transition shrink-0"
        :class="timerSec ? 'accent-soft-bg accent-text font-bold' : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5'"
        :aria-label="t.timerLabel"
        :title="t.timerLabel"
      >
        <Timer class="w-4 h-4" />
        <span v-if="activeTimerShort" class="text-[9px] font-mono-num">{{ activeTimerShort }}</span>
      </button>

      <!-- Input OR Recording Timer with Cancel Button -->
      <div v-if="isRecording" class="flex-1 min-w-0 min-h-[42px] px-2.5 sm:px-3 rounded-xl bg-rose-500/10 text-rose-500 flex items-center justify-between gap-2">
        <span class="text-xs font-bold flex items-center gap-2 min-w-0 truncate">
          <span class="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse shrink-0" />
          <span class="font-mono-num">{{ formatDuration(recordSec) }}</span>
        </span>
        <button
          type="button"
          @click="cancelRecording"
          class="min-h-[32px] px-2.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-500 text-xs font-bold flex items-center gap-1 shrink-0"
        >
          <Trash2 class="w-3.5 h-3.5" />
          <span>{{ t.cancelVoice }}</span>
        </button>
      </div>
      <input
        v-else
        v-model="draftText"
        @input="onDraftInput"
        @focus="showAttachMenu = false; showTimerMenu = false"
        @blur="stopTypingNow"
        type="text"
        :placeholder="t.typeMessage"
        class="flex-1 min-w-0 w-full min-h-[42px] px-3 rounded-xl bg-slate-100 dark:bg-[#0B0F17] text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/40"
      />

      <!-- Send Text OR Voice Note -->
      <button
        v-if="(draftText.trim().length > 0 && !isRecording) || (voiceEnabled === false && !isRecording)"
        type="submit"
        class="min-w-[42px] min-h-[42px] rounded-xl accent-bg flex items-center justify-center shrink-0 hover:opacity-90 active:scale-95 transition"
        aria-label="Send message"
      >
        <Check v-if="editTarget" class="w-5 h-5" />
        <Send v-else class="w-5 h-5" />
      </button>
      <button
        v-else-if="voiceEnabled !== false"
        type="button"
        @click="toggleRecording"
        class="min-w-[42px] min-h-[42px] rounded-xl flex items-center justify-center shrink-0 transition"
        :class="isRecording ? 'bg-rose-500 text-white' : 'accent-soft-bg accent-text hover:opacity-90'"
        :aria-label="isRecording ? t.stopVoice : t.recordVoice"
      >
        <Square v-if="isRecording" class="w-4 h-4 fill-current" />
        <Mic v-else class="w-5 h-5" />
      </button>
    </form>
    <!-- Peer Profile & Bio Modal -->
    <div
      v-if="showProfileModal && !isSaved"
      @click="showProfileModal = false"
      class="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        @click.stop
        class="w-full max-w-sm rounded-3xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
      >
        <div class="flex items-center justify-between px-5 py-3.5 border-b border-slate-100 dark:border-slate-800">
          <h3 class="text-sm font-extrabold">{{ t.profileInfoTitle }}</h3>
          <button
            type="button"
            @click="showProfileModal = false"
            class="min-w-[34px] min-h-[34px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10"
            :aria-label="t.close"
          >
            <X class="w-4 h-4" />
          </button>
        </div>

        <div class="p-5 space-y-4">
          <div class="flex flex-col items-center text-center">
            <button
              type="button"
              @click="peerAvatar && (avatarFullscreen = true)"
              class="rounded-full transition"
              :class="peerAvatar ? 'cursor-zoom-in hover:opacity-95' : 'cursor-default'"
            >
              <AvatarBadge
                :name="peerName"
                :avatar="peerAvatar"
                size="xl"
                :show-presence="canChat"
                :online="!!presence?.online"
              />
            </button>
            <button
              v-if="peerAvatar"
              type="button"
              @click="downloadPeerAvatar"
              class="mt-2.5 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl accent-soft-bg accent-text text-[11px] font-bold hover:opacity-90"
            >
              <Download class="w-3.5 h-3.5" />
              <span>{{ t.downloadAvatarBtn }}</span>
            </button>
            <h4 class="text-lg font-extrabold mt-2.5 break-words max-w-full flex items-center justify-center gap-1.5"><span>{{ peerName }}</span><VerifiedBadge v-if="isSystem" badge="admin" size="md" /><VerifiedBadge v-else-if="!isSaved" :badge="peerBadge" size="md" /></h4>
            <button
              type="button"
              @click="copyPeerId"
              class="mt-1 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-[#0B0F17] text-xs font-latin text-slate-600 dark:text-slate-300 hover:opacity-90"
              dir="ltr"
            >
              <span>@{{ peerId }}</span>
              <Check v-if="idCopied" class="w-3.5 h-3.5 text-emerald-500" />
              <Copy v-else class="w-3.5 h-3.5 opacity-60" />
            </button>
            <p
              v-if="canChat"
              class="mt-1.5 text-[11px] font-semibold"
              :class="presence?.online ? 'text-emerald-500' : 'text-slate-500 dark:text-slate-400'"
            >
              {{ peerLastSeenText }}
            </p>
          </div>

          <!-- Bio / Biography Card -->
          <div class="rounded-2xl bg-slate-50 dark:bg-[#0B0F17] border border-slate-200/70 dark:border-slate-800 p-3.5 space-y-1">
            <p class="text-[11px] font-bold text-slate-500 dark:text-slate-400">{{ t.bioLabel }}</p>
            <p
              class="text-sm leading-relaxed whitespace-pre-wrap break-words"
              :class="peerBio ? 'text-slate-800 dark:text-slate-100' : 'text-slate-400 italic text-xs'"
            >
              {{ peerBio || t.profileBioEmpty }}
            </p>
          </div>

          <!-- Joined Date -->
          <div
            v-if="peerJoinedText"
            class="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 px-1"
          >
            <Calendar class="w-4 h-4 shrink-0" />
            <span>{{ t.profileJoinedLabel }}: {{ peerJoinedText }}</span>
          </div>

          <!-- Contextual Quick Actions -->
          <div class="pt-1 space-y-2">
            <template v-if="effectiveRelation === 'accepted' && !isSystem">
              <div class="grid grid-cols-2 gap-2" v-if="callsEnabled !== false || videoCallsEnabled !== false">
                <button
                  v-if="callsEnabled !== false"
                  type="button"
                  @click="showProfileModal = false; emit('start-call', 'audio')"
                  class="min-h-[42px] px-3 rounded-xl accent-bg text-xs font-bold flex items-center justify-center gap-1.5 hover:opacity-95"
                >
                  <Phone class="w-4 h-4" />
                  <span>{{ t.voiceCall }}</span>
                </button>
                <button
                  v-if="videoCallsEnabled !== false"
                  type="button"
                  @click="showProfileModal = false; emit('start-call', 'video')"
                  class="min-h-[42px] px-3 rounded-xl accent-soft-bg accent-text text-xs font-bold flex items-center justify-center gap-1.5 hover:opacity-90"
                >
                  <Video class="w-4 h-4" />
                  <span>{{ t.videoCall }}</span>
                </button>
              </div>
              <button
                type="button"
                @click="showProfileModal = false; emit('reject-block')"
                class="w-full min-h-[40px] px-3 rounded-xl bg-rose-500/10 text-rose-500 text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-rose-500/20"
              >
                <Ban class="w-4 h-4" />
                <span>{{ t.blockUserBtn }}</span>
              </button>
            </template>

            <template v-else-if="effectiveRelation === 'pending_in'">
              <div class="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  @click="showProfileModal = false; emit('accept-request')"
                  class="min-h-[42px] px-3 rounded-xl bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                >
                  <Check class="w-4 h-4" />
                  <span>{{ t.acceptRequestBtn }}</span>
                </button>
                <button
                  type="button"
                  @click="showProfileModal = false; emit('reject-block')"
                  class="min-h-[42px] px-3 rounded-xl bg-rose-500/10 text-rose-500 text-xs font-bold flex items-center justify-center gap-1.5"
                >
                  <Ban class="w-4 h-4" />
                  <span>{{ t.rejectBlockBtn }}</span>
                </button>
              </div>
            </template>

            <button
              v-else-if="effectiveRelation === 'none'"
              type="button"
              @click="showProfileModal = false; emit('send-request')"
              class="w-full min-h-[42px] px-4 rounded-xl accent-bg text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <UserPlus class="w-4 h-4" />
              <span>{{ t.sendRequestBtn }}</span>
            </button>

            <button
              v-else-if="effectiveRelation === 'blocked_by_me'"
              type="button"
              @click="showProfileModal = false; emit('unblock')"
              class="w-full min-h-[42px] px-4 rounded-xl bg-slate-100 dark:bg-[#0B0F17] text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <ShieldCheck class="w-4 h-4" />
              <span>{{ t.unblockBtn }}</span>
            </button>

            <button
              v-if="messages.length > 0"
              type="button"
              @click="showProfileModal = false; confirmDeleteChat = true"
              class="w-full min-h-[40px] rounded-xl bg-rose-500/10 text-rose-500 text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-rose-500/20"
            >
              <Trash2 class="w-4 h-4" />
              <span>{{ t.deleteChatBtn }}</span>
            </button>
            <button
              type="button"
              @click="showProfileModal = false"
              class="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-600 dark:text-slate-300"
            >
              {{ t.close }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Delete Single Message Choice Modal (Sender in DM) -->
    <div
      v-if="deleteModalMsg"
      @click="deleteModalMsg = null"
      class="fixed inset-0 z-[55] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        @click.stop
        class="w-full max-w-xs rounded-3xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 p-5 space-y-3 shadow-2xl text-center"
      >
        <div class="w-12 h-12 rounded-2xl bg-rose-500/10 text-rose-500 flex items-center justify-center mx-auto">
          <Trash2 class="w-6 h-6" />
        </div>
        <div class="space-y-1">
          <h3 class="text-sm font-extrabold">{{ lang === 'fa' ? 'حذف پیام' : 'Delete message' }}</h3>
          <p class="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            {{ lang === 'fa' ? 'می‌خواهید این پیام فقط برای شما حذف شود یا برای هر دو طرف؟' : 'Delete this message only for you or for both sides?' }}
          </p>
        </div>
        <div class="space-y-2 pt-1">
          <button
            type="button"
            @click="confirmDeleteMessage('both')"
            class="w-full min-h-[42px] rounded-xl bg-rose-500 text-white text-xs font-bold hover:opacity-95"
          >
            {{ lang === 'fa' ? 'حذف برای هر دو طرف' : 'Delete for everyone' }}
          </button>
          <button
            type="button"
            @click="confirmDeleteMessage('me')"
            class="w-full min-h-[42px] rounded-xl bg-slate-100 dark:bg-[#0B0F17] text-xs font-bold hover:opacity-90"
          >
            {{ lang === 'fa' ? 'حذف فقط برای من' : 'Delete only for me' }}
          </button>
          <button
            type="button"
            @click="deleteModalMsg = null"
            class="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-500 dark:text-slate-400"
          >
            {{ t.cancelBtn }}
          </button>
        </div>
      </div>
    </div>

    <!-- Delete Whole Chat Confirmation Modal -->
    <div
      v-if="confirmDeleteChat"
      @click="confirmDeleteChat = false"
      class="fixed inset-0 z-[55] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        @click.stop
        class="w-full max-w-xs rounded-3xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl text-center"
      >
        <div class="w-12 h-12 rounded-2xl bg-rose-500/10 text-rose-500 flex items-center justify-center mx-auto">
          <Trash2 class="w-6 h-6" />
        </div>
        <div class="space-y-1">
          <h3 class="text-sm font-extrabold">{{ t.deleteChatTitle }}</h3>
          <p class="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{{ t.deleteChatConfirm }}</p>
        </div>
        <div class="grid grid-cols-2 gap-2">
          <button
            type="button"
            @click="confirmDeleteChat = false"
            class="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold"
          >
            {{ t.cancelBtn }}
          </button>
          <button
            type="button"
            @click="confirmDeleteChat = false; emit('delete-chat')"
            class="min-h-[42px] rounded-xl bg-rose-500 text-white text-xs font-bold hover:opacity-95"
          >
            {{ t.deleteChatAction }}
          </button>
        </div>
      </div>
    </div>

    <!-- Fullscreen Avatar Preview -->
    <div
      v-if="avatarFullscreen && peerAvatar"
      @click="avatarFullscreen = false"
      class="fixed inset-0 z-[60] bg-black/90 backdrop-blur-md flex items-center justify-center p-4"
    >
      <div class="absolute top-4 end-4 flex items-center gap-2">
        <button
          type="button"
          @click.stop="downloadPeerAvatar"
          class="min-h-[42px] px-3.5 rounded-full bg-white/15 text-white text-xs font-bold flex items-center gap-1.5 hover:bg-white/25"
        >
          <Download class="w-4 h-4" />
          <span>{{ t.downloadAvatarBtn }}</span>
        </button>
        <button
          type="button"
          @click="avatarFullscreen = false"
          class="min-w-[42px] min-h-[42px] rounded-full bg-white/15 text-white flex items-center justify-center hover:bg-white/25"
          :aria-label="t.close"
        >
          <X class="w-5 h-5" />
        </button>
      </div>
      <img
        :src="peerAvatar"
        :alt="peerName"
        class="max-w-full max-h-[82dvh] rounded-3xl object-contain shadow-2xl"
        @click.stop
      />
    </div>
  </div>
</template>
