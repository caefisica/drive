<script setup lang="ts">
import { computed } from "vue";
import { Link } from "@void/vue";
import type { DirectoryPage } from "#src/services/page";
import FileGrid from "#src/components/FileGrid.vue";
import BreadcrumbNav from "#src/components/BreadcrumbNav.vue";

const props = defineProps<{ page: DirectoryPage }>();

const basePath = computed(
  () =>
    `/${props.page.driveIdx}/${props.page.segments.map((s) => `${encodeURIComponent(s)}/`).join("")}`,
);
const title = computed(() => props.page.segments.at(-1) ?? props.page.drive.name);
const count = computed(() => {
  const n = props.page.items.length;
  return n === 1 ? "1 elemento" : `${n} elementos`;
});
</script>

<template>
  <nav v-if="page.drives.length > 1" class="flex flex-wrap gap-1 mb-6" aria-label="Drives">
    <Link
      v-for="d in page.drives"
      :key="d.idx"
      :href="`/${d.idx}/`"
      :aria-current="d.idx === page.driveIdx ? 'page' : undefined"
      :class="[
        'drive-tab',
        d.idx === page.driveIdx
          ? 'bg-accent/10 text-fg border-accent/30'
          : 'text-fg-muted hover:text-fg hover:bg-bg-subtle border-transparent',
      ]"
    >
      {{ d.name }}
    </Link>
  </nav>

  <h1 class="sr-only">{{ title }}</h1>

  <div class="flex flex-col gap-4">
    <div class="flex-split gap-4">
      <BreadcrumbNav
        :drive-idx="page.driveIdx"
        :drive-name="page.drive.name"
        :segments="page.segments"
      />
      <span class="text-xs text-fg-subtle font-mono shrink-0">{{ count }}</span>
    </div>

    <div class="table-shell">
      <div class="table-head-row">
        <span class="w-4 shrink-0" />
        <span>Nombre</span>
        <span class="hidden sm:block text-right shrink-0">Tamaño</span>
        <span class="hidden md:block text-right shrink-0">Modificado</span>
      </div>
      <FileGrid :items="page.items" :base-path="basePath" />
    </div>
  </div>
</template>
