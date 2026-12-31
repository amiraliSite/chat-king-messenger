<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  Camera,
  Check,
  Globe,
  ImagePlus,
  KeyRound,
  LogOut,
  Moon,
  Palette,
  RefreshCw,
  Server,
  ShieldCheck,
  Smartphone,
  Sun,
  Trash2,
  Volume2,
} from 'lucide-vue-next';
import AvatarBadge from './AvatarBadge.vue';
import { compressImageFile, hashPassword } from '../services/crypto';
import { COPY } from '../services/i18n';
import type { AccentTheme, ConnectionState, UserProfile, UserSettings } from '../types/chat';

const props = defineProps<{
  profile: UserProfile;
  settings: UserSettings;
  connectionState: ConnectionState;
  connectedEndpoint: string;
  isInstalled: boolean;
  wallpaperUrl?: string;
}>();

const emit = defineEmits<{
  (e: 'update-profile', updated: UserProfile): void;
  (e: 'update-settings', updated: UserSettings): void;
  (e: 'install-app'): void;
  (e: 'logout'): void;
  (e: 'update-wallpaper', dataUrl: string): void;
}>();

const t = computed(() => COPY[props.settings.lang]);

const editName = ref(props.profile.displayName);
const editBio = ref(props.profile.bio);
const editAvatar = ref(props.profile.avatarDataUrl);
const newPassword = ref('');
const toastMsg = ref('');

const accents: Array<{ key: AccentTheme; color: string; labelFa: string; labelEn: string }> = [
  { key: 'gold', color: '#E5B84B', labelFa: 'طلای شاهانه', labelEn: 'Royal Gold' },
  { key: 'sapphire', color: '#3B82F6', labelFa: 'یاقوت کبود', labelEn: 'Sapphire' },
  { key: 'emerald', color: '#10B981', labelFa: 'زمرد زنده', labelEn: 'Emerald' },
  { key: 'ruby', color: '#F43F5E', labelFa: 'سرخ سلطنتی', labelEn: 'Crimson' },
];

function showToast(msg: string) {
  toastMsg.value = msg;
  setTimeout(() => {
    toastMsg.value = '';
  }, 2600);
}

async function onAvatarPick(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    editAvatar.value = await compressImageFile(file, 128, 0.62, true);
    saveProfile();
  } catch {
    // ignore
  }
  input.value = '';
}

function removeAvatar() {
  editAvatar.value = '';
  saveProfile();
}

function saveProfile() {
  if (!editName.value.trim()) return;
  emit('update-profile', {
    ...props.profile,
    displayName: editName.value.trim(),
    bio: editBio.value.trim(),
    avatarDataUrl: editAvatar.value,
    updatedAt: Date.now(),
  });
  showToast(t.value.savedToast);
}

async function updatePassword() {
  if (newPassword.value.length < 4) return;
  const passHash = await hashPassword(newPassword.value, props.profile.id);
  emit('update-profile', {
    ...props.profile,
    passwordHash: passHash,
    updatedAt: Date.now(),
  });
  newPassword.value = '';
  showToast(t.value.savedToast);
}

async function clearTemporaryCacheOnly() {
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      for (const key of keys) {
        await caches.delete(key);
      }
    }
    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      for (const reg of registrations) {
        await reg.unregister();
      }
    }
    window.location.reload();
  } catch {
    window.location.reload();
  }
}

async function onWallpaperPick(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    const compressed = await compressImageFile(file, 800, 0.65, false);
    emit('update-wallpaper', compressed);
    showToast(t.value.savedToast);
  } catch {
    // ignore
  }
  input.value = '';
}

function removeWallpaper() {
  emit('update-wallpaper', '');
  showToast(t.value.savedToast);
}

function patchSettings(partial: Partial<UserSettings>) {
  emit('update-settings', { ...props.settings, ...partial });
}
</script>

