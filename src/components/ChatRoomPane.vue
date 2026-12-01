<script setup lang="ts">
import { computed, nextTick, ref, watch, onUnmounted } from 'vue';
import {
  ArrowLeft,
  ArrowRight,
  Phone,
  Send,
  Mic,
  Square,
  Image as ImageIcon,
  Check,
  CheckCheck,
  Reply,
  X,
  Trash2,
  SmilePlus,
} from 'lucide-vue-next';
import AvatarBadge from './AvatarBadge.vue';
import { compressImageFile, formatClockTime, formatDuration } from '../services/crypto';
import { COPY } from '../services/i18n';
import type { AppLang, ChatMessage, PresenceInfo, UserProfile } from '../types/chat';

const props = defineProps<{
  lang: AppLang;
  currentUser: UserProfile;
  peerId: string;
  peerProfile?: UserProfile;
  presence?: PresenceInfo;
  isTyping: boolean;
  messages: ChatMessage[];
}>();

const emit = defineEmits<{
  (e: 'back'): void;
  (e: 'send-text', text: string, replyTo?: ChatMessage): void;
  (e: 'send-voice', dataUrl: string, durationSec: number): void;
  (e: 'send-image', dataUrl: string, caption: string): void;
  (e: 'start-call'): void;
  (e: 'typing', isTyping: boolean): void;
  (e: 'react', messageId: string, emoji: string): void;
  (e: 'delete-msg', messageId: string): void;
}>();

const t = computed(() => COPY[props.lang]);
const isSaved = computed(() => props.peerId === props.currentUser.id);
const peerName = computed(() =>
  isSaved.value ? t.value.savedMessages : props.peerProfile?.displayName || `@${props.peerId}`
);
const peerAvatar = computed(() => (isSaved.value ? '' : props.peerProfile?.avatarDataUrl || ''));

const draftText = ref('');
const replyTarget = ref<ChatMessage | null>(null);
const scrollArea = ref<HTMLElement | null>(null);
const activeMenuMsgId = ref<string | null>(null);
const quickEmojis = ['❤️', '👍', '🔥', '😂', '👑'];

// Voice recorder state
const isRecording = ref(false);
const recordSec = ref(0);
const micError = ref('');
let mediaRecorder: MediaRecorder | null = null;
let recordChunks: Blob[] = [];
let recordTimer: number | null = null;
let typingDebounce: number | null = null;

watch(
  () => props.messages.length,
  async () => {
    await nextTick();
    if (scrollArea.value) {
      scrollArea.value.scrollTop = scrollArea.value.scrollHeight;
    }
  },
  { immediate: true }
);

function onDraftInput() {
  emit('typing', draftText.value.trim().length > 0);
  if (typingDebounce) window.clearTimeout(typingDebounce);
  typingDebounce = window.setTimeout(() => emit('typing', false), 2000);
}

function submitText() {
  const txt = draftText.value.trim();
  if (!txt) return;
  emit('send-text', txt, replyTarget.value ?? undefined);
  draftText.value = '';
  replyTarget.value = null;
  emit('typing', false);
}

async function handleImagePick(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    const compressed = await compressImageFile(file, 640, 0.72, false);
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
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : '';
    mediaRecorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);

    mediaRecorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) recordChunks.push(ev.data);
    };

    mediaRecorder.onstop = () => {
      const duration = Math.max(1, recordSec.value);
      if (recordTimer) {
        window.clearInterval(recordTimer);
        recordTimer = null;
      }
      isRecording.value = false;
      stream.getTracks().forEach((tr) => tr.stop());

      const blob = new Blob(recordChunks, { type: mediaRecorder?.mimeType || 'audio/webm' });
      const reader = new FileReader();
      reader.onload = () => {
        emit('send-voice', String(reader.result), duration);
      };
      reader.readAsDataURL(blob);
    };

    mediaRecorder.start();
    isRecording.value = true;
    recordTimer = window.setInterval(() => {
      recordSec.value++;
      if (recordSec.value >= 45 && mediaRecorder?.state === 'recording') {
        mediaRecorder.stop();
      }
    }, 1000);
  } catch {
    micError.value = props.lang === 'fa' ? 'دسترسی میکروفون داده نشد.' : 'Microphone permission denied.';
    isRecording.value = false;
  }
}

