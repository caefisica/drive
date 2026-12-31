<script setup lang="ts">
import type { Props } from "./[...path].server";
import BrowsePage from "#src/client/browse/BrowsePage.vue";

defineProps<Props>();
</script>

<template>
  <BrowsePage :page="page" />
</template>
