<script setup lang="ts">
import type { Props } from "./index.server";
import DirectoryView from "#src/components/DirectoryView.vue";
import PasswordGate from "#src/components/PasswordGate.vue";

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
  <PasswordGate
    v-else-if="page.type === 'locked'"
    :drive-idx="page.driveIdx"
    :folder-id="page.folderId"
    :return-path="page.path"
  />
  <DirectoryView v-else :page="page" />
</template>
