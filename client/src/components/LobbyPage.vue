<template>
  <section
    class="lobby"
    :aria-busy="startPending"
    :class="{
      'friend-waiting-room': roomMode === 'friends' && Boolean(roomId),
      'match-waiting-room': roomMode === 'match' && Boolean(roomId),
      'mode-selection': modes.length > 0,
    }"
  >
    <div class="lobby-head">
      <div>
        <p class="lobby-kicker">{{ kicker }}</p>
        <h2 ref="lobbyTitleRef" tabindex="-1">{{ title }}</h2>
        <p v-if="!showFriendSeatInstruction" class="lobby-rule-tip">{{ subtitle }}</p>
      </div>
      <div class="lobby-head-actions">
        <button
          v-if="modes.length && guestProfileSummary"
          ref="guestProfileButtonRef"
          class="guest-profile-summary"
          data-testid="guest-profile-summary"
          type="button"
          aria-haspopup="dialog"
          :aria-expanded="guestProfileOpen"
          aria-label="查看我的战绩"
          @click="openGuestProfile"
        >
          <span class="guest-profile-summary-copy" aria-live="polite">
            <strong>我的战绩</strong>
            <span>{{ guestProfileSummary }}</span>
          </span>
          <span class="guest-profile-summary-view" aria-hidden="true">查看</span>
        </button>
        <button
          v-if="roomId"
          class="ghost head-action"
          type="button"
          data-testid="lobby-rules"
          @click="requestRules"
        >查看规则</button>
        <button
          v-if="(roomMode === 'friends' || roomMode === 'match') && roomId"
          ref="leaveButtonRef"
          class="ghost head-action leave-room"
          type="button"
          data-testid="leave-waiting-room"
          @click="requestLeaveRoom"
        >
          {{ roomMode === "match" ? "退出配桌" : "离开房间" }}
        </button>
        <button
          v-if="roomMode === 'friends' && roomId && isHost"
          ref="dissolveButtonRef"
          class="danger head-action dissolve-room"
          type="button"
          data-testid="dissolve-room"
          @click="requestDissolveRoom"
        >
          解散房间
        </button>
      </div>
    </div>

    <div class="lobby-scroll" data-testid="lobby-scroll">
      <div v-if="modes.length" class="mode-grid">
        <article class="mode-card practice-card">
          <div class="mode-head"><strong>自己练习</strong><span>从容入门</span></div>
          <div class="mode-tiles" aria-hidden="true">
            <CardComp v-for="card in meldExamples.jmp" :key="card.id" :card="card" preview mode="long" size="sm" />
          </div>
          <p>第一次玩可以从认牌学起，会麻将可以直接学四色牌的不同玩法。</p>
          <small class="offline-readiness" :data-state="offlineReadinessState" data-testid="offline-readiness" role="status" aria-live="polite">{{ offlineReadinessLabel }}</small>
          <div class="practice-actions">
            <button ref="tutorialEntryRef" type="button" data-testid="tutorial-entry" aria-haspopup="dialog"
              :aria-expanded="tutorialEntryOpen" :disabled="startPending" @click="tutorialEntryOpen = true">跟着教学玩</button>
            <button type="button" data-testid="mode-practice_bots" :disabled="startPending" @click="$emit('select-mode', 'practice_bots')">{{ hasSavedPractice ? "继续上次练习" : "直接练一局" }}</button>
          </div>
        </article>
        <button
          v-for="mode in modes.filter(item => item.id !== 'practice_bots')"
          :key="mode.id"
          :data-testid="`mode-${mode.id}`"
          class="mode-card"
          :class="{ active: selectedMode === mode.id, disabled: !mode.enabled || startPending }"
          :disabled="!mode.enabled || startPending"
          :aria-label="`${mode.name}，${mode.description}`"
          @click="$emit('select-mode', mode.id)"
        >
          <div class="mode-head">
            <strong>{{ mode.name }}</strong>
            <span>{{ startPending && selectedMode === mode.id ? "正在进入…" : mode.badge }}</span>
          </div>
          <div class="mode-tiles" aria-hidden="true">
            <CardComp v-for="card in mode.id === 'quick_match' ? meldExamples.zu3 : meldExamples.jsx"
              :key="card.id" :card="card" preview mode="long" size="sm" />
          </div>
          <p>{{ mode.description }}</p>
          <span class="mode-enter">{{ mode.id === "friends" ? "创建好友房" : mode.id === "quick_match" ? "开始配桌" : "直接练一局" }} <span aria-hidden="true">↗</span></span>
        </button>
      </div>

      <div v-if="modes.length" class="practice-options">
        <label for="practice-strength">{{ hasSavedPractice ? "下局练习电脑难度" : "练习电脑难度" }}</label>
        <select id="practice-strength" :value="practiceStrength" :disabled="startPending"
          @change="emit('practice-strength', Number(($event.currentTarget as HTMLSelectElement).value) as PracticeStrength)">
          <option v-for="level in botLevels" :key="level.id" :value="level.strength">{{ level.label }}</option>
        </select>
        <button v-if="hasSavedPractice" type="button" class="ghost" data-testid="restart-practice"
          :disabled="startPending" @click="emit('restart-practice')">放弃本局，重新发牌</button>
      </div>
      <button v-if="modes.length" ref="joinRoomButtonRef" type="button" class="ghost join-room-entry"
        data-testid="join-friend-room" aria-haspopup="dialog" :aria-expanded="joinRoomOpen"
        :disabled="startPending" @click="openJoinRoom">输入房号加入好友房</button>
      <slot v-if="modes.length" name="recommendation" />
      <div v-if="modes.length" class="mode-share-card">
        <div>
          <strong>把四色牌推荐给朋友</strong>
        </div>
        <button
          class="ghost invite-button"
          type="button"
          data-testid="share-game"
          :disabled="invitePending !== null"
          @click="$emit('share-game')"
        >{{ invitePending === "share" ? "正在打开…" : "分享四色牌" }}</button>
      </div>

      <button v-if="modes.length" ref="feedbackButton" class="ghost feedback-link" type="button"
        data-testid="open-player-feedback" aria-haspopup="dialog" :aria-expanded="feedbackOpen"
        @click="feedbackOpen = true">反馈体验</button>

      <div v-if="roomMode === 'friends' && roomId" class="invite-card">
        <div>
          <strong>好友房 {{ roomId }}</strong>
          <p>不用注册，打开链接即可选座；首次取个昵称，不满四人可电脑补位。</p>
        </div>
        <div class="invite-actions">
          <button
            v-if="canShareInvite"
            class="primary invite-button"
            type="button"
            data-testid="share-invite"
            :disabled="invitePending !== null"
            @click="$emit('share-invite')"
          >
            {{ invitePending === "share" ? "正在打开…" : "邀请牌友" }}
          </button>
          <button
            :class="['invite-button', canShareInvite ? 'ghost' : 'primary']"
            type="button"
            data-testid="copy-invite"
            :disabled="invitePending !== null"
            @click="$emit('copy-invite')"
          >
            {{ invitePending === "copy" ? "正在复制…" : "复制邀请链接" }}
          </button>

          <button
            class="ghost invite-button show-qr-button"
            type="button"
            data-testid="show-invite-qr"
            :disabled="invitePending !== null"
            @click="$emit('show-invite-qr')"
          >
            出示二维码
          </button>
        </div>
      </div>

      <section
        v-if="roomMode === 'match' && roomId"
        class="match-status-card"
        data-testid="match-status"
      >
        <div>
          <strong
            role="status"
            aria-live="polite"
            aria-atomic="true"
            data-testid="match-human-count"
          >真人 {{ matchHumanCount }} / 4</strong>
          <span>等牌友，空位由电脑补齐</span>
        </div>
        <b
          role="timer"
          :aria-label="matchCountdownText"
          data-testid="match-countdown"
        >
          {{ matchCountdownText }}
        </b>
      </section>

      <p v-if="showFriendSeatInstruction && !ownRequest" class="friend-seat-instruction" role="status"
        data-testid="friend-seat-instruction">{{ seatInstruction }}</p>
      <section v-if="roomMode === 'friends' && isHost && seatInbox?.waiting" class="waiting-seats" data-testid="waiting-guests">
        <strong role="status">有 {{ seatInbox.waiting }} 位牌友在等座</strong>
        <div v-for="request in seatInbox.requests" :key="request.id">
          <span>{{ request.name }} 申请替换 {{ seatNames[request.seatIndex] }} 的电脑</span>
          <button class="primary" type="button" data-testid="approve-seat"
            @click="reviewSeat('approve', request.id)">同意入座</button>
          <button class="ghost" type="button" data-testid="decline-seat"
            @click="reviewSeat('decline', request.id)">婉拒</button>
        </div>
      </section>
      <div v-if="ownRequest" class="waiting-seats">
        <span role="status">已申请 {{ seatNames[ownRequest.seatIndex] }}，等待房主同意。</span>
        <button class="ghost" type="button" data-testid="cancel-seat-request"
          @click="ownRequest && emit('friend-seat', { action: 'cancel', id: ownRequest.id })">取消申请</button>
      </div>
      <div v-if="roomId" class="seat-grid" data-testid="seat-grid">
        <article
          v-for="slot in seatSlots"
          :key="slot.seatIndex"
          class="seat-card"
          :class="{ empty: !slot.player, mine: slot.player?.clientId === mySeatId }"
          :data-testid="`seat-${slot.seatIndex}`"
        >
          <div class="seat-head">
            <strong>{{ seatNames[slot.seatIndex] }}</strong>
            <span v-if="roomMode !== 'match' && slot.player?.clientId === hostPlayerId">
              {{ slot.player?.clientId === mySeatId ? "房主 · 你" : "房主" }}
            </span>
            <span v-else-if="slot.player?.clientId === mySeatId">你</span>
          </div>

          <template v-if="slot.player">
            <p class="player-name">{{ slot.player.name }}</p>
            <small v-if="slot.player.isConfiguredBot">机器人 · {{ botLevelForStrength(slot.player.botStrength).label }}</small>
            <small v-else class="human-seat-status">
              {{ slot.player.connected ? "真人在线" : "真人离线（座位暂留）" }}
              <strong
                v-if="roomMode === 'friends' && slot.player.clientId !== hostPlayerId"
                class="ready-state"
                :class="{ ready: slot.player.lobbyReady }"
                :data-testid="`seat-ready-${slot.seatIndex}`"
              >{{ slot.player.lobbyReady ? "已准备" : "未准备" }}</strong>
            </small>

            <button v-if="showFriendSeatInstruction && !emptySeatCount && seatInbox && !ownRequest
                && slot.player.isConfiguredBot && slot.player.occupancyId"
              class="ghost request-seat" type="button" :data-testid="`request-seat-${slot.seatIndex}`"
              :aria-label="`申请入座 ${seatNames[slot.seatIndex]}`"
              @click="requestBotSeat(slot.seatIndex, slot.player?.occupancyId)"
            >申请入座</button>
            <details v-if="roomMode === 'friends' && slot.player.isConfiguredBot && isHost" class="bot-settings">
              <summary :data-testid="`bot-settings-${slot.seatIndex}`">电脑设置</summary>
              <div
                class="bot-level-group"
                role="group"
                :aria-label="`${slot.player.name}的机器人难度`"
                :data-testid="`bot-levels-${slot.seatIndex}`"
              >
                <span>选择难度</span>
                <div class="bot-level-options">
                  <button
                    v-for="level in botLevels"
                    :key="level.id"
                    type="button"
                    class="bot-level-button"
                    :class="{ active: botLevelForStrength(slot.player.botStrength).id === level.id }"
                    :aria-pressed="botLevelForStrength(slot.player.botStrength).id === level.id"
                    :aria-label="`将${slot.player.name}设为${level.label}难度`"
                    :data-testid="`bot-level-${slot.seatIndex}-${level.id}`"
                    @click="$emit('update-bot', slot.seatIndex, level.strength)"
                  >
                    {{ level.label }}
                  </button>
                </div>
              </div>
              <button class="danger mini" type="button" @click="emit('remove-seat', slot.seatIndex, slot.player.occupancyId)">移除机器人</button>
            </details>
            <button
              v-else-if="roomMode === 'friends' && isHost && slot.player.clientId !== hostPlayerId"
              class="danger mini"
              type="button"
              :disabled="!slot.player.occupancyId"
              @click="requestRemovePlayer(slot.player, $event)"
            >
              移出玩家
            </button>
          </template>

          <template v-else>
            <p class="empty-label">等待入座</p>
            <div v-if="roomMode === 'friends'" class="seat-actions">
              <button
                class="ghost mini"
                type="button"
                :data-testid="`claim-seat-${slot.seatIndex}`"
                :disabled="seatClaimPending !== null"
                @click="$emit('claim-seat', slot.seatIndex)"
              >
                {{ seatClaimPending === slot.seatIndex
                  ? (mySeatId ? "正在换座…" : "正在入座…")
                  : (mySeatId ? "换到这里" : "选择此座") }}
              </button>
              <button
                v-if="isHost"
                class="ghost mini"
                type="button"
                :data-testid="`add-bot-${slot.seatIndex}`"
                @click="$emit('add-bot', slot.seatIndex)"
              >
                添加机器人
              </button>
            </div>
          </template>
        </article>
      </div>
      <p
        v-if="seatClaimPending !== null"
        class="seat-claim-status"
        data-testid="seat-claim-status"
        role="status"
        aria-live="polite"
      >正在确认 {{ seatNames[seatClaimPending] }}，请稍候</p>

      <details v-if="roomMode === 'friends' && roomId" class="friend-table-settings" :open="completedRounds > 0" data-testid="friend-table-settings">
        <summary data-testid="friend-table-settings-toggle">计分设置 · {{ currentScoringOption.label }}</summary>
      <section v-if="roomMode === 'friends' && roomId" class="scoring-card" data-testid="scoring-mode-card">
        <div class="scoring-copy">
          <strong>计分方式</strong>
          <p v-if="completedRounds > 0">本桌已完成 {{ completedRounds }} 局，计分方式已锁定到解散。</p>
          <p v-else>{{ isHost ? "开局前选择；开始后整桌保持不变。" : "由房主在开局前选择。" }}</p>
        </div>
        <div
          v-if="isHost && completedRounds === 0"
          class="scoring-options"
          role="radiogroup"
          aria-label="好友房计分方式"
        >
          <button
            v-for="option in scoringOptions"
            :key="option.mode"
            type="button"
            role="radio"
            :data-testid="`scoring-mode-${option.mode}`"
            :aria-checked="scoringMode === option.mode"
            :class="{ active: scoringMode === option.mode }"
            @click="$emit('set-scoring-mode', option.mode)"
          >
            <strong>{{ option.label }}</strong>
            <small>{{ option.hint }}</small>
          </button>
        </div>
        <div
          v-else
          class="scoring-mode-summary"
          data-testid="scoring-mode-summary"
          role="status"
          :aria-label="`当前计分方式：${currentScoringOption.label}`"
        >
          <strong>{{ currentScoringOption.label }}</strong>
          <small>{{ currentScoringOption.hint }}</small>
          <span>{{ completedRounds > 0 ? "本桌已锁定" : "由房主设置" }}</span>
        </div>
        <ol
          v-if="scoringMode === 'cumulative' && completedRounds > 0"
          class="cumulative-board"
          data-testid="cumulative-scoreboard"
          aria-label="本桌累计积分"
        >
          <li v-for="player in cumulativeRanking" :key="`score-${player.clientId}`">
            <span>{{ player.name }}<small v-if="player.clientId === mySeatId">（你）</small></span>
            <strong
              :class="{ positive: player.cumulativeScore > 0, negative: player.cumulativeScore < 0 }"
              :data-testid="`cumulative-score-${player.clientId}`"
            >
              {{ signedScore(player.cumulativeScore) }}分
            </strong>
          </li>
        </ol>
      </section>
      </details>

      <slot v-if="!modes.length" name="recommendation" />
      <p v-if="joinError" class="error" role="alert">{{ joinError }}</p>
    </div>

    <div v-if="!modes.length && !showFriendSeatInstruction" class="lobby-actions">
      <div class="lobby-primary-actions">
        <button
          v-if="showFillBots"
          key="fill-bots"
          class="ghost fill-bots"
          type="button"
          data-testid="fill-bots"
          :disabled="fillRequested"
          @click="requestFillBots"
        >
          {{ fillRequested ? "正在补齐…" : `补齐 ${emptySeatCount} 位电脑` }}
        </button>
        <button
          v-if="showReadyAction"
          key="ready-toggle"
          class="primary ready-toggle"
          :class="{ active: myLobbyReady }"
          type="button"
          data-testid="lobby-ready"
          :disabled="readyPending !== null"
          :aria-pressed="myLobbyReady"
          @click="$emit('set-lobby-ready', !myLobbyReady)"
        >
          {{ readyPending === true
            ? "正在准备…"
            : readyPending === false
            ? "正在取消准备…"
            : myLobbyReady
            ? "取消准备"
            : "我准备好了" }}
        </button>
        <button
          v-else-if="showStartAction"
          key="start-game"
          ref="startButtonRef"
          class="primary"
          type="button"
          data-testid="lobby-start"
          :disabled="!canStart || startPending"
          @click="askToStart"
        >
          {{ seatInbox?.waiting && isHost && roomMode === "friends" ? `开始（${seatInbox.waiting} 人等座）` : startLabel }}
        </button>
      </div>
      <span v-if="startHint" class="start-hint" role="status" aria-live="polite">{{ startHint }}</span>
    </div>

    <TableDialog v-if="confirmingStart !== null" id="waiting-start-dialog" title="还有牌友在等座" alert
      @close="confirmingStart = null">
      <p>现在开局，{{ seatInbox?.waiting }} 位未入座的牌友将离开房间，本局无法加入。</p>
      <div class="waiting-seats">
        <button class="primary" type="button" @click="confirmingStart = null">返回安排座位</button>
        <button class="ghost" type="button" @click="confirmWithWaiters">仍按当前座位开局</button>
      </div>
    </TableDialog>
    <Teleport v-if="modes.length && tutorialEntryOpen" to=".layout">
      <TutorialEntryDialog :pending="startPending" :error="tutorialStartError" @close="closeTutorialEntry"
        @start="emit('start-tutorial', $event)" />
    </Teleport>

    <Teleport v-if="modes.length && feedbackOpen" to=".layout">
      <PlayerFeedbackDialog @close="closeFeedback" />
    </Teleport>

    <Teleport v-if="guestProfileOpen" to=".layout">
      <div
        class="waiting-leave-mask guest-profile-mask"
        data-testid="guest-profile-mask"
        @click.self="closeGuestProfile"
      >
        <section
          ref="guestProfileDialogRef"
          class="waiting-leave-dialog guest-profile-dialog"
          data-testid="guest-profile-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="guest-profile-title"
          aria-describedby="guest-profile-description"
          tabindex="-1"
          @keydown.esc.stop.prevent="closeGuestProfile"
          @keydown.tab="trapGuestProfileFocus"
        >
          <header class="guest-profile-dialog-head">
            <span aria-hidden="true">牌友</span>
            <div>
              <small>当前浏览器</small>
              <h2 id="guest-profile-title">我的战绩</h2>
            </div>
          </header>
          <p class="guest-profile-name">昵称：<strong>{{ guestProfileName || "牌友" }}</strong></p>
          <h3 class="practice-stats-heading">联网牌局</h3>
          <div class="guest-profile-stats" aria-label="联网牌局统计">
            <div><span data-testid="guest-profile-rounds">{{ normalizedProfileRounds }}</span><small>已玩局数</small></div>
            <div><span data-testid="guest-profile-wins">{{ normalizedProfileWins }}</span><small>胡牌局数</small></div>
            <div><span data-testid="guest-profile-win-rate">{{ guestProfileWinRate }}</span><small>胡牌率</small></div>
            <div><span data-testid="guest-profile-score">{{ signedScore(normalizedProfileScore) }}分</span><small>累计总分</small></div>
          </div>
          <h3 class="practice-stats-heading">本机练习</h3>
          <div class="guest-profile-stats practice-stats" aria-label="本机练习统计">
            <div><span data-testid="local-practice-rounds">{{ localPracticeStats.rounds }}</span><small>已练局数</small></div>
            <div><span>{{ localPracticeStats.wins }}</span><small>胡牌局数</small></div>
            <div><span>{{ localPracticeStats.best === null ? "—" : `${signedScore(localPracticeStats.best)}分` }}</span><small>最高单局分</small></div>
          </div>
          <p id="guest-profile-description" class="guest-profile-explanation">
            每局结束后会更新战绩。请用当前浏览器查看；清除浏览器数据后无法找回。
          </p>
          <button
            ref="guestProfileCloseButtonRef"
            class="guest-profile-close"
            type="button"
            data-testid="close-guest-profile"
            @click="closeGuestProfile"
          >知道了</button>
        </section>
      </div>
    </Teleport>

    <Teleport v-if="modes.length && joinRoomOpen" to=".layout">
      <div class="join-room-mask" @click.self="closeJoinRoom">
        <form class="waiting-leave-dialog join-room-dialog" role="dialog" aria-modal="true"
          aria-labelledby="join-room-title" @submit.prevent="submitJoinRoom"
          @keydown.esc.stop.prevent="closeJoinRoom" @keydown.tab="trapJoinRoomFocus">
          <h2 id="join-room-title">加入好友房</h2>
          <div class="join-room-input-row">
            <label for="join-room-input" class="visually-hidden">房号或邀请链接</label>
            <input id="join-room-input" ref="joinRoomInputRef" v-model="joinRoomInput" maxlength="512"
              data-testid="join-friend-room-input" placeholder="房号或邀请链接" autocomplete="off"
              autocapitalize="off" :spellcheck="false" :aria-invalid="Boolean(joinRoomError)"
              :aria-describedby="joinRoomError ? 'join-room-error' : undefined" @input="joinRoomError = ''" />
            <button class="primary" type="submit" :disabled="startPending || !joinRoomInput.trim()">加入房间</button>
          </div>
          <p v-if="joinRoomError" id="join-room-error" class="error" role="alert">{{ joinRoomError }}</p>
          <button ref="joinRoomCancelRef" class="ghost" type="button" @click="closeJoinRoom">取消</button>
        </form>
      </div>
    </Teleport>

    <Teleport to=".layout">
      <div
        v-if="departureIntent"
        class="waiting-leave-mask"
        data-testid="waiting-leave-mask"
        @click.self="cancelLeaveRoom"
      >
        <section
          ref="leaveDialogRef"
          class="waiting-leave-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="waiting-leave-title"
          aria-describedby="waiting-leave-description"
          tabindex="-1"
          @keydown.esc.stop.prevent="cancelLeaveRoom"
          @keydown.tab="trapLeaveFocus"
        >
          <div class="leave-symbol" :class="{ dissolve: departureIntent === 'dissolve' }" aria-hidden="true">
            {{ departureIntent === "dissolve" ? "散" : departureIntent === "remove" ? "!" : "↩" }}
          </div>
          <h2 id="waiting-leave-title">{{ departureDialogTitle }}</h2>
          <p id="waiting-leave-description">{{ leaveRoomDescription }}</p>
          <div class="waiting-leave-actions">
            <button ref="leaveCancelButtonRef" type="button" data-testid="cancel-waiting-leave" @click="cancelLeaveRoom">{{ departureIntent === "remove" ? "取消" : "继续等待" }}</button>
            <button
              class="danger"
              type="button"
              :data-testid="departureIntent === 'dissolve' ? 'confirm-dissolve-room' : departureIntent === 'remove' ? 'confirm-remove-player' : 'confirm-waiting-leave'"
              @click="confirmDeparture"
            >
              {{ departureIntent === "dissolve" ? "确认解散整桌" : departureIntent === "remove" ? "确认移出" : "确认离开" }}
            </button>
          </div>
        </section>
      </div>
    </Teleport>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from "vue";
