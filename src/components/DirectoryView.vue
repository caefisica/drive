<script setup lang="ts">
import { computed, ref } from "vue";
import type { DirectoryPage } from "#src/services/page";
import FileGrid from "#src/components/FileGrid.vue";
import BreadcrumbNav from "#src/components/BreadcrumbNav.vue";
import CopyLinkButton from "#src/components/CopyLinkButton.vue";
import { urlPath } from "#src/url-names";

const props = defineProps<{ page: DirectoryPage }>();

// Below this many items the whole folder fits in a scroll or two and a filter only adds noise.
const FILTER_FROM = 50;

type Item = DirectoryPage["items"][number];

const hrefFor = (item: Item) =>
  urlPath(props.page.drive.id, [...props.page.segments, item.urlName], item.kind === "folder");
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
    <div class="flex items-center gap-3 min-h-8">
      <BreadcrumbNav class="flex-1" :drive="page.drive" :segments="page.segments" last-is-current />
      <span class="hidden sm:inline text-xs text-fg-subtle font-mono shrink-0">{{ count }}</span>
      <CopyLinkButton :drive-idx="page.driveIdx" :file-id="page.shareId" />
      <a
        v-if="page.contributeUrl"
        :href="page.contributeUrl"
        target="_blank"
        rel="noopener"
        aria-label="Aportar material"
        title="Aportar material"
        class="btn shrink-0 min-h-11 min-w-11 px-2 sm:px-2.5 text-xs"
      >
        <span class="i-lucide:upload w-3.5 h-3.5" aria-hidden="true" />
        <span class="hidden sm:inline">Aportar</span>
      </a>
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
        :href-for="hrefFor"
        :empty="filter ? 'Ningún elemento coincide con el filtro.' : 'Carpeta vacía'"
      />
    </div>
  </div>
</template>
