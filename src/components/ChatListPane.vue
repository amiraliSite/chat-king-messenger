<script setup lang="ts">
import { computed, ref } from 'vue';
import { Search, Plus, MessageSquarePlus, Clock, Ban, UserPlus, Pin, Smartphone, X } from 'lucide-vue-next';
import AvatarBadge from './AvatarBadge.vue';
import VerifiedBadge from './VerifiedBadge.vue';
import { formatClockTime, normalizeUserId } from '../services/crypto';
import { COPY } from '../services/i18n';
import {
  PUBLIC_ROOM_ID,
  type AdminBadgeType,
  type AppLang,
  type ChatMessage,
  type PresenceInfo,
  type RelationStatus,
  type UserProfile,
} from '../types/chat';

export interface ConversationSummary {
  peerId: string;
  peerName: string;
  peerAvatar: string;
  lastMessage?: ChatMessage;
  unreadCount: number;
  isSaved: boolean;
  isPinned?: boolean;
  relationStatus?: RelationStatus;
}

const props = defineProps<{
  lang: AppLang;
  currentUser: UserProfile;
  conversations: ConversationSummary[];
  activePeerId: string | null;
  presenceMap: Record<string, PresenceInfo>;
  typingMap: Record<string, boolean>;
  directory: Record<string, UserProfile>;
  badges?: Record<string, AdminBadgeType>;
  showInstallBtn?: boolean;
  canDirectInstall?: boolean;
}>();

const emit = defineEmits<{
  (e: 'select-peer', peerId: string): void;
  (e: 'open-direct-id', peerId: string): void;
  (e: 'install-app'): void;
  (e: 'hide-install'): void;
}>();

const t = computed(() => COPY[props.lang]);
const searchQuery = ref('');
const quickAddMode = ref(false);
const directIdInput = ref('');

const filteredConversations = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return props.conversations;
  return props.conversations.filter(
    (c) => c.peerName.toLowerCase().includes(q) || c.peerId.toLowerCase().includes(q)
  );
});

const matchingDirectoryUsers = computed(() => {
  const raw = searchQuery.value.trim();
  if (raw.length < 2) return [];
  const lower = raw.toLowerCase();
  const q = normalizeUserId(raw);
  const existing = new Set(props.conversations.map((c) => c.peerId));
  return Object.values(props.directory)
    .filter(
      (u) =>
        u.id !== props.currentUser.id &&
        u.id !== PUBLIC_ROOM_ID &&
        !existing.has(u.id) &&
        ((q.length >= 2 && u.id.includes(q)) || u.displayName.toLowerCase().includes(lower))
    )
    .slice(0, 12);
});

function handleDirectAdd() {
  const clean = normalizeUserId(directIdInput.value);
  if (clean.length < 3) return;
  emit('open-direct-id', clean);
  directIdInput.value = '';
  quickAddMode.value = false;
}

function getPreview(conv: ConversationSummary): string {
  if (!conv.isSaved) {
    if (conv.relationStatus === 'pending_in') return t.value.newRequestPreview;
    if (conv.relationStatus === 'pending_out') return t.value.sentRequestPreview;
    if (conv.relationStatus === 'blocked_by_me' || conv.relationStatus === 'blocked_by_peer') {
      return t.value.blockedPreview;
    }
  }
  if (props.typingMap[conv.peerId]) return t.value.typing;
  if (!conv.lastMessage) {
    return conv.isSaved ? t.value.savedSub : `@${conv.peerId}`;
  }
  if (conv.lastMessage.kind === 'voice') return `🎤 ${t.value.voiceNote}`;
  if (conv.lastMessage.kind === 'image') return `📷 ${t.value.photoNote}`;
  if (conv.lastMessage.kind === 'video') return conv.lastMessage.text || (props.lang === 'fa' ? '🎬 ویدیو' : '🎬 Video');
  if (conv.lastMessage.kind === 'file') return conv.lastMessage.fileName ? `📎 ${conv.lastMessage.fileName}` : (props.lang === 'fa' ? '📎 فایل' : '📎 File');
  if (conv.lastMessage.kind === 'location') return props.lang === 'fa' ? '📍 موقعیت مکانی' : '📍 Location';
  if (conv.lastMessage.kind === 'game') return props.lang === 'fa' ? '🎮 بازی دوز' : '🎮 Tic-Tac-Toe';
  return conv.lastMessage.text;
}
</script>

