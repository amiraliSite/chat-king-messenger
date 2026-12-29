<script setup lang="ts">
import { BadgeCheck, Crown } from 'lucide-vue-next';
import type { AdminBadgeType } from '../types/chat';

defineProps<{
  badge?: AdminBadgeType;
  size?: 'xs' | 'sm' | 'md';
}>();
</script>

<template>
  <span
    v-if="badge === 'admin'"
    class="inline-flex items-center shrink-0 text-amber-400"
    title="مدیر برنامه"
  >
    <Crown
      :class="size === 'xs' ? 'w-3 h-3' : size === 'md' ? 'w-4 h-4' : 'w-3.5 h-3.5'"
    />
  </span>
  <span
    v-else-if="badge === 'verified'"
    class="inline-flex items-center shrink-0 text-sky-400"
    title="تأیید شده"
  >
    <BadgeCheck
      :class="size === 'xs' ? 'w-3 h-3' : size === 'md' ? 'w-4 h-4' : 'w-3.5 h-3.5'"
    />
  </span>
</template>
