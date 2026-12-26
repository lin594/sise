<template>
  <div
    v-if="visible"
    class="connection-status"
    :class="tone"
    :data-state="state"
    data-testid="connection-status"
  >
    <span class="status-dot" aria-hidden="true"></span>
    <span class="status-copy" role="status" aria-live="polite" aria-atomic="true">
      <strong>{{ title }}</strong>
      <small v-if="detail">{{ detail }}</small>
    </span>
    <button v-if="canRetry" type="button" data-testid="retry-connection" @click="emit('retry')">
      立即重试
    </button>
    <button
      v-if="showLeave"
      class="leave-status"
      type="button"
      data-testid="terminal-return-to-modes"
      @click="emit('leave')"
    >
      {{ leaveLabel }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { RoomConnectionState } from "@/types/game";

const props = withDefaults(
  defineProps<{
    state: RoomConnectionState;
    attempt?: number;
    showConnected?: boolean;
    message?: string;
    showLeave?: boolean;
    leaveLabel?: string;
  }>(),
  {
    attempt: 0,
    showConnected: false,
    message: "",
    showLeave: false,
    leaveLabel: "返回玩法选择",
  },
);

const emit = defineEmits<{
  retry: [];
  leave: [];
}>();

const visible = computed(() => props.state !== "idle" && (props.state !== "connected" || props.showConnected));
const canRetry = computed(() => props.state === "offline" || props.state === "retry_wait" || props.state === "failed");
const tone = computed(() => {
  if (props.state === "connected" || props.state === "restored") return "good";
  if (props.state === "offline" || props.state === "closed" || props.state === "failed") return "danger";
  return "working";
});
const title = computed(() => {
  switch (props.state) {
    case "connected":
      return "网络正常";
    case "restored":
      return "已恢复 · 请核对手牌";
    case "offline":
      return "断网 · 自动恢复中";
    case "retry_wait":
      return "未连上 · 自动重试中";
    case "failed":
      return "连接失败";
    case "closed":
      return "已停止自动恢复";
    case "reconnecting":
      return props.attempt > 0 ? `网络不稳 · 恢复中（第${props.attempt}次）` : "网络不稳 · 正在恢复";
    default:
      return "正在连接";
  }
});
const detail = computed(() => {
  if (props.state === "closed") return props.message || "请返回玩法选择重新开始";
  if (props.state === "restored") return "离线期间系统可能代你操作，可查看记录";
  if (props.state === "offline") return "联网后自动恢复";
  if (props.state === "retry_wait" || props.state === "reconnecting") return "正在自动恢复";
  return "";
});
</script>

<style scoped>
.connection-status {
  min-width: 0;
  max-width: min(24rem, calc(44 * var(--effective-vw, 1vw)));
  min-height: 2rem;
  margin-inline: auto;
  padding: 0.25rem 0.5rem;
  border: 1px solid rgba(var(--ui-muted-rgb, 148, 163, 184), 0.42);
  border-radius: 0.7rem;
  background: rgba(var(--ui-panel-rgb, 15, 23, 42), 0.9);
  color: var(--ui-text, #f8fafc);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.42rem;
  line-height: 1.1;
}

.status-dot {
  width: 0.65rem;
  height: 0.65rem;
  flex: 0 0 auto;
  border-radius: 999px;
  background: var(--ui-raised, #fbbf24);
  box-shadow: 0 0 0 0.2rem rgba(251, 191, 36, 0.18);
}

.good .status-dot {
  background: var(--ui-raised, #4ade80);
  box-shadow: 0 0 0 0.2rem rgba(74, 222, 128, 0.17);
}

.danger .status-dot {
  background: var(--ui-raised, #fb7185);
  box-shadow: 0 0 0 0.2rem rgba(251, 113, 133, 0.18);
}

.status-copy {
  min-width: 0;
  display: grid;
  gap: 0.08rem;
  text-align: left;
}

.status-copy strong,
.status-copy small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.status-copy strong {
  font-size: max(0.875rem, 14px);
}

.status-copy small {
  color: var(--ui-muted, #cbd5e1);
  font-size: clamp(0.7rem, 1.3vh, 0.76rem);
}

.connection-status.good .status-copy strong {
  overflow: visible;
  text-overflow: clip;
}

button {
  min-height: max(2.25rem, 36px);
  flex: 0 0 auto;
  padding: 0.25rem 0.55rem;
  border: 1px solid rgba(var(--ui-accent-rgb, 125, 211, 252), 0.62);
  border-radius: 0.52rem;
  background: var(--ui-raised, #075985);
  color: var(--ui-text, #f0f9ff);
  font-size: max(0.875rem, 14px);
  font-weight: 800;
}

button.leave-status {
  border-color: rgba(253, 230, 138, 0.78);
  background: var(--ui-raised, #92400e);
  color: var(--ui-text, #fff7ed);
}

button:focus-visible {
  outline: 3px solid var(--ui-accent, #7dd3fc);
  outline-offset: 2px;
}

@media (max-height: 420px), (max-width: 420px) {
  .connection-status {
    min-height: 1.8rem;
    padding: 0 3px;
    gap: 4px;
  }

  .status-dot { display: none; }
  .status-copy small { font-size: 13px; }
  .connection-status.good small { display: none; }
  .connection-status button { padding-inline: 4px; }
}
</style>
