<template>
  <div ref="gameToolsRef" class="game-tools" data-testid="game-tools">
    <div class="tool-buttons">
      <button v-if="inRoom" ref="historyButtonRef" class="tool-button" type="button" data-testid="game-history" :aria-label="historyButtonLabel" :aria-expanded="historyOpen" aria-controls="game-history-panel" title="最近操作" @click="toggleHistory">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11a9 9 0 1 1 2.6 7M3 5v6h6M12 7v5l3 2" /></svg>
        <span class="tool-label">记录</span>
      </button>
      <button v-if="inRoom" class="tool-button" type="button" data-testid="tools-rules" aria-label="规则速查" title="规则速查" @click="openRules">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v15M12 5C9 3 5 3 3 4v14c3-1 6-1 9 2 3-3 6-3 9-2V4c-2-1-6-1-9 1Z" /></svg>
        <span class="tool-label">规则</span>
      </button>
      <button v-if="inRoom && props.onlineRoomFeatures" ref="interactionButtonRef" class="tool-button" type="button" data-testid="game-interaction" :aria-expanded="phraseOpen" aria-controls="quick-phrase-panel" aria-label="快捷互动" title="快捷互动" @click="togglePhrases">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8l-6 4v-4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM8 10h.01M12 10h.01M16 10h.01" /></svg>
        <span class="tool-label">互动</span>
      </button>

      <button
        ref="settingsButtonRef"
        class="tool-button settings"
        type="button"
        :aria-label="decisionActive ? '全局设置，当前轮到你操作' : '全局设置'"
        title="全局设置"
        data-testid="game-settings"
        aria-controls="game-settings-panel"
        :aria-expanded="settingsOpen"
        @click="toggleSettings"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8Z" />
          <path d="m19.2 13.4 1.3 1-.1 1.5-1.5 1.8-1.6-.5a7.8 7.8 0 0 1-1.8 1l-.3 1.7-1.4.6h-2.5l-.7-1.5a7.8 7.8 0 0 1-2-.6l-1.4.9-1.3-.8-1.2-2.2.9-1.4a7.8 7.8 0 0 1-.2-2.1L4 11.7l.3-1.5 1.3-2 1.7.1a7.8 7.8 0 0 1 1.7-1.2l.1-1.7 1.4-.7H13l.9 1.4a7.8 7.8 0 0 1 1.9.8l1.5-.7 1.2.9 1 2.3-1 1.3c.2.9.3 1.8.1 2.7h.6Z" />
        </svg>
        <span class="tool-label">设置</span>
      </button>
      <button
        v-if="inRoom && !props.tutorial && props.onlineRoomFeatures"
        ref="autoPlayButtonRef"
        class="tool-button auto-play"
        :class="{ active: props.autoPlay }"
        type="button"
        :aria-label="props.autoPlay ? '取消托管，恢复自己操作' : '开启托管，让机器人代为操作'"
        :title="props.autoPlay ? '取消托管' : '开启托管'"
        :aria-pressed="props.autoPlay"
        :disabled="props.autoPlayPending"
        data-testid="game-auto-play"
        @click="requestAutoPlayChange"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M8 7h8a4 4 0 0 1 4 4v7H4v-7a4 4 0 0 1 4-4Z" />
          <path d="M12 4v3M9 12h.01M15 12h.01M8 18v2M16 18v2" />
        </svg>
        <span class="tool-label">{{ props.autoPlay ? "取消托管" : "托管" }}</span>
      </button>

    </div>

    <Transition name="popover">
      <div
        v-if="historyOpen || settingsOpen || phraseOpen"
        class="tools-popover-backdrop"
        data-testid="tools-popover-backdrop"
        aria-hidden="true"
        @click="closeOpenPopover"
      ></div>
    </Transition>

    <Transition name="popover" @after-leave="finishOpeningRules">
      <section v-if="phraseOpen" id="quick-phrase-panel" ref="phrasePanelRef" class="phrase-panel" data-testid="quick-phrase-panel" role="dialog" aria-modal="true" aria-label="快捷互动" tabindex="-1" @keydown.esc.stop.prevent="closePhrases" @keydown.tab="trapPanelFocus($event, phrasePanelRef)">
        <button class="phrase-close" type="button" @click="closePhrases">关闭互动</button>
        <p v-if="props.quickPhraseBusy" class="phrase-busy" role="status">上一条语音播放中…</p>
        <p v-else-if="quickPhrases.length === 0" class="phrase-busy" role="status">暂无互动音效</p>
        <button v-for="phrase in quickPhrases" :key="phrase.id" type="button" :disabled="props.quickPhraseBusy" @click="sendPhrase(phrase.id)">
          <span class="phrase-label">{{ phrase.label }}</span>
          <small v-if="phrase.gloss" class="phrase-gloss">{{ phrase.gloss }}</small>
        </button>
        <button class="phrase-mute" type="button" :aria-pressed="props.quickPhraseMuted" @click="emit('setQuickPhraseMuted', !props.quickPhraseMuted)">
          {{ props.quickPhraseMuted ? "开启语音" : "关闭语音" }}
        </button>
      </section>
    </Transition>

    <Transition name="popover" @after-leave="finishOpeningRules">
      <section
        v-if="historyOpen"
        id="game-history-panel"
        ref="historyPanelRef"
        class="history-panel"
        data-testid="history-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="history-panel-title"
        aria-describedby="history-panel-description"
        tabindex="-1"
        @keydown.esc.stop.prevent="closeHistory()"
        @keydown.tab="trapHistoryFocus"
      >
        <header>
          <div>
            <small>没看清刚才发生了什么？</small>
            <strong id="history-panel-title">最近操作</strong>
          </div>
          <button type="button" aria-label="关闭最近操作" data-testid="close-history" @click="closeHistory()">×</button>
        </header>
        <p id="history-panel-description" class="history-description">本局最新记录排在最前；查看时牌局计时仍会继续。</p>
        <div v-if="decisionActive" class="decision-reminder" role="status"><span>{{ decisionTimeText }}</span><button type="button" @click="returnToDecision">{{ declaring ? '返回声明' : '返回出牌' }}</button></div>
        <ol v-if="historyItems.length" class="history-list">
          <li
            v-for="item in historyItems"
            :key="item.id"
            data-testid="history-entry"
            :aria-label="`${item.at}，${item.actor}${item.action}`"
          >
            <time>{{ item.at }}</time>
            <p>
              <strong>{{ item.actor }}</strong>
              <span>{{ item.action }}</span>
            </p>
          </li>
        </ol>
        <div v-else class="history-empty" data-testid="history-empty">
          <span aria-hidden="true">◎</span>
          <p><strong>还没有可回看的操作</strong><small>正式开局后，出牌、吃碰开和系统托管会记录在这里。</small></p>
        </div>
      </section>
    </Transition>

    <Transition name="popover" @after-leave="finishOpeningRules">
      <section
        v-if="settingsOpen"
        id="game-settings-panel"
        ref="settingsPanelRef"
        class="settings-panel"
        data-testid="settings-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-panel-title"
        tabindex="-1"
        @keydown.esc.stop.prevent="closeSettings()"
        @keydown.tab="trapSettingsFocus"
        @scroll.passive="updateSettingsScrollState"
      >
        <header>
          <div>
            <small>全局设置</small>
            <strong id="settings-panel-title">{{ settingsPageTitle }}</strong>
            <button v-if="settingsPage !== settingsRoot" type="button" class="settings-back" data-testid="settings-back" @click="backSettings()">‹ 返回</button>
          </div>
          <button type="button" aria-label="关闭设置" @click="closeSettings()">×</button>
        </header>
        <nav v-if="settingsPage === 'home'" class="settings-categories" aria-label="设置分类">
          <button v-for="category in settingsCategories" :key="category.id" type="button" :data-testid="`settings-category-${category.id}`" @click="openSettingsPage(category.id)">
            <strong>{{ category.label }}</strong><small>{{ category.summary }}</small><span aria-hidden="true">›</span>
          </button>
        </nav>
        <div v-if="settingsPage === 'home' && inRoom" class="settings-categories">
          <button type="button" data-testid="session-mute" :aria-pressed="sessionMuted" @click="emit('toggleSessionMute')">{{ sessionMuted ? '取消临时静音' : '临时静音' }}</button>
          <button ref="exitButtonRef" type="button" data-testid="game-exit" @click="requestExit">退出牌局</button>
        </div>
        <AppearanceSettings v-if="settingsPage === 'appearance' || settingsPage === 'layout'" :section="settingsPage" :resolved-layout="resolvedTableLayout" :model-value="modelValue" @update:model-value="emit('update:modelValue', $event)" />
        <div v-if="settingsPage === 'table'" class="preference-group">
          <div class="preference-copy"><strong>手牌排列</strong><small>自动按屏幕宽度排列。小屏可翻页，大屏一行看全。</small></div>
          <div class="mode-options" role="radiogroup" aria-label="手牌排列">
            <button v-for="mode in (['adaptive', 'single', 'paged'] as const)" :key="mode" type="button" role="radio"
              :class="{ active: modelValue.handLayout === mode }" :aria-checked="modelValue.handLayout === mode" :data-testid="`hand-layout-${mode}`"
              @click="emit('update:modelValue', { ...modelValue, handLayout: mode })">{{ { adaptive: '自动', single: '单行模式', paged: '翻页模式' }[mode] }}</button>
          </div>
        </div>
        <div v-if="settingsPage === 'table'" class="preference-group">
          <div class="preference-copy">
            <strong>我的牌</strong>
            <small>手牌、声明与本人结算</small>
          </div>
          <div class="mode-options" role="radiogroup" aria-label="我的牌显示模式">
            <button
              v-for="mode in cardModes"
              :key="`own-${mode.value}`"
              type="button"
              role="radio"
              :data-testid="`card-mode-own-${mode.value}`"
              :aria-checked="props.modelValue.ownCards === mode.value"
              :class="{ active: props.modelValue.ownCards === mode.value }"
              @click="setCardMode('ownCards', mode.value)"
            >
              <span class="mode-sample" :class="mode.value">{{ mode.sample }}</span>
              <span>{{ mode.label }}</span>
            </button>
          </div>
        </div>
        <div v-if="settingsPage === 'table'" class="preference-group">
          <div class="preference-copy">
            <strong>桌面牌</strong>
            <small>待响、定庄、牌组与流水</small>
          </div>
          <div class="mode-options" role="radiogroup" aria-label="桌面牌显示模式">
            <button
              v-for="mode in cardModes"
              :key="`table-${mode.value}`"
              type="button"
              role="radio"
              :data-testid="`card-mode-table-${mode.value}`"
              :aria-checked="props.modelValue.tableCards === mode.value"
              :class="{ active: props.modelValue.tableCards === mode.value }"
              @click="setCardMode('tableCards', mode.value)"
            >
              <span class="mode-sample" :class="mode.value">{{ mode.sample }}</span>
              <span>{{ mode.label }}</span>
            </button>
          </div>
        </div>
        <div v-if="settingsPage === 'layout'" class="preference-group">
          <div class="preference-copy">
            <strong>玩家摆放</strong>
            <small>只调整你看到的左右方向</small>
          </div>
          <div class="direction-options" role="radiogroup" aria-label="玩家摆放方向">
            <button
              type="button"
              role="radio"
              data-testid="seat-direction-clockwise"
              :aria-checked="props.modelValue.seatDirection === 'clockwise'"
              :class="{ active: props.modelValue.seatDirection === 'clockwise' }"
              @click="setSeatDirection('clockwise')"
            >
              <span aria-hidden="true">↻</span>
              <span><strong>顺时针</strong><small>下家在左</small></span>
            </button>
            <button
              type="button"
              role="radio"
              data-testid="seat-direction-counterclockwise"
              :aria-checked="props.modelValue.seatDirection === 'counterclockwise'"
              :class="{ active: props.modelValue.seatDirection === 'counterclockwise' }"
              @click="setSeatDirection('counterclockwise')"
            >
              <span aria-hidden="true">↺</span>
              <span><strong>逆时针</strong><small>下家在右</small></span>
            </button>
          </div>
        </div>
        <div v-if="settingsPage === 'sound'" class="preference-group">
          <div class="preference-copy">
            <strong>轮到我提醒</strong>
            <small>每个操作窗口只提醒一次</small>
          </div>
          <div class="alert-options" role="radiogroup" aria-label="轮到我提醒方式">
            <button
              v-for="mode in alertModes"
              :key="mode.value"
              type="button"
              role="radio"
              :data-testid="`turn-alert-${mode.value}`"
              :aria-checked="props.modelValue.turnAlert === mode.value"
              :class="{ active: props.modelValue.turnAlert === mode.value }"
              @click="setTurnAlert(mode.value)"
            >
              <span aria-hidden="true">{{ mode.icon }}</span>
              <span>{{ mode.label }}</span>
            </button>
          </div>
        </div>
        <div v-if="settingsPage === 'sound'">
          <button type="button" class="setting-switch" role="switch" data-testid="paper-sounds"
            :aria-checked="props.modelValue.paperSounds"
            @click="emit('update:modelValue', { ...props.modelValue, paperSounds: !props.modelValue.paperSounds })">
            <span><strong>纸牌音效</strong><small>出牌轻落桌，收牌时听到叠牌声</small></span>
            <span class="switch-state" :class="{ active: props.modelValue.paperSounds }">{{ props.modelValue.paperSounds ? '开启' : '关闭' }}</span>
          </button>
          <button class="setting-switch" type="button" role="switch" :aria-checked="!quickPhraseMuted" data-testid="settings-phrase-sound" @click="emit('setQuickPhraseMuted', !props.quickPhraseMuted)"><span><strong>互动语音</strong><small>播放牌友发送的快捷语音</small></span><span>{{ quickPhraseMuted ? '关闭' : '开启' }}</span></button>
        <button
          v-if="props.spokenTurnGuidanceSupported"
          class="setting-switch"
          type="button"
          role="switch"
          data-testid="spoken-turn-guidance"
          :aria-checked="props.modelValue.spokenTurnGuidance"
          @click="setSpokenTurnGuidance(!props.modelValue.spokenTurnGuidance)"
        >
          <span>
            <strong>语音提示轮到我</strong>
            <small>轮到你时读出下一步</small>
          </span>
          <span class="switch-state" :class="{ active: props.modelValue.spokenTurnGuidance }">
            {{ props.modelValue.spokenTurnGuidance ? "开启" : "关闭" }}
          </span>
        </button>
        <div
          v-else
          class="setting-switch unavailable-setting"
          data-testid="spoken-turn-guidance"
          role="status"
          aria-label="语音提示轮到我，不可用"
        >
          <span>
            <strong>语音提示轮到我</strong>
            <small>此浏览器不支持语音</small>
          </span>
          <span class="switch-state">不可用</span>
        </div>
        </div>
        <div v-if="settingsPage === 'assist'">
        <button class="setting-switch" type="button" role="switch" data-testid="show-listening"
          :aria-checked="props.modelValue.showListening"
          @click="emit('update:modelValue', { ...props.modelValue, showListening: !props.modelValue.showListening })">
          <span><strong>听牌提示</strong><small>显示听牌标记和可见余量，点提示可查看所有等待牌</small></span>
          <span class="switch-state" :class="{ active: props.modelValue.showListening }">{{ props.modelValue.showListening ? '开启' : '关闭' }}</span>
        </button>
        <button class="setting-switch" type="button" role="switch" data-testid="double-click-discard"
          :aria-checked="props.modelValue[quickDiscardKey]"
          @click="emit('update:modelValue', { ...props.modelValue, [quickDiscardKey]: !props.modelValue[quickDiscardKey] })">
          <span><strong>双击手牌直接出牌</strong><small>仅限{{ props.modelValue.seniorMode ? "长辈版" : "普通版" }}，轮到你时快速连点同一张可出的牌即可打出</small></span>
          <span class="switch-state" :class="{ active: props.modelValue[quickDiscardKey] }">
            {{ props.modelValue[quickDiscardKey] ? '开启' : '关闭' }}
          </span>
        </button>
        <button class="setting-switch" type="button" role="switch" data-testid="context-hints-setting" :aria-checked="Boolean(props.contextHintsEnabled)" @click="emit('setContextHints', !props.contextHintsEnabled)"><span><strong>新手提示</strong><small>每个概念默认提示一次</small></span><span>{{ props.contextHintsEnabled ? '开启' : '关闭' }}</span></button>
        <button class="setting-switch" type="button" data-testid="context-hints-reset" @click="emit('resetContextHints')">重新学习：重置已读提示</button>
        <button
          class="setting-switch"
          type="button"
          role="switch"
          data-testid="card-color-assist"
          :aria-checked="cardColorAssist"
          :disabled="props.modelValue.seniorMode"
          @click="setCardColorAssist(!props.modelValue.showCardColorAssist)"
        >
          <span>
            <strong>牌面辅助颜色</strong>
            <small>{{ props.modelValue.seniorMode ? "长辈版已启用颜色字印" : "在牌面上额外显示黄 / 红 / 绿 / 白 / 金" }}</small>
          </span>
          <span class="switch-state" :class="{ active: cardColorAssist }">
            {{ cardColorAssist ? "开启" : "关闭" }}
          </span>
        </button>
        <button
          class="setting-switch"
          type="button"
          role="switch"
          data-testid="reduce-motion"
          :aria-checked="props.modelValue.reduceMotion"
          @click="setReduceMotion(!props.modelValue.reduceMotion)"
        >
          <span>
            <strong>减少动态效果</strong>
            <small>关闭飞牌、翻转和循环闪动</small>
          </span>
          <span class="switch-state" :class="{ active: props.modelValue.reduceMotion }">
            {{ props.modelValue.reduceMotion ? "开启" : "关闭" }}
          </span>
        </button>
        <button
          v-if="props.screenWakeLockSupported"
          class="setting-switch"
          type="button"
          role="switch"
          data-testid="keep-screen-awake"
          :aria-checked="props.modelValue.keepScreenAwake"
          @click="setKeepScreenAwake(!props.modelValue.keepScreenAwake)"
        >
          <span>
            <strong>牌局中屏幕常亮</strong>
            <small>切到后台或牌局结束会自动释放</small>
          </span>
          <span class="switch-state" :class="{ active: props.modelValue.keepScreenAwake }">
            {{ props.modelValue.keepScreenAwake ? "开启" : "关闭" }}
          </span>
        </button>
        <div
          v-else
          class="setting-switch unavailable-setting"
          data-testid="keep-screen-awake"
          role="status"
          aria-label="牌局中屏幕常亮，不可用"
        >
          <span>
            <strong>牌局中屏幕常亮</strong>
            <small>当前环境不支持屏幕常亮</small>
          </span>
          <span class="switch-state">不可用</span>
        </div>
        </div>
        <button
          v-if="props.installAppAvailable && settingsPage === 'home'"
          class="setting-switch install-app-setting"
          type="button"
          data-testid="settings-install-app"
          @click="requestInstallApp"
        >
          <span>
            <strong>安装四色牌</strong>
            <small>单人练习资源备好后可断网进入；真人玩法仍需联网</small>
          </span>
          <span class="switch-state install-state">安装</span>
        </button>
        <button v-if="settingsPage === 'home'" class="rules-entry" type="button" data-testid="settings-rules" @click="openRules">
          <span>规则速查</span><span aria-hidden="true">›</span>
        </button>
        <p
          class="settings-scroll-hint"
          :class="{ hidden: !settingsCanScrollForward }"
          data-testid="settings-scroll-hint"
          aria-hidden="true"
        >↓ 下滑查看更多设置</p>
      </section>
    </Transition>

    <Teleport v-if="confirmingAutoPlay" to=".layout">
      <div class="exit-confirm-mask" @click.self="cancelAutoPlay">
        <section
          ref="autoPlayDialogRef"
          class="exit-confirm auto-play-confirm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="auto-play-confirm-title"
          aria-describedby="auto-play-confirm-description"
          tabindex="-1"
          @keydown.esc.stop.prevent="cancelAutoPlay"
          @keydown.tab="trapAutoPlayFocus"
        >
          <div class="exit-symbol auto-play-symbol" aria-hidden="true">机</div>
          <h2 id="auto-play-confirm-title">让机器人替你操作？</h2>
          <p id="auto-play-confirm-description">开启后机器人会自动选牌和出牌。顶部会一直显示“取消托管”，你可以随时拿回操作。</p>
          <div class="exit-actions">
            <button ref="cancelAutoPlayButtonRef" type="button" data-testid="cancel-auto-play" @click="cancelAutoPlay">暂不开启</button>
            <button class="auto-play-accept" type="button" data-testid="confirm-auto-play" @click="confirmAutoPlay">开启托管</button>
          </div>
        </section>
      </div>
    </Teleport>

    <Teleport v-if="confirmingExit" to=".layout">
      <div class="exit-confirm-mask" @click.self="cancelExit">
        <section
          ref="exitDialogRef"
          class="exit-confirm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="exit-confirm-title"
          aria-describedby="exit-confirm-description"
          tabindex="-1"
          @keydown.esc.stop.prevent="cancelExit"
          @keydown.tab="trapExitFocus"
        >
          <div class="exit-symbol" aria-hidden="true">↗</div>
          <h2 id="exit-confirm-title">退出当前牌局？</h2>
          <p id="exit-confirm-description">{{ props.tutorial
            ? "退出后结束这次教学演练，返回游戏模式大厅。"
            : props.onlineRoomFeatures
              ? "退出后你的座位会由机器人接管，你将返回游戏模式大厅。"
              : "返回玩法选择后，可以在大厅继续已保存的本机练习。" }}</p>
          <div class="exit-actions">
            <button ref="cancelExitButtonRef" type="button" data-testid="cancel-exit" @click="cancelExit">继续游戏</button>
            <button class="danger" type="button" data-testid="confirm-exit" @click="confirmExit">确认退出</button>
          </div>
        </section>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { skins, tableLayouts } from "@/utils/appearance";
