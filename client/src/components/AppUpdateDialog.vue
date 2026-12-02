<template>
  <dialog ref="dialog" aria-labelledby="app-update-title" aria-describedby="app-update-description"
    data-testid="pwa-update-confirm" @cancel.prevent="emit('close')" @click.self="closeOnBackdrop">
    <h2 id="app-update-title">现在更新四色牌？</h2>
    <p id="app-update-description">{{ description }}</p>
    <footer>
      <button type="button" autofocus @click="emit('close')">继续本局</button>
      <button class="primary" type="button" @click="emit('confirm')">刷新到最新版</button>
    </footer>
  </dialog>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";

defineProps<{ description: string }>();
const emit = defineEmits<{ close: []; confirm: [] }>();
const dialog = ref<HTMLDialogElement | null>(null);
onMounted(() => dialog.value?.showModal());

function closeOnBackdrop(event: MouseEvent): void {
  const bounds = dialog.value?.getBoundingClientRect();
  if (bounds && (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)) {
    emit("close");
  }
}
</script>

<style scoped>
dialog {
  width: min(26rem, calc(100% - 1rem));
  max-height: calc(var(--effective-viewport-height, 100dvh) - 1rem);
  padding: 1rem;
  color: var(--ui-text, #f8fafc);
  background: var(--ui-panel, #162034);
  border: 1px solid var(--ui-border, #64748b);
  border-radius: .8rem;
}
dialog::backdrop { background: #020617bb; }
h2 { margin: 0; font-size: 1.2rem; }
p { margin: .55rem 0; line-height: 1.45; }
footer { display: grid; grid-template-columns: 1fr 1fr; gap: .5rem; }
button { min-height: 44px; font: inherit; }
</style>
