<template>
  <main
    class="layout"
    :class="{
      playing: isPlaying,
      'table-active': showGameTools,
      'compact-viewport': isCompactViewport,
      'ultra-compact-viewport': isUltraCompactViewport,
      'legacy-compact-viewport': isLegacyCompactViewport,
      'compact-landscape': isCompactViewport && showGameTools,
      'effective-short-landscape': effectiveWidth > effectiveHeight && effectiveHeight <= 600,
      'rotated-phone-portrait': isRotatedPhonePortrait,
      'roomy-touch-viewport': isRoomyTouchViewport,
      'hinge-safe-viewport': hasViewportHinge,
      'game-tools-active': showGameTools,
      'senior-mode': displayPreferences.seniorMode,
      'reduce-motion': displayPreferences.reduceMotion,
      'show-card-color-assist': showCardColorAssist,
    }"
    :data-table-layout="displayPreferences.tableLayout"
    :data-effective-viewport="`${effectiveWidth}x${effectiveHeight}`"
    :data-rotated-phone-portrait="isRotatedPhonePortrait ? 'true' : 'false'"
    :data-reduce-motion="displayPreferences.reduceMotion ? 'true' : 'false'"
    :data-card-color-assist="showCardColorAssist ? 'true' : 'false'"
    :data-decision-attention="decisionAttention"
    :data-connection-state="connectionState"
    :style="{
      '--viewport-left': `${viewportLeft}px`,
      '--viewport-top': `${viewportTop}px`,
      '--physical-viewport-width': `${viewportWidth}px`,
      '--physical-viewport-height': `${viewportHeight}px`,
      '--effective-vw': `${effectiveWidth / 100}px`,
      '--effective-vh': `${effectiveHeight / 100}px`,
    }"
  >
    <header
      class="top"
      :class="{
        'game-control-header': showGameTools,
        'connection-alert': showGameTools && connectionState !== 'connected' && connectionState !== 'restored',
      }"
      :data-testid="showGameTools ? 'game-control-header' : undefined"
    >
      <div class="top-brand">
        <div class="brand-lockup">
          <span class="brand-suits" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
          <h1>四色牌</h1>
          <button
            type="button"
            ref="seniorEntryRef"
            class="senior-entry"
            data-testid="senior-mode-entry"
            :aria-pressed="displayPreferences.seniorMode"
            @click="displayPreferences.seniorMode = !displayPreferences.seniorMode"
          >长辈版<span v-if="displayPreferences.seniorMode" aria-hidden="true"> ✓</span></button>
          <button
            v-if="isPlaying"
            type="button"
            class="hand-grouping"
            data-testid="toggle-hand-grouping"
            :aria-pressed="groupHand"
            :aria-label="groupHand ? '理牌，当前按牌组，切回花色' : '理牌，当前按花色，切换为牌组'"
            @click="groupHand = !groupHand"
          >{{ groupHand ? "花色" : "理牌" }}</button>
          <span v-if="showGameTools" class="compact-game-slogan">象棋魂 · 麻将韵 · 纸牌趣</span>
        </div>
        <p v-if="!showGameTools" class="top-slogan">象棋魂·麻将韵·纸牌趣——四色牌，一局见真章！</p>
      </div>
      <ConnectionStatus
        v-if="(hasLobbySession || isConnectingWithoutState) && !showSyncingScreen"
        :state="connectionState"
        :attempt="reconnectAttempt"
        :message="joinError"
        :show-connected="!showGameTools"
        :show-leave="connectionState === 'closed'"
        @retry="retryConnection"
        @leave="returnToModeSelectionFromRoom"
      />
      <button
        v-if="offlineUpdateAvailable"
        class="ghost reset-btn update-app-entry"
        type="button"
        data-testid="pwa-update-entry"
        aria-label="新版本已准备好，刷新到最新版"
        @click="requestAppUpdate"
      >
        <span class="update-label-full">新版本已准备好 · 刷新</span>
        <span class="update-label-short">新版 · 刷新</span>
      </button>
      <button
        v-if="!showGameTools && canOfferPwaInstall"
        class="ghost reset-btn install-app-entry"
        type="button"
        data-testid="pwa-install-entry"
        aria-label="安装四色牌到桌面，以独立窗口打开"
        @click="requestPwaInstall"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 3v11m0 0 4-4m-4 4-4-4M5 16v4h14v-4" />
        </svg>
        <span class="install-label-full">安装四色牌</span>
        <span class="install-label-short">安装</span>
      </button>
      <GameTools
        ref="gameToolsRef"
        :in-room="showGameTools"
        :tutorial="Boolean(tutorial)"
        :context-hints-enabled="contextHintsEnabled"
        @set-context-hints="setContextHintsEnabled"
        @reset-context-hints="resetContextHints"
        :resolved-table-layout="resolvedTableLayout"
        :playing-context="state?.phase === 'playing' || state?.phase === 'declaring'"
        v-model="displayPreferences"
        :decision-active="settingsDecisionActive"
        :decision-untimed="decisionTimer.untimed"
        :decision-seconds-left="settingsDecisionSecondsLeft"
        :collective-decision-clock="collectiveDecisionClock"
        :action-logs="actionLogs"
        :players="players"
        :my-seat-id="mySeatId"
        :auto-play="Boolean(mePlayer?.isAutoPlay)"
        :auto-play-pending="isEnded && !Boolean(mePlayer?.isAutoPlay)"
        :online-room-features="activeRoomId !== 'offline-practice'"
        :spoken-turn-guidance-supported="spokenTurnGuidanceSupported"
        :screen-wake-lock-supported="screenWakeLockSupported"
        :install-app-available="canOfferPwaInstall"
        :quick-phrase-muted="quickPhraseMuted"
        :session-muted="sessionAudioMuted"
        :declaring="isDeclaring"
        @toggle-session-mute="sessionAudioMuted = !sessionAudioMuted"
        :quick-phrase-busy="Boolean(quickPhrase)"
        @open-rules="openRules"
        @install-app="requestPwaInstall"
        @return-to-decision="returnToDecision"
        @set-auto-play="setAutoPlay"
        @quick-phrase="sendQuickPhrase"
        @set-quick-phrase-muted="setQuickPhraseMuted"
        @exit="handleLeaveRoom"
      />
      <div
        class="meta"
        :class="{ 'front-lobby-meta': showModeLobby }"
        v-if="!hasLobbySession && !isConnectingWithoutState"
      >
        <button
          v-if="showModeLobby"
          class="ghost reset-btn change-name"
          type="button"
          data-testid="change-entry-name"
          :aria-label="`修改昵称，当前为${entryName}`"
          title="修改昵称"
          :disabled="enteringLobby"
          @click="openNicknameDialog"
        ><strong>{{ entryName }}</strong><span> · 修改昵称</span></button>
        <a class="ghost reset-btn culture-entry" href="/culture.html" data-testid="culture-entry">认识四色牌</a>
        <button class="ghost reset-btn" type="button" data-testid="open-rules" @click="openRules">查看规则</button>
      </div>
    </header>
    <aside v-if="seniorVoiceOffer" class="senior-voice-offer" data-testid="senior-voice-offer" aria-label="语音提示">
      <span role="status">要开启“语音提示轮到我”吗？</span>
      <button type="button" class="ghost" @click="dismissSeniorVoiceOffer(true)">开启语音</button>
      <button type="button" class="ghost" @click="dismissSeniorVoiceOffer(false)">暂不开启</button>
    </aside>
    <p v-if="globalError && !showSyncingScreen" class="error global-error" role="alert">{{ globalError }}</p>
    <p
      v-else-if="globalNotice"
      class="global-notice"
      role="status"
      aria-live="polite"
      data-testid="global-notice"
    >{{ globalNotice }}</p>

    <LoginPage v-if="showEntry && entryInviteRoomId" :nickname="entryName" :entering="enteringLobby" primary-label="加入好友房" :friend-invite="true" :history-names="nicknameHistory" :storage-persistent="browserStoragePersistent" @update:nickname="entryName = $event" @submit="enterLobby" @select-history="entryName = $event" @randomize="entryName = generateRandomNickname()" />
    <section v-else-if="showEntry" class="sync-shell" role="status">正在进入大厅…</section>

    <LobbyPage
      ref="lobbyPageRef"
      v-else-if="showModeLobby"
      :kicker="isWaiting ? '房间页' : '大厅页'"
      :title="lobbyTitle"
      :subtitle="lobbySubtitle"
      :modes="state ? [] : lobbyModes"
      :selected-mode="selectedLobbyMode"
      :can-start="canStartSelectedMode"
      :start-label="lobbyStartLabel"
      :start-hint="lobbyStartHint"
      :start-pending="(enteringLobby && !hasLobbySession) || roundStartPending"
      :tutorial-start-error="globalError"
      :join-error="joinError"
      :host-player-id="state?.hostPlayerId || ''"
      :my-seat-id="mySeatId"
      :is-host="isHost"
      :room-id="activeRoomId"
      :room-mode="state?.roomMode || ''"
      :match-seconds-left="matchSecondsLeft"
      :scoring-mode="state?.scoringMode || 'single'"
      :completed-rounds="state?.completedRounds || 0"
      :has-saved-practice="hasSavedPractice"
      :practice-strength="practiceStrength"
      :local-practice-stats="localPracticeStats"
      :guest-profile-summary="lobbyRecordSummary"
      :guest-profile-name="guestProfile?.nickname || entryName"
      :guest-profile-rounds="guestProfile?.roundsPlayed || 0"
      :guest-profile-wins="guestProfile?.huWins || 0"
      :guest-profile-score="guestProfile?.totalScore || 0"
      :offline-readiness-state="offlineReadinessState"
      :offline-readiness-label="offlineReadinessLabel"
      :players="players"
      :can-share-invite="canShareInvite"
      :invite-pending="inviteActionPending"
      :seat-inbox="friendSeatInbox"
      @friend-seat="sendFriendSeat"
      @start-with-waiters="requestRoundStart"
      :seat-claim-pending="seatClaimPending"
      :ready-pending="lobbyReadyPending"
      @start="startSelectedMode"
      @select-mode="startLobbyMode"
      @start-tutorial="startPracticeLobby"
      @restart-practice="restartFrom = 'lobby'"
      @practice-strength="setPracticeStrength"
      @join-friend-room="joinFriendRoom"
      @copy-invite="copyInviteLink"
      @share-invite="shareInviteLink"
      @show-invite-qr="showInviteQr"
      @share-game="shareGame"
      @claim-seat="requestSeatClaim"
      @add-bot="addBot($event, 50)"
      @fill-bots="fillBots"
      @update-bot="updateBot"
      @remove-seat="removeSeat"
      @leave-room="handleLeaveRoom"
      @dissolve-room="dissolveRoom"
      @set-scoring-mode="setScoringMode"
      @open-rules="openRules"
      @set-lobby-ready="requestLobbyReady"
    >
      <template #recommendation>
        <aside v-if="showSmallScreenRecommendation" class="small-screen-recommendation" data-testid="small-screen-recommendation">
          <span>屏幕较小，紧凑布局能留出更多操作空间</span>
          <button type="button" data-testid="recommend-compact" @click="acceptCompactLayout">切换紧凑布局</button>
          <button type="button" data-testid="dismiss-compact-recommendation" @click="dismissLayoutRecommendation">暂不调整</button>
        </aside>
      </template>
    </LobbyPage>

    <section v-else-if="showSyncingScreen" class="sync-shell">
      <div class="sync-card" data-testid="resume-session-screen">
        <div class="sync-message" role="status" aria-live="polite">
          <p class="entry-kicker">{{ syncScreenCopy.kicker }}</p>
          <h2>{{ syncScreenCopy.title }}</h2>
          <p class="entry-desc">{{ syncScreenCopy.description }}</p>
        </div>
        <div class="sync-actions">
          <button
            v-if="syncCanRetry"
            class="resume-retry"
            type="button"
            data-testid="retry-session-entry"
            @click="retryConnection"
          >立即重试</button>
          <button
            ref="syncExitButtonRef"
            class="resume-cancel"
            type="button"
            data-testid="cancel-session-resume"
            @click="returnToModeSelectionFromRoom"
          >
            {{ syncScreenCopy.cancelLabel }}
          </button>
        </div>
      </div>
    </section>

    <template v-else>
      <GameBoard
        :connected="connected"
        :guidance-active="Boolean(tutorial || currentHint)"
        :tutorial-step="tutorial?.step"
        :class="{ 'small-table-viewport': effectiveWidth <= 740 && effectiveHeight <= 400 }"
        @geometry-busy="viewportGeometryBusy = $event"
        :state="state"
        :players="players"
        :private-hand="privateHand"
        :senior-mode="displayPreferences.seniorMode"
        :room-for-two-hand-rows="roomForTwoHandRows"
        :table-layout="resolvedTableLayout"
        :hand-layout="resolvedHandLayout"
        :listening-hints="boardListeningHints"
        :accepted-state-revision="acceptedStateRevision"
        :declaration-marks="declarationMarks"
        :my-seat-id="mySeatId"
        :can-discard="canDiscard"
        :actions="availableActions"
        :can-act="canAct"
        :is-current-turn="isMyTurn"
        :response-phase="state?.responsePhase || ''"
        :interaction-paused-message="interactionPausedMessage"
        :deferred-chi-pending="Boolean(pendingDeferredChiIntent)"
        :deferred-grab-pending="Boolean(pendingDeferredGrab)"
        :decision-untimed="decisionTimer.untimed"
        :decision-timer-total-ms="decisionTimer.totalMs"
        :decision-timer-ends-at="decisionTimer.endsAt"
        :decision-key="decisionTimer.decisionKey"
        :legal-discard-card-ids="decisionTimer.legalDiscardCardIds"
        :action-feedback="actionFeedback"
        :ultra-compact="isUltraCompactViewport"
        :paper-table="displayPreferences.skin === 'puxian-house'"
        :own-card-mode="resolvedOwnCardMode"
        :table-card-mode="resolvedTableCardMode"
        :seat-direction="displayPreferences.seatDirection"
        :reduce-motion="displayPreferences.reduceMotion"
        :show-card-color-assist="showCardColorAssist"
        :viewport-transformed="isRotatedPhonePortrait || hasViewportHinge"
        :viewport-transform-key="`${viewportWidth}x${viewportHeight}:${viewportLeft},${viewportTop}:${isRotatedPhonePortrait ? 'rotated' : 'native'}`"
        :quick-phrase="quickPhrase"
        :show-listening="displayPreferences.showListening"
        :group-hand="groupHand"
        :double-click-discard="displayPreferences.seniorMode ? displayPreferences.seniorDoubleClickDiscard : displayPreferences.doubleClickDiscard"
        :send-discard="sendDiscardCard"
        @submit-action="onPanelSubmit"
      >
        <template #guidance="decision">
          <ContextHint v-if="currentHint && !tutorial" :concept="currentHint" :text="contextHintText" @dismiss="dismissContextHintAndRestoreFocus" @disable="disableContextHintsAndRestoreFocus" />
          <TutorialGuide
            v-if="tutorial"
            :step="tutorial.step"
            :track="tutorial.track"
            :actions="availableActions"
            :can-act="decision.canAct"
            :can-discard="decision.canDiscard"
            :response-phase="state?.responsePhase || ''"
            @next="sendTutorialCommand('next')"
            @restart="sendTutorialCommand('restart')"
          />
        </template>
        <template #declaration>
          <DeclarationPanel
            v-if="shouldShowDeclarePanel"
            embedded
            :hand="privateHand"
            :first-practice-intro="firstPracticeIntroActive"
            :step="mePlayer?.declarationStep || 'fish'"
            @marks="declarationMarks = $event"
            :submitted="isDeclareSubmitted"
            :hand-ready="privateHandSynchronized"
            :seconds-left="declareSecondsLeft"
            :progress-percent="declareProgressPercent"
            :server-error="declareError"
            :connection-ready="connected"
            :compact="isCompactViewport"
            :ultra-compact="isUltraCompactViewport"
            :card-mode="resolvedOwnCardMode"
            :untimed="decisionTimer.untimed"
            :decision-key="decisionTimer.decisionKey"
            @submit-fish="submitFishDeclaration"
            @submit-kongs="submitKongDeclaration"
          />
        </template>
      </GameBoard>
    </template>

    <InviteLinkFallbackDialog
      v-if="inviteCopyFallbackUrl"
      :url="inviteCopyFallbackUrl"
      @close="closeInviteCopyFallback"
    />

    <FriendInviteQrDialog
      v-if="inviteQrUrl"
      :url="inviteQrUrl"
      :room-id="inviteQrRoomId"
      @close="closeInviteQr"
    />

    <PwaInstallDialog
      v-if="pwaInstallGuide"
      :guide="pwaInstallGuide"
      @close="closePwaInstallGuide"
    />


    <div v-if="showEndPanel" class="hu-mask">
      <div
        ref="settlementPanelRef"
        class="hu-panel"
        data-testid="settlement-panel"
        role="dialog"
        aria-labelledby="settlement-panel-title"
        :aria-busy="!settlementReady"
        tabindex="-1"
      >
        <div class="settlement-fixed-head">
          <div class="settlement-heading">
            <h2 id="settlement-panel-title">{{ endPanelTitle }}</h2>
            <SettlementFeedback
              v-if="settlementReady && !tutorial && activeRoomId !== 'offline-practice' &&
                (state?.roomMode === 'friends' || state?.roomMode === 'match')"
              :key="activeRoomId + '-' + settlementRoundNumber"
              ref="settlementFeedback"
            />
          </div>
          <div v-if="!settlementReady" class="settlement-loading" data-testid="settlement-loading" role="status" aria-live="polite">
            <strong>正在整理本局得分…</strong>
            <span>请稍候，结算完成后才能开始下一局。</span>
          </div>
          <div v-else class="round-overview" data-testid="round-overview" role="status" aria-live="polite">
            <small v-if="isCumulativeSettlement" class="round-number">本桌第 {{ settlementRoundNumber }} 局</small>
            <strong>{{ roundOutcomeText }}</strong>
            <span v-if="mySettlementPlayer">
              你本局 <b :class="scoreToneClass(mySettlementPlayer.totalScore)">{{ signedScore(mySettlementPlayer.totalScore) }}分</b>
            </span>
            <span v-if="isCumulativeSettlement && mySettlementPlayer" class="cumulative-overview">
              你本桌累计
              <b :class="scoreToneClass(mySettlementPlayer.cumulativeScore)">{{ signedScore(mySettlementPlayer.cumulativeScore) }}分</b>
            </span>
            <small class="settlement-overview-help">你的结果排在最前面，点击玩家可查看牌和得分明细。</small>
            <div v-if="finalMeld" class="winning-slip" data-testid="winning-slip" role="group" aria-label="最后成组的牌">
              <span class="winning-slip-caption">收进{{ getCardLabelText(finalMeld[0]) }}成组</span>
              <span v-for="(card, index) in finalMeld" :key="card.id" class="slip-face" role="img"
                :data-color="getCardFaceColor(card)" :data-incoming="index === 0 || undefined" :data-card-id="card.id"
                :aria-label="getCardAccessibleText(card) + (index === 0 ? '，最后收进的牌' : '')">
                {{ getCardFaceColorText(card) }}<b>{{ getCardFaceText(card) }}</b>
              </span>
            </div>
          </div>
        </div>

        <div
          v-if="settlementReady"
          class="settlement-scroll-region"
          data-testid="settlement-scroll-region"
          role="region"
          aria-label="各家结算与计分明细"
          tabindex="0"
        >
          <p v-if="!derivedWinnerId">{{ endSummary }}</p>
          <p v-if="tutorial" class="practice-intro-note" data-testid="tutorial-practice-intro">
            正式牌局每家发 20 张，庄家发 21 张。手里有鱼、暗坎时，开局会请你确认；没有候选就跳过。
          </p>
          <p v-else-if="showPracticeIntroSettlement" class="practice-intro-note" data-testid="practice-settlement-intro">
            胡牌含鱼或开时算大胡，胡牌分翻倍，否则是小胡。其余三家按坎、开、鱼互付；流局时四家都参与互付。
          </p>
          <p v-if="roundDealerCard" class="end-global-info">本局定庄牌: {{ cardLabel(roundDealerCard) }}</p>

          <section v-if="settlementPlayers.length" class="settlement settlement-player-section">
            <h3>各家结算</h3>
            <div class="settlement-list">
              <details
                v-for="p in orderedSettlementPlayers"
                :key="`settle-${p.clientId}`"
                class="settlement-item"
                :class="{ winner: isSettlementWinner(p) }"
                :open="!isCompactViewport"
              >
                <summary class="settlement-head" data-testid="settlement-player-summary">
                  <span class="settlement-person">
                    <strong class="settlement-name">
                      {{ p.name }}<PlayerStatusIcon v-if="p.isConfiguredBot" :is-configured-bot="true" /><span v-if="p.clientId === mySeatId">（你）</span><span v-if="isSettlementWinner(p)"> · 赢家</span>
                    </strong>
                    <small class="settlement-meta">
                      手牌 {{ p.hand.length }} 张 · 流水 {{ p.discardCount }} 张
                    </small>
                  </span>
                  <span class="settlement-result">
                    <small v-if="isCumulativeSettlement" class="score-caption">本局</small>
                    <strong class="score-total" :class="scoreToneClass(p.totalScore)">{{ signedScore(p.totalScore) }}分</strong>
                    <small v-if="isCumulativeSettlement" class="cumulative-total" :class="scoreToneClass(p.cumulativeScore)">
                      累计 {{ signedScore(p.cumulativeScore) }}分
                    </small>
                    <small class="settlement-toggle-label" aria-hidden="true">
                      <span class="settlement-toggle-closed">查看明细</span>
                      <span class="settlement-toggle-open">收起明细</span>
                    </small>
                  </span>
                </summary>

                <div class="settlement-item-body">
                  <div class="settlement-zone">
                    <p class="zone-title">牌组区</p>
                    <div class="settlement-group-list" v-if="settlementGroupBlocks(p).length">
                      <div
                        v-for="group in settlementGroupBlocks(p)"
                        :key="`settle-group-${p.clientId}-${group.id}`"
                        class="settlement-group"
                        :class="group.tone"
                      >
                        <span v-if="group.badge" class="settlement-group-badge">{{ group.badge }}</span>
                        <div class="settlement-cards compact">
                          <CardComp
                            v-for="card in group.cards"
                            :key="`settle-e-${p.clientId}-${group.id}-${card.id}`"
                            :card="card"
                            size="sm"
                            :mode="settlementTableCardMode"
                          />
                        </div>
                      </div>
                    </div>
                    <p v-else class="settlement-empty">（无）</p>
                  </div>

                  <div class="settlement-zone">
                    <p class="zone-title">手牌区</p>
                    <div class="settlement-group-list" v-if="settlementHandBlocks(p).length">
                      <div
                        v-for="group in settlementHandBlocks(p)"
                        :key="`settle-hand-${p.clientId}-${group.id}`"
                        class="settlement-group"
                        :class="group.tone"
                      >
                        <span v-if="group.badge" class="settlement-group-badge">{{ group.badge }}</span>
                        <div class="settlement-cards compact">
                          <CardComp
                            v-for="card in group.cards"
                            :key="`settle-hg-${p.clientId}-${group.id}-${card.id}`"
                            :card="card"
                            size="sm"
                            :mode="settlementHandCardMode(p.clientId)"
                          />
                        </div>
                      </div>
                    </div>
                    <div class="settlement-cards" v-else-if="p.hand.length">
                      <CardComp
                        v-for="card in p.hand"
                        :key="`settle-${p.clientId}-${card.id}`"
                        :card="card"
                        size="sm"
                        :mode="settlementHandCardMode(p.clientId)"
                      />
                    </div>
                    <p v-else class="settlement-empty">（无手牌）</p>
                  </div>

                  <div class="score-breakdown">
                    <p class="zone-title">分数明细</p>
                    <p v-if="!settlementScoreLines(p).length" class="settlement-empty">（无）</p>
                    <ul v-else>
                      <li v-for="line in settlementScoreLines(p)" :key="`score-${p.clientId}-${line.key}`">
                        {{ line.label }}：{{ signedScore(line.total) }}分
                      </li>
                    </ul>
                  </div>
                </div>
              </details>
            </div>
          </section>

          <section v-if="winnerSettlementPlayer && huCalculationLines.length" class="settlement scoring-explain">
            <h3>胡牌计分</h3>
            <div class="score-formula">
              <p>{{ participantDisplayName(winnerSettlementPlayer) }} {{ winnerSettlementPlayer.huType === "big" ? "大胡" : "小胡" }}：赢一家 {{ signedScore(winnerPerOpponentScore) }}分</p>
              <ul>
                <li v-for="line in huCalculationLines" :key="`hu-calc-${line.key}`">
                  {{ line.label }}：{{ signedScore(line.unit) }}分
                </li>
              </ul>
            </div>
          </section>

          <section v-if="remainingDeckPreview.length" class="settlement remaining-deck">
            <h3>留底牌堆前{{ remainingDeckPreview.length }}张</h3>
            <div class="settlement-cards">
              <CardComp
                v-for="card in remainingDeckPreview"
                :key="`remain-${card.id}`"
                :card="card"
                size="sm"
                :mode="settlementTableCardMode"
              />
            </div>
          </section>
        </div>

        <div class="end-actions">
          <template v-if="tutorial">
            <button class="primary" type="button" data-testid="tutorial-practice" :disabled="!settlementReady || enteringLobby" @click="finishTutorial('practice')">{{ hasSavedPractice ? "继续上次练习" : "自己练一局" }}</button>
            <button v-if="hasSavedPractice" class="ghost" type="button" data-testid="tutorial-new-practice"
              :disabled="!settlementReady || enteringLobby" @click="restartFrom = 'tutorial'">开始新局</button>
            <button class="ghost" type="button" data-testid="tutorial-invite" :disabled="!settlementReady || enteringLobby" @click="finishTutorial('invite')">邀请朋友</button>
            <button class="ghost" type="button" data-testid="tutorial-return-to-modes" :disabled="!settlementReady || enteringLobby" @click="finishTutorial('return')">返回玩法选择</button>
          </template>
          <template v-else-if="state?.roomMode === 'match'">
            <button
              v-if="matchReplaySecondsLeft"
              class="primary"
              type="button"
              data-testid="quick-continue"
              :disabled="!settlementReady || !connected || Boolean(quickExitPending) || settlementAcceptPending || mySettlementAccepted"
              @click="requestSettlementAccept"
            >{{ mySettlementAccepted ? "已选择同桌继续" : settlementAcceptPending ? "正在确认…" : "同桌继续" }}</button>
            <button
              :class="matchReplaySecondsLeft ? 'ghost' : 'primary'"
              type="button"
              data-testid="quick-rematch"
              :disabled="!settlementReady || Boolean(quickExitPending)"
              @click="rematchQuickTable"
            >
              {{ quickExitPending === "rematch" ? "正在换桌…" : "换桌重配" }}
            </button>
            <button
              class="ghost"
              type="button"
              data-testid="quick-return-to-modes"
              :disabled="!settlementReady || Boolean(quickExitPending)"
              @click="returnQuickMatchToModes"
            >返回玩法选择</button>
            <p v-if="matchReplaySecondsLeft" class="host-actions-hint settlement-choice-note" data-testid="quick-replay-status">
              <span aria-live="polite">{{ matchReplayCount ? `已有 ${matchReplayCount} 位选择继续` : "想和这桌牌友继续？" }}</span>
              · {{ matchReplaySecondsLeft }} 秒后截止
            </p>
          </template>
          <template v-else-if="state?.roomMode === 'practice'">
            <button
              ref="nextRoundTriggerRef"
              class="primary"
              type="button"
              data-testid="next-round-trigger"
              :disabled="!settlementReady || settlementTransitionPending !== null"
              @click="requestNextRound"
            >
              {{ !settlementReady
                ? "正在结算…"
                : settlementTransitionPending === "next_round"
                ? "正在开始下一局…"
                : "再练一局" }}
            </button>
            <button
              class="ghost"
              type="button"
              data-testid="practice-return-to-modes"
              :disabled="!settlementReady || settlementTransitionPending !== null"
              @click="returnPracticeToModeSelection"
            >返回玩法选择</button>
            <small v-if="settlementReady && activeRoomId === 'offline-practice'" class="host-actions-hint practice-feedback-hint">联网反馈请回大厅</small>
            <p
              v-if="settlementTransitionPending === 'next_round'"
              class="host-actions-hint"
              data-testid="settlement-transition-status"
              role="status"
              aria-live="polite"
            >下一局请求已发送，请稍候</p>
          </template>
          <template v-else-if="isHost">
            <button
              ref="nextRoundTriggerRef"
              class="primary"
              type="button"
              data-testid="next-round-trigger"
              :disabled="!settlementReady || settlementTransitionPending !== null"
              @click="requestNextRound"
            >
              {{ !settlementReady
                ? "正在结算…"
                : settlementTransitionPending === "next_round"
                ? "正在开始下一局…"
                : "同桌下一局" }}
            </button>
            <button
              ref="returnLobbyTriggerRef"
              class="ghost"
              type="button"
              data-testid="return-lobby-trigger"
              :disabled="!settlementReady || settlementTransitionPending !== null"
              @click="requestReturnLobby"
            >
              {{ settlementTransitionPending === "return_lobby" ? "正在返回房间大厅…" : "全桌返回大厅（房主）" }}
            </button>
            <p
              v-if="settlementTransitionPending"
              class="host-actions-hint"
              data-testid="settlement-transition-status"
              role="status"
              aria-live="polite"
            >整桌请求已发送，请稍候</p>
          </template>
          <template v-else>
            <button
              v-if="!mySettlementAccepted"
              type="button"
              class="primary"
              data-testid="settlement-mark-read"
              :disabled="!settlementReady || !connected || settlementAcceptPending"
              @click="requestSettlementAccept"
            >{{ settlementAcceptPending ? "正在确认…" : "我看完了" }}</button>
            <p class="host-actions-hint" data-testid="settlement-waiting-host" role="status">{{ mySettlementAccepted ? "已看完 · 等待房主开局" : "等待房主开始同桌下一局" }}</p>
          </template>
          <div v-if="state?.roomMode === 'friends'" class="settlement-friend-tools">
            <button class="ghost" type="button" data-testid="settlement-invite" :disabled="inviteActionPending !== null" @click="shareInviteLink()">邀请牌友</button>
            <button class="ghost" type="button" data-testid="settlement-exit" @click="gameToolsRef?.requestExit()">离开房间</button>
            <small>
              <span v-if="settlementReady" data-testid="friend-settlement-progress" role="status">已看完 {{ settlementReadCount }}/{{ players.length }} · </span>
              新牌友需等房主返回大厅后选座
            </small>
          </div>
        </div>
      </div>
    </div>

    <TableDialog v-if="restartFrom" id="practice-restart-dialog" title="放弃上次练习，重新发牌？"
      alert @close="restartFrom = null">
      <p>开始新局后，不能再继续上次练习。已完成的战绩会保留。</p>
      <div class="practice-restart-actions">
        <button type="button" @click="restartFrom = null">取消</button>
        <button type="button" class="primary" data-testid="confirm-practice-restart" @click="confirmPracticeRestart">放弃并开新局</button>
      </div>
    </TableDialog>

    <div
      v-if="confirmingNextRound"
      class="table-return-mask"
      data-testid="next-round-mask"
      @click.self="cancelNextRound"
    >
      <section
        ref="nextRoundDialogRef"
        class="table-return-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="next-round-title"
        aria-describedby="next-round-description"
        tabindex="-1"
        @keydown.esc.stop.prevent="cancelNextRound"
        @keydown.tab="trapNextRoundFocus"
      >
        <div class="table-return-symbol next-round" aria-hidden="true">续</div>
        <h2 id="next-round-title">现在开始下一局？</h2>
        <p id="next-round-description">{{ friendsStillReading.map((player) => player.name).join("、") }}{{ friendsStillReading.length ? "还在看结算。" : "" }}其他牌友会立即离开本局结算并进入下一局。</p>
        <div class="table-return-actions">
          <button ref="nextRoundCancelRef" type="button" data-testid="cancel-next-round" @click="cancelNextRound">继续看结算</button>
          <button class="primary" type="button" data-testid="confirm-next-round" @click="confirmNextRound">确认开始下一局</button>
        </div>
      </section>
    </div>

    <div
      v-if="confirmingReturnLobby"
      class="table-return-mask"
      data-testid="table-return-mask"
      @click.self="cancelReturnLobby"
    >
      <section
        ref="returnLobbyDialogRef"
        class="table-return-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="table-return-title"
        aria-describedby="table-return-description"
        tabindex="-1"
        @keydown.esc.stop.prevent="cancelReturnLobby"
        @keydown.tab="trapReturnLobbyFocus"
      >
        <div class="table-return-symbol" aria-hidden="true">↩</div>
        <h2 id="table-return-title">让全桌返回大厅？</h2>
        <p id="table-return-description">所有玩家都会离开本局结算，回到房间准备页。只有房主能执行这项操作。</p>
        <div class="table-return-actions">
          <button ref="returnLobbyCancelRef" type="button" data-testid="cancel-table-return" @click="cancelReturnLobby">继续看结算</button>
          <button class="danger" type="button" data-testid="confirm-table-return" @click="confirmReturnLobby">全桌返回大厅</button>
        </div>
      </section>
    </div>

    <div
      v-if="confirmingResumeAbandon"
      class="table-return-mask"
      data-testid="resume-abandon-mask"
      @click.self="cancelResumeAbandon"
    >
      <section
        ref="resumeAbandonDialogRef"
        class="table-return-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="resume-abandon-title"
        aria-describedby="resume-abandon-description"
        tabindex="-1"
        @keydown.esc.stop.prevent="cancelResumeAbandon"
        @keydown.tab="trapResumeAbandonFocus"
      >
        <div class="table-return-symbol" aria-hidden="true">↩</div>
        <h2 id="resume-abandon-title">{{ syncCancelDialogCopy.title }}</h2>
        <p id="resume-abandon-description">{{ syncCancelDialogCopy.description }}</p>
        <div class="table-return-actions">
          <button ref="resumeAbandonCancelRef" type="button" data-testid="cancel-resume-abandon" @click="cancelResumeAbandon">{{ syncCancelDialogCopy.keepLabel }}</button>
          <button class="danger" type="button" data-testid="confirm-resume-abandon" @click="confirmResumeAbandon">{{ syncCancelDialogCopy.confirmLabel }}</button>
        </div>
      </section>
    </div>

    <AppUpdateDialog v-if="appUpdateOpen" :description="appUpdateDescription" @close="cancelAppUpdate" @confirm="reloadForOfflineUpdate" />

    <NicknameDialog v-if="nicknameDialogOpen" :nickname="entryName" :history="nicknameHistory"
      @save="saveNickname" @close="closeNicknameDialog" @randomize="nicknameDraftRandom = generateRandomNickname()" :random-name="nicknameDraftRandom" />

    <div v-if="showRules" class="rules-mask" @click.self="closeRules()">
      <div
        ref="rulesPanelRef"
        class="rules-panel"
        data-testid="rules-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rules-panel-title"
        tabindex="-1"
        @keydown.esc.stop.prevent="closeRules()"
        @keydown.tab="trapRulesFocus"
      >
        <div class="rules-head">
          <div>
            <p class="rules-kicker">玩家速查</p>
            <h2 id="rules-panel-title">四色牌规则</h2>
            <p class="rules-slogan">象棋魂·麻将韵·纸牌趣——四色牌，一局见真章！</p>
          </div>
          <button ref="rulesCloseButtonRef" class="ghost" data-testid="close-rules" @click="closeRules()">关闭</button>
        </div>

        <div
          v-if="settingsDecisionActive"
          class="rules-decision-reminder"
          data-testid="rules-decision-reminder"
          role="status"
          aria-live="polite"
        >
          <span><strong>轮到你操作</strong> · {{ settingsDecisionTimeText }}</span>
          <button type="button" data-testid="rules-return-to-decision" @click="returnToDecisionFromRules">
            {{ isDeclaring ? "返回声明" : "返回出牌" }}
          </button>
        </div>

        <p
          v-else-if="collectiveDecisionClock"
          class="rules-decision-reminder"
          data-testid="rules-collective-countdown"
        >全局响应 · {{ collectiveDecisionClock }}</p>

        <RulesGuide class="rules-content" :phase="state?.phase" />
      </div>
    </div>
  </main>
