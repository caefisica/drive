<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";

const props = defineProps<{
  kind: "video" | "audio";
  src: string;
  name: string;
  resumeKey: string;
  // Fills the frame of another site's page instead of sitting in a drive page, with the file's
  // name as a link to that page.
  embed?: { pageUrl: string; autoplay: boolean };
}>();

// A file whose index sits at its end, or one cut into many fragments, makes the browser read far
// into it through the stream route before the first frame. Past this wait the note offers the
// download instead.
const SLOW_MS = 8000;
const IDLE_MS = 2000;
// A class recording runs one or two hours, so the player keeps each file's position in this
// browser and starts there next time. A position this close to either end is not worth keeping.
const EDGE_S = 10;
const RATES = [0.75, 1, 1.25, 1.5, 1.75, 2];
const positionKey = `drive:position:${props.resumeKey}`;
const RATE_KEY = "drive:rate";

const root = ref<HTMLElement>();
const media = ref<HTMLMediaElement>();

// The server renders the browser's own controls; they give way to these once the page runs.
const enhanced = ref(false);
const started = ref(false);
const playing = ref(false);
const waiting = ref(false);
const idle = ref(false);
const slow = ref(false);
const failed = ref(false);
const time = ref(0);
const duration = ref(0);
const buffered = ref({ start: 0, end: 0 });
const volume = ref(1);
const muted = ref(false);
const rate = ref(1);
const resume = ref(0);
const hover = ref<number | null>(null);
const dragging = ref<"progress" | "volume" | null>(null);
const fullscreen = ref(false);
const canPip = ref(false);
const canFull = ref(false);

const isVideo = props.kind === "video";
const noun = isVideo ? "El video" : "El audio";

function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

// Storage can be blocked or full; the player works without it.
function load(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {}
}

let slowTimer: ReturnType<typeof setTimeout> | undefined;
let idleTimer: ReturnType<typeof setTimeout> | undefined;

function startSlowTimer() {
  clearTimeout(slowTimer);
  slowTimer = setTimeout(() => (slow.value = true), SLOW_MS);
}

function loaded() {
  clearTimeout(slowTimer);
  slow.value = false;
  waiting.value = false;
}

function onWaiting() {
  waiting.value = true;
  startSlowTimer();
}

function wake() {
  idle.value = false;
  clearTimeout(idleTimer);
  if (isVideo && playing.value) idleTimer = setTimeout(() => (idle.value = true), IDLE_MS);
}

function remember() {
  const m = media.value;
  if (!m || !m.duration) return;
  const keep = m.currentTime > EDGE_S && m.currentTime < m.duration - EDGE_S;
  store(positionKey, keep ? String(Math.floor(m.currentTime)) : null);
}

let savedAt = 0;
function onTimeUpdate() {
  const m = media.value!;
  time.value = m.currentTime;
  if (Math.abs(m.currentTime - savedAt) < 5) return;
  savedAt = m.currentTime;
  remember();
}

function onMetadata() {
  const m = media.value!;
  loaded();
  duration.value = m.duration;
  if (resume.value > EDGE_S && resume.value < m.duration - EDGE_S) m.currentTime = resume.value;
  else resume.value = 0;
}

// The range that holds the playhead is the one the listener cares about.
function onProgress() {
  const m = media.value!;
  const b = m.buffered;
  if (!b.length) return;
  let i = b.length - 1;
  for (let j = 0; j < b.length; j++) {
    if (b.start(j) <= m.currentTime && m.currentTime <= b.end(j)) i = j;
  }
  buffered.value = { start: b.start(i), end: b.end(i) };
}

function onVolume() {
  volume.value = media.value!.volume;
  muted.value = media.value!.muted;
}

function onPlay() {
  started.value = playing.value = true;
  wake();
}

function onPause() {
  playing.value = false;
  remember();
  wake();
}

function onEnded() {
  store(positionKey, null);
  resume.value = 0;
}

function toggle() {
  const m = media.value!;
  if (m.paused) void m.play();
  else m.pause();
}

function start() {
  void media.value!.play();
  root.value?.focus({ preventScroll: true });
}

// A tap on a phone shows the hidden controls first, as a mouse move does; it toggles playback
// only once they are visible.
let lastPointer = "mouse";
function onVideoClick() {
  if (lastPointer === "touch" && idle.value) wake();
  else toggle();
}