import type { FriendSeatCommand, FriendSeatInbox } from "@game-core/friend-seats";
import TableDialog from "./TableDialog.vue";
import CardComp from "./Card.vue";
import TutorialEntryDialog from "./TutorialEntryDialog.vue";
import PlayerFeedbackDialog from "./PlayerFeedbackDialog.vue";
import { meldExamples } from "@/utils/cardExamples";
import type { PracticeStrength } from "@game-core/offline-practice-session";
import { parseFriendRoomInput } from "@/utils/friendRoomInput";
import type { ScoringMode, TutorialTrack } from "@/types/game";

type LobbyMode = {
  id: string;
  name: string;
  description: string;
  badge: string;
  enabled: boolean;
};

type LobbyPlayer = {
  clientId: string;
  occupancyId?: string;
  seatIndex: number;
  name: string;
  isBot: boolean;
  isConfiguredBot: boolean;
  botStrength: number;
  cumulativeScore: number;
  connected: boolean;
  lobbyReady: boolean;
};

const props = defineProps<{
  kicker: string;
  title: string;
  subtitle: string;
  modes: LobbyMode[];
  selectedMode: string;
  canStart: boolean;
  startLabel: string;
  startHint: string;
  startPending: boolean;
  tutorialStartError?: string;
  joinError: string;
  hostPlayerId: string;
  mySeatId: string;
  isHost: boolean;
  roomId: string;
  roomMode: "practice" | "friends" | "match" | "";
  matchSecondsLeft: number;
  players: LobbyPlayer[];
  canShareInvite: boolean;
  invitePending: "copy" | "share" | null;
  seatInbox?: FriendSeatInbox | null;
  seatClaimPending: number | null;
  readyPending: boolean | null;
  scoringMode: ScoringMode;
  completedRounds: number;
  hasSavedPractice: boolean;
  practiceStrength: PracticeStrength;
  localPracticeStats: { rounds: number; wins: number; best: number | null };
  guestProfileSummary: string;
  guestProfileName: string;
  guestProfileRounds: number;
  guestProfileWins: number;
  guestProfileScore: number;
  offlineReadinessState: "unsupported" | "preparing" | "ready" | "error";
  offlineReadinessLabel: string;
}>();

