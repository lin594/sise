<template>
  <button ref="trigger" type="button" class="settlement-feedback" data-testid="settlement-feedback"
    aria-label="反馈游戏体验" aria-haspopup="dialog" :aria-expanded="open" @click="open = true">反馈</button>
  <Teleport v-if="open" to=".layout">
    <PlayerFeedbackDialog @close="close" />
  </Teleport>
</template>

<script setup lang="ts">
import { nextTick, ref } from "vue";
import PlayerFeedbackDialog from "./PlayerFeedbackDialog.vue";

const trigger = ref<HTMLButtonElement>();
const open = ref(false);

function close(): boolean {
  if (!open.value) return false;
  open.value = false;
  void nextTick(() => trigger.value?.focus({ preventScroll: true }));
  return true;
}

defineExpose({ close });
</script>

<style scoped>
.settlement-feedback {
  flex: none;
  order: 1;
  min-width: 48px;
  min-height: 44px;
  padding: 0 0.5rem;
  color: var(--ui-accent-text);
  background: transparent;
  border: 1px solid currentColor;
  border-radius: 0.6rem;
  font: inherit;
  font-size: max(1em, 15px);
  cursor: pointer;
}
.settlement-feedback:focus-visible { outline: 3px solid currentColor; outline-offset: 2px; }
</style>
