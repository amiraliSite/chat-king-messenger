<script setup lang="ts">
import { ref, computed } from 'vue';
import {
  Crown,
  Camera,
  Eye,
  EyeOff,
  Globe,
  Moon,
  Sun,
  Smartphone,
  Trash2,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  Loader2,
} from 'lucide-vue-next';
import { compressImageFile, hashPassword, isReservedUserId, normalizeUserId } from '../services/crypto';
import { COPY } from '../services/i18n';
import type { AppLang, AppTheme, ConnectionState, UserProfile } from '../types/chat';

const props = defineProps<{
  lang: AppLang;
  theme: AppTheme;
  connectionState: ConnectionState;
  directorySynced: boolean;
  directory: Record<string, UserProfile>;
  canInstall: boolean;
  isInstalled: boolean;
  waitForSync: () => Promise<void>;
  registrationOpen?: boolean;
  bannedUserIds?: string[];
  deletedUserIds?: string[];
}>();

const emit = defineEmits<{
  (e: 'authenticated', profile: UserProfile, isNew: boolean): void;
  (e: 'toggle-lang'): void;
  (e: 'toggle-theme'): void;
  (e: 'install-app'): void;
}>();

const t = computed(() => COPY[props.lang]);
const mode = ref<'register' | 'login'>('register');
const displayName = ref('');
const userIdRaw = ref('');
const password = ref('');
const bio = ref('');
const avatarDataUrl = ref('');
const showPassword = ref(false);
const errorMsg = ref('');
const busy = ref(false);

const normalizedPreview = computed(() => normalizeUserId(userIdRaw.value));

const isLocalProfileTaken = (id: string): boolean => {
  if (!id) return false;
  if (props.directory[id]) return true;
  try {
    return !!localStorage.getItem(`ck_profile_${id}`);
  } catch {
    return false;
  }
};

const existingAccount = computed(() => {
  const id = normalizedPreview.value;
  if (!id) return undefined;
  if (props.directory[id]) return props.directory[id];
  try {
    const raw = localStorage.getItem(`ck_profile_${id}`);
    return raw ? (JSON.parse(raw) as UserProfile) : undefined;
  } catch {
    return undefined;
  }
});

const isReservedId = computed(() => {
  const id = normalizedPreview.value;
  return id.length >= 3 && isReservedUserId(id);
});

const registerIdStatus = computed<'idle' | 'short' | 'reserved' | 'taken' | 'checking' | 'available'>(() => {
  if (mode.value !== 'register') return 'idle';
  const id = normalizedPreview.value;
  if (!id) return 'idle';
  if (id.length < 3) return 'short';
  if (isReservedId.value) return 'reserved';
  if (existingAccount.value) return 'taken';
  if (!props.directorySynced && props.connectionState === 'connecting') return 'checking';
  return 'available';
});

const registerBlocked = computed(
  () =>
    mode.value === 'register' &&
    (registerIdStatus.value === 'taken' ||
      registerIdStatus.value === 'reserved' ||
      registerIdStatus.value === 'short')
);

async function handleAvatarSelect(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    avatarDataUrl.value = await compressImageFile(file, 128, 0.62, true);
  } catch {
    errorMsg.value =
      props.lang === 'fa' ? 'تصویر انتخاب‌شده قابل پردازش نیست.' : 'Selected image could not be processed.';
  }
  input.value = '';
}

