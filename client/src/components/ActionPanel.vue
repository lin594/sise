<template>
  <div class="panel" :class="{ locked: panelLocked, empty: !showPanel }">
    <template v-if="showPanel">
    <span
      v-if="!panelLocked || !pausedHint"
      class="sr-only"
      :role="actionFeedback?.status === 'rejected' ? 'alert' : 'status'"
      :aria-live="actionFeedback?.status === 'rejected' ? 'assertive' : 'polite'"
      data-testid="action-guidance"
      :data-urgent="isUrgent ? 'true' : 'false'"
    >
      {{ panelAnnouncement }}
    </span>

    <div v-if="pausedHint && panelLocked" class="compact-status" role="status" aria-live="polite">
      <span aria-hidden="true">↻</span>
      <slot name="paused"><strong data-testid="action-paused">{{ pausedHint }}</strong></slot>
    </div>

    <div v-else class="action-row" data-testid="action-row">
      <span
        v-if="!fixedStatus && timerLabel"
        class="timer-chip"
        :class="{ urgent: isUrgent }"
        data-testid="action-timer"
        :aria-label="timerAccessibleLabel"
      >{{ timerLabel }}</span>

      <button
        v-if="canDiscard"
        type="button"
        class="btn primary-action"
        data-testid="discard-confirm"
        :class="{ enabled: hasDiscardSelection && !discardPending && !submissionLocked }"
        :disabled="!hasDiscardSelection || discardPending || submissionLocked"
        :aria-label="discardPending ? '正在出牌' : (discardLabel ?? '出牌')"
        @click="emit('confirmDiscard')"
      >{{ discardLabel ?? '出' }}</button>

      <button
        v-for="item in canDiscard ? [] : normalized"
        :key="item.key"
        type="button"
        :data-testid="`action-${item.key}`"
        class="btn"
        :class="{ enabled: isActionEnabled(item), 'primary-action': item.action === 'chi', 'deferred-action': item.deferred }"
        :disabled="!isActionEnabled(item)"
        :aria-label="actionAccessibleLabel(item)"
        @click="onClick(item)"
      >{{ actionText(item) }}</button>

      <span
        v-if="actionFeedback && !fixedStatus"
        class="feedback-chip"
        :class="`feedback-${actionFeedback.status}`"
        data-testid="action-feedback"
        :data-status="actionFeedback.status"
      >{{ actionFeedback.message }}</span>
    </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import type { ActionFeedback, ActionRequest, ActionType, AvailableAction } from "@/types/game";

const props = withDefaults(
  defineProps<{
    fixedStatus?: boolean;
    actions: AvailableAction[];
    canAct?: boolean;
    isCurrentTurn?: boolean;
    responsePhase?: string;
    pausedHint?: string;
    selectedChiCandidateId?: string | null;
    canDiscard?: boolean;
    hasDiscardSelection?: boolean;
    discardLabel?: string;
    discardPending?: boolean;
    secondsLeft?: number | null;
    untimed?: boolean;
    decisionKey?: string;
    actionFeedback?: ActionFeedback | null;
  }>(),
  {
    canAct: false,
    isCurrentTurn: false,
    responsePhase: "",
    pausedHint: "",
    selectedChiCandidateId: null,
    canDiscard: false,
    hasDiscardSelection: false,
    discardPending: false,
    secondsLeft: null,
    untimed: false,
    decisionKey: "",
    actionFeedback: null,
  },
);

const emit = defineEmits<{
  submit: [request: ActionRequest];
  confirmDiscard: [];
}>();

type PanelAction = {
  key: string;
  action: ActionType;
  enabled: boolean;
  deferred?: boolean;
  deferredKind?: "pass";
  candidates: AvailableAction["candidates"];
};

const busy = ref(false);

const normalized = computed<PanelAction[]>(() => {
  const map = new Map(props.actions.map((entry) => [entry.action, entry]));
  const pass = map.get("pass");
  const isPendingForMe = props.responsePhase === "collective" && Boolean(pass?.enabled && pass.deferred);
  const ordered: PanelAction[] = (["hu", "kai", "peng", "chi", "pass"] as ActionType[])
    .map((action) => {
      const item = map.get(action);
      return {
        key: action,
        action,
        enabled: Boolean(item?.enabled),
        deferred: Boolean(item?.deferred),
        candidates: item?.candidates ?? [],
      };
    })
    .filter((item) => item.enabled || item.deferred)
    .filter((item) => !(item.action === "pass" && isPendingForMe));
  if (isPendingForMe) {
    ordered.push({
      key: "deferred-pass",
      action: "pass",
      enabled: false,
      deferred: true,
      deferredKind: "pass",
      candidates: [],
    });
  }
  return ordered;
});

