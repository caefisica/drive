<script setup lang="ts">
import { ref } from "vue";
import ActionControl from "#src/client/design-system/ActionControl.vue";
import StatusState from "#src/client/design-system/StatusState.vue";
import TextField from "#src/client/design-system/TextField.vue";

const props = defineProps<{
  driveIdx: number;
  folderId: string;
  returnPath: string;
}>();

// The statuses of routes/api/unlock.ts. Its English messages are for API clients.
const UNLOCK_ERRORS: Record<number, string> = {
  401: "Contraseña incorrecta.",
  404: "Esta carpeta ya no tiene contraseña. Recarga la página.",
  429: "Demasiados intentos. Espera un minuto.",
};

const password = ref("");
const error = ref("");
const loading = ref(false);

async function submit() {
  // A repeat submit inside one request is ignored; the control stays enabled and keeps focus.
  if (loading.value || !password.value.trim()) return;
  loading.value = true;
  error.value = "";

  try {
    const res = await fetch("/api/unlock", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        driveIdx: props.driveIdx,
        folderId: props.folderId,
        password: password.value,
      }),
    });

    if (res.ok) window.location.reload();
    else error.value = UNLOCK_ERRORS[res.status] ?? "No se pudo verificar. Inténtalo de nuevo.";
  } catch {
    error.value = "Sin conexión. Inténtalo de nuevo.";
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <StatusState icon="i-lucide:lock" title="Contraseña requerida">
    <p>Esta carpeta está protegida.</p>

    <form class="password-form" @submit.prevent="submit">
      <TextField
        v-model="password"
        label="Contraseña"
        type="password"
        autocomplete="current-password"
        required
      />
      <p v-if="error" role="alert" class="password-error">{{ error }}</p>
      <ActionControl type="submit" variant="accent" class="password-submit">
        <span v-if="loading" class="i-lucide:loader-circle action-spinner" aria-hidden="true" />
        <span v-else class="i-lucide:unlock" aria-hidden="true" />
        {{ loading ? "Verificando..." : "Desbloquear" }}
      </ActionControl>
    </form>
  </StatusState>
</template>

<style scoped>
.password-form {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  width: 18rem;
  max-width: calc(100vw - 2rem);
  margin-top: 0.5rem;
  text-align: left;
}

.password-error {
  margin: 0;
  color: var(--danger);
  font-size: 0.875rem;
  line-height: 1.5;
}

.password-submit {
  width: 100%;
}
</style>