import AppearanceSettings from "./AppearanceSettings.vue";
import { quickPhrases } from "@/generated/quickPhrases";
import type {
  CardDisplayMode,
  GameDisplayPreferences,
  ParsedActionLog,
  RenderedTableLayoutId,
  PlayerState,
  SeatDirection,
  TurnAlertMode,
} from "@/types/game";

const props = withDefaults(
  defineProps<{
    modelValue: GameDisplayPreferences;
    inRoom?: boolean;
    tutorial?: boolean;
    contextHintsEnabled?: boolean;
    playingContext?: boolean;
    resolvedTableLayout?: RenderedTableLayoutId;
    declaring?: boolean;
    sessionMuted?: boolean;
    decisionActive?: boolean;
    decisionUntimed?: boolean;
    decisionSecondsLeft?: number;
    collectiveDecisionClock?: string | null;
    actionLogs?: ParsedActionLog[];
    players?: PlayerState[];
    mySeatId?: string;
    autoPlay?: boolean;
    autoPlayPending?: boolean;
    onlineRoomFeatures?: boolean;
    spokenTurnGuidanceSupported?: boolean;
    screenWakeLockSupported?: boolean;
    installAppAvailable?: boolean;
    quickPhraseMuted?: boolean;
    quickPhraseBusy?: boolean;
  }>(),
  {
    inRoom: true,
    playingContext: false,
    decisionActive: false,
    decisionUntimed: false,
    decisionSecondsLeft: 0,
    actionLogs: () => [],
    players: () => [],
    mySeatId: "",
    autoPlay: false,
    autoPlayPending: false,
    onlineRoomFeatures: true,
    spokenTurnGuidanceSupported: false,
    screenWakeLockSupported: false,
    installAppAvailable: false,
    quickPhraseMuted: false,
    quickPhraseBusy: false,
  },
);

