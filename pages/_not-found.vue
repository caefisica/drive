<script setup lang="ts">
import { Link } from "@void/vue";
</script>

<template>
  <div class="flex flex-col items-center gap-4 py-24 text-center">
    <span class="i-lucide:folder-x w-12 h-12 text-fg-subtle" aria-hidden="true" />
    <h1 class="text-lg font-mono text-fg">No encontramos esta página</h1>
    <p class="text-sm text-fg-muted max-w-sm">
      El archivo o la carpeta pudo cambiar de nombre o de lugar. Búscalo por su nombre.
    </p>
    <Link href="/" class="btn-accent">Volver al inicio</Link>
  </div>
</template>
