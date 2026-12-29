<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import {
  Calendar,
  Download,
  Eye,
  EyeOff,
  Lock,
  LogOut,
  Search,
  ShieldAlert,
  ShieldCheck,
  Users,
  Activity,
  UserCheck,
} from 'lucide-vue-next';
import AvatarBadge from './AvatarBadge.vue';
import { getJalaliParts, toPersianDigits } from '../services/jalali';
import {
  detectDeviceSummary,
  ejectToPublicRoot,
  isVaultLockedOut,
  triggerSingleStrikeLockout,
  verifyAdminPassword,
} from '../services/security';
import type { AuditEntry, AuditEventType, PresenceInfo, UserProfile } from '../types/chat';

const props = defineProps<{
  auditEntries: AuditEntry[];
  directory: Record<string, UserProfile>;
  presenceMap: Record<string, PresenceInfo>;
}>();

const emit = defineEmits<{
  (e: 'record-audit', entry: AuditEntry): void;
  (e: 'exit-vault'): void;
}>();

const unlocked = ref(false);
const passwordInput = ref('');
const showPassword = ref(false);
const verifying = ref(false);
const strikeFlash = ref(false);
const searchQuery = ref('');
const activeFilter = ref<'all' | 'auth' | 'visit' | 'security' | 'users'>('all');
const nowTick = ref(Date.now());

let clockTimer: number | null = null;
let idleTimer: number | null = null;

const liveJalaliClock = computed(() => getJalaliParts(nowTick.value));
const todayKey = computed(() => liveJalaliClock.value.key);

function resetIdleTimer() {
  if (idleTimer) window.clearTimeout(idleTimer);
  if (unlocked.value) {
    idleTimer = window.setTimeout(() => {
      lockAndExit();
    }, 5 * 60 * 1000);
  }
}

onMounted(() => {
  if (isVaultLockedOut()) {
    ejectToPublicRoot();
    emit('exit-vault');
    return;
  }
  clockTimer = window.setInterval(() => {
    nowTick.value = Date.now();
  }, 1000);
});

onUnmounted(() => {
  if (clockTimer) window.clearInterval(clockTimer);
  if (idleTimer) window.clearTimeout(idleTimer);
});

async function handleUnlock() {
  if (verifying.value || strikeFlash.value) return;
  if (isVaultLockedOut()) {
    ejectToPublicRoot();
    emit('exit-vault');
    return;
  }

  verifying.value = true;
  const ok = await verifyAdminPassword(passwordInput.value);
  verifying.value = false;

  if (ok) {
    passwordInput.value = '';
    unlocked.value = true;
    resetIdleTimer();
    return;
  }

  // 1-STRIKE SECURITY POLICY: Log intrusion, lock browser, flash warning briefly, and kick out!
  const failEntry: AuditEntry = {
    eventId: `${Date.now()}_fail_${Math.random().toString(36).slice(2, 6)}`,
    type: 'admin_fail',
    userId: 'intruder',
    displayName: 'تلاش ناموفق پنل مخفی',
    device: detectDeviceSummary(),
    screen: `${window.innerWidth}x${window.innerHeight}`,
    timestamp: Date.now(),
  };
  emit('record-audit', failEntry);
  triggerSingleStrikeLockout(24);
  passwordInput.value = '';
  strikeFlash.value = true;

  window.setTimeout(() => {
    ejectToPublicRoot();
    emit('exit-vault');
  }, 650);
}

function lockAndExit() {
  unlocked.value = false;
  ejectToPublicRoot();
  emit('exit-vault');
}

const sortedEntries = computed(() =>
  [...props.auditEntries].sort((a, b) => b.timestamp - a.timestamp)
);

const directoryList = computed(() =>
  Object.values(props.directory).sort((a, b) => b.createdAt - a.createdAt)
);

const onlineCount = computed(
  () => Object.values(props.presenceMap).filter((p) => p.online).length
);

const todayEntriesCount = computed(
  () => sortedEntries.value.filter((e) => getJalaliParts(e.timestamp).key === todayKey.value).length
);

const securityFailCount = computed(
  () => sortedEntries.value.filter((e) => e.type === 'admin_fail').length
);

// Last 7 Jalali Days Chart Data
const sevenDayChart = computed(() => {
  const days: Array<{ key: string; label: string; count: number }> = [];
  const countsByKey: Record<string, number> = {};
  for (const e of sortedEntries.value) {
    const k = getJalaliParts(e.timestamp).key;
    countsByKey[k] = (countsByKey[k] || 0) + 1;
  }
  const base = nowTick.value;
  for (let offset = 6; offset >= 0; offset--) {
    const ts = base - offset * 24 * 60 * 60 * 1000;
    const jp = getJalaliParts(ts);
    days.push({
      key: jp.key,
      label: jp.dayMonth,
      count: countsByKey[jp.key] || 0,
    });
  }
  const maxVal = Math.max(1, ...days.map((d) => d.count));
  return days.map((d) => ({
    ...d,
    pct: Math.max(8, Math.round((d.count / maxVal) * 100)),
  }));
});

