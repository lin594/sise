<template>
  <div class="lesson-mask" @click.self="close">
    <section ref="dialog" class="lesson-dialog" role="dialog" aria-modal="true"
      aria-labelledby="lesson-title" data-testid="tutorial-entry-dialog"
      @keydown.esc.stop.prevent="close" @keydown.tab="trapFocus">
      <header>
        <div>
          <p v-if="question" class="lesson-step">{{ question.step }}</p>
          <h2 id="lesson-title" ref="title" tabindex="-1">{{ question?.title ?? "你玩过麻将吗？" }}</h2>
        </div>
        <button class="close" type="button" aria-label="关闭教学选择" data-testid="tutorial-close" :disabled="pending" @click="close">×</button>
      </header>
      <div v-if="!question" class="lesson-body track-options">
        <button type="button" data-testid="tutorial-track-beginner" @click="chooseTrack('beginner')">
          <strong>没玩过麻将</strong><span>从认牌、配组学起，再跟着提示打一手。</span>
        </button>
        <button type="button" data-testid="tutorial-track-mahjong" @click="chooseTrack('mahjong')">
          <strong>玩过麻将</strong><span>从抓牌的不同之处入手，上桌试试吃、碰、胡。</span>
        </button>
      </div>
      <template v-else>
        <div :key="question.step" class="lesson-body" :class="{ 'with-hand': question.hand }">
          <p class="prompt">{{ question.tip }}</p>
          <div v-if="question.hand" class="hand-example" aria-label="你的手牌">
            <span>你的手牌</span>
            <CardComp v-for="card in question.hand" :key="card.id" :card="card" mode="large" size="md" preview />
          </div>
          <div class="answers" :class="{ pictured: question.answers[0].card }">
            <button v-for="option in question.answers" :key="option.id" type="button" :data-testid="'tutorial-answer-' + option.id"
              :disabled="pending" :aria-pressed="answer?.id === option.id" @click="attempt(option)">
              <CardComp v-if="option.card" :card="option.card" mode="large" size="md" preview />
              <span>{{ option.label }}</span>
            </button>
          </div>
        </div>
        <footer>
          <p class="feedback" data-testid="tutorial-answer-feedback" role="status" aria-live="polite" aria-atomic="true">{{ answer?.feedback }}</p>
          <p v-if="submitted && !pending && error" class="request-error" role="alert">{{ error }}</p>
          <div class="actions">
            <button type="button" data-testid="tutorial-change-track" :disabled="pending" @click="chooseTrack(null)">重选路线</button>
            <button v-if="answer?.correct && hasNextQuestion" class="primary" type="button"
              data-testid="tutorial-next-question" @click="nextQuestion">试试配组</button>
            <button v-if="canStart && !drilling" type="button" :disabled="pending"
              data-testid="tutorial-drill" @click="showDrill(0)">练吃碰开</button>
            <button v-if="drilling && answer?.correct" type="button" :disabled="pending"
              data-testid="tutorial-drill-next" @click="showDrill((drillIndex + 1) % drills.length)">
              {{ drillIndex === drills.length - 1 ? "再练一次" : "下一题" }}
            </button>
            <button v-if="canStart" ref="startButton" class="primary" type="button" :disabled="pending"
              data-testid="tutorial-start-table" @click="start">{{ pending ? "正在进入…" : "上桌演练" }}</button>
          </div>
        </footer>
      </template>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import CardComp from "./Card.vue";
import type { Card, TutorialTrack } from "@/types/game";
import { exampleCards, meldExamples } from "@/utils/cardExamples";

interface Answer {
  id: string;
  label: string;
  card?: Card;
  correct?: boolean;
  feedback: string;
}
interface Question {
  step: string;
  title: string;
  tip: string;
  hand?: Card[];
  answers: Answer[];
}

