<template>
  <Teleport to=".layout">
    <div class="table-shade" @click.self="emit('close')">
      <section ref="panel" class="table-dialog" :class="{ wide }" :role="alert ? 'alertdialog' : 'dialog'"
        :aria-labelledby="id + '-title'" aria-modal="true" :data-testid="id" tabindex="-1"
        @keydown.esc.stop.prevent="emit('close')" @keydown.tab.stop="trap">
        <h2 :id="id + '-title'">{{ title }}</h2>
        <slot />
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from "vue";

defineProps<{ id: string; title: string; alert?: boolean; wide?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const panel = ref<HTMLElement>();
let previous: HTMLElement | null = null;
function controls() {
  return [...(panel.value?.querySelectorAll<HTMLElement>('button:enabled, [tabindex="0"]') ?? [])];
}
onMounted(() => {
  previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  (controls()[0] ?? panel.value)?.focus({ preventScroll: true });
});
onBeforeUnmount(() => previous?.focus({ preventScroll: true }));
function trap(event: KeyboardEvent) {
  const items = controls();
  const first = items[0], last = items[items.length - 1];
  if (!first || document.activeElement === panel.value ||
      document.activeElement === (event.shiftKey ? first : last)) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  }
}
</script>

<style scoped>
.table-shade {
  position: fixed;
  inset: 0;
  z-index: 600;
  display: grid;
  place-items: center;
  background: rgb(5 16 16 / 72%);
}
.table-dialog {
  box-sizing: border-box;
  width: min(370px, calc(var(--effective-vw) * 94));
  max-height: calc(var(--effective-vh) * 92);
  overflow: auto;
  padding: 18px;
  border-radius: 14px;
  color: var(--ui-text, white);
  background: var(--ui-panel, #15382f);
  border: 2px solid var(--ui-gold-text, #ecd59f);
  box-shadow: 0 12px 32px #0007;
}
.wide { width: min(800px, calc(var(--effective-vw) * 94)); padding: 10px 14px; }
h2 { font-size: 20px; line-height: 1.4; margin: 0 0 14px; text-align: center; }
.table-dialog :deep(button) {
  min-height: 46px;
  border: 1px solid currentColor;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font-size: 17px;
  font-weight: 700;
  cursor: pointer;
}
.table-dialog :deep(button.primary) { background: #ffe2a4; color: #302216; }
.table-dialog :deep(:focus-visible) { outline: 3px solid #57cfe3; outline-offset: 2px; }
</style>
