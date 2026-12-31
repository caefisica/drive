<script setup lang="ts">
import { computed } from "vue";
import { Link } from "@void/vue";
import ActionControl from "#src/client/design-system/ActionControl.vue";
import ListPanel from "#src/client/design-system/ListPanel.vue";
import PageHeader from "#src/client/design-system/PageHeader.vue";
import { formatSize } from "#src/shared/format";
import { KIND_DISPLAY } from "#src/shared/kind-display";
import type { Props } from "./search.server";

const props = defineProps<Props>();

const everywhere = computed(() => `/search?q=${encodeURIComponent(props.q)}`);

function place(hit: Props["hits"][number]): string {
  if (props.scope) return hit.folder;
  return hit.folder ? `${hit.driveName} / ${hit.folder}` : hit.driveName;
}
</script>

<template>
  <div class="search-page">
    <PageHeader>
      Resultados para <span class="search-query">"{{ props.q }}"</span>
      <template v-if="props.scope" #actions>
        <ActionControl
          :href="everywhere"
          :aria-label="`Quitar el filtro ${props.scope.name} y buscar en todos los drives`"
        >
          En {{ props.scope.name }}
          <span class="i-lucide:x" aria-hidden="true" />
        </ActionControl>
      </template>
    </PageHeader>

    <p v-if="props.error" class="search-message">{{ props.error }}</p>
    <p v-else-if="props.hits.length === 0" class="search-message">
      Sin resultados<template v-if="props.scope">
        en {{ props.scope.name }}.
        <Link :href="everywhere" class="search-message-link"
          >Buscar en todos los drives</Link
        ></template
      ><template v-else>.</template>
    </p>

    <ListPanel v-else as="ul">
      <li v-for="hit in props.hits" :key="`${hit.driveIdx}:${hit.id}`" class="search-hit">
        <Link :href="hit.url" class="hit-link">
          <span
            :class="[
              KIND_DISPLAY[hit.kind].icon,
              hit.kind === 'folder' ? 'hit-icon--folder' : 'hit-icon--file',
            ]"
            class="hit-icon"
            aria-hidden="true"
          />
          <span class="hit-copy">
            <span class="hit-name">{{ hit.name }}</span>
            <!-- Right to left, so a long path loses its start and keeps the folder the file is in. -->
            <span v-if="place(hit)" dir="rtl" class="hit-path">
              <bdi dir="ltr">{{ place(hit) }}</bdi>
            </span>
          </span>
          <span class="hit-size">
            {{ formatSize(hit.size ?? undefined) }}
          </span>
        </Link>
      </li>
    </ListPanel>

    <p v-if="props.more" class="search-message">
      Se muestran los primeros {{ props.hits.length }} resultados. Agrega otra palabra para afinar
      la búsqueda.
    </p>
  </div>
</template>

<style scoped>
.search-page {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.search-query {
  color: var(--fg);
}

.search-message {
  margin: 0;
  color: var(--fg-muted);
  font-size: 0.875rem;
  line-height: 1.5;
}

.search-message-link {
  color: var(--accent);
  text-decoration: underline;
}

.search-hit {
  border-bottom: 1px solid var(--border);
}

.search-hit:last-child {
  border-bottom: 0;
}

.hit-link {
  display: flex;
  align-items: flex-start;
  gap: 0.75rem;
  padding: 0.75rem 1rem;
  color: inherit;
  transition: background-color 150ms;
}

.hit-link:hover {
  background: color-mix(in oklch, var(--bg-muted) 70%, transparent);
}

.hit-link:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

.hit-icon {
  flex: none;
  width: 1rem;
  height: 1rem;
  margin-top: 0.125rem;
}

.hit-icon--folder {
  color: var(--accent);
}

.hit-icon--file {
  color: var(--fg-subtle);
}

.hit-copy {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 0.25rem;
  min-width: 0;
}

.hit-name {
  display: -webkit-box;
  overflow: hidden;
  color: var(--fg);
  font-family: var(--font-mono);
  font-size: 0.875rem;
  line-height: 1.25rem;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow-wrap: anywhere;
  transition: color 150ms;
}

.hit-link:hover .hit-name {
  color: var(--accent);
}

.hit-path {
  overflow: hidden;
  color: var(--fg-subtle);
  font-family: var(--font-mono);
  font-size: 0.75rem;
  line-height: 1rem;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hit-size {
  flex: none;
  color: var(--fg-subtle);
  font-family: var(--font-mono);
  font-size: 0.75rem;
  line-height: 1.25rem;
  font-variant-numeric: tabular-nums;
}
</style>
