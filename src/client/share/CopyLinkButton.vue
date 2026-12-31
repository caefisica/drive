<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue";
import ActionControl from "#src/client/design-system/ActionControl.vue";
import { isShareCode } from "#src/shared/share-code";

const props = defineProps<{ driveIdx: number; fileId: string | null }>();

type State = "idle" | "working" | "copied" | "error";
const state = ref<State>("idle");
const announcement = ref("");
let resetTimer: ReturnType<typeof setTimeout> | undefined;

const label = computed(() => {
  if (state.value === "working") return "Copiando…";
  if (state.value === "copied") return "Copiado";
  if (state.value === "error") return "Reintentar";
  return "Copiar enlace";
});

const action = computed(() =>
  state.value === "error" ? "Reintentar copiar enlace" : "Copiar enlace",
);

function storageKey(): string | null {
  return props.fileId === null ? null : `share-link:${props.driveIdx}:${props.fileId}`;
}

function storedUrl(): string | null {
  const key = storageKey();
  if (!key) return null;

  try {
    const code = localStorage.getItem(key);
    return code && isShareCode(code) ? new URL(`/s/${code}`, window.location.origin).href : null;
  } catch {
    return null;
  }
}

function storeCode(code: string): void {
  const key = storageKey();
  if (!key) return;

  try {
    localStorage.setItem(key, code);
  } catch {
    // The link still copies; the browser simply asks the server again next time.
  }
}

async function resolveLink(): Promise<string> {
  if (props.fileId === null) return window.location.href;

  const stored = storedUrl();
  if (stored) return stored;

  const response = await fetch("/api/share", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ driveIdx: props.driveIdx, fileId: props.fileId }),
  });
  const body = (await response.json().catch(() => null)) as { code?: unknown } | null;
  if (!response.ok || typeof body?.code !== "string" || !isShareCode(body.code)) {
    throw new Error(`share request failed with ${response.status}`);
  }

  storeCode(body.code);
  return new URL(`/s/${body.code}`, window.location.origin).href;
}

function copyWithTextarea(text: string): void {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.inset = "0 auto auto 0";
  area.style.opacity = "0";
  document.body.append(area);
  area.select();
  const copied = document.execCommand("copy");
  area.remove();
  if (!copied) throw new Error("copy command refused");
}

async function writeClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  copyWithTextarea(text);
}

function scheduleReset(): void {
  if (resetTimer) clearTimeout(resetTimer);
  resetTimer = setTimeout(() => {
    state.value = "idle";
    announcement.value = "";
  }, 4000);
}

async function copyLink(): Promise<void> {
  // A second press inside one request is ignored; the button stays enabled, so it keeps focus.
  if (state.value === "working") return;
  state.value = "working";
  announcement.value = "";

  try {
    await writeClipboard(await resolveLink());
    state.value = "copied";
    announcement.value = "Enlace copiado.";
  } catch {
    // When the first answer arrived but the browser refused the asynchronous clipboard write, the
    // code is already stored locally and this same button retries without another server write.
    state.value = "error";
    announcement.value = "No se pudo copiar el enlace. Inténtalo de nuevo.";
  } finally {
    scheduleReset();
  }
}

onBeforeUnmount(() => {
  if (resetTimer) clearTimeout(resetTimer);
});
</script>

<template>
  <ActionControl type="button" :aria-label="action" @click="copyLink">
    <span
      v-if="state === 'working'"
      class="i-lucide:loader-circle action-spinner"
      aria-hidden="true"
    />
    <span v-else-if="state === 'copied'" class="i-lucide:check" aria-hidden="true" />
    <span v-else-if="state === 'error'" class="i-lucide:rotate-ccw" aria-hidden="true" />
    <span v-else class="i-lucide:link" aria-hidden="true" />
    <span>{{ label }}</span>
    <span aria-live="polite" class="copy-link-status">{{ announcement }}</span>
  </ActionControl>
</template>

<style scoped>
.copy-link-status {
  position: absolute;
  overflow: hidden;
  width: 1px;
  height: 1px;
  padding: 0;
  border: 0;
  margin: -1px;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
