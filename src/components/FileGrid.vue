<script setup lang="ts">
import { Link } from "@void/vue";
import type { FileKind } from "#src/file-kind";
import { formatDate, formatSize } from "#src/format";
import { KIND_DISPLAY } from "#src/kind-display";
import type { ListedFile } from "#src/services/listing";

defineProps<{
  items: Array<ListedFile & { kind: FileKind }>;
  basePath: string;
  empty: string;
}>();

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
        :class="[
          KIND_DISPLAY[item.kind].icon,
          item.kind === 'folder' ? 'text-accent' : 'text-fg-subtle',
        ]"
        class="w-4 h-4 shrink-0"
        aria-hidden="true"
      />
      <span class="line-clamp-2 break-words text-sm text-fg">{{ item.urlName }}</span>
      <span class="hidden sm:block text-xs text-fg-subtle tabular-nums text-right shrink-0">
        {{ item.kind === "folder" ? "" : formatSize(item.size) }}
      </span>
      <!-- Drive's date on a folder does not follow the files inside it, so a folder shows none. -->
      <span class="hidden md:block text-xs text-fg-subtle tabular-nums text-right shrink-0">
        {{ item.kind === "folder" ? "" : formatDate(item.modifiedTime) }}
      </span>
    </Link>

    <p v-if="items.length === 0" class="text-sm text-fg-subtle py-8 text-center">{{ empty }}</p>
  </div>
</template>