const props = defineProps<{ pending: boolean; error?: string }>();
const emit = defineEmits<{ start: [track: TutorialTrack]; close: [] }>();
const [redJu, redMa, redPao] = meldExamples.jmp;
const lessons: Record<TutorialTrack, Question[]> = {
  beginner: [
    {
      step: "认牌 · 1/2",
      title: "找一张红马",
      tip: "一张牌要看底色和牌上的字。牌有红、黄、绿、白四种颜色，红牌上的「傌」读作马。点一点下面的红马。",
      answers: [
        { id: "yellow-ma", label: "黄牌", card: exampleCards("yellow", ["ma"])[0], feedback: "字认对了！这张底色是黄的，再找找红底的傌。" },
        { id: "red-ju", label: "红牌", card: redJu, feedback: "颜色认对了！「俥」读作车，再找找带「傌」字的红牌。" },
        { id: "red-ma", label: "红牌", card: redMa, correct: true, feedback: "对，红底加上「傌」字，就是红马。" },
      ],
    },
    {
      step: "配组 · 2/2",
      title: "哪张炮能配成一组？",
      tip: "红俥、红傌已经在你手里。同色的车、马、炮各一张就能成组，试着补上缺的牌。",
      hand: [redJu, redMa],
      answers: [
        { id: "red-pao", label: "红牌", card: redPao, correct: true, feedback: "配齐了！上桌遇到这张红炮，点「吃」就能把三张摆到一起。" },
        { id: "green-pao", label: "绿牌", card: exampleCards("green", ["pao"])[0], feedback: "绿牌上的「包」也读作炮。这组车和马都是红色，再找找同色的炮。" },
      ],
    },
  ],
  mahjong: [
    {
      step: "麻将玩家 · 抓牌",
      title: "你点「抓」翻出的牌，先放哪里？",
      tip: "你手里已有红俥、红傌，刚好从牌堆翻到红炮，三张同色车马炮可以成组。",
      hand: [redJu, redMa],
      answers: [
        { id: "hand", label: "直接拿进自己的手牌", feedback: "先让全桌看见这张牌。即使你能吃，别人也有机会胡、开、碰。再选一次吧。" },
        { id: "center", label: "先亮在中央，让四家响应", correct: true, feedback: "对！你可以先选吃。等到无人胡、开、碰，这组三张才归你，接着选一张手牌打出。" },
      ],
    },
  ],
};
// Fixed examples only. Actual responses always come from the game session.
const meldActions = [{ id: "chi", label: "吃" }, { id: "peng", label: "碰" }, { id: "kai", label: "开" }];
const drills: Question[] = [
  {
    title: "两张绿马，接第三张绿马",
    tip: "上家打出绿马。你要把三张绿马亮成一组，选哪个动作？",
    hand: exampleCards("green", ["ma", "ma"]),
    action: "碰",
    reason: "三张同色同字的普通牌只能碰，不能吃。",
  },
  {
    title: "三张绿马，接第四张绿马",
    tip: "换一手牌。上家打出绿马，轮到你响应。想让四张一起亮出来，选哪个动作？",
    hand: exampleCards("green", ["ma", "ma", "ma"]),
    action: "开",
    reason: "手里三张再接一张，牌桌允许时才能开。",
  },
  {
    title: "红车、红马，接一张红炮",
    tip: "上家打出红炮，没人胡、开、碰。轮到你配齐红车马炮，选哪个动作？",
    hand: [redJu, redMa],
    action: "吃",
    reason: "同色车、马、炮各一张，可以吃成一组。",
  },
].map(({ title, tip, hand, action, reason }, index) => ({
  step: `吃碰开 · ${index + 1}/3`, title, tip, hand,
  answers: meldActions.map(({ id, label }) => ({
    id, label, correct: label === action,
    feedback: label === action ? `答对了！${reason}` : `${reason}再试一次。`,
  })),
}));
const drillIndex = ref(-1);
const drilling = computed(() => drillIndex.value >= 0);
const dialog = ref<HTMLElement | null>(null);
const title = ref<HTMLHeadingElement | null>(null);
const startButton = ref<HTMLButtonElement | null>(null);
const track = ref<TutorialTrack | null>(null);
const questionIndex = ref(0);
const answer = ref<Answer | null>(null);
const submitted = ref(false);
const question = computed(() => drilling.value ? drills[drillIndex.value]
  : track.value ? lessons[track.value][questionIndex.value] : null);
const hasNextQuestion = computed(() => track.value && questionIndex.value + 1 < lessons[track.value].length);

const canStart = computed(() => drilling.value || (answer.value?.correct && !hasNextQuestion.value));

async function showDrill(index: number) {
  drillIndex.value = index;
  answer.value = null;
  submitted.value = false;
  await nextTick();
  focusTitle();
}

function focusTitle() { title.value?.focus({ preventScroll: true }); }
onMounted(focusTitle);
watch(() => props.pending, pending => {
  if (!submitted.value) return;
  if (pending) focusTitle();
  else startButton.value?.focus();
}, { flush: "post" });

