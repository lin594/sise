// Private, connection-scoped lobby messages. Never persist or broadcast session IDs.
export interface FriendSeatRequest {
  id: string;
  seatIndex: number;
  occupancyId: string;
  name: string;
}

export interface FriendSeatInbox {
  revision: number;
  waiting: number;
  requests: FriendSeatRequest[];
}

export type FriendSeatCommand =
  | { action: "request"; seatIndex: number; occupancyId: string }
  | { action: "cancel"; id: string }
  | { action: "approve" | "decline"; id: string; revision: number };