</template>

<script setup lang="ts">
import LoginPage from "./components/LoginPage.vue";
import ContextHint from "./components/ContextHint.vue";
import { useInviteActions } from "./composables/useInviteActions";
import { useContextHints, type HintConcept } from "./composables/useContextHints";
import TableDialog from "./components/TableDialog.vue";
import TutorialGuide from "./components/TutorialGuide.vue";
import { openProductSession, beginProductMode, readyProductMode, failProductMode, trackProductEvent, productVisitId } from "@/utils/productAnalytics";
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import CardComp from "@/components/Card.vue";
import PlayerStatusIcon from "@/components/PlayerStatusIcon.vue";
import ConnectionStatus from "@/components/ConnectionStatus.vue";
import RulesGuide from "@/components/RulesGuide.vue";
import DeclarationPanel from "@/components/DeclarationPanel.vue";
import GameBoard from "@/components/GameBoard.vue";
import SettlementFeedback from "@/components/SettlementFeedback.vue";
import GameTools from "@/components/GameTools.vue";
import InviteLinkFallbackDialog from "@/components/InviteLinkFallbackDialog.vue";
import LobbyPage from "@/components/LobbyPage.vue";
import NicknameDialog from "@/components/NicknameDialog.vue";
import PwaInstallDialog from "@/components/PwaInstallDialog.vue";
import { useRoomRecovery } from "@/composables/useRoomRecovery";
import { useRoomNavigation } from "@/composables/useRoomNavigation";
import { useRoomLifecycle, type StartingRoomMode } from "@/composables/useRoomLifecycle";
import { useLobbyPresentation, lobbyModes, type LobbyModeId } from "@/composables/useLobbyPresentation";
import { useSettlement } from "@/composables/useSettlement";
import { useDisplayPreferences } from "@/composables/useDisplayPreferences";
import { useInstallGuide } from "@/composables/useInstallGuide";
import AppUpdateDialog from "@/components/AppUpdateDialog.vue";
import { useOfflineReadiness } from "@/composables/useOfflineReadiness";
import { sessionAudioMuted } from "@/composables/sessionAudio";
import { usePaperSounds } from "@/composables/usePaperSounds";
import { useResponsiveViewport } from "@/composables/useResponsiveViewport";
import { useRoom } from "@/composables/useRoom";
import { useEntryProfile, ENTRY_NAME_KEY } from "@/composables/useEntryProfile";
import { isScreenWakeLockSupported, useScreenWakeLock } from "@/composables/useScreenWakeLock";
import { useTurnAlert } from "@/composables/useTurnAlert";
import { collectiveCountdownText, collectiveWaitingText, publicCollectiveCountdown } from "@/utils/decisionClock";
import { isPrivateHandSynchronized } from "@/utils/privateHandReadiness";
import { resolveTableLayout } from "@/utils/appearance";
import { hasPersistentBrowserStorage, readStoredValue, writeStoredValue } from "@/utils/safeStorage";
import type {
  ActionRequest,
  AvailableAction,
  Card,
  CardDisplayMode,
  RenderedCardMode,
  RoomStateSnapshot,
} from "@/types/game";
import { getCardAccessibleText, getCardFaceColor, getCardFaceColorText, getCardFaceText, getCardLabelText } from "@/utils/cardText";
import { getDisplayedTurnPlayerId, getRoundKey } from "@/utils/gameFlowPresentation";

