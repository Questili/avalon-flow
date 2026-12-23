import type {
  AvalonAgentId,
  AvalonChatId,
  AvalonChatMember,
  AvalonEvent,
  AvalonMessage,
  AvalonOrgId,
  AvalonWakeupId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import type * as Chat from "../../chat/AvalonChatRepository.ts";
import type * as OwnMessages from "../../chat/ownMessages.ts";
import type { personConnections } from "../../connections/ConnectionRows.ts";
import type * as Memory from "../../memory/Memory.ts";
import type * as MemoryCache from "../../memory/MemoryCache.ts";
import type { ContextEntry, ContextProvider } from "../../runtime/ContextRegistry.ts";
import type { buildWorkSection } from "../../work/workPrompt.ts";
import type { TurnAudience } from "../Audience.ts";
import { encoded, quoteLines } from "../quote.ts";
import type { buildSeat } from "../seat.ts";
import type { setInChat } from "../tracked.ts";
import {
  QUOTE_LABELS,
  TURN_DIVIDER,
  withoutIndexDate,
  type DeltaSection,
  type AvalonLeadPromptError,
  type AvalonLeadPromptInput,
} from "./constants.ts";

export const LEAD_CONTEXT_SCOPES = {
  standard: "standard",
  confined: "confined",
  ownerOnly: "owner_only",
  sharedOnly: "shared_only",
  liveTurn: "live_turn",
} as const;

export type LeadContextScope = (typeof LEAD_CONTEXT_SCOPES)[keyof typeof LEAD_CONTEXT_SCOPES];

export type Part = {
  readonly text: string;
  readonly shared: boolean;
  readonly index?: string;
  // What the standing fingerprint hashes: the line without facts that ride seatNow.
  readonly key?: string;
  readonly legacyText?: string | null;
  readonly transient?: boolean;
  readonly excludeFromObserve?: boolean;
} & (
  | { readonly place: "standing" | "message" }
  | {
      readonly place: "delta";
      readonly section: DeltaSection;
      readonly seqs?: ReadonlyArray<number>;
      readonly changeSeqs?: ReadonlyArray<number>;
    }
);

export type PromptPart =
  | Part
  | { readonly place: "divider"; readonly shared: true; readonly text: string }
  | { readonly place: "legacyHeader"; readonly shared: true; readonly lines: ReadonlyArray<Part> };

export type LeadPartMeta =
  | {
      readonly kind: "part";
      readonly part: Part;
      readonly workChanges?: ReadonlyMap<string, ReadonlySet<number>> | undefined;
    }
  | { readonly kind: "divider" }
  | { readonly kind: "legacyHeader"; readonly lines: ReadonlyArray<Part> };

export type LeadContextEntry = ContextEntry<LeadPartMeta>;

export type LeadContextProvider = ContextProvider<
  LeadContext,
  AvalonLeadPromptError,
  never,
  LeadPartMeta
>;

export const part = (
  place: "standing" | "message" | DeltaSection,
  text: string,
  shared: boolean,
): Part =>
  place === "standing" || place === "message"
    ? { place, text, shared }
    : { place: "delta", section: place, text, shared };

export const ownerPart = (place: Parameters<typeof part>[0], text: string): Part =>
  part(place, text, false);

export const sharedPart = (place: Parameters<typeof part>[0], text: string): Part =>
  part(place, text, true);

export const memoryIndexPart = (body: string): Part => {
  const index = encoded(body);
  const standingBody = encoded(withoutIndexDate(body));
  return { ...ownerPart("standing", quoteLines(QUOTE_LABELS.memoryIndex, [standingBody])), index };
};

export const visible = <T extends PromptPart>(parts: ReadonlyArray<T>, ownerOnly: boolean) =>
  parts.filter((entry) => ownerOnly || entry.shared);

export const partEntry = (
  entry: Part,
  bucket: "static" | "dynamic" = entry.place === "standing" ? "static" : "dynamic",
  workChanges?: ReadonlyMap<string, ReadonlySet<number>>,
): LeadContextEntry => ({
  text: entry.text,
  bucket,
  meta: {
    kind: "part",
    part: entry,
    ...(workChanges === undefined ? {} : { workChanges }),
  },
});

export const dividerEntry = (): LeadContextEntry => ({
  text: TURN_DIVIDER,
  bucket: "static",
  meta: { kind: "divider" },
});

export const legacyHeaderEntry = (
  lines: ReadonlyArray<Part>,
  ownerOnly: boolean,
): LeadContextEntry => ({
  text: visible(lines, ownerOnly)
    .map((line) => line.text)
    .join("\n"),
  bucket: "dynamic",
  meta: { kind: "legacyHeader", lines },
});

export const readFailed = (warning: string) => (cause: unknown) =>
  Effect.logWarning(warning, cause).pipe(Effect.as(null));

export type LeadPromptSnapshot = Effect.Success<
  ReturnType<Memory.Memory["Service"]["readPromptSnapshot"]>
>;
export type LeadSeat = Effect.Success<ReturnType<typeof buildSeat>>;
export type LeadWorkSection = Effect.Success<ReturnType<typeof buildWorkSection>>;
export type LeadConnectionRow = Effect.Success<ReturnType<typeof personConnections>>[number];
export type LeadSetInChatItem = Effect.Success<ReturnType<typeof setInChat>>[number];
export type LeadOwnerTimeZone = Effect.Success<
  ReturnType<MemoryCache.MemoryCache["Service"]["readOwnerTimeZone"]>
>;
export type LeadChatRow = Extract<
  Effect.Success<ReturnType<Chat.AvalonChatRepository["Service"]["getChat"]>>,
  { readonly _tag: "Some" }
>["value"];

export interface LeadRoomMember {
  readonly member: AvalonChatMember;
  readonly name: string;
  readonly owner: boolean;
}

export interface LeadRecentMessage {
  readonly message: AvalonMessage;
  readonly reactions: ReadonlyArray<string>;
  readonly outcome?: string | undefined;
}

export interface LeadBoundedRecentOptions {
  readonly now: number;
  readonly timeZone: string | undefined;
  readonly notice: boolean;
  readonly names?: ReadonlyMap<string, string> | undefined;
  readonly owners?: ReadonlySet<string> | undefined;
}

export interface LeadContext {
  readonly input: AvalonLeadPromptInput;
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly memoryHead: string;
  readonly confined: "review" | "triage" | undefined;
  readonly audience: TurnAudience;
  readonly ownerOnly: boolean;
  readonly continued: boolean;
  readonly inspectingStanding: boolean;
  readonly now: number;
  readonly zone: LeadOwnerTimeZone;
  readonly timeZone: string | undefined;
  readonly lane: AvalonLeadPromptInput["lane"];
  readonly laneChat: LeadChatRow | null | undefined;
  readonly directWith: { readonly personId: string; readonly access: string } | null | undefined;
  readonly room: ReadonlyArray<LeadRoomMember> | null | undefined;
  readonly names: ReadonlyMap<string, string> | undefined;
  readonly briefDue: boolean;
  readonly events: ReadonlyArray<string>;
  readonly replyDue: boolean;
  readonly stored: { readonly domain: string; readonly charter: string } | undefined;
  readonly charter: { readonly domain: string; readonly charter: string } | undefined;
  readonly memoryReader: string | undefined;
  readonly ownLevel: boolean;
  readonly ownRows: ReadonlyArray<LeadConnectionRow> | null;
  /** The person's own mailboxes this turn reads none of: signed out or paused, by address. */
  readonly ownLapsed: ReadonlyArray<string>;
  /** The person has own mailboxes this turn isn't theirs alone to read; never how many. */
  readonly ownElsewhere: boolean;
  readonly sql: SqlClient.SqlClient;
  readonly memory: Memory.Memory["Service"];
  readonly chat: Chat.AvalonChatRepository["Service"];
  readonly cache: MemoryCache.MemoryCache["Service"];
  readonly getSnapshot: () => Effect.Effect<LeadPromptSnapshot | undefined, AvalonLeadPromptError>;
  readonly getSeat: () => Effect.Effect<LeadSeat | undefined>;
  readonly getMoneyOn: () => Effect.Effect<boolean | null>;
  readonly outsideMemoryStamps: () => Effect.Effect<ReadonlyMap<string, string>, SqlError.SqlError>;
  readonly renderMemoryMark: (stamp: string, detailed: boolean) => string;
  readonly speakers: (
    events: ReadonlyArray<AvalonEvent>,
    ownerPersonId: string | undefined,
  ) => Effect.Effect<string | undefined>;
  readonly recent: ReadonlyArray<LeadRecentMessage> | null;
  readonly reactionFeedback: (chatId: AvalonChatId) => Effect.Effect<ReadonlyArray<string>>;
  readonly readWorkContext: (
    input: {
      readonly orgId: AvalonOrgId;
      readonly agentId: AvalonAgentId;
      readonly chatId: AvalonChatId;
      readonly now: number;
      readonly wakeupId: AvalonWakeupId;
    },
    continued: boolean,
  ) => Effect.Effect<{
    readonly work: LeadWorkSection;
    readonly rendered: ReadonlyMap<string, ReadonlySet<number>> | undefined;
  } | null>;
  readonly boundedEvents: (events: ReadonlyArray<string>) => string;
  readonly boundedRecent: (
    messages: ReadonlyArray<LeadRecentMessage>,
    self: AvalonAgentId,
    options: LeadBoundedRecentOptions,
  ) => {
    readonly text: string;
    readonly seqs: ReadonlyArray<number>;
    readonly changeSeqs: ReadonlyArray<number>;
  };
  readonly unreadLines: (
    unread: { readonly shown: ReadonlyArray<OwnMessages.OwnUnread>; readonly total: number },
    lane: string | undefined,
    clock: (at: number) => string,
  ) => string;
  readonly setInChatLine: (items: Array<LeadSetInChatItem>, timeZone: string | undefined) => string;
  readonly groupLine: (
    room: ReadonlyArray<LeadRoomMember>,
    self: AvalonAgentId,
    leadAgentId: AvalonAgentId | null,
  ) => string;
  readonly ownerClock: (at: number, timeZone: string | undefined) => string;
  readonly chatClock: (at: number, now: number, zone: string | undefined) => string;
  readonly clip: (body: string, limit: number) => string;
  readonly limits: {
    readonly budgetLowPercent: number;
    readonly indexMaxLines: number;
    readonly recentBodyOther: number;
  };
}
