<script setup lang="ts">
import { computed, ref } from 'vue';
import { MessageCircle, Phone, Search, UserPlus } from 'lucide-vue-next';
import AvatarBadge from './AvatarBadge.vue';
import { normalizeUserId } from '../services/crypto';
import { COPY } from '../services/i18n';
import type { AppLang, PresenceInfo, UserProfile } from '../types/chat';

const props = defineProps<{
  lang: AppLang;
  currentUser: UserProfile;
  directory: Record<string, UserProfile>;
  presenceMap: Record<string, PresenceInfo>;
}>();

const emit = defineEmits<{
  (e: 'chat-peer', peerId: string): void;
  (e: 'call-peer', peerId: string): void;
}>();

const t = computed(() => COPY[props.lang]);
const filterQuery = ref('');
const directId = ref('');

const usersList = computed(() => {
  const q = filterQuery.value.trim().toLowerCase();
  return Object.values(props.directory)
    .filter((u) => u.id !== props.currentUser.id)
    .filter((u) => !q || u.displayName.toLowerCase().includes(q) || u.id.includes(normalizeUserId(q)))
    .sort((a, b) => {
      const aOn = props.presenceMap[a.id]?.online ? 1 : 0;
      const bOn = props.presenceMap[b.id]?.online ? 1 : 0;
      if (aOn !== bOn) return bOn - aOn;
      return b.updatedAt - a.updatedAt;
    });
});

function openDirectId() {
  const clean = normalizeUserId(directId.value);
  if (clean.length < 3) return;
  emit('chat-peer', clean);
  directId.value = '';
}
</script>

<template>
  <div class="h-full overflow-y-auto p-4 sm:p-6 max-w-4xl mx-auto space-y-5">
    <!-- Direct @ID Connect -->
    <section class="rounded-3xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 p-4 sm:p-5">
      <h2 class="text-sm font-bold flex items-center gap-2">
        <UserPlus class="w-4 h-4 accent-text" />
        <span>{{ t.addByIdTitle }}</span>
      </h2>
      <form @submit.prevent="openDirectId" class="mt-3 flex flex-col sm:flex-row gap-2.5">
        <input
          v-model="directId"
          type="text"
          dir="ltr"
          :placeholder="t.addByIdPh"
          class="flex-1 min-h-[46px] px-4 rounded-xl bg-slate-100 dark:bg-[#0B0F17] text-sm font-latin focus:outline-none focus:ring-2 focus:ring-amber-500/40"
        />
        <button
          type="submit"
          class="min-h-[46px] px-5 rounded-xl accent-bg font-bold text-sm whitespace-nowrap hover:opacity-95"
        >
          {{ t.startChatBtn }}
        </button>
      </form>
    </section>

    <!-- Network Directory -->
    <section class="rounded-3xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 overflow-hidden">
      <div class="p-4 sm:px-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 class="text-sm font-bold">{{ t.peopleTitle }}</h2>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{{ t.peopleSub }}</p>
        </div>
        <div class="relative sm:w-64">
          <Search class="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3.5" />
          <input
            v-model="filterQuery"
            type="text"
            :placeholder="t.searchPlaceholder"
            class="w-full min-h-[40px] ps-9 pe-3 rounded-xl bg-slate-100 dark:bg-[#0B0F17] text-xs focus:outline-none"
          />
        </div>
      </div>

      <div v-if="usersList.length === 0" class="p-10 text-center text-xs text-slate-500">
        {{
          lang === 'fa'
            ? 'هم‌اکنون کاربر دیگری در شبکه همگام‌سازی نشده یا آیدی را در بالا وارد کنید. می‌توانید برنامه را روی دو گوشی یا دو تب باز کرده و با هم چت و تماس واقعی بگیرید.'
            : 'No other peers synced yet. Enter an @id above, or open Zahra Princess on a second phone/tab to test live messaging & WebRTC voice.'
        }}
      </div>

      <div v-else class="divide-y divide-slate-100 dark:divide-slate-800/70">
        <div
          v-for="user in usersList"
          :key="user.id"
          class="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 min-h-[72px]"
        >
          <div class="flex items-center gap-3 min-w-0">
            <AvatarBadge
              :name="user.displayName"
              :avatar="user.avatarDataUrl"
              :show-presence="true"
              :online="!!presenceMap[user.id]?.online"
            />
            <div class="min-w-0">
              <p class="text-sm font-bold truncate">{{ user.displayName }}</p>
              <p class="text-xs text-slate-500 dark:text-slate-400 truncate">
                <span dir="ltr" class="font-latin">@{{ user.id }}</span>
                <span class="mx-1">·</span>
                <span>{{ user.bio }}</span>
              </p>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <button
              type="button"
              @click="emit('chat-peer', user.id)"
              class="min-w-[44px] min-h-[44px] rounded-xl bg-slate-100 dark:bg-[#0B0F17] hover:bg-slate-200 dark:hover:bg-white/10 flex items-center justify-center"
              aria-label="Message"
            >
              <MessageCircle class="w-4 h-4" />
            </button>
            <button
              type="button"
              @click="emit('call-peer', user.id)"
              class="min-w-[44px] min-h-[44px] rounded-xl accent-soft-bg accent-text hover:opacity-90 flex items-center justify-center"
              :aria-label="t.voiceCall"
            >
              <Phone class="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
