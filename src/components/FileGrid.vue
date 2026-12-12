<script setup lang="ts">
import { Link } from "@void/vue";
import type { FileKind } from "#src/file-kind";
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

function formatSize(bytes?: number | string): string {
  const n = typeof bytes === "string" ? parseInt(bytes, 10) : bytes;
  if (!n) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = n;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

// One fixed zone, so the server and the browser print the same day and hydration matches.
const DATE = new Intl.DateTimeFormat("es-PE", {
  timeZone: "America/Lima",
  year: "numeric",
  month: "short",
  day: "numeric",
});

function formatDate(iso?: string): string {
  return iso ? DATE.format(new Date(iso)) : "";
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