onUnmounted(() => {
  if (recordTimer) window.clearInterval(recordTimer);
  if (typingDebounce) window.clearTimeout(typingDebounce);
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    mediaRecorder.stop();
  }
});
</script>

<template>
  <div class="flex flex-col h-full bg-slate-100/70 dark:bg-[#080C14] ck-royal-glow">
    <!-- Top Conversation Header -->
    <header class="shrink-0 h-14 px-3 sm:px-4 bg-white/90 dark:bg-[#131A26]/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
      <div class="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          @click="emit('back')"
          class="md:hidden min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center hover:bg-slate-100 dark:hover:bg-white/5"
          aria-label="Back"
        >
          <ArrowRight v-if="lang === 'fa'" class="w-5 h-5" />
          <ArrowLeft v-else class="w-5 h-5" />
        </button>

        <AvatarBadge
          :name="peerName"
          :avatar="peerAvatar"
          size="sm"
          :is-saved="isSaved"
          :show-presence="!isSaved"
          :online="!!presence?.online"
        />

        <div class="min-w-0">
          <p class="text-sm font-bold truncate">{{ peerName }}</p>
          <p class="text-[11px] truncate" :class="isTyping ? 'accent-text font-semibold' : 'text-slate-500 dark:text-slate-400'">
            <template v-if="isSaved">{{ t.savedSub }}</template>
            <template v-else-if="isTyping">{{ t.typing }}</template>
            <template v-else>
              <span dir="ltr" class="font-latin">@{{ peerId }}</span>
              <span class="mx-1">·</span>
              <span>{{ presence?.online ? t.online : t.offline }}</span>
            </template>
          </p>
        </div>
      </div>

      <button
        v-if="!isSaved"
        type="button"
        @click="emit('start-call')"
        class="min-h-[42px] px-3.5 rounded-xl accent-soft-bg accent-text font-bold text-xs flex items-center gap-1.5 hover:opacity-90 active:scale-95 transition shrink-0"
      >
        <Phone class="w-4 h-4" />
        <span class="hidden sm:inline">{{ t.voiceCall }}</span>
      </button>
    </header>

    <!-- Message Stream -->
    <div ref="scrollArea" class="flex-1 overflow-y-auto p-3 sm:p-5 space-y-3" @click="activeMenuMsgId = null">
      <div v-if="messages.length === 0" class="h-full flex flex-col items-center justify-center text-center px-6 py-12">
        <AvatarBadge :name="peerName" :avatar="peerAvatar" size="xl" :is-saved="isSaved" />
        <p class="text-base font-bold mt-4">{{ peerName }}</p>
        <p class="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-xs leading-relaxed">
          {{
            isSaved
              ? (lang === 'fa' ? 'اینجا می‌توانید پیام‌های مهم، عکس یا پیام صوتی آزمایشی خود را ذخیره کنید.' : 'Save notes, test voice recordings, and store media privately.')
              : (lang === 'fa' ? 'اولین پیام یا تماس صوتی زنده را با این کاربر آغاز کنید.' : 'Start messaging or place a live WebRTC voice call.')
          }}
        </p>
      </div>

      <div
        v-for="msg in messages"
        :key="msg.id"
        class="flex flex-col"
        :class="msg.fromId === currentUser.id ? 'items-end' : 'items-start'"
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

          <!-- Image attachment -->
          <img
            v-if="msg.kind === 'image' && msg.mediaDataUrl"
            :src="msg.mediaDataUrl"
            alt="Chat photo"
            class="rounded-xl max-h-64 w-auto object-cover mb-1.5"
          />

          <!-- Voice attachment -->
          <div v-if="msg.kind === 'voice' && msg.mediaDataUrl" class="flex items-center gap-2 py-1 min-w-[210px]">
            <audio :src="msg.mediaDataUrl" controls class="h-8 max-w-[230px]" />
            <span v-if="msg.voiceDurationSec" class="text-[11px] font-mono-num opacity-80 shrink-0">
              {{ formatDuration(msg.voiceDurationSec) }}
            </span>
          </div>

          <!-- Text -->
          <p v-if="msg.text" class="text-sm leading-relaxed whitespace-pre-wrap break-words">
            {{ msg.text }}
          </p>

          <!-- Meta row -->
          <div class="flex items-center justify-end gap-1.5 mt-1 text-[10px] opacity-75">
            <span class="font-mono-num">{{ formatClockTime(msg.timestamp, lang) }}</span>
            <template v-if="msg.fromId === currentUser.id">
              <CheckCheck v-if="msg.status === 'seen' || msg.status === 'delivered'" class="w-3.5 h-3.5" />
              <Check v-else class="w-3.5 h-3.5" />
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
            type="button"
            @click="emit('delete-msg', msg.id); activeMenuMsgId = null"
            class="w-8 h-8 rounded-lg hover:bg-rose-500/10 text-rose-500 flex items-center justify-center"
            aria-label="Delete"
          >
            <Trash2 class="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>

    <!-- Reply & Error Banners -->
    <div v-if="micError" class="px-4 py-2 bg-rose-500/10 text-rose-500 text-xs flex items-center justify-between">
      <span>{{ micError }}</span>
      <button type="button" @click="micError = ''" class="p-1"><X class="w-3.5 h-3.5" /></button>
    </div>

    <div
      v-if="replyTarget"
      class="px-4 py-2 bg-white dark:bg-[#131A26] border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3"
    >
      <div class="min-w-0">
        <p class="text-[11px] font-bold accent-text">{{ t.replyingTo }}</p>
        <p class="text-xs text-slate-500 truncate">{{ replyTarget.text || t.voiceNote }}</p>
      </div>
      <button type="button" @click="replyTarget = null" class="min-w-[36px] min-h-[36px] flex items-center justify-center">
        <X class="w-4 h-4" />
      </button>
    </div>

    <!-- Composer Bar -->
    <form
      @submit.prevent="submitText"
      class="shrink-0 p-2.5 sm:p-3 bg-white dark:bg-[#131A26] border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 pb-safe"
    >
      <!-- Photo Upload -->
      <label class="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5 cursor-pointer shrink-0">
        <ImageIcon class="w-5 h-5" />
        <input type="file" accept="image/*" class="hidden" @change="handleImagePick" />
      </label>

      <!-- Input or Recording Timer -->
      <div v-if="isRecording" class="flex-1 min-h-[44px] px-3.5 rounded-xl bg-rose-500/10 text-rose-500 flex items-center justify-between">
        <span class="text-xs font-bold flex items-center gap-2">
          <span class="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse" />
          <span>{{ lang === 'fa' ? 'در حال ضبط پیام صوتی...' : 'Recording voice...' }}</span>
        </span>
        <span class="text-xs font-mono-num font-bold">{{ formatDuration(recordSec) }}</span>
      </div>
      <input
        v-else
        v-model="draftText"
        @input="onDraftInput"
        type="text"
        :placeholder="t.typeMessage"
        class="flex-1 min-h-[44px] px-3.5 rounded-xl bg-slate-100 dark:bg-[#0B0F17] text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/40"
      />

      <!-- Send Text OR Voice Note -->
      <button
        v-if="draftText.trim().length > 0 && !isRecording"
        type="submit"
        class="min-w-[44px] min-h-[44px] rounded-xl accent-bg flex items-center justify-center shrink-0 hover:opacity-90 active:scale-95 transition"
        aria-label="Send message"
      >
        <Send class="w-5 h-5" />
      </button>
      <button
        v-else
        type="button"
        @click="toggleRecording"
        class="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center shrink-0 transition"
        :class="isRecording ? 'bg-rose-500 text-white' : 'accent-soft-bg accent-text hover:opacity-90'"
        :aria-label="isRecording ? t.stopVoice : t.recordVoice"
      >
        <Square v-if="isRecording" class="w-4 h-4 fill-current" />
        <Mic v-else class="w-5 h-5" />
      </button>
    </form>
  </div>
</template>
