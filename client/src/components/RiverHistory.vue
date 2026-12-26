<template>
  <TableDialog id="river-history-dialog" title="四家流水记录" wide @close="emit('close')">
    <div class="river-tools">
      <button type="button" @click="emit('close')">关闭</button>
    </div>
    <div v-for="row in rows" :key="row.label" class="river-row">
      <span class="river-label">{{ row.label }}</span>
      <div
        class="river-records" :class="{ rotated }" role="region" tabindex="0"
        :aria-label="`${row.label}，共${row.cards.length}张，按左右方向键查看`"
        @keydown="moveThroughRow"
        @pointerdown="startDrag"
        @pointermove="dragRow"
        @lostpointercapture="drag = null"
      >
        <span v-if="!row.cards.length">还没有牌</span>
        <CardComp
          v-for="(card, index) in row.cards" :key="card.id"
          :card="card" mode="large" size="md" preview class="river-face"
          :aria-label="getCardAccessibleText(card) + (index === row.cards.length - 1 ? '，最新' : '')"
          :class="{ 'face-matched': isFaceMatched(card), newest: index === row.cards.length - 1 }"
        />
      </div>
    </div>
  </TableDialog>
</template>

<script setup lang="ts">
import type { Card } from "@/types/game";
import { getCardAccessibleText } from "@/utils/cardText";
import CardComp from "./Card.vue";
import TableDialog from "./TableDialog.vue";

const props = defineProps<{
  rows: { label: string; cards: Card[] }[];
  isFaceMatched: (card: Card) => boolean;
  rotated: boolean;
}>();
const emit = defineEmits<{ close: [] }>();

function moveThroughRow(event: KeyboardEvent) {
  const row = event.currentTarget as HTMLElement;
  switch (event.key) {
    case "Home": row.scrollLeft = 0; break;
    case "End": row.scrollLeft = row.scrollWidth; break;
    case "ArrowLeft": row.scrollLeft -= row.clientWidth / 2; break;
    case "ArrowRight": row.scrollLeft += row.clientWidth / 2; break;
    default: return;
  }
  event.preventDefault();
  event.stopPropagation();
}

// Teleported content is outside the board's rotated drag handler. Inside
// the 90° layout the long axis of each history row follows screen Y.
let drag: { pointerId: number; startY: number; startLeft: number } | null = null;
function startDrag(event: PointerEvent) {
  if (!props.rotated || event.pointerType !== "touch" || !event.isPrimary) return;
  const row = event.currentTarget as HTMLElement;
  row.setPointerCapture(event.pointerId);
  drag = { pointerId: event.pointerId, startY: event.clientY, startLeft: row.scrollLeft };
}
function dragRow(event: PointerEvent) {
  if (drag?.pointerId !== event.pointerId) return;
  (event.currentTarget as HTMLElement).scrollLeft = drag.startLeft + drag.startY - event.clientY;
}
</script>

<style scoped>
.river-tools {
  position: relative;
  height: 0;
}
.river-tools button {
  position: absolute;
  inset: -46px 0 auto auto;
  min-width: 70px;
}
.river-row {
  display: grid;
  grid-template-columns: 4.5em minmax(0, 1fr);
  gap: 6px;
  align-items: center;
  border-top: 1px solid #ffffff32;
  font-size: clamp(16px, calc(4.5 * var(--effective-vh)), 19px);
}
.river-label { font-weight: 700; }
.river-records {
  display: flex;
  gap: 6px;
  align-items: center;
  overflow-x: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  padding: 6px;
}
.river-records.rotated { touch-action: none; }
.river-records .river-face {
  flex: none;
  height: clamp(40px, calc(12 * var(--effective-vh)), 54px);
  width: clamp(34px, calc(10.5 * var(--effective-vh)), 48px);
  font-size: clamp(17px, calc(5 * var(--effective-vh)), 22px);
}
.river-face.newest::after {
  content: "";
  position: absolute;
  inset: 0 0 auto;
  height: 4px;
  background: #074e49;
}
.river-face.newest { outline: 2px solid #73e2df; outline-offset: 1px; }
</style>