const rawActionFeedback = computed(() => props.actionFeedback ?? null);
const actionFeedback = computed<ActionFeedback | null>(() => {
  const feedback = rawActionFeedback.value;
  if (feedback?.decisionKey && props.decisionKey && feedback.decisionKey !== props.decisionKey) {
    return null;
  }
  return feedback?.status === "rejected" && feedback.visible !== false ? feedback : null;
});
const submissionLocked = computed(
  () => Boolean(props.decisionKey) && rawActionFeedback.value?.decisionKey === props.decisionKey &&
    (rawActionFeedback.value.status === "pending" || rawActionFeedback.value.status === "received"),
);
const needsDecision = computed(() => props.canAct || props.canDiscard);
const panelLocked = computed(() => !needsDecision.value);
const showPanel = computed(() => Boolean(needsDecision.value || props.pausedHint || (!props.fixedStatus && actionFeedback.value)));
const isEarlyCollectiveChoice = computed(
  () => props.canAct && props.responsePhase === "collective" && !props.isCurrentTurn,
);
const hasDeferredChi = computed(
  () => normalized.value.some((item) => item.action === "chi" && item.deferred),
);
const secondsLeft = computed<number | null>(() =>
  typeof props.secondsLeft === "number" && Number.isFinite(props.secondsLeft)
    ? Math.max(0, Math.ceil(props.secondsLeft))
    : null,
);
const isUrgent = computed(
  () => !props.untimed && !isEarlyCollectiveChoice.value && needsDecision.value &&
    secondsLeft.value !== null && secondsLeft.value <= 5,
);
const timerLabel = computed(() => {
  if (!needsDecision.value || isEarlyCollectiveChoice.value) return "";
  if (props.untimed) return "不限时";
  return secondsLeft.value === null ? "" : `${secondsLeft.value}s`;
});
const timerAccessibleLabel = computed(() =>
  props.untimed ? "练习不限时" : secondsLeft.value === null ? "" : `还剩${secondsLeft.value}秒`,
);
function joinActionChoices(items: PanelAction[]): string {
  const labels = items.map((item) => actionText(item));
  if (labels.length <= 1) return labels[0] ?? "下一步";
  return `${labels.slice(0, -1).join("、")}或${labels.at(-1)}`;
}

const panelAnnouncement = computed(() => {
  if (actionFeedback.value) return actionFeedback.value.message;
  if (props.pausedHint) return `操作已暂停。${props.pausedHint}`;
  if (hasDeferredChi.value) {
    const choices = joinActionChoices(normalized.value);
    const turnPrompt = isEarlyCollectiveChoice.value ? "" : "该你操作了。";
    return `${turnPrompt}可以提前吃，确认即放弃本轮胡、开、碰，轮到你且来牌仍可吃时自动执行。当前可选择${choices}。`;
  }
  if (isEarlyCollectiveChoice.value) {
    const choices = joinActionChoices(normalized.value);
    return `可以选择${choices}；多人要牌时，胡优先，开和碰按座次先后。`;
  }
  const timing = props.untimed
    ? "练习不限时。"
    : secondsLeft.value === null || isEarlyCollectiveChoice.value
      ? ""
      : `还剩 ${secondsLeft.value} 秒。`;
  if (props.canDiscard) return `该你操作了。${timing}先选一张手牌，再点“出牌”。`;
  if (normalized.value.some((item) => item.action === "chi")) {
    return `该你操作了。${timing}可以点一种吃法，或直接选择手牌，再按吃。`;
  }
  return needsDecision.value ? `该你操作了。${timing}` : "";
});


function isClickable(item: PanelAction): boolean {
  return item.enabled || Boolean(item.deferred);
}

function isActionEnabled(item: PanelAction): boolean {
  if (!props.canAct || busy.value || submissionLocked.value || !isClickable(item)) return false;
  return item.action !== "chi" || Boolean(item.candidates?.length);
}

function actionText(item: PanelAction): string {
  if (item.deferredKind === "pass" || (item.action === "pass" && props.responsePhase === "local_upper")) {
    return "抓";
  }
  return ({ hu: "胡", kai: "开", peng: "碰", chi: "吃", pass: "过" } as Record<ActionType, string>)[item.action];
}

function actionAccessibleLabel(item: PanelAction): string {
  if (item.deferredKind === "pass") return "提前抓，轮到你时自动执行";
  if (item.action === "chi" && item.deferred) {
    return "提前吃，确认即放弃本轮胡、开、碰，轮到你且来牌仍可吃时自动执行";
  }
  return actionText(item);
}

// The shortcut uses the same submission lock, deferred flag and submit event
// as the ordinary Chi button, including GameBoard's forfeiture confirmation.
function submitSelectedChi(): void {
  const chi = normalized.value.find(item => item.action === "chi");
  if (chi && props.selectedChiCandidateId) onClick(chi);
}

defineExpose({ submitSelectedChi });