const emit = defineEmits<{
  "update:modelValue": [preferences: GameDisplayPreferences];
  toggleSessionMute: [];
  openRules: [];
  installApp: [];
  returnToDecision: [];
  exit: [];
  setAutoPlay: [enabled: boolean];
  setContextHints: [enabled: boolean];
  resetContextHints: [];
  quickPhrase: [phraseId: string];
  setQuickPhraseMuted: [muted: boolean];
}>();

const gameToolsRef = ref<HTMLElement | null>(null);
const historyButtonRef = ref<HTMLButtonElement | null>(null);
const historyPanelRef = ref<HTMLElement | null>(null);
const historyOpen = ref(false);
const phraseOpen = ref(false);
const phrasePanelRef = ref<HTMLElement | null>(null);
const settingsButtonRef = ref<HTMLButtonElement | null>(null);
const settingsPanelRef = ref<HTMLElement | null>(null);
const settingsOpen = ref(false);
type SettingsPage = "home" | "appearance" | "layout" | "table" | "sound" | "assist";
const interactionButtonRef = ref<HTMLButtonElement | null>(null);
const settingsRoot = ref<SettingsPage>("home");
const settingsPage = ref<SettingsPage>("home");
const settingsPageTitle = computed(() => ({ home: "全部设置", appearance: "外观", layout: "布局", table: "纸牌", sound: "声音与提醒", assist: "辅助功能" }[settingsPage.value]));
const settingsCategories = computed(() => [
  { id: "appearance" as const, label: "外观", summary: skins.find(s => s.id === props.modelValue.skin)?.name ?? "皮肤" },
  { id: "layout" as const, label: "布局", summary: `${tableLayouts.find(l => l.id === props.modelValue.tableLayout)?.name ?? "布局"} · ${props.modelValue.seatDirection === "clockwise" ? "顺时针" : "逆时针"}` },
  { id: "table" as const, label: "纸牌", summary: `牌面样式 · ${props.modelValue.handLayout === "paged" ? "翻页" : "单行"}` },
  { id: "sound" as const, label: "声音与提醒", summary: props.modelValue.turnAlert === "off" ? "轮到我提醒已关闭" : "轮到我提醒已开启" },
  { id: "assist" as const, label: "辅助功能", summary: "颜色辅助、动态效果、屏幕常亮" },
]);
let settingsReturnCategory: SettingsPage = "home";
async function openSettingsPage(page: SettingsPage) {
  settingsPage.value = page;
  await nextTick();
  settingsPanelRef.value?.scrollTo(0, 0);
  settingsPanelRef.value?.focus();
  updateSettingsScrollState();
}
async function backSettings() {
  if (settingsPage.value === settingsRoot.value) { closeSettings(); return; }
  settingsReturnCategory = settingsPage.value;
  await openSettingsPage(settingsPage.value === "home" ? settingsRoot.value : "home");
  settingsPanelRef.value?.querySelector<HTMLElement>(`[data-testid="settings-category-${settingsReturnCategory}"]`)?.focus();
}
const settingsCanScrollForward = ref(false);
let settingsResizeObserver: ResizeObserver | null = null;
const confirmingAutoPlay = ref(false);
const autoPlayButtonRef = ref<HTMLButtonElement | null>(null);
let autoPlayFocusPending = false;
function restoreAutoPlayFocus(): void {
  if (!autoPlayFocusPending || props.autoPlayPending) return;
  autoPlayFocusPending = false;
  // An async reply must not take focus back after the player chose another control.
  if (document.activeElement === document.body || document.activeElement === document.documentElement) {
    autoPlayButtonRef.value?.focus();
  }
}
watch(() => props.autoPlayPending, () => void nextTick(restoreAutoPlayFocus), { flush: "post" });
const autoPlayDialogRef = ref<HTMLElement | null>(null);
const cancelAutoPlayButtonRef = ref<HTMLButtonElement | null>(null);
const confirmingExit = ref(false);
const exitButtonRef = ref<HTMLButtonElement | null>(null);
const exitDialogRef = ref<HTMLElement | null>(null);
const cancelExitButtonRef = ref<HTMLButtonElement | null>(null);
let exitReturnFocus: HTMLElement | null = null;
const cardModes: Array<{ value: CardDisplayMode; label: string; sample: string }> = [
  { value: "large", label: "大字", sample: "帅" },
  { value: "adaptive", label: "自适应", sample: "自" },
  { value: "long", label: "长牌", sample: "帥" },
];
const alertModes: Array<{ value: TurnAlertMode; label: string; icon: string }> = [
  { value: "sound-vibration", label: "响铃+震动", icon: "♪" },
  { value: "sound", label: "仅响铃", icon: "♫" },
  { value: "off", label: "关闭", icon: "—" },
];
const historyItems = computed(() =>
  props.actionLogs
    .filter((log) => Boolean(log.displayText))
    .slice(0, 16)
    .map((log) => {
      const player = props.players.find((candidate) => candidate.clientId === log.actorId);
      const identity = player?.isConfiguredBot
        ? "（机器人）"
        : player?.clientId === props.mySeatId
          ? player.isBot || player.isAutoPlay ? "（你·托管中）" : "（你）"
          : player?.isBot || player?.isAutoPlay ? "（托管中）" : "";
      return {
        id: log.id,
        at: log.at,
        actor: player ? `${player.name}${identity}` : log.actorId ? "一位玩家" : "系统",
        action: formattedHistoryAction(log),
      };
    }),
);
const historyButtonLabel = computed(() =>
  historyItems.value.length
    ? `最近操作，共${historyItems.value.length}条`
    : "最近操作，暂无记录",
);
const decisionTimeText = computed(() =>
  props.decisionUntimed
    ? "练习局不限时，设置期间牌局仍会继续"
    : props.collectiveDecisionClock
      ? `全局响应 · ${props.collectiveDecisionClock}，设置期间仍可响应`
      : `还剩 ${Math.max(0, Math.ceil(props.decisionSecondsLeft))} 秒，设置期间计时继续`,
);

