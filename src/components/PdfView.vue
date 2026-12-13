<script setup lang="ts">
import { onMounted, ref } from "vue";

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
  <iframe
    v-if="embed"
    :src="src"
    :title="name"
    class="w-full h-[80vh] rounded-xl border border-border bg-white"
  />
  <div v-else class="surface flex flex-col items-center gap-4 px-6 py-12 text-center">
    <span class="i-lucide:file-text w-12 h-12 text-fg-subtle" aria-hidden="true" />
    <a :href="src" target="_blank" rel="noopener" class="btn-accent">
      <span class="i-lucide:external-link w-3.5 h-3.5" aria-hidden="true" />
      Abrir PDF
    </a>
  </div>
</template>
