<script setup lang="ts">
import { useRouter } from "@void/vue";
import { onBeforeUnmount, onMounted } from "vue";
import ActionControl from "#src/client/design-system/ActionControl.vue";
import type { FilePage } from "#src/shared/view-models";

const props = defineProps<{ nav: FilePage["neighbours"] }>();

const router = useRouter();

// A focused field or player keeps its own arrow keys: a video seeks with them.
function ownsArrows(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT|VIDEO|AUDIO)$/.test(target.tagName))
  );
}

function onKey(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (ownsArrows(event.target)) return;
  const to =
    event.key === "ArrowLeft"
      ? props.nav.previous
      : event.key === "ArrowRight"
        ? props.nav.next
        : null;
  if (!to) return;
  event.preventDefault();
  void router.visit(to.href as never);
}

onMounted(() => window.addEventListener("keydown", onKey));
onBeforeUnmount(() => window.removeEventListener("keydown", onKey));
</script>

<template>
  <nav v-if="nav.total > 1" aria-label="Archivos de la carpeta" class="file-nav">
    <ActionControl
      v-if="nav.previous"
      :href="nav.previous.href"
      :title="nav.previous.name"
      class="file-nav-link file-nav-previous"
    >
      <span class="i-lucide:chevron-left" aria-hidden="true" />
      <span class="file-nav-label">Anterior</span>
    </ActionControl>

    <span class="file-nav-position">{{ nav.position }} de {{ nav.total }}</span>

    <ActionControl
      v-if="nav.next"
      :href="nav.next.href"
      :title="nav.next.name"
      class="file-nav-link file-nav-next"
    >
      <span class="file-nav-label">Siguiente</span>
      <span class="i-lucide:chevron-right" aria-hidden="true" />
    </ActionControl>
  </nav>
</template>

<style scoped>
.file-nav {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 0.75rem;
}

.file-nav-link {
  min-width: 0;
  max-width: 100%;
}

.file-nav-previous {
  grid-column: 1;
  grid-row: 1;
  justify-self: start;
}

.file-nav-next {
  grid-column: 3;
  grid-row: 1;
  justify-self: end;
}

.file-nav-label {
  overflow: hidden;
  min-width: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-nav-position {
  grid-column: 2;
  grid-row: 1;
  color: var(--fg-muted);
  font-family: var(--font-mono);
  font-size: 0.75rem;
  line-height: 1rem;
  font-variant-numeric: tabular-nums;
}
</style>
