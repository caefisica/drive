<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted, watch } from "vue";
import "virtual:uno.css";
import "../src/client/styles/app.css";
import { useNavigation, useRouter } from "@void/vue";
import ActionControl from "#src/client/design-system/ActionControl.vue";
import TextField from "#src/client/design-system/TextField.vue";
import { reloadOnStaleChunk } from "../src/client/runtime/stale-chunks";

// The server cannot know the theme; the head script in void.config.ts sets it before paint.
const theme = ref<"dark" | "light">("dark");

const navigation = useNavigation();
const router = useRouter();

const onSearch = computed(() => router.path === "/search");

// A search starts in the drive on screen: a browse path begins with the drive's id, and the
// results page keeps the scope it was given. The results page offers to drop it.
const scope = computed(() => {
  if (onSearch.value) return router.query.get("d") ?? "";
  return router.path.split("/")[1] ?? "";
});

const searchedFor = () => (onSearch.value ? (router.query.get("q") ?? "") : "");
const query = ref(searchedFor());
watch(onSearch, () => (query.value = searchedFor()));

let prefersLight: MediaQueryList | undefined;
let stopStaleChunks: (() => void) | undefined;

function applyTheme(value: "dark" | "light") {
  theme.value = value;
  document.documentElement.dataset.theme = value;
}

function toggleTheme() {
  applyTheme(theme.value === "dark" ? "light" : "dark");
  localStorage.setItem("theme", theme.value);
}

// Until the user picks a theme, the page follows the system as it changes.
function onSystemTheme(e: MediaQueryListEvent) {
  if (!localStorage.getItem("theme")) applyTheme(e.matches ? "light" : "dark");
}

function onKeydown(e: KeyboardEvent) {
  const target = e.target as HTMLElement;
  const isEditable =
    target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable;
  if (e.key === "/" && !isEditable && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    document.querySelector<HTMLInputElement>("#drive-search")?.focus();
  }
}

onMounted(() => {
  theme.value = document.documentElement.dataset.theme === "light" ? "light" : "dark";
  document.addEventListener("keydown", onKeydown);
  prefersLight = matchMedia("(prefers-color-scheme: light)");
  prefersLight.addEventListener("change", onSystemTheme);
  stopStaleChunks = reloadOnStaleChunk(navigation);
});

onUnmounted(() => {
  stopStaleChunks?.();
  document.removeEventListener("keydown", onKeydown);
  prefersLight?.removeEventListener("change", onSystemTheme);
});
</script>

<template>
  <div class="app-shell">
    <header class="site-header">
      <div class="site-header-backdrop" />
      <div class="layout-container site-header-inner">
        <a href="/" class="site-logo">drive</a>

        <form action="/search" method="get" role="search" class="search-form">
          <TextField
            id="drive-search"
            v-model="query"
            label="Buscar archivos"
            :label-visible="false"
            name="q"
            type="search"
            required
            minlength="3"
            placeholder="Buscar archivos"
          >
            <template #before>
              <span class="i-lucide:search" aria-hidden="true" />
            </template>
          </TextField>
          <input v-if="scope" type="hidden" name="d" :value="scope" />
        </form>

        <ActionControl
          size="icon"
          class="theme-toggle"
          :aria-label="theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'"
          @click="toggleTheme"
        >
          <span :class="theme === 'dark' ? 'i-lucide:sun' : 'i-lucide:moon'" aria-hidden="true" />
        </ActionControl>
      </div>
    </header>

    <main id="main-content" class="layout-container main-content" tabindex="-1">
      <slot />
    </main>

    <!-- Its one hint is a keyboard shortcut, so a phone gets no footer. -->
    <footer class="site-footer">
      <div class="layout-container site-footer-inner">
        <span><kbd>/</kbd> para buscar</span>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.app-shell {
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  background: var(--bg);
  color: var(--fg);
}

.layout-container {
  width: 100%;
  max-width: 64rem;
  padding-inline: 1rem;
  margin-inline: auto;
}

.site-header {
  position: sticky;
  top: 0;
  z-index: 50;
  border-bottom: 1px solid var(--border);
}

.site-header-backdrop {
  position: absolute;
  inset: 0;
  background: color-mix(in oklch, var(--bg) 80%, transparent);
  backdrop-filter: blur(12px);
}

.site-header-inner {
  position: relative;
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-height: 3.5rem;
}

.site-logo {
  display: inline-flex;
  flex: none;
  align-items: center;
  min-height: 2.25rem;
  margin-right: 0.5rem;
  border-radius: 0.25rem;
  color: var(--fg);
  font-family: var(--font-mono);
  font-size: 1rem;
  font-weight: 700;
  line-height: 1.5rem;
  transition: color 150ms;
}

.site-logo:hover {
  color: var(--accent);
}

.site-logo:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.search-form {
  flex: 1;
  max-width: 28rem;
  min-width: 0;
}

.theme-toggle {
  margin-left: auto;
}

.main-content {
  flex: 1;
  padding-block: 1.5rem;
}

.main-content:focus {
  outline: none;
}

.site-footer {
  display: none;
  border-top: 1px solid var(--border);
  margin-top: 2rem;
}

.site-footer-inner {
  display: flex;
  align-items: center;
  min-height: 3rem;
  color: var(--fg-subtle);
  font-family: var(--font-mono);
  font-size: 0.75rem;
  line-height: 1rem;
}

@media (min-width: 640px) {
  .layout-container {
    padding-inline: 1.5rem;
  }

  .main-content {
    padding-block: 2rem;
  }

  .site-footer {
    display: block;
  }
}

@media (pointer: coarse), (max-width: 767px) {
  .site-logo {
    min-height: 2.75rem;
  }
}
</style>
