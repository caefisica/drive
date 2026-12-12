<script setup lang="ts">
import { computed } from "vue";
import type { FileKind } from "#src/file-kind";
import { formatDate, formatSize } from "#src/format";
import type { FilePage } from "#src/services/page";
import BreadcrumbNav from "#src/components/BreadcrumbNav.vue";
import MediaPlayer from "#src/components/MediaPlayer.vue";

const props = defineProps<{ page: FilePage }>();

const KIND_LABELS: Record<FileKind, string> = {
  folder: "Carpeta",
  video: "Video",
  audio: "Audio",
  image: "Imagen",
  pdf: "PDF",
  code: "Código",
  markdown: "Markdown",
  document: "Documento",
  archive: "Archivo comprimido",
  other: "",
};

const kind = computed(() => props.page.file.kind);

const details = computed(() =>
  [
    KIND_LABELS[kind.value],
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
      <BreadcrumbNav
        :drive-idx="page.driveIdx"
        :segments="page.segments"
        :last-is-current="false"
      />
      <div class="flex flex-wrap items-start gap-x-4 gap-y-3">
        <div class="flex flex-col gap-1 min-w-0 flex-1 basis-64">
          <h1 class="text-lg font-semibold text-fg break-words">{{ page.file.name }}</h1>
          <p v-if="details" class="text-sm text-fg-muted tabular-nums">{{ details }}</p>
        </div>
        <a v-if="page.exportUrl" :href="page.exportUrl" class="btn shrink-0">
          <span class="i-lucide:download w-3.5 h-3.5" aria-hidden="true" />
          Descargar {{ page.exportExt }}
        </a>
        <a v-else :href="page.streamUrl" :download="page.file.name" class="btn shrink-0">
          <span class="i-lucide:download w-3.5 h-3.5" aria-hidden="true" />
          Descargar
        </a>
      </div>
    </header>

    <MediaPlayer
      v-if="kind === 'video' || kind === 'audio'"
      :kind="kind"
      :src="page.streamUrl"
      :name="page.file.name"
    />

    <div v-else-if="kind === 'image'" class="flex justify-center">
      <img
        :src="page.streamUrl"
        :alt="page.file.name"
        class="max-w-full max-h-screen rounded-xl border border-border"
      />
    </div>

    <iframe
      v-else-if="kind === 'pdf'"
      :src="page.streamUrl"
      :title="page.file.name"
      class="w-full h-[80vh] rounded-xl border border-border bg-white"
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
      <p class="text-sm text-fg-muted">Este archivo no tiene vista previa.</p>
    </div>
  </div>
</template>
