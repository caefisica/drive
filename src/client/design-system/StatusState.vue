<script setup lang="ts">
defineProps<{ icon: string; title: string }>();
</script>

<template>
  <div class="status-state">
    <span :class="['status-icon', icon]" aria-hidden="true" />
    <div class="status-copy">
      <h1 class="status-title">{{ title }}</h1>
      <div class="status-body">
        <slot />
      </div>
    </div>
    <div v-if="$slots.actions" class="status-actions">
      <slot name="actions" />
    </div>
  </div>
</template>

<style scoped>
.status-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
  padding-block: 6rem;
  text-align: center;
}

.status-icon {
  width: 3rem;
  height: 3rem;
  color: var(--fg-subtle);
}

.status-copy {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.5rem;
  max-width: 26rem;
}

.status-title {
  margin: 0;
  color: var(--fg);
  font-family: var(--font-mono);
  font-size: 1.125rem;
  font-weight: 700;
  line-height: 1.25;
}

.status-body {
  color: var(--fg-muted);
  font-size: 0.875rem;
  line-height: 1.5;
}

.status-body :slotted(p) {
  margin: 0;
}

.status-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.5rem;
  margin-top: 0.5rem;
}
</style>
