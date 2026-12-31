<script lang="ts">
// The page sits in another site's frame, so it carries none of drive's header or footer.
export const layout = false;
</script>

<script setup lang="ts">
import "virtual:uno.css";
import "../../src/client/styles/app.css";
import MediaPlayer from "#src/client/viewers/MediaPlayer.vue";
import type { Props } from "./[fileId].server";

const props = defineProps<Props>();
</script>

<template>
  <main class="embed">
    <MediaPlayer
      :kind="props.embed.file.kind"
      :src="props.embed.streamUrl"
      :name="props.embed.file.name"
      :resume-key="props.embed.file.id"
      :embed="{ pageUrl: props.embed.pageUrl, autoplay: props.autoplay }"
    />
  </main>
</template>

<style scoped>
.embed {
  display: flex;
  flex-direction: column;
  justify-content: center;
  height: 100vh;
  height: 100dvh;
}

.embed > :deep(*) {
  width: 100%;
}
</style>