function onClick(item: PanelAction): void {
  if (!isActionEnabled(item)) return;
  // The confirmation dialog blocks repeat taps. Keep Hu focusable on cancel.
  busy.value = !(["pass", "peng", "chi"].includes(item.action) &&
    normalized.value.some(option => option.action === "hu" && option.enabled));
  if (item.deferredKind === "pass") {
    emit("submit", { action: "pass", deferred: true });
  } else if (item.action === "chi") {
    emit("submit", {
      action: "chi",
      candidateId: props.selectedChiCandidateId ?? undefined,
      ...(item.deferred ? { deferred: true } : {}),
    });
  } else if ((item.action === "kai" || item.action === "peng") && item.candidates?.length) {
    emit("submit", { action: item.action, candidateId: item.candidates[0]!.id });
  } else {
    emit("submit", item.action);
  }
  if (busy.value) window.setTimeout(() => {
    busy.value = false;
  }, 220);
}

</script>

<style scoped>
.panel {
  min-height: 0;
  padding: clamp(0.28rem, calc(var(--effective-vh, 1vh) * 0.8), 0.5rem);
  border-top: 1px solid var(--ui-raised, #1e293b);
  background: var(--ui-panel, #0f172a);
}

.panel.locked {
  background: var(--ui-panel, #0b1220);
}

.panel.empty {
  visibility: hidden;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.action-row,
.compact-status {
  min-height: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: clamp(0.3rem, calc(var(--effective-vw, 1vw) * 0.8), 0.55rem);
}

.action-row {
  width: 100%;
  max-width: 100%;
  flex-wrap: wrap;
  align-content: center;
  overflow: visible;
}

.compact-status {
  padding-inline: 4px;
  text-align: left;
  border-radius: 6px;
  background: var(--ui-raised, #1e293b);
  color: var(--ui-gold-text, #fde68a);
  font-size: clamp(14px, calc(var(--effective-vh, 1vh) * 2), 17px);
  line-height: 1.25;
}

.btn,
.more-time-button {
  flex: 0 0 auto;
  min-width: 44px;
  min-height: 44px;
  border: 1px solid #475569;
  border-radius: 0.68rem;
  background: var(--ui-raised, #1e293b);
  color: var(--ui-text, #f8fafc);
  font-size: clamp(1rem, calc(var(--effective-vh, 1vh) * 2.7), 1.25rem);
  font-weight: 900;
}

.btn.enabled {
  border-color: var(--ui-accent-text, #38bdf8);
  background: var(--ui-raised, #075985);
  cursor: pointer;
}

.btn.primary-action.enabled {
  border-color: #f59e0b;
  background: var(--ui-raised, #b45309);
}

.btn.deferred-action {
  display: inline-grid;
  place-content: center;
  justify-items: center;
  gap: 1px;
  padding-block: 1px;
  line-height: 1.1;
}
.btn.deferred-action::before {
  content: "预选";
  padding-inline: 3px;
  border-radius: 3px;
  font: 700 13px/1.1 system-ui, sans-serif;
  background: #ffe6a1;
  color: #482600;
}

.btn:disabled,
.more-time-button:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}

.btn:focus-visible,
.more-time-button:focus-visible {
  outline: 3px solid var(--ui-accent-text, #bae6fd);
  outline-offset: 2px;
}

.timer-chip,
.feedback-chip {
  flex: 0 1 auto;
  max-width: min(12rem, calc(var(--effective-vw, 1vw) * 35));
  min-height: 32px;
  padding: 0.25rem 0.5rem;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ui-accent-text, #dbeafe);
  background: var(--ui-raised, #172554);
  font-size: clamp(0.72rem, calc(var(--effective-vh, 1vh) * 1.55), 0.88rem);
  font-weight: 800;
}

.timer-chip.urgent,
.feedback-rejected {
  color: var(--ui-text, #fee2e2);
  background: var(--ui-raised, #7f1d1d);
}

.feedback-received {
  color: var(--ui-text, #dcfce7);
  background: var(--ui-raised, #14532d);
}

.more-time-button {
  min-width: 48px;
  padding-inline: 0.4rem;
  color: var(--ui-gold-text, #fef3c7);
  border-color: #92400e;
  background: var(--ui-raised, #451a03);
  font-size: clamp(0.75rem, calc(var(--effective-vh, 1vh) * 1.7), 0.9rem);
}

:global(.layout.effective-short-landscape .panel) {
    padding: 0.2rem 0.28rem;
}

:global(.layout.effective-short-landscape .action-row),
:global(.layout.effective-short-landscape .compact-status) {
    min-height: 40px;
    gap: 0.28rem;
}

:global(.layout.effective-short-landscape .btn),
:global(.layout.effective-short-landscape .more-time-button) {
    min-width: 40px;
    min-height: 40px;
    border-radius: 0.58rem;
}

:global(.layout.effective-short-landscape .feedback-chip) {
    max-width: calc(var(--effective-vw, 1vw) * 28);
}
</style>
