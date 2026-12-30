<script setup lang="ts">
import ActionControl from "#src/components/ActionControl.vue";
import StatusState from "#src/components/StatusState.vue";
</script>

<template>
  <StatusState icon="i-lucide:folder-x" title="No encontramos esta página">
    <p>El archivo o la carpeta pudo cambiar de nombre o de lugar. Búscalo por su nombre.</p>
    <template #actions>
      <ActionControl href="/" variant="accent">Volver al inicio</ActionControl>
    </template>
  </StatusState>
</template>
