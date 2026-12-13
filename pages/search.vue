<script setup lang="ts">
import { computed } from "vue";
import { Link } from "@void/vue";
import { formatSize } from "#src/format";
import { KIND_DISPLAY } from "#src/kind-display";
import type { Props } from "./search.server";

const props = defineProps<Props>();

const everywhere = computed(() => `/search?q=${encodeURIComponent(props.q)}`);

function place(hit: Props["hits"][number]): string {
  if (props.scope) return hit.folder;
  return hit.folder ? `${hit.driveName} / ${hit.folder}` : hit.driveName;
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
      <h1 class="text-sm font-mono text-fg-muted">
        Resultados para <span class="text-fg">"{{ props.q }}"</span>
      </h1>
      <Link
        v-if="props.scope"
        :href="everywhere"
        class="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-0.5 text-xs font-mono text-fg-muted hover:border-border-hover hover:text-fg"
        :aria-label="`Quitar el filtro ${props.scope.name} y buscar en todos los drives`"
      >
        En {{ props.scope.name }}
        <span class="i-lucide:x w-3 h-3" aria-hidden="true" />
      </Link>
    </div>

    <p v-if="props.error" class="text-sm font-mono text-fg-muted">{{ props.error }}</p>
    <p v-else-if="props.hits.length === 0" class="text-sm font-mono text-fg-muted">
      Sin resultados<template v-if="props.scope">
        en {{ props.scope.name }}.
        <Link :href="everywhere" class="text-accent underline"
          >Buscar en todos los drives</Link
        ></template
      ><template v-else>.</template>
    </p>

    <ul v-else class="table-shell">
      <li
        v-for="hit in props.hits"
        :key="`${hit.driveIdx}:${hit.id}`"
        class="border-b border-border last:border-b-0"
      >
        <Link :href="hit.url" class="group flex items-start gap-3 px-4 py-2.5 hover:bg-bg-muted/70">
          <span
            :class="[
              KIND_DISPLAY[hit.kind].icon,
              hit.kind === 'folder' ? 'text-accent' : 'text-fg-subtle',
            ]"
            class="mt-0.5 w-4 h-4 shrink-0"
            aria-hidden="true"
          />
          <span class="flex min-w-0 flex-1 flex-col gap-0.5">
            <span class="line-clamp-2 break-words text-sm text-fg group-hover:text-accent">
              {{ hit.name }}
            </span>
            <!-- Right to left, so a long path loses its start and keeps the folder the file is in. -->
            <span
              v-if="place(hit)"
              dir="rtl"
              class="truncate text-left text-xs font-mono text-fg-subtle"
            >
              <bdi dir="ltr">{{ place(hit) }}</bdi>
            </span>
          </span>
          <span class="shrink-0 text-xs text-fg-subtle tabular-nums">
            {{ formatSize(hit.size ?? undefined) }}
          </span>
        </Link>
      </li>
    </ul>

    <p v-if="props.more" class="text-sm text-fg-muted">
      Se muestran los primeros {{ props.hits.length }} resultados. Agrega otra palabra para afinar
      la búsqueda.
    </p>
  </div>
</template>