async function chooseTrack(value: TutorialTrack | null) {
  drillIndex.value = -1;
  track.value = value;
  questionIndex.value = 0;
  answer.value = null;
  submitted.value = false;
  await nextTick();
  focusTitle();
}
async function nextQuestion() {
  questionIndex.value++;
  answer.value = null;
  await nextTick();
  focusTitle();
}
function attempt(option: Answer) {
  answer.value = option;
  submitted.value = false;
}
function start() {
  if (track.value && !props.pending && canStart.value) {
    submitted.value = true;
    emit("start", track.value);
  }
}
function close() { if (!props.pending) emit("close"); }
function trapFocus(event: KeyboardEvent) {
  const buttons = dialog.value?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)");
  if (!buttons?.length) {
    event.preventDefault();
    focusTitle();
    return;
  }
  const first = buttons[0], last = buttons[buttons.length - 1];
  if (event.shiftKey && (document.activeElement === first || document.activeElement === title.value)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}
</script>

<style scoped>
.lesson-mask {
  position: absolute;
  inset: 0;
  z-index: 125;
  display: grid;
  place-items: center;
  padding: .55rem;
  background: #081c20ac;
  container: lesson-space / size;
}
.lesson-dialog {
  display: flex;
  flex-direction: column;
  gap: .8rem;
  width: min(32rem, 100%);
  max-height: 100%;
  min-height: 0;
  border: 1px solid var(--ui-border);
  border-radius: 1rem;
  padding: 1rem;
  background: var(--ui-panel);
  color: var(--ui-text);
  box-shadow: 0 12px 42px #081c2066;
  font-size: 1rem;
  line-height: 1.45;
}
header, .actions, .hand-example, .answers { display: flex; align-items: center; gap: .55rem; }
header, .actions { justify-content: space-between; }
p, h2 { margin: 0; }
h2 { font-size: 1.24em; line-height: 1.25; }
h2:focus { outline: none; }
.lesson-step { color: var(--ui-muted); font-size: .9em; }
.lesson-body { display: grid; gap: .65rem; min-height: 0; overflow: auto; padding: 4px; }
button {
  min-height: 44px;
  padding: .45rem .75rem;
  border: 1px solid var(--ui-border);
  border-radius: .6rem;
  background: var(--ui-raised);
  color: inherit;
  font: inherit;
  cursor: pointer;
}
button:disabled { opacity: .65; cursor: wait; }
.close { flex: none; width: 44px; padding: 0; font-size: 1.35em; line-height: 1; }
.track-options { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.track-options button { text-align: left; padding: .8rem; }
.track-options strong, .track-options span { display: block; }
.track-options strong { font-size: 1.05em; }
.track-options span { margin-top: .3rem; color: var(--ui-muted); }
.hand-example { color: var(--ui-muted); }
.answers { align-items: stretch; }
.answers button { flex: 1; }
.answers.pictured button { display: flex; align-items: center; justify-content: center; gap: .5rem; }
.answers button[aria-pressed="true"] { border-color: var(--ui-accent-text); box-shadow: inset 0 0 0 1px var(--ui-accent-text); }
.feedback:not(:empty), .request-error { margin-bottom: .4rem; padding-inline-start: .55rem; border-inline-start: 3px solid var(--ui-accent); }
.actions { border-top: 1px solid var(--ui-border); padding-top: .55rem; }
footer { flex: none; }
.primary { font-weight: bold; background: var(--ui-accent); color: white; }
:global(.senior-mode .lesson-dialog button) { min-height: 48px; }
:global(.senior-mode .lesson-dialog) { font-size: max(17px, 1rem); }
@container lesson-space (max-width: 390px) {
  .track-options { grid-template-columns: 1fr; }
  .actions { gap: .25rem; }
  .actions button { padding-inline: .35rem; }
  .answers.pictured button { flex-direction: column; gap: .1rem; }
}
@container lesson-space (max-height: 425px) {
  .lesson-dialog { width: min(38rem, 100%); gap: .25rem; padding: .45rem .75rem; }
  .lesson-body { gap: .35rem; }
  .with-hand { grid-template-columns: minmax(0, 1fr) auto; align-items: center; }
  .with-hand .answers { grid-column: 1 / -1; }
  .actions { padding-top: .3rem; }
}
</style>
