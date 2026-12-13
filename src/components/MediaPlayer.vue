<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";

const props = defineProps<{
  kind: "video" | "audio";
  src: string;
  name: string;
  resumeKey: string;
}>();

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

// A class recording runs one or two hours, so the player keeps each file's position in this
// browser and starts there next time. A position near either end is not worth keeping.
const storageKey = `drive:position:${props.resumeKey}`;
const EDGE_S = 10;
let savedAt = 0;

function restore(event: Event) {
  const media = event.target as HTMLMediaElement;
  const saved = Number(localStorage.getItem(storageKey));
  if (saved > EDGE_S && saved < media.duration - EDGE_S) media.currentTime = saved;
}

function save(event: Event) {
  const media = event.target as HTMLMediaElement;
  const now = Date.now();
  if (event.type === "timeupdate" && now - savedAt < 5000) return;
  savedAt = now;
  if (media.currentTime > EDGE_S && media.currentTime < media.duration - EDGE_S) {
    localStorage.setItem(storageKey, String(Math.floor(media.currentTime)));
  } else {
    localStorage.removeItem(storageKey);
  }
}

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
      @loadedmetadata="restore"
      @timeupdate="save"
      @pause="save"
      @ended="save"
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
