<script setup lang="ts">
import ActionControl from "#src/client/design-system/ActionControl.vue";
import StatusState from "#src/client/design-system/StatusState.vue";

// Void's ErrorPageProps, restated: the SFC compiler cannot resolve a props type from a package.
const props = defineProps<{ error: { status: number; message: string } }>();

// Only a 503 carries a message written for visitors (src/server/catalog/listing.ts). Other messages are
// internal.
const message =
  props.error.status === 503
    ? props.error.message
    : "Algo falló al cargar esta página. Vuelve a intentarlo en unos minutos.";
</script>

<template>
  <StatusState icon="i-lucide:cloud-alert" title="No se pudo cargar la página">
    <p>{{ message }}</p>
    <template #actions>
      <ActionControl href="/" variant="accent">Volver al inicio</ActionControl>
    </template>
  </StatusState>
</template>
