<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { Link } from "@void/vue";
import type { DriveSummary } from "#src/shared/drive";
import { parseUrlName, urlPath } from "#src/shared/url-names";

// The trail holds only ancestors: the page header names the current folder or file, and repeating
// it here would make the first two lines of every page say the same thing.
const props = defineProps<{ drive: DriveSummary; segments: string[] }>();

const nav = ref<HTMLElement | null>(null);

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

async function showCurrentCrumb() {
  await nextTick();
  if (nav.value) nav.value.scrollLeft = nav.value.scrollWidth;
}

onMounted(showCurrentCrumb);
watch(crumbs, showCurrentCrumb);
</script>

<template>
  <nav ref="nav" aria-label="Ruta" class="breadcrumb">
    <template v-for="(crumb, i) in crumbs" :key="crumb.href">
      <span v-if="i > 0" class="breadcrumb-separator" aria-hidden="true">/</span>
      <Link :href="crumb.href" class="breadcrumb-link">{{ crumb.label }}</Link>
    </template>
  </nav>
</template>

<style scoped>
.breadcrumb {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  overflow-x: auto;
  min-width: 0;
  color: var(--fg-muted);
  font-family: var(--font-mono);
  font-size: 0.875rem;
  line-height: 1.25rem;
  scrollbar-width: none;
  white-space: nowrap;
}

.breadcrumb::-webkit-scrollbar {
  display: none;
}

.breadcrumb-separator {
  flex: none;
  color: var(--fg-subtle);
}

.breadcrumb-link {
  display: block;
  flex: none;
  overflow: hidden;
  min-width: 2rem;
  max-width: 8rem;
  padding-block: 0.25rem;
  border-radius: 0.25rem;
  color: inherit;
  text-overflow: ellipsis;
  transition: color 150ms;
}

.breadcrumb-link:hover {
  color: var(--fg);
}

.breadcrumb-link:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 0;
}

@media (min-width: 640px) {
  .breadcrumb-link {
    max-width: 12rem;
  }
}

@media (pointer: coarse), (max-width: 767px) {
  .breadcrumb-link {
    min-width: 2.75rem;
    padding-block: 0.75rem;
  }
}
</style>
