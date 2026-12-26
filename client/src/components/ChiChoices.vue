<template>
  <div class="chi-choices" :class="{ 'large-choices': seniorMode }" role="group" aria-label="可选吃法" data-testid="chi-choices">
    <button v-for="choice in choices" :key="choice.key" type="button" class="chi-choice"
      :aria-label="choiceLabel(choice)" :aria-pressed="choice.selected" :title="choiceLabel(choice)"
      :data-kind="choice.candidate.kind" @click="choose(choice)">
      <strong :class="{ 'repeat-hint': readyToConfirm(choice) }">{{ readyToConfirm(choice) ? "再点即吃" : choice.name }}</strong>
      <span class="chi-faces" aria-hidden="true">
        <CardFace preview :card="target" class="chi-target" size="xs" :mode="mode" />
        <span v-if="choice.cards.length">+</span>
        <CardFace v-for="card in choice.cards" preview :key="card.id" :card="card" size="xs" :mode="mode" />
      </span>
    </button>
    <button v-if="canClear" type="button" class="clear-choice" data-testid="clear-chi-draft"
      @click="emit('clear')">清除选择</button>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";
import CardFace from "./Card.vue";
import type { Card, RenderedCardMode, ActionCandidate } from "@/types/game";
import { getCardAccessibleText } from "@/utils/cardText";
import type { ChiChoice } from "@/utils/chiChoices";

const props = defineProps<{ choices: ChiChoice[]; target: Card; mode: RenderedCardMode; canClear: boolean; seniorMode?: boolean }>();
const emit = defineEmits<{ choose: [candidate: ActionCandidate]; confirm: []; clear: [] }>();

// Automatic and hand-built drafts are selected too. Only tapping this exact
// option arms the shortcut. Editing the draft or changing decisions disarms it.
const tappedId = ref<string | null>(null);
watch(() => props.choices.find(choice => choice.selected)?.candidate.id, (id) => {
  if (id !== tappedId.value) tappedId.value = null;
});

function readyToConfirm(choice: ChiChoice): boolean {
  return choice.selected && tappedId.value === choice.candidate.id;
}

function choose(choice: ChiChoice): void {
  if (readyToConfirm(choice)) {
    tappedId.value = null;
    emit("confirm");
    return;
  }
  tappedId.value = choice.candidate.id;
  emit("choose", choice.candidate);
}

function choiceLabel(choice: ChiChoice): string {
  const hand = choice.cards.map(card => getCardAccessibleText(card)).join("、");
  const hint = readyToConfirm(choice) ? "，再点即吃" : "";
  return `${choice.name}，来牌${getCardAccessibleText(props.target)}${hand ? `，手牌${hand}` : ""}${hint}`;
}
</script>

<style scoped>
.chi-choices {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  gap: 4px;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  align-items: center;
  scrollbar-width: none;
}
.chi-choices::-webkit-scrollbar { display: none; }
.chi-choice {
  flex: none;
  display: grid;
  place-items: center;
  gap: 1px;
  min-width: 44px;
  min-height: 44px;
  padding: 1px 4px;
  border: 1px solid var(--ui-border, #667572);
  border-radius: 5px;
  color: var(--ui-text, #fff);
  background: var(--ui-panel, #182c2a);
  cursor: pointer;
}
.clear-choice {
  flex: none;
  min-width: 44px;
  min-height: 44px;
  padding: 2px 5px;
  border: 1px solid var(--ui-border, #667572);
  border-radius: 4px;
  color: var(--ui-text, #fff);
  background: var(--ui-panel, #182c2a);
  font-size: 12px;
  cursor: pointer;
}
.chi-choice[aria-pressed="true"] { box-shadow: inset 0 0 0 2px var(--ui-gold-text, #d19d41); }
.chi-choice strong { min-width: 4em; font-size: 13px; line-height: 14px; white-space: nowrap; }
.repeat-hint { background: #ffe6a1; color: #482600; border-radius: 3px; }
.chi-choices button:focus-visible { outline: 2px solid var(--ui-accent-text, #bae6fd); outline-offset: -3px; }
.chi-faces { display: flex; align-items: center; gap: 2px; font-size: 11px; }
.chi-faces .card { width: 24px; height: 25px; pointer-events: none; font-size: 14px; }
.chi-faces :deep(.mode-long .text-bottom) { display: none; }
:where(html:not(.show-card-color-assist)) .chi-faces :deep(.mode-long .text-top) {
  grid-row: 1 / -1;
  font-size: 1.1em;
}
.chi-target { outline: 1px solid var(--ui-gold-text, #d19d41); }
.large-choices { gap: 5px; }
.large-choices button { min-width: 48px; min-height: 48px; }
.large-choices .chi-choice strong { font-size: 17px; line-height: 17px; }
.large-choices .chi-faces { gap: 2px; font-size: 14px; }
.large-choices .chi-faces .card { width: 32px; height: 26px; font-size: 18px; }
.large-choices .chi-target { outline-width: 2px; }
.large-choices .chi-faces :deep(.card-face .text-top) { line-height: 1.12; font-weight: 900; }
.large-choices .chi-faces :deep(.card-face) { --seal-size: 9px; }
.large-choices .clear-choice { font-size: 16px; }
</style>