function formattedHistoryAction(log: ParsedActionLog): string {
  const card = log.cardLabel;
  if (!card) {
    return log.displayText;
  }
  const withCard: Partial<Record<string, string>> = {
    DISCARD: `打出 ${card}`,
    PENG: `碰 ${card}`,
    CHI: `吃 ${card}`,
    KAI: `开 ${card}`,
    HU: `以 ${card} 胡牌`,
    ZHUA: `抓到 ${card}`,
    PASS: `把 ${card} 让给下家`,
    TIMEOUT_PASS: `超时，系统自动过（${card}）`,
    TIMEOUT_DISCARD: `超时，系统自动打出 ${card}`,
    FORCE_TAKE: `吃 ${card}`,
    DRAW_GENERAL: `摸取公共将 ${card}`,
    DEALER: `以 ${card} 定为庄家`,
    DEALER_PICK: `翻开定庄牌 ${card}`,
    DEALER_CARD: `定庄牌 ${card} 揭晓`,
  };
  return withCard[log.actionKey] ?? log.displayText;
}

async function toggleSettings(): Promise<void> {
  rulesOpeningPending = false;
  if (settingsOpen.value) {
    closeSettings();
    return;
  }
  dismissToolPanels();
  settingsRoot.value = "home";
  settingsPage.value = settingsRoot.value;
  settingsOpen.value = true;
  await nextTick();
  if (!settingsOpen.value) return;
  observeSettingsScroll();
  settingsPanelRef.value?.focus();
  document.addEventListener("pointerdown", handleSettingsOutsidePointer);
}

