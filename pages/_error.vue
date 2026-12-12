<script setup lang="ts">
import { Link } from "@void/vue";

// Void's ErrorPageProps, restated: the SFC compiler cannot resolve a props type from a package.
const props = defineProps<{ error: { status: number; message: string } }>();

// Only a 503 carries a message written for visitors (src/services/listing.ts). Other messages are
// internal.
const message =
  props.error.status === 503
    ? props.error.message
    : "Algo falló al cargar esta página. Vuelve a intentarlo en unos minutos.";
</script>

<template>
  <div class="flex flex-col items-center gap-4 py-24 text-center">
    <span class="i-lucide:cloud-alert w-12 h-12 text-fg-subtle" aria-hidden="true" />
    <h1 class="text-lg font-mono text-fg">No se pudo cargar la página</h1>
    <p class="text-sm text-fg-muted max-w-sm">{{ message }}</p>
    <Link href="/" class="btn-accent">Volver al inicio</Link>
  </div>
</template>