const FriendInviteQrDialog = defineAsyncComponent(
  () => import("@/components/FriendInviteQrDialog.vue"),
);

const browserStoragePersistent = hasPersistentBrowserStorage();
const { canOfferPwaInstall, pwaInstallGuide, requestPwaInstall, closePwaInstallGuide } = useInstallGuide({
  onError: message => { globalError.value = message; },
  onNotice: showGlobalNotice,
  onGuideClosed: () => { decisionControlFocusPending = false; },
});
const {
  offlineReadinessState,
  offlineReadinessLabel,
  offlineUpdateAvailable,
  reloadForOfflineUpdate,
} = useOfflineReadiness();

const { guestProfile, refreshGuestProfileAfterSettlement, updateGuestProfileNickname, guestProfileSummary, storedEntryNameAtBoot, nicknameHistoryAtBoot, entryName, nicknameHistory, nicknameDialogOpen, nicknameDraftRandom, generateRandomNickname, writeNicknameHistory, openNicknameDialog, closeNicknameDialog, saveNickname } = useEntryProfile({ browserStoragePersistent, canChangeName: () => !hasLobbySession.value && !enteringLobby.value });

const {
  connect,
  startOfflinePractice,
  hasSavedPractice, practiceStrength, localPracticeStats, setPracticeStrength, offlineProgressPersistent,
  connected,
  connectionState,
  reconnectAttempt,
  retryConnection,
  mySeatId,
  activeRoomId,
  state,
  players,
  privateHand,
  acceptedStateRevision,
  publicSnapshotReady,
  listeningHints,
  quickPhrase,
  quickPhraseMuted,
  availableActions,
  huResult,
  roundResult,
  debugApplied,
  joinError,
  declareError,
  actionLogs,
  actionFeedback,
  matchClockSync,
  decisionTimer,
  clearActionLogs,
  debugSetup,
  tutorial,
  sendTutorialCommand,
  sendAction,
  sendDiscardCard,
  declareFish,
  declareKongs,
  startGame,
  nextRound,
  acceptSettlement,
  returnLobby,
  dissolveRoom,
  setScoringMode,
  setLobbyReady,
  setAutoPlay,
  debugApplyRoomSnapshot,
  debugAdvanceOfflinePracticeAsBot,
  leaveRoom,
  friendSeatInbox,
  sendFriendSeat,
  claimSeat,
  addBot,
  fillBots,
  updateBot,
  removeSeat,
  sendQuickPhrase,
  setQuickPhraseMuted,
} = useRoom("玩家");

type LocalTestBridgeWindow = Window & {
  __siseLocalTest?: {
    setupScenario: (scenario: string) => void;
    getLastResult: () => {
      scenario: string;
      ok: boolean;
      ts: number;
      actions?: AvailableAction[];
    } | null;
    submitAction: (request: ActionRequest) => void;
    applyRoomSnapshot: (
      patch: Partial<RoomStateSnapshot> & Record<string, unknown>,
      source?: "schema" | "explicit",
    ) => void;
    getRoomState: () => RoomStateSnapshot | null;
    getRoundResult: () => typeof roundResult.value;
    getDecisionTimer: () => typeof decisionTimer.value;
    getDeferredChiDebug: () => unknown;
    setPrivateHandReadyOverride: (ready: boolean | null) => void;
    setListeningHintsOverride: (hints: typeof listeningHints.value) => void;
    advanceOfflinePracticeAsBot: () => boolean;
    startServerPractice: () => void;
    offerAppUpdate: () => void;
  };
};

const localTestPrivateHandReadyOverride = ref<boolean | null>(null);
const localTestListeningHintsOverride = ref<typeof listeningHints.value>(null);
const boardListeningHints = computed(() => {
  const override = localTestListeningHintsOverride.value;
  if (!override || override.decisionKey !== decisionTimer.value.decisionKey) return listeningHints.value;
  // Local layout fixtures must not invent authoritative revisions or race
  // real private-state recovery. Their lifetime is one real decision only.
  return { ...override, stateRevision: acceptedStateRevision.value };
});
watch(() => decisionTimer.value.decisionKey, () => { localTestListeningHintsOverride.value = null; });

function installLocalTestBridge(): void {
  const query = new URLSearchParams(window.location.search);
  const localHost = window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost";
  if (!localHost || query.get("e2eDebug") !== "1") {
    return;
  }
  (window as LocalTestBridgeWindow).__siseLocalTest = {
    setupScenario: (scenario) => debugSetup(scenario),
    getLastResult: () => debugApplied.value,
    submitAction: (request) => sendAction(request),
    applyRoomSnapshot: (patch, source) => debugApplyRoomSnapshot(patch, source),
    getRoomState: () => state.value,
    getRoundResult: () => roundResult.value,
    getDecisionTimer: () => decisionTimer.value,
    getDeferredChiDebug: () => ({ intent: pendingDeferredChiIntent.value, actions: availableActions.value, handReady: privateHandSynchronized.value, feedback: actionFeedback.value, stateRevision: acceptedStateRevision.value }),
    setPrivateHandReadyOverride: (ready) => {
      localTestPrivateHandReadyOverride.value = ready;
    },
    setListeningHintsOverride: (hints) => {
      localTestListeningHintsOverride.value = hints;
    },
    advanceOfflinePracticeAsBot: () => debugAdvanceOfflinePracticeAsBot(),
    startServerPractice: () => void startPracticeLobby(),
    offerAppUpdate: () => { offlineUpdateAvailable.value = true; },
  };
}

function removeLocalTestBridge(): void {
  localTestPrivateHandReadyOverride.value = null;
  delete (window as LocalTestBridgeWindow).__siseLocalTest;
}

const entryInviteRoomId = ref(new URLSearchParams(window.location.search).get("roomId")?.trim() || "");
const enteringLobby = ref(false);
const enteredFrontLobby = ref(false);
const restoringStoredSession = ref(false);
const joiningFriendInvite = ref(false);
const startingRoomMode = ref<StartingRoomMode>(null);
const pendingPracticeAutoStart = ref(false);
const roundStartPending = ref(false);
let roundStartReceiptTimer: number | null = null;
const seatClaimPending = ref<number | null>(null);
let seatClaimReceiptTimer: number | null = null;
const lobbyReadyPending = ref<boolean | null>(null);
let lobbyReadyReceiptTimer: number | null = null;
const selectedLobbyMode = ref<LobbyModeId>("practice_bots");
watch(state, (nextState) => {
  if (nextState && startingRoomMode.value !== null) {
    startingRoomMode.value = null;
  }
});
const isWaiting = computed(() => state.value?.phase === "waiting");
const isDeclaring = computed(() => state.value?.phase === "declaring");
const isPlaying = computed(() => state.value?.phase === "playing");
const isEnded = computed(() => state.value?.phase === "ended");
const isHost = computed(() => Boolean(mySeatId.value) && state.value?.hostPlayerId === mySeatId.value);
const mePlayer = computed(() => players.value.find((player) => player.clientId === mySeatId.value) ?? null);
const hasLobbySession = computed(() => Boolean(connected.value || state.value || mySeatId.value));
const isConnectingWithoutState = computed(
  () =>
    !state.value &&
    enteredFrontLobby.value &&
    (restoringStoredSession.value ||
      connectionState.value === "connecting" ||
      connectionState.value === "reconnecting" ||
      connectionState.value === "retry_wait" ||
      (connectionState.value === "offline" && Boolean(activeRoomId.value || startingRoomMode.value || entryInviteRoomId.value)) ||
      connectionState.value === "closed"),
);
const showEntry = computed(() => !enteredFrontLobby.value && !hasLobbySession.value);
const showSyncingScreen = computed(
  () => !state.value && (hasLobbySession.value || isConnectingWithoutState.value),
);
const showModeLobby = computed(() => {
  if (showSyncingScreen.value) {
    return false;
  }
  return isWaiting.value || (enteredFrontLobby.value && !state.value);
});
const showGameTools = computed(() => isDeclaring.value || isPlaying.value || isEnded.value);
const lobbyRecordSummary = computed(() => !guestProfile.value?.roundsPlayed && localPracticeStats.value.rounds
  ? `本机练习 ${localPracticeStats.value.rounds} 局`
  : guestProfileSummary.value);
const appUpdateOpen = ref(false);
let appUpdateTrigger: HTMLElement | null = null;
const appUpdateDescription = computed(() => activeRoomId.value !== "offline-practice"
  ? "刷新时会短暂离开牌桌。页面重新打开后会尝试恢复原来的座位。"
  : offlineProgressPersistent.value
    ? "当前进度已保存在本机，刷新后会自动继续练习。"
    : "浏览器未能长期保存当前进度。刷新后，当前练习可能丢失。");

function requestAppUpdate(event: MouseEvent): void {
  if (!(isDeclaring.value || isPlaying.value || hasLobbySession.value && !isEnded.value)) {
    reloadForOfflineUpdate();
    return;
  }
  appUpdateTrigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  appUpdateOpen.value = true;
}

async function cancelAppUpdate(): Promise<void> {
  appUpdateOpen.value = false;
  const trigger = appUpdateTrigger;
  appUpdateTrigger = null;
  await nextTick();
  trigger?.focus();
}
const {
  canPressStartGame,
  canStartSelectedMode,
  lobbyTitle,
  lobbySubtitle,
  lobbyStartLabel,
  lobbyStartHint,
  nowMs,
  matchSecondsLeft
} = useLobbyPresentation({ state, players, connected, mySeatId, matchClockSync, isWaiting, isHost, mePlayer, hasLobbySession, enteringLobby, roundStartPending, selectedLobbyMode, pendingPracticeAutoStart, lobbyReadyPending });
const hasFriendInvite = computed(() => Boolean(entryInviteRoomId.value));

const displayTurnPlayerId = computed(() => {
  return getDisplayedTurnPlayerId({
    responsePhase: state.value?.responsePhase,
    pendingReceiverId: state.value?.pendingReceiverId,
    currentTurnPlayerId: state.value?.currentTurnPlayerId,
    currentPlayerId: state.value?.currentPlayerId,
    playerIds: players.value.map((player) => player.clientId),
  });
});
const isMyTurn = computed(() => {
  if (!mySeatId.value || displayTurnPlayerId.value !== mySeatId.value) {
    return false;
  }
  const me = players.value.find((x) => x.clientId === mySeatId.value);
  return !Boolean(me?.isBot || me?.isAutoPlay);
});

const openingDealActive = computed(
  () =>
    isPlaying.value &&
    /^DEALER\s+\S+/.test(String(state.value?.lastAction ?? "")) &&
    Number(state.value?.responseEndsAt ?? 0) > nowMs.value,
);
const tablePresentationActive = computed(() => Number(state.value?.presentationUntil ?? 0) > nowMs.value + Number(state.value?.presentationClockOffsetMs ?? 0));
const currentActionSubmissionLocked = computed(() => Boolean(
  decisionTimer.value.decisionKey &&
  actionFeedback.value?.decisionKey === decisionTimer.value.decisionKey &&
  (actionFeedback.value.status === "pending" || actionFeedback.value.status === "received"),
));
const hasAvailableAction = computed(() =>
  availableActions.value.some((action) => action.enabled || action.deferred),
);
const actionWindowActive = computed(
  () =>
    connected.value &&
    !mePlayer.value?.isAutoPlay &&
    !openingDealActive.value &&
    !tablePresentationActive.value &&
    isPlaying.value &&
    hasAvailableAction.value &&
    !currentActionSubmissionLocked.value,
);
const discardWindowActive = computed(
  () =>
    connected.value &&
    !mePlayer.value?.isAutoPlay &&
    !openingDealActive.value &&
    !tablePresentationActive.value &&
    isPlaying.value &&
    isMyTurn.value &&
    state.value?.responsePhase === "local_draw" &&
    !hasAvailableAction.value &&
    !currentActionSubmissionLocked.value,
);
type DecisionAttention = "action" | "discard" | "none";
const decisionAttention = computed<DecisionAttention>(() => {
  if (actionWindowActive.value) return "action";
  if (discardWindowActive.value) return "discard";
  return "none";
});
const pendingActionDecision = computed(() => decisionAttention.value === "action");
const pendingDiscardDecision = computed(() => decisionAttention.value === "discard");
const privateHandSynchronized = computed(() => {
  if (localTestPrivateHandReadyOverride.value !== null) {
    return localTestPrivateHandReadyOverride.value;
  }
  return isPrivateHandSynchronized(state.value, mySeatId.value, privateHand.value.length);
});
const canAct = computed(() => pendingActionDecision.value && privateHandSynchronized.value);
const canDiscard = computed(() => pendingDiscardDecision.value && privateHandSynchronized.value);
const firstPracticeIntroActive = computed(() =>
  state.value?.roomMode === "practice" && !tutorial.value && contextHintsEnabled.value && practiceIntro.value === "pending",
);
const hintConcepts = computed<HintConcept[]>(() => {
  if (tutorial.value || !connected.value || !privateHandSynchronized.value || openingDealActive.value || tablePresentationActive.value) return [];
  if (isDeclaring.value && !mePlayer.value?.declaredReady) {
    return firstPracticeIntroActive.value ? [] : [mePlayer.value?.declarationStep === "fish" ? "fish" : "kan"];
  }
  if (!isPlaying.value) return [];
  const concepts: HintConcept[] = [];
  const target = state.value?.responseCard;
  if (firstPracticeIntroActive.value && canAct.value && state.value?.responsePhase === "local_draw"
    && target?.source === "draw" && (target.type === "jiang" || target.color === "gold")
    && availableActions.value.some(item => item.action === "chi" && item.enabled && !item.deferred)) {
    concepts.push("practiceSpecial");
  }
  if (availableActions.value.some(item => item.action === "chi" && Boolean(item.deferred))) concepts.push("earlyChi");
  for (const action of ["hu", "kai", "peng", "chi"] as const) {
    if (availableActions.value.some(item => item.action === action && item.enabled && !item.deferred)) concepts.push(action);
  }
  if (availableActions.value.some(item => item.action === "pass" && item.enabled && !item.deferred)) concepts.push(state.value?.responsePhase === "local_upper" ? "grab" : "pass");
  if (canDiscard.value && (mePlayer.value?.declaredKongs ?? 0) > 0) concepts.push("kan");
  if (canDiscard.value && (mePlayer.value?.generalArea?.length ?? 0) > 0) concepts.push("general");
  return concepts;
});
const {
  enabled: contextHintsEnabled, practiceIntro, current: currentHint, text: contextHintText,
  dismiss: dismissContextHint, acknowledge: acknowledgeContextHint, setEnabled: setContextHintsEnabled,
  preparePracticeIntro, completePracticeIntro, reset: resetContextHints,
} = useContextHints(hintConcepts, computed(() => decisionTimer.value.decisionKey));

function focusHintDecisionControl(concept: HintConcept | null): void {
  const action = concept === "grab" || concept === "pass"
    ? "pass"
    : concept === "earlyChi" || concept === "practiceSpecial"
      ? "chi"
      : concept === "hu" || concept === "kai" || concept === "peng" || concept === "chi"
        ? concept
        : "";
  const target = action
    ? document.querySelector<HTMLButtonElement>(`[data-testid='action-${action}']:not(:disabled)`)
    : null;
  if (target) {
    target.focus({ preventScroll: true });
    return;
  }
  focusReadyGameControl();
}

function dismissContextHintAndRestoreFocus(): void {
  const concept = currentHint.value;
  dismissContextHint();
  void nextTick(() => focusHintDecisionControl(concept));
}

function disableContextHintsAndRestoreFocus(): void {
  const concept = currentHint.value;
  setContextHintsEnabled(false);
  void nextTick(() => focusHintDecisionControl(concept));
}