const filteredEntries = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  return sortedEntries.value.filter((e) => {
    if (activeFilter.value === 'auth' && e.type !== 'login' && e.type !== 'register') return false;
    if (activeFilter.value === 'visit' && e.type !== 'visit') return false;
    if (activeFilter.value === 'security' && e.type !== 'admin_fail') return false;
    if (!q) return true;
    return (
      e.displayName.toLowerCase().includes(q) ||
      e.userId.toLowerCase().includes(q) ||
      e.device.toLowerCase().includes(q) ||
      getJalaliParts(e.timestamp).fullDateTime.includes(q)
    );
  });
});

function eventLabel(type: AuditEventType): string {
  switch (type) {
    case 'register':
      return 'ثبت‌نام کاربر جدید';
    case 'login':
      return 'ورود به حساب';
    case 'visit':
      return 'بازدید و اتصال';
    case 'admin_fail':
      return 'هشدار امنیتی (رمز اشتباه)';
  }
}

function eventColorClass(type: AuditEventType): string {
  switch (type) {
    case 'register':
      return 'text-emerald-400';
    case 'login':
      return 'text-amber-400';
    case 'visit':
      return 'text-sky-400';
    case 'admin_fail':
      return 'text-rose-400';
  }
}

function exportCsvReport() {
  const headers = ['رویداد', 'نام نمایشی', 'آیدی', 'دستگاه', 'نمایشگر', 'تاریخ شمسی', 'ساعت'];
  const rows = sortedEntries.value.map((e) => {
    const jp = getJalaliParts(e.timestamp);
    return [
      eventLabel(e.type),
      e.displayName,
      e.userId ? `@${e.userId}` : '-',
      e.device,
      e.screen,
      jp.fullDate,
      jp.time,
    ]
      .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
      .join(',');
  });
  const csv = '\uFEFF' + [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `chatking-audit-${liveJalaliClock.value.key}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
</script>

<template>
  <!-- GATE 1: Ultra-Secure Single-Strike Password Verification -->
  <div
    v-if="!unlocked"
    dir="rtl"
    class="min-h-screen bg-[#060910] text-slate-100 flex items-center justify-center p-4 relative overflow-hidden"
  >
    <div class="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_20%,rgba(229,184,75,0.12),transparent_55%)]" />

    <div
      class="relative w-full max-w-md rounded-3xl bg-[#0D131F]/95 backdrop-blur-xl border p-6 sm:p-8 shadow-2xl transition"
      :class="strikeFlash ? 'border-rose-500/80 ring-2 ring-rose-500/30' : 'border-amber-400/20'"
    >
      <div class="flex flex-col items-center text-center space-y-3 mb-6">
        <div
          class="w-14 h-14 rounded-2xl flex items-center justify-center border"
          :class="
            strikeFlash
              ? 'bg-rose-500/15 border-rose-500/40 text-rose-400'
              : 'bg-amber-400/10 border-amber-400/30 text-amber-400'
          "
        >
          <ShieldAlert v-if="strikeFlash" class="w-7 h-7" />
          <Lock v-else class="w-7 h-7" />
        </div>
        <h1 class="text-xl font-extrabold tracking-tight">
          {{ strikeFlash ? 'هشدار امنیتی · دسترسی مسدود شد' : 'درگاه محرمانه مدیریت زهرا پرنسس' }}
        </h1>
        <p class="text-xs text-slate-400 leading-relaxed max-w-xs">
          {{
            strikeFlash
              ? 'گذرواژه نادرست ثبت شد. در حال خروج اضطراری و قفل امنیتی این مرورگر...'
              : 'این بخش رمزنگاری شده است. وارد کردن رمز اشتباه حتی یک بار باعث قفل و خروج فوری می‌شود.'
          }}
        </p>
      </div>

      <form v-if="!strikeFlash" @submit.prevent="handleUnlock" class="space-y-4">
        <div class="relative">
          <input
            v-model="passwordInput"
            :type="showPassword ? 'text' : 'password'"
            required
            dir="ltr"
            autocomplete="off"
            placeholder="Master Vault Passphrase"
            class="w-full min-h-[48px] ps-11 pe-11 rounded-xl bg-[#070B12] border border-slate-800 text-sm font-latin text-center focus:outline-none focus:border-amber-400/60"
          />
          <button
            type="button"
            @click="showPassword = !showPassword"
            class="absolute inset-y-0 end-0 w-11 flex items-center justify-center text-slate-400 hover:text-slate-200"
            aria-label="Toggle visibility"
          >
            <EyeOff v-if="showPassword" class="w-4 h-4" />
            <Eye v-else class="w-4 h-4" />
          </button>
        </div>

        <button
          type="submit"
          :disabled="verifying"
          class="w-full min-h-[48px] rounded-xl bg-gradient-to-l from-amber-400 to-amber-500 text-slate-950 font-extrabold text-sm hover:opacity-95 active:scale-[0.99] transition disabled:opacity-60"
        >
          {{ verifying ? 'در حال راستی‌آزمایی PBKDF2...' : 'بازگشایی مرکز کنترل' }}
        </button>

        <button
          type="button"
          @click="lockAndExit"
          class="w-full min-h-[42px] rounded-xl text-xs font-semibold text-slate-400 hover:text-slate-200 transition"
        >
          بازگشت به صفحه اصلی زهرا پرنسس
        </button>
      </form>
    </div>
  </div>

  <!-- GATE 2: Sovereign Command Dashboard (Jalali Analytics & User Telemetry) -->
  <div
    v-else
    dir="rtl"
    @mousemove="resetIdleTimer"
    @keydown="resetIdleTimer"
    class="min-h-screen bg-[#070B12] text-slate-100 flex flex-col"
  >
    <!-- Top Command Header -->
    <header class="sticky top-0 z-30 h-16 px-4 sm:px-6 bg-[#0B111C]/90 backdrop-blur-xl border-b border-white/[0.08] flex items-center justify-between gap-4">
      <div class="flex items-center gap-3 min-w-0">
        <div class="w-10 h-10 rounded-xl bg-amber-400/15 border border-amber-400/30 text-amber-400 flex items-center justify-center shrink-0">
          <ShieldCheck class="w-5 h-5" />
        </div>
        <div class="min-w-0">
          <h1 class="text-sm sm:text-base font-extrabold truncate">مرکز کنترل محرمانه · زهرا پرنسس</h1>
          <p class="text-[11px] text-amber-300/90 flex items-center gap-1.5 truncate">
            <Calendar class="w-3.5 h-3.5 shrink-0" />
            <span>{{ liveJalaliClock.fullDate }}</span>
            <span>·</span>
            <span class="font-mono-num">{{ liveJalaliClock.time }}</span>
          </p>
        </div>
      </div>

      <div class="flex items-center gap-2 shrink-0">
        <button
          type="button"
          @click="exportCsvReport"
          class="min-h-[40px] px-3.5 rounded-xl bg-white/5 border border-white/10 hover:bg-white/10 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
        >
          <Download class="w-4 h-4 text-amber-400" />
          <span class="hidden sm:inline">خروجی اکسل شمسی</span>
        </button>
        <button
          type="button"
          @click="lockAndExit"
          class="min-h-[40px] px-3.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 hover:bg-rose-500/25 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
        >
          <LogOut class="w-4 h-4" />
          <span>قفل و خروج</span>
        </button>
      </div>
    </header>

    <!-- Dashboard Workspace -->
    <main class="max-w-7xl w-full mx-auto p-4 sm:p-6 space-y-6">
      <!-- 4 KPI Stat Grid -->
      <section class="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div class="rounded-2xl bg-[#0E1524] border border-white/[0.08] p-4 sm:p-5">
          <div class="flex items-center justify-between text-xs text-slate-400">
            <span>کل ورودها و بازدیدها</span>
            <Activity class="w-4 h-4 text-amber-400" />
          </div>
          <p class="text-2xl sm:text-3xl font-extrabold font-mono-num mt-2">
            {{ toPersianDigits(sortedEntries.length) }}
          </p>
          <p class="text-[11px] text-slate-500 mt-1">ثبت‌شده با زمان دقیق شمسی</p>
        </div>

        <div class="rounded-2xl bg-[#0E1524] border border-white/[0.08] p-4 sm:p-5">
          <div class="flex items-center justify-between text-xs text-slate-400">
            <span>کاربران عضو شده</span>
            <Users class="w-4 h-4 text-sky-400" />
          </div>
          <p class="text-2xl sm:text-3xl font-extrabold font-mono-num mt-2">
            {{ toPersianDigits(directoryList.length) }}
          </p>
          <p class="text-[11px] text-slate-500 mt-1">حساب‌های فعال با آیدی اختصاصی</p>
        </div>

        <div class="rounded-2xl bg-[#0E1524] border border-white/[0.08] p-4 sm:p-5">
          <div class="flex items-center justify-between text-xs text-slate-400">
            <span>آنلاین در همین لحظه</span>
            <UserCheck class="w-4 h-4 text-emerald-400" />
          </div>
          <p class="text-2xl sm:text-3xl font-extrabold font-mono-num text-emerald-400 mt-2">
            {{ toPersianDigits(onlineCount) }}
          </p>
          <p class="text-[11px] text-slate-500 mt-1">اتصال زنده روی شبکه</p>
        </div>

        <div class="rounded-2xl bg-[#0E1524] border border-white/[0.08] p-4 sm:p-5">
          <div class="flex items-center justify-between text-xs text-slate-400">
            <span>ورودی‌های امروز ({{ liveJalaliClock.dayMonth }})</span>
            <ShieldAlert class="w-4 h-4 text-rose-400" />
          </div>
          <p class="text-2xl sm:text-3xl font-extrabold font-mono-num mt-2">
            {{ toPersianDigits(todayEntriesCount) }}
          </p>
          <p class="text-[11px] mt-1" :class="securityFailCount > 0 ? 'text-rose-400 font-semibold' : 'text-slate-500'">
            هشدار رمز اشتباه: {{ toPersianDigits(securityFailCount) }} مورد
          </p>
        </div>
      </section>

      <!-- 7-Day Jalali Bar Chart -->
      <section class="rounded-2xl bg-[#0E1524] border border-white/[0.08] p-5">
        <div class="flex flex-wrap items-center justify-between gap-2 mb-5">
          <div>
            <h2 class="text-sm font-bold">آمار ورودهای ۷ روز اخیر (تقویم شمسی)</h2>
            <p class="text-xs text-slate-400 mt-0.5">نمای روزانه تعداد ورودها و ثبت‌نام‌ها بر اساس تاریخ خورشیدی</p>
          </div>
          <span class="text-xs text-amber-400 font-semibold">{{ liveJalaliClock.monthName }} {{ toPersianDigits(liveJalaliClock.jy) }}</span>
        </div>

        <div class="grid grid-cols-7 gap-2 sm:gap-4 items-end h-40 pt-4">
          <div
            v-for="day in sevenDayChart"
            :key="day.key"
            class="h-full flex flex-col items-center justify-end gap-2"
          >
            <span class="text-[11px] font-mono-num text-amber-300 font-bold">{{ toPersianDigits(day.count) }}</span>
            <div class="w-full max-w-[44px] flex-1 flex items-end bg-white/[0.03] rounded-xl overflow-hidden p-1">
              <div
                class="w-full rounded-lg bg-gradient-to-t from-amber-500 to-amber-300 transition-all duration-300"
                :style="{ height: `${day.pct}%` }"
              />
            </div>
            <span class="text-[10px] sm:text-xs text-slate-400 truncate max-w-full">{{ day.label }}</span>
          </div>
        </div>
      </section>

      <!-- Filter Tabs & Search + Live Audit Table / Users -->
      <section class="rounded-2xl bg-[#0E1524] border border-white/[0.08] overflow-hidden">
        <div class="p-4 border-b border-white/[0.08] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div class="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-[#070B12]">
            <button
              type="button"
              @click="activeFilter = 'all'"
              class="min-h-[38px] px-3 rounded-lg text-xs font-bold transition whitespace-nowrap"
              :class="activeFilter === 'all' ? 'bg-amber-400 text-slate-950' : 'text-slate-400 hover:text-white'"
            >
              همه رویدادها ({{ toPersianDigits(sortedEntries.length) }})
            </button>
            <button
              type="button"
              @click="activeFilter = 'auth'"
              class="min-h-[38px] px-3 rounded-lg text-xs font-bold transition whitespace-nowrap"
              :class="activeFilter === 'auth' ? 'bg-amber-400 text-slate-950' : 'text-slate-400 hover:text-white'"
            >
              ورود و ثبت‌نام
            </button>
            <button
              type="button"
              @click="activeFilter = 'visit'"
              class="min-h-[38px] px-3 rounded-lg text-xs font-bold transition whitespace-nowrap"
              :class="activeFilter === 'visit' ? 'bg-amber-400 text-slate-950' : 'text-slate-400 hover:text-white'"
            >
              بازدیدها
            </button>
            <button
              type="button"
              @click="activeFilter = 'security'"
              class="min-h-[38px] px-3 rounded-lg text-xs font-bold transition whitespace-nowrap"
              :class="activeFilter === 'security' ? 'bg-rose-500 text-white' : 'text-slate-400 hover:text-white'"
            >
              هشدار امنیتی ({{ toPersianDigits(securityFailCount) }})
            </button>
            <button
              type="button"
              @click="activeFilter = 'users'"
              class="min-h-[38px] px-3 rounded-lg text-xs font-bold transition whitespace-nowrap"
              :class="activeFilter === 'users' ? 'bg-amber-400 text-slate-950' : 'text-slate-400 hover:text-white'"
            >
              لیست کاربران ({{ toPersianDigits(directoryList.length) }})
            </button>
          </div>

          <div class="relative lg:w-72">
            <Search class="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3.5" />
            <input
              v-model="searchQuery"
              type="text"
              placeholder="جستجو نام، @آیدی، تاریخ شمسی..."
              class="w-full min-h-[40px] ps-9 pe-3 rounded-xl bg-[#070B12] border border-white/[0.08] text-xs focus:outline-none focus:border-amber-400/50"
            />
          </div>
        </div>

        <!-- Registered Users Roster View -->
        <div v-if="activeFilter === 'users'" class="divide-y divide-white/[0.06]">
          <div v-if="directoryList.length === 0" class="p-10 text-center text-xs text-slate-400">
            هنوز کاربری در شبکه همگام‌سازی نشده است.
          </div>
          <div
            v-for="u in directoryList"
            :key="u.id"
            class="flex items-center justify-between gap-4 px-4 sm:px-5 py-3.5 hover:bg-white/[0.02]"
          >
            <div class="flex items-center gap-3 min-w-0">
              <AvatarBadge
                :name="u.displayName"
                :avatar="u.avatarDataUrl"
                :show-presence="true"
                :online="!!presenceMap[u.id]?.online"
              />
              <div class="min-w-0">
                <p class="text-sm font-bold truncate">{{ u.displayName }}</p>
                <p class="text-xs text-slate-400 truncate">
                  <span dir="ltr" class="font-latin text-amber-300">@{{ u.id }}</span>
                  <span class="mx-1.5">·</span>
                  <span>{{ u.bio }}</span>
                </p>
              </div>
            </div>
            <div class="text-end shrink-0">
              <p class="text-xs font-semibold" :class="presenceMap[u.id]?.online ? 'text-emerald-400' : 'text-slate-400'">
                {{ presenceMap[u.id]?.online ? 'آنلاین' : 'آفلاین' }}
              </p>
              <p class="text-[11px] text-slate-500 mt-0.5">
                عضویت: {{ getJalaliParts(u.createdAt).shortDate }} · {{ getJalaliParts(u.createdAt).timeShort }}
              </p>
            </div>
          </div>
        </div>

        <!-- Entry Audit Log Table View -->
        <div v-else class="overflow-x-auto">
          <div v-if="filteredEntries.length === 0" class="p-10 text-center text-xs text-slate-400">
            رویدادی برای این فیلتر ثبت نشده است.
          </div>
          <table v-else class="w-full text-start border-collapse min-w-[680px]">
            <thead>
              <tr class="border-b border-white/[0.08] text-[11px] text-slate-400 bg-[#090E18]">
                <th class="py-3 px-4 font-semibold text-start">نوع رویداد</th>
                <th class="py-3 px-4 font-semibold text-start">کاربر / آیدی</th>
                <th class="py-3 px-4 font-semibold text-start">دستگاه و مرورگر</th>
                <th class="py-3 px-4 font-semibold text-start">تاریخ کامل شمسی</th>
                <th class="py-3 px-4 font-semibold text-end">ساعت دقیق</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-white/[0.05] text-xs">
              <tr v-for="item in filteredEntries" :key="item.eventId" class="hover:bg-white/[0.02]">
                <td class="py-3 px-4 font-bold whitespace-nowrap" :class="eventColorClass(item.type)">
                  {{ eventLabel(item.type) }}
                </td>
                <td class="py-3 px-4">
                  <span class="font-semibold text-slate-200">{{ item.displayName || 'مهمان' }}</span>
                  <span v-if="item.userId" dir="ltr" class="font-latin text-slate-400 ms-1.5">@{{ item.userId }}</span>
                </td>
                <td class="py-3 px-4 text-slate-400 font-latin" dir="ltr">
                  {{ item.device }} · {{ item.screen }}
                </td>
                <td class="py-3 px-4 text-slate-200 whitespace-nowrap">
                  {{ getJalaliParts(item.timestamp).fullDate }}
                </td>
                <td class="py-3 px-4 text-end font-mono-num text-amber-300 whitespace-nowrap">
                  {{ getJalaliParts(item.timestamp).time }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </main>
  </div>
</template>
