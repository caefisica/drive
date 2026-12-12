<script setup lang="ts">
import { computed } from "vue";
import { Link } from "@void/vue";
import { parseUrlName } from "#src/url-names";

// The drive tabs are the root, so the crumbs start at the drive's first folder. Segments are URL
// names: links keep them, labels drop the ID a shared name carries.
const props = defineProps<{ driveIdx: number; segments: string[]; lastIsCurrent: boolean }>();

const crumbs = computed(() => {
  let href = `/${props.driveIdx}/`;
  return props.segments.map((segment) => {
    href += `${encodeURIComponent(segment)}/`;
    return { label: parseUrlName(segment).name, href };
  });
});
</script>

<template>
  <nav
    v-if="crumbs.length > 0"
    aria-label="Ruta"
    class="flex items-center gap-1 text-sm text-fg-muted flex-wrap min-w-0"
  >
    <template v-for="(crumb, i) in crumbs" :key="crumb.href">
      <span v-if="i > 0" class="text-fg-subtle" aria-hidden="true">/</span>
      <span
        v-if="lastIsCurrent && i === crumbs.length - 1"
        class="py-1 text-fg truncate max-w-48"
        aria-current="page"
        >{{ crumb.label }}</span
      >
      <Link
        v-else
        :href="crumb.href"
        class="py-1 hover:text-fg transition-colors truncate max-w-48"
        >{{ crumb.label }}</Link
      >
    </template>
  </nav>
</template>