const interactionPausedMessage = computed(() => {
  if (connected.value) {
    if (mePlayer.value?.isAutoPlay && (isDeclaring.value || isPlaying.value)) {
      return "机器人正在替你操作，可在顶部取消托管";
    }
    if (
      isPlaying.value &&
      (pendingActionDecision.value || pendingDiscardDecision.value) &&
      !privateHandSynchronized.value
    ) {
      return "正在同步手牌，请稍候";
    }
    return "";
  }
  if (!isPlaying.value && !isDeclaring.value) {
    return "";
  }
  if (connectionState.value === "offline") {
    return "网络已断开，联网后自动恢复";
  }
  if (connectionState.value === "failed") {
    return "连接失败，请点上方立即重试";
  }
  if (connectionState.value === "closed") {
    return joinError.value || "原牌局已经关闭，请退出后重新开始";
  }
  if (connectionState.value === "retry_wait") {
    return "暂时未连上，系统会继续重试";
  }
  return "网络不稳定，正在恢复牌局，请稍候";
});
type DeferredChiIntent = {
  roundKey: string;
  targetCardId: string;
  targetSource: "upper" | "draw";
  responseOwnerId: string;
  candidateId: string;
  collectiveDecisionKey: string;
};
const pendingDeferredChiIntent = ref<DeferredChiIntent | null>(null);
const pendingDeferredGrab = ref<Omit<DeferredChiIntent, "candidateId"> | null>(null);
const candidateTargetCard = computed<Card | null>(() => {
  return (state.value?.responseCard ?? state.value?.targetCard ?? state.value?.publicDiscardPile?.[0] ?? null) as Card | null;
});
const isPendingSpecialCard = computed(() => {
  const card = candidateTargetCard.value;
  return Boolean(card && (card.color === "gold" || card.type === "jiang"));
});
const viewportGeometryBusy = ref(false);
const {
  effectiveHeight,
  effectiveWidth,
  hasViewportHinge,
  isCompactViewport,
  isLegacyCompactViewport,
  isRoomyTouchViewport,
  roomForTwoHandRows,
  isRotatedPhonePortrait,
  isUltraCompactViewport,
  viewportHeight,
  viewportWidth,
  viewportLeft,
  viewportTop,
} = useResponsiveViewport(viewportGeometryBusy);
const groupHand = ref(false);
watch(isPlaying, playing => { if (!playing) groupHand.value = false; });
const { displayPreferences, showCardColorAssist } = useDisplayPreferences();
const resolvedTableLayout = ref(resolveTableLayout(displayPreferences.value.tableLayout, effectiveWidth.value, effectiveHeight.value));
watch(() => [displayPreferences.value.tableLayout, effectiveWidth.value, effectiveHeight.value] as const, ([layout, width, height], _, onCleanup) => {
  const timer = setTimeout(() => { resolvedTableLayout.value = resolveTableLayout(layout, width, height); }, 180);
  onCleanup(() => clearTimeout(timer));
});
const layoutRecommendationDismissed = ref(readStoredValue("sise_compact_recommendation_dismissed_v1") === "1");
const showSmallScreenRecommendation = computed(() =>
  resolveTableLayout("adaptive", effectiveWidth.value, effectiveHeight.value) === "compact" && displayPreferences.value.tableLayout === "classic"
  && !layoutRecommendationDismissed.value && (showEntry.value || showModeLobby.value)
  && !isConnectingWithoutState.value && !isEnded.value,
);
function dismissLayoutRecommendation() {
  layoutRecommendationDismissed.value = true;
  writeStoredValue("sise_compact_recommendation_dismissed_v1", "1");
}
function acceptCompactLayout() {
  displayPreferences.value.tableLayout = "compact";
  dismissLayoutRecommendation();
}

watch(() => displayPreferences.value.skin, skin => { document.documentElement.dataset.skin = skin; }, { immediate: true });
const resolvedHandLayout = computed<"single" | "paged">(() => {
  if (displayPreferences.value.seniorMode) return "paged";
  const layout = displayPreferences.value.handLayout;
  if (layout !== "adaptive") return layout;
  const narrow = effectiveWidth.value < 600 || (effectiveWidth.value < 760 && effectiveHeight.value <= 500);
  return narrow ? "paged" : "single";
});
function resolveCardDisplayMode(mode: CardDisplayMode, atTable = false): RenderedCardMode {
  if (displayPreferences.value.seniorMode) return "large";
  if (mode !== "adaptive") return mode;
  if (atTable && displayPreferences.value.skin === "puxian-house" && !isUltraCompactViewport.value) return "long";
  return isCompactViewport.value ? "large" : "long";
}
const resolvedOwnCardMode = computed(() => resolveCardDisplayMode(displayPreferences.value.ownCards, true));
const resolvedTableCardMode = computed(() => resolveCardDisplayMode(displayPreferences.value.tableCards, true));
const settlementOwnCardMode = computed(() => resolveCardDisplayMode(displayPreferences.value.ownCards));
const settlementTableCardMode = computed(() => resolveCardDisplayMode(displayPreferences.value.tableCards));
const globalError = ref("");
const globalNotice = ref("");
const gameToolsRef = ref<{
  handleNavigationBack: () => boolean;
  openTools: () => Promise<void>;
  requestExit: () => Promise<void>;
} | null>(null);
const lobbyPageRef = ref<{
  tutorialEntryOpen: boolean;
  joinRoomOpen: boolean;
  feedbackOpen: boolean;
  handleNavigationBack: () => boolean;
  requestLeaveRoom: () => Promise<void>;
} | null>(null);
const settlementFeedback = ref<InstanceType<typeof SettlementFeedback> | null>(null);
const roomNavigationProtected = computed(() =>
  hasLobbySession.value || isConnectingWithoutState.value || Boolean(lobbyPageRef.value?.tutorialEntryOpen || lobbyPageRef.value?.joinRoomOpen || lobbyPageRef.value?.feedbackOpen)
);
const { inviteCopyFallbackUrl, inviteQrUrl, inviteQrRoomId, inviteActionPending, copyInviteLink, shareInviteLink, shareGame, showInviteQr, closeInviteQr, closeInviteCopyFallback } = useInviteActions({ activeRoomId, globalError, showGlobalNotice });
const canShareInvite = true;
let globalNoticeTimer: number | null = null;
const declarationMarks = ref<{ fish: string[]; kong: string[] }>({ fish: [], kong: [] });
const showRules = ref(false);
const rulesPanelRef = ref<HTMLElement | null>(null);
const rulesCloseButtonRef = ref<HTMLButtonElement | null>(null);
const {
  settlementPanelRef,
  confirmingNextRound,
  nextRoundTriggerRef,
  nextRoundDialogRef,
  nextRoundCancelRef,
  confirmingReturnLobby,
  returnLobbyTriggerRef,
  returnLobbyDialogRef,
  returnLobbyCancelRef,
  settlementTransitionPending,
  quickExitPending,
  mySettlementAccepted,
  friendsStillReading,
  settlementReadCount,
  settlementAcceptPending,
  matchReplayCount,
  matchReplaySecondsLeft,
  endPanelTitle,
  derivedWinnerId,
  participantDisplayName,
  roundOutcomeText,
  settlementPlayers,
  settlementReady,
  isCumulativeSettlement,
  settlementRoundNumber,
  mySettlementPlayer,
  orderedSettlementPlayers,
  remainingDeckPreview,
  settlementGroupBlocks,
  settlementHandBlocks,
  signedScore,
  scoreToneClass,
  isSettlementWinner,
  settlementHandCardMode,
  winnerSettlementPlayer,
  finalMeld,
  huCalculationLines,
  winnerPerOpponentScore,
  settlementScoreLines,
  endSummary,
  roundDealerCard,
  showEndPanel,
  clearSettlementTransitionPending,
  requestNextRound,
  requestSettlementAccept,
  rematchQuickTable,
  returnQuickMatchToModes,
  returnPracticeToModeSelection,
  cancelNextRound,
  confirmNextRound,
  trapNextRoundFocus,
  requestReturnLobby,
  cancelReturnLobby,
  confirmReturnLobby,
  trapReturnLobbyFocus
} = useSettlement({ state, huResult, roundResult, players, mySeatId, activeRoomId, nextRound, acceptSettlement, returnLobby, connect, connected, leaveRoom, joinError, matchClockSync, isEnded, isHost, resolvedOwnCardMode: settlementOwnCardMode, resolvedTableCardMode: settlementTableCardMode, entryName, globalError, enteredFrontLobby, handleLeaveRoom: () => handleLeaveRoom(), generateRandomNickname, cardLabel });
const restartFrom = ref<"tutorial" | "lobby" | null>(null);
function confirmPracticeRestart() {
  const origin = restartFrom.value;
  restartFrom.value = null;
  if (origin === "tutorial") void finishTutorial("restart");
  else if (origin === "lobby") startOfflinePracticeLobby(true);
}

const showPracticeIntroSettlement = ref(false);
watch([settlementReady, () => tutorial.value?.step, () => Boolean(mySettlementPlayer.value)], ([ready, lessonStep, participant]) => {
  showPracticeIntroSettlement.value = false;
  if (!ready || !participant) return;
  if (lessonStep) {
    if (lessonStep === "complete") preparePracticeIntro((guestProfile.value?.roundsPlayed ?? 0) > 0);
    return;
  }
  showPracticeIntroSettlement.value = firstPracticeIntroActive.value;
  completePracticeIntro();
});
const {
  confirmingResumeAbandon,
  syncExitButtonRef,
  resumeAbandonDialogRef,
  resumeAbandonCancelRef,
  bootstrapRoomEntry,
  syncCanRetry,
  syncScreenCopy,
  syncCancelDialogCopy,
  requestResumeAbandon,
  cancelResumeAbandon,
  confirmResumeAbandon,
  trapResumeAbandonFocus
} = useRoomRecovery({
  state, connected, connect, retryConnection, connectionState, joinError, acceptedStateRevision, mySeatId,
  entryName, entryInviteRoomId, enteredFrontLobby, enteringLobby, restoringStoredSession, joiningFriendInvite, startingRoomMode, globalError, nicknameHistory, storedEntryNameAtBoot, nicknameHistoryAtBoot, generateRandomNickname, enterLobby, resumeOfflinePractice: name => startOfflinePractice(name, { onlyRecent: true }), privateHandSynchronized, returnToModeSelectionFromRoom: () => returnToModeSelectionFromRoom()
});
useRoomNavigation({ roomNavigationProtected, activeRoomId, state, connectionState, showEntry, hasFriendInvite, hasLobbySession, confirmingResumeAbandon, requestRoomExitFromBrowserBack });
let rulesReturnFocus: HTMLElement | null = null;
const isDeclareSubmitted = computed(() => Boolean(mePlayer.value?.declaredReady));
const shouldShowDeclarePanel = computed(
  () =>
    isDeclaring.value &&
    !declareDealIntroActive.value &&
    Boolean(mySeatId.value) &&
    !Boolean(mePlayer.value?.isBot || mePlayer.value?.isAutoPlay),
);
const settingsDecisionActive = computed(
  () => decisionAttention.value === "action" || decisionAttention.value === "discard"
    || (shouldShowDeclarePanel.value && !isDeclareSubmitted.value && mePlayer.value?.declarationStep !== "done"),
);
const collectiveDecisionClock = computed(() => {
  const snapshot = state.value;
  if (interactionPausedMessage.value || snapshot?.phase !== "playing" ||
      snapshot.responsePhase !== "collective" || Number(snapshot.responseEndsAt) <= 0) return null;
  const seconds = publicCollectiveCountdown(
    Number(decisionTimer.value.endsAt || snapshot.responseEndsAt),
    decisionTimer.value.totalMs,
    nowMs.value + Number(snapshot.presentationClockOffsetMs ?? 0),
  );
  return seconds === null ? null : collectiveCountdownText(seconds);
});
const settingsDecisionSecondsLeft = computed(() => {
  if (!settingsDecisionActive.value || decisionTimer.value.untimed) {
    return 0;
  }
  const endsAt = Number(decisionTimer.value.endsAt || state.value?.responseEndsAt || 0);
  return endsAt > 0 ? Math.max(0, Math.ceil((endsAt - nowMs.value) / 1000)) : 0;
});
const settingsDecisionTimeText = computed(() => {
  if (decisionTimer.value.untimed) return "练习局不限时，查看规则期间牌局仍会继续";
  if (collectiveDecisionClock.value === collectiveWaitingText) return `${collectiveWaitingText}，仍可响应，请尽快操作`;
  if (collectiveDecisionClock.value) return `全局响应 · ${collectiveDecisionClock.value}，查看规则期间计时继续`;
  return `还剩 ${settingsDecisionSecondsLeft.value} 秒，查看规则期间计时继续`;
});

function openRules(trigger?: Event | HTMLElement): void {
  const explicitTarget = trigger instanceof HTMLElement
    ? trigger
    : trigger?.currentTarget instanceof HTMLElement
      ? trigger.currentTarget
      : null;
  const activeElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  rulesReturnFocus = explicitTarget ?? (activeElement && activeElement !== document.body && activeElement !== document.documentElement
    ? activeElement
    : null);
  showRules.value = true;
  void nextTick(() => rulesCloseButtonRef.value?.focus());
}

function returnToDecision(): void {
  decisionControlFocusPending = true;
  void nextTick(() => {
    const focusAfterPopoverLeaves = (attempt = 0): void => {
      if (!decisionControlFocusPending || focusReadyGameControl(true)) {
        return;
      }
      // 设置和规则使用离场过渡，节点短时间内仍具有 aria-modal。持续到节点真正卸载，
      // 再把焦点还给已选牌或首个合法动作，避免不同设备合成帧速度造成偶发失焦。
      if (settingsDecisionActive.value && attempt < 6) {
        window.setTimeout(() => focusAfterPopoverLeaves(attempt + 1), 100);
      }
    };
    focusAfterPopoverLeaves();
  });
}

function returnToDecisionFromRules(): void {
  closeRules(false);
  returnToDecision();
}

function closeRules(restoreFocus = true): void {
  const returnTarget = rulesReturnFocus;
  const returnToGameSettings = Boolean(returnTarget?.closest("[data-testid='settings-panel']"));
  rulesReturnFocus = null;
  showRules.value = false;
  if (!restoreFocus) {
    return;
  }
  void nextTick(() => {
    const resolveTarget = () =>
      returnTarget?.isConnected && !returnToGameSettings
        ? returnTarget
        : document.querySelector<HTMLElement>(
          "[data-testid='lobby-rules']:not(:disabled), [data-testid='game-settings']:not(:disabled), [data-testid='confirm-declaration']:not(:disabled), [data-testid='open-rules']:not(:disabled), [data-testid='login-submit'], .reset-btn",
        );
    const restore = () => resolveTarget()?.focus({ preventScroll: true });
    restore();
    window.requestAnimationFrame(restore);
    // 规则和设置同一帧关闭时，浏览器可能把焦点暂时退回 document。
    window.setTimeout(() => {
      if (!(document.activeElement instanceof HTMLElement) || document.activeElement === document.body) {
        restore();
      }
    }, 220);
  });
}

