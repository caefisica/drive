<script setup lang="ts">
import { ref } from "vue";

defineProps<{ src: string; name: string }>();

// Fitted, the whole image shows at once; zoomed, it shows at its own size and scrolls, which is how
// a photographed page or a slide with small print becomes readable.
const zoomed = ref(false);
</script>

<template>
  <div
    class="flex overflow-auto rounded-xl border border-border bg-bg-subtle"
    :class="zoomed ? 'max-h-[85vh]' : 'justify-center'"
  >
    <button
      type="button"
      :aria-pressed="zoomed"
      :aria-label="zoomed ? 'Ajustar a la pantalla' : 'Ver a tamaño real'"
      :class="zoomed ? 'cursor-zoom-out shrink-0' : 'cursor-zoom-in'"
      @click="zoomed = !zoomed"
    >
      <img
        :src="src"
        :alt="name"
        class="block"
        :class="zoomed ? 'max-w-none' : 'max-w-full max-h-[75vh] object-contain'"
      />
    </button>
  </div>
</template>
