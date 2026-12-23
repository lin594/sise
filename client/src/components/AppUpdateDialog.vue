<template>
  <div class="app-update-mask" data-testid="pwa-update-mask" @click.self="emit('close')">
    <section
      ref="dialogRef"
      class="app-update-dialog"
      data-testid="pwa-update-confirm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="app-update-title"
      aria-describedby="app-update-description"
      tabindex="-1"
      @keydown.esc.stop.prevent="emit('close')"
      @keydown.tab="trapFocus"
    >
      <h2 id="app-update-title">现在更新四色牌？</h2>
      <p id="app-update-description">{{ description }}</p>
      <footer class="app-update-actions">
        <button ref="cancelButtonRef" type="button" @click="emit('close')">继续本局</button>
        <button class="primary" type="button" @click="emit('confirm')">刷新到最新版</button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from "vue";

defineProps<{ description: string }>();
const emit = defineEmits<{ close: []; confirm: [] }>();
const dialogRef = ref<HTMLElement | null>(null);
const cancelButtonRef = ref<HTMLButtonElement | null>(null);

function keepFocusInside(event: FocusEvent): void {
  const dialog = dialogRef.value;
  if (!dialog) return;
  if (event.target instanceof Node && dialog.contains(event.target)) return;
  (cancelButtonRef.value ?? dialog).focus({ preventScroll: true });
}

function trapFocus(event: KeyboardEvent): void {
  const dialog = dialogRef.value;
  if (!dialog) return;
  const focusables = [...dialog.querySelectorAll<HTMLElement>(
    "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])",
  )];
  if (!focusables.length) {
    event.preventDefault();
    dialog.focus({ preventScroll: true });
    return;
  }
  const first = focusables[0]!;
  const last = focusables[focusables.length - 1]!;
  const active = document.activeElement;
  if (!(active instanceof Node && dialog.contains(active))) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus({ preventScroll: true });
    return;
  }
  if (event.shiftKey && (active === first || active === dialog)) {
    event.preventDefault();
    last.focus({ preventScroll: true });
  } else if (!event.shiftKey && (active === last || active === dialog)) {
    event.preventDefault();
    first.focus({ preventScroll: true });
  }
}

onMounted(() => {
  document.addEventListener("focusin", keepFocusInside, true);
  void nextTick(() => cancelButtonRef.value?.focus({ preventScroll: true }));
});

onBeforeUnmount(() => {
  document.removeEventListener("focusin", keepFocusInside, true);
});
</script>

<style scoped>
.app-update-mask {
  position: fixed;
  inset: 0;
  z-index: 175;
  display: grid;
  place-items: center;
  padding: max(0.7rem, var(--safe-top, 0px)) max(0.7rem, var(--safe-right, 0px))
    max(0.7rem, var(--safe-bottom, 0px)) max(0.7rem, var(--safe-left, 0px));
  background: rgba(var(--ui-page-rgb, 2, 6, 23), 0.78);
}

.app-update-dialog {
  box-sizing: border-box;
  width: min(26rem, calc(var(--effective-viewport-width, 100vw) - 1.4rem));
  max-height: calc(var(--effective-viewport-height, 100vh) - 1.4rem);
  overflow: auto;
  padding: clamp(0.75rem, calc(var(--effective-vh, 1vh) * 2.5), 1rem);
  color: var(--ui-text, #f8fafc);
  background: linear-gradient(160deg, var(--ui-panel, #162034), var(--ui-page, #020617));
  border: 1px solid var(--ui-border, #64748b);
  border-radius: 0.9rem;
  box-shadow: 0 20px 48px rgba(var(--ui-page-rgb, 2, 6, 23), 0.62);
}

h2 {
  margin: 0;
  font-size: 1.2rem;
}

p {
  margin: 0.55rem 0;
  color: var(--ui-muted, #cbd5e1);
  line-height: 1.45;
}

.app-update-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.55rem;
  margin-top: 0.85rem;
}

.app-update-actions button {
  min-height: 48px;
  padding: 0.55rem 0.65rem;
  border: 1px solid var(--ui-border, #475569);
  border-radius: 0.72rem;
  background: var(--ui-raised, #1e293b);
  color: var(--ui-text, #f8fafc);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}

.app-update-actions button.primary {
  border-color: var(--ui-accent, #0284c7);
  background: var(--ui-accent, #0369a1);
  color: #fffdf4;
}

.app-update-actions button:focus-visible,
.app-update-dialog:focus-visible {
  outline: 3px solid var(--ui-accent-text, #7dd3fc);
  outline-offset: 2px;
}
</style>
