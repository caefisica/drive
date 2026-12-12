<script setup lang="ts">
import { computed } from "vue";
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
  <h1 class="sr-only">{{ title }}</h1>

  <div class="flex flex-col gap-4">
    <div class="flex-split gap-4">
      <BreadcrumbNav :drive-idx="page.driveIdx" :segments="page.segments" last-is-current />
      <span class="ml-auto text-xs text-fg-subtle font-mono shrink-0">{{ count }}</span>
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