function seek(seconds: number) {
  const m = media.value!;
  if (!m.duration) return;
  m.currentTime = Math.min(m.duration, Math.max(0, seconds));
  time.value = m.currentTime;
  wake();
}

function setVolume(v: number) {
  const m = media.value!;
  m.volume = Math.min(1, Math.max(0, v));
  m.muted = m.volume === 0;
}

function toggleMute() {
  const m = media.value!;
  if (m.muted || m.volume === 0) {
    m.muted = false;
    if (m.volume === 0) m.volume = 1;
  } else {
    m.muted = true;
  }
}

function setRate(event: Event) {
  rate.value = Number((event.target as HTMLSelectElement).value);
  media.value!.playbackRate = rate.value;
  store(RATE_KEY, String(rate.value));
}

function togglePip() {
  const video = media.value as HTMLVideoElement;
  if (document.pictureInPictureElement) void document.exitPictureInPicture();
  else void video.requestPictureInPicture();
}

// An iPhone has no Fullscreen API for elements; only the video itself goes full screen there, with
// the system's controls.
function toggleFull() {
  const video = media.value as HTMLVideoElement & { webkitEnterFullscreen?: () => void };
  if (document.fullscreenElement) void document.exitFullscreen();
  else if (document.fullscreenEnabled) void root.value!.requestFullscreen();
  else video.webkitEnterFullscreen?.();
}

function fraction(event: PointerEvent, vertical: boolean): number {
  const r = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const f = vertical ? (r.bottom - event.clientY) / r.height : (event.clientX - r.left) / r.width;
  return Math.min(1, Math.max(0, f));
}

function applyDrag(target: "progress" | "volume", f: number) {
  if (target === "progress") seek(f * duration.value);
  else setVolume(f);
}

function dragStart(target: "progress" | "volume", event: PointerEvent) {
  if (event.button !== 0) return;
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  dragging.value = target;
  applyDrag(target, fraction(event, target === "volume"));
}

function dragMove(target: "progress" | "volume", event: PointerEvent) {
  const f = fraction(event, target === "volume");
  if (dragging.value === target) applyDrag(target, f);
  if (target === "progress" && event.pointerType === "mouse") hover.value = f;
}

function dragEnd() {
  dragging.value = null;
}

function onProgressKey(event: KeyboardEvent) {
  if (event.key === "Home") seek(0);
  else if (event.key === "End") seek(duration.value);
  else return;
  event.preventDefault();
}

function onVolumeKey(event: KeyboardEvent) {
  const step = { ArrowUp: 0.1, ArrowRight: 0.1, ArrowDown: -0.1, ArrowLeft: -0.1 }[event.key];
  if (step !== undefined) setVolume(volume.value + step);
  else if (event.key === "Home") setVolume(0);
  else if (event.key === "End") setVolume(1);
  else return;
  event.preventDefault();
  event.stopPropagation();
}

// Keys act while focus is anywhere in the player, except in the speed menu.
function onKey(event: KeyboardEvent) {
  const target = event.target as HTMLElement;
  if (target.tagName === "SELECT" || event.metaKey || event.ctrlKey || event.altKey) return;
  const m = media.value!;
  const k = event.key.toLowerCase();
  if (k === " " || k === "k") {
    if (k === " " && target.tagName === "BUTTON") return;
    toggle();
  } else if (k === "m") toggleMute();
  else if (k === "f" && canFull.value) toggleFull();
  else if (k === "p" && canPip.value) togglePip();
  else if (k === "arrowleft") seek(m.currentTime - 5);
  else if (k === "arrowright") seek(m.currentTime + 5);
  else if (k === "j") seek(m.currentTime - 10);
  else if (k === "l") seek(m.currentTime + 10);
  else if (/^[0-9]$/.test(k)) seek((Number(k) / 10) * m.duration);
  else return;
  event.preventDefault();
  wake();
}

function onFullscreenChange() {
  fullscreen.value = document.fullscreenElement === root.value;
}