async function toggleHistory(): Promise<void> {
  rulesOpeningPending = false;
  if (historyOpen.value) {
    closeHistory();
    return;
  }
  dismissToolPanels();
  historyOpen.value = true;
  await nextTick();
  if (!historyOpen.value) return;
  historyPanelRef.value?.focus();
  document.addEventListener("pointerdown", handleSettingsOutsidePointer);
}

function closeOpenPopover(): void {
  if (phraseOpen.value) {
    closePhrases();
    return;
  }
  if (historyOpen.value) {
    closeHistory();
    return;
  }
  closeSettings();
}

function closePhrases(): void {
  rulesOpeningPending = false;
  if (!phraseOpen.value) return;
  removeSettingsOutsideListener();
  phraseOpen.value = false;
  void nextTick(() => interactionButtonRef.value?.focus());
}

async function togglePhrases(): Promise<void> {
  rulesOpeningPending = false;
  if (phraseOpen.value) {
    closePhrases();
    return;
  }
  dismissToolPanels();
  phraseOpen.value = true;
  await nextTick();
  if (!phraseOpen.value) return;
  phrasePanelRef.value?.focus();
  document.addEventListener("pointerdown", handleSettingsOutsidePointer);
}

function sendPhrase(phraseId: string): void {
  closePhrases();
  emit("quickPhrase", phraseId);
}

function closeHistory(restoreFocus = true): void {
  rulesOpeningPending = false;
  if (!historyOpen.value) {
    return;
  }
  removeSettingsOutsideListener();
  historyOpen.value = false;
  if (restoreFocus) {
    void nextTick(() => historyButtonRef.value?.focus());
  }
}

function closeSettings(restoreFocus = true): void {
  rulesOpeningPending = false;
  if (!settingsOpen.value) {
    return;
  }
  removeSettingsOutsideListener();
  stopObservingSettingsScroll();
  settingsOpen.value = false;
  if (restoreFocus) {
    void nextTick(() => settingsButtonRef.value?.focus());
  }
}

function handleSettingsOutsidePointer(event: PointerEvent): void {
  const target = event.target;
  if (!(target instanceof Node) || gameToolsRef.value?.contains(target)) {
    return;
  }
  // Consume the dismissing gesture so it cannot select or submit a card below.
  event.preventDefault();
  const consumeClick = (click: MouseEvent) => {
    click.preventDefault();
    click.stopImmediatePropagation();
    document.removeEventListener("click", consumeClick, true);
  };
  document.addEventListener("click", consumeClick, true);
  window.setTimeout(() => document.removeEventListener("click", consumeClick, true), 500);
  closeOpenPopover();
}

function removeSettingsOutsideListener(): void {
  document.removeEventListener("pointerdown", handleSettingsOutsidePointer);
}

function updateSettingsScrollState(): void {
  const panel = settingsPanelRef.value;
  settingsCanScrollForward.value = Boolean(
    panel && panel.scrollTop < panel.scrollHeight - panel.clientHeight - 2,
  );
}

function stopObservingSettingsScroll(): void {
  settingsResizeObserver?.disconnect();
  settingsResizeObserver = null;
  settingsCanScrollForward.value = false;
}

function observeSettingsScroll(): void {
  stopObservingSettingsScroll();
  const panel = settingsPanelRef.value;
  if (!panel) {
    return;
  }
  if (typeof ResizeObserver !== "undefined") {
    settingsResizeObserver = new ResizeObserver(updateSettingsScrollState);
    settingsResizeObserver.observe(panel);
  }
  updateSettingsScrollState();
}

function trapSettingsFocus(event: KeyboardEvent): void {
  trapPanelFocus(event, settingsPanelRef.value);
}

function trapHistoryFocus(event: KeyboardEvent): void {
  trapPanelFocus(event, historyPanelRef.value);
}

