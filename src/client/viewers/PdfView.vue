<script setup lang="ts">
import { onMounted, ref } from "vue";
import ActionControl from "#src/client/design-system/ActionControl.vue";

defineProps<{ src: string; name: string }>();

// Phone and tablet browsers show an embedded PDF as one static page or a blank box, so they get a
// link that opens it in the system viewer. A desktop with a mouse gets the inline viewer. The
// server cannot tell the two apart, so it renders the link and the client swaps the viewer in.
const embed = ref(false);
onMounted(() => {
  embed.value = window.matchMedia("(min-width: 768px) and (pointer: fine)").matches;
});
</script>

<template>
  <iframe v-if="embed" :src="src" :title="name" class="pdf-frame" />
  <div v-else class="pdf-fallback">
    <span class="i-lucide:file-text pdf-fallback-icon" aria-hidden="true" />
    <ActionControl :href="src" target="_blank" rel="noopener" variant="accent">
      <span class="i-lucide:external-link" aria-hidden="true" />
      Abrir PDF
    </ActionControl>
  </div>
</template>

<style scoped>
.pdf-frame {
  width: 100%;
  height: 80vh;
  border: 1px solid var(--border);
  border-radius: 0.75rem;
  background: white;
}

.pdf-fallback {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
  padding: 3rem 1.5rem;
  border: 1px solid var(--border);
  border-radius: 0.75rem;
  background: var(--bg-subtle);
  text-align: center;
}

.pdf-fallback-icon {
  width: 3rem;
  height: 3rem;
  color: var(--fg-subtle);
}
</style>