const seatNames = ["A位（1号）", "B位（2号）", "C位（3号）", "D位（4号）"];
const botLevels = [
  { id: "easy", label: "轻松", strength: 20 },
  { id: "standard", label: "标准", strength: 50 },
  { id: "expert", label: "高手", strength: 85 },
] as const;
const scoringOptions: Array<{ mode: ScoringMode; label: string; hint: string }> = [
  { mode: "single", label: "每局单算", hint: "只看这一局" },
  { mode: "cumulative", label: "本桌累计", hint: "一直算到解散" },
];
const currentScoringOption = computed(
  () => scoringOptions.find((option) => option.mode === props.scoringMode) ?? scoringOptions[0]!,
);
const emit = defineEmits<{
  "open-rules": [trigger: HTMLElement];
  start: [];
  "select-mode": [modeId: string];
  "start-tutorial": [track: TutorialTrack];
  "restart-practice": [];
  "practice-strength": [strength: PracticeStrength];
  "join-friend-room": [roomId: string];
  "copy-invite": [];
  "share-invite": [];
  "show-invite-qr": [];
  "share-game": [];
  "friend-seat": [command: FriendSeatCommand];
  "start-with-waiters": [revision: number];
  "claim-seat": [seatIndex: number];
  "add-bot": [seatIndex: number];
  "fill-bots": [];
  "update-bot": [seatIndex: number, strength: number];
  "remove-seat": [seatIndex: number, occupancyId?: string];
  "leave-room": [];
  "dissolve-room": [];
  "set-scoring-mode": [mode: ScoringMode];
  "set-lobby-ready": [ready: boolean];
}>();

function requestRules(event: MouseEvent): void {
  if (event.currentTarget instanceof HTMLElement) {
    emit("open-rules", event.currentTarget);
  }
}

