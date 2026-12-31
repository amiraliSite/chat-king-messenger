<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import {
  Activity,
  BadgeCheck,
  Ban,
  Calendar,
  CheckCircle2,
  Crown,
  Download,
  Eye,
  EyeOff,
  FileJson,
  Image as ImageIcon,
  KeyRound,
  LayoutDashboard,
  Lock,
  LogOut,
  Megaphone,
  Mic,
  PhoneCall,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Unlock,
  UserCheck,
  UserPlus,
  Users,
  Video,
  Wrench,
  X,
} from 'lucide-vue-next';
import AvatarBadge from './AvatarBadge.vue';
import VerifiedBadge from './VerifiedBadge.vue';
import { getJalaliParts, toPersianDigits } from '../services/jalali';
import {
  detectDeviceSummary,
  ejectToPublicRoot,
  isVaultLockedOut,
  triggerSingleStrikeLockout,
  verifyAdminPassword,
} from '../services/security';
import type {
  AdminBadgeType,
  AdminConfig,
  AuditEntry,
  AuditEventType,
  PresenceInfo,
  UserProfile,
} from '../types/chat';

const props = defineProps<{
  auditEntries: AuditEntry[];
  directory: Record<string, UserProfile>;
  presenceMap: Record<string, PresenceInfo>;
  adminConfig: AdminConfig;
}>();

const emit = defineEmits<{
  (e: 'record-audit', entry: AuditEntry): void;
  (e: 'update-admin-config', config: AdminConfig): void;
  (e: 'delete-user', userId: string): void;
  (e: 'reset-password', userId: string, newPassword: string): void;
  (e: 'send-system-msg', targetUserId: string, text: string): void;
  (e: 'delete-audit-entries', eventIds: string[]): void;
  (e: 'exit-vault'): void;
}>();

const unlocked = ref(false);
const passwordInput = ref('');
const showPassword = ref(false);
const verifying = ref(false);
const strikeFlash = ref(false);

const mainTab = ref<'overview' | 'users' | 'controls' | 'logs'>('overview');
const searchQuery = ref('');
const userSearchQuery = ref('');
const userFilter = ref<'all' | 'online' | 'verified' | 'banned'>('all');
const logFilter = ref<'all' | 'auth' | 'visit' | 'call' | 'security'>('all');

const selectedUserId = ref<string | null>(null);
const sysMsgDraft = ref('');
const resetPassDraft = ref('');
const showResetPass = ref(false);
const resetPassError = ref('');
const confirmDeleteUserId = ref<string | null>(null);
const confirmCleanupMode = ref<'7d' | '30d' | 'alerts' | null>(null);
const toastText = ref('');
let toastTimer: number | null = null;

// Editable form drafts for Controls tab
const draftBannerText = ref(props.adminConfig.bannerText || '');
const draftBannerTone = ref<'info' | 'warning' | 'success'>(props.adminConfig.bannerTone || 'info');
const draftMaintenanceMsg = ref(props.adminConfig.maintenanceMessage || '');

watch(
  () => props.adminConfig,
  (cfg) => {
    draftBannerText.value = cfg.bannerText || '';
    draftBannerTone.value = cfg.bannerTone || 'info';
    draftMaintenanceMsg.value = cfg.maintenanceMessage || '';
  },
  { deep: true }
);

const nowTick = ref(Date.now());
let clockTimer: number | null = null;
let idleTimer: number | null = null;

const liveJalaliClock = computed(() => getJalaliParts(nowTick.value));
const todayKey = computed(() => liveJalaliClock.value.key);

function showToast(msg: string) {
  toastText.value = msg;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastText.value = '';
  }, 2600);
}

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
  if (toastTimer) window.clearTimeout(toastTimer);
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

function updateConfig(patch: Partial<AdminConfig>, feedback?: string) {
  const next: AdminConfig = {
    ...props.adminConfig,
    ...patch,
    updatedAt: Date.now(),
  };
  emit('update-admin-config', next);
  if (feedback) showToast(feedback);
}

const deletedSet = computed(() => new Set(props.adminConfig.deletedUserIds || []));
const bannedSet = computed(() => new Set(props.adminConfig.bannedUserIds || []));

const sortedEntries = computed(() =>
  [...props.auditEntries].sort((a, b) => b.timestamp - a.timestamp)
);

const directoryList = computed(() =>
  Object.values(props.directory)
    .filter((u) => u && u.id && !deletedSet.value.has(u.id))
    .sort((a, b) => b.createdAt - a.createdAt)
);

const onlineCount = computed(
  () =>
    directoryList.value.filter((u) => props.presenceMap[u.id]?.online && !bannedSet.value.has(u.id))
      .length
);

const activeTodayUsers = computed(() => {
  const ids = new Set<string>();
  for (const e of sortedEntries.value) {
    if (e.userId && e.userId !== 'intruder' && getJalaliParts(e.timestamp).key === todayKey.value) {
      ids.add(e.userId);
    }
  }
  return ids.size;
});

const activeWeekUsers = computed(() => {
  const ids = new Set<string>();
  const cutoff = nowTick.value - 7 * 24 * 60 * 60 * 1000;
  for (const e of sortedEntries.value) {
    if (e.userId && e.userId !== 'intruder' && e.timestamp >= cutoff) {
      ids.add(e.userId);
    }
  }
  return ids.size;
});

const callsCount = computed(() => sortedEntries.value.filter((e) => e.type === 'call').length);
const securityAlerts = computed(() => sortedEntries.value.filter((e) => e.type === 'admin_fail'));

// 7-day stacked breakdown Jalali chart
const sevenDayChart = computed(() => {
  const map: Record<string, { reg: number; login: number; visit: number; call: number; total: number }> = {};
  for (const e of sortedEntries.value) {
    const k = getJalaliParts(e.timestamp).key;
    if (!map[k]) map[k] = { reg: 0, login: 0, visit: 0, call: 0, total: 0 };
    if (e.type === 'register') map[k].reg++;
    else if (e.type === 'login') map[k].login++;
    else if (e.type === 'visit') map[k].visit++;
    else if (e.type === 'call') map[k].call++;
    if (e.type !== 'admin_fail') map[k].total++;
  }
  const days = [];
  for (let offset = 6; offset >= 0; offset--) {
    const ts = nowTick.value - offset * 24 * 60 * 60 * 1000;
    const jp = getJalaliParts(ts);
    const b = map[jp.key] || { reg: 0, login: 0, visit: 0, call: 0, total: 0 };
    days.push({ key: jp.key, label: jp.dayMonth, ...b });
  }
  const maxVal = Math.max(1, ...days.map((d) => d.total));
  return days.map((d) => ({
    ...d,
    regPct: Math.round((d.reg / maxVal) * 100),
    loginPct: Math.round((d.login / maxVal) * 100),
    visitPct: Math.round((d.visit / maxVal) * 100),
    callPct: Math.round((d.call / maxVal) * 100),
  }));
});