<template>
  <div class="flex flex-col h-full min-h-0">
    <!-- Search & New Chat Bar -->
    <div class="shrink-0 p-3 border-b border-slate-200/80 dark:border-slate-800/80 space-y-2">
      <!-- Direct Install Web App Button (dismissible on mobile) -->
      <div
        v-if="showInstallBtn"
        class="flex items-center gap-1.5 p-1.5 rounded-xl accent-soft-bg border border-amber-500/25"
      >
        <button
          type="button"
          @click="emit('install-app')"
          class="flex-1 min-h-[38px] px-3 rounded-lg accent-bg text-xs font-extrabold flex items-center justify-center gap-2 hover:opacity-95 active:scale-[0.99] transition"
        >
          <Smartphone class="w-4 h-4 shrink-0" />
          <span class="truncate">
            {{
              canDirectInstall
                ? (lang === 'fa' ? 'نصب مستقیم وب‌اپ' : 'Install App Directly')
                : (lang === 'fa' ? 'نصب وب‌اپ' : 'Install Web App')
            }}
          </span>
        </button>
        <button
          type="button"
          @click="emit('hide-install')"
          class="min-w-[38px] min-h-[38px] rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-black/10 dark:hover:bg-white/10 transition shrink-0"
          :aria-label="lang === 'fa' ? 'مخفی کردن دکمه نصب' : 'Hide install button'"
          :title="lang === 'fa' ? 'مخفی کردن' : 'Hide'"
        >
          <X class="w-4 h-4" />
        </button>
      </div>

      <div class="flex items-center gap-2">
        <div class="relative flex-1 min-w-0">
          <Search class="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
          <input
            v-model="searchQuery"
            type="text"
            :placeholder="t.searchPlaceholder"
            class="w-full min-h-[42px] ps-10 pe-3 rounded-xl bg-slate-100 dark:bg-[#0B0F17] text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/40"
          />
        </div>
        <button
          type="button"
          @click="quickAddMode = !quickAddMode"
          class="min-w-[42px] min-h-[42px] rounded-xl accent-bg flex items-center justify-center shrink-0 hover:opacity-90 transition"
          :aria-label="t.startChatBtn"
        >
          <Plus class="w-5 h-5" />
        </button>
      </div>

      <!-- Direct @id quick open -->
      <form v-if="quickAddMode" @submit.prevent="handleDirectAdd" class="flex items-center gap-2 pt-1">
        <input
          v-model="directIdInput"
          type="text"
          dir="ltr"
          :placeholder="t.addByIdPh"
          class="flex-1 min-w-0 min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 text-xs font-latin focus:outline-none"
        />
        <button
          type="submit"
          class="shrink-0 min-h-[40px] px-3 rounded-xl accent-soft-bg accent-text text-xs font-bold whitespace-nowrap"
        >
          {{ t.startChatBtn }}
        </button>
      </form>
    </div>

    <!-- Conversation Rows -->
    <div class="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/60 pb-4">
      <button
        v-for="conv in filteredConversations"
        :key="conv.peerId"
        type="button"
        @click="emit('select-peer', conv.peerId)"
        class="w-full flex items-center gap-3 px-3.5 py-3 text-start transition min-h-[68px]"
        :class="
          activePeerId === conv.peerId
            ? 'accent-soft-bg'
            : 'hover:bg-slate-100/70 dark:hover:bg-white/[0.03]'
        "
      >
        <AvatarBadge
          :name="conv.peerName"
          :avatar="conv.peerAvatar"
          :is-saved="conv.isSaved"
          :show-presence="!conv.isSaved && conv.relationStatus === 'accepted'"
          :online="!!presenceMap[conv.peerId]?.online"
        />
        <div class="flex-1 min-w-0">
          <div class="flex items-center justify-between gap-2">
            <p class="text-sm font-bold truncate flex items-center gap-1.5">
              <span class="truncate">{{ conv.peerName }}</span>
              <VerifiedBadge v-if="!conv.isSaved" :badge="badges?.[conv.peerId]" size="xs" />
              <span
                v-if="!conv.isSaved && conv.relationStatus === 'pending_in'"
                class="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-400 shrink-0 inline-flex items-center gap-1"
              >
                <UserPlus class="w-3 h-3" />
                <span>{{ lang === 'fa' ? 'درخواست' : 'Request' }}</span>
              </span>
              <span
                v-else-if="!conv.isSaved && conv.relationStatus === 'pending_out'"
                class="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-slate-200/80 dark:bg-slate-800 text-slate-500 shrink-0 inline-flex items-center gap-1"
              >
                <Clock class="w-3 h-3" />
                <span>{{ t.requestSentBadge }}</span>
              </span>
              <span
                v-else-if="!conv.isSaved && (conv.relationStatus === 'blocked_by_me' || conv.relationStatus === 'blocked_by_peer')"
                class="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-rose-500/10 text-rose-500 shrink-0 inline-flex items-center gap-1"
              >
                <Ban class="w-3 h-3" />
              </span>
            </p>
            <span class="flex items-center gap-1 shrink-0">
              <Pin v-if="conv.isPinned" class="w-3.5 h-3.5 accent-text" />
              <span v-if="conv.lastMessage" class="text-[11px] text-slate-400 font-mono-num">
              {{ formatClockTime(conv.lastMessage.timestamp, lang) }}</span>
            </span>
          </div>
          <div class="flex items-center justify-between gap-2 mt-0.5">
            <p
              class="text-xs truncate"
              :class="
                typingMap[conv.peerId] || conv.relationStatus === 'pending_in'
                  ? 'accent-text font-semibold'
                  : 'text-slate-500 dark:text-slate-400'
              "
            >
              {{ getPreview(conv) }}
            </p>
            <span
              v-if="conv.unreadCount > 0"
              class="min-w-[20px] h-5 px-1.5 rounded-full accent-bg text-[11px] font-bold flex items-center justify-center font-mono-num shrink-0"
            >
              {{ conv.unreadCount }}
            </span>
          </div>
        </div>
      </button>

      <!-- Search-only matches (>= 2 chars) -->
      <template v-if="matchingDirectoryUsers.length > 0">
        <div class="px-3.5 py-2 text-[11px] font-bold text-slate-400 bg-slate-50 dark:bg-[#0B0F17]/60">
          {{ t.searchUserTitle }}
        </div>
        <button
          v-for="user in matchingDirectoryUsers"
          :key="user.id"
          type="button"
          @click="emit('select-peer', user.id)"
          class="w-full flex items-center gap-3 px-3.5 py-3 text-start hover:bg-slate-100/70 dark:hover:bg-white/[0.03] transition min-h-[64px]"
        >
          <AvatarBadge :name="user.displayName" :avatar="user.avatarDataUrl" />
          <div class="flex-1 min-w-0">
            <p class="text-sm font-bold truncate flex items-center gap-1"><span class="truncate">{{ user.displayName }}</span><VerifiedBadge :badge="badges?.[user.id]" size="xs" /></p>
            <p class="text-xs text-slate-500 font-latin truncate" dir="ltr">@{{ user.id }}</p>
          </div>
          <MessageSquarePlus class="w-4 h-4 accent-text shrink-0" />
        </button>
      </template>

      <div v-if="filteredConversations.length === 0 && matchingDirectoryUsers.length === 0" class="p-8 text-center">
        <p class="text-sm font-semibold text-slate-600 dark:text-slate-300">{{ t.emptyChats }}</p>
        <p class="text-xs text-slate-400 mt-1.5 leading-relaxed">{{ t.emptyChatsHint }}</p>
      </div>
    </div>
  </div>
</template>
