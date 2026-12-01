<script setup lang="ts">
import { ref, computed } from 'vue';
import { Crown, Camera, Eye, EyeOff, Globe, Moon, Sun, Smartphone, Trash2, ShieldCheck } from 'lucide-vue-next';
import { compressImageFile, hashPassword, normalizeUserId } from '../services/crypto';
import { COPY } from '../services/i18n';
import type { AppLang, AppTheme, ConnectionState, UserProfile } from '../types/chat';

const props = defineProps<{
  lang: AppLang;
  theme: AppTheme;
  connectionState: ConnectionState;
  directory: Record<string, UserProfile>;
  canInstall: boolean;
  isInstalled: boolean;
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
const existingAccount = computed(() => {
  const id = normalizedPreview.value;
  return id ? props.directory[id] : undefined;
});

async function handleAvatarSelect(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    avatarDataUrl.value = await compressImageFile(file, 180, 0.78, true);
  } catch {
    errorMsg.value = 'تصویر انتخاب‌شده قابل پردازش نیست.';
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
    const passHash = await hashPassword(password.value, id);
    const dirRecord = props.directory[id];

    if (mode.value === 'login') {
      if (dirRecord) {
        if (dirRecord.passwordHash !== passHash) {
          errorMsg.value = t.value.errBadLogin;
          busy.value = false;
          return;
        }
        emit('authenticated', dirRecord, false);
        return;
      }
      // Also check local cached account fallback when offline
      const cachedRaw = localStorage.getItem(`ck_profile_${id}`);
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw) as UserProfile;
        if (cached.passwordHash === passHash) {
          emit('authenticated', cached, false);
          return;
        }
        errorMsg.value = t.value.errBadLogin;
        busy.value = false;
        return;
      }
      errorMsg.value = props.lang === 'fa' ? 'حسابی با این آیدی یافت نشد. می‌توانید ثبت‌نام کنید.' : 'ID not found. Switch to Create Account.';
      busy.value = false;
      return;
    }

    // Register mode
    if (!displayName.value.trim()) {
      errorMsg.value = t.value.errNameReq;
      busy.value = false;
      return;
    }
    if (dirRecord) {
      if (dirRecord.passwordHash === passHash) {
        // Same credentials -> log them in seamlessly
        emit('authenticated', dirRecord, false);
        return;
      }
      errorMsg.value = t.value.errTakenId;
      busy.value = false;
      return;
    }

    const now = Date.now();
    const profile: UserProfile = {
      id,
      displayName: displayName.value.trim(),
      bio: bio.value.trim() || (props.lang === 'fa' ? 'عضو شبکه چت کینگ' : 'Member on ChatKing'),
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
  <div class="min-h-screen flex flex-col justify-between bg-slate-50 dark:bg-[#080C14] ck-royal-glow text-slate-900 dark:text-slate-100 p-4 sm:p-6">
    <!-- Top Controls -->
    <header class="max-w-5xl w-full mx-auto flex items-center justify-between gap-4 py-1">
      <div class="flex items-center gap-2.5">
        <div class="w-10 h-10 rounded-xl accent-bg flex items-center justify-center shadow-sm">
          <Crown class="w-5 h-5" />
        </div>
        <div class="flex items-baseline gap-2">
          <span class="text-lg font-extrabold tracking-tight">{{ t.brand }}</span>
          <span class="text-xs text-slate-500 dark:text-slate-400 font-latin">· ChatKing</span>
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
    <main class="max-w-5xl w-full mx-auto my-auto py-6 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
      <!-- Left Editorial Showcase -->
      <section class="lg:col-span-6 space-y-5 text-center lg:text-start">
        <p class="text-xs font-semibold accent-text tracking-wide flex items-center justify-center lg:justify-start gap-1.5">
          <ShieldCheck class="w-4 h-4" />
          <span>{{ t.noPhoneBadge }}</span>
        </p>

        <h1 class="text-3xl sm:text-5xl font-extrabold leading-tight tracking-tight" style="text-wrap: balance;">
          {{ lang === 'fa' ? 'گفتگو و تماس صوتی زنده با هویت اختصاصی شما' : 'Live Voice & Instant Messaging Without a Phone Number' }}
        </h1>

        <p class="text-sm sm:text-base text-slate-600 dark:text-slate-400 max-w-xl mx-auto lg:mx-0 leading-relaxed">
          {{ t.authSubtitle }}
        </p>

        <div class="grid grid-cols-3 gap-3 pt-2 max-w-md mx-auto lg:mx-0 text-start">
          <div class="p-3.5 rounded-2xl bg-white dark:bg-[#131A26] border border-slate-200/80 dark:border-slate-800/90">
            <p class="text-xs text-slate-500 dark:text-slate-400">{{ lang === 'fa' ? 'هویت' : 'Identity' }}</p>
            <p class="text-sm font-bold mt-1 font-latin">@ID + Pass</p>
          </div>
          <div class="p-3.5 rounded-2xl bg-white dark:bg-[#131A26] border border-slate-200/80 dark:border-slate-800/90">
            <p class="text-xs text-slate-500 dark:text-slate-400">{{ lang === 'fa' ? 'تماس زنده' : 'Voice Call' }}</p>
            <p class="text-sm font-bold mt-1">WebRTC HD</p>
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
      </section>

      <!-- Right Auth Card -->
      <section class="lg:col-span-6 w-full max-w-md mx-auto">
        <div class="rounded-3xl bg-white/95 dark:bg-[#111827]/90 backdrop-blur-xl border border-slate-200/90 dark:border-white/[0.09] p-5 sm:p-7 shadow-2xl shadow-black/10 dark:shadow-black/60">
          <!-- Mode Switcher -->
          <div class="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-slate-100 dark:bg-[#0B0F17] mb-5">
            <button
              type="button"
              @click="mode = 'register'; errorMsg = ''"
              class="min-h-[44px] rounded-xl text-sm font-bold transition"
              :class="mode === 'register' ? 'accent-bg shadow-sm' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'"
            >
              {{ t.registerTab }}
            </button>
            <button
              type="button"
              @click="mode = 'login'; errorMsg = ''"
              class="min-h-[44px] rounded-xl text-sm font-bold transition"
              :class="mode === 'login' ? 'accent-bg shadow-sm' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'"
            >
              {{ t.loginTab }}
            </button>
          </div>

          <form @submit.prevent="handleSubmit" class="space-y-4">
            <!-- Avatar Picker on Register -->
            <div v-if="mode === 'register'" class="flex items-center gap-4">
              <label class="relative cursor-pointer group shrink-0">
                <div class="w-16 h-16 rounded-2xl overflow-hidden bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 flex items-center justify-center">
                  <img v-if="avatarDataUrl" :src="avatarDataUrl" alt="Profile" class="w-full h-full object-cover" />
                  <Camera v-else class="w-6 h-6 text-slate-400 group-hover:accent-text transition" />
                </div>
                <input type="file" accept="image/*" class="hidden" @change="handleAvatarSelect" />
              </label>
              <div class="flex-1 min-w-0">
                <p class="text-sm font-semibold">{{ t.pickAvatar }}</p>
                <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {{ lang === 'fa' ? 'در پروفایل و تماس‌های شما نمایش داده می‌شود' : 'Visible to your contacts & during calls' }}
                </p>
                <button
                  v-if="avatarDataUrl"
                  type="button"
                  @click="avatarDataUrl = ''"
                  class="mt-1 text-xs text-rose-500 hover:underline inline-flex items-center gap-1"
                >
                  <Trash2 class="w-3 h-3" />
                  <span>{{ t.removeAvatar }}</span>
                </button>
              </div>
            </div>

            <!-- Display Name -->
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
                class="w-full min-h-[46px] px-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 text-sm font-latin focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              />
              <p v-if="mode === 'register' && existingAccount" class="mt-1 text-xs text-amber-500">
                {{ lang === 'fa' ? 'این آیدی قبلاً ثبت شده — با وارد کردن رمز صحیح وارد شوید.' : 'ID exists — enter matching password to sign in.' }}
              </p>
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
              :disabled="busy"
              class="w-full min-h-[48px] rounded-xl accent-bg font-bold text-sm shadow-lg shadow-amber-500/15 hover:opacity-95 active:scale-[0.99] transition disabled:opacity-60"
            >
              {{ mode === 'register' ? t.submitRegister : t.submitLogin }}
            </button>
          </form>
        </div>
      </section>
    </main>

    <!-- Quiet Creator Footer -->
    <footer class="max-w-5xl w-full mx-auto text-center py-2 text-xs text-slate-500 dark:text-slate-500">
      <span>ChatKing · Vue 3 + WebRTC + Next.js Relay</span>
      <span class="mx-1.5">·</span>
      <a href="https://github.com/amiraliSite" target="_blank" rel="noopener noreferrer" class="hover:underline accent-text font-semibold">
        AMIR KING
      </a>
    </footer>
  </div>
</template>
