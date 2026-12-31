<script setup lang="ts">
withDefaults(defineProps<{ as?: "div" | "ol" | "ul" }>(), { as: "div" });
</script>

<template>
  <component :is="as" class="list-panel">
    <slot />
  </component>
</template>

<style scoped>
.list-panel {
  overflow: hidden;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 0.75rem;
  margin: 0;
  background: var(--bg-subtle);
  list-style: none;
}
</style>