onMounted(() => {
  const m = media.value!;
  resume.value = Number(load(positionKey)) || 0;
  const savedRate = Number(load(RATE_KEY));
  rate.value = RATES.includes(savedRate) ? savedRate : 1;
  m.playbackRate = rate.value;
  canPip.value = isVideo && document.pictureInPictureEnabled;
  canFull.value = isVideo && (document.fullscreenEnabled || "webkitEnterFullscreen" in m);
  // The metadata can arrive before the page runs.
  if (m.readyState >= 1) onMetadata();
  onVolume();
  enhanced.value = true;
  if (m.readyState < 2) startSlowTimer();
  // A browser may refuse to start with sound; the start button stays for the click it needs.
  if (props.embed?.autoplay) m.play().catch(() => {});
  document.addEventListener("fullscreenchange", onFullscreenChange);
  window.addEventListener("pagehide", remember);
});

// Moving to a neighbouring file replaces this player without a page load, so the position is
// kept here too.
onBeforeUnmount(() => {
  remember();
  clearTimeout(slowTimer);
  clearTimeout(idleTimer);
  document.removeEventListener("fullscreenchange", onFullscreenChange);
  window.removeEventListener("pagehide", remember);
});

const playedPct = computed(() => (duration.value ? (time.value / duration.value) * 100 : 0));
const bufferedStyle = computed(() => {
  const d = duration.value;
  if (!d) return { left: "0", width: "0" };
  const { start: s, end: e } = buffered.value;
  return { left: `${(s / d) * 100}%`, width: `${((e - s) / d) * 100}%` };
});
const level = computed(() => (muted.value ? 0 : volume.value));
const startLabel = computed(() => {
  const what = resume.value ? `Continuar desde ${clock(resume.value)}` : "Reproducir";
  return duration.value ? `${what} · ${clock(duration.value)}` : what;
});
</script>

