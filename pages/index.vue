<script setup lang="ts">
import type { Props } from "./index.server";
import BrowsePage from "#src/components/BrowsePage.vue";

defineProps<Props>();
</script>

<template>
  <div
    v-if="page.type === 'no-config'"
    class="flex flex-col items-center justify-center py-24 gap-4 text-center"
  >
    <span class="i-lucide:settings w-12 h-12 text-fg-subtle" aria-hidden="true" />
    <h1 class="text-xl font-mono text-fg">Sin drives configurados</h1>
    <p class="text-sm text-fg-muted max-w-sm">
      Define la variable <code class="font-mono text-accent">DRIVES</code> con la lista de drives en
      JSON.
    </p>
  </div>
  <BrowsePage v-else :page="page" />
</template>
