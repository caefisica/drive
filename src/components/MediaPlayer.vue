<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";

const props = defineProps<{ kind: "video" | "audio"; src: string; name: string }>();

// A file whose index sits at its end, or one cut into many fragments, makes the browser read far
// into it through the stream route before the first frame. Past this wait the note offers the
// download instead.
const SLOW_MS = 8000;

const slow = ref(false);
const failed = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;

function wait() {
  clearTimeout(timer);
  timer = setTimeout(() => (slow.value = true), SLOW_MS);
}

function ready() {
  clearTimeout(timer);
  slow.value = false;
}

onMounted(wait);
onBeforeUnmount(() => clearTimeout(timer));

const noun = props.kind === "video" ? "El video" : "El audio";
</script>

<template>
  <div class="flex flex-col gap-3">
    <component
      :is="kind"
      :src="src"
      controls
      preload="metadata"
      playsinline
      :aria-label="name"
      :class="kind === 'video' ? 'w-full aspect-video bg-black rounded-xl' : 'w-full'"
      @loadeddata="ready"
      @playing="ready"
      @waiting="wait"
      @error="failed = true"
    />

    <p v-if="failed" role="alert" class="text-sm text-fg-muted">
      Este navegador no puede reproducir el archivo.
      <a :href="src" :download="name" class="text-accent underline">Descárgalo</a> para verlo en tu
      equipo.
    </p>
    <p v-else-if="slow" role="status" class="text-sm text-fg-muted">
      {{ noun }} tarda en cargar desde Google Drive. Puedes esperar o
      <a :href="src" :download="name" class="text-accent underline">descargarlo</a>.
    </p>
  </div>
</template>
