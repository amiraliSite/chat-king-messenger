<script setup lang="ts">
import { computed, ref, watchEffect } from 'vue';
import {
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  RefreshCw,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from 'lucide-vue-next';
import AvatarBadge from './AvatarBadge.vue';
import { formatDuration } from '../services/crypto';
import { COPY } from '../services/i18n';
import type { ActiveCallState, AppLang } from '../types/chat';

const props = defineProps<{
  lang: AppLang;
  callState: ActiveCallState;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
}>();

const emit = defineEmits<{
  (e: 'accept'): void;
  (e: 'decline'): void;
  (e: 'hangup'): void;
  (e: 'toggle-mute'): void;
  (e: 'toggle-speaker'): void;
  (e: 'toggle-camera'): void;
  (e: 'switch-camera'): void;
}>();

const t = computed(() => COPY[props.lang]);
const isVideo = computed(() => props.callState.callType === 'video');
const localVideoEl = ref<HTMLVideoElement | null>(null);
const remoteVideoEl = ref<HTMLVideoElement | null>(null);

watchEffect(() => {
  if (localVideoEl.value && localVideoEl.value.srcObject !== props.localStream) {
    localVideoEl.value.srcObject = props.localStream;
    if (props.localStream) localVideoEl.value.play().catch(() => {});
  }
});

watchEffect(() => {
  if (remoteVideoEl.value && remoteVideoEl.value.srcObject !== props.remoteStream) {
    remoteVideoEl.value.srcObject = props.remoteStream;
    if (props.remoteStream) remoteVideoEl.value.play().catch(() => {});
  }
});

const statusLabel = computed(() => {
  switch (props.callState.phase) {
    case 'calling':
      return t.value.calling;
    case 'ringing':
      return isVideo.value ? t.value.ringingVideo : t.value.ringing;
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
    class="fixed inset-0 z-50 bg-[#070B12] text-white flex flex-col items-center justify-between overflow-hidden"
  >
    <!-- Full-bleed Remote Video Stream (Video Calls) -->
    <video
      v-if="isVideo && remoteStream"
      ref="remoteVideoEl"
      autoplay
      muted
      playsinline
      class="absolute inset-0 w-full h-full object-cover z-0"
    />
    <div
      v-if="isVideo && remoteStream"
      class="absolute inset-0 bg-gradient-to-b from-black/60 via-transparent to-black/70 pointer-events-none z-0"
    />

    <!-- Local PiP Preview (Video Calls) -->
    <video
      v-if="isVideo && localStream && !callState.cameraOff"
      ref="localVideoEl"
      autoplay
      muted
      playsinline
      class="absolute top-16 end-4 w-24 h-36 sm:w-32 sm:h-44 rounded-2xl object-cover border-2 border-white/30 shadow-2xl z-20 -scale-x-100 bg-black"
    />

    <!-- Top Info -->
    <div class="relative z-10 w-full text-center space-y-1 pt-12 px-6">
      <p class="text-xs font-bold accent-text tracking-wide flex items-center justify-center gap-1.5">
        <Video v-if="isVideo" class="w-3.5 h-3.5" />
        <span>{{ statusLabel }}</span>
      </p>
      <p v-if="callState.phase === 'connected'" class="text-2xl font-mono-num font-bold drop-shadow">
        {{ formatDuration(callState.durationSec) }}
      </p>
      <div v-if="isVideo && remoteStream" class="pt-0.5">
        <h2 class="text-base font-extrabold drop-shadow">{{ callState.peerName }}</h2>
      </div>
    </div>

    <!-- Center Avatar & Live Audio Waveform (hidden when remote video is playing) -->
    <div
      v-if="!(isVideo && remoteStream)"
      class="relative z-10 flex flex-col items-center space-y-5 px-6"
    >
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

    <div v-else class="relative z-10 flex-1" />

    <!-- Bottom Controls -->
    <div v-if="callState.phase === 'ringing'" class="relative z-10 flex items-center gap-8 pb-12">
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
        <Video v-if="isVideo" class="w-7 h-7" />
        <Phone v-else class="w-7 h-7" />
      </button>
    </div>

    <div v-else class="relative z-10 flex flex-wrap items-center justify-center gap-3.5 sm:gap-4 px-4 pb-12">
      <button
        type="button"
        @click="emit('toggle-mute')"
        class="w-13 h-13 sm:w-14 sm:h-14 rounded-full flex items-center justify-center transition backdrop-blur-md"
        :class="callState.muted ? 'bg-white text-slate-900' : 'bg-white/15 hover:bg-white/25'"
        :aria-label="callState.muted ? t.unmuteMic : t.muteMic"
      >
        <MicOff v-if="callState.muted" class="w-5 h-5 sm:w-6 sm:h-6" />
        <Mic v-else class="w-5 h-5 sm:w-6 sm:h-6" />
      </button>

      <button
        v-if="isVideo"
        type="button"
        @click="emit('toggle-camera')"
        class="w-13 h-13 sm:w-14 sm:h-14 rounded-full flex items-center justify-center transition backdrop-blur-md"
        :class="callState.cameraOff ? 'bg-white text-slate-900' : 'bg-white/15 hover:bg-white/25'"
        :aria-label="callState.cameraOff ? t.cameraOn : t.cameraOff"
      >
        <VideoOff v-if="callState.cameraOff" class="w-5 h-5 sm:w-6 sm:h-6" />
        <Video v-else class="w-5 h-5 sm:w-6 sm:h-6" />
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
        v-if="isVideo"
        type="button"
        @click="emit('switch-camera')"
        class="w-13 h-13 sm:w-14 sm:h-14 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center transition backdrop-blur-md"
        :aria-label="t.switchCamera"
      >
        <RefreshCw class="w-5 h-5" />
      </button>

      <button
        type="button"
        @click="emit('toggle-speaker')"
        class="w-13 h-13 sm:w-14 sm:h-14 rounded-full flex items-center justify-center transition backdrop-blur-md"
        :class="callState.speakerBoost ? 'accent-bg' : 'bg-white/15 hover:bg-white/25'"
        :aria-label="callState.speakerBoost ? t.speakerOn : t.speakerNormal"
      >
        <Volume2 v-if="callState.speakerBoost" class="w-5 h-5 sm:w-6 sm:h-6" />
        <VolumeX v-else class="w-5 h-5 sm:w-6 sm:h-6" />
      </button>
    </div>
  </div>
</template>
