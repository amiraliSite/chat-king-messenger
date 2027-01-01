<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  Ban,
  Check,
  Clock,
  MessageCircle,
  Phone,
  Search,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-vue-next';
import AvatarBadge from './AvatarBadge.vue';
import VerifiedBadge from './VerifiedBadge.vue';
import { normalizeUserId } from '../services/crypto';
import { COPY } from '../services/i18n';
import type {
  AdminBadgeType,
  AppLang,
  PresenceInfo,
  RelationRecord,
  RelationStatus,
  UserProfile,
} from '../types/chat';

const props = defineProps<{
  lang: AppLang;
  currentUser: UserProfile;
  directory: Record<string, UserProfile>;
  presenceMap: Record<string, PresenceInfo>;
  relationsMap: Record<string, RelationRecord>;
  badges?: Record<string, AdminBadgeType>;
  excludedIds?: string[];
}>();

const emit = defineEmits<{
  (e: 'chat-peer', peerId: string): void;
  (e: 'call-peer', peerId: string): void;
  (e: 'send-request', peerId: string): void;
  (e: 'accept-request', peerId: string): void;
  (e: 'reject-block', peerId: string): void;
  (e: 'unblock', peerId: string): void;
  (e: 'refresh-directory'): void;
}>();

const t = computed(() => COPY[props.lang]);
const searchQuery = ref('');
const submittedIdNotice = ref('');

function getStatus(peerId: string): RelationStatus {
  return props.relationsMap[peerId]?.status || 'none';
}

function getDisplayName(peerId: string): string {
  return (
    props.directory[peerId]?.displayName ||
    props.relationsMap[peerId]?.peerName ||
    `@${peerId}`
  );
}

function getAvatar(peerId: string): string {
  return props.directory[peerId]?.avatarDataUrl || '';
}

function cleanSearchText(raw: string): string {
  return raw
    .replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .trim()
    .toLowerCase();
}

const cleanSearchId = computed(() =>
  normalizeUserId(searchQuery.value.replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, ''))
);

const canSendDirectById = computed(() => {
  const clean = cleanSearchId.value;
  if (clean.length < 3 || clean === props.currentUser.id) return false;
  return /^[a-z0-9_.-]{3,32}$/.test(clean) && !props.directory[clean];
});

const searchResults = computed(() => {
  const raw = cleanSearchText(searchQuery.value);
  if (raw.length < 2) return [];
  const cleanId = cleanSearchId.value;
  return Object.values(props.directory)
    .filter((u) => u.id !== props.currentUser.id)
    .filter(
      (u) =>
        cleanSearchText(u.displayName || '').includes(raw) ||
        (cleanId.length >= 2 && u.id.toLowerCase().includes(cleanId))
    )
    .slice(0, 20);
});

const incomingRequests = computed(() =>
  Object.values(props.relationsMap)
    .filter((r) => r.status === 'pending_in' && r.peerId !== props.currentUser.id)
    .sort((a, b) => b.updatedAt - a.updatedAt)
);

const outgoingRequests = computed(() =>
  Object.values(props.relationsMap)
    .filter((r) => r.status === 'pending_out' && r.peerId !== props.currentUser.id)
    .sort((a, b) => b.updatedAt - a.updatedAt)
);

const acceptedContacts = computed(() =>
  Object.values(props.relationsMap)
    .filter((r) => r.status === 'accepted' && r.peerId !== props.currentUser.id)
    .sort((a, b) => {
      const aOn = props.presenceMap[a.peerId]?.online ? 1 : 0;
      const bOn = props.presenceMap[b.peerId]?.online ? 1 : 0;
      if (aOn !== bOn) return bOn - aOn;
      return b.updatedAt - a.updatedAt;
    })
);

const blockedUsers = computed(() =>
  Object.values(props.relationsMap)
    .filter((r) => r.status === 'blocked_by_me' && r.peerId !== props.currentUser.id)
    .sort((a, b) => b.updatedAt - a.updatedAt)
);

function submitSearch() {
  const clean = cleanSearchId.value;
  submittedIdNotice.value = '';
  emit('refresh-directory');
  if (clean.length < 3 || clean === props.currentUser.id) return;
  const exact = props.directory[clean];
  if (exact) {
    return;
  }
  // If typed a full valid @id (including . and -) not yet cached in directory, allow opening/requesting it directly
  if (/^[a-z0-9_.-]{3,32}$/.test(clean)) {
    emit('chat-peer', clean);
    searchQuery.value = '';
  } else {
    submittedIdNotice.value = t.value.contactsNoMatch;
  }
}
</script>

