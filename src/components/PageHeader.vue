<template>
  <header class="page-header">
    <div v-if="$slots.breadcrumb" class="page-breadcrumb">
      <slot name="breadcrumb" />
    </div>
    <div class="page-header-row">
      <div class="page-title-copy">
        <h1 class="page-title"><slot /></h1>
        <div v-if="$slots.details" class="page-details">
          <slot name="details" />
        </div>
      </div>
      <div v-if="$slots.actions" class="page-actions">
        <slot name="actions" />
      </div>
    </div>
  </header>
</template>

<style scoped>
.page-header {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  min-width: 0;
}

.page-breadcrumb {
  min-width: 0;
}

.page-header-row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem 1rem;
}

.page-title-copy {
  display: flex;
  flex: 1 1 16rem;
  flex-direction: column;
  gap: 0.25rem;
  min-width: 0;
}

.page-title {
  margin: 0;
  color: var(--fg);
  font-family: var(--font-mono);
  font-size: 1.125rem;
  font-weight: 700;
  line-height: 1.25;
  overflow-wrap: anywhere;
}

.page-details {
  color: var(--fg-muted);
  font-family: var(--font-mono);
  font-size: 0.875rem;
  line-height: 1.25rem;
  font-variant-numeric: tabular-nums;
}

.page-actions {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  max-width: 100%;
}
</style>