const filteredUsers = computed(() => {
  const q = userSearchQuery.value.trim().toLowerCase();
  return directoryList.value.filter((u) => {
    if (userFilter.value === 'online' && !props.presenceMap[u.id]?.online) return false;
    if (userFilter.value === 'verified' && !props.adminConfig.badges?.[u.id]) return false;
    if (userFilter.value === 'banned' && !bannedSet.value.has(u.id)) return false;
    if (!q) return true;
    return (
      u.displayName.toLowerCase().includes(q) ||
      u.id.toLowerCase().includes(q) ||
      (u.bio || '').toLowerCase().includes(q)
    );
  });
});

const selectedUser = computed<UserProfile | null>(() => {
  if (!selectedUserId.value) return null;
  const u = props.directory[selectedUserId.value];
  return u && !deletedSet.value.has(u.id) ? u : null;
});

const filteredEntries = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  return sortedEntries.value.filter((e) => {
    if (logFilter.value === 'auth' && e.type !== 'login' && e.type !== 'register') return false;
    if (logFilter.value === 'visit' && e.type !== 'visit') return false;
    if (logFilter.value === 'call' && e.type !== 'call') return false;
    if (logFilter.value === 'security' && e.type !== 'admin_fail') return false;
    if (!q) return true;
    return (
      e.displayName.toLowerCase().includes(q) ||
      e.userId.toLowerCase().includes(q) ||
      e.device.toLowerCase().includes(q) ||
      getJalaliParts(e.timestamp).fullDateTime.includes(q)
    );
  });
});

function toggleBan(userId: string) {
  const next = new Set(props.adminConfig.bannedUserIds || []);
  const banning = !next.has(userId);
  if (banning) next.add(userId);
  else next.delete(userId);
  updateConfig(
    { bannedUserIds: Array.from(next) },
    banning ? 'کاربر با موفقیت مسدود شد' : 'مسدودیت کاربر برداشته شد'
  );
}

function setBadge(userId: string, badge: AdminBadgeType | null) {
  const next = { ...(props.adminConfig.badges || {}) };
  if (badge === null || next[userId] === badge) {
    delete next[userId];
    updateConfig({ badges: next }, 'نشان کاربر برداشته شد');
  } else {
    next[userId] = badge;
    updateConfig(
      { badges: next },
      badge === 'admin' ? 'نشان مدیر فعال شد' : 'تیک تأیید فعال شد'
    );
  }
}

function handleConfirmDeleteUser(userId: string) {
  emit('delete-user', userId);
  confirmDeleteUserId.value = null;
  selectedUserId.value = null;
  showToast('حساب کاربر حذف شد');
}

function handleSendSystemMessage() {
  if (!selectedUser.value) return;
  const text = sysMsgDraft.value.trim();
  if (!text) return;
  emit('send-system-msg', selectedUser.value.id, text);
  sysMsgDraft.value = '';
  showToast('پیام سیستمی ارسال شد');
}

function handleResetUserPassword() {
  if (!selectedUser.value) return;
  const pwd = resetPassDraft.value.trim();
  if (pwd.length < 4) {
    resetPassError.value = 'رمز جدید باید حداقل ۴ کاراکتر باشد.';
    return;
  }
  resetPassError.value = '';
  emit('reset-password', selectedUser.value.id, pwd);
  resetPassDraft.value = '';
  showResetPass.value = false;
  showToast('رمز عبور جدید کاربر ثبت و همگام‌سازی شد');
}

function saveBanner() {
  updateConfig(
    {
      bannerText: draftBannerText.value.trim(),
      bannerTone: draftBannerTone.value,
    },
    'اطلاعیه سراسری ذخیره و منتشر شد'
  );
}

function saveMaintenanceMsg() {
  updateConfig(
    {
      maintenanceMessage: draftMaintenanceMsg.value.trim() || 'برنامه در حال به‌روزرسانی کوتاه است.',
    },
    'پیام حالت تعمیر ذخیره شد'
  );
}

function runLogCleanup(mode: '7d' | '30d' | 'alerts') {
  const now = nowTick.value;
  let toDelete: string[] = [];
  if (mode === '7d') {
    toDelete = sortedEntries.value.filter((e) => now - e.timestamp > 7 * 86400_000).map((e) => e.eventId);
  } else if (mode === '30d') {
    toDelete = sortedEntries.value.filter((e) => now - e.timestamp > 30 * 86400_000).map((e) => e.eventId);
  } else {
    toDelete = securityAlerts.value.map((e) => e.eventId);
  }
  if (toDelete.length > 0) {
    emit('delete-audit-entries', toDelete);
  }
  confirmCleanupMode.value = null;
  showToast(
    toDelete.length > 0
      ? `${toPersianDigits(toDelete.length)} مورد پاکسازی شد`
      : 'موردی برای پاکسازی وجود نداشت'
  );
}

function unlockSingleAlert(eventId: string) {
  emit('delete-audit-entries', [eventId]);
  updateConfig({ lockClearedAt: Date.now() }, 'هشدار پاک شد و سیگنال رفع قفل ارسال گردید');
}

function unlockAllDevices() {
  const ids = securityAlerts.value.map((e) => e.eventId);
  if (ids.length > 0) emit('delete-audit-entries', ids);
  updateConfig({ lockClearedAt: Date.now() }, 'رفع قفل سراسری دستگاه‌ها اعمال شد');
}

