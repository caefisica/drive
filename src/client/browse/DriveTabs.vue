<script setup lang="ts">
import { Link } from "@void/vue";
import type { DriveSummary } from "#src/shared/drive";

defineProps<{ drives: DriveSummary[]; driveIdx: number }>();
</script>

<template>
  <nav v-if="drives.length > 1" class="drive-tabs" aria-label="Drives">
    <Link
      v-for="d in drives"
      :key="d.id"
      :href="`/${d.id}/`"
      :aria-current="d.id === driveIdx ? 'page' : undefined"
      :class="['drive-tab', d.id === driveIdx ? 'drive-tab--active' : null]"
    >
      {{ d.name }}
    </Link>
  </nav>
</template>

<style scoped>
.drive-tabs {
  display: flex;
  gap: 0.5rem;
  overflow-x: auto;
  padding-inline: 1rem;
  margin-inline: -1rem;
}

.drive-tab {
  display: inline-flex;
  flex: none;
  align-items: center;
  min-height: 2.25rem;
  padding-inline: 0.75rem;
  border: 1px solid transparent;
  border-radius: 0.5rem;
  color: var(--fg-muted);
  font-family: var(--font-mono);
  font-size: 0.875rem;
  line-height: 1.25rem;
  white-space: nowrap;
  transition:
    border-color 150ms,
    background-color 150ms,
    color 150ms;
}

.drive-tab:hover {
  background: var(--bg-subtle);
  color: var(--fg);
}

.drive-tab:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.drive-tab--active {
  border-color: color-mix(in oklch, var(--accent) 30%, transparent);
  background: color-mix(in oklch, var(--accent) 10%, transparent);
  color: var(--fg);
}

@media (min-width: 640px) {
  .drive-tabs {
    padding-inline: 0;
    margin-inline: 0;
  }
}

@media (pointer: coarse), (max-width: 767px) {
  .drive-tab {
    min-height: 2.75rem;
    padding-inline: 1rem;
  }
}
</style>
