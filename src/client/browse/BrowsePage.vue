<script setup lang="ts">
import type { ShownPage } from "#src/shared/view-models";
import DirectoryView from "#src/client/browse/DirectoryView.vue";
import DriveTabs from "#src/client/browse/DriveTabs.vue";
import FileView from "#src/client/browse/FileView.vue";
import PasswordGate from "#src/client/access/PasswordGate.vue";

defineProps<{ page: ShownPage }>();
</script>

<template>
  <div class="browse-page">
    <DriveTabs :drives="page.drives" :drive-idx="page.driveIdx" />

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

<style scoped>
.browse-page {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}
</style>
