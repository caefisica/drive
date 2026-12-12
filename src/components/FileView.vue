<script setup lang="ts">
import { computed } from "vue";
import type { FilePage } from "#src/services/page";
import BreadcrumbNav from "#src/components/BreadcrumbNav.vue";
import MediaPlayer from "#src/components/MediaPlayer.vue";

const props = defineProps<{ page: FilePage }>();

const kind = computed(() => props.page.file.kind);
</script>

<template>
  <div class="flex flex-col gap-6">
    <div class="flex items-center gap-4 flex-wrap">
      <BreadcrumbNav
        :drive-idx="page.driveIdx"
        :drive-name="page.drive.name"
        :segments="[...page.segments, page.file.name]"
      />
      <a v-if="page.exportUrl" :href="page.exportUrl" class="btn ml-auto shrink-0">
        <span class="i-lucide:download w-3.5 h-3.5" aria-hidden="true" />
        Descargar {{ page.exportExt }}
      </a>
      <a v-else :href="page.streamUrl" :download="page.file.name" class="btn ml-auto shrink-0">
        <span class="i-lucide:download w-3.5 h-3.5" aria-hidden="true" />
        Descargar
      </a>
    </div>

    <h1 class="sr-only">{{ page.file.name }}</h1>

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
      <p class="font-mono text-fg break-all">{{ page.file.name }}</p>
      <p class="text-sm text-fg-muted">Este archivo no tiene vista previa.</p>
    </div>
  </div>
</template>