function trapRulesFocus(event: KeyboardEvent): void {
  const panel = rulesPanelRef.value;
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

function closeTopmostRoomLayerForBack(): boolean {
  if (settlementFeedback.value?.close()) return true;
  if (appUpdateOpen.value) {
    void cancelAppUpdate();
    return true;
  }
  if (confirmingResumeAbandon.value) {
    cancelResumeAbandon();
    return true;
  }
  if (pwaInstallGuide.value) {
    closePwaInstallGuide();
    return true;
  }
  if (inviteQrUrl.value) {
    closeInviteQr();
    return true;
  }
  if (inviteCopyFallbackUrl.value) {
    closeInviteCopyFallback();
    return true;
  }
  if (showRules.value) {
    closeRules();
    return true;
  }
  if (confirmingNextRound.value) {
    cancelNextRound();
    return true;
  }
  if (confirmingReturnLobby.value) {
    cancelReturnLobby();
    return true;
  }
  if (nicknameDialogOpen.value) {
    void closeNicknameDialog();
    return true;
  }
  if (gameToolsRef.value?.handleNavigationBack()) {
    return true;
  }
  if (lobbyPageRef.value?.handleNavigationBack()) {
    return true;
  }
  return false;
}

async function requestRoomExitFromBrowserBack(): Promise<void> {
  await nextTick();
  if (closeTopmostRoomLayerForBack()) {
    return;
  }
  if (showGameTools.value && gameToolsRef.value) {
    await gameToolsRef.value.requestExit();
    return;
  }
  if (showModeLobby.value && lobbyPageRef.value) {
    await lobbyPageRef.value.requestLeaveRoom();
    return;
  }
  if (showSyncingScreen.value || roomNavigationProtected.value) {
    if (connectionState.value === "closed") {
      await returnToModeSelectionFromRoom();
      return;
    }
    await requestResumeAbandon();
  }
}

let decisionControlFocusPending = false;

function focusReadyGameControl(force = false): boolean {
  if (!decisionControlFocusPending) return true;
  // A new server decision must not steal focus from an intentional tools entry.
  if (!force && document.activeElement?.closest("[data-testid='game-settings'], [data-testid='pwa-install-entry']")) {
    decisionControlFocusPending = false;
    return true;
  }
  if (document.querySelector<HTMLElement>("[aria-modal='true']")) {
    return false;
  }
  // querySelector 对逗号选择器按 DOM 顺序返回；操作区重排到手牌之前后，必须显式
  // 保留“已选牌 > 合法动作 > 其他可选牌”的焦点优先级。
  const control = (isDeclaring.value ? document.querySelector<HTMLElement>("[data-testid='confirm-declaration']:not(:disabled)") : null)
    ?? document.querySelector<HTMLElement>(".hand-card.discard-selected:not(:disabled)")
    ?? document.querySelector<HTMLElement>(".action-dock .btn:not(:disabled)")
    ?? document.querySelector<HTMLElement>(".hand-card.playable:not(:disabled)");
  if (!control) {
    return false;
  }
  control.focus({ preventScroll: true });
  decisionControlFocusPending = false;
  return true;
}

watch(settingsDecisionActive, (active) => {
  if (!active) {
    decisionControlFocusPending = false;
    return;
  }
  decisionControlFocusPending = true;
  // A decision can arrive before the private hand or action buttons finish
  // their adjacent state patch. Keep the focus request pending until a real
  // control exists instead of leaving keyboard users on removed settings.
  void nextTick(focusReadyGameControl);
});

watch(
  () => [
    privateHandSynchronized.value,
    canDiscard.value,
    availableActions.value
      .filter((action) => action.enabled || action.deferred)
      .map((action) => action.action)
      .join("|"),
  ] as const,
  () => {
    if (decisionControlFocusPending && settingsDecisionActive.value) {
      void nextTick(focusReadyGameControl);
    }
  },
);

const decisionAlertKey = computed(() => {
  const authoritativeDecisionKey = decisionTimer.value.decisionKey.trim();
  if (!settingsDecisionActive.value || !authoritativeDecisionKey) {
    return "";
  }
  return [
    activeRoomId.value,
    state.value?.responsePhase ?? "",
    authoritativeDecisionKey,
    canDiscard.value ? "discard" : "action",
  ].join("|");
});
const turnAlertMode = computed(() => displayPreferences.value.turnAlert);
const spokenTurnGuidanceSupported =
  typeof window.speechSynthesis !== "undefined" && typeof window.SpeechSynthesisUtterance !== "undefined";
const seniorVoiceOffer = ref(false);
const seniorEntryRef = ref<HTMLButtonElement | null>(null);
const seniorVoiceOfferKey = "sise_senior_voice_offer_seen_v1";
watch(() => displayPreferences.value.seniorMode, (enabled) => {
  if (!enabled) {
    seniorVoiceOffer.value = false;
    return;
  }
  if (spokenTurnGuidanceSupported && !displayPreferences.value.spokenTurnGuidance && !readStoredValue(seniorVoiceOfferKey)) {
    seniorVoiceOffer.value = true;
    writeStoredValue(seniorVoiceOfferKey, "1");
  }
});
watch(() => displayPreferences.value.spokenTurnGuidance, (enabled) => {
  if (enabled) seniorVoiceOffer.value = false;
});
function dismissSeniorVoiceOffer(enable: boolean): void {
  seniorVoiceOffer.value = false;
  if (enable) displayPreferences.value.spokenTurnGuidance = true;
  seniorEntryRef.value?.focus({ preventScroll: true });
}
const screenWakeLockSupported = isScreenWakeLockSupported();
const spokenTurnGuidance = computed(() => !sessionAudioMuted.value && displayPreferences.value.spokenTurnGuidance);
usePaperSounds({
  state,
  connected: computed(() => connected.value && publicSnapshotReady.value),
  enabled: computed(() => displayPreferences.value.paperSounds && !sessionAudioMuted.value),
  narrating: computed(() => spokenTurnGuidanceSupported && spokenTurnGuidance.value && settingsDecisionActive.value),
});
const spokenDecisionMessage = computed(() => {
  if (!settingsDecisionActive.value) {
    return "";
  }
  if (canDiscard.value) {
    return "轮到你出牌。先选一张手牌，再点出牌。";
  }
  const order: AvailableAction["action"][] = ["hu", "kai", "peng", "chi", "pass"];
  const labels = order.flatMap((action) => {
    const available = availableActions.value.some(
      (item) => item.action === action && (item.enabled || item.deferred),
    );
    if (!available) {
      return [];
    }
    const matchingAction = availableActions.value.find(
      (item) => item.action === action && (item.enabled || item.deferred),
    );
    if (action === "pass" && (matchingAction?.deferred || state.value?.responsePhase === "local_upper")) {
      return ["抓"];
    }
    return [{ hu: "胡", kai: "开", peng: "碰", chi: "吃", pass: "过" }[action]];
  });
  const canPass = availableActions.value.some(
    (item) => item.action === "pass" && (item.enabled || item.deferred),
  );
  if (isPendingSpecialCard.value && !canPass) {
    return "轮到你了。这张特殊牌不能过，请选择吃法。";
  }
  if (!labels.length) {
    return "轮到你了，请选择下一步。";
  }
  const choices = labels.length === 1
    ? labels[0]
    : `${labels.slice(0, -1).join("、")}或${labels.at(-1)}`;
  return `轮到你了。可选择${choices}。`;
});
useTurnAlert({
  active: settingsDecisionActive,
  decisionKey: decisionAlertKey,
  mode: turnAlertMode,
  spokenEnabled: spokenTurnGuidance,
  spokenMessage: spokenDecisionMessage,
});
const wakeLockActive = computed(() => connected.value && (isDeclaring.value || isPlaying.value));
const keepScreenAwake = computed(() => displayPreferences.value.keepScreenAwake);
useScreenWakeLock(wakeLockActive, keepScreenAwake);
const declareDealIntroActive = computed(
  // The server advances lastAction to DECLARING when the intro ends. Do not
  // compare clocks: an inaccurate phone clock could expose the declaration
  // dialog over the ceremony.
  () =>
    isDeclaring.value &&
    /^DEALER(?:_PICK|_CARD)?\s+\S+/.test(String(state.value?.lastAction ?? "")),
);

let declareTick: number | null = null;
const declareSecondsLeft = computed(() => {
  if (declareDealIntroActive.value) {
    return 0;
  }
  const endsAt = declareDecisionEndsAt.value;
  if (!endsAt) {
    return 0;
  }
  const configuredSeconds = Math.ceil(declareTotalMs.value / 1000);
  return Math.max(0, Math.min(configuredSeconds, Math.ceil((endsAt - nowMs.value) / 1000)));
});
const declareDecisionEndsAt = computed(() => {
  if (decisionTimer.value.decisionKey.startsWith("declare:") && decisionTimer.value.endsAt > 0) {
    return decisionTimer.value.endsAt;
  }
  return Number(state.value?.declareEndsAt ?? 0);
});
const declareTotalMs = computed(() => {
  if (decisionTimer.value.totalMs > 0) {
    return decisionTimer.value.totalMs;
  }
  const action = String(state.value?.lastAction ?? "");
  const match = action.match(/DECLARING\s+(\d+)ms/);
  if (match) {
    return Math.max(1000, Number(match[1]) || 45000);
  }
  return 45000;
});
const declareProgressPercent = computed(() => {
  const endsAt = declareDecisionEndsAt.value;
  if (!endsAt) {
    return 0;
  }
  const remain = Math.max(0, endsAt - nowMs.value);
  const percent = (remain / declareTotalMs.value) * 100;
  return Math.max(0, Math.min(100, Number(percent.toFixed(1))));
});
function clearSeatClaimPending(): void {
  seatClaimPending.value = null;
  if (seatClaimReceiptTimer !== null) {
    window.clearTimeout(seatClaimReceiptTimer);
    seatClaimReceiptTimer = null;
  }
}

function requestSeatClaim(seatIndex: number): boolean {
  if (
    seatClaimPending.value !== null ||
    state.value?.phase !== "waiting" ||
    state.value?.roomMode !== "friends"
  ) {
    return false;
  }
  globalError.value = "";
  if (!claimSeat(seatIndex)) {
    globalError.value = "网络未连接，座位选择没有发送，请稍候重试。";
    return false;
  }
  seatClaimPending.value = seatIndex;
  const requestedRoomId = activeRoomId.value;
  const previousSeatId = mySeatId.value;
  seatClaimReceiptTimer = window.setTimeout(() => {
    seatClaimReceiptTimer = null;
    if (
      seatClaimPending.value !== seatIndex ||
      state.value?.phase !== "waiting" ||
      activeRoomId.value !== requestedRoomId ||
      mySeatId.value !== previousSeatId
    ) {
      return;
    }
    seatClaimPending.value = null;
    globalError.value = "暂未确认座位，请重新选择。";
  }, 8_000);
  return true;
}

function clearLobbyReadyPending(): void {
  lobbyReadyPending.value = null;
  if (lobbyReadyReceiptTimer !== null) {
    window.clearTimeout(lobbyReadyReceiptTimer);
    lobbyReadyReceiptTimer = null;
  }
}

function requestLobbyReady(ready: boolean): boolean {
  if (
    lobbyReadyPending.value !== null ||
    state.value?.phase !== "waiting" ||
    state.value?.roomMode !== "friends" ||
    !mySeatId.value ||
    isHost.value ||
    Boolean(mePlayer.value?.lobbyReady) === ready
  ) {
    return false;
  }
  globalError.value = "";
  if (!setLobbyReady(ready)) {
    globalError.value = "网络未连接，准备状态没有发送，请稍候重试。";
    return false;
  }
  lobbyReadyPending.value = ready;
  const requestedRoomId = activeRoomId.value;
  const requestedSeatId = mySeatId.value;
  lobbyReadyReceiptTimer = window.setTimeout(() => {
    lobbyReadyReceiptTimer = null;
    if (
      lobbyReadyPending.value !== ready ||
      state.value?.phase !== "waiting" ||
      activeRoomId.value !== requestedRoomId ||
      mySeatId.value !== requestedSeatId ||
      Boolean(mePlayer.value && Boolean(mePlayer.value.lobbyReady) === ready)
    ) {
      return;
    }
    lobbyReadyPending.value = null;
    globalError.value = "暂未确认准备状态，请再点一次。";
  }, 8_000);
  return true;
}

function actionFromRequest(request: ActionRequest): string {
  return typeof request === "string" ? request : request.action;
}

function candidateIdFromRequest(request: ActionRequest): string {
  return typeof request === "string" ? "" : String(request.candidateId ?? "").trim();
}

function onPanelSubmit(request: ActionRequest) {
  const action = actionFromRequest(request);
  const isDeferred = typeof request !== "string" && Boolean(request.deferred);
  if (state.value?.responsePhase === "collective" && isDeferred && (action === "chi" || action === "pass")) {
    if (pendingDeferredChiIntent.value || pendingDeferredGrab.value) return;
    const responseCard = state.value?.responseCard;
    const targetCardId = String(responseCard?.id ?? "");
    const targetSource = responseCard?.source;
    if (!targetCardId || (targetSource !== "upper" && targetSource !== "draw")) return;
    const target = {
      roundKey: getRoundKey(state.value?.roomId, state.value?.completedRounds, state.value?.phase),
      targetCardId,
      targetSource,
      responseOwnerId: String(state.value?.pollOriginPlayerId || state.value?.currentPlayerId || ""),
      collectiveDecisionKey: decisionTimer.value.decisionKey,
    };
    if (action === "chi") {
      const candidateId = candidateIdFromRequest(request);
      if (!candidateId) return;
      pendingDeferredChiIntent.value = { ...target, candidateId };
      pendingDeferredGrab.value = null;
    } else {
      pendingDeferredGrab.value = target;
      pendingDeferredChiIntent.value = null;
    }
    // Choosing cards only edits the draft. Confirming consumes this seat's
    // collective response once; the server validates the hand again to meld.
    if (sendAction(action === "chi" ? request : "pass") !== "sent") {
      pendingDeferredChiIntent.value = null;
      pendingDeferredGrab.value = null;
    }
    return;
  }
  pendingDeferredChiIntent.value = null;
  pendingDeferredGrab.value = null;
  sendAction(request);
}

function cardLabel(card: Card): string {
  return getCardLabelText(card);
}

function submitDeferredChiIfReady() {
  const intent = pendingDeferredChiIntent.value;
  if (!intent) {
    return;
  }
  const currentRoundKey = getRoundKey(state.value?.roomId, state.value?.completedRounds, state.value?.phase);
  const responseCard = state.value?.responseCard;
  const targetCardId = String(responseCard?.id ?? "");
  const targetSource = responseCard?.source;
  const phase = String(state.value?.responsePhase ?? "");
  const decisionKey = decisionTimer.value.decisionKey;
  const lastAction = String(state.value?.lastAction ?? "");
  const responseWasClaimed = /(?:^|\s)(?:HU|KAI|PENG|CHI)(?:\s|$)/.test(lastAction);
  if (
    (actionFeedback.value?.status === "rejected" &&
      actionFeedback.value.decisionKey === intent.collectiveDecisionKey) ||
    currentRoundKey !== intent.roundKey ||
    targetCardId !== intent.targetCardId ||
    (phase === "collective" && targetSource !== intent.targetSource) ||
    responseWasClaimed ||
    (phase === "collective" && Boolean(decisionKey) && decisionKey !== intent.collectiveDecisionKey)
  ) {
    pendingDeferredChiIntent.value = null;
    return;
  }
  if (phase === "collective") {
    return;
  }
  const currentPlayerId = String(state.value?.currentPlayerId ?? "");
  const isLocalChiPhase =
    (phase === "local_upper" || phase === "local_draw") && currentPlayerId === mySeatId.value;
  if (!isLocalChiPhase) {
    // A downstream player may preselect Chi while a drawn card is still in
    // the drawer's local_draw choice. Keep that intent bound to the same card
    // until the card either flows to this seat or is consumed elsewhere.
    const waitingForUpstreamDrawOwner =
      intent.targetSource === "draw" &&
      phase === "local_draw" &&
      Boolean(currentPlayerId) &&
      currentPlayerId === intent.responseOwnerId &&
      currentPlayerId !== mySeatId.value;
    if (waitingForUpstreamDrawOwner) return;
    pendingDeferredChiIntent.value = null;
    return;
  }
  if (!connected.value || !privateHandSynchronized.value || tablePresentationActive.value || openingDealActive.value || !targetCardId) return;
  if (!decisionKey || decisionKey === intent.collectiveDecisionKey) return;
  const chiEntry = availableActions.value.find((item) => item.action === "chi");
  if (!chiEntry?.enabled) {
    // The local_upper room snapshot is broadcast immediately before its private
    // action list. Keep waiting while the previous collective list still
    // contains the same deferred Chi entry; otherwise that message boundary
    // can erase a valid intent before the new decision becomes submit-ready.
    if (!chiEntry && availableActions.value.length > 0) pendingDeferredChiIntent.value = null;
    return;
  }
  if (!chiEntry.candidates?.some((candidate) => candidate.id === intent.candidateId)) {
    pendingDeferredChiIntent.value = null;
    return;
  }
  const result = sendAction({ action: "chi", candidateId: intent.candidateId });
  if (result === "sent") {
    acknowledgeContextHint("earlyChi");
    pendingDeferredChiIntent.value = null;
  } else if (result === "invalid") {
    pendingDeferredChiIntent.value = null;
  }
}

function submitDeferredGrabIfReady() {
  const intent = pendingDeferredGrab.value;
  if (!intent) return;
  const phase = String(state.value?.responsePhase ?? "");
  const card = state.value?.responseCard;
  const decisionKey = decisionTimer.value.decisionKey;
  if ((actionFeedback.value?.status === "rejected" && actionFeedback.value.decisionKey === intent.collectiveDecisionKey) ||
      getRoundKey(state.value?.roomId, state.value?.completedRounds, state.value?.phase) !== intent.roundKey ||
      card?.id !== intent.targetCardId ||
      /(?:^|\s)(?:HU|KAI|PENG|CHI)(?:\s|$)/.test(String(state.value?.lastAction ?? "")) ||
      phase === "collective" && (card?.source !== intent.targetSource ||
        Boolean(decisionKey) && decisionKey !== intent.collectiveDecisionKey)) {
    pendingDeferredGrab.value = null;
    return;
  }
  if (phase === "collective") return;
  const owner = String(state.value?.currentPlayerId ?? "");
  if (intent.targetSource === "draw" && phase === "local_draw" && owner === intent.responseOwnerId && owner !== mySeatId.value) return;
  if (phase !== "local_upper" || owner !== mySeatId.value) {
    pendingDeferredGrab.value = null;
    return;
  }
  if (!connected.value || !privateHandSynchronized.value || tablePresentationActive.value || openingDealActive.value ||
      !decisionKey || decisionKey === intent.collectiveDecisionKey) return;
  if (!availableActions.value.some(item => item.action === "pass" && item.enabled)) return;
  const result = sendAction("pass");
  if (result === "sent" || result === "invalid") pendingDeferredGrab.value = null;
}

function submitFishDeclaration(fishCardIds: string[]) {
  if (isDeclareSubmitted.value || mePlayer.value?.declarationStep !== "fish") return;
  declareFish(fishCardIds);
}

function submitKongDeclaration(count: number) {
  if (isDeclareSubmitted.value || mePlayer.value?.declarationStep !== "kong") return;
  declareKongs(count);
}

watch(
  () => [
    state.value?.phase ?? "",
    state.value?.responsePhase ?? "",
    state.value?.currentPlayerId ?? "",
    state.value?.responseCard?.id ?? "",
    state.value?.responseCard?.source ?? "",
    state.value?.lastAction ?? "",
  ].join("|"),
  () => {
    submitDeferredGrabIfReady();
    submitDeferredChiIfReady();
  },
);

watch(
  () => availableActions.value,
  () => {
    submitDeferredGrabIfReady();
    submitDeferredChiIfReady();
  },
  { deep: true },
);

watch(
  () => [decisionTimer.value.decisionKey, privateHandSynchronized.value, acceptedStateRevision.value,
    tablePresentationActive.value, openingDealActive.value] as const,
  () => { submitDeferredGrabIfReady(); submitDeferredChiIfReady(); },
);

watch(
  () => `${connectionState.value}|${actionFeedback.value?.decisionKey ?? ""}|${actionFeedback.value?.status ?? ""}`,
  () => { submitDeferredGrabIfReady(); submitDeferredChiIfReady(); },
);

watch(
  () => Boolean(mePlayer.value?.isBot || mePlayer.value?.isAutoPlay),
  (automatic) => {
    if (automatic) { pendingDeferredChiIntent.value = null; pendingDeferredGrab.value = null; }
  },
);

onMounted(() => {
  openProductSession(Boolean(new URLSearchParams(window.location.search).get("roomId")));
  installLocalTestBridge();
  declareTick = window.setInterval(() => {
    nowMs.value = Date.now();
  }, 500);
  void bootstrapRoomEntry();
});

onUnmounted(() => {
  removeLocalTestBridge();
  if (declareTick !== null) {
    window.clearInterval(declareTick);
    declareTick = null;
  }
  if (globalNoticeTimer !== null) {
    window.clearTimeout(globalNoticeTimer);
    globalNoticeTimer = null;
  }
  clearRoundStartPending();
  clearSeatClaimPending();
  clearLobbyReadyPending();
  clearSettlementTransitionPending();
});

watch(globalError, (message) => {
  if (message) {
    clearGlobalNotice();
  }
});

watch(joinError, (message) => {
  if (message) {
    if (roundStartPending.value) {
      clearRoundStartPending();
    }
    if (settlementTransitionPending.value !== null) {
      clearSettlementTransitionPending();
    }
    if (seatClaimPending.value !== null) {
      clearSeatClaimPending();
    }
    if (lobbyReadyPending.value !== null) {
      clearLobbyReadyPending();
    }
  }
});

watch(showModeLobby, visible => { if (visible) trackProductEvent("lobby_view", { id: productVisitId() }); }, { immediate: true });
watch(() => connected.value && privateHandSynchronized.value && (canAct.value || canDiscard.value || (state.value?.phase === "declaring" && !openingDealActive.value && !tablePresentationActive.value && !mePlayer.value?.declaredReady)), ready => { if (ready) readyProductMode(); });
watch(connected, (isConnected) => {
  if (!isConnected) {
    if (state.value?.phase === "playing" && (pendingDeferredChiIntent.value || pendingDeferredGrab.value)) {
      const action = pendingDeferredChiIntent.value ? "吃" : "抓";
      showGlobalNotice(`网络波动，刚才预选的${action}已取消，恢复后请重新确认`);
    }
    pendingDeferredChiIntent.value = null;
    pendingDeferredGrab.value = null;
    if (roundStartPending.value) {
      clearRoundStartPending();
    }
    if (settlementTransitionPending.value !== null) {
      clearSettlementTransitionPending();
    }
    if (seatClaimPending.value !== null) {
      clearSeatClaimPending();
    }
    if (lobbyReadyPending.value !== null) {
      clearLobbyReadyPending();
    }
  }
});

watch(mySeatId, (seatId, previousSeatId) => {
  if (seatId !== previousSeatId) {
    if (seatClaimPending.value !== null) {
      clearSeatClaimPending();
    }
    if (lobbyReadyPending.value !== null) {
      clearLobbyReadyPending();
    }
  }
});

watch(
  () => mePlayer.value?.lobbyReady,
  (ready) => {
    if (mePlayer.value && lobbyReadyPending.value !== null && Boolean(ready) === lobbyReadyPending.value) {
      clearLobbyReadyPending();
    }
  },
);

function clearRoundStartPending(): void {
  roundStartPending.value = false;
  if (roundStartReceiptTimer !== null) {
    window.clearTimeout(roundStartReceiptTimer);
    roundStartReceiptTimer = null;
  }
}

function requestRoundStart(waitingRevision?: number): boolean {
  if (roundStartPending.value) {
    return false;
  }
  globalError.value = "";
  if (!startGame(waitingRevision)) {
    globalError.value = "网络未连接，暂时无法开始，请稍候重试。";
    return false;
  }
  roundStartPending.value = true;
  const requestedRoomId = activeRoomId.value;
  roundStartReceiptTimer = window.setTimeout(() => {
    roundStartReceiptTimer = null;
    if (
      !roundStartPending.value ||
      state.value?.phase !== "waiting" ||
      activeRoomId.value !== requestedRoomId
    ) {
      return;
    }
    roundStartPending.value = false;
    globalError.value = "暂未确认开局，请再点一次。";
  }, 8_000);
  return true;
}

function maybeAutoStartPractice() {
  if (!pendingPracticeAutoStart.value || !canPressStartGame.value) {
    return;
  }
  // 单人练习应该在房间准备就绪后立刻发 start_game，
  // 不能只依赖“ready 从 false 变 true”的 watcher，
  // 否则当 ready 先成立、pending 后置为 true 时会永远卡住。
  if (requestRoundStart()) {
    pendingPracticeAutoStart.value = false;
  }
}

watch(
  () => [canPressStartGame.value, pendingPracticeAutoStart.value] as const,
  () => {
    maybeAutoStartPractice();
  },
  { immediate: true },
);

// 一旦房间离开 waiting 阶段（即已成功开局），清除自动开局标记以阻止后续重试。
watch(
  () => state.value?.phase,
  (phase) => {
    if (phase && phase !== "waiting") {
      clearRoundStartPending();
    }
    if (phase && phase !== "waiting" && pendingPracticeAutoStart.value) {
      pendingPracticeAutoStart.value = false;
    }
    if (phase && phase !== "ended") {
      clearSettlementTransitionPending();
    }
    if (phase && phase !== "waiting") {
      clearSeatClaimPending();
      clearLobbyReadyPending();
    }
  },
);

// 更直接的兜底：一旦收到手牌，说明游戏已实际开始，立即清除 pending。
watch(
  () => privateHand.value.length,
  (length) => {
    if (length > 0 && pendingPracticeAutoStart.value) {
      pendingPracticeAutoStart.value = false;
    }
  },
);

async function enterLobby() {
  if (enteringLobby.value || enteredFrontLobby.value) {
    return;
  }
  const nickname = entryName.value.trim().slice(0, 16) || generateRandomNickname();
  entryName.value = nickname;
  globalError.value = "";
  writeStoredValue(ENTRY_NAME_KEY, nickname);
  const mergedHistory = [nickname, ...nicknameHistory.value.filter((item) => item !== nickname)].slice(0, 8);
  nicknameHistory.value = mergedHistory;
  writeNicknameHistory(mergedHistory);
  void updateGuestProfileNickname(nickname);
  enteredFrontLobby.value = true;
  if (!entryInviteRoomId.value) {
    await nextTick();
    document.querySelector<HTMLButtonElement>("[data-testid='mode-practice_bots']")?.focus();
    return;
  }
  await joinFriendRoom(entryInviteRoomId.value);
}

let friendJoinAttempt = 0;
async function joinFriendRoom(invitedRoomId: string): Promise<void> {
  if (enteringLobby.value || hasLobbySession.value) return;
  const attempt = ++friendJoinAttempt;
  const fromModeSelection = !entryInviteRoomId.value;
  entryInviteRoomId.value = invitedRoomId;
  globalError.value = "";
  joiningFriendInvite.value = true;
  enteringLobby.value = true;
  try {
    const ok = await connect({
      nameOverride: entryName.value,
      roomId: invitedRoomId,
      exposeRoomIdInUrl: true,
      preserveState: true,
    });
    if (attempt !== friendJoinAttempt || !joiningFriendInvite.value || entryInviteRoomId.value !== invitedRoomId) {
      return;
    }
    if (!ok) {
      if (connectionState.value === "closed") {
        return;
      }
      if (connectionState.value === "retry_wait" || connectionState.value === "offline") {
        retryConnection();
        return;
      }
      throw new Error(joinError.value || "加入好友房失败");
    }
  } catch (error) {
    trackProductEvent("join_failed", { mode: "friends", outcome: "failed" });
    if (attempt !== friendJoinAttempt || !joiningFriendInvite.value || entryInviteRoomId.value !== invitedRoomId) {
      return;
    }
    globalError.value = error instanceof Error ? error.message : "加入好友房失败";
    if (fromModeSelection) entryInviteRoomId.value = "";
    else enteredFrontLobby.value = false;
  } finally {
    if (attempt === friendJoinAttempt && joiningFriendInvite.value) {
      joiningFriendInvite.value = false;
      enteringLobby.value = false;
    }
  }
}

const { returnToModeSelectionFromRoom, handleLeaveRoom, startLobbyMode, startSelectedMode, finishTutorial, startPracticeLobby, startOfflinePracticeLobby } = useRoomLifecycle({
  state, tutorial, connected, connect, startOfflinePractice, leaveRoom, joinError, activeRoomId,
  entryName, entryInviteRoomId, globalError, enteredFrontLobby, enteringLobby, restoringStoredSession, joiningFriendInvite, startingRoomMode, pendingPracticeAutoStart, selectedLobbyMode, hasLobbySession, generateRandomNickname, clearRoundStartPending, clearSeatClaimPending, clearLobbyReadyPending, clearSettlementTransitionPending, requestRoundStart, maybeAutoStartPractice
});

function clearGlobalNotice(): void {
  if (globalNoticeTimer !== null) {
    window.clearTimeout(globalNoticeTimer);
    globalNoticeTimer = null;
  }
  globalNotice.value = "";
}

function showGlobalNotice(message: string): void {
  clearGlobalNotice();
  globalNotice.value = message;
  globalNoticeTimer = window.setTimeout(() => {
    globalNotice.value = "";
    globalNoticeTimer = null;
  }, 3_000);
}

watch(
  () => state.value?.phase,
  (phase) => {
    if (phase && phase !== "waiting") {
      pendingPracticeAutoStart.value = false;
    }
    if (phase !== "waiting") {
      closeInviteCopyFallback(false);
      closeInviteQr(false);
    }
  },
);

watch(activeRoomId, (roomId, previousRoomId) => {
  if (roomId !== previousRoomId) {
    clearRoundStartPending();
    clearSeatClaimPending();
    clearLobbyReadyPending();
    clearSettlementTransitionPending();
    closeInviteQr(false);
    closePwaInstallGuide(false);
  }
  if (previousRoomId && !roomId) {
    entryInviteRoomId.value = "";
  }
});

let lastGuestProfileRoundKey = "";
watch(
  () => `${activeRoomId.value}:${roundResult.value?.roundNumber ?? 0}`,
  (roundKey) => {
    if (!roundResult.value || activeRoomId.value === "offline-practice" || roundKey === lastGuestProfileRoundKey) return;
    lastGuestProfileRoundKey = roundKey;
    refreshGuestProfileAfterSettlement();
  },
);

</script>

<style scoped>
.culture-entry { display: inline-flex; align-items: center; text-decoration: none; }
.layout {
  --effective-viewport-width: var(--physical-viewport-width, 100vw);
  --effective-viewport-height: var(--physical-viewport-height, 100vh);
  --compact-board-self-row-height: clamp(
    6.75rem,
    calc(var(--physical-viewport-height, 100vh) * 0.31),
    7.5rem
  );
  --game-header-height: 3rem;
  --safe-top: var(--device-safe-top, env(safe-area-inset-top, 0px));
  --safe-right: var(--device-safe-right, env(safe-area-inset-right, 0px));
  --safe-bottom: var(--device-safe-bottom, env(safe-area-inset-bottom, 0px));
  --safe-left: var(--device-safe-left, env(safe-area-inset-left, 0px));
  position: fixed;
  top: var(--viewport-top, 0px);
  left: var(--viewport-left, 0px);
  width: var(--physical-viewport-width, 100vw);
  height: var(--physical-viewport-height, 100vh);
  max-width: none;
  margin: 0 auto;
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr) auto;
  gap: clamp(0.35rem, calc(var(--effective-vh, 1vh) * 1), 0.55rem);
  padding: clamp(0.25rem, calc(var(--effective-vh, 1vh) * 0.8), 0.5rem);
  background: radial-gradient(circle at 20% 20%, var(--ui-panel, #0f172a) 0%, var(--ui-page, #020617) 60%);
  overflow: hidden;
}

.layout.rotated-phone-portrait {
  --effective-viewport-width: var(--physical-viewport-height, 100vh);
  --effective-viewport-height: var(--physical-viewport-width, 100vw);
  --compact-board-self-row-height: clamp(
    6.75rem,
    calc(var(--physical-viewport-width, 100vw) * 0.31),
    7.5rem
  );
  --safe-top: var(--device-safe-right, env(safe-area-inset-right, 0px));
  --safe-right: var(--device-safe-bottom, env(safe-area-inset-bottom, 0px));
  --safe-bottom: var(--device-safe-left, env(safe-area-inset-left, 0px));
  --safe-left: var(--device-safe-top, env(safe-area-inset-top, 0px));
  position: fixed;
  top: 0;
  top: var(--viewport-top, 0px);
  left: calc(var(--viewport-left, 0px) + var(--physical-viewport-width, 100vw));
  width: var(--physical-viewport-height, 100vh);
  height: var(--physical-viewport-width, 100vw);
  transform: rotate(90deg);
  transform-origin: top left;
}

.global-error {
  margin: 0;
}

.global-notice {
  margin: 0;
  padding: 0.55rem 0.75rem;
  border: 1px solid rgba(74, 222, 128, 0.6);
  border-radius: 0.65rem;
  background: rgba(var(--ui-panel-rgb, 20, 83, 45), 0.96);
  color: var(--ui-text, #dcfce7);
  font-weight: 750;
}

/* In-game notices must not create another grid row and move the cards. */
.table-active .global-notice {
  position: absolute;
  top: calc(var(--safe-top) + var(--game-header-height) + 0.5rem);
  z-index: 108;
  justify-self: center;
  max-width: calc(100% - 1rem);
  font-size: 14px;
  pointer-events: none;
}

.reset-btn {
  margin-left: 0.25rem;
  font-family: inherit;
  font-size: max(0.875rem, 14px);
  font-weight: 750;
}

.install-app-entry {
  flex: 0 0 auto;
  min-height: 2.55rem;
  margin-left: auto;
  padding: 0.4rem 0.7rem;
  border-color: rgba(251, 191, 36, 0.72);
  background: rgba(var(--ui-panel-rgb, 120, 53, 15), 0.44);
  color: var(--ui-gold-text, #fef3c7);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.35rem;
  white-space: nowrap;
}

.install-app-entry svg {
  width: 1.05rem;
  height: 1.05rem;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.9;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.install-label-short {
  display: none;
}

.update-app-entry {
  border-color: var(--ui-accent, #38bdf8);
  color: var(--ui-accent-text, #bae6fd);
}

.update-label-short {
  display: none;
}

.layout.playing,
.layout.table-active {
  grid-template-rows: auto minmax(0, 1fr) auto;
}

.layout.compact-landscape.table-active {
  grid-template-rows: var(--game-header-height) minmax(0, 1fr);
  gap: 0.2rem;
  padding: max(0.2rem, var(--safe-top)) max(0.2rem, var(--safe-right))
    max(0.2rem, var(--safe-bottom)) max(0.2rem, var(--safe-left));
}

.top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  background: var(--ui-panel, #0b1220);
  border: 1px solid var(--ui-raised, #1e293b);
  border-radius: 0.65rem;
  padding: clamp(0.2rem, calc(var(--effective-vh, 1vh) * 0.8), 0.45rem) clamp(0.45rem, calc(var(--effective-vw, 1vw) * 1.2), 0.75rem);
  color: var(--ui-text, #e2e8f0);
  min-height: 0;
}

.top.game-control-header {
  position: relative;
  z-index: 110;
  height: var(--game-header-height);
  min-height: var(--game-header-height);
  flex: 0 0 auto;
  padding-block: 0.18rem;
  background: linear-gradient(90deg, rgba(var(--ui-panel-rgb, 120, 53, 15), 0.2), transparent 35%),
    rgba(var(--ui-panel-rgb, 7, 15, 28), 0.98);
  border-color: rgba(var(--ui-muted-rgb, 148, 163, 184), 0.32);
  box-shadow: 0 5px 18px rgba(var(--ui-page-rgb, 2, 6, 23), 0.3);
  min-width: 0;
}

.senior-voice-offer {
  position: absolute;
  /* The first row of the fixed layout tracks the actual header, including
     when the lobby controls wrap or the whole viewport rotates. */
  grid-area: 1 / 1 / 2 / 2;
  z-index: 120;
  top: max(var(--safe-top), calc(100% + 0.35rem));
  left: max(var(--safe-left), 0.35rem);
  max-width: calc(100% - max(var(--safe-left), 0.35rem) - max(var(--safe-right), 0.35rem));
  padding: 0.55rem;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.45rem;
  border: 1px solid var(--ui-border, #475569);
  border-radius: 0.65rem;
  color: var(--ui-text, #e2e8f0);
  background: var(--ui-panel, #0f172a);
  box-shadow: 0 5px 16px rgba(var(--ui-page-rgb, 2, 6, 23), 0.4);
  font-size: max(15px, 0.875rem);
  font-weight: 700;
  pointer-events: none;
}

.layout.game-tools-active .senior-voice-offer { z-index: 109; }
.senior-voice-offer button { min-height: 44px; padding: 0.35rem 0.55rem; pointer-events: auto; }

.top-brand {
  min-width: 0;
  flex: 1 1 auto;
  display: grid;
  gap: 0.18rem;
  container-type: inline-size;
}

.brand-lockup {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.hand-grouping {
  flex: none;
  min-width: 48px;
  height: min(44px, calc(var(--game-header-height) - 2px));
  padding: 0 7px;
  border-radius: 7px;
  border: 1px solid var(--ui-border, #64748b);
  color: var(--ui-text, #fff);
  background: var(--ui-raised, #1e293b);
  font: 700 16px/1.2 system-ui, sans-serif;
  cursor: pointer;
}
.hand-grouping[aria-pressed="true"] { background: #ffe3a1; color: #392719; }
.hand-grouping:focus-visible { outline: 3px solid #ffbe58; outline-offset: 1px; }
@container (max-width: 15rem) {
  .brand-lockup:has(.hand-grouping) { gap: 4px; }
  .brand-lockup:has(.hand-grouping) .brand-suits { display: none; }
}
@container (max-width: 12rem) {
  .brand-lockup:has(.hand-grouping) h1 { display: none; }
}

.brand-suits {
  display: flex;
  align-items: center;
  gap: 2px;
}

.brand-suits i {
  display: block;
  width: 0.34rem;
  height: 1.12rem;
  border-radius: 999px;
  background: #facc15;
  box-shadow: 0 0 7px rgba(250, 204, 21, 0.28);
}

.brand-suits i:nth-child(2) {
  background: #ef4444;
}

.brand-suits i:nth-child(3) {
  background: #22c55e;
}

.brand-suits i:nth-child(4) {
  background: #fffdf4;
  border: 1px solid #64748b;
}

.top h1 {
  margin: 0;
  font-size: clamp(0.95rem, calc(var(--effective-vh, 1vh) * 2.2), 1.25rem);
  line-height: 1;
}

.top-slogan {
  margin: 0;
  color: var(--ui-gold-text, #fde68a);
  font-size: clamp(0.6rem, calc(var(--effective-vh, 1vh) * 1.3), 0.8rem);
}

.compact-game-slogan {
  min-width: 0;
  overflow: hidden;
  color: var(--ui-gold-text, #fde68a);
  font-size: clamp(0.62rem, calc(var(--effective-vh, 1vh) * 1.4), 0.78rem);
  line-height: 1;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.top.game-control-header.connection-alert .compact-game-slogan {
  display: none;
}

.compact-viewport .game-control-header.connection-alert .brand-suits { display: none; }
.compact-viewport .game-control-header.connection-alert .brand-lockup { gap: 3px; }

@container (max-width: 16rem) {
  .compact-game-slogan {
    display: none;
  }
}

.meta {
  display: flex;
  gap: clamp(0.35rem, calc(var(--effective-vw, 1vw) * 1), 0.65rem);
  color: var(--ui-accent-text, #93c5fd);
  font-size: clamp(0.6rem, calc(var(--effective-vh, 1vh) * 1.4), 0.78rem);
  align-items: center;
}

.meta span {
  white-space: nowrap;
}

.meta.front-lobby-meta {
  flex-direction: row;
  flex-wrap: nowrap;
  gap: 0.45rem;
  overflow: visible;
  color: var(--ui-muted, #cbd5e1);
  font-size: 0.88rem;
}

.front-lobby-identity strong {
  color: var(--ui-text, #f8fafc);
  font-size: 1rem;
}

.front-lobby-meta .change-name {
  border-color: var(--ui-accent-text, #0ea5e9);
  color: var(--ui-accent-text, #e0f2fe);
}

.layout.game-tools-active .hu-mask,
.layout.game-tools-active .rules-mask,
.layout.game-tools-active :deep(.declare-mask:not(.embedded)) {
  top: calc(var(--game-header-height) + 0.45rem);
}

.lobby {
  background: var(--ui-panel, #0b1220);
  border: 1px solid var(--ui-raised, #1e293b);
  border-radius: 12px;
  padding: 12px;
  color: var(--ui-text, #e2e8f0);
  display: grid;
  gap: 0.9rem;
}

.entry-shell {
  background: var(--ui-panel, #0b1220);
  border: 1px solid var(--ui-raised, #1e293b);
  border-radius: 18px;
  padding: clamp(0.9rem, 2vh, 1.3rem);
  color: var(--ui-text, #e2e8f0);
  display: grid;
  gap: 1rem;
}

.sync-shell {
  display: grid;
}

.sync-card {
  background: var(--ui-panel, #0b1220);
  border: 1px solid var(--ui-raised, #1e293b);
  border-radius: 18px;
  padding: clamp(1rem, 2vh, 1.4rem);
  color: var(--ui-text, #e2e8f0);
  display: grid;
  gap: 0.45rem;
}

.sync-message {
  display: grid;
  gap: 0.45rem;
}

.resume-cancel {
  width: fit-content;
  min-height: 2.65rem;
  padding: 0.55rem 0.85rem;
  border: 1px solid #475569;
  border-radius: 0.7rem;
  background: var(--ui-raised, #1e293b);
  color: var(--ui-text, #f8fafc);
  font-size: 1rem;
  font-weight: 750;
}

.sync-actions {
  margin-top: 0.35rem;
  display: flex;
  flex-wrap: wrap;
  gap: 0.55rem;
}

.resume-retry {
  width: fit-content;
  min-height: 2.65rem;
  padding: 0.55rem 0.85rem;
  border: 1px solid var(--ui-accent, #38bdf8);
  border-radius: 0.7rem;
  background: var(--ui-raised, #075985);
  color: var(--ui-text, #f0f9ff);
  font-size: 1rem;
  font-weight: 800;
}

.resume-cancel:focus-visible,
.resume-retry:focus-visible {
  outline: 3px solid rgba(var(--ui-accent-rgb, 56, 189, 248), 0.42);
  outline-offset: 2px;
}

.entry-hero {
  display: grid;
  gap: 0.45rem;
}

.entry-kicker,
.lobby-kicker {
  margin: 0;
  color: var(--ui-gold-text, #fbbf24);
  font-size: 0.78rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.entry-hero h2,
.lobby-head h2 {
  margin: 0;
  font-size: clamp(1.2rem, 2.8vh, 1.6rem);
}

.entry-desc {
  margin: 0;
  color: var(--ui-muted, #cbd5e1);
  max-width: 70ch;
  line-height: 1.65;
}

.entry-card {
  display: grid;
  gap: 0.85rem;
  padding: 1rem;
  border-radius: 16px;
  border: 1px solid var(--ui-raised, #334155);
  background: linear-gradient(180deg, rgba(var(--ui-panel-rgb, 15, 23, 42), 0.98), rgba(var(--ui-raised-rgb, 30, 41, 59), 0.92));
}

.entry-field {
  display: grid;
  gap: 0.45rem;
}

.entry-field span {
  color: var(--ui-text, #bfdbfe);
  font-size: 0.85rem;
  font-weight: 600;
}

.entry-input {
  width: min(26rem, 100%);
  min-height: 2.8rem;
  border-radius: 12px;
  border: 1px solid #475569;
  background: var(--ui-page, #020617);
  color: var(--ui-text, #f8fafc);
  padding: 0.7rem 0.85rem;
  font-size: 1rem;
}

.entry-input:focus {
  outline: none;
  border-color: var(--ui-accent-text, #38bdf8);
  box-shadow: 0 0 0 3px rgba(var(--ui-accent-rgb, 56, 189, 248), 0.18);
}

.lobby-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 0.75rem;
}

.mode-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 0.75rem;
}

.mode-card {
  border: 1px solid var(--ui-raised, #334155);
  border-radius: 14px;
  background: linear-gradient(180deg, var(--ui-panel, #172033) 0%, var(--ui-panel, #0f172a) 100%);
  color: var(--ui-text, #e2e8f0);
  padding: 0.9rem;
  display: grid;
  gap: 0.45rem;
  text-align: left;
  cursor: pointer;
}

.mode-card.active {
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
  font-size: 0.98rem;
}

.mode-head span {
  font-size: 0.72rem;
  color: var(--ui-accent-text, #93c5fd);
  white-space: nowrap;
}

.mode-card p {
  margin: 0;
  color: var(--ui-muted, #cbd5e1);
  line-height: 1.55;
  font-size: 0.84rem;
}

.lobby-slogan {
  margin: 0 0 0.65rem;
  color: var(--ui-gold-text, #fef3c7);
  font-size: clamp(0.82rem, 1.8vh, 1rem);
  font-weight: 700;
  letter-spacing: 0.04em;
}

.lobby-rule-tip {
  margin: 0;
  color: var(--ui-accent-text, #93c5fd);
  font-size: clamp(0.72rem, 1.5vh, 0.88rem);
}

.lobby-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 10px 0;
}

.primary,
.ghost {
  border: none;
  border-radius: 8px;
  padding: 10px 14px;
  cursor: pointer;
  min-height: 48px;
}

.primary {
  background: var(--ui-raised, #2563eb);
  color: #fff;
}

.primary:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.ghost {
  background: var(--ui-panel, #1f2937);
  color: var(--ui-text, #e2e8f0);
  border: 1px solid var(--ui-raised, #334155);
}

.player-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.player-item {
  background: var(--ui-panel, #111827);
  border: 1px solid var(--ui-raised, #334155);
  border-radius: 8px;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.lobby-mode-grid {
  margin-top: -0.1rem;
}

.error {
  color: var(--ui-danger-text, #fca5a5);
}

.hu-mask {
  position: fixed;
  inset: 0;
  background: rgba(var(--ui-page-rgb, 2, 6, 23), 0.55);
  display: flex;
  justify-content: center;
  align-items: center;
  z-index: 80;
  padding: max(0.35rem, var(--safe-top)) max(0.35rem, var(--safe-right))
    max(0.35rem, var(--safe-bottom)) max(0.35rem, var(--safe-left));
}

.rules-mask {
  position: fixed;
  inset: 0;
  background: rgba(var(--ui-page-rgb, 2, 6, 23), 0.72);
  display: flex;
  justify-content: center;
  align-items: center;
  z-index: 92;
  padding: max(0.35rem, var(--safe-top)) max(0.35rem, var(--safe-right))
    max(0.35rem, var(--safe-bottom)) max(0.35rem, var(--safe-left));
}

.rules-panel {
  width: min(920px, 96vw);
  max-height: 88vh;
  overflow: auto;
  border-radius: 20px;
  background: radial-gradient(circle at top left, rgba(var(--ui-panel-rgb, 250, 204, 21), 0.14), transparent 30%),
    linear-gradient(180deg, var(--ui-raised, #fffdf7) 0%, var(--ui-panel, #f8fafc) 100%);
  color: var(--ui-text, #0f172a);
  box-shadow: 0 24px 70px rgba(var(--ui-panel-rgb, 15, 23, 42), 0.42);
  padding: clamp(1rem, 2.4vh, 1.35rem);
  display: grid;
  gap: 0.9rem;
}

.rules-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 0.8rem;
  position: sticky;
  top: calc(-1 * clamp(1rem, 2.4vh, 1.35rem));
  z-index: 3;
  padding: clamp(1rem, 2.4vh, 1.35rem) 0 0.7rem;
  background: linear-gradient(180deg, var(--ui-raised, #fffdf7) 82%, rgba(var(--ui-panel-rgb, 255, 253, 247), 0));
}

.rules-kicker {
  margin: 0 0 0.2rem;
  color: var(--ui-danger-text, #b45309);
  font-size: 0.78rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.rules-head h2 {
  margin: 0;
  font-size: clamp(1.2rem, 2.5vh, 1.55rem);
}

.rules-slogan {
  margin: 0.35rem 0 0;
  color: var(--ui-danger-text, #7c2d12);
  font-weight: 700;
  font-size: clamp(0.84rem, 1.75vh, 0.98rem);
}

.rules-decision-reminder {
  position: sticky;
  top: clamp(4.7rem, 12vh, 6.2rem);
  z-index: 2;
  min-height: 2.8rem;
  padding: 0.55rem 0.7rem;
  border: 1px solid #f59e0b;
  border-radius: 0.8rem;
  background: var(--ui-raised, #fffbeb);
  color: var(--ui-danger-text, #78350f);
  box-shadow: 0 5px 16px rgba(120, 53, 15, 0.14);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.7rem;
  font-size: max(0.88rem, 14px);
}

.rules-decision-reminder button {
  flex: 0 0 auto;
  min-height: 2.35rem;
  padding: 0.35rem 0.7rem;
  border: 1px solid #b45309;
  border-radius: 0.65rem;
  background: var(--ui-raised, #b45309);
  color: var(--ui-text, #fff7ed);
  font-size: max(0.88rem, 14px);
  font-weight: 850;
}

.rules-section {
  display: grid;
  gap: 0.55rem;
  padding: 0.9rem 1rem;
  border-radius: 16px;
  border: 1px solid var(--ui-text, #e2e8f0);
  background: rgba(var(--ui-panel-rgb, 255, 255, 255), 0.82);
}

.rules-section h3 {
  margin: 0;
  font-size: clamp(0.96rem, 1.9vh, 1.1rem);
}

.rules-list {
  margin: 0;
  padding-left: 1.15rem;
  display: grid;
  gap: 0.38rem;
  color: var(--ui-text, #334155);
  font-size: clamp(0.78rem, 1.6vh, 0.92rem);
  line-height: 1.55;
}

.rules-chip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
}

.rules-chip {
  display: inline-flex;
  align-items: center;
  min-height: 2rem;
  padding: 0.2rem 0.68rem;
  border-radius: 999px;
  background: var(--ui-raised, #eff6ff);
  border: 1px solid #bfdbfe;
  color: var(--ui-accent-text, #1d4ed8);
  font-size: 0.82rem;
  font-weight: 600;
}

.hu-panel {
  background: var(--ui-panel, #f8fafc);
  color: var(--ui-text, #0f172a);
  padding: clamp(0.9rem, 2vh, 1.2rem) clamp(1rem, 2.4vw, 1.4rem);
  border-radius: 12px;
  min-width: 300px;
  max-width: min(92vw, 1100px);
  max-height: 86vh;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  font-size: clamp(0.84rem, 1.45vh, 1rem);
}

.hu-panel:focus-visible {
  outline: 3px solid var(--ui-accent, #38bdf8);
  outline-offset: -3px;
}

/* Paper score sheet laid over the felt. The compact view keeps its fixed header. */
html[data-skin="puxian-house"] .layout .hu-panel {
  background-color: #f3ead6;
  background-image: linear-gradient(105deg, #fbf5e7, #f3ead6 80%, #efe3c9);
  color: #382e23;
  border: 1px solid #ad9270;
  border-radius: 5px;
  box-shadow: 0 1px 0 #fdf8ee, 0 3px 0 #b7a489, 0 5px 0 #e5d8bd, 0 12px 30px #11211a52;
}
html[data-skin="puxian-house"] .layout .round-overview {
  background: transparent;
  border: solid #9f7960;
  border-width: 1px 0 3px;
  border-bottom-style: double;
  border-radius: 0;
}
html[data-skin="puxian-house"] .settlement-fixed-head h2 {
  color: #8a3c2d;
  font-family: var(--skin-font);
  letter-spacing: .05em;
  border-left: 3px double #a55a45;
  padding-left: .5rem;
}
html[data-skin="puxian-house"] .layout .settlement-item {
  border: 0;
  border-bottom: 1px solid #c5b597;
  border-radius: 0;
  background: transparent;
}
html[data-skin="puxian-house"] .layout .settlement-item.winner {
  background: linear-gradient(90deg, #e4d9b860, transparent);
  box-shadow: inset 3px 0 #92563b;
}
html[data-skin="puxian-house"] .layout .hu-panel :is(.score-total, .round-overview b).positive {
  color: #245b43;
}
html[data-skin="puxian-house"] .layout .hu-panel :is(.score-total, .round-overview b).negative {
  color: #8c3d2d;
}
.winning-slip {
  display: flex;
  align-items: center;
  gap: .2rem;
  color: var(--ui-text);
}
.winning-slip-caption { font-size: .82rem; margin-right: .25rem; }
.slip-face {
  display: inline-flex;
  align-items: baseline;
  gap: .1rem;
  padding: .18rem .28rem;
  border: 1px solid #79694e;
  border-radius: 3px;
  box-shadow: 0 1px 0 #715d44;
  font-size: .72rem;
  color: #211e19;
  background: #f6edda;
}
.slip-face b { font-size: 1rem; }
.slip-face[data-color="red"] { background: #e8957f; }
.slip-face[data-color="yellow"] { background: #efce75; }
.slip-face[data-color="green"] { background: #a1cda5; }
.slip-face[data-incoming] { margin-right: .18rem; border-bottom: 2px solid #803b20; }
.layout:not(.compact-viewport) .winning-slip {
  grid-column: 2;
  grid-row: 1 / span 3;
  justify-self: end;
}
.layout.compact-viewport .winning-slip { gap: .12rem; }
.layout.compact-viewport .slip-face { padding: .05rem .16rem; }

.settlement-heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.layout.compact-viewport .settlement-heading { display: contents; }

.settlement-fixed-head {
  flex: 0 0 auto;
}

.settlement-fixed-head h2 {
  margin: 0;
}

.settlement-scroll-region {
  flex: 1 1 auto;
  min-height: 0;
  margin-top: 0.65rem;
  padding-right: 0.2rem;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  -webkit-overflow-scrolling: touch;
}

.settlement-scroll-region:focus-visible {
  outline: 3px solid #2563eb;
  outline-offset: -3px;
  border-radius: 0.55rem;
}

.settlement-loading,
.round-overview {
  margin-top: 0.65rem;
  padding: 0.75rem 0.9rem;
  border-radius: 12px;
  display: grid;
  gap: 0.28rem;
}

.settlement-loading {
  border: 1px solid #bfdbfe;
  background: var(--ui-raised, #eff6ff);
  color: var(--ui-accent-text, #1e3a8a);
}

.settlement-loading span {
  color: var(--ui-text, #334155);
}

.round-overview {
  border: 2px solid #f59e0b;
  background: var(--ui-raised, #fffbeb);
  color: var(--ui-danger-text, #451a03);
}

.round-overview strong {
  font-size: clamp(1.1rem, 2.8vh, 1.45rem);
}

.round-overview > span {
  font-size: clamp(0.96rem, 2.2vh, 1.15rem);
}

.round-overview .round-number {
  color: var(--ui-danger-text, #92400e);
  font-weight: 800;
  letter-spacing: 0.03em;
}

.round-overview .cumulative-overview {
  width: fit-content;
  padding: 0.22rem 0.55rem;
  border-radius: 999px;
  background: var(--ui-panel, #fef3c7);
  font-weight: 750;
}

.round-overview small {
  color: var(--ui-muted, #57534e);
  font-size: clamp(0.78rem, 1.6vh, 0.9rem);
}

.round-overview b.positive {
  color: var(--ui-accent-text, #166534);
}

.round-overview b.negative {
  color: var(--ui-danger-text, #b91c1c);
}

.round-overview b.neutral {
  color: var(--ui-text, #0f172a);
}

.settlement {
  margin-top: 12px;
  border-top: 1px dashed var(--ui-muted, #cbd5e1);
  padding-top: 10px;
}

.settlement h3 {
  margin: 0 0 8px;
  font-size: 15px;
}

@media (max-width: 720px) and (pointer: fine) {
  .rules-head {
    flex-direction: column;
  }

  .rules-panel {
    width: min(100vw, 100%);
    max-height: 100vh;
    border-radius: 16px;
  }
}

.end-global-info {
  margin: 6px 0 0;
  color: var(--ui-danger-text, #f59e0b);
  font-weight: 600;
}

.settlement-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.settlement-item {
  position: relative;
  border: 1px solid var(--ui-muted, #cbd5e1);
  border-radius: 10px;
  background: var(--ui-raised, #ffffff);
  padding: clamp(0.5rem, 1.1vh, 0.75rem);
}

.settlement-item.winner {
  box-shadow: 0 10px 24px rgba(59, 130, 246, 0.12);
}

.settlement-item.winner::after {
  content: "";
  position: absolute;
  inset: -2px;
  border-radius: 12px;
  padding: 2px;
  background: linear-gradient(135deg, var(--ui-raised, #f43f5e), var(--ui-raised, #f59e0b), var(--ui-raised, #22c55e), var(--ui-accent, #38bdf8), var(--ui-raised, #a855f7));
  -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor;
  mask-composite: exclude;
  pointer-events: none;
  animation: settlement-winner-glow 2.4s linear infinite;
}

.settlement-head {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  align-items: center;
  min-height: 2.75rem;
  cursor: pointer;
  list-style: none;
  border-radius: 0.45rem;
}

.settlement-head::-webkit-details-marker {
  display: none;
}

.settlement-head:focus-visible {
  outline: 3px solid #2563eb;
  outline-offset: 2px;
}

.settlement-person,
.settlement-result {
  min-width: 0;
  display: grid;
  align-content: center;
}

.settlement-result {
  flex: 0 0 auto;
  justify-items: end;
  gap: 0.12rem;
}

.score-caption,
.cumulative-total {
  font-size: clamp(0.72rem, 1.35vh, 0.82rem);
  font-weight: 700;
  line-height: 1.2;
}

.score-caption {
  color: var(--ui-muted, #64748b);
}

.cumulative-total {
  padding: 0.12rem 0.42rem;
  border-radius: 999px;
  background: var(--ui-panel, #f1f5f9);
  font-weight: 750;
}

.cumulative-total.positive {
  color: var(--ui-accent-text, #166534);
}

.cumulative-total.negative {
  color: var(--ui-danger-text, #b91c1c);
}

.cumulative-total.neutral {
  color: var(--ui-text, #334155);
}

.settlement-name {
  display: block;
  margin: 0 0 4px;
  font-weight: 600;
  font-size: clamp(0.92rem, 1.7vh, 1.08rem);
}

.settlement-bot-badge {
  display: inline-flex;
  align-items: center;
  min-height: 1.35rem;
  margin-left: 0.35rem;
  padding: 0.05rem 0.38rem;
  border: 1px solid var(--ui-accent, #7dd3fc);
  border-radius: 999px;
  background: var(--ui-panel, #e0f2fe);
  color: var(--ui-accent-text, #075985);
  font-size: 0.72em;
  font-weight: 800;
  line-height: 1;
  vertical-align: middle;
}

.settlement-meta {
  display: block;
  margin: 0;
  font-size: clamp(0.72rem, 1.25vh, 0.84rem);
  color: var(--ui-text, #334155);
}

.settlement-toggle-label {
  color: var(--ui-accent-text, #1d4ed8);
  font-size: clamp(0.7rem, 1.2vh, 0.8rem);
  font-weight: 700;
  white-space: nowrap;
}

.settlement-toggle-open {
  display: none;
}

.settlement-item[open] .settlement-toggle-closed {
  display: none;
}

.settlement-item[open] .settlement-toggle-open {
  display: inline;
}

.settlement-item-body {
  margin-top: 0.4rem;
  padding-top: 0.15rem;
  border-top: 1px solid var(--ui-text, #e2e8f0);
}

.settlement-cards {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.settlement-cards.compact {
  gap: 4px;
}

.settlement-empty {
  margin: 0;
  color: var(--ui-muted, #64748b);
}

.settlement-zone {
  margin-top: 8px;
  padding-top: 6px;
  border-top: 1px dashed var(--ui-text, #e2e8f0);
}

.zone-title {
  margin: 0 0 6px;
  font-size: clamp(0.72rem, 1.25vh, 0.84rem);
  color: var(--ui-text, #334155);
  font-weight: 600;
}

.settlement-group-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.settlement-group {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 2rem;
  max-width: 100%;
  padding: 0.24rem 0.32rem;
  border-radius: 0.72rem;
  border: 1px solid rgba(var(--ui-muted-rgb, 148, 163, 184), 0.8);
  background: rgba(var(--ui-panel-rgb, 241, 245, 249), 0.9);
}

.settlement-group.meld {
  border-color: rgba(var(--ui-muted-rgb, 148, 163, 184), 0.9);
  background: rgba(var(--ui-panel-rgb, 241, 245, 249), 0.92);
}

.settlement-group.fish {
  border-color: rgba(14, 165, 233, 0.6);
  background: rgba(var(--ui-panel-rgb, 224, 242, 254), 0.9);
}

.settlement-group.public {
  border-color: rgba(245, 158, 11, 0.6);
  background: rgba(var(--ui-panel-rgb, 254, 243, 199), 0.92);
}

.settlement-group.strong {
  border-color: rgba(185, 28, 28, 0.92);
  border-width: 2px;
  background: linear-gradient(180deg, rgba(var(--ui-panel-rgb, 255, 251, 235), 0.98), rgba(var(--ui-panel-rgb, 254, 242, 242), 0.96));
  box-shadow: 0 0 0 1px rgba(185, 28, 28, 0.12) inset;
}

.settlement-group-badge {
  flex: 0 0 auto;
  min-width: 1.5rem;
  height: 1.5rem;
  border-radius: 999px;
  border: 1px solid rgba(100, 116, 139, 0.55);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: rgba(var(--ui-panel-rgb, 15, 23, 42), 0.88);
  color: var(--ui-text, #e2e8f0);
  font-size: clamp(0.68rem, 1.15vh, 0.78rem);
  font-weight: 700;
}

.score-breakdown {
  margin-top: 8px;
  padding-top: 6px;
  border-top: 1px dashed var(--ui-text, #e2e8f0);
}

.score-formula {
  display: grid;
  gap: 0.4rem;
}

.score-formula p {
  margin: 0;
  color: var(--ui-text, #0f172a);
  font-weight: 700;
}

.score-formula ul {
  margin: 0;
  padding-left: 18px;
}

.score-formula li {
  color: var(--ui-text, #0f172a);
  font-size: clamp(0.72rem, 1.25vh, 0.84rem);
}

.score-breakdown ul {
  margin: 0;
  padding-left: 18px;
}

.score-breakdown li {
  font-size: clamp(0.72rem, 1.25vh, 0.84rem);
  color: var(--ui-text, #0f172a);
}

.score-total {
  display: block;
  margin: 0;
  font-weight: 700;
  font-size: clamp(0.92rem, 1.75vh, 1.12rem);
}

.score-total.positive {
  color: var(--ui-accent-text, #166534);
}

.score-total.negative {
  color: var(--ui-danger-text, #b91c1c);
}

.score-total.neutral {
  color: var(--ui-text, #0f172a);
}

.end-actions {
  flex: 0 0 auto;
  display: flex;
  gap: 8px;
  margin-top: 14px;
}

.practice-restart-actions {
  display: grid;
  grid-template-columns: 1fr 1.5fr;
  gap: 12px;
}

.practice-intro-note {
  margin: 0 0 0.55rem;
  padding: 0.5rem 0.65rem;
  border-inline-start: 3px solid var(--ui-accent);
  color: var(--ui-text);
  background: var(--ui-raised);
  font-size: 0.875rem;
  line-height: 1.4;
}

.host-actions-hint {
  margin: 0;
  color: var(--ui-muted, #475569);
  font-size: 0.82rem;
  line-height: 1.45;
}

.settlement-choice-note {
  flex-basis: 100%;
}

.practice-feedback-hint { align-self: center; }

.hu-panel > .end-actions {
  z-index: 5;
  padding-top: 0.65rem;
  border-top: 1px solid var(--ui-muted, #cbd5e1);
  background: var(--ui-panel, #f8fafc);
}

.table-return-mask {
  position: fixed;
  inset: 0;
  z-index: 130;
  display: grid;
  place-items: center;
  padding: max(0.7rem, env(safe-area-inset-top)) max(0.7rem, env(safe-area-inset-right))
    max(0.7rem, env(safe-area-inset-bottom)) max(0.7rem, env(safe-area-inset-left));
  background: rgba(var(--ui-page-rgb, 2, 6, 23), 0.78);
}

.table-return-dialog {
  width: min(23rem, calc(var(--effective-viewport-width, 100vw) - 1.4rem));
  max-height: calc(var(--effective-viewport-height, 100vh) - 1.4rem);
  overflow: auto;
  padding: 1rem;
  border: 1px solid rgba(var(--ui-muted-rgb, 148, 163, 184), 0.48);
  border-radius: 1rem;
  background: linear-gradient(160deg, var(--ui-panel, #111827), var(--ui-page, #020617));
  color: var(--ui-text, #f8fafc);
  text-align: center;
  box-shadow: 0 20px 48px rgba(var(--ui-page-rgb, 2, 6, 23), 0.62);
}

.table-return-symbol {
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

.table-return-symbol.next-round {
  background: var(--ui-raised, #14532d);
  color: var(--ui-text, #dcfce7);
  font-weight: 900;
}

.table-return-dialog h2,
.table-return-dialog p {
  margin: 0;
}

.table-return-dialog h2 {
  font-size: 1.2rem;
}

.table-return-dialog p {
  margin-top: 0.5rem;
  color: var(--ui-muted, #cbd5e1);
  font-size: 0.9rem;
  line-height: 1.55;
}

.table-return-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.6rem;
  margin-top: 0.9rem;
}

.table-return-actions button {
  min-height: 48px;
  padding: 0.55rem 0.65rem;
  border: 1px solid #475569;
  border-radius: 0.72rem;
  background: var(--ui-raised, #1e293b);
  color: var(--ui-text, #f8fafc);
  font-weight: 800;
}

.table-return-actions button.danger {
  border-color: #dc2626;
  background: var(--ui-raised, #b91c1c);
}

@keyframes settlement-winner-glow {
  0% {
    filter: hue-rotate(0deg);
  }
  100% {
    filter: hue-rotate(360deg);
  }
}

@media (max-width: 767px) and (pointer: fine) {
  .player-grid {
    grid-template-columns: 1fr;
  }

  .meta {
    flex-direction: column;
    gap: 4px;
    text-align: right;
  }

  .settlement-list {
    grid-template-columns: 1fr;
  }

  .candidate-cards-preview {
    grid-template-columns: 1fr;
  }

}

@media (max-height: 600px) {
  .layout {
    gap: 0.3rem;
    padding: 0.25rem;
  }

  .top {
    padding: 0.2rem 0.4rem;
  }

  .top h1 {
    font-size: clamp(0.86rem, 2vh, 1.05rem);
  }

  .meta {
    gap: 0.35rem;
    font-size: clamp(0.55rem, 1.25vh, 0.68rem);
  }

}

@media (max-width: 960px), (max-height: 500px) {
  .layout {
    --game-header-height: max(2.5rem, 40px);
    gap: calc(var(--effective-vh, 1vh) * 0.7);
    padding: max(0.25rem, var(--safe-top)) max(0.25rem, var(--safe-right))
      max(0.25rem, var(--safe-bottom)) max(0.25rem, var(--safe-left));
  }

  .layout.playing,
  .layout.table-active {
    grid-template-rows: auto minmax(0, 1fr) auto;
  }

  .top {
    border-radius: calc(var(--effective-vh, 1vh) * 1.2);
    padding: calc(var(--effective-vh, 1vh) * 0.45) calc(var(--effective-vw, 1vw) * 1.2);
  }

  .top h1 {
    font-size: clamp(0.85rem, calc(var(--effective-vh, 1vh) * 2.2), 1.05rem);
  }

  .meta {
    font-size: clamp(0.54rem, calc(var(--effective-vh, 1vh) * 1.3), 0.66rem);
    gap: calc(var(--effective-vw, 1vw) * 1);
    flex-wrap: nowrap;
    justify-content: flex-end;
    overflow: hidden;
  }

  .install-app-entry {
    min-height: max(2.2rem, 36px);
    padding: 0.28rem 0.5rem;
    font-size: max(0.78rem, 13px);
  }

  .layout.ultra-compact-viewport .install-label-full {
    display: none;
  }

  .layout.ultra-compact-viewport .install-label-short {
    display: inline;
  }

  .layout.ultra-compact-viewport .update-label-full {
    display: none;
  }

  .layout.ultra-compact-viewport .update-label-short {
    display: inline;
  }

  .layout.compact-landscape.table-active {
    grid-template-rows: var(--game-header-height) minmax(0, 1fr);
    gap: 0.2rem;
    padding: max(0.15rem, var(--safe-top)) max(0.15rem, var(--safe-right))
      max(0.15rem, var(--safe-bottom)) max(0.15rem, var(--safe-left));
  }

  .top.game-control-header {
    border-radius: 0.65rem;
    padding-inline: 0.45rem;
  }
}

.layout.compact-viewport .hu-mask,
.layout.compact-viewport .rules-mask {
  align-items: stretch;
}

.layout.compact-viewport .rules-panel,
.layout.compact-viewport .hu-panel {
  width: 100%;
  max-width: none;
  min-width: 0;
  height: 100%;
  max-height: none;
  border-radius: 12px;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
}

.layout.compact-viewport .rules-panel {
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  gap: 0.55rem;
  padding: 0.65rem;
}

.layout.compact-viewport .rules-head {
  grid-column: 1 / -1;
  top: -0.65rem;
  padding: 0.65rem 0 0.45rem;
}

.layout.compact-viewport .rules-section {
  padding: 0.65rem;
  border-radius: 12px;
}

.layout.compact-viewport .rules-list {
  font-size: max(0.9rem, 15px);
  line-height: 1.5;
}

.layout.compact-viewport .rules-chip {
  min-height: 2.15rem;
  font-size: max(0.84rem, 14px);
}

.layout.compact-viewport .hu-panel {
  padding: 0.3rem 0.65rem;
}

.layout.compact-viewport .settlement-fixed-head {
  display: flex;
  align-items: center;
  gap: 0.55rem;
}

.layout.compact-viewport .settlement-fixed-head h2 {
  flex: 0 0 auto;
  font-size: 1.08rem;
  line-height: 1.15;
}

.layout.compact-viewport .round-overview,
.layout.compact-viewport .settlement-loading {
  flex: 1 1 auto;
  min-width: 0;
  margin-top: 0;
  padding: 0.28rem 0.5rem;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  column-gap: 0.55rem;
  row-gap: 0.12rem;
  line-height: 1.15;
}

.layout.compact-viewport .round-overview strong,
.layout.compact-viewport .settlement-loading strong {
  flex: 0 0 auto;
  font-size: 1rem;
  white-space: nowrap;
}

.layout.compact-viewport .round-overview > span,
.layout.compact-viewport .settlement-loading > span {
  flex: 0 0 auto;
  font-size: 0.88rem;
  white-space: nowrap;
}

.layout.compact-viewport .round-overview .round-number {
  flex: 0 0 auto;
  font-size: 0.78rem;
  line-height: 1.15;
  white-space: nowrap;
}

.layout.compact-viewport .round-overview .cumulative-overview {
  width: auto;
  padding: 0.18rem 0.4rem;
  font-size: 0.84rem;
}

.layout.compact-viewport .settlement-overview-help {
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

.layout.compact-viewport .settlement-scroll-region {
  margin-top: 0.15rem;
  padding-right: 0.15rem;
}

.layout.compact-viewport .end-global-info {
  display: none;
}

.layout.compact-viewport .settlement-player-section {
  margin-top: 0;
  padding-top: 0;
  border-top: 0;
}

.layout.compact-viewport .settlement-player-section > h3 {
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

.layout.compact-viewport .settlement-list {
  grid-template-columns: minmax(0, 1fr);
  gap: 0;
}

.layout.compact-viewport .settlement-name {
  margin-bottom: 0.1rem;
  font-size: 0.94rem;
  font-weight: 750;
}

.layout.compact-viewport .settlement-item {
  padding: 0 0.4rem;
}

.layout.compact-viewport .settlement-head {
  min-height: 2.25rem;
  gap: 0.45rem;
}

.layout.compact-viewport .settlement-item[open] > .settlement-head {
  position: sticky;
  top: 0;
  z-index: 2;
  margin: -0.12rem -0.25rem 0;
  padding: 0.12rem 0.25rem;
  border-bottom: 1px solid #bfdbfe;
  background: var(--ui-raised, #ffffff);
  box-shadow: 0 0.2rem 0.35rem rgba(var(--ui-panel-rgb, 15, 23, 42), 0.08);
}

.layout.compact-viewport .settlement-item.winner[open] > .settlement-head {
  background: var(--ui-panel, #f8fafc);
}

.layout.compact-viewport .settlement-meta,
.layout.compact-viewport .zone-title,
.layout.compact-viewport .score-formula li,
.layout.compact-viewport .score-breakdown li {
  font-size: clamp(0.78rem, 3.2vh, 0.92rem);
  line-height: 1.4;
}

.layout.compact-viewport .settlement-meta,
.layout.compact-viewport .settlement-toggle-label {
  font-size: 0.75rem;
  line-height: 1.2;
}

.layout.compact-viewport .score-total {
  font-size: 1rem;
}

.layout.compact-viewport .score-caption,
.layout.compact-viewport .cumulative-total {
  font-size: 0.7rem;
}

.layout.compact-viewport .settlement-cards :deep(.size-sm.mode-large) {
  width: clamp(2rem, 9vh, 2.25rem);
  height: clamp(2.2rem, 10vh, 2.5rem);
  font-size: clamp(1rem, 4.4vh, 1.15rem);
}

.layout.compact-viewport .hu-panel > .end-actions {
  margin-top: 0;
  padding-top: 0.15rem;
  row-gap: 0.15rem;
}

.layout.compact-viewport .ghost.mini,
.layout.compact-viewport .primary,
.layout.compact-viewport .ghost {
  min-height: 48px;
}

.layout.ultra-compact-viewport .top-slogan,
.layout.ultra-compact-viewport .meta > span:not(:first-child) {
  display: none;
}

.layout.ultra-compact-viewport :deep(.game-tools .tool-label) { display: none; }
.layout.ultra-compact-viewport :deep(.game-tools .tool-button) { width: 44px; min-width: 44px; padding-inline: 0; gap: 0; }
.layout.ultra-compact-viewport :deep(.game-tools .tool-button svg) { width: 20px; height: 20px; }

.layout.ultra-compact-viewport .rules-slogan {
  display: none;
}

.layout.ultra-compact-viewport .rules-list {
  line-height: 1.45;
}

.layout.reduce-motion :deep(*),
.layout.reduce-motion :deep(*::before),
.layout.reduce-motion :deep(*::after) {
  animation-delay: 0ms !important;
  animation-duration: 0.01ms !important;
  animation-iteration-count: 1 !important;
  scroll-behavior: auto !important;
  transition-delay: 0ms !important;
  transition-duration: 0.01ms !important;
}

.layout.reduce-motion :deep(.fx-card),
.layout.reduce-motion :deep(.dealer-flight) {
  display: none !important;
}

@media (prefers-reduced-motion: reduce) {
  .layout :deep(*),
  .layout :deep(*::before),
  .layout :deep(*::after) {
    animation-delay: 0ms !important;
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    scroll-behavior: auto !important;
    transition-delay: 0ms !important;
    transition-duration: 0.01ms !important;
  }

  .layout :deep(.fx-card),
  .layout :deep(.dealer-flight) {
    display: none !important;
  }
}

/* Keep the title and return action visible while only the illustrated guide scrolls. */
.layout .rules-panel { display: flex; flex-direction: column; overflow: hidden; background: var(--ui-raised, #111e30); color: var(--ui-text, #f8fafc); }
.layout .rules-head { position: static; flex-direction: row; align-items: center; padding: 0; background: var(--ui-raised, #111e30); flex-shrink: 0; }
.layout .rules-kicker { color: var(--ui-gold-text, #fcd34d); }
.layout .rules-slogan { display: none; }
.layout .rules-decision-reminder { position: static; flex-shrink: 0; }
.layout .rules-content { min-height: 0; overflow-y: auto; }
.layout.compact-viewport .rules-head { padding: 0; }
.layout.compact-viewport .rules-kicker { display: none; }
.layout.compact-viewport .rules-decision-reminder { min-height: 0; padding: 5px 8px; }
.small-screen-recommendation { display: flex; align-items: center; flex-wrap: wrap; gap: .35rem; padding: .4rem .65rem; background: var(--ui-panel, #0f172a); border: 1px solid var(--ui-border, #475569); border-radius: .6rem; font-size: 13px; }
.small-screen-recommendation span { flex: 1 1 15rem; }
.small-screen-recommendation button { min-height: 36px; background: var(--ui-raised, #1e293b); color: inherit; border: 1px solid var(--ui-border, #475569); border-radius: .4rem; padding: .3rem .5rem; cursor: pointer; }

.end-actions { flex-wrap: wrap; }
.end-actions > .primary { white-space: nowrap; }
.settlement-friend-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.settlement-friend-tools small { color: var(--ui-muted); font-size: 12px; }
.layout.compact-viewport .settlement-friend-tools { display: contents; }
@media (max-height: 400px) { .settlement-friend-tools small { flex-basis: 100%; font-size: 11px; } }
</style>
