<script setup lang="ts">
import { computed } from "vue";
import { formatDate, formatSize } from "#src/format";
import { KIND_DISPLAY } from "#src/kind-display";
import type { FilePage } from "#src/services/page";
import BreadcrumbNav from "#src/components/BreadcrumbNav.vue";
import CopyLinkButton from "#src/components/CopyLinkButton.vue";
import FileNav from "#src/components/FileNav.vue";
import ImageView from "#src/components/ImageView.vue";
import MediaPlayer from "#src/components/MediaPlayer.vue";
import OfficeView from "#src/components/OfficeView.vue";
import PdfView from "#src/components/PdfView.vue";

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
  <div class="flex flex-col gap-6">
    <header class="flex flex-col gap-3">
      <BreadcrumbNav :drive="page.drive" :segments="page.segments" :last-is-current="false" />
      <div class="flex flex-wrap items-baseline gap-x-4 gap-y-3">
        <div class="flex flex-col gap-1 min-w-0 flex-1 basis-64">
          <h1 class="text-lg font-bold text-fg break-words">{{ page.file.name }}</h1>
          <p v-if="details" class="text-sm text-fg-muted tabular-nums">{{ details }}</p>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <CopyLinkButton :drive-idx="page.driveIdx" :file-id="page.shareId" />
          <a v-if="page.exportUrl" :href="page.exportUrl" class="btn min-h-11 shrink-0">
            <span class="i-lucide:download w-3.5 h-3.5" aria-hidden="true" />
            Descargar {{ page.exportExt }}
          </a>
          <a v-else :href="page.streamUrl" :download="page.file.name" class="btn min-h-11 shrink-0">
            <span class="i-lucide:download w-3.5 h-3.5" aria-hidden="true" />
            Descargar
          </a>
        </div>
      </div>
    </header>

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
      class="overflow-auto rounded-xl border border-border"
    />

    <div
      v-else-if="kind === 'markdown' && page.renderedHtml"
      v-html="page.renderedHtml"
      class="prose dark:prose-invert max-w-none rounded-xl border border-border bg-bg-subtle p-6"
    />

    <div v-else class="flex flex-col items-center gap-4 py-16 text-center">
      <span class="i-lucide:file w-16 h-16 text-fg-subtle" aria-hidden="true" />
      <p v-if="kind === 'office'" class="text-sm text-fg-muted">
        Este archivo es muy grande para la vista previa. Descárgalo para abrirlo.
      </p>
      <p v-else class="text-sm text-fg-muted">Este archivo no tiene vista previa.</p>
    </div>

    <FileNav :nav="page.neighbours" />
  </div>
</template>
