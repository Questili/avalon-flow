import type { AvalonMessage } from "@t3tools/contracts/avalonChat";
import { msg } from "gt-i18n";

/**
 * Sample asks on the first-run intro, each read whole on its chip (`label`). `send` posts `text`
 * as is; the rest open `text` in the composer for the owner to finish.
 */
export const AVALON_INTRO_PROMPTS: ReadonlyArray<{
  readonly label: string;
  readonly text: string;
  readonly send: boolean;
}> = [
  // Every lead gets these, whatever its domain, so none of them names engineering work.
  { label: "What can you do?", text: "What can you do?", send: true },
  { label: "Set a reminder", text: "Remind me tomorrow at 9 to ", send: false },
];

/** Said of a chip that opens its words in the composer instead of sending them. */
export const AVALON_INTRO_START_HINT = "Starts the message for you to finish";
export const avalonIntroSendsTo = (agentName: string) => `Sends this to ${agentName}`;

/** The one thing an agent's empty chat says while no AI account can answer in it. */
export const AVALON_CONNECT_AI = {
  detail: msg("Connect an AI account so your agents can reply."),
  action: msg("Connect AI account"),
  /** Of words asked before there was an agent to read them. */
  waits: msg("Your message is sent once an AI account is connected."),
};

/** Inserts a starter prompt without discarding words already typed in the composer. */
export function avalonStartDraft(starter: string, existing: string): string {
  return existing.trim().length === 0 ? starter : `${existing.trimEnd()}\n\n${starter}`;
}

/**
 * The intro shows in the owner's direct chat with their lead until the owner has said anything.
 * It stays hidden while older messages are unread from the host: one of them may be the owner's,
 * or once the composer already holds a draft.
 */
export function avalonIntroVisible(input: {
  readonly ownsLead: boolean;
  readonly agentName: string | null;
  readonly viewerPersonId: string | null;
  readonly messages: ReadonlyArray<AvalonMessage>;
  /** Sends still in the outbox. */
  readonly pendingCount: number;
  /** "Load earlier" has more to read, or a reset is reloading the feed. */
  readonly historyIncomplete: boolean;
  /** The composer already holds words or attachments. */
  readonly hasDraft?: boolean;
}): boolean {
  if (!input.ownsLead || input.agentName === null || input.viewerPersonId === null) return false;
  if (input.pendingCount > 0 || input.historyIncomplete || input.hasDraft === true) return false;
  return !input.messages.some(
    (message) =>
      message.author._tag === "human" && message.author.personId === input.viewerPersonId,
  );
}