async function handleSubmit() {
  errorMsg.value = '';
  const id = normalizeUserId(userIdRaw.value);
  if (id.length < 3) {
    errorMsg.value = t.value.errShortId;
    return;
  }
  if (password.value.length < 4) {
    errorMsg.value = t.value.errShortPass;
    return;
  }

  busy.value = true;
  try {
    // Wait briefly for cloud user directory sync so duplicate IDs are strictly caught across devices
    if (!props.directorySynced) {
      await props.waitForSync();
    }

    const passHash = await hashPassword(password.value, id);
    const dirRecord = props.directory[id];

    if ((props.bannedUserIds || []).includes(id)) {
      errorMsg.value = props.lang === 'fa' ? 'این حساب توسط مدیریت مسدود شده است.' : 'This account has been suspended by admin.';
      return;
    }
    if ((props.deletedUserIds || []).includes(id) && mode.value === 'login') {
      errorMsg.value = props.lang === 'fa' ? 'این حساب توسط مدیریت حذف شده است.' : 'This account has been removed by admin.';
      return;
    }
    if (mode.value === 'register' && props.registrationOpen === false) {
      errorMsg.value = props.lang === 'fa' ? 'ثبت‌نام جدید موقتاً توسط مدیریت بسته شده است.' : 'New registration is temporarily closed.';
      return;
    }

    if (mode.value === 'login') {
      if (dirRecord) {
        if (dirRecord.passwordHash !== passHash) {
          errorMsg.value = t.value.errBadLogin;
          return;
        }
        emit('authenticated', dirRecord, false);
        return;
      }
      const cachedRaw = localStorage.getItem(`ck_profile_${id}`);
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw) as UserProfile;
        if (cached.passwordHash === passHash) {
          emit('authenticated', cached, false);
          return;
        }
        errorMsg.value = t.value.errBadLogin;
        return;
      }
      errorMsg.value =
        props.lang === 'fa'
          ? 'حسابی با این آیدی یافت نشد. می‌توانید در تب «ساخت حساب جدید» ثبت‌نام کنید.'
          : 'ID not found. Switch to Create Account to register.';
      return;
    }

    // Strict Register mode: NEVER allow duplicate or reserved usernames
    if (!displayName.value.trim()) {
      errorMsg.value = t.value.errNameReq;
      return;
    }
    if (isReservedUserId(id)) {
      errorMsg.value = t.value.errReservedId;
      return;
    }
    if (isLocalProfileTaken(id)) {
      errorMsg.value = t.value.errTakenId;
      return;
    }

    const now = Date.now();
    const profile: UserProfile = {
      id,
      displayName: displayName.value.trim(),
      bio: bio.value.trim() || (props.lang === 'fa' ? 'عضو شبکه زهرا پرنسس' : 'Member on Zahra Princess'),
      avatarDataUrl: avatarDataUrl.value,
      passwordHash: passHash,
      createdAt: now,
      updatedAt: now,
    };
    emit('authenticated', profile, true);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="min-h-screen flex flex-col justify-between bg-slate-50 dark:bg-[#080C14] ck-royal-glow text-slate-900 dark:text-slate-100 p-3 sm:p-6 overflow-y-auto">
    <!-- Top Controls -->
    <header class="max-w-5xl w-full mx-auto flex items-center justify-between gap-2 py-1 px-1 sm:px-0 shrink-0">
      <div class="flex items-center gap-2.5">
        <div class="w-10 h-10 rounded-xl accent-bg flex items-center justify-center shadow-sm">
          <Crown class="w-5 h-5" />
        </div>
        <div class="flex items-baseline gap-2">
          <span class="text-lg font-extrabold tracking-tight">{{ t.brand }}</span>
          <span class="text-xs text-slate-500 dark:text-slate-400 font-latin">· Zahra Princess</span>
        </div>
      </div>

      <div class="flex items-center gap-2">
        <button
          v-if="!isInstalled"
          type="button"
          @click="emit('install-app')"
          class="min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-semibold accent-soft-bg accent-text hover:opacity-90 transition flex items-center gap-1.5"
        >
          <Smartphone class="w-4 h-4" />
          <span class="hidden sm:inline whitespace-nowrap">{{ t.installAppBtn }}</span>
        </button>
        <button
          type="button"
          @click="emit('toggle-lang')"
          class="min-h-[40px] min-w-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131A26] text-xs font-bold flex items-center justify-center gap-1"
          aria-label="Toggle language"
        >
          <Globe class="w-3.5 h-3.5" />
          <span>{{ lang === 'fa' ? 'EN' : 'فا' }}</span>
        </button>
        <button
          type="button"
          @click="emit('toggle-theme')"
          class="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131A26] flex items-center justify-center"
          aria-label="Toggle theme"
        >
          <Sun v-if="theme === 'dark'" class="w-4 h-4 text-amber-400" />
          <Moon v-else class="w-4 h-4 text-slate-700" />
        </button>
      </div>
    </header>

    <!-- Main Split Hero + Auth Form -->
    <main class="max-w-5xl w-full mx-auto my-auto py-8 sm:py-12 mb-28 grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start lg:items-center">
      <!-- Left Editorial Showcase -->
      <section class="lg:col-span-6 space-y-5 text-center lg:text-start">
        <p class="text-xs font-semibold accent-text tracking-wide flex items-center justify-center lg:justify-start gap-1.5">
          <ShieldCheck class="w-4 h-4" />
          <span>{{ t.noPhoneBadge }}</span>
        </p>
        <h1 class="text-3xl sm:text-5xl font-extrabold leading-tight tracking-tight" style="text-wrap: balance;">
          {{
            lang === 'fa'
              ? 'پیام‌رسان خصوصی با درخواست گفتگو و تماس صوتی زنده با آیدی اختصاصی شما'
              : 'Public Feed, Live Voice & Persistent Messaging Without a Phone Number'
          }}
        </h1>
        <p class="text-sm sm:text-base text-slate-600 dark:text-slate-400 max-w-xl mx-auto lg:mx-0 leading-relaxed">
          {{ t.authSubtitle }}
        </p>

        <div class="grid grid-cols-3 gap-3 pt-2 max-w-md mx-auto lg:mx-0 text-start">
          <div class="p-3.5 rounded-2xl bg-white dark:bg-[#131A26] border border-slate-200/80 dark:border-slate-800/90">
            <p class="text-xs text-slate-500 dark:text-slate-400">{{ lang === 'fa' ? 'آیدی یکتا' : 'Unique ID' }}</p>
            <p class="text-sm font-bold mt-1 font-latin text-end lg:text-start" dir="ltr">@ID + Pass</p>
          </div>
          <div class="p-3.5 rounded-2xl bg-white dark:bg-[#131A26] border border-slate-200/80 dark:border-slate-800/90">
            <p class="text-xs text-slate-500 dark:text-slate-400">{{ lang === 'fa' ? 'ذخیره دائمی' : 'Persistent' }}</p>
            <p class="text-sm font-bold mt-1">{{ lang === 'fa' ? 'ابری + آفلاین' : 'Cloud + IDB' }}</p>
          </div>
          <div class="p-3.5 rounded-2xl bg-white dark:bg-[#131A26] border border-slate-200/80 dark:border-slate-800/90">
            <p class="text-xs text-slate-500 dark:text-slate-400">{{ lang === 'fa' ? 'شبکه' : 'Relay' }}</p>
            <p class="text-sm font-bold mt-1 flex items-center gap-1.5">
              <span
                class="w-2 h-2 rounded-full"
                :class="connectionState === 'connected' ? 'bg-emerald-500' : 'bg-amber-500'"
              />
              <span>{{ connectionState === 'connected' ? t.online : '...' }}</span>
            </p>
          </div>
        </div>

        <!-- Prominent Mobile Web App Install CTA -->
        <button
          v-if="!isInstalled"
          type="button"
          @click="emit('install-app')"
          class="w-full max-w-md mx-auto lg:mx-0 flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-white dark:bg-[#131A26] border border-amber-500/30 hover:border-amber-500/60 transition text-start"
        >
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-10 h-10 rounded-xl accent-soft-bg accent-text flex items-center justify-center shrink-0">
              <Smartphone class="w-5 h-5" />
            </div>
            <div class="min-w-0">
              <p class="text-xs font-extrabold truncate">{{ t.installBannerTitle }}</p>
              <p class="text-[11px] text-slate-500 dark:text-slate-400 truncate">{{ t.installBannerSub }}</p>
            </div>
          </div>
          <span class="px-3 py-1.5 rounded-xl accent-bg text-[11px] font-bold shrink-0">
            {{ lang === 'fa' ? 'نصب' : 'Install' }}
          </span>
        </button>
      </section>

      <!-- Right Auth Form Card -->
      <section class="lg:col-span-6 w-full max-w-md mx-auto">
        <div class="rounded-3xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 shadow-xl shadow-black/5 dark:shadow-black/40 p-5 sm:p-7 space-y-5">
          <!-- Mode Tabs -->
          <div class="grid grid-cols-2 p-1 rounded-2xl bg-slate-100 dark:bg-[#0B0F17] gap-1">
            <button
              type="button"
              @click="mode = 'register'; errorMsg = ''"
              class="min-h-[42px] rounded-xl text-xs sm:text-sm font-bold transition"
              :class="
                mode === 'register'
                  ? 'accent-bg shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              "
            >
              {{ t.registerTab }}
            </button>
            <button
              type="button"
              @click="mode = 'login'; errorMsg = ''"
              class="min-h-[42px] rounded-xl text-xs sm:text-sm font-bold transition"
              :class="
                mode === 'login'
                  ? 'accent-bg shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              "
            >
              {{ t.loginTab }}
            </button>
          </div>

          <form @submit.prevent="handleSubmit" class="space-y-4">
            <!-- Avatar Picker (Register) -->
            <div v-if="mode === 'register' && props.registrationOpen === false" class="rounded-xl bg-amber-500/15 border border-amber-500/30 p-3 text-xs font-bold text-amber-600 dark:text-amber-300 text-center">
              {{ lang === 'fa' ? 'ثبت‌نام کاربر جدید موقتاً توسط مدیریت غیرفعال است. اگر حساب دارید وارد شوید.' : 'New registration is temporarily closed by the administrator.' }}
            </div>
            <div v-if="mode === 'register'" class="flex items-center gap-4">
              <div class="relative shrink-0">
                <div class="w-16 h-16 rounded-2xl overflow-hidden bg-slate-100 dark:bg-[#0B0F17] border border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-center">
                  <img
                    v-if="avatarDataUrl"
                    :src="avatarDataUrl"
                    alt="Profile preview"
                    class="w-full h-full object-cover"
                  />
                  <Camera v-else class="w-6 h-6 text-slate-400" />
                </div>
              </div>
              <div class="flex-1 min-w-0 space-y-1.5">
                <label class="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold accent-soft-bg accent-text cursor-pointer hover:opacity-90">
                  <Camera class="w-3.5 h-3.5" />
                  <span>{{ t.pickAvatar }}</span>
                  <input type="file" accept="image/*" class="hidden" @change="handleAvatarSelect" />
                </label>
                <button
                  v-if="avatarDataUrl"
                  type="button"
                  @click="avatarDataUrl = ''"
                  class="ms-2 inline-flex items-center gap-1 text-xs text-rose-500 hover:underline"
                >
                  <Trash2 class="w-3.5 h-3.5" />
                  <span>{{ t.removeAvatar }}</span>
                </button>
              </div>
            </div>

            <!-- Display Name (Register) -->
            <div v-if="mode === 'register'">
              <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                {{ t.displayName }}
              </label>
              <input
                v-model="displayName"
                type="text"
                required
                maxlength="40"
                :placeholder="t.displayNamePh"
                class="w-full min-h-[46px] px-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              />
            </div>

            <!-- User ID -->
            <div>
              <div class="flex items-center justify-between mb-1.5">
                <label class="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  {{ t.userId }}
                </label>
                <span v-if="normalizedPreview" class="text-xs font-latin accent-text" dir="ltr">
                  @{{ normalizedPreview }}
                </span>
              </div>
              <input
                v-model="userIdRaw"
                type="text"
                required
                dir="ltr"
                autocomplete="username"
                :placeholder="t.userIdPh"
                class="w-full min-h-[46px] px-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F17] border text-sm font-latin focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                :class="
                  mode === 'register' && (registerIdStatus === 'taken' || registerIdStatus === 'reserved')
                    ? 'border-rose-500'
                    : mode === 'register' && registerIdStatus === 'available'
                      ? 'border-emerald-500/70'
                      : 'border-slate-200 dark:border-slate-800'
                "
              />
              <!-- Live Duplicate Check Status -->
              <div v-if="mode === 'register' && registerIdStatus !== 'idle'" class="mt-1.5">
                <p v-if="registerIdStatus === 'taken'" class="text-xs text-rose-500 font-semibold flex items-center gap-1.5">
                  <XCircle class="w-3.5 h-3.5 shrink-0" />
                  <span>{{ t.errTakenId }}</span>
                </p>
                <p v-else-if="registerIdStatus === 'reserved'" class="text-xs text-rose-500 font-semibold flex items-center gap-1.5">
                  <XCircle class="w-3.5 h-3.5 shrink-0" />
                  <span>{{ t.errReservedId }}</span>
                </p>
                <p v-else-if="registerIdStatus === 'short'" class="text-xs text-amber-500 flex items-center gap-1.5">
                  <span>{{ t.errShortId }}</span>
                </p>
                <p v-else-if="registerIdStatus === 'checking'" class="text-xs text-slate-400 flex items-center gap-1.5">
                  <Loader2 class="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span>{{ t.idChecking }}</span>
                </p>
                <p v-else-if="registerIdStatus === 'available'" class="text-xs text-emerald-500 font-semibold flex items-center gap-1.5">
                  <CheckCircle2 class="w-3.5 h-3.5 shrink-0" />
                  <span>{{ t.idAvailable }}</span>
                </p>
              </div>
            </div>

            <!-- Password -->
            <div>
              <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                {{ t.password }}
              </label>
              <div class="relative">
                <input
                  v-model="password"
                  :type="showPassword ? 'text' : 'password'"
                  required
                  dir="ltr"
                  :autocomplete="mode === 'register' ? 'new-password' : 'current-password'"
                  :placeholder="t.passwordPh"
                  class="w-full min-h-[46px] ps-11 pe-11 rounded-xl bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 text-sm font-latin focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                />
                <button
                  type="button"
                  @click="showPassword = !showPassword"
                  class="absolute inset-y-0 end-0 w-11 flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  aria-label="Toggle password visibility"
                >
                  <EyeOff v-if="showPassword" class="w-4 h-4" />
                  <Eye v-else class="w-4 h-4" />
                </button>
              </div>
            </div>

            <!-- Optional Bio -->
            <div v-if="mode === 'register'">
              <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                {{ t.bioLabel }}
              </label>
              <input
                v-model="bio"
                type="text"
                maxlength="80"
                :placeholder="t.bioPh"
                class="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              />
            </div>

            <p v-if="errorMsg" class="text-xs font-medium text-rose-500 bg-rose-500/10 rounded-xl px-3 py-2.5">
              {{ errorMsg }}
            </p>

            <button
              type="submit"
              :disabled="busy || registerBlocked"
              class="w-full min-h-[48px] rounded-xl accent-bg font-bold text-sm shadow-lg shadow-amber-500/15 hover:opacity-95 active:scale-[0.99] transition disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              <Loader2 v-if="busy" class="w-4 h-4 animate-spin" />
              <span>{{ mode === 'register' ? t.submitRegister : t.submitLogin }}</span>
            </button>
          </form>
        </div>
      </section>
    </main>

    <!-- Quiet Creator Footer -->
    <footer class="max-w-5xl w-full mx-auto text-center py-2 text-xs text-slate-500 dark:text-slate-500">
      <span>Zahra Princess · Vue 3 + WebRTC + IndexedDB + PWA</span>
      <span class="mx-1.5">·</span>
      <a href="https://github.com/amiraliSite" target="_blank" rel="noopener noreferrer" class="hover:underline accent-text font-semibold">
        AMIR KING
      </a>
    </footer>
  </div>
</template>
