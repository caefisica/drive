<script setup lang="ts">
import { computed } from "vue";
import { formatDate, formatSize } from "#src/shared/format";
import { KIND_DISPLAY } from "#src/shared/kind-display";
import type { FilePage } from "#src/shared/view-models";
import ActionControl from "#src/client/design-system/ActionControl.vue";
import BreadcrumbNav from "#src/client/browse/BreadcrumbNav.vue";
import CopyLinkButton from "#src/client/share/CopyLinkButton.vue";
import FileNav from "#src/client/browse/FileNav.vue";
import ImageView from "#src/client/viewers/ImageView.vue";
import MediaPlayer from "#src/client/viewers/MediaPlayer.vue";
import OfficeView from "#src/client/viewers/OfficeView.vue";
import PageHeader from "#src/client/design-system/PageHeader.vue";
import PdfView from "#src/client/viewers/PdfView.vue";

const props = defineProps<{ page: FilePage }>();

const kind = computed(() => props.page.file.kind);

const details = computed(() =>
  [
    KIND_DISPLAY[kind.value].label,
    formatSize(props.page.file.size),
    formatDate(props.page.file.modifiedTime),
  ]
    .filter(Boolean)
    .join(" · "),
);
</script>

<template>
  <div class="file-view">
    <PageHeader>
      <template #breadcrumb>
        <BreadcrumbNav :drive="page.drive" :segments="page.segments" />
      </template>
      {{ page.file.name }}
      <template v-if="details" #details>{{ details }}</template>
      <template #actions>
        <CopyLinkButton :drive-idx="page.driveIdx" :file-id="page.shareId" />
        <ActionControl v-if="page.exportUrl" :href="page.exportUrl" reload-document>
          <span class="i-lucide:download" aria-hidden="true" />
          Descargar {{ page.exportExt }}
        </ActionControl>
        <ActionControl v-else :href="page.streamUrl" :download="page.file.name">
          <span class="i-lucide:download" aria-hidden="true" />
          Descargar
        </ActionControl>
      </template>
    </PageHeader>

    <!-- Keyed by file: moving to a neighbour reuses this view, and a viewer keeps per-file state. -->
    <MediaPlayer
      v-if="kind === 'video' || kind === 'audio'"
      :key="page.file.id"
      :kind="kind"
      :src="page.streamUrl"
      :name="page.file.name"
      :resume-key="page.file.id"
    />

    <ImageView
      v-else-if="kind === 'image'"
      :key="page.file.id"
      :src="page.streamUrl"
      :name="page.file.name"
    />

    <PdfView
      v-else-if="kind === 'pdf'"
      :key="page.file.id"
      :src="page.streamUrl"
      :name="page.file.name"
    />

    <PdfView
      v-else-if="page.previewUrl"
      :key="page.file.id"
      :src="page.previewUrl"
      :name="page.file.name"
    />

    <OfficeView
      v-else-if="page.officeUrl"
      :key="page.file.id"
      :src="page.officeUrl"
      :name="page.file.name"
      :mime-type="page.file.mimeType"
    />

    <div
      v-else-if="kind === 'code' && page.renderedHtml"
      v-html="page.renderedHtml"
      class="file-code"
    />

    <div
      v-else-if="kind === 'markdown' && page.renderedHtml"
      v-html="page.renderedHtml"
      class="file-markdown prose dark:prose-invert"
    />

    <div v-else class="file-empty">
      <span class="i-lucide:file file-empty-icon" aria-hidden="true" />
      <p v-if="kind === 'office'">
        Este archivo es muy grande para la vista previa. Descárgalo para abrirlo.
      </p>
      <p v-else>Este archivo no tiene vista previa.</p>
    </div>

    <FileNav :nav="page.neighbours" />
  </div>
</template>

<style scoped>
.file-view {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
}

.file-code {
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 0.75rem;
}

.file-code :deep(.shiki) {
  overflow-x: auto;
  padding: 1rem;
  border-radius: 0.5rem;
  font-size: 0.875rem;
  line-height: 1.7;
}

.file-code :deep(.shiki code) {
  font-family: var(--font-mono);
}

.file-markdown {
  max-width: none;
  padding: 1.5rem;
  border: 1px solid var(--border);
  border-radius: 0.75rem;
  background: var(--bg-subtle);
}

.file-markdown :deep(h1),
.file-markdown :deep(h2),
.file-markdown :deep(h3),
.file-markdown :deep(h4),
.file-markdown :deep(h5),
.file-markdown :deep(h6),
.file-markdown :deep(code),
.file-markdown :deep(pre) {
  font-family: var(--font-mono);
}

.file-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
  padding-block: 4rem;
  color: var(--fg-muted);
  font-size: 0.875rem;
  line-height: 1.5;
  text-align: center;
}

.file-empty p {
  margin: 0;
}

.file-empty-icon {
  width: 4rem;
  height: 4rem;
  color: var(--fg-subtle);
}
</style>
