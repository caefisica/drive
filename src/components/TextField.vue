<script setup lang="ts">
import { useId } from "vue";

defineOptions({ inheritAttrs: false });

withDefaults(
  defineProps<{
    label: string;
    modelValue: string;
    type?: "text" | "search" | "password";
    placeholder?: string;
    labelVisible?: boolean;
  }>(),
  {
    type: "text",
    placeholder: undefined,
    labelVisible: true,
  },
);

const emit = defineEmits<{ "update:modelValue": [value: string] }>();
const id = useId();

function onInput(event: Event) {
  emit("update:modelValue", (event.target as HTMLInputElement).value);
}
</script>

<template>
  <div class="text-field">
    <label :class="['text-field-label', !labelVisible && 'text-field-label--hidden']" :for="id">
      {{ label }}
    </label>
    <div class="text-field-control">
      <span v-if="$slots.before" class="text-field-before" aria-hidden="true">
        <slot name="before" />
      </span>
      <input
        :id="id"
        v-bind="$attrs"
        class="text-field-input"
        :class="$slots.before && 'text-field-input--before'"
        :type="type"
        :value="modelValue"
        :placeholder="placeholder"
        @input="onInput"
      />
    </div>
  </div>
</template>

<style scoped>
.text-field {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  min-width: 0;
}

.text-field-label {
  color: var(--fg-muted);
  font-family: var(--font-mono);
  font-size: 0.75rem;
  line-height: 1rem;
}

.text-field-label--hidden {
  position: absolute;
  overflow: hidden;
  width: 1px;
  height: 1px;
  padding: 0;
  border: 0;
  margin: -1px;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  white-space: nowrap;
}

.text-field-control {
  position: relative;
  min-width: 0;
}

.text-field-before {
  position: absolute;
  top: 50%;
  left: 0.75rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 0.875rem;
  height: 0.875rem;
  color: var(--fg-subtle);
  pointer-events: none;
  transform: translateY(-50%);
}

.text-field-before :deep([class*="i-lucide:"]) {
  width: 0.875rem;
  height: 0.875rem;
}

.text-field-input {
  width: 100%;
  height: 2.25rem;
  padding-inline: 0.75rem;
  border: 1px solid var(--border);
  border-radius: 0.5rem;
  outline: none;
  background: var(--bg-subtle);
  color: var(--fg);
  font-family: var(--font-mono);
  font-size: 0.875rem;
  line-height: 1.25rem;
  transition:
    border-color 150ms,
    box-shadow 150ms;
}

.text-field-input--before {
  padding-left: 2rem;
}

.text-field-input::placeholder {
  color: var(--fg-subtle);
}

.text-field-input:focus-visible {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px color-mix(in oklch, var(--accent) 50%, transparent);
}

@media (max-width: 1023px) {
  .text-field-input {
    font-size: 1rem;
    line-height: 1.5rem;
  }
}

@media (pointer: coarse), (max-width: 767px) {
  .text-field-input {
    height: 2.75rem;
  }
}
</style>
