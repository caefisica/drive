<script setup lang="ts">
import type { Props } from "./[...path].server";
import DirectoryView from "#src/components/DirectoryView.vue";
import FileView from "#src/components/FileView.vue";
import PasswordGate from "#src/components/PasswordGate.vue";

defineProps<Props>();
</script>

<template>
  <PasswordGate
    v-if="page.type === 'locked'"
    :drive-idx="page.driveIdx"
    :folder-id="page.folderId"
    :return-path="page.path"
  />
  <DirectoryView v-else-if="page.type === 'directory'" :page="page" />
  <FileView v-else :page="page" />
</template>
