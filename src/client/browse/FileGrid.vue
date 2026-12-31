<script setup lang="ts">
import { computed } from "vue";
import { Link } from "@void/vue";
import type { FileKind } from "#src/shared/file-kind";
import { formatDate, formatSize } from "#src/shared/format";
import { KIND_DISPLAY } from "#src/shared/kind-display";
import type { ListedFile } from "#src/shared/view-models";

const props = defineProps<{
  items: Array<ListedFile & { kind: FileKind }>;
  hrefFor: (item: ListedFile & { kind: FileKind }) => string;
  empty: string;
}>();

const hasMeta = computed(() => props.items.some((item) => item.kind !== "folder"));
</script>

<template>
  <div :class="['file-list', hasMeta && 'file-list--meta']">
    <div class="file-head" aria-hidden="true">
      <span />
      <span>Nombre</span>
      <span v-if="hasMeta" class="file-meta file-meta--size">Tamaño</span>
      <span v-if="hasMeta" class="file-meta file-meta--date">Modificado</span>
    </div>

    <div class="file-rows">
      <Link v-for="item in items" :key="item.id" :href="hrefFor(item)" class="file-row">
        <span
          :class="[
            KIND_DISPLAY[item.kind].icon,
            item.kind === 'folder' ? 'file-icon--folder' : 'file-icon--file',
          ]"
          class="file-icon"
          aria-hidden="true"
        />
        <span class="file-name">{{ item.urlName }}</span>
        <span v-if="hasMeta" class="file-meta file-meta--size">
          {{ item.kind === "folder" ? "" : formatSize(item.size) }}
        </span>
        <!-- Drive's date on a folder does not follow the files inside it, so a folder shows none. -->
        <span v-if="hasMeta" class="file-meta file-meta--date">
          {{ item.kind === "folder" ? "" : formatDate(item.modifiedTime) }}
        </span>
      </Link>

      <p v-if="items.length === 0" class="file-empty">{{ empty }}</p>
    </div>
  </div>
</template>

<style scoped>
.file-list {
  min-width: 0;
}

.file-head,
.file-row {
  display: grid;
  grid-template-columns: 1rem minmax(0, 1fr);
  align-items: center;
  gap: 0.75rem;
  padding-inline: 0.75rem;
}

.file-head {
  min-height: 2.25rem;
  border-bottom: 1px solid var(--border);
  color: var(--fg-subtle);
  font-family: var(--font-mono);
  font-size: 0.75rem;
  font-weight: 400;
  letter-spacing: 0.05em;
  line-height: 1rem;
  text-transform: uppercase;
}

.file-rows {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding-block: 0.25rem;
}

.file-row {
  min-height: 2.25rem;
  border-radius: 0.5rem;
  color: var(--fg);
  font-family: var(--font-mono);
  font-size: 0.875rem;
  line-height: 1.25rem;
  transition: background-color 150ms;
}

.file-row:hover {
  background: color-mix(in oklch, var(--bg-muted) 70%, transparent);
}

.file-row:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

.file-icon {
  width: 1rem;
  height: 1rem;
}

.file-icon--folder {
  color: var(--accent);
}

.file-icon--file {
  color: var(--fg-subtle);
}

.file-name {
  display: -webkit-box;
  overflow: hidden;
  min-width: 0;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow-wrap: anywhere;
}

.file-meta {
  display: none;
  overflow: hidden;
  color: var(--fg-subtle);
  font-size: 0.75rem;
  line-height: 1rem;
  text-align: right;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.file-empty {
  margin: 0;
  padding-block: 2rem;
  color: var(--fg-subtle);
  font-size: 0.875rem;
  line-height: 1.5;
  text-align: center;
}

@media (min-width: 640px) {
  .file-list--meta .file-head,
  .file-list--meta .file-row {
    grid-template-columns: 1rem minmax(0, 1fr) 6.25rem;
  }

  .file-list--meta .file-meta--size {
    display: block;
  }
}

@media (min-width: 768px) {
  .file-list--meta .file-head,
  .file-list--meta .file-row {
    grid-template-columns: 1rem minmax(0, 1fr) 6.25rem 8rem;
  }

  .file-list--meta .file-meta--date {
    display: block;
  }
}

@media (pointer: coarse), (max-width: 767px) {
  .file-row {
    min-height: 2.75rem;
  }
}
</style>