function trapPanelFocus(event: KeyboardEvent, panel: HTMLElement | null): void {
  if (!panel) {
    return;
  }
  const focusable = Array.from(
    panel.querySelectorAll<HTMLElement>(
      "button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])",
    ),
  ).filter((element) => !element.hasAttribute("hidden"));
  if (!focusable.length) {
    event.preventDefault();
    panel.focus();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function setCardMode(key: "ownCards" | "tableCards", mode: CardDisplayMode): void {
  emit("update:modelValue", { ...props.modelValue, [key]: mode });
}

function setSeatDirection(direction: SeatDirection): void {
  emit("update:modelValue", { ...props.modelValue, seatDirection: direction });
}

function setTurnAlert(turnAlert: TurnAlertMode): void {
  emit("update:modelValue", { ...props.modelValue, turnAlert });
}

function setSpokenTurnGuidance(spokenTurnGuidance: boolean): void {
  if (!props.spokenTurnGuidanceSupported) {
    return;
  }
  emit("update:modelValue", { ...props.modelValue, spokenTurnGuidance });
}

function setKeepScreenAwake(keepScreenAwake: boolean): void {
  if (!props.screenWakeLockSupported) {
    return;
  }
  emit("update:modelValue", { ...props.modelValue, keepScreenAwake });
}

function setReduceMotion(reduceMotion: boolean): void {
  emit("update:modelValue", { ...props.modelValue, reduceMotion });
}

const cardColorAssist = computed(() => props.modelValue.seniorMode || props.modelValue.showCardColorAssist);
const quickDiscardKey = computed<"seniorDoubleClickDiscard" | "doubleClickDiscard">(
  () => props.modelValue.seniorMode ? "seniorDoubleClickDiscard" : "doubleClickDiscard",
);

function setCardColorAssist(showCardColorAssist: boolean): void {
  emit("update:modelValue", { ...props.modelValue, showCardColorAssist });
}

function requestInstallApp(): void {
  closeSettings();
  emit("installApp");
}

let rulesOpeningPending = false;
// Every new destination closes all tools and cancels an older delayed rule entry.
function dismissToolPanels(): void {
  rulesOpeningPending = false;
  removeSettingsOutsideListener();
  stopObservingSettingsScroll();
  settingsOpen.value = false;
  historyOpen.value = false;
  phraseOpen.value = false;
}

function finishOpeningRules(): void {
  if (!rulesOpeningPending) return;
  rulesOpeningPending = false;
  emit("openRules");
}

function openRules(): void {
  const leavingPanel = settingsOpen.value || historyOpen.value || phraseOpen.value;
  dismissToolPanels();
  rulesOpeningPending = true;
  // A direct toolbar entry has no panel leave transition to wait for.
  if (!leavingPanel) finishOpeningRules();
}

function returnToDecision(): void {
  closeSettings(false);
  closeHistory(false);
  emit("returnToDecision");
}

async function requestAutoPlayChange(): Promise<void> {
  if (props.autoPlayPending) {
    return;
  }
  dismissToolPanels();
  if (props.autoPlay) {
    autoPlayFocusPending = true;
    emit("setAutoPlay", false);
    void nextTick(restoreAutoPlayFocus);
    return;
  }
  autoPlayFocusPending = false;
  confirmingAutoPlay.value = true;
  await nextTick();
  installConfirmationFocusGuard();
  cancelAutoPlayButtonRef.value?.focus();
}

async function cancelAutoPlay(): Promise<void> {
  confirmingAutoPlay.value = false;
  removeConfirmationFocusGuard();
  await nextTick();
  autoPlayButtonRef.value?.focus();
}

function confirmAutoPlay(): void {
  confirmingAutoPlay.value = false;
  removeConfirmationFocusGuard();
  autoPlayFocusPending = true;
  emit("setAutoPlay", true);
  void nextTick(restoreAutoPlayFocus);
}

function trapAutoPlayFocus(event: KeyboardEvent): void {
  trapPanelFocus(event, autoPlayDialogRef.value);
}

function keepConfirmationFocus(event: FocusEvent): void {
  const isExitConfirmation = confirmingExit.value;
  const dialog = isExitConfirmation ? exitDialogRef.value : autoPlayDialogRef.value;
  if (!dialog) {
    return;
  }
  const target = event.target;
  if (target instanceof Node && dialog.contains(target)) {
    return;
  }
  const safeChoice = isExitConfirmation
    ? cancelExitButtonRef.value
    : cancelAutoPlayButtonRef.value;
  (safeChoice ?? dialog).focus({ preventScroll: true });
}

function installConfirmationFocusGuard(): void {
  document.addEventListener("focusin", keepConfirmationFocus, true);
}

function removeConfirmationFocusGuard(): void {
  document.removeEventListener("focusin", keepConfirmationFocus, true);
}

async function requestExit(): Promise<void> {
  exitReturnFocus = document.activeElement instanceof HTMLElement
    ? document.activeElement
    : settingsButtonRef.value;
  dismissToolPanels();
  confirmingExit.value = true;
  await nextTick();
  installConfirmationFocusGuard();
  // “继续游戏” is intentionally first: an accidental Enter cannot confirm
  // the destructive action, and keyboard/switch users land on the safe choice.
  cancelExitButtonRef.value?.focus();
}

async function cancelExit(): Promise<void> {
  confirmingExit.value = false;
  removeConfirmationFocusGuard();
  await nextTick();
  const target = settingsButtonRef.value;
  target?.focus();
  exitReturnFocus = null;
}

function trapExitFocus(event: KeyboardEvent): void {
  const dialog = exitDialogRef.value;
  if (!dialog) {
    return;
  }
  const focusable = Array.from(
    dialog.querySelectorAll<HTMLElement>("button:not([disabled]), [href], [tabindex]:not([tabindex='-1'])"),
  );
  if (!focusable.length) {
    event.preventDefault();
    dialog.focus();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function confirmExit(): void {
  confirmingExit.value = false;
  removeConfirmationFocusGuard();
  exitReturnFocus = null;
  emit("exit");
}

function handleNavigationBack(): boolean {
  if (rulesOpeningPending) {
    rulesOpeningPending = false;
    return true;
  }
  if (confirmingExit.value) {
    void cancelExit();
    return true;
  }
  if (confirmingAutoPlay.value) {
    void cancelAutoPlay();
    return true;
  }
  if (settingsOpen.value) {
    closeSettings();
    return true;
  }
  if (historyOpen.value) {
    closeHistory();
    return true;
  }
  if (phraseOpen.value) {
    closePhrases();
    return true;
  }
  return false;
}

defineExpose({
  openTools: toggleSettings,
  handleNavigationBack,
  requestExit,
});

onBeforeUnmount(() => {
  removeSettingsOutsideListener();
  stopObservingSettingsScroll();
  removeConfirmationFocusGuard();
});
</script>

<style scoped>
.game-tools :deep(button) { font-family: inherit; }
.game-tools {
  position: relative;
  z-index: 2;
  margin-left: auto;
}

.tool-buttons {
  position: relative;
  z-index: 2;
  display: flex;
  justify-content: flex-end;
  gap: clamp(0.3rem, calc(var(--effective-vh, 1vh) * 0.8), 0.5rem);
}

.tool-button {
  min-width: clamp(4.25rem, calc(var(--effective-vw, 1vw) * 9), 5.25rem);
  height: 2.55rem;
  padding: 0.35rem 0.62rem;
  border-radius: 0.72rem;
  border: 1px solid rgba(var(--ui-muted-rgb, 148, 163, 184), 0.38);
  background: rgba(var(--ui-panel-rgb, 15, 23, 42), 0.84);
  color: var(--ui-text, #e2e8f0);
  box-shadow: 0 5px 16px rgba(var(--ui-page-rgb, 2, 6, 23), 0.34);
  backdrop-filter: blur(10px);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.35rem;
  font-weight: 750;
  font-size: max(0.875rem, 14px);
}

.tool-button:hover,
.tool-button[aria-expanded="true"] {
  border-color: rgba(var(--ui-accent-rgb, 56, 189, 248), 0.82);
  color: var(--ui-accent-text, #bae6fd);
}

.tool-button.exit:hover {
  border-color: rgba(248, 113, 113, 0.82);
  color: var(--ui-text, #fecaca);
}

.tool-button.auto-play.active {
  border-color: #fbbf24;
  background: var(--ui-raised, #713f12);
  color: var(--ui-gold-text, #fef3c7);
  box-shadow: 0 0 0 2px rgba(251, 191, 36, 0.22), 0 5px 16px rgba(var(--ui-page-rgb, 2, 6, 23), 0.34);
}

.tool-button.auto-play:disabled {
  opacity: 0.72;
}

.tool-button svg {
  width: 1.1rem;
  height: 1.1rem;
  flex: 0 0 auto;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.settings-panel,
.history-panel,
.phrase-panel {
  position: absolute;
  top: calc(100% + 0.42rem);
  right: 0;
  width: min(18rem, calc(var(--effective-viewport-width, 100vw) - 1rem));
  max-height: calc(var(--effective-viewport-height, 100vh) - var(--game-header-height, 3rem) - 0.8rem);
  overflow: auto;
  padding: 0.8rem;
  border-radius: 1rem;
  border: 1px solid rgba(var(--ui-border-rgb, 71, 85, 105), 0.9);
  background: var(--ui-page, #080f1d);
  color: var(--ui-text, #e2e8f0);
  box-shadow: 0 16px 36px rgba(var(--ui-page-rgb, 2, 6, 23), 0.48);
  backdrop-filter: blur(14px);
  z-index: 1;
}

.phrase-panel {
  padding: 0.45rem;
  display: grid;
  gap: 0.35rem;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.phrase-busy {
  margin: 0;
  padding: 0.25rem 0.4rem;
  color: var(--ui-accent-text, #bae6fd);
  font-size: max(0.8125rem, 13px);
  text-align: center;
}

.phrase-panel button {
  min-height: 2.25rem;
  border: 0;
  border-radius: 0.55rem;
  background: rgba(var(--ui-raised-rgb, 30, 41, 59), 0.9);
  color: var(--ui-text, #f8fafc);
  text-align: left;
  padding: 0.35rem 0.65rem;
}

.phrase-label,
.phrase-gloss {
  display: block;
  line-height: 1.3;
}

.phrase-gloss {
  margin-top: 0.14rem;
  color: var(--ui-muted, #cbd5e1);
  font-size: max(0.8125rem, 13px);
  font-weight: 600;
}

.phrase-busy,
.phrase-panel .phrase-close,
.phrase-panel .phrase-mute {
  grid-column: 1 / -1;
}

.phrase-panel .phrase-mute {
  color: var(--ui-accent-text, #bae6fd);
  text-align: center;
}

.tools-popover-backdrop {
  position: fixed;
  inset: var(--game-header-height, 3rem) 0 0;
  z-index: 0;
  background: rgba(var(--ui-page-rgb, 2, 6, 23), 0.16);
}

.history-panel {
  width: min(22rem, calc(var(--effective-viewport-width, 100vw) - 1rem));
  padding: 0.8rem;
}

.settings-panel header,
.history-panel header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.7rem;
}

.settings-panel header div,
.history-panel header div,
.preference-copy {
  display: grid;
  gap: 0.12rem;
  text-align: left;
}

.settings-panel small,
.history-panel small {
  color: var(--ui-muted, #94a3b8);
  font-size: max(0.78rem, 13px);
}

.settings-panel header strong,
.history-panel header strong {
  font-size: max(1rem, 16px);
}

.settings-panel header button,
.history-panel header button {
  width: 2.75rem;
  height: 2.75rem;
  min-width: 42px;
  min-height: 42px;
  border: 0;
  border-radius: 50%;
  background: rgba(var(--ui-raised-rgb, 30, 41, 59), 0.78);
  color: var(--ui-muted, #cbd5e1);
  font-size: 1.25rem;
}

.settings-panel header .settings-back { width: auto; height: auto; min-height: 36px; padding: .35rem .65rem; border-radius: .5rem; font-size: 14px; white-space: nowrap; }

.decision-reminder {
  position: sticky;
  top: -0.8rem;
  z-index: 3;
  margin: 0.55rem -0.35rem 0;
  padding: 0.55rem 0.65rem;
  border: 1px solid rgba(251, 191, 36, 0.62);
  border-radius: 0.75rem;
  background: var(--ui-raised, #30220b);
  box-shadow: 0 5px 14px rgba(var(--ui-page-rgb, 2, 6, 23), 0.28);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.55rem;
}

.decision-reminder > span {
  min-width: 0;
  display: grid;
  gap: 0.08rem;
  text-align: left;
}

.decision-reminder strong {
  color: var(--ui-gold-text, #fef3c7);
  font-size: max(0.9rem, 15px);
}

.decision-reminder small {
  color: var(--ui-gold-text, #fde68a);
  line-height: 1.3;
}

.decision-reminder button {
  flex: 0 0 auto;
  min-height: 2.35rem;
  padding: 0.35rem 0.62rem;
  border: 1px solid #fbbf24;
  border-radius: 0.65rem;
  background: var(--ui-raised, #b45309);
  color: var(--ui-text, #fff7ed);
  font-size: max(0.86rem, 14px);
  font-weight: 850;
}

.settings-scroll-hint {
  position: sticky;
  bottom: -0.8rem;
  z-index: 2;
  min-height: 2.25rem;
  margin: 0.55rem -0.8rem -0.8rem;
  padding: 0.75rem 0.5rem 0.35rem;
  display: grid;
  place-items: center;
  background: linear-gradient(180deg, rgba(var(--ui-panel-rgb, 8, 15, 29), 0), var(--ui-page, #080f1d) 38%);
  color: var(--ui-gold-text, #fde68a);
  font-size: max(0.78rem, 13px);
  font-weight: 850;
  line-height: 1.15;
  pointer-events: none;
  transition: opacity 120ms ease;
}

.settings-scroll-hint.hidden {
  opacity: 0;
}

.history-description {
  margin: 0.45rem 0 0;
  color: var(--ui-muted, #cbd5e1);
  font-size: max(0.8rem, 14px);
  line-height: 1.45;
}

.history-list {
  margin: 0.65rem 0 0;
  padding: 0;
  list-style: none;
  display: grid;
  gap: 0.38rem;
}

.history-list li {
  min-height: 2.7rem;
  padding: 0.45rem 0.55rem;
  border: 1px solid rgba(var(--ui-border-rgb, 71, 85, 105), 0.72);
  border-radius: 0.72rem;
  background: var(--ui-raised, #111b2d);
  display: grid;
  grid-template-columns: 4.9rem minmax(0, 1fr);
  align-items: center;
  gap: 0.55rem;
  text-align: left;
}

.history-list time {
  color: var(--ui-accent-text, #93c5fd);
  font-variant-numeric: tabular-nums;
  font-size: max(0.76rem, 13px);
}

.history-list p {
  min-width: 0;
  margin: 0;
  display: grid;
  grid-template-columns: minmax(0, auto) minmax(0, 1fr);
  gap: 0.4rem;
  align-items: baseline;
  font-size: max(0.88rem, 14px);
  line-height: 1.35;
}

.history-list p strong {
  overflow: hidden;
  color: var(--ui-gold-text, #fde68a);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.history-list p span {
  color: var(--ui-text, #f8fafc);
}

.history-empty {
  margin-top: 0.65rem;
  min-height: 5.2rem;
  padding: 0.7rem;
  border: 1px dashed rgba(100, 116, 139, 0.75);
  border-radius: 0.8rem;
  background: var(--ui-panel, #111827);
  color: var(--ui-muted, #cbd5e1);
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 0.65rem;
  text-align: left;
}

.history-empty > span {
  color: var(--ui-gold-text, #fbbf24);
  font-size: 1.65rem;
}

.history-empty p {
  margin: 0;
  display: grid;
  gap: 0.18rem;
}

.history-empty small {
  line-height: 1.4;
}

.preference-group {
  display: grid;
  gap: 0.35rem;
  margin-top: 0.65rem;
}

.preference-copy {
  grid-template-columns: auto minmax(0, 1fr);
  align-items: baseline;
  gap: 0.55rem;
}

.preference-copy strong {
  font-size: max(0.92rem, 15px);
}

.mode-options {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.35rem;
}

.alert-options {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.35rem;
}

.mode-options button,
.direction-options button,
.alert-options button,
.setting-switch,
.rules-entry {
  width: 100%;
  min-height: 2.75rem;
  border-radius: 0.75rem;
  border: 1px solid rgba(var(--ui-border-rgb, 71, 85, 105), 0.78);
  background: rgba(var(--ui-panel-rgb, 15, 23, 42), 0.76);
  color: var(--ui-text, #e2e8f0);
}

.setting-switch {
  margin-top: 0.65rem;
  padding: 0.5rem 0.6rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.6rem;
  text-align: left;
}

.unavailable-setting {
  border-color: rgba(100, 116, 139, 0.46);
  background: rgba(var(--ui-panel-rgb, 15, 23, 42), 0.55);
  color: var(--ui-muted, #94a3b8);
  cursor: default;
}

.setting-switch > span:first-child {
  min-width: 0;
  display: grid;
  gap: 0.08rem;
}

.setting-switch strong {
  font-size: max(0.88rem, 14px);
}

.switch-state {
  flex: 0 0 auto;
  min-width: 3.1rem;
  padding: 0.3rem 0.45rem;
  border-radius: 999px;
  background: var(--ui-raised, #334155);
  color: var(--ui-muted, #cbd5e1);
  text-align: center;
  font-size: max(0.78rem, 13px);
  font-weight: 800;
}

.switch-state.active {
  background: var(--ui-raised, #047857);
  color: var(--ui-text, #ecfdf5);
}

.install-app-setting {
  border-color: rgba(251, 191, 36, 0.66);
  background: rgba(var(--ui-panel-rgb, 120, 53, 15), 0.26);
}

.install-app-setting .install-state {
  background: var(--ui-raised, #92400e);
  color: var(--ui-gold-text, #fef3c7);
}

.alert-options button {
  min-width: 0;
  padding: 0.38rem 0.2rem;
  display: grid;
  place-items: center;
  gap: 0.08rem;
  font-size: max(0.82rem, 14px);
  font-weight: 750;
}

.alert-options button > span:first-child {
  color: var(--ui-gold-text, #fbbf24);
  font-size: 1rem;
  line-height: 1;
}

.alert-options button.active {
  border-color: rgba(var(--ui-accent-rgb, 56, 189, 248), 0.88);
  background: rgba(var(--ui-panel-rgb, 8, 47, 73), 0.78);
}

.mode-options button {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.24rem;
  padding: 0.35rem 0.2rem;
  font-size: max(0.82rem, 14px);
  font-weight: 750;
}

.mode-options button.active {
  border-color: rgba(var(--ui-accent-rgb, 56, 189, 248), 0.88);
  background: rgba(var(--ui-panel-rgb, 8, 47, 73), 0.78);
  box-shadow: 0 0 0 1px rgba(var(--ui-accent-rgb, 56, 189, 248), 0.2) inset;
}

.direction-options {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.35rem;
}

.direction-options button {
  min-height: 2.85rem;
  padding: 0.3rem 0.45rem;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 0.42rem;
  font-size: max(0.82rem, 14px);
  text-align: left;
}

.direction-options button > span:first-child {
  color: var(--ui-gold-text, #fbbf24);
  font-size: 1.3rem;
  line-height: 1;
}

.direction-options button > span:last-child {
  display: grid;
  gap: 0.05rem;
}

.direction-options button > span:last-child small {
  font-size: max(0.78rem, 13px);
}

.direction-options button.active {
  border-color: rgba(var(--ui-accent-rgb, 56, 189, 248), 0.88);
  background: rgba(var(--ui-panel-rgb, 8, 47, 73), 0.78);
}

.mode-sample {
  width: 1.75rem;
  height: 1.75rem;
  display: inline-grid;
  place-items: center;
  border-radius: 0.48rem;
  font-weight: 900;
}

.mode-sample.large {
  background: #facc15;
  color: #422006;
}

.mode-sample.long {
  width: 1.05rem;
  justify-self: center;
  border: 2px solid #b91c1c;
  background: #fff7ed;
  color: #991b1b;
}

.mode-sample.adaptive {
  background: linear-gradient(135deg, #facc15 0 48%, #fff7ed 48% 100%);
  color: var(--ui-ink, #172033);
  border: 1px solid rgba(var(--ui-muted-rgb, 148, 163, 184), 0.65);
}

.rules-entry {
  margin-top: 0.62rem;
  padding: 0.45rem 0.65rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: max(0.88rem, 14px);
  font-weight: 700;
}

.popover-enter-active,
.popover-leave-active {
  transition: opacity 0.16s ease, transform 0.16s ease;
}

.popover-enter-from,
.popover-leave-to {
  opacity: 0;
  transform: translateY(-0.3rem) scale(0.97);
}

.exit-confirm-mask {
  position: fixed;
  inset: 0;
  z-index: 120;
  display: grid;
  place-items: center;
  padding: 0.7rem;
  background: rgba(var(--ui-page-rgb, 2, 6, 23), 0.72);
}

.exit-confirm {
  width: min(22rem, calc(100% - 1.4rem));
  max-height: calc(100% - 1.4rem);
  overflow: auto;
  padding: 1.1rem;
  border-radius: 1.15rem;
  border: 1px solid rgba(var(--ui-muted-rgb, 148, 163, 184), 0.46);
  background: linear-gradient(160deg, var(--ui-panel, #111827), var(--ui-page, #020617));
  color: var(--ui-text, #f8fafc);
  text-align: center;
  box-shadow: 0 20px 48px rgba(var(--ui-page-rgb, 2, 6, 23), 0.58);
}

.exit-symbol {
  width: 2.8rem;
  height: 2.8rem;
  margin: 0 auto 0.55rem;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: rgba(var(--ui-panel-rgb, 127, 29, 29), 0.48);
  color: var(--ui-text, #fecaca);
  font-size: 1.45rem;
}

.exit-confirm h2,
.exit-confirm p {
  margin: 0;
}

.exit-confirm h2 {
  font-size: max(1.25rem, 20px);
}

.exit-confirm p {
  margin-top: 0.45rem;
  color: var(--ui-muted, #cbd5e1);
  font-size: max(0.95rem, 16px);
  line-height: 1.55;
}

.exit-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.55rem;
  margin-top: 0.9rem;
}

.exit-actions button {
  min-height: 2.65rem;
  border-radius: 0.72rem;
  border: 1px solid #475569;
  background: var(--ui-raised, #1e293b);
  color: var(--ui-text, #f8fafc);
  font-size: max(0.95rem, 16px);
  font-weight: 750;
}

.exit-actions button.danger {
  border-color: #dc2626;
  background: var(--ui-raised, #b91c1c);
}

.auto-play-symbol {
  background: rgba(var(--ui-panel-rgb, 120, 53, 15), 0.58);
  color: var(--ui-gold-text, #fde68a);
  font-weight: 900;
}

.exit-actions button.auto-play-accept {
  border-color: #d97706;
  background: var(--ui-raised, #a16207);
}

@media (max-width: 960px), (max-height: 500px) {
  .settings-panel,
  .history-panel {
    width: min(16rem, calc(var(--effective-viewport-width, 100vw) - 0.5rem));
    padding: 0.6rem;
  }

  .tool-button {
    min-width: max(2.75rem, 44px);
    height: max(2.25rem, 36px);
    padding-inline: 0.28rem;
    gap: 0.2rem;
  }

  .history-list li {
    min-height: 2.55rem;
    grid-template-columns: 4.4rem minmax(0, 1fr);
    gap: 0.4rem;
  }

  .history-list p {
    display: block;
    font-size: max(0.82rem, 14px);
  }

  .history-list p strong {
    margin-right: 0.35rem;
  }

  .mode-options button {
    min-height: 3.15rem;
  }

  .mode-sample {
    width: 1.7rem;
    height: 1.7rem;
  }

  .exit-confirm {
    padding: 0.8rem;
  }
}

.settings-categories { display: grid; gap: .6rem; padding-block: .8rem; }
.settings-categories button { display: grid; grid-template-columns: 1fr auto; gap: .3rem; text-align: left; padding: .8rem; border-radius: .65rem; border: 1px solid var(--ui-border, #475569); background: var(--ui-panel, #0f172a); color: var(--ui-text, #f8fafc); }
.settings-categories small { grid-column: 1; color: var(--ui-muted, #cbd5e1); font-size: 13px; }
.settings-categories button > span { grid-column: 2; grid-row: 1 / 3; align-self: center; }
.settings-panel > header { position: sticky; top: -.8rem; z-index: 3; padding-block: .4rem; background: var(--ui-page, #080f1d); }
.settings-panel > header > div { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem; }

</style>
