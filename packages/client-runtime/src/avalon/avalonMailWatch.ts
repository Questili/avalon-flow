import type { AvalonAgentId } from "@t3tools/contracts/avalonChat";
import type { AvalonMyMailbox, AvalonOwnMailbox } from "@t3tools/contracts/avalonConnections";
import type { AvalonScheduledRow } from "@t3tools/contracts/avalonScheduled";
import type { M } from "gt-i18n";
import { mSource, msg } from "gt-i18n";

import { avalonAskAgents, avalonReachableMainAgent } from "./avalonAskRecord.ts";
import { avalonPersonalStatus } from "./avalonConnectionSegments.ts";

const COPY = {
  offerTitle: msg("Avalon Flow can watch your mail"),
  offerDetail: msg(
    "Tell an agent what you want to hear about, and it tells you from then on. For example: “Tell me when the bank writes.”",
  ),
  offerAction: msg("Tell an agent"),
  /** Left unfinished: they say what about, and nothing is sent until they send it. */
  draft: msg("Keep an eye on my mail and tell me about"),
  onTitle: msg("Avalon Flow watches your mail"),
  onDetail: (what: string, resolve: M) => resolve(msg`You asked to hear about: ${{ what }}`),
  pausedTitle: msg("Watching your mail is paused"),
  pausedDetail: msg("Start it again in Scheduled."),
  onAction: msg("Open Scheduled"),
} as const;

const SHOWN = 3;

export interface AvalonMailWatch {
  readonly title: string;
  readonly detail: string;
  readonly action: string;
  /** Opens their chat with this agent with `draft` typed, or Scheduled where what they asked is. */
  readonly opens: { readonly agentId: AvalonAgentId; readonly draft: string } | "scheduled";
}

/**
 * What a person's own mail page says of hearing about new mail: that they can ask, or what they
 * asked. Null while that isn't known, with no working mailbox, or with no agent to tell.
 */
export function avalonMailWatch(
  input: {
    readonly view: Pick<AvalonMyMailbox, "hearsNewMail"> | null;
    readonly mailboxes: ReadonlyArray<AvalonOwnMailbox>;
    readonly leads: Parameters<typeof avalonReachableMainAgent>[0];
    /** The person's own Scheduled items, or null until read. */
    readonly scheduled: ReadonlyArray<
      Pick<AvalonScheduledRow, "title" | "onMail" | "pause">
    > | null;
  },
  resolve: M = mSource,
): AvalonMailWatch | null {
  const { view, mailboxes, leads, scheduled } = input;
  if (view?.hearsNewMail !== true || scheduled === null) return null;
  if (!mailboxes.some((mailbox) => avalonPersonalStatus(mailbox).dot === "ok")) return null;
  const asked = scheduled.filter((row) => row.onMail !== undefined);
  const on = asked.filter((row) => row.pause === null).map((row) => row.title);
  if (asked.length > 0)
    return {
      title: resolve(on.length > 0 ? COPY.onTitle : COPY.pausedTitle),
      detail:
        on.length > 0
          ? COPY.onDetail(
              `${on.slice(0, SHOWN).join(", ")}${on.length > SHOWN ? ", …" : ""}`,
              resolve,
            )
          : resolve(COPY.pausedDetail),
      action: resolve(COPY.onAction),
      opens: "scheduled",
    };
  const agent = avalonReachableMainAgent(leads) ?? avalonAskAgents(leads)[0];
  if (agent === undefined) return null;
  return {
    title: resolve(COPY.offerTitle),
    detail: resolve(COPY.offerDetail),
    action: resolve(COPY.offerAction),
    opens: { agentId: agent.agentId, draft: `${resolve(COPY.draft)} ` },
  };
}
