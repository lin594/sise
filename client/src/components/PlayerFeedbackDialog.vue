<template>
  <dialog ref="dialog" aria-labelledby="feedback-title" data-testid="feedback-dialog"
    @cancel.prevent="close" @click.self="closeOnBackdrop">
    <form @submit.prevent="submitFeedback">
      <header>
        <h2 id="feedback-title">反馈游戏体验</h2>
        <button class="ghost" type="button" aria-label="关闭反馈" @click="close">关闭</button>
      </header>
      <p v-if="sent" role="status">反馈已收到，谢谢你。</p>
      <template v-else>
        <label for="feedback-category">遇到了什么？</label>
        <select id="feedback-category" v-model="category" required autofocus>
          <option disabled value="">请选择</option>
          <option v-for="item in categories" :key="item.value" :value="item.value">{{ item.label }}</option>
        </select>
        <label for="feedback-message">发生了什么？（可不填）</label>
        <textarea id="feedback-message" v-model="message" rows="3" maxlength="240"
          aria-describedby="feedback-privacy" />
        <p id="feedback-privacy">最多 240 字。请勿填写昵称、联系方式、房号、手牌或个人信息。</p>
        <p v-if="error" role="alert">{{ error }}</p>
        <button class="primary" type="submit" :disabled="sending || !category">{{ sending ? "正在提交…" : "提交反馈" }}</button>
      </template>
      <a class="developer-link" href="https://github.com/lin594/sise" target="_blank" rel="noopener noreferrer" data-testid="repository-link">开发者入口 · GitHub ↗</a>
    </form>
  </dialog>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { BACKEND_HTTP_URL } from "@/config/backend";

const emit = defineEmits<{ close: [] }>();
const categories = [
  { value: "rules", label: "规则与老家不同" },
  { value: "text-size", label: "字太小看不清" },
  { value: "blocked", label: "操作卡住" },
  { value: "other", label: "其他建议" },
];
const dialog = ref<HTMLDialogElement>();
const category = ref("");
const message = ref("");
const error = ref("");
const sent = ref(false);
const sending = ref(false);
let request: AbortController | null = null;
onMounted(() => dialog.value?.showModal());
onUnmounted(() => request?.abort());

function close(): void { emit("close"); }

function closeOnBackdrop(event: MouseEvent): void {
  const bounds = dialog.value?.getBoundingClientRect();
  if (bounds && (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)) close();
}

async function submitFeedback(): Promise<void> {
  if (sending.value || !category.value) return;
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
dialog {
  width:min(28rem,calc(100% - 1rem));
  max-height:calc(var(--effective-viewport-height,100dvh) - 1rem);
  padding:clamp(.5rem,3vw,1rem);
  border:1px solid var(--ui-border,#64748b);
  border-radius:.8rem;
  background:var(--ui-panel,#162034);
  color:var(--ui-text,#f8fafc);
}
dialog::backdrop { background:#020617bb; }
form { display:grid; gap:.45rem; }
header { display:flex; justify-content:space-between; align-items:center; gap:.5rem; }
h2,p { margin:0; }
h2 { font-size:1.2rem; }
button,select,textarea { font:inherit; min-height:44px; }
select,textarea { color:inherit; background:var(--ui-raised,#1e293b); border:1px solid var(--ui-border,#64748b); border-radius:.4rem; padding:.4rem; font-size:max(16px,1em); }
textarea { resize:vertical; }
#feedback-privacy { color:var(--ui-muted,#cbd5e1); font-size:.9rem; }
[role="alert"] { color:var(--ui-danger-text,#fca5a5); }
.developer-link { color:var(--ui-accent-text,#bae6fd); padding-block:.4rem; }
</style>