const feedbackOpen = ref(false);
const feedbackButton = ref<HTMLButtonElement>();
async function closeFeedback(): Promise<void> {
  feedbackOpen.value = false;
  await nextTick();
  feedbackButton.value?.focus();
}
watch(() => props.modes.length, count => { if (!count) feedbackOpen.value = false; });

const tutorialEntryRef = ref<HTMLButtonElement | null>(null);
const tutorialEntryOpen = ref(false);
async function closeTutorialEntry() {
  tutorialEntryOpen.value = false;
  await nextTick();
  tutorialEntryRef.value?.focus();
}
watch(() => props.modes.length, count => { if (!count) tutorialEntryOpen.value = false; });

const joinRoomOpen = ref(false);
const joinRoomInput = ref("");
const joinRoomError = ref("");
const joinRoomButtonRef = ref<HTMLButtonElement | null>(null);
const joinRoomInputRef = ref<HTMLInputElement | null>(null);
const joinRoomCancelRef = ref<HTMLButtonElement | null>(null);

async function openJoinRoom(): Promise<void> {
  joinRoomError.value = "";
  joinRoomOpen.value = true;
  await nextTick();
  joinRoomInputRef.value?.focus();
}

async function closeJoinRoom(): Promise<void> {
  joinRoomOpen.value = false;
  await nextTick();
  joinRoomButtonRef.value?.focus();
}

function submitJoinRoom(): void {
  if (!joinRoomOpen.value || props.startPending || !joinRoomInput.value.trim()) return;
  const roomId = parseFriendRoomInput(joinRoomInput.value);
  if (!roomId) {
    joinRoomError.value = "请输入有效的好友房号，或粘贴完整邀请链接。";
    joinRoomInputRef.value?.focus();
    return;
  }
  joinRoomOpen.value = false;
  emit("join-friend-room", roomId);
}

function trapJoinRoomFocus(event: KeyboardEvent): void {
  const first = joinRoomInputRef.value;
  const last = joinRoomCancelRef.value;
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first?.focus();
  }
}

const departureIntent = ref<"leave" | "dissolve" | "remove" | null>(null);
const removeTarget = ref<Pick<LobbyPlayer, "occupancyId" | "seatIndex" | "name"> | null>(null);
let removeTrigger: HTMLElement | null = null;
const fillRequested = ref(false);
const leaveButtonRef = ref<HTMLButtonElement | null>(null);
const dissolveButtonRef = ref<HTMLButtonElement | null>(null);
const startButtonRef = ref<HTMLButtonElement | null>(null);
const lobbyTitleRef = ref<HTMLHeadingElement | null>(null);
const leaveDialogRef = ref<HTMLElement | null>(null);
const leaveCancelButtonRef = ref<HTMLButtonElement | null>(null);
const guestProfileButtonRef = ref<HTMLButtonElement | null>(null);
const guestProfileDialogRef = ref<HTMLElement | null>(null);
const guestProfileCloseButtonRef = ref<HTMLButtonElement | null>(null);
const guestProfileOpen = ref(false);
let fillRequestTimer: number | null = null;
let focusStartAfterFillRequested = false;
const leaveRoomDescription = computed(() => {
  if (departureIntent.value === "remove" && removeTarget.value) {
    const { seatIndex, name } = removeTarget.value;
    return `将 ${seatNames[seatIndex]} 的「${name}」移出房间。对方会返回玩法选择，座位会空出来。`;
  }
  if (departureIntent.value === "dissolve") {
    return "这会结束本桌的累计积分，并让所有牌友立即返回模式选择。这个操作不能撤销。";
  }
  if (props.roomMode === "match") {
    return "只让你退出这次配桌，不会把其他牌友一起带走。你将返回游戏模式大厅。";
  }
  if (props.isHost) {
    return "如果还有真人，房主会自动转交；如果只剩你，房间会关闭。你将返回游戏模式大厅。";
  }
  if (props.mySeatId) {
    return "你的座位会被释放，你将返回游戏模式大厅。";
  }
  return "你还没有入座，将返回游戏模式大厅。";
});
const departureDialogTitle = computed(() =>
  departureIntent.value === "dissolve"
    ? "解散整张好友桌？"
    : departureIntent.value === "remove"
      ? "移出这位牌友？"
      : props.roomMode === "practice"
      ? "离开当前练习？"
      : props.roomMode === "match"
        ? "离开快速配桌？"
        : "离开当前好友房？",
);
const seatSlots = computed(() =>
  Array.from({ length: 4 }, (_, seatIndex) => ({
    seatIndex,
    player: props.players.find((player) => player.seatIndex === seatIndex) ?? null,
  })),
);
const showFriendSeatInstruction = computed(() => props.roomMode === "friends" && Boolean(props.roomId) && !props.mySeatId);
const removeTargetStillSeated = computed(() => {
  const target = removeTarget.value;
  if (!props.isHost || !target?.occupancyId) return false;
  const current = seatSlots.value[target.seatIndex]?.player;
  return Boolean(current && !current.isConfiguredBot && current.occupancyId === target.occupancyId);
});
watch(removeTargetStillSeated, (present) => {
  if (!present && departureIntent.value === "remove") void cancelLeaveRoom();
});
const ownRequest = computed(() => showFriendSeatInstruction.value ? props.seatInbox?.requests[0] : undefined);
const emptySeatCount = computed(() => seatSlots.value.filter((slot) => !slot.player).length);
const seatInstruction = computed(() =>
  !emptySeatCount.value && props.seatInbox && props.players.some(player => player.isConfiguredBot && player.occupancyId)
    ? `点电脑座上的“申请入座”，等房主同意。也${props.subtitle}`
    : props.subtitle,
);
function requestBotSeat(seatIndex: number, occupancyId?: string) {
  if (occupancyId) emit("friend-seat", { action: "request", seatIndex, occupancyId });
}
function reviewSeat(action: "approve" | "decline", id: string) {
  if (props.seatInbox) emit("friend-seat", { action, id, revision: props.seatInbox.revision });
}

const confirmingStart = ref<number | null>(null);
watch(() => props.seatInbox?.revision, () => { confirmingStart.value = null; });
function askToStart() {
  if (props.roomMode === "friends" && props.isHost && props.seatInbox?.waiting) {
    confirmingStart.value = props.seatInbox.revision;
  } else {
    emit("start");
  }
}
function confirmWithWaiters() {
  const revision = confirmingStart.value;
  confirmingStart.value = null;
  if (revision === props.seatInbox?.revision && props.canStart && !props.startPending) {
    emit("start-with-waiters", revision);
  }
}
const matchHumanCount = computed(
  () => props.players.filter((player) => !player.isConfiguredBot).length,
);
const matchHasOfflineHuman = computed(
  () => props.players.some((player) => !player.isConfiguredBot && !player.connected),
);
const matchCountdownText = computed(() => {
  if (matchHasOfflineHuman.value) return "等待牌友恢复连接";
  if (props.matchSecondsLeft <= 0) return "正在准备配桌…";
  return `${props.matchSecondsLeft} 秒后自动开始`;
});
const myLobbyReady = computed(
  () => props.players.find((player) => player.clientId === props.mySeatId)?.lobbyReady ?? false,
);
const showReadyAction = computed(
  () =>
    props.roomMode === "friends" &&
    Boolean(props.roomId) &&
    Boolean(props.mySeatId) &&
    !props.isHost,
);
const showFillBots = computed(
  () => props.roomMode === "friends" && Boolean(props.roomId) && props.isHost && emptySeatCount.value > 0,
);
const showStartAction = computed(() => props.roomMode !== "match" || props.isHost);
const cumulativeRanking = computed(() =>
  [...props.players].sort((left, right) =>
    right.cumulativeScore - left.cumulativeScore || left.seatIndex - right.seatIndex,
  ),
);
const normalizedProfileRounds = computed(() => Math.max(0, Math.trunc(Number(props.guestProfileRounds) || 0)));
const normalizedProfileWins = computed(() =>
  Math.min(normalizedProfileRounds.value, Math.max(0, Math.trunc(Number(props.guestProfileWins) || 0))),
);
const normalizedProfileScore = computed(() => Math.trunc(Number(props.guestProfileScore) || 0));
const guestProfileWinRate = computed(() =>
  normalizedProfileRounds.value > 0
    ? `${Math.round((normalizedProfileWins.value / normalizedProfileRounds.value) * 100)}%`
    : "—",
);

