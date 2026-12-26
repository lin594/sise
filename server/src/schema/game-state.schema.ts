import { ArraySchema, MapSchema, Schema, type } from "@colyseus/schema";

export class CardSchema extends Schema {
  @type("string") id: string = "";
  @type("string") color: string = "";
  @type("string") type: string = "";
  @type("string") source: string = "upper";
  @type("boolean") isResponseCard: boolean = false;
}

export class PlayerState extends Schema {
  @type("string") clientId: string = "";
  @type("number") seatIndex: number = -1;
  @type("string") name: string = "";
  @type("number") handCount: number = 0;
  @type("number") visibleGroupScore: number = 0;
  @type("number") declaredKongs: number = 0;
  // 声明有两个玩家私有阶段：正式开局前不公开鱼的牌面，只公开每组张数，
  // 让所有座位能画出已确认的红色牌背而无法反推出具体牌。
  @type("string") declarationStep: "fish" | "kong" | "done" = "fish";
  @type(["number"]) pendingFishGroupSizes = new ArraySchema<number>();
  @type("boolean") declaredReady: boolean = false;
  @type("boolean") lobbyReady: boolean = false;
  @type("boolean") isBot: boolean = false;
  // A connected human who explicitly asked the computer to act for them.
  // Keep this separate from isBot so the UI and future identity system still
  // treat the seat as belonging to the player.
  @type("boolean") isAutoPlay: boolean = false;
  @type("boolean") isConfiguredBot: boolean = false;
  @type("number") botStrength: number = 50;
  @type("number") cumulativeScore: number = 0;
  @type("boolean") connected: boolean = true;
  @type([CardSchema]) discardPile = new ArraySchema<CardSchema>();
  @type([CardSchema]) exposedArea = new ArraySchema<CardSchema>();
  @type(["number"]) exposedGroupSizes = new ArraySchema<number>();
  @type(["string"]) exposedGroupKinds = new ArraySchema<string>();
  @type([CardSchema]) generalArea = new ArraySchema<CardSchema>();
  // Unbound wildcards for the new rule flow. Kept separate from exposed groups.
  @type([CardSchema]) wildcardPool = new ArraySchema<CardSchema>();
  @type([CardSchema]) fishArea = new ArraySchema<CardSchema>();
  // Public confirmation identifier scoped to this occupancy, independent of credentials.
  @type("string") occupancyId: string = "";
  @type("boolean") settlementAccepted: boolean = false;
}

export class GameState extends Schema {
  @type("number") stateRevision: number = 0;
  @type("string") roomMode: "practice" | "friends" | "match" = "practice";
  @type("string") scoringMode: "single" | "cumulative" = "single";
  @type("number") completedRounds: number = 0;
  @type("string") phase: "waiting" | "declaring" | "playing" | "ended" = "waiting";
  @type("number") matchStartsAt: number = 0;
  @type("string") hostPlayerId: string = "";
  @type("string") dealerId: string = "";
  @type("string") dealerPickerId: string = "";
  @type("string") previousWinnerId: string = "";
  @type("string") previousWinnerName: string = "";
  @type("string") previousHuType: string = "";
  @type("string") currentPlayerId: string = "";
  @type("string") responsePhase: "collective" | "local_upper" | "local_draw" = "collective";
  @type({ map: PlayerState }) players = new MapSchema<PlayerState>();
  @type([CardSchema]) publicDiscardPile = new ArraySchema<CardSchema>();
  @type("string") lastAction: string = "";
  @type("number") deckCount: number = 0;
  @type("number") declareEndsAt: number = 0;
  // New-loop fields (target-card based flow).
  @type("boolean") isMoCard: boolean = false;
  @type("string") previousPlayerId: string = "";
  @type("string") currentTurnPlayerId: string = "";
  @type(CardSchema) targetCard: CardSchema = new CardSchema();
  // Optional flow hint for clients during transition.
  @type("string") loopStage: "global_poll" | "local_poll" | "transition" | "discard" | "" = "";
  // Current responder in global interrupt polling.
  @type("string") activeResponderId: string = "";
  // Player who receives the pending card if nobody interrupts the collective window.
  @type("string") pendingReceiverId: string = "";
  // Polling origin seat (who produced targetCard).
  @type("string") pollOriginPlayerId: string = "";
  // Remaining response time for current poll (ms epoch).
  @type("number") responseEndsAt: number = 0;
  @type("string") tableTransitionsJson: string = "[]";
  @type("number") tableEventSeq: number = 0;
  @type("number") presentationUntil: number = 0;
  @type(CardSchema) responseCard: CardSchema = new CardSchema();
  @type(CardSchema) dealerCard: CardSchema = new CardSchema();
  @type("number") matchReplayEndsAt: number = 0;
}
