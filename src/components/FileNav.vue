<script setup lang="ts">
import { Link, useRouter } from "@void/vue";
import { onBeforeUnmount, onMounted } from "vue";
import type { FilePage } from "#src/services/page";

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
  <nav
    v-if="nav.total > 1"
    aria-label="Archivos de la carpeta"
    class="grid grid-cols-[1fr_auto_1fr] items-center gap-3"
  >
    <Link
      v-if="nav.previous"
      :href="nav.previous.href"
      :title="nav.previous.name"
      class="btn justify-self-start min-w-0 max-w-full"
    >
      <span class="i-lucide:chevron-left w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span class="truncate">Anterior</span>
    </Link>
    <span v-else />

    <span class="text-xs text-fg-muted tabular-nums">{{ nav.position }} de {{ nav.total }}</span>

    <Link
      v-if="nav.next"
      :href="nav.next.href"
      :title="nav.next.name"
      class="btn justify-self-end min-w-0 max-w-full"
    >
      <span class="truncate">Siguiente</span>
      <span class="i-lucide:chevron-right w-3.5 h-3.5 shrink-0" aria-hidden="true" />
    </Link>
  </nav>
</template>
