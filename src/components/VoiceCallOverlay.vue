<script setup lang="ts">
import { computed } from 'vue';
import { Mic, MicOff, Phone, PhoneOff, Volume2, VolumeX } from 'lucide-vue-next';
import AvatarBadge from './AvatarBadge.vue';
import { formatDuration } from '../services/crypto';
import { COPY } from '../services/i18n';
import type { ActiveCallState, AppLang } from '../types/chat';

const props = defineProps<{
  lang: AppLang;
  callState: ActiveCallState;
}>();

const emit = defineEmits<{
  (e: 'accept'): void;
  (e: 'decline'): void;
  (e: 'hangup'): void;
  (e: 'toggle-mute'): void;
  (e: 'toggle-speaker'): void;
}>();

const t = computed(() => COPY[props.lang]);

const statusLabel = computed(() => {
  switch (props.callState.phase) {
    case 'calling':
      return t.value.calling;
    case 'ringing':
      return t.value.ringing;
    case 'connected':
      return t.value.callConnected;
    case 'ended':
      return t.value.callEnded;
    default:
      return '';
  }
});
</script>

<template>
  <div
    v-if="callState.phase !== 'idle'"
    class="fixed inset-0 z-50 bg-[#070B12]/95 backdrop-blur-xl text-white flex flex-col items-center justify-between p-6 pt-14 pb-12"
  >
    <!-- Top Info -->
    <div class="text-center space-y-1.5">
      <p class="text-xs font-bold accent-text tracking-wide">{{ statusLabel }}</p>
      <p v-if="callState.phase === 'connected'" class="text-2xl font-mono-num font-bold">
        {{ formatDuration(callState.durationSec) }}
      </p>
    </div>

    <!-- Center Avatar & Live Audio Waveform -->
    <div class="flex flex-col items-center space-y-5">
      <div class="relative p-3 rounded-full ring-2 ring-amber-400/30">
        <AvatarBadge :name="callState.peerName" :avatar="callState.peerAvatar" size="xl" />
      </div>

      <div class="text-center">
        <h2 class="text-2xl font-extrabold">{{ callState.peerName }}</h2>
        <p class="text-sm text-slate-400 font-latin mt-0.5" dir="ltr">@{{ callState.peerId }}</p>
      </div>

      <!-- Real-time Audio Spectrum -->
      <div class="h-12 flex items-center gap-1.5 px-4">
        <div
          v-for="(bar, i) in callState.spectrum"
          :key="i"
          class="w-1.5 rounded-full accent-bg transition-all duration-75"
          :style="{ height: `${Math.max(8, Math.round(bar * 0.42))}px` }"
        />
      </div>

      <p v-if="callState.errorMsg" class="text-xs text-rose-400 bg-rose-500/15 px-4 py-2 rounded-xl max-w-xs text-center">
        {{ callState.errorMsg }}
      </p>
    </div>

    <!-- Bottom Controls -->
    <div v-if="callState.phase === 'ringing'" class="flex items-center gap-8">
      <button
        type="button"
        @click="emit('decline')"
        class="w-16 h-16 rounded-full bg-rose-500 hover:bg-rose-600 text-white flex items-center justify-center shadow-lg active:scale-95 transition"
        :aria-label="t.declineCall"
      >
        <PhoneOff class="w-7 h-7" />
      </button>

      <button
        type="button"
        @click="emit('accept')"
        class="w-16 h-16 rounded-full bg-emerald-500 hover:bg-emerald-600 text-white flex items-center justify-center shadow-lg active:scale-95 transition"
        :aria-label="t.acceptCall"
      >
        <Phone class="w-7 h-7" />
      </button>
    </div>

    <div v-else class="flex items-center gap-5">
      <button
        type="button"
        @click="emit('toggle-mute')"
        class="w-14 h-14 rounded-full flex items-center justify-center transition"
        :class="callState.muted ? 'bg-white text-slate-900' : 'bg-white/10 hover:bg-white/20'"
        :aria-label="callState.muted ? t.unmuteMic : t.muteMic"
      >
        <MicOff v-if="callState.muted" class="w-6 h-6" />
        <Mic v-else class="w-6 h-6" />
      </button>

      <button
        type="button"
        @click="emit('hangup')"
        class="w-16 h-16 rounded-full bg-rose-500 hover:bg-rose-600 text-white flex items-center justify-center shadow-xl active:scale-95 transition"
        :aria-label="t.endCall"
      >
        <PhoneOff class="w-7 h-7" />
      </button>

      <button
        type="button"
        @click="emit('toggle-speaker')"
        class="w-14 h-14 rounded-full flex items-center justify-center transition"
        :class="callState.speakerBoost ? 'accent-bg' : 'bg-white/10 hover:bg-white/20'"
        :aria-label="callState.speakerBoost ? t.speakerOn : t.speakerNormal"
      >
        <Volume2 v-if="callState.speakerBoost" class="w-6 h-6" />
        <VolumeX v-else class="w-6 h-6" />
      </button>
    </div>
  </div>
</template>
