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
    :class="[
      'w-full rounded-xl border border-border bg-white',
      isDeck ? 'aspect-[16/10]' : 'h-[80vh]',
    ]"
  />
</template>
