<script setup lang="ts">
import { computed, ref, onUnmounted } from 'vue';
import { Phone, PhoneIncoming, PhoneOutgoing, PhoneMissed, Mic, MicOff } from 'lucide-vue-next';
import AvatarBadge from './AvatarBadge.vue';
import { formatClockTime, formatDuration } from '../services/crypto';
import { COPY } from '../services/i18n';
import type { AppLang, CallRecord } from '../types/chat';

const props = defineProps<{
  lang: AppLang;
  calls: CallRecord[];
}>();

const emit = defineEmits<{
  (e: 'call-peer', peerId: string): void;
}>();

const t = computed(() => COPY[props.lang]);

// Built-in real Mic Level Tester
const testingMic = ref(false);
const micLevels = ref<number[]>(Array(12).fill(14));
const micErr = ref('');
let testStream: MediaStream | null = null;
let testCtx: AudioContext | null = null;
let testTimer: number | null = null;

async function toggleMicTest() {
  micErr.value = '';
  if (testingMic.value) {
    stopMicTest();
    return;
  }
  try {
    testStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    testCtx = new AudioCtx();
    const src = testCtx.createMediaStreamSource(testStream);
    const analyser = testCtx.createAnalyser();
    analyser.fftSize = 32;
    src.connect(analyser);
    const arr = new Uint8Array(analyser.frequencyBinCount);
    testingMic.value = true;

    testTimer = window.setInterval(() => {
      analyser.getByteFrequencyData(arr);
      micLevels.value = Array.from({ length: 12 }, (_, i) => {
        const v = arr[i % arr.length] ?? 0;
        return Math.max(12, Math.min(100, Math.round((v / 255) * 100)));
      });
    }, 80);
  } catch {
    micErr.value = props.lang === 'fa' ? 'اجازه دسترسی به میکروفون داده نشد.' : 'Microphone permission denied.';
  }
}

function stopMicTest() {
  testingMic.value = false;
  micLevels.value = Array(12).fill(14);
  if (testTimer) {
    window.clearInterval(testTimer);
    testTimer = null;
  }
  if (testCtx) {
    testCtx.close().catch(() => {});
    testCtx = null;
  }
  if (testStream) {
    testStream.getTracks().forEach((tr) => tr.stop());
    testStream = null;
  }
}

onUnmounted(() => stopMicTest());
</script>

<template>
  <div class="h-full overflow-y-auto p-4 sm:p-6 max-w-3xl mx-auto space-y-5">
    <!-- Live Mic Check Card -->
    <section class="rounded-3xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 p-4 sm:p-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-sm font-bold">{{ t.testMic }}</h2>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {{ testingMic ? t.testingMic : (lang === 'fa' ? 'پیش از تماس صوتی زنده، سلامت میکروفون خود را بررسی کنید' : 'Verify microphone input before live WebRTC calls') }}
          </p>
        </div>
        <button
          type="button"
          @click="toggleMicTest"
          class="min-h-[44px] px-4 rounded-xl text-xs font-bold flex items-center gap-2 transition"
          :class="testingMic ? 'bg-rose-500 text-white' : 'accent-bg'"
        >
          <MicOff v-if="testingMic" class="w-4 h-4" />
          <Mic v-else class="w-4 h-4" />
          <span>{{ testingMic ? t.stopTestMic : t.testMic }}</span>
        </button>
      </div>

      <div class="mt-4 h-12 rounded-2xl bg-slate-100 dark:bg-[#0B0F17] px-4 flex items-center justify-center gap-1.5">
        <div
          v-for="(val, idx) in micLevels"
          :key="idx"
          class="w-2 rounded-full transition-all duration-75"
          :class="testingMic ? 'accent-bg' : 'bg-slate-300 dark:bg-slate-700'"
          :style="{ height: `${Math.max(18, val * 0.36)}px` }"
        />
      </div>
      <p v-if="micErr" class="text-xs text-rose-500 mt-2">{{ micErr }}</p>
    </section>

    <!-- Call History -->
    <section class="rounded-3xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 overflow-hidden">
      <div class="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
        <h2 class="text-sm font-bold">{{ t.tabCalls }}</h2>
        <span class="text-xs text-slate-400 font-mono-num">{{ calls.length }}</span>
      </div>

      <div v-if="calls.length === 0" class="p-10 text-center">
        <p class="text-sm font-semibold text-slate-500">{{ t.emptyCalls }}</p>
      </div>

      <div v-else class="divide-y divide-slate-100 dark:divide-slate-800/70">
        <div
          v-for="call in calls"
          :key="call.id"
          class="flex items-center justify-between gap-3 px-4 py-3.5 min-h-[68px]"
        >
          <div class="flex items-center gap-3 min-w-0">
            <AvatarBadge :name="call.peerName" :avatar="call.peerAvatar" />
            <div class="min-w-0">
              <p class="text-sm font-bold truncate">{{ call.peerName }}</p>
              <div class="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                <PhoneMissed v-if="call.outcome === 'missed' || call.outcome === 'declined'" class="w-3.5 h-3.5 text-rose-500" />
                <PhoneIncoming v-else-if="call.direction === 'incoming'" class="w-3.5 h-3.5 text-emerald-500" />
                <PhoneOutgoing v-else class="w-3.5 h-3.5 accent-text" />
                <span class="font-mono-num">{{ formatClockTime(call.timestamp, lang) }}</span>
                <template v-if="call.durationSec > 0">
                  <span>·</span>
                  <span class="font-mono-num">{{ formatDuration(call.durationSec) }}</span>
                </template>
              </div>
            </div>
          </div>

          <button
            type="button"
            @click="emit('call-peer', call.peerId)"
            class="min-w-[44px] min-h-[44px] rounded-xl accent-soft-bg accent-text flex items-center justify-center hover:opacity-90 shrink-0"
            :aria-label="t.voiceCall"
          >
            <Phone class="w-4 h-4" />
          </button>
        </div>
      </div>
    </section>
  </div>
</template>
