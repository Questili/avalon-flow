import type {
  KinAgentId,
  KinChatId,
  KinLeadContact,
  KinLeadsListResult,
  KinMessageRef,
} from "@t3tools/contracts";
import { msg } from "gt-i18n";

import { kinRecordRef, kinSpaceRef } from "./kinDocs.ts";
import type { KinDocAsk, KinPendingRef } from "./kinPendingRef.ts";
import { kinMessageableAgents } from "./kinPeopleChat.ts";
import { kinSetUpChief } from "./kinSetUp.ts";

export type KinAskRecordKind = "task" | "client" | "project" | "doc" | "entry";

export const KIN_ASK_RECORD = {
  askWho: "Ask an agent",
  ask: (name: string) => `Ask ${name}`,
  askSpace: msg("Ask about this Space"),
} as const;

/** An agent the viewer can message, and their chat with it when they have one already. */
export interface KinAskAgent {
  readonly agentId: KinAgentId;
  readonly name: string;
  readonly chatId: KinChatId | null;
}

/**
 * Who an Ask can go to: every agent the new-chat list offers the viewer, in its order. A chat the
 * viewer already has with one is opened as it is; for any other, the chat is made on the pick.
 */
export function kinAskAgents(
  result: {
    readonly leads: ReadonlyArray<
      Pick<KinLeadsListResult["leads"][number], "agentId" | "name" | "ownerChatId"> & {
        readonly retired?: unknown;
      }
    >;
    readonly contacts?:
      | ReadonlyArray<Pick<KinLeadContact, "agentId" | "name" | "intro" | "ownerName" | "chatId">>
      | undefined;
    readonly messageable?: KinLeadsListResult["messageable"];
  } | null,
): ReadonlyArray<KinAskAgent> {
  if (result === null) return [];
  const chats = new Map<string, KinChatId>([
    ...(result.contacts ?? []).map((contact) => [contact.agentId, contact.chatId] as const),
    ...result.leads.map((lead) => [lead.agentId, lead.ownerChatId] as const),
  ]);
  return kinMessageableAgents(result).map(({ agentId, name }) => ({
    agentId,
    name,
    chatId: chats.get(agentId) ?? null,
  }));
}

/** The company's main agent (Chief of staff), only while the viewer may message it. */
export function kinReachableMainAgent(
  result:
    | (Omit<NonNullable<Parameters<typeof kinAskAgents>[0]>, "leads"> & {
        readonly leads: ReadonlyArray<
          NonNullable<Parameters<typeof kinAskAgents>[0]>["leads"][number] & {
            readonly domain?: string;
          }
        >;
      } & Pick<KinLeadsListResult, "teamAgentId">)
    | null,
): KinAskAgent | null {
  if (result === null) return null;
  const agents = kinAskAgents(result);
  if (result.teamAgentId != null) {
    return agents.find((agent) => agent.agentId === result.teamAgentId) ?? null;
  }
  const chief = kinSetUpChief(
    result.leads.filter(
      (lead): lead is typeof lead & { readonly domain: string } => typeof lead.domain === "string",
    ),
  );
  return chief === null ? null : (agents.find((agent) => agent.agentId === chief.agentId) ?? null);
}

/**
 * An entry as an Ask names it to an agent: an issued invoice's or quote's number, as the person
 * sees it, then the key the agent's tools take, "INV/26-27/004 (INV-1)"; else the key alone.
 */
export function kinAskName(key: string, number: unknown) {
  return typeof number === "string" && number.trim() !== "" ? `${number.trim()} (${key})` : key;
}

/** Infers the record sheet kind from a key's prefix when the caller didn't supply one. */
function kinAskRecordKind(key: string): KinAskRecordKind {
  const prefix = key.trim().toUpperCase().split("-", 1)[0] ?? "";
  if (prefix === "W") return "task";
  if (prefix === "C") return "client";
  if (prefix === "P") return "project";
  if (prefix === "D" || prefix === "DOC") return "doc";
  return "entry";
}

/** Builds a structured viewport reference for a record (task, invoice, quote, client, project, deal, or entry). */
export function kinAskRecordRef(record: {
  readonly key: string;
  readonly title: string;
  readonly kind?: KinAskRecordKind;
  readonly number?: unknown;
}): KinMessageRef {
  const title = record.title.trim() || record.key;
  const number =
    typeof record.number === "string" && record.number.trim() !== "" ? record.number.trim() : null;
  return kinRecordRef({
    key: record.key,
    title,
    kind: record.kind ?? kinAskRecordKind(record.key),
    number,
  });
}

/** Builds a structured viewport reference for a Space (or one of its pages). */
export function kinAskSpaceRef(space: {
  readonly space: string;
  readonly page?: string | null;
  readonly title: string;
}): KinMessageRef {
  return kinSpaceRef(space);
}

/** Wraps a doc, record, or Space reference as a pending composer attachment. */
export function kinAskPendingRef(ref: KinMessageRef, intent: KinDocAsk = "ask"): KinPendingRef {
  return { ref, intent };
}

/**
 * Record context now travels as a structured `KinPendingRef` (`kinAskRecordRef`), never injected
 * into message body text so mail-derived titles are never laundered into plain user text.
 */
export function kinAskRecordDraft(_record: {
  readonly key: string;
  readonly title: string;
  readonly number?: unknown;
}): string {
  return "";
}
