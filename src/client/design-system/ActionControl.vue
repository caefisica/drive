<script setup lang="ts">
import { Link } from "@void/vue";

defineOptions({ inheritAttrs: false });

withDefaults(
  defineProps<{
    href?: string;
    variant?: "quiet" | "accent";
    size?: "default" | "icon";
    type?: "button" | "submit";
    disabled?: boolean;
    reloadDocument?: boolean;
  }>(),
  {
    href: undefined,
    variant: "quiet",
    size: "default",
    type: "button",
    disabled: false,
    reloadDocument: false,
  },
);
</script>

<template>
  <Link
    v-if="href"
    :href="href"
    v-bind="$attrs"
    :reload-document="reloadDocument || $attrs.target === '_blank'"
    :class="['action', `action--${variant}`, size === 'icon' ? 'action--icon' : null]"
  >
    <slot />
  </Link>
  <button
    v-else
    v-bind="$attrs"
    :type="type"
    :disabled="disabled"
    :class="['action', `action--${variant}`, size === 'icon' ? 'action--icon' : null]"
  >
    <slot />
  </button>
</template>

<style scoped>
.action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  min-width: 0;
  min-height: 2.25rem;
  padding-inline: 0.75rem;
  border: 1px solid var(--border);
  border-radius: 0.5rem;
  background: var(--bg-subtle);
  color: var(--fg-muted);
  font-family: var(--font-mono);
  font-size: 0.875rem;
  line-height: 1.25rem;
  text-decoration: none;
  cursor: pointer;
  touch-action: manipulation;
  transition:
    border-color 150ms,
    background-color 150ms,
    color 150ms;
}

.action:hover {
  border-color: var(--border-hover);
  color: var(--fg);
}

.action:active {
  background: var(--bg-muted);
}

.action:focus-visible {
  outline: none;
  border-color: var(--accent);
  box-shadow: 0 0 0 2px color-mix(in oklch, var(--accent) 50%, transparent);
}

.action--accent {
  border-color: color-mix(in oklch, var(--accent) 40%, transparent);
  background: color-mix(in oklch, var(--accent) 10%, transparent);
  color: var(--fg);
}

.action--accent:hover {
  background: color-mix(in oklch, var(--accent) 15%, transparent);
}

.action--accent:active {
  background: color-mix(in oklch, var(--accent) 25%, transparent);
}

.action--icon {
  flex: none;
  width: 2.25rem;
  padding-inline: 0;
}

.action:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}

.action :deep([class*="i-lucide:"]) {
  flex: none;
  width: 1rem;
  height: 1rem;
}

.action :deep(.action-spinner) {
  animation: action-spin 1s linear infinite;
}

@keyframes action-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (pointer: coarse), (max-width: 767px) {
  .action {
    min-height: 2.75rem;
    padding-inline: 1rem;
  }

  .action--icon {
    width: 2.75rem;
    padding-inline: 0;
  }
}
</style>
