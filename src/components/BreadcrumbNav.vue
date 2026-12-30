<script setup lang="ts">
import { computed } from "vue";
import { Link } from "@void/vue";
import type { DriveSummary } from "#src/config";
import { parseUrlName, urlPath } from "#src/url-names";

// The trail starts at the drive, so a folder page and the root show the same one-line row and the
// listing below does not move. Segments are URL names: links keep them, labels drop the ID a
// shared name carries.
const props = defineProps<{ drive: DriveSummary; segments: string[]; lastIsCurrent: boolean }>();

const crumbs = computed(() => {
  const trail = [{ label: props.drive.name, href: urlPath(props.drive.id, [], true) }];
  for (const [index, segment] of props.segments.entries()) {
    trail.push({
      label: parseUrlName(segment).name,
      href: urlPath(props.drive.id, props.segments.slice(0, index + 1), true),
    });
  }
  return trail;
});
</script>

<template>
  <nav
    aria-label="Ruta"
    class="flex items-center gap-1 text-sm text-fg-muted whitespace-nowrap overflow-x-auto min-w-0"
  >
    <template v-for="(crumb, i) in crumbs" :key="crumb.href">
      <span v-if="i > 0" class="text-fg-subtle shrink-0" aria-hidden="true">/</span>
      <span
        v-if="lastIsCurrent && i === crumbs.length - 1"
        class="py-1 text-fg truncate max-w-56"
        aria-current="page"
        >{{ crumb.label }}</span
      >
      <Link
        v-else
        :href="crumb.href"
        class="py-1 hover:text-fg transition-colors truncate max-w-32 sm:max-w-48 shrink-0"
        >{{ crumb.label }}</Link
      >
    </template>
  </nav>
</template>
