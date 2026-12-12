<script setup lang="ts">
import { Link } from "@void/vue";
import type { Props } from "./search.server";

const props = defineProps<Props>();
</script>

<template>
  <div class="flex flex-col gap-4">
    <h1 class="text-sm font-mono text-fg-muted">
      Resultados para <span class="text-fg">"{{ props.q }}"</span>
    </h1>

    <p v-if="props.error" class="text-sm font-mono text-fg-muted">{{ props.error }}</p>
    <p v-else-if="props.hits.length === 0" class="text-sm font-mono text-fg-muted">
      Sin resultados.
    </p>

    <ul v-else class="table-shell">
      <li
        v-for="hit in props.hits"
        :key="`${hit.driveIdx}:${hit.id}`"
        class="border-b border-border last:border-b-0"
      >
        <Link :href="hit.url" class="group flex flex-col gap-0.5 px-4 py-2.5 hover:bg-bg-muted/70">
          <span class="truncate text-sm text-fg group-hover:text-accent">{{ hit.name }}</span>
          <span class="truncate text-xs font-mono text-fg-subtle">
            {{ hit.folder ? `${hit.driveName} / ${hit.folder}` : hit.driveName }}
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
