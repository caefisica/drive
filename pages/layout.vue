<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted, watch } from "vue";
import "virtual:uno.css";
import "../src/styles/app.css";
import { useNavigation, useRouter } from "@void/vue";
import { reloadOnStaleChunk } from "../src/stale-chunks";

// The server cannot know the theme; the head script in void.config.ts sets it before paint.
const theme = ref<"dark" | "light">("dark");

const navigation = useNavigation();
const router = useRouter();

const onSearch = computed(() => router.path === "/search");

// A search starts in the drive on screen: a browse path begins with the drive's slug, and the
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
  <div class="min-h-screen flex flex-col bg-bg text-fg">
    <header class="sticky top-0 z-50 border-b border-border">
      <div class="absolute inset-0 bg-bg/80 backdrop-blur-md" />
      <div class="relative container min-h-14 flex items-center gap-3">
        <!-- A full load, because `/` answers with a redirect to the first drive. -->
        <a
          href="/"
          class="font-mono font-bold text-fg hover:text-accent transition-colors mr-2 shrink-0"
        >
          drive
        </a>

        <form action="/search" method="get" role="search" class="flex-1 max-w-md">
          <div class="relative">
            <label for="drive-search" class="sr-only">Buscar archivos</label>
            <span
              class="absolute left-3 top-1/2 -translate-y-1/2 i-lucide:search w-3.5 h-3.5 text-fg-subtle pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="drive-search"
              v-model="query"
              name="q"
              type="search"
              required
              minlength="3"
              placeholder="Buscar archivos..."
              class="field pl-8 pr-3 py-1.5"
            />
            <input v-if="scope" type="hidden" name="d" :value="scope" />
          </div>
        </form>

        <button
          type="button"
          class="btn ml-auto w-9 h-9 p-0"
          :aria-label="theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'"
          @click="toggleTheme"
        >
          <span
            :class="theme === 'dark' ? 'i-lucide:sun' : 'i-lucide:moon'"
            class="w-4 h-4"
            aria-hidden="true"
          />
        </button>
      </div>
    </header>

    <main id="main-content" class="container flex-1 py-6 sm:py-8" tabindex="-1">
      <slot />
    </main>

    <!-- Its one hint is a keyboard shortcut, so a phone gets no footer. -->
    <footer class="hidden sm:block border-t border-border mt-8">
      <div class="container min-h-12 flex items-center text-fg-subtle text-xs font-mono">
        <span><kbd>/</kbd> para buscar</span>
      </div>
    </footer>
  </div>
</template>
