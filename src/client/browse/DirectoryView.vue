<script setup lang="ts">
import { computed, ref } from "vue";
import type { DirectoryPage } from "#src/shared/view-models";
import ActionControl from "#src/client/design-system/ActionControl.vue";
import BreadcrumbNav from "#src/client/browse/BreadcrumbNav.vue";
import CopyLinkButton from "#src/client/share/CopyLinkButton.vue";
import FileGrid from "#src/client/browse/FileGrid.vue";
import ListPanel from "#src/client/design-system/ListPanel.vue";
import PageHeader from "#src/client/design-system/PageHeader.vue";
import TextField from "#src/client/design-system/TextField.vue";
import { parseUrlName, urlPath } from "#src/shared/url-names";

const props = defineProps<{ page: DirectoryPage }>();

// Below this many items the whole folder fits in a scroll or two and a filter only adds noise.
const FILTER_FROM = 50;

type Item = DirectoryPage["items"][number];

const hrefFor = (item: Item) =>
  urlPath(props.page.drive.id, [...props.page.segments, item.urlName], item.kind === "folder");
const title = computed(() => {
  const current = props.page.segments.at(-1);
  return current ? parseUrlName(current).name : props.page.drive.name;
});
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
  <div class="directory-view">
    <PageHeader>
      <template v-if="page.segments.length > 0" #breadcrumb>
        <BreadcrumbNav :drive="page.drive" :segments="page.segments.slice(0, -1)" />
      </template>
      {{ title }}
      <template #details>{{ count }}</template>
      <template #actions>
        <CopyLinkButton :drive-idx="page.driveIdx" :file-id="page.shareId" />
        <ActionControl
          v-if="page.contributeUrl"
          :href="page.contributeUrl"
          target="_blank"
          rel="noopener"
        >
          <span class="i-lucide:upload" aria-hidden="true" />
          Aportar
        </ActionControl>
      </template>
    </PageHeader>

    <TextField
      v-if="page.items.length > FILTER_FROM"
      v-model="filter"
      label="Filtrar esta carpeta"
      type="search"
      placeholder="Escribe para filtrar"
    />

    <ListPanel>
      <FileGrid
        :items="shown"
        :href-for="hrefFor"
        :empty="filter ? 'Ningún elemento coincide con el filtro.' : 'Carpeta vacía'"
      />
    </ListPanel>
  </div>
</template>

<style scoped>
.directory-view {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}
</style>
