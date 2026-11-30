<template>
  <aside ref="guide" class="tutorial-guide" data-testid="tutorial-guide" :data-step="step" :data-track="track" aria-label="桌边教学">
    <p id="tutorial-instruction" ref="instruction" tabindex="-1" role="status" aria-live="polite" aria-atomic="true">
      <strong v-if="stepNumber" class="progress">{{ stepNumber }}/7</strong>
      {{ message }}
    </p>
    <button v-if="step === 'intro'" type="button" @click="$emit('next')">开始演练</button>
    <button v-else-if="step === 'retry'" type="button" @click="$emit('restart')">重新演练</button>
    <button
      v-else-if="ready && lesson?.hint"
      type="button"
      data-testid="tutorial-hint"
      :aria-expanded="showHint"
      aria-controls="tutorial-instruction"
      @click="showHint = !showHint"
    >{{ showHint ? "收起提示" : "看提示" }}</button>
  </aside>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import type { TutorialStep } from "@game-core/tutorial";
import type { ActionType, AvailableAction, TutorialTrack } from "@/types/game";

const props = defineProps<{
  step: TutorialStep;
  track: TutorialTrack;
  actions: AvailableAction[];
  canAct: boolean;
  canDiscard: boolean;
  responsePhase: string;
}>();
defineEmits<{ next: []; restart: [] }>();

interface Lesson {
  prompt: string;
  hint?: string;
}

const lessons: Record<TutorialTrack, Record<Exclude<TutorialStep, "retry">, Lesson>> = {
  beginner: {
    intro: { prompt: "认牌先看颜色，再看字。看看下方八张手牌，先找红俥和红傌。这手要留下能成组的牌，把落单的打出去。" },
    grab: { prompt: "中央的白卒是上家打的。它和你的手牌配不上，点「抓」，翻张新牌到桌中央。" },
    eat: { prompt: "红俥、红傌就是红车、红马。配上中央的红炮，三张刚好一组。点「吃」把它们摆到桌上。" },
    discard_chi: { prompt: "吃后要出一张。留着两张绿馬和黄俥、黄傌。选白士或白包，再按写着「出」和牌名的按钮。" },
    peng: { prompt: "桌上来了一张绿馬。手里有两张一样的，点「碰」就能把这三张摆成一组。" },
    discard_peng: {
      prompt: "碰完该出哪张？想想上一次的车马炮，留下能一起等炮的两张牌。",
      hint: "留黄俥、黄傌，等黄炮。选剩下那张白牌，再按写着「出」和牌名的按钮。",
    },
    hu: {
      prompt: "黄炮来了。看看手里最后两张，配上它就都成组了吗？试着选一个动作。",
      hint: "黄俥、黄傌和黄炮刚好一组，你的手牌都有了归处。点「胡」看这手牌的结果。",
    },
    complete: { prompt: "你把手牌配齐了！可以在结算里看看，它们最后组成了哪几组。" },
  },
  mahjong: {
    intro: { prompt: "碰的思路用得上。这手留意抓来的牌落在哪里，再看看最后两张怎样等胡。" },
    grab: { prompt: "上家打了白卒。点「抓」翻牌，新牌先亮在中央，其他人也有机会胡、开、碰。" },
    eat: { prompt: "红俥、红傌配红炮，是同色车马炮。这里按牌名凑一组，点「吃」亮出这三张。" },
    discard_chi: { prompt: "留绿馬对子，也留黄俥、黄傌搭黄炮。两张白牌任选一张，选中后确认出牌。" },
    peng: {
      prompt: "中央一张绿馬，手里两张绿馬。你熟悉的哪个动作正好用得上？",
      hint: "点「碰」收下第三张。若本来就有三张绿馬，遇到第四张可「开」。",
    },
    discard_peng: {
      prompt: "碰后还要出一张。哪两张能留下来，只等一张就凑齐同色车马炮？",
      hint: "留黄俥、黄傌等黄炮。选剩下的白牌，再确认出牌。",
    },
    hu: {
      prompt: "黄炮到了。手里的黄俥、黄傌都能归组，还得再凑一对吗？在桌上做决定。",
      hint: "这手牌已经全都成组，可以点「胡」。莆田四色牌允许这样的胡形，无需另留一对。",
    },
    complete: { prompt: "看看结算里的胡牌分组，下次也可以照这个思路找搭子。" },
  },
};

const expectedActions: Partial<Record<TutorialStep, ActionType>> = { grab: "pass", eat: "chi", peng: "peng", hu: "hu" };
const steps = ["intro", "grab", "eat", "discard_chi", "peng", "discard_peng", "hu"];
const stepNumber = computed(() => steps.indexOf(props.step) + 1);
const lesson = computed(() => props.step === "retry" ? undefined : lessons[props.track][props.step]);
const ready = computed(() => {
  if (props.step === "discard_chi" || props.step === "discard_peng") return props.canDiscard;
  if (props.step === "grab" && props.responsePhase !== "local_upper") return false;
  const action = expectedActions[props.step];
  if (!action) return true;
  return props.canAct && props.actions.some(item => {
    if (item.action !== action) return false;
    if (action === "chi") return Boolean((item.enabled || item.deferred) && item.candidates?.length);
    return item.enabled;
  });
});

const showHint = ref(false);
const message = computed(() => {
  if (props.step === "retry") return "牌局换了走法。你可以接着打，也可以重新演练，再试一遍刚才的组合。";
  if (!ready.value) return "正在等桌上的牌落定…";
  return (showHint.value && lesson.value?.hint) || lesson.value?.prompt;
});

const guide = ref<HTMLElement | null>(null);
const instruction = ref<HTMLElement | null>(null);
watch(() => props.step, async () => {
  showHint.value = false;
  if (guide.value?.contains(document.activeElement)) {
    await nextTick();
    instruction.value?.focus({ preventScroll: true });
  }
});
</script>

<style scoped>
.tutorial-guide {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  max-width: 100%;
  padding: 2px 6px 2px 10px;
  border: 1px solid #b79c72;
  border-radius: 8px;
  background: #fff7e5;
  color: #392a1c;
  font-size: 15px;
  line-height: 1.35;
}
p { flex: 1; min-width: 0; margin: 0; padding-block: 3px; }
.progress { margin-inline-end: 0.35em; color: #744d23; font-variant-numeric: tabular-nums; }
button {
  flex: none;
  min-height: 44px;
  padding-inline: 0.65em;
  border: 1px solid #a88a59;
  border-radius: 6px;
  background: #f4e3c1;
  color: #412e16;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}
button:focus-visible, p:focus-visible { outline: 2px solid #644318; outline-offset: 1px; }
@media (max-width: 740px), (max-height: 400px) {
  .tutorial-guide { font-size: 14px; gap: 4px; padding-inline: 6px 3px; }
}
:global(.layout.senior-mode .tutorial-guide) { font-size: 16px; }
:global(.layout.senior-mode .tutorial-guide button) { min-height: 48px; }
</style>