function signedScore(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

watch(
  () => [emptySeatCount.value, props.canStart, props.joinError] as const,
  async ([emptySeats, canStart, joinError]) => {
    if (joinError && (fillRequested.value || focusStartAfterFillRequested)) {
      focusStartAfterFillRequested = false;
      clearFillRequestState();
      return;
    }
    if (!focusStartAfterFillRequested || emptySeats !== 0 || !canStart) {
      return;
    }
    await nextTick();
    // The fill control is replaced by a differently keyed start control.
    // Wait for that new button to be painted before moving keyboard focus;
    // otherwise a slow browser can drop focus while removing the old button.
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
    startButtonRef.value?.focus({ preventScroll: true });
    focusStartAfterFillRequested = false;
    clearFillRequestState();
  },
);

onUnmounted(() => {
  focusStartAfterFillRequested = false;
  clearFillRequestState();
});

function botLevelForStrength(strength: number): (typeof botLevels)[number] {
  const normalized = Number.isFinite(strength) ? strength : 50;
  if (normalized < 35) {
    return botLevels[0];
  }
  if (normalized < 70) {
    return botLevels[1];
  }
  return botLevels[2];
}

function clearFillRequestState(): void {
  fillRequested.value = false;
  if (fillRequestTimer !== null) {
    window.clearTimeout(fillRequestTimer);
    fillRequestTimer = null;
  }
}

function requestFillBots(): void {
  if (fillRequested.value || !showFillBots.value) {
    return;
  }
  fillRequested.value = true;
  focusStartAfterFillRequested = true;
  emit("fill-bots");
  fillRequestTimer = window.setTimeout(() => {
    fillRequested.value = false;
    fillRequestTimer = null;
  }, 5_000);
}

async function requestLeaveRoom(): Promise<void> {
  departureIntent.value = "leave";
  await nextTick();
  leaveCancelButtonRef.value?.focus();
}

async function requestDissolveRoom(): Promise<void> {
  departureIntent.value = "dissolve";
  await nextTick();
  leaveCancelButtonRef.value?.focus();
}

async function requestRemovePlayer(player: LobbyPlayer, event: MouseEvent): Promise<void> {
  if (!props.isHost || !player.occupancyId || !(event.currentTarget instanceof HTMLElement)) return;
  removeTarget.value = { seatIndex: player.seatIndex, occupancyId: player.occupancyId, name: player.name };
  removeTrigger = event.currentTarget;
  departureIntent.value = "remove";
  await nextTick();
  leaveCancelButtonRef.value?.focus();
}

async function cancelLeaveRoom(): Promise<void> {
  if (!departureIntent.value) {
    return;
  }
  const returnTarget = departureIntent.value === "remove"
    ? removeTrigger
    : departureIntent.value === "dissolve" ? dissolveButtonRef.value : leaveButtonRef.value;
  departureIntent.value = null;
  removeTarget.value = null;
  removeTrigger = null;
  await nextTick();
  (returnTarget?.isConnected ? returnTarget : lobbyTitleRef.value)?.focus();
}

function confirmDeparture(): void {
  const intent = departureIntent.value;
  if (intent === "remove") {
    if (!removeTargetStillSeated.value || !removeTarget.value) {
      void cancelLeaveRoom();
      return;
    }
    const { seatIndex, occupancyId } = removeTarget.value;
    departureIntent.value = null;
    removeTarget.value = null;
    removeTrigger = null;
    emit("remove-seat", seatIndex, occupancyId);
    void nextTick(() => lobbyTitleRef.value?.focus());
    return;
  }
  departureIntent.value = null;
  if (intent === "dissolve") {
    emit("dissolve-room");
    return;
  }
  if (intent === "leave") {
    emit("leave-room");
  }
}

async function openGuestProfile(): Promise<void> {
  guestProfileOpen.value = true;
  await nextTick();
  guestProfileCloseButtonRef.value?.focus();
}

async function closeGuestProfile(): Promise<void> {
  if (!guestProfileOpen.value) {
    return;
  }
  guestProfileOpen.value = false;
  await nextTick();
  guestProfileButtonRef.value?.focus();
}

function handleNavigationBack(): boolean {
  if (confirmingStart.value !== null) {
    confirmingStart.value = null;
    return true;
  }
  if (feedbackOpen.value) {
    void closeFeedback();
    return true;
  }
  if (joinRoomOpen.value) {
    void closeJoinRoom();
    return true;
  }
  if (tutorialEntryOpen.value) {
    if (!props.startPending) void closeTutorialEntry();
    return true;
  }
  if (guestProfileOpen.value) {
    void closeGuestProfile();
    return true;
  }
  if (!departureIntent.value) {
    return false;
  }
  void cancelLeaveRoom();
  return true;
}

function trapGuestProfileFocus(event: KeyboardEvent): void {
  const dialog = guestProfileDialogRef.value;
  const button = guestProfileCloseButtonRef.value;
  if (!dialog || !button) {
    return;
  }
  event.preventDefault();
  button.focus();
}

defineExpose({
  tutorialEntryOpen,
  joinRoomOpen,
  feedbackOpen,
  handleNavigationBack,
  requestLeaveRoom,
});

function trapLeaveFocus(event: KeyboardEvent): void {
  const dialog = leaveDialogRef.value;
  if (!dialog) {
    return;
  }
  const focusable = Array.from(dialog.querySelectorAll<HTMLButtonElement>("button:not([disabled])"));
  if (!focusable.length) {
    event.preventDefault();
    dialog.focus();
    return;
  }
  const first = focusable[0]!;
  const last = focusable[focusable.length - 1]!;
  if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog)) {
    event.preventDefault();
    first.focus();
  }
}
</script>

