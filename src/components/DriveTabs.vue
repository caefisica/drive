<script setup lang="ts">
import { Link } from "@void/vue";
import type { DriveSummary } from "#src/config";

defineProps<{ drives: DriveSummary[]; driveIdx: number }>();
</script>

<template>
  <nav
    v-if="drives.length > 1"
    class="flex gap-1 overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0"
    aria-label="Drives"
  >
    <Link
      v-for="d in drives"
      :key="d.id"
      :href="`/${d.slug}/`"
      :aria-current="d.id === driveIdx ? 'page' : undefined"
      :class="[
        'drive-tab',
        d.id === driveIdx
          ? 'bg-accent/10 text-fg border-accent/30'
          : 'text-fg-muted hover:text-fg hover:bg-bg-subtle border-transparent',
      ]"
    >
      {{ d.name }}
    </Link>
  </nav>
</template>
