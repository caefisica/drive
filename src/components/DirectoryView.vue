<script setup lang="ts">
import { computed, ref } from "vue";
import type { DirectoryPage } from "#src/services/page";
import FileGrid from "#src/components/FileGrid.vue";
import BreadcrumbNav from "#src/components/BreadcrumbNav.vue";
import { urlPath } from "#src/url-names";

const props = defineProps<{ page: DirectoryPage }>();

// Below this many items the whole folder fits in a scroll or two and a filter only adds noise.
const FILTER_FROM = 50;

const basePath = computed(() => urlPath(props.page.drive.id, props.page.segments, true));
const title = computed(() => props.page.segments.at(-1) ?? props.page.drive.name);
const count = computed(() => {
  const n = props.page.items.length;
  return n === 1 ? "1 elemento" : `${n} elementos`;
});

// Accents and case are dropped on both sides, so "fisica" finds "Física".
function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

const filter = ref("");
const shown = computed(() => {
  const needle = fold(filter.value.trim());
  if (!needle) return props.page.items;
  return props.page.items.filter((item) => fold(item.urlName).includes(needle));
});
</script>

<template>
  <h1 class="sr-only">{{ title }}</h1>

  <div class="flex flex-col gap-4">
    <div class="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <BreadcrumbNav :drive-id="page.drive.id" :segments="page.segments" last-is-current />
      <span class="sm:ml-auto text-xs text-fg-subtle font-mono shrink-0">{{ count }}</span>
    </div>

    <input
      v-if="page.items.length > FILTER_FROM"
      v-model="filter"
      type="search"
      aria-label="Filtrar esta carpeta"
      placeholder="Filtrar esta carpeta"
      class="field px-3 py-2"
    />

    <div class="table-shell">
      <div class="table-head-row">
        <span class="w-4 shrink-0" />
        <span>Nombre</span>
        <span class="hidden sm:block text-right shrink-0">Tamaño</span>
        <span class="hidden md:block text-right shrink-0">Modificado</span>
      </div>
      <FileGrid
        :items="shown"
        :base-path="basePath"
        :empty="filter ? 'Ningún elemento coincide con el filtro.' : 'Carpeta vacía'"
      />
    </div>
  </div>
</template>
