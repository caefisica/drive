<script setup lang="ts">
import { Link } from "@void/vue";
import type { FileKind } from "#src/file-kind";
import { formatDate, formatSize } from "#src/format";
import type { ListedFile } from "#src/services/listing";

defineProps<{
  items: Array<ListedFile & { kind: FileKind }>;
  basePath: string;
}>();

const ICONS: Record<FileKind, string> = {
  folder: "i-lucide:folder",
  video: "i-lucide:video",
  audio: "i-lucide:music",
  image: "i-lucide:image",
  pdf: "i-lucide:file-text",
  code: "i-lucide:code",
  markdown: "i-lucide:file-text",
  document: "i-lucide:file-spreadsheet",
  archive: "i-lucide:archive",
  other: "i-lucide:file",
};

function hrefFor(item: ListedFile & { kind: FileKind }, basePath: string): string {
  const encoded = encodeURIComponent(item.urlName);
  if (item.kind === "folder") return `${basePath}${encoded}/`;
  return `${basePath}${encoded}`;
}
</script>

<template>
  <div class="flex flex-col gap-1">
    <Link
      v-for="item in items"
      :key="item.id"
      :href="hrefFor(item, basePath)"
      class="table-body-row"
    >
      <span
        :class="[ICONS[item.kind], item.kind === 'folder' ? 'text-accent' : 'text-fg-subtle']"
        class="w-4 h-4 shrink-0"
        aria-hidden="true"
      />
      <span class="flex-1 truncate text-sm text-fg group-hover:text-fg">{{ item.urlName }}</span>
      <span class="hidden sm:block text-xs text-fg-subtle tabular-nums text-right shrink-0">
        {{ item.kind === "folder" ? "" : formatSize(item.size) }}
      </span>
      <span class="hidden md:block text-xs text-fg-subtle tabular-nums text-right shrink-0">
        {{ formatDate(item.modifiedTime) }}
      </span>
    </Link>

    <p v-if="items.length === 0" class="text-sm text-fg-subtle py-8 text-center">Carpeta vacía</p>
  </div>
</template>