function eventLabel(type: AuditEventType): string {
  switch (type) {
    case 'register':
      return 'ثبت‌نام کاربر جدید';
    case 'login':
      return 'ورود به حساب';
    case 'visit':
      return 'بازدید و اتصال';
    case 'call':
      return 'تماس صوتی / تصویری';
    case 'password_reset':
      return 'بازنشانی رمز عبور توسط مدیر';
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
    case 'call':
      return 'text-violet-400';
    case 'password_reset':
      return 'text-cyan-400';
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
  a.download = `zahra-princess-audit-${liveJalaliClock.value.key}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('فایل CSV دانلود شد');
}

function exportJsonBackup() {
  const safeUsers = directoryList.value.map(({ passwordHash: _ignored, ...rest }) => ({
    ...rest,
    badge: props.adminConfig.badges?.[rest.id] || null,
    banned: bannedSet.value.has(rest.id),
  }));
  const payload = {
    exportedAt: new Date().toISOString(),
    jalaliDate: liveJalaliClock.value.fullDateTime,
    adminConfig: props.adminConfig,
    usersCount: safeUsers.length,
    users: safeUsers,
    auditEntries: sortedEntries.value,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `zahra-princess-backup-${liveJalaliClock.value.key}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('بکاپ کامل JSON دانلود شد');
}
</script>

<template>
  <!-- GATE 1: Ultra-Secure Single-Strike Password Verification -->
  <div
    v-if="!unlocked"
    dir="rtl"
    class="min-h-screen bg-[#060910] text-slate-100 flex items-center justify-center p-4 relative overflow-y-auto"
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

  <!-- GATE 2: Sovereign Command Dashboard -->
  <div
    v-else
    dir="rtl"
    @mousemove="resetIdleTimer"
    @click="resetIdleTimer"
    @keydown="resetIdleTimer"
    class="min-h-screen bg-[#060910] text-slate-100 flex flex-col overflow-y-auto"
  >
    <!-- Toast Feedback -->
    <div
      v-if="toastText"
      class="fixed top-4 left-1/2 -translate-x-1/2 z-[70] px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 text-xs font-extrabold shadow-2xl flex items-center gap-2"
    >
      <CheckCircle2 class="w-4 h-4" />
      <span>{{ toastText }}</span>
    </div>

    <!-- Top Command Header -->
    <header class="sticky top-0 z-30 border-b border-white/[0.08] bg-[#0B101B]/95 backdrop-blur-xl px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
      <div class="flex items-center gap-3 min-w-0">
        <div class="w-9 h-9 rounded-xl bg-amber-400/15 border border-amber-400/30 text-amber-400 flex items-center justify-center shrink-0">
          <ShieldCheck class="w-5 h-5" />
        </div>
        <div class="min-w-0">
          <h1 class="text-sm sm:text-base font-extrabold truncate flex items-center gap-2">
            <span>مرکز کنترل مدیریت · زهرا پرنسس</span>
            <span
              v-if="adminConfig.maintenanceMode"
              class="px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 text-[10px] font-bold"
            >
              حالت تعمیر فعال
            </span>
          </h1>
          <p class="text-[11px] text-amber-300/90 font-semibold flex items-center gap-1.5 truncate">
            <Calendar class="w-3 h-3 shrink-0" />
            <span>{{ liveJalaliClock.weekday }} {{ liveJalaliClock.fullDate }} — {{ liveJalaliClock.time }}</span>
          </p>
        </div>
      </div>

      <div class="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <button
          type="button"
          @click="exportJsonBackup"
          class="min-h-[38px] px-2.5 sm:px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs font-semibold flex items-center gap-1.5"
          title="بکاپ کامل JSON"
        >
          <FileJson class="w-3.5 h-3.5 text-amber-400" />
          <span class="hidden sm:inline">بکاپ JSON</span>
        </button>
        <button
          type="button"
          @click="exportCsvReport"
          class="min-h-[38px] px-2.5 sm:px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs font-semibold flex items-center gap-1.5"
          title="خروجی CSV"
        >
          <Download class="w-3.5 h-3.5 text-sky-400" />
          <span class="hidden sm:inline">CSV</span>
        </button>
        <button
          type="button"
          @click="lockAndExit"
          class="min-h-[38px] px-2.5 sm:px-3 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-xs font-bold flex items-center gap-1.5"
        >
          <LogOut class="w-3.5 h-3.5" />
          <span class="hidden sm:inline">قفل</span>
        </button>
      </div>
    </header>

    <!-- Primary Admin Navigation Tabs -->
    <nav class="sticky top-[61px] z-20 bg-[#080C14]/95 backdrop-blur-lg border-b border-white/[0.06] px-4 sm:px-6 py-2 overflow-x-auto">
      <div class="max-w-6xl mx-auto flex items-center gap-2 min-w-max">
        <button
          v-for="tab in [
            { id: 'overview', label: 'داشبورد', icon: LayoutDashboard },
            { id: 'users', label: `کاربران (${toPersianDigits(directoryList.length)})`, icon: Users },
            { id: 'controls', label: 'اطلاعیه و کنترل‌ها', icon: SlidersHorizontal },
            { id: 'logs', label: `گزارش‌ها و امنیت${securityAlerts.length ? ` (${toPersianDigits(securityAlerts.length)})` : ''}`, icon: ShieldAlert },
          ]"
          :key="tab.id"
          type="button"
          @click="mainTab = tab.id as typeof mainTab"
          :class="[
            'min-h-[38px] px-3.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition',
            mainTab === tab.id
              ? 'bg-amber-400 text-slate-950 shadow-sm shadow-amber-400/20'
              : 'bg-white/[0.04] text-slate-300 hover:bg-white/[0.09]',
          ]"
        >
          <component :is="tab.icon" class="w-3.5 h-3.5" />
          <span>{{ tab.label }}</span>
        </button>
      </div>
    </nav>

    <!-- Workspace Content -->
    <main class="max-w-6xl w-full mx-auto p-4 sm:p-6 space-y-5 flex-1">
      <!-- ==================== OVERVIEW TAB ==================== -->
      <template v-if="mainTab === 'overview'">
        <!-- 5 KPI Stat Grid -->
        <section class="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div class="rounded-2xl bg-[#0D131F] border border-white/[0.08] p-4">
            <div class="flex items-center justify-between text-xs text-slate-400 mb-2">
              <span>کل کاربران</span>
              <Users class="w-4 h-4 text-amber-400" />
            </div>
            <p class="text-2xl font-extrabold">{{ toPersianDigits(directoryList.length) }}</p>
            <p class="text-[10px] text-rose-400 mt-1" v-if="bannedSet.size">
              {{ toPersianDigits(bannedSet.size) }} مسدود شده
            </p>
          </div>
          <div class="rounded-2xl bg-[#0D131F] border border-white/[0.08] p-4">
            <div class="flex items-center justify-between text-xs text-slate-400 mb-2">
              <span>آنلاین الآن</span>
              <UserCheck class="w-4 h-4 text-emerald-400" />
            </div>
            <p class="text-2xl font-extrabold text-emerald-400">{{ toPersianDigits(onlineCount) }}</p>
          </div>
          <div class="rounded-2xl bg-[#0D131F] border border-white/[0.08] p-4">
            <div class="flex items-center justify-between text-xs text-slate-400 mb-2">
              <span>فعال امروز / هفته</span>
              <Activity class="w-4 h-4 text-sky-400" />
            </div>
            <p class="text-2xl font-extrabold text-sky-400">
              {{ toPersianDigits(activeTodayUsers) }}
              <span class="text-sm text-slate-400 font-bold">/ {{ toPersianDigits(activeWeekUsers) }}</span>
            </p>
          </div>
          <div class="rounded-2xl bg-[#0D131F] border border-white/[0.08] p-4">
            <div class="flex items-center justify-between text-xs text-slate-400 mb-2">
              <span>تماس‌های ثبت‌شده</span>
              <PhoneCall class="w-4 h-4 text-violet-400" />
            </div>
            <p class="text-2xl font-extrabold text-violet-400">{{ toPersianDigits(callsCount) }}</p>
          </div>
          <div class="rounded-2xl bg-[#0D131F] border border-white/[0.08] p-4 col-span-2 lg:col-span-1">
            <div class="flex items-center justify-between text-xs text-slate-400 mb-2">
              <span>هشدار رمز اشتباه</span>
              <ShieldAlert class="w-4 h-4 text-rose-400" />
            </div>
            <p class="text-2xl font-extrabold" :class="securityAlerts.length ? 'text-rose-400' : 'text-slate-200'">
              {{ toPersianDigits(securityAlerts.length) }}
            </p>
          </div>
        </section>

        <!-- 7-Day Jalali Breakdown Stacked Bar Chart -->
        <section class="rounded-2xl bg-[#0D131F] border border-white/[0.08] p-4 sm:p-5">
          <div class="flex flex-wrap items-center justify-between gap-2 mb-4">
            <h2 class="text-sm font-bold">نمودار تفکیکی ۷ روز اخیر (تقویم شمسی)</h2>
            <div class="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
              <span class="inline-flex items-center gap-1"><i class="w-2.5 h-2.5 rounded-sm bg-emerald-400 inline-block" /> ثبت‌نام</span>
              <span class="inline-flex items-center gap-1"><i class="w-2.5 h-2.5 rounded-sm bg-amber-400 inline-block" /> ورود</span>
              <span class="inline-flex items-center gap-1"><i class="w-2.5 h-2.5 rounded-sm bg-sky-400 inline-block" /> بازدید</span>
              <span class="inline-flex items-center gap-1"><i class="w-2.5 h-2.5 rounded-sm bg-violet-400 inline-block" /> تماس</span>
            </div>
          </div>

          <div class="grid grid-cols-7 gap-2 sm:gap-3 items-end h-44 pt-4">
            <div
              v-for="bar in sevenDayChart"
              :key="bar.key"
              class="flex flex-col items-center justify-end h-full gap-1.5"
              :title="`ثبت‌نام: ${bar.reg} | ورود: ${bar.login} | بازدید: ${bar.visit} | تماس: ${bar.call}`"
            >
              <span class="text-[11px] font-bold text-slate-300">{{ toPersianDigits(bar.total) }}</span>
              <div class="w-full max-w-[44px] h-28 rounded-xl bg-white/[0.04] flex flex-col justify-end overflow-hidden border border-white/[0.05]">
                <div v-if="bar.call" :style="{ height: bar.callPct + '%' }" class="w-full bg-violet-400 transition-all" />
                <div v-if="bar.visit" :style="{ height: bar.visitPct + '%' }" class="w-full bg-sky-400 transition-all" />
                <div v-if="bar.login" :style="{ height: bar.loginPct + '%' }" class="w-full bg-amber-400 transition-all" />
                <div v-if="bar.reg" :style="{ height: bar.regPct + '%' }" class="w-full bg-emerald-400 transition-all" />
                <div v-if="bar.total === 0" class="w-full h-1 bg-white/10" />
              </div>
              <span class="text-[10px] sm:text-[11px] text-slate-400 font-semibold whitespace-nowrap">{{ bar.label }}</span>
            </div>
          </div>
        </section>

        <!-- Quick Status Summary -->
        <section class="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            @click="mainTab = 'controls'"
            class="text-start rounded-2xl bg-[#0D131F] border border-white/[0.08] p-4 hover:border-amber-400/40 transition"
          >
            <p class="text-xs text-slate-400 mb-1">حالت تعمیر و به‌روزرسانی</p>
            <p class="text-sm font-extrabold" :class="adminConfig.maintenanceMode ? 'text-rose-400' : 'text-emerald-400'">
              {{ adminConfig.maintenanceMode ? 'فعال (مسدود برای کاربران)' : 'غیرفعال (عادی)' }}
            </p>
          </button>
          <button
            type="button"
            @click="mainTab = 'controls'"
            class="text-start rounded-2xl bg-[#0D131F] border border-white/[0.08] p-4 hover:border-amber-400/40 transition"
          >
            <p class="text-xs text-slate-400 mb-1">ثبت‌نام کاربر جدید</p>
            <p class="text-sm font-extrabold" :class="adminConfig.registrationOpen ? 'text-emerald-400' : 'text-amber-400'">
              {{ adminConfig.registrationOpen ? 'باز' : 'موقتاً بسته' }}
            </p>
          </button>
          <button
            type="button"
            @click="mainTab = 'controls'"
            class="text-start rounded-2xl bg-[#0D131F] border border-white/[0.08] p-4 hover:border-amber-400/40 transition"
          >
            <p class="text-xs text-slate-400 mb-1">بنر اطلاعیه سراسری</p>
            <p class="text-sm font-extrabold truncate" :class="adminConfig.bannerEnabled ? 'text-sky-400' : 'text-slate-400'">
              {{ adminConfig.bannerEnabled && adminConfig.bannerText ? adminConfig.bannerText : 'خاموش' }}
            </p>
          </button>
          <button
            type="button"
            @click="mainTab = 'controls'"
            class="text-start rounded-2xl bg-[#0D131F] border border-white/[0.08] p-4 hover:border-amber-400/40 transition"
          >
            <p class="text-xs text-slate-400 mb-1">تماس / ویس / عکس</p>
            <p class="text-xs font-bold text-slate-200 mt-1">
              {{ adminConfig.callsEnabled ? 'تماس ✓' : 'تماس ✕' }} ·
              {{ adminConfig.videoCallsEnabled ? 'تصویری ✓' : 'تصویری ✕' }} ·
              {{ adminConfig.voiceEnabled ? 'ویس ✓' : 'ویس ✕' }} ·
              {{ adminConfig.mediaEnabled ? 'عکس ✓' : 'عکس ✕' }}
            </p>
          </button>
        </section>
      </template>

      <!-- ==================== USERS TAB ==================== -->
      <template v-else-if="mainTab === 'users'">
        <section class="rounded-2xl bg-[#0D131F] border border-white/[0.08] overflow-hidden">
          <div class="p-4 border-b border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div class="flex flex-wrap items-center gap-1.5">
              <button
                v-for="f in [
                  { id: 'all', label: `همه (${toPersianDigits(directoryList.length)})` },
                  { id: 'online', label: `آنلاین (${toPersianDigits(onlineCount)})` },
                  { id: 'verified', label: 'نشان‌دار' },
                  { id: 'banned', label: `مسدود (${toPersianDigits(bannedSet.size)})` },
                ]"
                :key="f.id"
                type="button"
                @click="userFilter = f.id as typeof userFilter"
                :class="[
                  'min-h-[34px] px-3 rounded-lg text-xs font-bold transition',
                  userFilter === f.id
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-white/[0.05] text-slate-300 hover:bg-white/[0.1]',
                ]"
              >
                {{ f.label }}
              </button>
            </div>
            <div class="relative w-full sm:w-64">
              <Search class="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
              <input
                v-model="userSearchQuery"
                type="text"
                placeholder="جستجوی نام، آیدی یا بیو..."
                class="w-full min-h-[38px] ps-9 pe-3 rounded-xl bg-[#070B12] border border-white/[0.08] text-xs focus:outline-none focus:border-amber-400/50"
              />
            </div>
          </div>

          <div v-if="filteredUsers.length === 0" class="p-10 text-center text-xs text-slate-400">
            کاربری با این فیلتر پیدا نشد.
          </div>
          <div v-else class="divide-y divide-white/[0.06]">
            <div
              v-for="user in filteredUsers"
              :key="user.id"
              @click="selectedUserId = user.id; confirmDeleteUserId = null; sysMsgDraft = ''; resetPassDraft = ''; resetPassError = ''; showResetPass = false"
              class="p-3.5 sm:px-5 flex items-center justify-between gap-3 hover:bg-white/[0.03] cursor-pointer transition"
            >
              <div class="flex items-center gap-3 min-w-0">
                <AvatarBadge
                  :name="user.displayName"
                  :avatar="user.avatarDataUrl"
                  size="md"
                  :show-presence="true"
                  :online="!!presenceMap[user.id]?.online && !bannedSet.has(user.id)"
                />
                <div class="min-w-0">
                  <p class="text-sm font-bold flex items-center gap-1.5 truncate">
                    <span class="truncate">{{ user.displayName }}</span>
                    <VerifiedBadge :badge="adminConfig.badges?.[user.id]" size="sm" />
                    <span
                      v-if="bannedSet.has(user.id)"
                      class="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px] font-bold shrink-0"
                    >
                      مسدود
                    </span>
                  </p>
                  <p class="text-[11px] text-slate-400 font-latin truncate" dir="ltr">@{{ user.id }}</p>
                </div>
              </div>

              <div class="flex items-center gap-2 shrink-0">
                <div class="text-end hidden sm:block">
                  <p class="text-[11px] font-bold" :class="presenceMap[user.id]?.online && !bannedSet.has(user.id) ? 'text-emerald-400' : 'text-slate-400'">
                    {{ bannedSet.has(user.id) ? 'مسدود شده' : presenceMap[user.id]?.online ? 'آنلاین' : 'آفلاین' }}
                  </p>
                  <p class="text-[10px] text-slate-500">عضویت: {{ getJalaliParts(user.createdAt).fullDate }}</p>
                </div>
                <button
                  type="button"
                  @click.stop="toggleBan(user.id)"
                  class="min-h-[34px] px-2.5 rounded-lg text-[11px] font-bold transition"
                  :class="
                    bannedSet.has(user.id)
                      ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                      : 'bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
                  "
                >
                  {{ bannedSet.has(user.id) ? 'رفع مسدودیت' : 'مسدود' }}
                </button>
              </div>
            </div>
          </div>
        </section>
      </template>

      <!-- ==================== CONTROLS TAB ==================== -->
      <template v-else-if="mainTab === 'controls'">
        <div class="grid lg:grid-cols-2 gap-4">
          <!-- Global Announcement Banner -->
          <section class="rounded-2xl bg-[#0D131F] border border-white/[0.08] p-5 space-y-4">
            <div class="flex items-center justify-between gap-3">
              <div class="flex items-center gap-2.5">
                <div class="w-9 h-9 rounded-xl bg-sky-500/15 text-sky-400 flex items-center justify-center">
                  <Megaphone class="w-4 h-4" />
                </div>
                <div>
                  <h2 class="text-sm font-bold">بنر اطلاعیه سراسری</h2>
                  <p class="text-[11px] text-slate-400">بالای صفحه برای همه کاربران نمایش داده می‌شود</p>
                </div>
              </div>
              <button
                type="button"
                @click="updateConfig({ bannerEnabled: !adminConfig.bannerEnabled }, !adminConfig.bannerEnabled ? 'بنر فعال شد' : 'بنر خاموش شد')"
                :class="[
                  'w-12 h-7 rounded-full p-1 transition shrink-0 flex items-center',
                  adminConfig.bannerEnabled ? 'bg-emerald-500 justify-end' : 'bg-slate-700 justify-start',
                ]"
              >
                <span class="w-5 h-5 rounded-full bg-white shadow block" />
              </button>
            </div>

            <div class="flex items-center gap-2">
              <button
                v-for="tone in [
                  { id: 'info', label: 'اطلاع‌رسانی' },
                  { id: 'warning', label: 'هشدار' },
                  { id: 'success', label: 'موفقیت' },
                ]"
                :key="tone.id"
                type="button"
                @click="draftBannerTone = tone.id as typeof draftBannerTone"
                :class="[
                  'px-3 py-1.5 rounded-lg text-xs font-bold transition',
                  draftBannerTone === tone.id
                    ? tone.id === 'warning'
                      ? 'bg-amber-500 text-slate-950'
                      : tone.id === 'success'
                        ? 'bg-emerald-500 text-slate-950'
                        : 'bg-sky-500 text-slate-950'
                    : 'bg-white/[0.06] text-slate-300',
                ]"
              >
                {{ tone.label }}
              </button>
            </div>

            <textarea
              v-model="draftBannerText"
              rows="2"
              placeholder="متن اطلاعیه برای همه کاربران (مثلاً: نسخه جدید منتشر شد!)"
              class="w-full rounded-xl bg-[#070B12] border border-white/[0.08] p-3 text-xs leading-relaxed focus:outline-none focus:border-amber-400/50"
            />

            <button
              type="button"
              @click="saveBanner"
              class="w-full min-h-[40px] rounded-xl bg-amber-400 text-slate-950 text-xs font-extrabold hover:opacity-95 transition"
            >
              ذخیره و انتشار اطلاعیه
            </button>
          </section>

          <!-- Maintenance Mode -->
          <section class="rounded-2xl bg-[#0D131F] border border-white/[0.08] p-5 space-y-4">
            <div class="flex items-center justify-between gap-3">
              <div class="flex items-center gap-2.5">
                <div class="w-9 h-9 rounded-xl bg-rose-500/15 text-rose-400 flex items-center justify-center">
                  <Wrench class="w-4 h-4" />
                </div>
                <div>
                  <h2 class="text-sm font-bold">حالت تعمیر و به‌روزرسانی</h2>
                  <p class="text-[11px] text-slate-400">نمایش صفحه توقف موقت برای کاربران عادی</p>
                </div>
              </div>
              <button
                type="button"
                @click="updateConfig({ maintenanceMode: !adminConfig.maintenanceMode }, !adminConfig.maintenanceMode ? 'حالت تعمیر فعال شد' : 'حالت تعمیر غیرفعال شد')"
                :class="[
                  'w-12 h-7 rounded-full p-1 transition shrink-0 flex items-center',
                  adminConfig.maintenanceMode ? 'bg-rose-500 justify-end' : 'bg-slate-700 justify-start',
                ]"
              >
                <span class="w-5 h-5 rounded-full bg-white shadow block" />
              </button>
            </div>

            <textarea
              v-model="draftMaintenanceMsg"
              rows="3"
              placeholder="پیام صفحه تعمیر و به‌روزرسانی..."
              class="w-full rounded-xl bg-[#070B12] border border-white/[0.08] p-3 text-xs leading-relaxed focus:outline-none focus:border-amber-400/50"
            />

            <button
              type="button"
              @click="saveMaintenanceMsg"
              class="w-full min-h-[40px] rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-slate-100 text-xs font-bold transition"
            >
              ذخیره پیام صفحه تعمیر
            </button>
          </section>

          <!-- Registration & Feature Toggles -->
          <section class="lg:col-span-2 rounded-2xl bg-[#0D131F] border border-white/[0.08] p-5">
            <h2 class="text-sm font-bold mb-4">کنترل دسترسی و قابلیت‌های برنامه</h2>
            <div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div
                v-for="item in [
                  {
                    key: 'registrationOpen',
                    title: 'ثبت‌نام کاربر جدید',
                    desc: 'امکان ساخت حساب جدید برای تازه‌واردها',
                    icon: UserPlus,
                    val: adminConfig.registrationOpen,
                  },
                  {
                    key: 'callsEnabled',
                    title: 'تماس صوتی',
                    desc: 'برقراری تماس صوتی بین کاربران',
                    icon: PhoneCall,
                    val: adminConfig.callsEnabled,
                  },
                  {
                    key: 'videoCallsEnabled',
                    title: 'تماس تصویری',
                    desc: 'برقراری تماس تصویری زنده',
                    icon: Video,
                    val: adminConfig.videoCallsEnabled,
                  },
                  {
                    key: 'voiceEnabled',
                    title: 'ارسال ویس',
                    desc: 'ضبط و ارسال پیام صوتی در چت‌ها',
                    icon: Mic,
                    val: adminConfig.voiceEnabled,
                  },
                  {
                    key: 'mediaEnabled',
                    title: 'ارسال عکس',
                    desc: 'بارگذاری و ارسال تصویر در چت‌ها',
                    icon: ImageIcon,
                    val: adminConfig.mediaEnabled,
                  },
                ]"
                :key="item.key"
                class="rounded-xl bg-[#070B12] border border-white/[0.07] p-3.5 flex items-center justify-between gap-3"
              >
                <div class="flex items-center gap-2.5 min-w-0">
                  <div class="w-8 h-8 rounded-lg bg-white/[0.06] text-amber-400 flex items-center justify-center shrink-0">
                    <component :is="item.icon" class="w-4 h-4" />
                  </div>
                  <div class="min-w-0">
                    <p class="text-xs font-bold truncate">{{ item.title }}</p>
                    <p class="text-[10px] text-slate-400 truncate">{{ item.desc }}</p>
                  </div>
                </div>
                <button
                  type="button"
                  @click="
                    updateConfig(
                      { [item.key]: !item.val } as Partial<AdminConfig>,
                      `${item.title} ${!item.val ? 'فعال' : 'غیرفعال'} شد`
                    )
                  "
                  :class="[
                    'w-11 h-6 rounded-full p-0.5 transition shrink-0 flex items-center',
                    item.val ? 'bg-emerald-500 justify-end' : 'bg-slate-700 justify-start',
                  ]"
                >
                  <span class="w-5 h-5 rounded-full bg-white shadow block" />
                </button>
              </div>
            </div>
          </section>
        </div>
      </template>

      <!-- ==================== LOGS & SECURITY TAB ==================== -->
      <template v-else-if="mainTab === 'logs'">
        <!-- Locked Devices / Intrusion Alerts Panel -->
        <section class="rounded-2xl bg-[#0D131F] border border-rose-500/20 overflow-hidden">
          <div class="p-4 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <ShieldAlert class="w-4 h-4 text-rose-400" />
              <h2 class="text-sm font-bold">دستگاه‌های قفل‌شده و هشدارهای امنیتی ({{ toPersianDigits(securityAlerts.length) }})</h2>
            </div>
            <button
              type="button"
              @click="unlockAllDevices"
              class="min-h-[34px] px-3 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-xs font-bold flex items-center gap-1.5"
            >
              <Unlock class="w-3.5 h-3.5" />
              <span>رفع قفل همه دستگاه‌ها</span>
            </button>
          </div>
          <div v-if="securityAlerts.length === 0" class="p-6 text-center text-xs text-slate-400">
            هیچ هشدار رمز اشتباه یا دستگاه قفل‌شده‌ای ثبت نشده است.
          </div>
          <div v-else class="divide-y divide-white/[0.06]">
            <div
              v-for="alert in securityAlerts"
              :key="alert.eventId"
              class="p-3.5 sm:px-5 flex flex-wrap items-center justify-between gap-3"
            >
              <div class="min-w-0">
                <p class="text-xs font-bold text-rose-300">{{ alert.device }} · {{ alert.screen }}</p>
                <p class="text-[11px] text-slate-400">{{ getJalaliParts(alert.timestamp).fullDateTime }}</p>
              </div>
              <button
                type="button"
                @click="unlockSingleAlert(alert.eventId)"
                class="min-h-[32px] px-3 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-[11px] font-bold flex items-center gap-1"
              >
                <Unlock class="w-3 h-3" />
                <span>رفع قفل / حذف هشدار</span>
              </button>
            </div>
          </div>
        </section>

        <!-- Log Cleanup Controls -->
        <section class="rounded-2xl bg-[#0D131F] border border-white/[0.08] p-4 flex flex-wrap items-center justify-between gap-3">
          <div class="text-xs text-slate-300 font-semibold">پاکسازی لاگ‌های قدیمی و هشدارها</div>
          <div class="flex flex-wrap items-center gap-2">
            <button
              v-for="m in [
                { id: '7d', label: 'قدیمی‌تر از ۷ روز' },
                { id: '30d', label: 'قدیمی‌تر از ۳۰ روز' },
                { id: 'alerts', label: 'پاک کردن هشدارها' },
              ]"
              :key="m.id"
              type="button"
              @click="confirmCleanupMode = m.id as typeof confirmCleanupMode"
              class="min-h-[34px] px-3 rounded-lg bg-white/[0.06] hover:bg-rose-500/20 hover:text-rose-300 text-xs font-bold flex items-center gap-1.5 transition"
            >
              <Trash2 class="w-3.5 h-3.5" />
              <span>{{ m.label }}</span>
            </button>
          </div>
          <div
            v-if="confirmCleanupMode"
            class="w-full rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
          >
            <span class="text-rose-200 font-bold">آیا از پاکسازی دائمی این گزارش‌ها مطمئن هستید؟</span>
            <div class="flex items-center gap-2">
              <button
                type="button"
                @click="runLogCleanup(confirmCleanupMode)"
                class="px-3 py-1.5 rounded-lg bg-rose-500 text-white font-bold"
              >
                بله، پاک کن
              </button>
              <button
                type="button"
                @click="confirmCleanupMode = null"
                class="px-3 py-1.5 rounded-lg bg-white/10 text-slate-200 font-bold"
              >
                انصراف
              </button>
            </div>
          </div>
        </section>

        <!-- Audit Log Table -->
        <section class="rounded-2xl bg-[#0D131F] border border-white/[0.08] overflow-hidden">
          <div class="p-4 border-b border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div class="flex flex-wrap items-center gap-1.5">
              <button
                v-for="tab in [
                  { id: 'all', label: 'همه' },
                  { id: 'auth', label: 'ورود و ثبت‌نام' },
                  { id: 'visit', label: 'بازدیدها' },
                  { id: 'call', label: 'تماس‌ها' },
                  { id: 'security', label: 'هشدارها' },
                ]"
                :key="tab.id"
                type="button"
                @click="logFilter = tab.id as typeof logFilter"
                :class="[
                  'min-h-[34px] px-3 rounded-lg text-xs font-bold transition',
                  logFilter === tab.id
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-white/[0.05] text-slate-300 hover:bg-white/[0.1]',
                ]"
              >
                {{ tab.label }}
              </button>
            </div>
            <div class="relative w-full sm:w-64">
              <Search class="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
              <input
                v-model="searchQuery"
                type="text"
                placeholder="جستجو در گزارش‌ها..."
                class="w-full min-h-[38px] ps-9 pe-3 rounded-xl bg-[#070B12] border border-white/[0.08] text-xs focus:outline-none focus:border-amber-400/50"
              />
            </div>
          </div>

          <div v-if="filteredEntries.length === 0" class="p-10 text-center text-xs text-slate-400">
            هیچ گزارشی یافت نشد.
          </div>
          <div v-else class="divide-y divide-white/[0.06] max-h-[520px] overflow-y-auto">
            <div
              v-for="entry in filteredEntries"
              :key="entry.eventId"
              class="p-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div class="min-w-0">
                <p class="text-xs font-bold flex items-center gap-2 flex-wrap">
                  <span :class="eventColorClass(entry.type)">{{ eventLabel(entry.type) }}</span>
                  <span class="text-slate-100">{{ entry.displayName }}</span>
                  <span v-if="entry.userId && entry.userId !== 'intruder'" class="text-[11px] font-latin text-slate-400" dir="ltr">
                    @{{ entry.userId }}
                  </span>
                </p>
                <p class="text-[11px] text-slate-400 mt-0.5">{{ entry.device }} · {{ entry.screen }}</p>
              </div>
              <span class="text-[11px] text-slate-300 font-semibold shrink-0">
                {{ getJalaliParts(entry.timestamp).fullDateTime }}
              </span>
            </div>
          </div>
        </section>
      </template>
    </main>

    <!-- ==================== DETAILED USER PROFILE MODAL ==================== -->
    <div
      v-if="selectedUser"
      class="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      @click.self="selectedUserId = null; confirmDeleteUserId = null; resetPassDraft = ''; resetPassError = ''; showResetPass = false"
    >
      <div class="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-3xl bg-[#0D131F] border border-white/[0.1] p-5 space-y-4 shadow-2xl">
        <div class="flex items-center justify-between">
          <h3 class="text-sm font-extrabold">جزئیات و مدیریت کاربر</h3>
          <button
            type="button"
            @click="selectedUserId = null; confirmDeleteUserId = null; resetPassDraft = ''; resetPassError = ''; showResetPass = false"
            class="w-8 h-8 rounded-xl bg-white/[0.06] flex items-center justify-center text-slate-300 hover:bg-white/[0.12]"
          >
            <X class="w-4 h-4" />
          </button>
        </div>

        <div class="flex flex-col items-center text-center gap-2 pt-1">
          <AvatarBadge
            :name="selectedUser.displayName"
            :avatar="selectedUser.avatarDataUrl"
            size="xl"
            :show-presence="true"
            :online="!!presenceMap[selectedUser.id]?.online && !bannedSet.has(selectedUser.id)"
          />
          <h4 class="text-base font-extrabold flex items-center gap-1.5">
            <span>{{ selectedUser.displayName }}</span>
            <VerifiedBadge :badge="adminConfig.badges?.[selectedUser.id]" size="md" />
          </h4>
          <p class="text-xs font-latin text-slate-400" dir="ltr">@{{ selectedUser.id }}</p>
          <p v-if="selectedUser.bio" class="text-xs text-slate-300 leading-relaxed bg-white/[0.04] rounded-xl px-3 py-2 w-full">
            {{ selectedUser.bio }}
          </p>
          <div class="flex flex-wrap items-center justify-center gap-2 text-[11px] text-slate-400">
            <span>عضویت: {{ getJalaliParts(selectedUser.createdAt).fullDate }}</span>
            <span>·</span>
            <span v-if="presenceMap[selectedUser.id]?.online && !bannedSet.has(selectedUser.id)" class="text-emerald-400 font-bold">آنلاین الآن</span>
            <span v-else-if="presenceMap[selectedUser.id]?.lastSeen">
              آخرین بازدید: {{ getJalaliParts(presenceMap[selectedUser.id].lastSeen).fullDateTime }}
            </span>
          </div>
        </div>

        <!-- Badges -->
        <div class="grid grid-cols-2 gap-2">
          <button
            type="button"
            @click="setBadge(selectedUser.id, 'verified')"
            :class="[
              'min-h-[40px] rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition',
              adminConfig.badges?.[selectedUser.id] === 'verified'
                ? 'bg-sky-500/20 border-sky-400/50 text-sky-300'
                : 'bg-white/[0.04] border-white/[0.08] text-slate-300',
            ]"
          >
            <BadgeCheck class="w-4 h-4" />
            <span>تیک تأیید</span>
          </button>
          <button
            type="button"
            @click="setBadge(selectedUser.id, 'admin')"
            :class="[
              'min-h-[40px] rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition',
              adminConfig.badges?.[selectedUser.id] === 'admin'
                ? 'bg-amber-400/20 border-amber-400/50 text-amber-300'
                : 'bg-white/[0.04] border-white/[0.08] text-slate-300',
            ]"
          >
            <Crown class="w-4 h-4" />
            <span>نشان مدیر</span>
          </button>
        </div>

        <!-- Direct System Message -->
        <div class="space-y-2 pt-2 border-t border-white/[0.07]">
          <label class="text-xs font-bold text-slate-300 block">ارسال پیام مستقیم سیستمی از طرف مدیریت</label>
          <div class="flex gap-2">
            <input
              v-model="sysMsgDraft"
              type="text"
              placeholder="متن پیام رسمی برای این کاربر..."
              @keydown.enter.prevent="handleSendSystemMessage"
              class="flex-1 min-h-[40px] px-3 rounded-xl bg-[#070B12] border border-white/[0.08] text-xs focus:outline-none focus:border-amber-400/50"
            />
            <button
              type="button"
              @click="handleSendSystemMessage"
              :disabled="!sysMsgDraft.trim()"
              class="min-h-[40px] px-3.5 rounded-xl bg-amber-400 text-slate-950 font-bold text-xs flex items-center gap-1 disabled:opacity-40"
            >
              <Send class="w-3.5 h-3.5" />
              <span>ارسال</span>
            </button>
          </div>
        </div>

        <!-- Secure Admin Password Reset (Hash Only) -->
        <div class="space-y-2 pt-2 border-t border-white/[0.07]">
          <label class="text-xs font-bold text-slate-300 flex items-center gap-1.5">
            <KeyRound class="w-3.5 h-3.5 text-cyan-400" />
            <span>بازنشانی رمز عبور کاربر</span>
          </label>
          <p class="text-[10px] text-slate-400 leading-relaxed">
            رمز قبلی قابل مشاهده نیست. رمز جدید به‌صورت رمزنگاری‌شده (هش یک‌طرفه) جایگزین می‌شود.
          </p>
          <div class="flex gap-2">
            <div class="relative flex-1">
              <input
                v-model="resetPassDraft"
                :type="showResetPass ? 'text' : 'password'"
                dir="ltr"
                autocomplete="new-password"
                placeholder="New password (min 4)"
                @keydown.enter.prevent="handleResetUserPassword"
                class="w-full min-h-[40px] ps-3 pe-10 rounded-xl bg-[#070B12] border border-white/[0.08] text-xs font-latin focus:outline-none focus:border-cyan-400/50"
              />
              <button
                type="button"
                @click="showResetPass = !showResetPass"
                class="absolute inset-y-0 end-0 w-9 flex items-center justify-center text-slate-400 hover:text-slate-200"
                aria-label="Toggle password visibility"
              >
                <EyeOff v-if="showResetPass" class="w-3.5 h-3.5" />
                <Eye v-else class="w-3.5 h-3.5" />
              </button>
            </div>
            <button
              type="button"
              @click="handleResetUserPassword"
              :disabled="resetPassDraft.trim().length < 4"
              class="min-h-[40px] px-3.5 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-cyan-300 font-bold text-xs flex items-center gap-1 disabled:opacity-40 shrink-0"
            >
              <KeyRound class="w-3.5 h-3.5" />
              <span>ثبت</span>
            </button>
          </div>
          <p v-if="resetPassError" class="text-[11px] text-rose-400 font-semibold">{{ resetPassError }}</p>
        </div>

        <!-- Moderation Actions -->
        <div class="grid grid-cols-2 gap-2 pt-2 border-t border-white/[0.07]">
          <button
            type="button"
            @click="toggleBan(selectedUser.id)"
            :class="[
              'min-h-[42px] rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition',
              bannedSet.has(selectedUser.id)
                ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                : 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30',
            ]"
          >
            <Ban class="w-4 h-4" />
            <span>{{ bannedSet.has(selectedUser.id) ? 'رفع مسدودیت' : 'مسدود کردن' }}</span>
          </button>
          <button
            type="button"
            @click="confirmDeleteUserId = selectedUser.id"
            class="min-h-[42px] rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-xs font-bold flex items-center justify-center gap-1.5 transition"
          >
            <Trash2 class="w-4 h-4" />
            <span>حذف حساب</span>
          </button>
        </div>

        <div
          v-if="confirmDeleteUserId === selectedUser.id"
          class="rounded-xl bg-rose-500/15 border border-rose-500/30 p-3 text-xs space-y-2"
        >
          <p class="font-bold text-rose-200">حساب @{{ selectedUser.id }} برای همیشه از لیست حذف شود؟</p>
          <div class="flex gap-2">
            <button
              type="button"
              @click="handleConfirmDeleteUser(selectedUser.id)"
              class="flex-1 min-h-[36px] rounded-lg bg-rose-500 text-white font-bold"
            >
              تأیید حذف
            </button>
            <button
              type="button"
              @click="confirmDeleteUserId = null"
              class="flex-1 min-h-[36px] rounded-lg bg-white/10 text-slate-200 font-bold"
            >
              انصراف
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
