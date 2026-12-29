<script setup lang="ts">
import { computed, ref } from 'vue';
import { Search, Plus, MessageSquarePlus, Globe } from 'lucide-vue-next';
import AvatarBadge from './AvatarBadge.vue';
import { formatClockTime, normalizeUserId } from '../services/crypto';
import { COPY } from '../services/i18n';
import { PUBLIC_ROOM_ID, type AppLang, type ChatMessage, type PresenceInfo, type UserProfile } from '../types/chat';

export interface ConversationSummary {
  peerId: string;
  peerName: string;
  peerAvatar: string;
  lastMessage?: ChatMessage;
  unreadCount: number;
  isSaved: boolean;
  isPublic?: boolean;
}

const props = defineProps<{
  lang: AppLang;
  currentUser: UserProfile;
  conversations: ConversationSummary[];
  activePeerId: string | null;
  presenceMap: Record<string, PresenceInfo>;
  typingMap: Record<string, boolean>;
  directory: Record<string, UserProfile>;
  publicTypingLabel?: string;
}>();

const emit = defineEmits<{
  (e: 'select-peer', peerId: string): void;
  (e: 'open-direct-id', peerId: string): void;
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
  const q = normalizeUserId(searchQuery.value);
  if (!q) return [];
  const existing = new Set(props.conversations.map((c) => c.peerId));
  return Object.values(props.directory).filter(
    (u) =>
      u.id !== props.currentUser.id &&
      u.id !== PUBLIC_ROOM_ID &&
      !existing.has(u.id) &&
      (u.id.includes(q) || u.displayName.toLowerCase().includes(searchQuery.value.trim().toLowerCase()))
  );
});

function handleDirectAdd() {
  const clean = normalizeUserId(directIdInput.value);
  if (clean.length < 3) return;
  emit('open-direct-id', clean);
  directIdInput.value = '';
  quickAddMode.value = false;
}

function getPreview(conv: ConversationSummary): string {
  if (conv.isPublic && props.publicTypingLabel) return props.publicTypingLabel;
  if (props.typingMap[conv.peerId]) return t.value.typing;
  if (!conv.lastMessage) {
    if (conv.isPublic) return t.value.publicRoomSub;
    return conv.isSaved ? t.value.savedSub : `@${conv.peerId}`;
  }
  const prefix =
    conv.isPublic && conv.lastMessage.senderName ? `${conv.lastMessage.senderName}: ` : '';
  if (conv.lastMessage.kind === 'voice') return `${prefix}🎤 ${t.value.voiceNote}`;
  if (conv.lastMessage.kind === 'image') return `${prefix}📷 ${t.value.photoNote}`;
  return `${prefix}${conv.lastMessage.text}`;
}
</script>

<template>
  <div class="flex flex-col h-full">
    <!-- Search & New Chat Bar -->
    <div class="p-3 border-b border-slate-200/80 dark:border-slate-800/80 space-y-2">
      <div class="flex items-center gap-2">
        <div class="relative flex-1">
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
          class="flex-1 min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 text-xs font-latin focus:outline-none"
        />
        <button
          type="submit"
          class="min-h-[40px] px-3 rounded-xl accent-soft-bg accent-text text-xs font-bold whitespace-nowrap"
        >
          {{ t.startChatBtn }}
        </button>
      </form>
    </div>

    <!-- Conversation Rows -->
    <div class="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/60">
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
        <div
          v-if="conv.isPublic"
          class="w-11 h-11 rounded-full shrink-0 accent-bg flex items-center justify-center shadow-sm ring-1 ring-black/10 dark:ring-white/15"
        >
          <Globe class="w-5 h-5" />
        </div>
        <AvatarBadge
          v-else
          :name="conv.peerName"
          :avatar="conv.peerAvatar"
          :is-saved="conv.isSaved"
          :show-presence="!conv.isSaved"
          :online="!!presenceMap[conv.peerId]?.online"
        />
        <div class="flex-1 min-w-0">
          <div class="flex items-center justify-between gap-2">
            <p class="text-sm font-bold truncate flex items-center gap-1.5">
              <span class="truncate">{{ conv.peerName }}</span>
              <span
                v-if="conv.isPublic"
                class="text-[10px] font-bold px-1.5 py-0.5 rounded-md accent-soft-bg accent-text shrink-0"
              >
                {{ lang === 'fa' ? 'عمومی' : 'Global' }}
              </span>
            </p>
            <span v-if="conv.lastMessage" class="text-[11px] text-slate-400 font-mono-num shrink-0">
              {{ formatClockTime(conv.lastMessage.timestamp, lang) }}
            </span>
          </div>
          <div class="flex items-center justify-between gap-2 mt-0.5">
            <p
              class="text-xs truncate"
              :class="
                typingMap[conv.peerId] || (conv.isPublic && publicTypingLabel)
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

      <!-- Global Directory search hits -->
      <template v-if="matchingDirectoryUsers.length > 0">
        <div class="px-3.5 py-2 text-[11px] font-bold text-slate-400 bg-slate-50 dark:bg-[#0B0F17]/60">
          {{ t.peopleTitle }}
        </div>
        <button
          v-for="user in matchingDirectoryUsers"
          :key="user.id"
          type="button"
          @click="emit('select-peer', user.id)"
          class="w-full flex items-center gap-3 px-3.5 py-3 text-start hover:bg-slate-100/70 dark:hover:bg-white/[0.03] transition min-h-[64px]"
        >
          <AvatarBadge
            :name="user.displayName"
            :avatar="user.avatarDataUrl"
            :show-presence="true"
            :online="!!presenceMap[user.id]?.online"
          />
          <div class="flex-1 min-w-0">
            <p class="text-sm font-bold truncate">{{ user.displayName }}</p>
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
