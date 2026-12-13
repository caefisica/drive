<script setup lang="ts">
import type { Props } from "./[...path].server";
import BrowsePage from "#src/components/BrowsePage.vue";

defineProps<Props>();
</script>

<template>
  <BrowsePage :page="page" />
</template>