<template>
  <div class="h-full overflow-y-auto p-4 sm:p-6 max-w-3xl mx-auto space-y-5 pb-24 md:pb-8">
    <!-- Toast -->
    <div
      v-if="toastMsg"
      class="sticky top-2 z-20 rounded-2xl accent-bg px-4 py-2.5 text-xs font-bold shadow-lg flex items-center gap-2"
    >
      <Check class="w-4 h-4" />
      <span>{{ toastMsg }}</span>
    </div>

    <!-- Profile & Avatar Section -->
    <section class="rounded-3xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
      <h2 class="text-sm font-bold">{{ t.profileSection }}</h2>

      <div class="flex flex-wrap items-center gap-4">
        <AvatarBadge :name="editName || profile.displayName" :avatar="editAvatar" size="xl" />
        <div class="flex-1 min-w-[200px] space-y-2">
          <div class="text-xs font-latin text-slate-500 dark:text-slate-400" dir="ltr">@{{ profile.id }}</div>
          <div class="flex flex-wrap items-center gap-2">
            <label class="min-h-[40px] px-3.5 rounded-xl accent-soft-bg accent-text text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer hover:opacity-90">
              <Camera class="w-4 h-4" />
              <span>{{ t.pickAvatar }}</span>
              <input type="file" accept="image/*" class="hidden" @change="onAvatarPick" />
            </label>
            <button
              v-if="editAvatar"
              type="button"
              @click="removeAvatar"
              class="min-h-[40px] px-3 rounded-xl bg-rose-500/10 text-rose-500 text-xs font-bold inline-flex items-center gap-1"
            >
              <Trash2 class="w-3.5 h-3.5" />
              <span>{{ t.removeAvatar }}</span>
            </button>
          </div>
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label class="block text-xs font-semibold text-slate-500 mb-1">{{ t.displayName }}</label>
          <input
            v-model="editName"
            type="text"
            class="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-100 dark:bg-[#0B0F17] text-sm focus:outline-none"
          />
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-500 mb-1">{{ t.bioLabel }}</label>
          <input
            v-model="editBio"
            type="text"
            class="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-100 dark:bg-[#0B0F17] text-sm focus:outline-none"
          />
        </div>
      </div>

      <button
        type="button"
        @click="saveProfile"
        class="min-h-[44px] px-5 rounded-xl accent-bg text-xs font-bold hover:opacity-95"
      >
        {{ t.saveProfile }}
      </button>
    </section>

    <!-- Appearance & Language -->
    <section class="rounded-3xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
      <h2 class="text-sm font-bold flex items-center gap-2">
        <Palette class="w-4 h-4 accent-text" />
        <span>{{ t.appearanceSection }}</span>
      </h2>

      <!-- Light/Dark -->
      <div class="grid grid-cols-2 gap-2">
        <button
          type="button"
          @click="patchSettings({ theme: 'dark' })"
          class="min-h-[44px] rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition"
          :class="settings.theme === 'dark' ? 'accent-bg border-transparent' : 'border-slate-200 dark:border-slate-800'"
        >
          <Moon class="w-4 h-4" />
          <span>{{ t.darkMode }}</span>
        </button>
        <button
          type="button"
          @click="patchSettings({ theme: 'light' })"
          class="min-h-[44px] rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition"
          :class="settings.theme === 'light' ? 'accent-bg border-transparent' : 'border-slate-200 dark:border-slate-800'"
        >
          <Sun class="w-4 h-4" />
          <span>{{ t.lightMode }}</span>
        </button>
      </div>

      <!-- Accent Colors -->
      <div>
        <p class="text-xs font-semibold text-slate-500 mb-2">{{ t.accentLabel }}</p>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <button
            v-for="ac in accents"
            :key="ac.key"
            type="button"
            @click="patchSettings({ accent: ac.key })"
            class="min-h-[44px] px-3 rounded-xl border text-xs font-bold flex items-center gap-2 transition"
            :class="settings.accent === ac.key ? 'border-amber-400 bg-slate-100 dark:bg-white/5' : 'border-slate-200 dark:border-slate-800'"
          >
            <span class="w-3.5 h-3.5 rounded-full shrink-0" :style="{ backgroundColor: ac.color }" />
            <span class="truncate">{{ settings.lang === 'fa' ? ac.labelFa : ac.labelEn }}</span>
          </button>
        </div>
      </div>

      <!-- Chat Wallpaper (Anytime Background Photo) -->
      <div class="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
        <div class="flex items-center justify-between gap-2">
          <div>
            <p class="text-xs font-bold flex items-center gap-1.5">
              <ImagePlus class="w-4 h-4 accent-text" />
              <span>{{ t.wallpaperSection }}</span>
            </p>
            <p class="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{{ t.wallpaperHint }}</p>
          </div>
        </div>

        <div class="flex items-center gap-3">
          <div
            class="w-16 h-16 rounded-2xl border border-slate-200 dark:border-slate-700 overflow-hidden shrink-0 bg-slate-100 dark:bg-[#0B0F17] flex items-center justify-center bg-cover bg-center relative"
            :style="wallpaperUrl ? { backgroundImage: `url(${wallpaperUrl})` } : undefined"
          >
            <div
              v-if="wallpaperUrl"
              class="absolute inset-0"
              :style="{ backgroundColor: `rgba(8, 12, 20, ${(settings.wallpaperDim ?? 35) / 100})` }"
            />
            <ImagePlus v-else class="w-5 h-5 text-slate-400" />
          </div>

          <div class="flex flex-wrap gap-2">
            <label class="min-h-[40px] px-4 rounded-xl accent-soft-bg accent-text text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer hover:opacity-90">
              <ImagePlus class="w-4 h-4" />
              <span>{{ wallpaperUrl ? t.wallpaperChange : t.wallpaperPick }}</span>
              <input type="file" accept="image/*" class="hidden" @change="onWallpaperPick" />
            </label>
            <button
              v-if="wallpaperUrl"
              type="button"
              @click="removeWallpaper"
              class="min-h-[40px] px-3.5 rounded-xl bg-rose-500/10 text-rose-500 text-xs font-bold inline-flex items-center gap-1.5 hover:bg-rose-500/15"
            >
              <Trash2 class="w-4 h-4" />
              <span>{{ t.wallpaperRemove }}</span>
            </button>
          </div>
        </div>

        <div v-if="wallpaperUrl" class="space-y-1">
          <div class="flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>{{ t.wallpaperDim }}</span>
            <span class="font-mono-num">{{ settings.wallpaperDim ?? 35 }}%</span>
          </div>
          <input
            type="range"
            min="0"
            max="80"
            :value="settings.wallpaperDim ?? 35"
            @input="patchSettings({ wallpaperDim: Number(($event.target as HTMLInputElement).value) })"
            class="w-full accent-amber-500"
          />
        </div>
      </div>

      <!-- Language -->
      <div class="flex items-center justify-between gap-3 pt-1">
        <span class="text-xs font-semibold flex items-center gap-2">
          <Globe class="w-4 h-4 text-slate-400" />
          <span>{{ t.langLabel }}</span>
        </span>
        <div class="flex gap-1.5">
          <button
            type="button"
            @click="patchSettings({ lang: 'fa' })"
            class="min-h-[38px] px-3.5 rounded-xl text-xs font-bold"
            :class="settings.lang === 'fa' ? 'accent-bg' : 'bg-slate-100 dark:bg-[#0B0F17]'"
          >
            فارسی
          </button>
          <button
            type="button"
            @click="patchSettings({ lang: 'en' })"
            class="min-h-[38px] px-3.5 rounded-xl text-xs font-bold"
            :class="settings.lang === 'en' ? 'accent-bg' : 'bg-slate-100 dark:bg-[#0B0F17]'"
          >
            English
          </button>
        </div>
      </div>
    </section>

    <!-- Audio & Notifications -->
    <section class="rounded-3xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 p-5 space-y-3">
      <h2 class="text-sm font-bold flex items-center gap-2">
        <Volume2 class="w-4 h-4 accent-text" />
        <span>{{ t.audioSection }}</span>
      </h2>

      <label class="flex items-center justify-between min-h-[44px] cursor-pointer">
        <span class="text-xs font-semibold">{{ t.soundLabel }}</span>
        <input
          type="checkbox"
          :checked="settings.soundEnabled"
          @change="patchSettings({ soundEnabled: ($event.target as HTMLInputElement).checked })"
          class="w-5 h-5 accent-amber-500"
        />
      </label>

      <label class="flex items-center justify-between min-h-[44px] cursor-pointer">
        <span class="text-xs font-semibold">{{ t.vibrationLabel }}</span>
        <input
          type="checkbox"
          :checked="settings.vibrationEnabled"
          @change="patchSettings({ vibrationEnabled: ($event.target as HTMLInputElement).checked })"
          class="w-5 h-5 accent-amber-500"
        />
      </label>
    </section>

    <!-- Security / Password -->
    <section class="rounded-3xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 p-5 space-y-3">
      <h2 class="text-sm font-bold flex items-center gap-2">
        <KeyRound class="w-4 h-4 accent-text" />
        <span>{{ t.securitySection }}</span>
      </h2>
      <form @submit.prevent="updatePassword" class="flex flex-col sm:flex-row gap-2.5">
        <input
          v-model="newPassword"
          type="password"
          dir="ltr"
          :placeholder="t.newPassPh"
          class="flex-1 min-h-[44px] px-3.5 rounded-xl bg-slate-100 dark:bg-[#0B0F17] text-sm font-latin focus:outline-none"
        />
        <button
          type="submit"
          class="min-h-[44px] px-4 rounded-xl accent-soft-bg accent-text text-xs font-bold whitespace-nowrap"
        >
          {{ t.updatePassBtn }}
        </button>
      </form>
    </section>

    <!-- Network Relay & Mobile App Install -->
    <section class="rounded-3xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
      <div class="flex items-center justify-between gap-2">
        <h2 class="text-sm font-bold flex items-center gap-2">
          <Server class="w-4 h-4 accent-text" />
          <span>{{ t.networkSection }}</span>
        </h2>
        <span class="text-[11px] font-semibold flex items-center gap-1.5">
          <span
            class="w-2 h-2 rounded-full"
            :class="connectionState === 'connected' ? 'bg-emerald-500' : 'bg-amber-500'"
          />
          <span>{{ connectionState === 'connected' ? t.relayConnected : t.relayConnecting }}</span>
        </span>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <button
          type="button"
          @click="patchSettings({ relayMode: 'cloud' })"
          class="min-h-[44px] px-3 rounded-xl border text-xs font-bold"
          :class="settings.relayMode === 'cloud' ? 'accent-bg border-transparent' : 'border-slate-200 dark:border-slate-800'"
        >
          {{ t.relayCloud }}
        </button>
        <button
          type="button"
          @click="patchSettings({ relayMode: 'nextjs' })"
          class="min-h-[44px] px-3 rounded-xl border text-xs font-bold"
          :class="settings.relayMode === 'nextjs' ? 'accent-bg border-transparent' : 'border-slate-200 dark:border-slate-800'"
        >
          {{ t.relayNextjs }}
        </button>
      </div>

      <input
        v-if="settings.relayMode === 'nextjs'"
        :value="settings.customServerUrl"
        @change="patchSettings({ customServerUrl: ($event.target as HTMLInputElement).value })"
        type="url"
        dir="ltr"
        placeholder="ws://localhost:3000/ws"
        class="w-full min-h-[42px] px-3.5 rounded-xl bg-slate-100 dark:bg-[#0B0F17] text-xs font-latin focus:outline-none"
      />

      <p class="text-[11px] text-slate-400 font-latin truncate" dir="ltr">
        Endpoint: {{ connectedEndpoint || 'wss://broker.emqx.io:8084/mqtt' }}
      </p>

      <div class="pt-1 flex flex-wrap items-center gap-2.5">
        <button
          v-if="!isInstalled"
          type="button"
          @click="emit('install-app')"
          class="min-h-[46px] px-4 rounded-xl accent-bg text-xs font-bold flex items-center gap-2"
        >
          <Smartphone class="w-4 h-4" />
          <span>{{ t.installAppBtn }}</span>
        </button>
        <p v-else class="text-xs font-bold text-emerald-500 flex items-center gap-1.5">
          <Smartphone class="w-4 h-4" />
          <span>{{ t.installedBadge }}</span>
        </p>
      </div>
    </section>

    <!-- Data Safety & Temp Cache Cleaner -->
    <section class="rounded-3xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 p-5 space-y-3">
      <h2 class="text-sm font-bold flex items-center gap-2">
        <ShieldCheck class="w-4 h-4 accent-text" />
        <span>{{ settings.lang === 'fa' ? 'امنیت و ذخیره اطلاعات' : 'Data Safety & Storage' }}</span>
      </h2>
      <p class="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
        {{
          settings.lang === 'fa'
            ? 'تمام چت‌ها، پروفایل و اطلاعات شما در پایگاه داده دائمی دستگاه (IndexedDB) ذخیره می‌شوند و با پاکسازی کش مرورگر یا به‌روزرسانی اپلیکیشن هرگز پاک نخواهند شد.'
            : 'All your chats, profile and data are safely stored in persistent local storage (IndexedDB) and will never be lost during cache clears.'
        }}
      </p>
      <button
        type="button"
        @click="clearTemporaryCacheOnly"
        class="w-full min-h-[44px] px-4 rounded-xl bg-slate-100 dark:bg-[#0B0F17] hover:bg-slate-200 dark:hover:bg-slate-800 text-xs font-bold flex items-center justify-center gap-2 transition"
      >
        <RefreshCw class="w-4 h-4 text-amber-500" />
        <span>{{ settings.lang === 'fa' ? 'پاکسازی کش موقت (حفظ کامل چت‌ها)' : 'Clear Temp Cache (Keep All Chats)' }}</span>
      </button>
    </section>

    <!-- Logout -->
    <button
      type="button"
      @click="emit('logout')"
      class="w-full min-h-[48px] rounded-2xl bg-rose-500/10 text-rose-500 font-bold text-sm flex items-center justify-center gap-2 hover:bg-rose-500/15 transition"
    >
      <LogOut class="w-4 h-4" />
      <span>{{ t.logoutBtn }}</span>
    </button>
  </div>
</template>
