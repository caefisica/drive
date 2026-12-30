<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{ src: string; name: string; mimeType: string }>();

// Microsoft's viewer fits a slide to the frame's width, so a deck gets a slide-shaped frame. A
// document or a sheet scrolls inside a tall one.
const isDeck = computed(
  () => props.mimeType.includes("presentation") || props.mimeType.includes("powerpoint"),
);
</script>

<template>
  <iframe
    :src="src"
    :title="name"
    allowfullscreen
    :class="['office-frame', isDeck ? 'office-frame--deck' : 'office-frame--document']"
  />
</template>

<style scoped>
.office-frame {
  width: 100%;
  border: 1px solid var(--border);
  border-radius: 0.75rem;
  background: white;
}

.office-frame--deck {
  aspect-ratio: 16 / 10;
}

.office-frame--document {
  height: 80vh;
}
</style>
