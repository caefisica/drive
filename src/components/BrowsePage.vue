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
    <DriveTabs :drives="page.drives" :drive-idx="page.driveIdx" />
    <p
      v-if="page.type === 'directory' && page.segments.length === 0"
      class="-mt-2 text-sm text-fg-muted"
    >
      Material de @caefisica para estudiantes de Física: cursos, libros, exámenes y grabaciones.
      Puedes verlo y descargarlo sin una cuenta.
    </p>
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