<template>
  <div
    :class="[
      'media-player',
      embed && isVideo && 'media-player--fill',
      !embed && 'media-player--spaced',
    ]"
  >
    <div
      ref="root"
      :class="['player', isVideo ? 'player-video' : 'player-audio', embed && 'player-embed']"
      :data-enhanced="enhanced || undefined"
      :data-started="started || !isVideo || undefined"
      :data-idle="idle || undefined"
      :tabindex="enhanced ? 0 : undefined"
      :role="enhanced ? 'region' : undefined"
      :aria-label="enhanced ? name : undefined"
      @keydown="onKey"
      @pointermove="wake"
      @pointerdown="lastPointer = $event.pointerType"
      @focusin="wake"
    >
      <component
        :is="kind"
        ref="media"
        :src="src"
        :controls="!enhanced"
        preload="metadata"
        playsinline
        :aria-label="name"
        @loadedmetadata="onMetadata"
        @timeupdate="onTimeUpdate"
        @progress="onProgress"
        @volumechange="onVolume"
        @play="onPlay"
        @pause="onPause"
        @ended="onEnded"
        @loadeddata="loaded"
        @playing="loaded"
        @canplay="loaded"
        @waiting="onWaiting"
        @error="failed = true"
        @click="onVideoClick"
        @dblclick="canFull && toggleFull()"
      />

      <template v-if="enhanced">
        <div v-if="isVideo" class="player-shade" />
        <a v-if="embed" class="player-title" :href="embed.pageUrl" target="_blank" rel="noopener">
          <span class="player-title-name">{{ name }}</span>
          <span class="i-lucide:external-link player-title-icon" aria-hidden="true" />
        </a>
        <span v-if="isVideo && waiting && playing" class="player-spinner" aria-hidden="true" />

        <button v-if="isVideo" type="button" class="player-start" @click="start">
          <span class="player-start-icon"><span class="i-lucide:play" aria-hidden="true" /></span>
          <span>{{ startLabel }}</span>
        </button>

        <div class="player-controls">
          <button
            type="button"
            class="player-button"
            :aria-label="playing ? 'Pausar' : 'Reproducir'"
            @click="toggle"
          >
            <span :class="playing ? 'i-lucide:pause' : 'i-lucide:play'" aria-hidden="true" />
          </button>

          <div class="player-sound">
            <button
              type="button"
              class="player-button"
              :aria-label="level ? 'Silenciar' : 'Activar sonido'"
              @click="toggleMute"
            >
              <span :class="level ? 'i-lucide:volume-2' : 'i-lucide:volume-x'" aria-hidden="true" />
            </button>
            <div class="player-volume" :data-dragging="dragging === 'volume' || undefined">
              <div
                class="player-volume-track"
                tabindex="0"
                role="slider"
                aria-label="Volumen"
                aria-orientation="vertical"
                aria-valuemin="0"
                aria-valuemax="100"
                :aria-valuenow="Math.round(level * 100)"
                @pointerdown="dragStart('volume', $event)"
                @pointermove="dragMove('volume', $event)"
                @pointerup="dragEnd"
                @pointercancel="dragEnd"
                @keydown="onVolumeKey"
              >
                <div class="player-volume-fill" :style="{ height: `${level * 100}%` }" />
              </div>
            </div>
          </div>

          <div class="player-timeline">
            <span class="player-time">{{ clock(time) }}</span>
            <div
              class="player-progress"
              :data-dragging="dragging === 'progress' || undefined"
              tabindex="0"
              role="slider"
              aria-label="Posición"
              aria-valuemin="0"
              :aria-valuemax="Math.floor(duration)"
              :aria-valuenow="Math.floor(time)"
              :aria-valuetext="`${clock(time)} de ${clock(duration)}`"
              @pointerdown="dragStart('progress', $event)"
              @pointermove="dragMove('progress', $event)"
              @pointerup="dragEnd"
              @pointercancel="dragEnd"
              @pointerleave="hover = null"
              @keydown="onProgressKey"
            >
              <div class="player-progress-mask">
                <div class="player-buffered" :style="bufferedStyle" />
                <div
                  v-if="hover !== null && duration"
                  class="player-hovered"
                  :style="{ width: `${hover * 100}%` }"
                />
                <div class="player-played" :style="{ width: `${playedPct}%` }" />
              </div>
              <div
                v-if="hover !== null && duration"
                class="player-preview-time"
                :style="{ left: `${hover * 100}%` }"
              >
                <b>{{ clock(hover * duration) }}</b> / {{ clock(duration) }}
              </div>
            </div>
            <span class="player-time">−{{ clock(duration - time) }}</span>
          </div>

          <select class="player-rate" aria-label="Velocidad" :value="rate" @change="setRate">
            <option v-for="r in RATES" :key="r" :value="r">{{ r }}×</option>
          </select>
          <button
            v-if="canPip"
            type="button"
            class="player-button player-pip"
            aria-label="Imagen en imagen"
            @click="togglePip"
          >
            <span class="i-lucide:picture-in-picture-2" aria-hidden="true" />
          </button>
          <button
            v-if="canFull"
            type="button"
            class="player-button"
            :aria-label="fullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'"
            @click="toggleFull"
          >
            <span
              :class="fullscreen ? 'i-lucide:minimize' : 'i-lucide:maximize'"
              aria-hidden="true"
            />
          </button>
        </div>
      </template>
    </div>

    <p v-if="failed" role="alert" :class="['player-message', embed && 'player-message--embed']">
      Este navegador no puede reproducir el archivo.
      <a :href="src" :download="name" class="player-message-link">Descárgalo</a> para verlo en tu
      equipo.
    </p>
    <p v-else-if="slow" role="status" :class="['player-message', embed && 'player-message--embed']">
      {{ noun }} tarda en cargar desde Google Drive. Puedes esperar o
      <a :href="src" :download="name" class="player-message-link">descargarlo</a>.
    </p>
  </div>
</template>

<style scoped>
/*
 * A video's controls float over a shade at its bottom and slide away after two idle seconds while
 * it plays. An audio file gets the same controls as a bar in the page's colours.
 */
.media-player {
  display: flex;
  flex-direction: column;
}

.media-player--fill {
  height: 100%;
}

.media-player--spaced {
  gap: 0.75rem;
}

.player {
  position: relative;
  border: 1px solid var(--border);
  border-radius: 0.75rem;
  font-family: var(--font-mono);
  font-size: 0.875rem;
  font-weight: 400;
  outline: none;
}

.player:focus-visible {
  box-shadow:
    0 0 0 2px var(--bg),
    0 0 0 4px color-mix(in oklch, var(--fg) 50%, transparent);
}

.player-video {
  overflow: hidden;
  aspect-ratio: 16 / 9;
  background: #000;
  color: #fff;
  container: player / inline-size;
  --track: #fff3;
  --fill: #fff;
  --hover: #fff3;
}

