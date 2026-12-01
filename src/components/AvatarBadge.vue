<script setup lang="ts">
import { computed } from 'vue';
import { getInitials } from '../services/crypto';

const props = withDefaults(
  defineProps<{
    name: string;
    avatar?: string;
    size?: 'sm' | 'md' | 'lg' | 'xl';
    online?: boolean;
    showPresence?: boolean;
    isSaved?: boolean;
  }>(),
  {
    avatar: '',
    size: 'md',
    online: false,
    showPresence: false,
    isSaved: false,
  }
);

const sizeClasses = computed(() => {
  switch (props.size) {
    case 'sm':
      return 'w-9 h-9 text-xs';
    case 'lg':
      return 'w-14 h-14 text-base';
    case 'xl':
      return 'w-20 h-20 text-xl';
    default:
      return 'w-11 h-11 text-sm';
  }
});

const dotClasses = computed(() => {
  switch (props.size) {
    case 'sm':
      return 'w-2.5 h-2.5 border-[1.5px]';
    case 'lg':
    case 'xl':
      return 'w-3.5 h-3.5 border-2';
    default:
      return 'w-3 h-3 border-2';
  }
});

const initials = computed(() => getInitials(props.name));
</script>

<template>
  <div class="relative inline-flex shrink-0 items-center justify-center">
    <div
      :class="[
        sizeClasses,
        'rounded-full overflow-hidden flex items-center justify-center font-bold select-none ring-1 ring-black/10 dark:ring-white/10',
        isSaved
          ? 'accent-bg'
          : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-amber-300',
      ]"
    >
      <img
        v-if="avatar"
        :src="avatar"
        :alt="name"
        referrerPolicy="no-referrer"
        class="w-full h-full object-cover"
      />
      <span v-else>{{ isSaved ? '★' : initials }}</span>
    </div>
    <span
      v-if="showPresence && online"
      :class="[
        dotClasses,
        'absolute bottom-0 end-0 rounded-full bg-emerald-500 border-white dark:border-[#131A26]',
      ]"
      aria-label="Online"
    />
  </div>
</template>