<template>
  <div class="h-full overflow-y-auto overflow-x-hidden px-3 py-4 sm:p-6 pb-8">
    <div class="w-full max-w-3xl mx-auto space-y-4">
      <!-- Search-Only User Finder -->
      <section class="rounded-3xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3">
        <div>
          <h2 class="text-sm sm:text-base font-extrabold flex items-center gap-2">
            <Search class="w-4 h-4 accent-text shrink-0" />
            <span>{{ t.searchUserTitle }}</span>
          </h2>
          <p class="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
            {{ t.peopleSub }}
          </p>
        </div>

        <form @submit.prevent="submitSearch" class="flex flex-col sm:flex-row gap-2">
          <div class="relative flex-1 min-w-0">
            <Search class="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
            <input
              v-model="searchQuery"
              type="text"
              :placeholder="t.searchPlaceholder"
              class="w-full min-h-[44px] ps-10 pe-9 rounded-xl bg-slate-100 dark:bg-[#0B0F17] text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/40"
            />
            <button
              v-if="searchQuery"
              type="button"
              @click="searchQuery = ''; submittedIdNotice = ''"
              class="absolute top-1/2 -translate-y-1/2 end-2.5 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-white"
              aria-label="Clear search"
            >
              <X class="w-4 h-4" />
            </button>
          </div>
          <button
            type="submit"
            class="min-h-[44px] px-5 rounded-xl accent-bg font-bold text-xs sm:text-sm whitespace-nowrap hover:opacity-95 shrink-0"
          >
            {{ t.searchUserBtn }}
          </button>
        </form>

        <!-- Search Prompt when query is empty/too short -->
        <p
          v-if="searchQuery.trim().length < 2"
          class="text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-[#0B0F17]/60 rounded-2xl px-3.5 py-3 leading-relaxed"
        >
          {{ t.contactsSearchPrompt }}
        </p>

        <!-- Search Results (ONLY shown after typing >= 2 chars) -->
        <div v-else class="space-y-2 pt-1">
          <div v-if="searchResults.length === 0" class="rounded-2xl bg-slate-50 dark:bg-[#0B0F17]/70 border border-slate-200/70 dark:border-slate-800 p-3.5 text-center space-y-2.5">
            <p class="text-xs text-slate-500 dark:text-slate-400">
              {{ submittedIdNotice || t.contactsNoMatch }}
            </p>
            <div class="flex flex-wrap items-center justify-center gap-2">
              <button
                v-if="canSendDirectById"
                type="button"
                @click="emit('send-request', cleanSearchId); searchQuery = ''"
                class="min-h-[38px] px-4 rounded-xl accent-bg text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-95"
              >
                <UserPlus class="w-3.5 h-3.5" />
                <span>{{ lang === 'fa' ? `ارسال درخواست به @${cleanSearchId}` : `Send request to @${cleanSearchId}` }}</span>
              </button>
              <button
                type="button"
                @click="emit('refresh-directory')"
                class="min-h-[38px] px-3.5 rounded-xl bg-slate-200 dark:bg-slate-800 text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-90"
              >
                <Search class="w-3.5 h-3.5" />
                <span>{{ lang === 'fa' ? 'بروزرسانی لیست' : 'Refresh directory' }}</span>
              </button>
            </div>
          </div>

          <div
            v-for="user in searchResults"
            :key="user.id"
            class="rounded-2xl bg-slate-50 dark:bg-[#0B0F17]/80 border border-slate-200/70 dark:border-slate-800 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div class="flex items-center gap-3 min-w-0">
              <AvatarBadge
                :name="user.displayName"
                :avatar="user.avatarDataUrl"
                :show-presence="getStatus(user.id) === 'accepted'"
                :online="!!presenceMap[user.id]?.online"
              />
              <div class="min-w-0">
                <p class="text-sm font-bold truncate flex items-center gap-1"><span class="truncate">{{ user.displayName }}</span><VerifiedBadge :badge="badges?.[user.id]" size="xs" /></p>
                <p class="text-xs text-slate-500 dark:text-slate-400 font-latin truncate" dir="ltr">
                  @{{ user.id }}
                </p>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-2 sm:shrink-0">
              <template v-if="getStatus(user.id) === 'accepted'">
                <button
                  type="button"
                  @click="emit('chat-peer', user.id)"
                  class="flex-1 sm:flex-none min-h-[40px] px-3.5 rounded-xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-700 text-xs font-bold flex items-center justify-center gap-1.5"
                >
                  <MessageCircle class="w-4 h-4" />
                  <span>{{ t.tabChats }}</span>
                </button>
                <button
                  type="button"
                  @click="emit('call-peer', user.id)"
                  class="min-w-[40px] min-h-[40px] px-3 rounded-xl accent-soft-bg accent-text text-xs font-bold flex items-center justify-center"
                  :aria-label="t.voiceCall"
                >
                  <Phone class="w-4 h-4" />
                </button>
              </template>

              <template v-else-if="getStatus(user.id) === 'pending_out'">
                <span class="min-h-[38px] px-3 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 text-xs font-bold inline-flex items-center gap-1.5">
                  <Clock class="w-3.5 h-3.5" />
                  <span>{{ t.requestSentBadge }}</span>
                </span>
              </template>

              <template v-else-if="getStatus(user.id) === 'pending_in'">
                <button
                  type="button"
                  @click="emit('accept-request', user.id)"
                  class="flex-1 sm:flex-none min-h-[40px] px-3.5 rounded-xl bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                >
                  <Check class="w-4 h-4" />
                  <span>{{ t.acceptRequestBtn }}</span>
                </button>
                <button
                  type="button"
                  @click="emit('reject-block', user.id)"
                  class="flex-1 sm:flex-none min-h-[40px] px-3.5 rounded-xl bg-rose-500/10 text-rose-500 text-xs font-bold flex items-center justify-center gap-1.5"
                >
                  <Ban class="w-3.5 h-3.5" />
                  <span>{{ t.rejectBlockBtn }}</span>
                </button>
              </template>

              <template v-else-if="getStatus(user.id) === 'blocked_by_me'">
                <button
                  type="button"
                  @click="emit('unblock', user.id)"
                  class="flex-1 sm:flex-none min-h-[40px] px-3.5 rounded-xl bg-slate-200 dark:bg-slate-800 text-xs font-bold flex items-center justify-center gap-1.5"
                >
                  <ShieldCheck class="w-4 h-4" />
                  <span>{{ t.unblockBtn }}</span>
                </button>
              </template>

              <template v-else-if="getStatus(user.id) === 'blocked_by_peer'">
                <span class="min-h-[38px] px-3 rounded-xl bg-rose-500/10 text-rose-500 text-xs font-bold inline-flex items-center gap-1.5">
                  <Ban class="w-3.5 h-3.5" />
                  <span>{{ t.blockedPreview }}</span>
                </span>
              </template>

              <button
                v-else
                type="button"
                @click="emit('send-request', user.id)"
                class="w-full sm:w-auto min-h-[40px] px-4 rounded-xl accent-bg text-xs font-bold flex items-center justify-center gap-1.5 hover:opacity-95"
              >
                <UserPlus class="w-4 h-4" />
                <span>{{ t.sendRequestBtn }}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- Incoming Pending Requests -->
      <section
        v-if="incomingRequests.length > 0"
        class="rounded-3xl bg-white dark:bg-[#131A26] border border-amber-500/30 p-4 sm:p-5 space-y-3"
      >
        <h2 class="text-sm font-extrabold flex items-center justify-between gap-2">
          <span class="flex items-center gap-2">
            <UserPlus class="w-4 h-4 accent-text" />
            <span>{{ t.incomingRequestsTitle }}</span>
          </span>
          <span class="min-w-[22px] h-5 px-1.5 rounded-full accent-bg text-[11px] font-bold flex items-center justify-center font-mono-num">
            {{ incomingRequests.length }}
          </span>
        </h2>

        <div class="space-y-2.5">
          <div
            v-for="req in incomingRequests"
            :key="req.peerId"
            class="rounded-2xl bg-slate-50 dark:bg-[#0B0F17]/80 border border-slate-200/70 dark:border-slate-800 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div class="flex items-center gap-3 min-w-0">
              <AvatarBadge :name="getDisplayName(req.peerId)" :avatar="getAvatar(req.peerId)" />
              <div class="min-w-0">
                <p class="text-sm font-bold truncate">{{ getDisplayName(req.peerId) }}</p>
                <p class="text-xs text-slate-500 dark:text-slate-400 font-latin truncate" dir="ltr">
                  @{{ req.peerId }}
                </p>
              </div>
            </div>
            <div class="grid grid-cols-2 sm:flex items-center gap-2 shrink-0">
              <button
                type="button"
                @click="emit('accept-request', req.peerId)"
                class="min-h-[42px] px-3.5 rounded-xl bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 hover:opacity-95"
              >
                <Check class="w-4 h-4" />
                <span>{{ t.acceptRequestBtn }}</span>
              </button>
              <button
                type="button"
                @click="emit('reject-block', req.peerId)"
                class="min-h-[42px] px-3.5 rounded-xl bg-rose-500/10 text-rose-500 text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-rose-500/20"
              >
                <Ban class="w-3.5 h-3.5" />
                <span>{{ t.rejectBlockBtn }}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- Outgoing Pending Requests -->
      <section
        v-if="outgoingRequests.length > 0"
        class="rounded-3xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3"
      >
        <h2 class="text-sm font-bold flex items-center gap-2">
          <Clock class="w-4 h-4 text-amber-500" />
          <span>{{ t.outgoingRequestsTitle }}</span>
        </h2>
        <div class="divide-y divide-slate-100 dark:divide-slate-800/70">
          <div
            v-for="req in outgoingRequests"
            :key="req.peerId"
            class="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
          >
            <div class="flex items-center gap-3 min-w-0">
              <AvatarBadge :name="getDisplayName(req.peerId)" :avatar="getAvatar(req.peerId)" />
              <div class="min-w-0">
                <p class="text-sm font-bold truncate">{{ getDisplayName(req.peerId) }}</p>
                <p class="text-xs text-slate-500 font-latin truncate" dir="ltr">@{{ req.peerId }}</p>
              </div>
            </div>
            <span class="px-2.5 py-1 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 text-[11px] font-bold shrink-0">
              {{ t.requestSentBadge }}
            </span>
          </div>
        </div>
      </section>

      <!-- Accepted Contacts ONLY -->
      <section
        v-if="acceptedContacts.length > 0"
        class="rounded-3xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 overflow-hidden"
      >
        <div class="px-4 py-3.5 sm:px-5 border-b border-slate-200 dark:border-slate-800">
          <h2 class="text-sm font-bold">{{ t.acceptedContactsTitle }}</h2>
        </div>
        <div class="divide-y divide-slate-100 dark:divide-slate-800/70">
          <div
            v-for="rel in acceptedContacts"
            :key="rel.peerId"
            class="flex items-center justify-between gap-3 px-4 sm:px-5 py-3 min-h-[68px]"
          >
            <div class="flex items-center gap-3 min-w-0">
              <AvatarBadge
                :name="getDisplayName(rel.peerId)"
                :avatar="getAvatar(rel.peerId)"
                :show-presence="true"
                :online="!!presenceMap[rel.peerId]?.online"
              />
              <div class="min-w-0">
                <p class="text-sm font-bold truncate">{{ getDisplayName(rel.peerId) }}</p>
                <p class="text-xs text-slate-500 dark:text-slate-400 truncate">
                  <span dir="ltr" class="font-latin">@{{ rel.peerId }}</span>
                  <span class="mx-1">·</span>
                  <span>{{ presenceMap[rel.peerId]?.online ? t.online : t.offline }}</span>
                </p>
              </div>
            </div>

            <div class="flex items-center gap-2 shrink-0">
              <button
                type="button"
                @click="emit('chat-peer', rel.peerId)"
                class="min-w-[42px] min-h-[42px] rounded-xl bg-slate-100 dark:bg-[#0B0F17] hover:bg-slate-200 dark:hover:bg-white/10 flex items-center justify-center"
                aria-label="Message"
              >
                <MessageCircle class="w-4 h-4" />
              </button>
              <button
                type="button"
                @click="emit('call-peer', rel.peerId)"
                class="min-w-[42px] min-h-[42px] rounded-xl accent-soft-bg accent-text hover:opacity-90 flex items-center justify-center"
                :aria-label="t.voiceCall"
              >
                <Phone class="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- Blocked Users -->
      <section
        v-if="blockedUsers.length > 0"
        class="rounded-3xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3"
      >
        <h2 class="text-sm font-bold flex items-center gap-2 text-rose-500">
          <Ban class="w-4 h-4" />
          <span>{{ t.blockedUsersTitle }}</span>
        </h2>
        <div class="divide-y divide-slate-100 dark:divide-slate-800/70">
          <div
            v-for="b in blockedUsers"
            :key="b.peerId"
            class="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
          >
            <div class="flex items-center gap-3 min-w-0">
              <AvatarBadge :name="getDisplayName(b.peerId)" :avatar="getAvatar(b.peerId)" size="sm" />
              <div class="min-w-0">
                <p class="text-sm font-bold truncate">{{ getDisplayName(b.peerId) }}</p>
                <p class="text-xs text-slate-500 font-latin truncate" dir="ltr">@{{ b.peerId }}</p>
              </div>
            </div>
            <button
              type="button"
              @click="emit('unblock', b.peerId)"
              class="min-h-[38px] px-3 rounded-xl bg-slate-100 dark:bg-[#0B0F17] text-xs font-bold shrink-0 hover:opacity-90"
            >
              {{ t.unblockBtn }}
            </button>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
