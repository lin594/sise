<template>
  <div class="feedback-mask" data-testid="feedback-mask" @click.self="close">
    <form
      ref="dialogRef"
      class="feedback-dialog"
      data-testid="feedback-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="feedback-title"
      tabindex="-1"
      @submit.prevent="submitFeedback"
      @keydown.esc.stop.prevent="close"
      @keydown.tab="trapFocus"
    >
      <header>
        <h2 id="feedback-title">反馈游戏体验</h2>
        <button class="ghost" type="button" aria-label="关闭反馈" @click="close">关闭</button>
      </header>
      <p v-if="sent" ref="resultRef" role="status" tabindex="-1">反馈已收到，谢谢你。</p>
      <div v-else class="feedback-fields">
        <label for="feedback-category">遇到了什么？</label>
        <select id="feedback-category" ref="categoryRef" v-model="category" required>
          <option disabled value="">请选择</option>
          <option v-for="item in categories" :key="item.value" :value="item.value">{{ item.label }}</option>
        </select>
        <label for="feedback-message">发生了什么？（可不填）</label>
        <textarea id="feedback-message" v-model="message" rows="2" maxlength="240"
          aria-describedby="feedback-privacy" />
        <p id="feedback-privacy">最多 240 字。请勿填写昵称、联系方式、房号、手牌或个人信息。</p>
      </div>
      <footer>
        <p v-if="error" role="alert">{{ error }}</p>
        <button v-if="!sent" class="primary" type="submit" :disabled="sending || !category">{{ sending ? "正在提交…" : "提交反馈" }}</button>
        <a class="developer-link" href="https://github.com/lin594/sise" target="_blank" rel="noopener noreferrer" data-testid="repository-link">开发者入口 · GitHub ↗</a>
      </footer>
    </form>
  </div>
</template>

<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref } from "vue";
import { BACKEND_HTTP_URL } from "@/config/backend";

const FOCUSABLE_SELECTOR = "button:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]";

const emit = defineEmits<{ close: [] }>();
const categories = [
  { value: "rules", label: "规则与老家不同" },
  { value: "text-size", label: "字太小看不清" },
  { value: "blocked", label: "操作卡住" },
  { value: "other", label: "其他建议" },
];
const dialogRef = ref<HTMLFormElement>();
const categoryRef = ref<HTMLSelectElement>();
const resultRef = ref<HTMLElement>();
const category = ref("");
const message = ref("");
const error = ref("");
const sent = ref(false);
const sending = ref(false);
let request: AbortController | null = null;

function getFocusableControls(): HTMLElement[] {
  return dialogRef.value
    ? Array.from(dialogRef.value.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
    : [];
}

function keepFocusInside(event: FocusEvent): void {
  const root = dialogRef.value;
  if (!root) return;
  if (event.target instanceof Node && root.contains(event.target)) return;
  (getFocusableControls()[0] ?? root).focus({ preventScroll: true });
}

function handleWindowKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    close();
  }
}

function trapFocus(event: KeyboardEvent): void {
  const root = dialogRef.value;
  if (!root) return;
  const controls = getFocusableControls();
  if (!controls.length) {
    event.preventDefault();
    root.focus({ preventScroll: true });
    return;
  }
  const first = controls[0]!;
  const last = controls[controls.length - 1]!;
  const active = document.activeElement;
  if (event.shiftKey) {
    if (active === first || active === root || (active instanceof Node && !root.contains(active))) {
      event.preventDefault();
      last.focus({ preventScroll: true });
    }
  } else if (active === last || (active instanceof Node && !root.contains(active))) {
    event.preventDefault();
    first.focus({ preventScroll: true });
  }
}

onMounted(() => {
  document.addEventListener("focusin", keepFocusInside, true);
  window.addEventListener("keydown", handleWindowKeydown);
  void nextTick(() => categoryRef.value?.focus({ preventScroll: true }));
});

onUnmounted(() => {
  document.removeEventListener("focusin", keepFocusInside, true);
  window.removeEventListener("keydown", handleWindowKeydown);
  request?.abort();
});

function close(): void { emit("close"); }

async function submitFeedback(): Promise<void> {
  if (sent.value || sending.value || !category.value) return;
  if (!navigator.onLine) {
    error.value = "当前离线，反馈未发送。请联网后重试。";
    return;
  }
  sending.value = true;
  error.value = "";
  request = new AbortController();
  const timeout = window.setTimeout(() => request?.abort(), 10_000);
  try {
    const response = await fetch(`${BACKEND_HTTP_URL}/feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category: category.value, message: message.value.trim() }),
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: request.signal,
    });
    if (response.ok) {
      sent.value = true;
      await nextTick();
      resultRef.value?.focus({ preventScroll: true });
    } else {
      const payload = await response.json().catch(() => null);
      error.value = typeof payload?.message === "string" ? payload.message : "暂时无法提交，请稍后重试。";
    }
  } catch {
    error.value = "暂时无法提交，请联网后重试。";
  } finally {
    window.clearTimeout(timeout);
    sending.value = false;
    request = null;
  }
}
</script>

<style scoped>
.feedback-mask {
  position: absolute;
  inset: 0;
  z-index: 125;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  place-items: center;
  padding: 0.35rem;
  box-sizing: border-box;
  background: rgba(var(--ui-page-rgb, 2, 6, 23), 0.78);
}
.feedback-dialog {
  box-sizing: border-box;
  width: min(28rem, 100%);
  max-height: min(100%, calc(var(--effective-viewport-height, 100dvh) - 0.7rem));
  min-height: 0;
  padding: clamp(0.45rem, calc(var(--effective-vh, 1vh) * 2.5), 0.9rem);
  border: 1px solid var(--ui-border, #64748b);
  border-radius: 0.8rem;
  background: var(--ui-panel, #162034);
  color: var(--ui-text, #f8fafc);
  box-shadow: 0 16px 40px rgba(2, 6, 23, 0.55);
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  gap: 0.35rem;
  overflow: hidden;
}
.feedback-fields { min-height: 0; overflow: auto; display: grid; align-content: start; gap: 0.35rem; }
footer { display: flex; align-items: center; flex-wrap: wrap; gap: 0.45rem 0.75rem; }
footer .primary { flex: 1 0 auto; }
header { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; }
h2, p { margin: 0; }
h2 { font-size: 1.2rem; }
button, select, textarea { font: inherit; min-height: 44px; }
button {
  padding: 0.4rem 0.75rem;
  color: inherit;
  background: var(--ui-raised, #1e293b);
  border: 1px solid var(--ui-border, #64748b);
  border-radius: 0.45rem;
  cursor: pointer;
}
button.primary {
  font-weight: 700;
  background: var(--ui-accent, #0284c7);
  border-color: var(--ui-accent-text, #7dd3fc);
  color: #ffffff;
}
button:disabled { opacity: 0.6; cursor: not-allowed; }
select, textarea { color: inherit; background: var(--ui-raised, #1e293b); border: 1px solid var(--ui-border, #64748b); border-radius: 0.4rem; padding: 0.4rem; font-size: max(16px, 1em); }
textarea { resize: vertical; }
#feedback-privacy { color: var(--ui-muted, #cbd5e1); font-size: 0.9rem; }
[role="alert"] { flex-basis: 100%; max-height: 3em; overflow: auto; color: var(--ui-danger-text, #fca5a5); }
.developer-link { color: var(--ui-accent-text, #bae6fd); padding-block: 0.4rem; }
</style>
