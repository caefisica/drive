<script setup lang="ts">
import type { Props } from "./index.server";
import BrowsePage from "#src/client/browse/BrowsePage.vue";
import StatusState from "#src/client/design-system/StatusState.vue";

defineProps<Props>();
</script>

<template>
  <BrowsePage v-if="page" :page="page" />
  <StatusState v-else icon="i-lucide:settings" title="Sin drives configurados">
    <p>
      Define la variable <code class="missing-drives-code">DRIVES</code> con la lista de drives en
      JSON.
    </p>
  </StatusState>
</template>

<style scoped>
.missing-drives-code {
  color: var(--accent);
  font-family: var(--font-mono);
}
</style>
