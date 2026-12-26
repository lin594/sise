import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import type { CardDisplayMode, GameDisplayPreferences, TurnAlertMode } from "@/types/game";
import { normalizeSkin, normalizeTableLayout } from "@/utils/appearance";
import { readStoredValue, writeStoredValue } from "@/utils/safeStorage";

const DISPLAY_PREFERENCES_KEY = "sise_game_display_preferences_v2";
const LEGACY_TABLE_CARD_MODE_KEY = "sise_table_card_mode";

function normalizeCardDisplayMode(value: unknown): CardDisplayMode | null {
  return value === "large" || value === "adaptive" || value === "long" ? value : null;
}

function normalizeTurnAlertMode(value: unknown): TurnAlertMode {
  return value === "sound" || value === "off" || value === "sound-vibration" ? value : "sound-vibration";
}

function readDisplayPreferences(): GameDisplayPreferences {
  const stored = readStoredValue(DISPLAY_PREFERENCES_KEY);
  try {
    if (stored) {
      const parsed = JSON.parse(stored) as Partial<GameDisplayPreferences>;
      return {
        seniorMode: parsed.seniorMode === true,
        showListening: parsed.showListening !== false,
        doubleClickDiscard: parsed.doubleClickDiscard === true,
        seniorDoubleClickDiscard: parsed.seniorDoubleClickDiscard === true,
        skin: normalizeSkin(parsed.skin),
        tableLayout: normalizeTableLayout(parsed.tableLayout),
        handLayout: parsed.handLayout === "single" || parsed.handLayout === "paged" ? parsed.handLayout : "adaptive",
        ownCards: normalizeCardDisplayMode(parsed.ownCards) ?? "adaptive",
        tableCards: normalizeCardDisplayMode(parsed.tableCards) ?? "adaptive",
        seatDirection: parsed.seatDirection === "clockwise" ? "clockwise" : "counterclockwise",
        turnAlert: normalizeTurnAlertMode(parsed.turnAlert),
        paperSounds: parsed.paperSounds === true,
        spokenTurnGuidance: parsed.spokenTurnGuidance === true,
        showCardColorAssist: parsed.showCardColorAssist === true,
        reduceMotion: parsed.reduceMotion === true,
        keepScreenAwake: parsed.keepScreenAwake !== false,
      };
    }
  } catch {
    // Invalid local preferences fall back to the compatible defaults below.
  }

  const legacyMode = readStoredValue(LEGACY_TABLE_CARD_MODE_KEY);
  return {
    seniorMode: false,
    showListening: true,
    doubleClickDiscard: false,
    seniorDoubleClickDiscard: false,
    skin: normalizeSkin(null),
    tableLayout: normalizeTableLayout(null),
    handLayout: "adaptive",
    ownCards: "adaptive",
    tableCards: legacyMode === "simple" ? "large" : legacyMode === "full" ? "long" : "adaptive",
    seatDirection: "counterclockwise",
    turnAlert: "sound-vibration",
    paperSounds: !stored && !legacyMode,
    spokenTurnGuidance: false,
    showCardColorAssist: false,
    reduceMotion: false,
    keepScreenAwake: true,
  };
}

/** Persist the player's choices and apply the senior preset independently. */
export function useDisplayPreferences() {
  const displayPreferences = ref<GameDisplayPreferences>(readDisplayPreferences());
  const showCardColorAssist = computed(() =>
    displayPreferences.value.seniorMode || displayPreferences.value.showCardColorAssist,
  );

  function applyDisplayPreferences() {
    writeStoredValue(DISPLAY_PREFERENCES_KEY, JSON.stringify(displayPreferences.value));
    document.documentElement.classList.toggle("show-card-color-assist", showCardColorAssist.value);
  }

  watch(displayPreferences, applyDisplayPreferences, { deep: true });
  onMounted(applyDisplayPreferences);
  onUnmounted(() => document.documentElement.classList.remove("show-card-color-assist"));
  return { displayPreferences, showCardColorAssist };
}
