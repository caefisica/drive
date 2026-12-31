<script setup lang="ts">
import { ref } from "vue";

defineProps<{ src: string; name: string }>();

// Fitted, the whole image shows at once; zoomed, it shows at its own size and scrolls, which is how
// a photographed page or a slide with small print becomes readable.
const zoomed = ref(false);
</script>

<template>
  <div :class="['image-view', zoomed ? 'image-view--zoomed' : 'image-view--fitted']">
    <button
      type="button"
      :aria-pressed="zoomed"
      :aria-label="zoomed ? 'Ajustar a la pantalla' : 'Ver a tamaño real'"
      :class="['image-toggle', zoomed ? 'image-toggle--zoomed' : 'image-toggle--fitted']"
      @click="zoomed = !zoomed"
    >
      <img
        :src="src"
        :alt="name"
        :class="['image-file', zoomed ? 'image-file--zoomed' : 'image-file--fitted']"
      />
    </button>
  </div>
</template>

<style scoped>
.image-view {
  display: flex;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 0.75rem;
  background: var(--bg-subtle);
}

.image-view--fitted {
  justify-content: center;
}

.image-view--zoomed {
  max-height: 85vh;
}

.image-toggle {
  padding: 0;
  border: 0;
  background: transparent;
}

.image-toggle--fitted {
  cursor: zoom-in;
}

.image-toggle--zoomed {
  flex: none;
  cursor: zoom-out;
}

.image-toggle:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

.image-file {
  display: block;
}

.image-file--fitted {
  max-width: 100%;
  max-height: 75vh;
  object-fit: contain;
}

.image-file--zoomed {
  max-width: none;
}
</style>