.player-video video {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.player-video[data-enhanced] video {
  cursor: pointer;
}

.player-video:fullscreen,
.player-embed {
  border: 0;
  border-radius: 0;
}

/* The frame sets the size; the notes below the video take their line from it. */
.player-video.player-embed {
  flex: 1;
  min-height: 0;
  aspect-ratio: auto;
}

.player-video[data-idle],
.player-video[data-idle] * {
  cursor: none;
}

.player-audio {
  padding: 0.5rem 0.75rem;
  background: var(--bg-subtle);
  color: var(--fg);
  container: player / inline-size;
  --track: var(--bg-elevated);
  --fill: var(--fg);
  --hover: var(--bg-muted);
}

.player-audio audio {
  display: block;
  width: 100%;
}

.player-audio[data-enhanced] audio {
  display: none;
}

.player-shade {
  position: absolute;
  inset: auto 0 0;
  height: 7.5rem;
  pointer-events: none;
  background: linear-gradient(to top, #0008, #0004 2.5rem, #0001 5rem, transparent);
  transition: opacity 250ms ease-out;
}

.player-start {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: flex-end;
  gap: 0.75rem;
  padding: 1rem;
  border: 0;
  background: linear-gradient(to top, #0009, transparent 50%);
  color: #fff;
  font: inherit;
  font-size: 0.875rem;
  text-align: left;
  text-shadow: 0 1px 2px #0008;
  cursor: pointer;
}

.player-start-icon {
  display: inline-flex;
  flex: none;
  padding: 0.75rem;
  border-radius: 50%;
  background: #fff;
  color: #000;
  text-shadow: none;
  transition: transform 150ms ease-out;
}

.player-start:hover .player-start-icon {
  transform: scale(1.06);
}

.player-spinner {
  position: absolute;
  top: calc(50% - 1.25rem);
  left: calc(50% - 1.25rem);
  width: 2.5rem;
  height: 2.5rem;
  border: 3px solid #fff4;
  border-top-color: #fff;
  border-radius: 50%;
  pointer-events: none;
  animation: player-spin 800ms linear infinite;
}

@keyframes player-spin {
  to {
    transform: rotate(1turn);
  }
}

.player-controls {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.player-video .player-controls {
  position: absolute;
  inset: auto 0 1rem;
  gap: 0.75rem;
  padding: 0 min(3rem, 6%);
  transition:
    opacity 250ms ease-out,
    transform 250ms ease-out;
}

.player-video:not([data-started]) .player-controls,
.player-video:not([data-started]) .player-shade,
.player-video[data-started] .player-start {
  display: none;
}

.player-video[data-idle] .player-shade,
.player-video[data-idle] .player-title {
  opacity: 0;
}

.player-title {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  max-width: 100%;
  color: inherit;
  text-decoration: none;
}

.player-title:hover {
  text-decoration: underline;
}

.player-title-name {
  overflow: hidden;
  min-width: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.player-title-icon {
  flex: none;
}

.player-video .player-title {
  position: absolute;
  inset: 0 0 auto;
  padding: 0.75rem 0.75rem 1.5rem;
  background: linear-gradient(to bottom, #0008, transparent);
  transition: opacity 250ms ease-out;
}

.player-audio .player-title {
  margin-bottom: 0.25rem;
}

.player-video[data-idle] .player-controls {
  opacity: 0;
  transform: translateY(1rem);
}

@container player (width <= 40rem) {
  .player-video .player-controls {
    inset: auto 0 0.75rem;
    gap: 0.5rem;
    padding: 0 0.75rem;
  }

  .player-video .player-rate,
  .player-pip {
    display: none;
  }
}

@container player (width <= 24rem) {
  .player-audio .player-rate {
    display: none;
  }
}

.player-button,
.player-rate {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  height: 2.25rem;
  border: 0;
  border-radius: 9999px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  transition:
    background-color 150ms,
    transform 150ms;
}

.player-button:hover,
.player-button:focus-visible,
.player-rate:hover,
.player-rate:focus-visible {
  outline: none;
  background: var(--hover);
}

.player-button:active,
.player-rate:active {
  transform: scale(0.97);
}

.player-button {
  width: 2.25rem;
  font-size: 1rem;
}

.player-rate {
  width: 3.25rem;
  padding: 0 0.5rem;
  border-radius: 0.5rem;
  font: inherit;
  text-align: center;
  text-align-last: center;
  appearance: none;
}

.player-rate option {
  background: var(--bg-subtle);
  color: var(--fg);
}

@media (pointer: coarse) {
  .player-button,
  .player-rate {
    height: 2.75rem;
  }

  .player-button {
    width: 2.75rem;
  }
}

/* The volume rises above its button on hover or focus; the ::before bridges the gap between them. */
.player-sound {
  position: relative;
}

.player-volume {
  position: absolute;
  bottom: calc(100% + 0.5rem);
  left: 50%;
  z-index: 1;
  padding: 0.75rem;
  border-radius: 0.5rem;
  background: var(--hover);
  backdrop-filter: blur(8px);
  transform: translateX(-50%);
  visibility: hidden;
}

.player-audio .player-volume {
  border: 1px solid var(--border);
  background: var(--bg-subtle);
}

.player-volume::before {
  content: "";
  position: absolute;
  inset: -0.5rem -0.5rem -0.75rem;
  z-index: -1;
}

/* A phone sets its volume with its buttons; a page cannot. */
@media (hover: hover) {
  .player-sound:hover .player-volume,
  .player-volume:focus-within,
  .player-volume[data-dragging] {
    visibility: visible;
  }
}

.player-volume-track {
  position: relative;
  width: 0.25rem;
  height: 3.5rem;
  border-radius: 9999px;
  background: var(--track);
  cursor: pointer;
  touch-action: none;
  user-select: none;
}

.player-volume-fill {
  position: absolute;
  inset: auto 0 0;
  border-radius: inherit;
  background: var(--fill);
}

.player-volume-fill::after {
  content: "";
  position: absolute;
  top: -0.25rem;
  left: calc(50% - 0.25rem);
  width: 0.5rem;
  height: 0.5rem;
  border-radius: 50%;
  background: var(--fill);
}

.player-timeline {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
  white-space: nowrap;
}

.player-time {
  font-variant-numeric: tabular-nums;
}

/* The ::before widens the hit area; the track itself stays a hairline until hovered or pressed. */
.player-progress {
  position: relative;
  flex: 1;
  min-width: 1.5rem;
  height: 0.25rem;
  border-radius: 9999px;
  background: var(--track);
  cursor: pointer;
  touch-action: none;
  user-select: none;
  transition: height 250ms ease-out;
}

.player-progress::before {
  content: "";
  position: absolute;
  inset: -1rem -0.5rem;
}

.player-progress[data-dragging] {
  height: 0.4375rem;
}

@media (hover: hover) {
  .player-progress:hover {
    height: 0.4375rem;
  }
}

.player-progress:focus-visible {
  outline: 2px solid var(--fill);
  outline-offset: 4px;
}

.player-progress-mask {
  position: relative;
  height: 100%;
  overflow: hidden;
  border-radius: inherit;
  pointer-events: none;
}

.player-buffered,
.player-hovered,
.player-played {
  position: absolute;
  inset-block: 0;
}

.player-hovered {
  left: 0;
  background: color-mix(in oklch, var(--fill) 35%, transparent);
}

.player-buffered {
  background: var(--track);
}

.player-played {
  left: 0;
  background: var(--fill);
}

.player-preview-time {
  position: absolute;
  pointer-events: none;
  top: -2.75rem;
  color: color-mix(in oklch, var(--fill) 60%, transparent);
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
  font-weight: 400;
  transform: translateX(-50%);
}

.player-video .player-preview-time {
  text-shadow: 0 1px 2px #0008;
}

.player-preview-time b {
  color: var(--fill);
  font-weight: 700;
}

.player-message {
  margin-top: 0;
  color: var(--fg-muted);
  font-family: var(--font-sans);
  font-size: 0.875rem;
  line-height: 1.5;
}

.player-message--embed {
  padding: 0.5rem 0.75rem;
  margin-top: 0;
}

.player-message-link {
  color: var(--accent);
  text-decoration: underline;
}

@media (prefers-reduced-motion: reduce) {
  .player-controls,
  .player-shade,
  .player-title,
  .player-progress {
    transition: none;
  }
}
</style>