<style scoped>
.practice-options {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: .4rem .6rem;
  padding-inline: .35rem;
  font-size: var(--lobby-control-font, 14px);
}
.practice-options select {
  min-height: 44px;
  padding: .35rem;
  border: 1px solid var(--ui-border, #64748b);
  border-radius: .4rem;
  background: var(--ui-raised, #1e293b);
  color: var(--ui-text, #e2e8f0);
  font: inherit;
}
.practice-options button { min-height: 44px; }
.practice-stats-heading { margin: .65rem 0 0; font-size: .95rem; }
.guest-profile-stats.practice-stats { grid-template-columns: repeat(3, minmax(0, 1fr)); }

.feedback-link { justify-self: center; min-height: 44px; }
.join-room-entry { justify-self: end; }
.join-room-input-row .visually-hidden { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); overflow: hidden; }
.join-room-mask {
  position: absolute;
  inset: 0;
  z-index: 125;
  display: grid;
  place-items: center;
  padding: .35rem;
  background: rgba(var(--ui-page-rgb, 2, 6, 23), .76);
}
.join-room-dialog {
  width: min(28rem, 100%);
  max-height: 100%;
  display: grid;
  gap: .5rem;
  padding: clamp(.4rem, var(--effective-vh, 1vh) * 3, 1rem);
}
.join-room-input-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: .4rem; }
.join-room-input-row input {
  min-width: 0;
  min-height: 44px;
  padding: .45rem;
  font: inherit;
  font-size: max(16px, 1em);
  background: var(--ui-raised, #1e293b);
  color: var(--ui-text, #f8fafc);
  border: 1px solid var(--ui-border, #64748b);
  border-radius: .5rem;
}
.join-room-dialog button { min-height: 44px; }
.waiting-seats, .waiting-seats > div {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  overflow-wrap: anywhere;
}
.waiting-seats button, .request-seat { min-height: 44px; }
.friend-seat-instruction {
  margin: 0;
  color: var(--ui-text, #e2e8f0);
  font-size: max(0.875rem, var(--lobby-control-font, 14px));
}
.lobby {
  --lobby-control-height: 44px;
  --lobby-control-font: 14px;
  background: var(--ui-panel, #0b1220);
  border: 1px solid var(--ui-raised, #1e293b);
  border-radius: 12px;
  padding: 14px;
  color: var(--ui-text, #e2e8f0);
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  gap: 1rem;
  min-height: 0;
  overflow: hidden;
}

.lobby-scroll {
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  display: grid;
  align-content: start;
  gap: 1rem;
}

.lobby-head,
.lobby-head-actions,
.mode-share-card,
.invite-card,
.invite-actions,
.seat-head,
.lobby-actions,
.seat-actions {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.lobby-head,
.mode-share-card,
.invite-card,
.seat-head {
  justify-content: space-between;
}

.mode-share-card {
  padding: 0.7rem 0.85rem;
  border: 1px solid rgba(217, 170, 45, 0.5);
  border-radius: 14px;
  background: linear-gradient(135deg, rgba(var(--ui-panel-rgb, 113, 63, 18), 0.45), rgba(var(--ui-panel-rgb, 15, 23, 42), 0.96));
}

.mode-share-card > div {
  min-width: 0;
}

.mode-share-card strong {
  color: var(--ui-gold-text, #fef3c7);
}

.lobby-head > div:first-child {
  min-width: 0;
}

.lobby-head h2:focus-visible {
  outline: 3px solid #facc15;
  outline-offset: 3px;
  border-radius: 4px;
}

.lobby-head-actions {
  flex: 0 0 auto;
}

.guest-profile-summary {
  min-width: 11.5rem;
  min-height: var(--lobby-control-height, 44px);
  padding: 0.48rem 0.72rem;
  border: 1px solid rgba(var(--ui-accent-rgb, 56, 189, 248), 0.5);
  border-radius: 0.72rem;
  background: rgba(var(--ui-panel-rgb, 7, 89, 133), 0.34);
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 0.55rem;
  gap: 0.1rem;
  color: var(--ui-accent-text, #e0f2fe);
  text-align: left;
  font: inherit;
  cursor: pointer;
}

.guest-profile-summary:hover,
.guest-profile-summary:focus-visible {
  border-color: var(--ui-accent-text, #7dd3fc);
  background: rgba(var(--ui-panel-rgb, 3, 105, 161), 0.5);
}

.guest-profile-summary:focus-visible {
  outline: 3px solid #facc15;
  outline-offset: 2px;
}

.guest-profile-summary-copy {
  display: grid;
  gap: 0.1rem;
}

.guest-profile-summary-copy strong {
  color: var(--ui-gold-text, #fef08a);
  font-size: max(0.875rem, var(--lobby-control-font, 14px));
}

.guest-profile-summary-copy > span {
  font-size: 0.9rem;
  font-weight: 800;
  white-space: nowrap;
}

.guest-profile-summary-view {
  align-self: center;
  color: var(--ui-accent-text, #bae6fd);
  font-size: max(0.875rem, var(--lobby-control-font, 14px));
  font-weight: 850;
  white-space: nowrap;
}

.invite-actions {
  flex: 0 1 auto;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 0.5rem;
}

.invite-button {
  font-size: var(--lobby-control-font, 14px);
  white-space: nowrap;
}

.show-qr-button {
  border-color: rgba(var(--ui-accent-rgb, 125, 211, 252), 0.72);
  background: var(--ui-raised, #075985);
  color: var(--ui-text, #f0f9ff);
  font-weight: 850;
}

.lobby-kicker {
  margin: 0;
  color: var(--ui-gold-text, #fbbf24);
  font-size: 0.78rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.lobby-head h2 {
  margin: 0;
  font-size: clamp(1.2rem, 2.8vh, 1.6rem);
}

.lobby-rule-tip,
.invite-card p {
  margin: 0.35rem 0 0;
  color: var(--ui-accent-text, #93c5fd);
  font-size: 0.84rem;
}

.mode-grid,
.seat-grid {
  display: grid;
  gap: 0.75rem;
}

.mode-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.offline-readiness {
  display: block;
  margin-top: 0.5rem;
  color: var(--ui-accent-text, #bae6fd);
  font-size: 0.76rem;
  line-height: 1.35;
}

.offline-readiness[data-state="ready"] {
  color: var(--ui-success-text, #86efac);
}

.offline-readiness[data-state="error"] {
  color: var(--ui-danger-text, #fda4af);
}

.seat-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.mode-card,
.seat-card,
.mode-share-card,
.invite-card,
.match-status-card,
.scoring-card {
  border: 1px solid var(--ui-raised, #334155);
  border-radius: 14px;
  background: linear-gradient(180deg, var(--ui-panel, #172033) 0%, var(--ui-panel, #0f172a) 100%);
  color: var(--ui-text, #e2e8f0);
  padding: 0.9rem;
}

.match-status-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  border-color: rgba(var(--ui-accent-rgb, 56, 189, 248), 0.55);
  background: linear-gradient(135deg, rgba(var(--ui-panel-rgb, 7, 89, 133), 0.72), rgba(var(--ui-panel-rgb, 15, 23, 42), 0.96));
}

.match-status-card > div {
  display: grid;
  gap: 0.18rem;
}

.match-status-card strong {
  color: var(--ui-gold-text, #fef08a);
  font-size: 1.1rem;
}

.match-status-card span {
  color: var(--ui-accent-text, #bae6fd);
  font-size: 0.82rem;
}

.match-status-card b {
  flex: 0 0 auto;
  color: #fff;
  font-size: 1rem;
}

.scoring-card {
  display: grid;
  grid-template-columns: minmax(8rem, 0.8fr) minmax(16rem, 1.2fr);
  align-items: center;
  gap: 0.75rem;
}

.scoring-copy p {
  margin: 0.28rem 0 0;
  color: var(--ui-text, #bfdbfe);
  font-size: 0.8rem;
}

.scoring-options {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.5rem;
}

.scoring-options button {
  min-height: 50px;
  padding: 0.42rem 0.55rem;
  border: 1px solid #475569;
  border-radius: 0.72rem;
  background: var(--ui-panel, #111827);
  color: var(--ui-text, #e2e8f0);
  display: grid;
  gap: 0.08rem;
  text-align: left;
}

.scoring-options button.active {
  border-color: #fbbf24;
  background: var(--ui-raised, #713f12);
  color: var(--ui-gold-text, #fef3c7);
  box-shadow: 0 0 0 1px rgba(251, 191, 36, 0.24);
}

.scoring-options small {
  font-size: 0.75rem;
}

.scoring-mode-summary {
  min-height: 50px;
  padding: 0.5rem 0.65rem;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: baseline;
  gap: 0.2rem 0.55rem;
  border: 1px solid rgba(251, 191, 36, 0.68);
  border-radius: 0.72rem;
  background: rgba(var(--ui-panel-rgb, 113, 63, 18), 0.66);
  color: var(--ui-gold-text, #fef3c7);
}

.scoring-mode-summary small {
  color: var(--ui-gold-text, #fde68a);
  font-size: 0.75rem;
}

.scoring-mode-summary span {
  color: var(--ui-text, #bfdbfe);
  font-size: 0.75rem;
}

.cumulative-board {
  grid-column: 1 / -1;
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.4rem;
}

.cumulative-board li {
  min-width: 0;
  padding: 0.38rem 0.5rem;
  border-radius: 0.6rem;
  background: rgba(var(--ui-panel-rgb, 15, 23, 42), 0.82);
  display: flex;
  justify-content: space-between;
  gap: 0.4rem;
}

.cumulative-board li span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cumulative-board strong.positive { color: var(--ui-accent-text, #86efac); }
.cumulative-board strong.negative { color: var(--ui-danger-text, #fca5a5); }

.mode-card {
  display: grid;
  gap: 0.45rem;
  text-align: left;
  cursor: pointer;
}

.mode-selection .mode-card {
  border-color: rgba(157, 105, 60, .55);
  box-shadow: inset 0 1px rgba(255, 246, 218, .22), 0 3px 0 rgba(76, 42, 24, .2);
}
.mode-selection .mode-card:focus-visible { outline: 3px solid var(--ui-accent-text, #d99b4b); outline-offset: 2px; }

.mode-card.active,
.seat-card.mine {
  border-color: var(--ui-accent-text, #38bdf8);
  box-shadow: 0 0 0 1px rgba(var(--ui-accent-rgb, 56, 189, 248), 0.3);
}

.mode-card.disabled {
  cursor: not-allowed;
  opacity: 0.7;
}

.mode-head {
  display: flex;
  justify-content: space-between;
  gap: 0.75rem;
  align-items: baseline;
}

.mode-head strong {
  font-size: 1.02rem;
}

.mode-head span {
  color: var(--ui-accent-text, #93c5fd);
  font-size: 0.8rem;
  font-weight: 750;
  white-space: nowrap;
}

.mode-card p,
.player-name,
.empty-label {
  margin: 0.35rem 0;
}

.mode-card p {
  color: var(--ui-muted, #cbd5e1);
  font-size: 0.9rem;
  line-height: 1.45;
}

.seat-card {
  min-height: 130px;
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.seat-card.empty {
  border-style: dashed;
}

.seat-head span {
  color: var(--ui-gold-text, #fbbf24);
  font-size: 0.75rem;
}

.human-seat-status {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.38rem;
  color: var(--ui-muted, #cbd5e1);
}

.ready-state {
  padding: 0.12rem 0.38rem;
  border: 1px solid #fb7185;
  border-radius: 999px;
  color: var(--ui-text, #fecdd3);
  font-size: 0.82rem;
  line-height: 1.25;
}

.ready-state.ready {
  border-color: #4ade80;
  background: rgba(var(--ui-panel-rgb, 20, 83, 45), 0.72);
  color: var(--ui-text, #dcfce7);
}

.seat-actions {
  margin-top: auto;
  flex-wrap: wrap;
}

.bot-level-group {
  display: grid;
  gap: 0.3rem;
}

.bot-level-group > span {
  color: var(--ui-text, #bfdbfe);
  font-size: 0.72rem;
  font-weight: 750;
}

.bot-level-options {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.35rem;
}

.bot-level-button {
  font-size: var(--lobby-control-font, 14px);
  min-width: 0;
  min-height: var(--lobby-control-height, 44px);
  padding: 0.4rem 0.25rem;
  border: 1px solid #475569;
  border-radius: 9px;
  background: var(--ui-panel, #172033);
  color: var(--ui-text, #e2e8f0);
  font-weight: 800;
  cursor: pointer;
}

.bot-level-button.active {
  border-color: var(--ui-accent-text, #38bdf8);
  background: var(--ui-raised, #075985);
  color: var(--ui-text, #f0f9ff);
  box-shadow: 0 0 0 1px rgba(var(--ui-accent-rgb, 56, 189, 248), 0.28);
}

.bot-level-button:focus-visible,
.head-action:focus-visible,
.primary:focus-visible,
.ghost:focus-visible,
.danger:focus-visible {
  outline: 3px solid #facc15;
  outline-offset: 2px;
}

.primary,
.ghost,
.danger {
  font-size: var(--lobby-control-font, 14px);
  border: none;
  border-radius: 8px;
  padding: 10px 14px;
  cursor: pointer;
  min-height: 48px;
}

.primary {
  background: var(--ui-raised, #2563eb);
  color: #fff;
  font-weight: 750;
}

.primary:disabled {
  opacity: 0.56;
  cursor: not-allowed;
}

.ready-toggle {
  min-width: min(18rem, 100%);
  font-size: 1rem;
}

.ready-toggle.active {
  border: 1px solid #86efac;
  background: var(--ui-raised, #14532d);
  color: var(--ui-text, #dcfce7);
}

.ghost {
  background: var(--ui-panel, #1f2937);
  color: var(--ui-text, #e2e8f0);
  border: 1px solid var(--ui-raised, #334155);
}

.leave-room {
  border-color: rgba(248, 113, 113, 0.62);
  color: var(--ui-text, #fecaca);
}

.dissolve-room {
  border: 1px solid #dc2626;
  font-weight: 850;
}

.danger {
  background: var(--ui-raised, #7f1d1d);
  color: var(--ui-text, #fee2e2);
}

.mini {
  padding: 7px 10px;
  font-size: var(--lobby-control-font, 14px);
  min-height: 48px;
}

.start-hint {
  color: var(--ui-muted, #cbd5e1);
  font-size: 0.875rem;
  font-weight: 650;
  line-height: 1.25;
}

.seat-claim-status {
  margin: 0;
  color: var(--ui-gold-text, #fef08a);
  font-size: 0.9rem;
  font-weight: 800;
  line-height: 1.35;
  text-align: center;
}

.error {
  margin: 0;
  color: var(--ui-danger-text, #fca5a5);
}

.lobby-actions {
  min-width: 0;
  padding-top: 0.7rem;
  padding-bottom: max(0.1rem, env(safe-area-inset-bottom));
  border-top: 1px solid rgba(var(--ui-border-rgb, 71, 85, 105), 0.72);
  background: var(--ui-panel, #0b1220);
}

.lobby-primary-actions {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  min-width: 0;
}

.fill-bots {
  border-color: rgba(250, 204, 21, 0.72);
  background: var(--ui-raised, #3f2f0b);
  color: var(--ui-gold-text, #fef3c7);
  font-weight: 800;
}

.fill-bots:disabled {
  cursor: wait;
  opacity: 0.72;
}

.invite-button:disabled {
  cursor: wait;
  opacity: 0.72;
}

.mode-selection .lobby-actions .primary {
  width: min(18rem, 100%);
  font-size: 1rem;
}

.mode-selection .lobby-primary-actions {
  width: 100%;
}

.waiting-leave-mask {
  position: fixed;
  inset: 0;
  z-index: 125;
  display: grid;
  place-items: center;
  padding: 0.7rem;
  background: rgba(var(--ui-page-rgb, 2, 6, 23), 0.76);
}

.waiting-leave-dialog {
  width: min(23rem, calc(var(--effective-viewport-width, 100vw) - 1.4rem));
  max-height: calc(var(--effective-viewport-height, 100vh) - 1.4rem);
  overflow: auto;
  padding: 1.1rem;
  border-radius: 1.15rem;
  border: 1px solid rgba(var(--ui-muted-rgb, 148, 163, 184), 0.46);
  background: linear-gradient(160deg, var(--ui-panel, #111827), var(--ui-page, #020617));
  color: var(--ui-text, #f8fafc);
  text-align: center;
  box-shadow: 0 20px 48px rgba(var(--ui-page-rgb, 2, 6, 23), 0.58);
}

.waiting-leave-dialog:focus-visible {
  outline: 3px solid var(--ui-accent, #7dd3fc);
  outline-offset: 2px;
}

.leave-symbol {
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

.leave-symbol.dissolve {
  background: var(--ui-raised, #991b1b);
  color: var(--ui-text, #fff1f2);
  font-weight: 900;
}

.waiting-leave-dialog h2,
.waiting-leave-dialog p {
  margin: 0;
}

.waiting-leave-dialog h2 {
  font-size: 1.15rem;
}

.waiting-leave-dialog p {
  margin-top: 0.45rem;
  color: var(--ui-muted, #cbd5e1);
  font-size: 0.9rem;
  line-height: 1.55;
}

.waiting-leave-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.55rem;
  margin-top: 0.9rem;
}

.waiting-leave-actions button {
  min-height: 48px;
  border-radius: 0.72rem;
  border: 1px solid #475569;
  background: var(--ui-raised, #1e293b);
  color: var(--ui-text, #f8fafc);
  font-size: 0.92rem;
  font-weight: 750;
}

.waiting-leave-actions button.danger {
  border-color: #dc2626;
  background: var(--ui-raised, #b91c1c);
}

.guest-profile-dialog {
  width: min(30rem, calc(var(--effective-viewport-width, 100vw) - 1.4rem));
  padding: 0.85rem;
  text-align: left;
}

.guest-profile-dialog-head {
  display: flex;
  align-items: center;
  gap: 0.65rem;
}

.guest-profile-dialog-head > span {
  width: 3rem;
  height: 3rem;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--ui-raised, #075985);
  color: var(--ui-gold-text, #fef08a);
  font-size: 0.9rem;
  font-weight: 900;
}

.guest-profile-dialog-head div {
  display: grid;
  gap: 0.05rem;
}

.guest-profile-dialog-head small {
  color: var(--ui-accent-text, #7dd3fc);
  font-size: 0.82rem;
  font-weight: 750;
}

.guest-profile-dialog h2 {
  font-size: 1.2rem;
}

.guest-profile-dialog .guest-profile-name {
  margin-top: 0.5rem;
  color: var(--ui-text, #e2e8f0);
  font-size: 0.9rem;
}

.guest-profile-stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.45rem;
  margin-top: 0.55rem;
}

.guest-profile-stats > div {
  min-width: 0;
  padding: 0.48rem 0.3rem;
  display: grid;
  justify-items: center;
  gap: 0.08rem;
  border: 1px solid rgba(var(--ui-accent-rgb, 56, 189, 248), 0.42);
  border-radius: 0.7rem;
  background: rgba(var(--ui-panel-rgb, 7, 89, 133), 0.28);
  text-align: center;
}

.guest-profile-stats span {
  color: var(--ui-gold-text, #fef08a);
  font-size: 1.3rem;
  font-weight: 900;
  line-height: 1;
  white-space: nowrap;
}

.guest-profile-stats small {
  color: var(--ui-accent-text, #bae6fd);
  font-size: 0.78rem;
  font-weight: 750;
  white-space: nowrap;
}

.guest-profile-dialog .guest-profile-explanation {
  margin-top: 0.55rem;
  color: var(--ui-muted, #cbd5e1);
  font-size: 0.84rem;
  line-height: 1.4;
}

.guest-profile-close {
  width: 100%;
  min-height: 44px;
  margin-top: 0.6rem;
  border: 1px solid var(--ui-accent, #38bdf8);
  border-radius: 0.72rem;
  background: var(--ui-raised, #0369a1);
  color: #fff;
  font-size: 0.95rem;
  font-weight: 850;
}

@media (max-width:700px) and (pointer:fine) {
  .mode-grid,
  .seat-grid {
    grid-template-columns: 1fr;
  }

  .invite-card {
    align-items: flex-start;
    flex-direction: column;
  }
}

@media (max-width:960px), (max-height:500px) {
  .lobby {
    gap: 0.55rem;
    padding: 0.65rem;
  }

  .lobby-scroll {
    gap: 0.55rem;
  }

  .lobby-head h2 {
    font-size: 1.15rem;
  }

  .lobby-rule-tip,
  .invite-card p {
    margin-top: 0.2rem;
    font-size: 0.76rem;
  }

  .mode-grid,
  .seat-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.5rem;
  }

  .mode-card,
  .seat-card,
  .mode-share-card,
  .invite-card,
  .match-status-card,
  .scoring-card {
    padding: 0.62rem;
    border-radius: 11px;
  }

  .mode-card {
    gap: 0.25rem;
  }

  .seat-card {
    min-height: 108px;
    gap: 0.25rem;
  }

  .lobby-actions {
    padding-top: 0.5rem;
  }
}

@media (max-width:720px), (max-height:380px) {
  .lobby {
    gap: 0.4rem;
    padding: 0.5rem;
  }

  .lobby.mode-selection {
    gap: 0.2rem;
    padding: 0.3rem;
  }

  .mode-selection .lobby-rule-tip {
    display: none;
  }

  .mode-selection .mode-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }

  .mode-selection .mode-card {
    padding: 0.45rem 0.4rem;
  }

  .mode-selection .mode-head span,
  .mode-selection .mode-card p {
    display: none;
  }

  .mode-selection .mode-head strong {
    font-size: 0.95rem;
  }

  .mode-selection .offline-readiness {
    margin-top: 0.1rem;
    font-size: 0.7rem;
    line-height: 1.2;
  }

  .mode-selection .mode-enter {
    margin-top: 0.2rem;
    padding-top: 0.25rem;
    font-size: var(--lobby-control-font, 14px);
  }

  .lobby-scroll {
    gap: 0.4rem;
  }

  .lobby-head-actions {
    gap: 0.35rem;
  }

  .mode-selection .guest-profile-summary {
    min-width: 0;
    min-height: var(--lobby-control-height, 44px);
    padding: 0.3rem 0.5rem;
    display: flex;
    align-items: baseline;
    gap: 0.4rem;
  }

  .mode-selection .guest-profile-summary-copy {
    display: flex;
    align-items: baseline;
    gap: 0.4rem;
  }

  .mode-selection .guest-profile-summary-copy strong {
    font-size: max(0.875rem, var(--lobby-control-font, 14px));
  }

  .mode-selection .guest-profile-summary-copy > span {
    font-size: 0.9rem;
  }

  .mode-selection .guest-profile-summary-view {
    font-size: max(0.875rem, var(--lobby-control-font, 14px));
  }

  .head-action {
    min-height: var(--lobby-control-height, 44px);
    padding: 0.45rem 0.65rem;
    font-size: var(--lobby-control-font, 14px);
  }

  .lobby-kicker {
    display: none;
  }

  .lobby:not(.mode-selection) .mode-head strong {
    font-size: 1.05rem;
  }

  .mode-head span {
    font-size: 0.82rem;
  }

  .lobby:not(.mode-selection) .mode-card p {
    margin: 0;
    font-size: 0.875rem;
    line-height: 1.35;
  }

  .match-status-card {
    padding: 0.45rem 0.6rem;
  }

  .match-status-card span {
    display: none;
  }

  .lobby-rule-tip {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .invite-card {
    display: grid;
    padding-block: 0.5rem;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
  }

  .scoring-card {
    grid-template-columns: minmax(6.5rem, 0.65fr) minmax(14rem, 1.35fr);
    gap: 0.45rem;
  }

  .scoring-copy p {
    display: none;
  }

  .scoring-options {
    gap: 0.35rem;
  }

  .scoring-options button {
    min-height: var(--lobby-control-height, 44px);
    padding: 0.28rem 0.42rem;
  }

  .scoring-mode-summary {
    min-height: var(--lobby-control-height, 44px);
    padding: 0.35rem 0.5rem;
  }

  .invite-card p {
    display: none;
  }

  .invite-card .invite-button {
    min-height: var(--lobby-control-height, 44px);
    padding: 0.5rem 0.7rem;
  }

  .invite-actions {
    gap: 0.35rem;
  }

  .seat-card {
    min-height: 96px;
  }

  .lobby-actions {
    min-height: 48px;
    padding-top: 0.35rem;
  }

  .friend-waiting-room .lobby-actions {
    justify-content: space-between;
    gap: 0.45rem;
  }

  .friend-waiting-room .lobby-primary-actions {
    flex: 1 1 auto;
    gap: 0.4rem;
  }

  .friend-waiting-room .lobby-primary-actions button {
    flex: 1 1 0;
    min-width: 0;
    min-height: max(46px, var(--lobby-control-height, 44px));
    padding: 0.45rem 0.55rem;
    font-size: max(0.9375rem, var(--lobby-control-font, 14px));
  }

  .friend-waiting-room .start-hint {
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

  .waiting-leave-dialog {
    width: min(26rem, calc(var(--effective-viewport-width, 100vw) - 0.8rem));
    padding: 0.65rem;
  }

  .leave-symbol {
    width: 2rem;
    height: 2rem;
    margin-bottom: 0.25rem;
    font-size: 1.1rem;
  }

  .waiting-leave-dialog p {
    margin-top: 0.25rem;
    font-size: 0.8rem;
    line-height: 1.35;
  }

  .waiting-leave-actions {
    margin-top: 0.5rem;
  }
}

:global(.layout.legacy-compact-viewport .friend-waiting-room) {
  gap: 0.3rem;
  padding: 0.35rem;
}

:global(.layout.legacy-compact-viewport .friend-waiting-room .lobby-scroll) {
  gap: 0.3rem;
}

:global(.layout.legacy-compact-viewport .friend-waiting-room .lobby-rule-tip) {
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

:global(.layout.legacy-compact-viewport .friend-waiting-room .invite-card) {
  padding: 0.1rem 0.35rem;
}

:global(.layout.legacy-compact-viewport .friend-waiting-room .invite-actions) {
  gap: 0.25rem;
}

:global(.layout.legacy-compact-viewport .friend-waiting-room .invite-button) {
  min-height: var(--lobby-control-height, 44px);
  padding-inline: 0.5rem;
  font-size: var(--lobby-control-font, 14px);
}

:global(.layout.legacy-compact-viewport .friend-waiting-room .lobby-actions) {
  min-height: max(46px, var(--lobby-control-height, 44px));
  padding-top: 0.1rem;
}

:global(.layout.legacy-compact-viewport .friend-waiting-room .lobby-primary-actions button) {
  min-height: max(46px, var(--lobby-control-height, 44px));
  padding-block: 0.4rem;
}
.mode-enter { display: flex; justify-content: space-between; align-items: center; margin-top: 1rem; padding-top: .6rem; border-top: 1px solid var(--ui-border, #475569); color: var(--ui-accent-text, #bae6fd); font-weight: 800; }
.mode-selection .mode-card { min-height: 9rem; }
@media (min-height: 381px) and (max-height: 450px) { .mode-selection .mode-card { min-height: 0; padding: .65rem; } .mode-enter { margin-top: .5rem; padding-top: .4rem; } }

.friend-table-settings > summary, .bot-settings > summary { cursor: pointer; min-height: var(--lobby-control-height, 44px); font-size: max(1rem, var(--lobby-control-font, 14px)); display: flex; align-items: center; gap: 6px; padding: 4px 8px; border-radius: 7px; background: rgba(128, 104, 70, .1); }
.friend-table-settings > summary::before, .bot-settings > summary::before { content: "▸"; }
.friend-table-settings[open] > summary::before, .bot-settings[open] > summary::before { content: "▾"; }
.friend-table-settings { margin-top: 8px; }

.mode-selection .mode-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.practice-card { cursor: default; }
.practice-actions { display: flex; gap: .4rem; align-self: end; }
.practice-actions button { font-size: var(--lobby-control-font, 14px); flex: 1; min-width: 0; min-height: var(--lobby-control-height, 44px); padding: .4rem; border: 1px solid var(--ui-border); border-radius: 7px; background: var(--ui-panel); color: var(--ui-text); font-weight: 700; cursor: pointer; }
.practice-actions button:last-child { background: var(--ui-accent); color: #fffaf0; }
.mode-tiles { display: flex; gap: 4px; margin: .35rem 0; }
.mode-tiles .card { width: 24px; height: 46px; border-radius: 3px; font-size: 16px; }
:global(html[data-skin="puxian-house"] .lobby.mode-selection) { background: radial-gradient(ellipse at center, #315e55, #1f4b44) #1f4b44 !important; border: 5px solid #764734 !important; box-shadow: inset 0 0 0 1px #c99a70; }
:global(html[data-skin="puxian-house"] .mode-selection .lobby-head h2) { color: #fff2d7; }
:global(html[data-skin="puxian-house"] .mode-selection .lobby-kicker),
:global(html[data-skin="puxian-house"] .mode-selection .lobby-rule-tip),
:global(html[data-skin="puxian-house"] .mode-selection .practice-options > label) { color: #e6d3b4; }
:global(html[data-skin="puxian-house"] .mode-selection .mode-card) { background: linear-gradient(145deg, #f6e7ce, #ead5b6) #ead5b6; border: 1px solid #ac8059; box-shadow: inset 0 1px #fff9, 0 3px 0 #53352477; }
:global(html[data-skin="puxian-house"] .mode-selection .practice-card) { --ui-success-text: #245b43; }
:global(html[data-skin="puxian-house"] .mode-selection .mode-share-card) { background-color: #f6e7ce; }
:global(html[data-skin="puxian-house"] .mode-selection .guest-profile-summary) { background: #f6e7ce; }
:global(html[data-skin="puxian-house"] .layout:has(.lobby.mode-selection)) { background: #e1c9a9; }
:global(html[data-skin="puxian-house"] .lobby.mode-selection) { width: min(100%, 1120px); margin-inline: auto; }
.mode-selection .lobby-kicker, .mode-selection .lobby-rule-tip { display: none; }
@media (min-width: 721px) and (min-height: 451px) {
  :global(html[data-skin="puxian-house"] .mode-selection .lobby-head) { min-height: 190px; padding: 1.25rem 1.5rem; border-radius: 8px; background: #123b33 url('/skins/first-table-hero.webp') center / cover no-repeat; }
}
@media (max-width: 720px), (max-height: 380px) {
  .mode-selection .mode-grid { grid-template-columns: minmax(0, 1.3fr) repeat(2, minmax(0, .85fr)); gap: .35rem; }
  .mode-selection .mode-card { min-height: 0; gap: .15rem; }
  .mode-selection .mode-tiles { margin: 0; gap: 2px; }
  .mode-selection .mode-tiles .card { width: 18px; height: 32px; font-size: 11px; }
  .mode-selection .practice-actions { gap: .2rem; }
  .mode-selection .practice-actions button { padding: .3rem .2rem; }
}

/* A square unfolded touch screen has reading room even when its width falls
   below the phone media queries. Use the measured canvas classification. */
:global(.layout.roomy-touch-viewport .mode-selection .mode-grid) {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: .75rem;
}
:global(.layout.roomy-touch-viewport .mode-selection .mode-card) {
  padding: .85rem;
  gap: .5rem;
  align-content: start;
}
:global(.layout.roomy-touch-viewport .mode-selection .mode-head) {
  flex-wrap: wrap;
  gap: .2rem .5rem;
}
:global(.layout.roomy-touch-viewport .mode-selection .mode-head strong) {
  font-size: max(1.125rem, var(--lobby-control-font));
}
:global(.layout.roomy-touch-viewport .mode-selection .mode-head span),
:global(.layout.roomy-touch-viewport .mode-selection .mode-card p) {
  display: block;
  font-size: var(--lobby-control-font);
  line-height: 1.5;
}
:global(.layout.roomy-touch-viewport .mode-selection .practice-actions) {
  flex-wrap: wrap;
  gap: .5rem;
}
:global(.layout.roomy-touch-viewport .mode-selection .practice-actions button) {
  flex-basis: 100%;
}
:global(.layout.roomy-touch-viewport .mode-selection .mode-enter) {
  font-size: var(--lobby-control-font);
  margin-top: .5rem;
}
:global(.layout.roomy-touch-viewport .mode-selection .offline-readiness) {
  font-size: var(--lobby-control-font);
  line-height: 1.4;
}
</style>
