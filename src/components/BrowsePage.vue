<script setup lang="ts">
import type { ShownPage } from "#src/services/page";
import DirectoryView from "#src/components/DirectoryView.vue";
import DriveTabs from "#src/components/DriveTabs.vue";
import FileView from "#src/components/FileView.vue";
import PasswordGate from "#src/components/PasswordGate.vue";

defineProps<{ page: ShownPage }>();
</script>

<template>
  <div class="flex flex-col gap-6">
    <div
      v-if="page.drives.length > 1 || page.contributeUrl"
      class="flex items-center gap-3 min-w-0"
    >
      <DriveTabs class="min-w-0" :drives="page.drives" :drive-idx="page.driveIdx" />
      <a
        v-if="page.contributeUrl"
        :href="page.contributeUrl"
        target="_blank"
        rel="noopener"
        class="btn ml-auto shrink-0 text-sm"
      >
        <span class="i-lucide:upload w-4 h-4" aria-hidden="true" />
        Aportar material
      </a>
    </div>
    <PasswordGate
      v-if="page.type === 'locked'"
      :drive-idx="page.driveIdx"
      :folder-id="page.folderId"
      :return-path="page.path"
    />
    <DirectoryView v-else-if="page.type === 'directory'" :page="page" />
    <FileView v-else :page="page" />
  </div>
</template>
