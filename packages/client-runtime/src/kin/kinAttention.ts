import { type KinPulseFact, type KinRecordKey } from "@t3tools/contracts";

/** Where a row opens: the entry itself, Money, or nowhere of its own (ask the agent instead). */
export type KinAttentionOpen =
  | { readonly type: "record"; readonly key: KinRecordKey }
  | { readonly type: "money" }
  | { readonly type: "none" };

export interface KinAttentionRow {
  readonly id: string;
  readonly factKey: string;
  readonly title: string;
  readonly detail: string;
  /** The project or client it is about, when the screen isn't already that one. */
  readonly about: string | null;
  /** A date is missed or money is owed now, not only soon. */
  readonly urgent: boolean;
  readonly open: KinAttentionOpen;
  /** The agent that should act, for "Ask"; null when it is a person's or the owner's. */
  readonly agentId: string | null;
  /** What "Ask" puts in the chat, so the agent knows what it is about. */
  readonly askDraft: string;
  /** In the Handled list: who has it, until when, or that it is not needed. */
  readonly handled: string | null;
  readonly undoHandled?: NonNullable<KinPulseFact["handled"]>;
  /** About money: Tasks counts these in one row that opens Money, which lists them. */
  readonly money: boolean;
  /** The record it is about, which Later holds in the set-aside store; null when it is not a record. */
  readonly record: KinRecordKey | null;
  /** A deal with no next step: "What's next?" opens it, "Not now" holds it for 14 days. */
  readonly whatsNext: KinRecordKey | null;
}

/** "N more … not listed": the quiet last line of a group, opening the full list where one exists. */
export interface KinAttentionMore {
  readonly id: string;
  readonly text: string;
  readonly open: KinAttentionOpen;
}

/** A record set aside, one row in Handled whatever it covers, with its Undo when it is yours. */
export interface KinAsideRow {
  readonly id: string;
  readonly record: KinRecordKey;
  readonly title: string;
  /** "Set aside until 17 Dec · by Finance, on your word". */
  readonly detail: string;
  readonly liftable: boolean;
  readonly canResumeTeam?: true;
}

/** Which facts a screen is about: the whole company, one project, one client, or Money. */
export type KinAttentionScope =
  | { readonly type: "all" }
  | { readonly type: "project"; readonly key: KinRecordKey }
  | { readonly type: "client"; readonly key: KinRecordKey }
  | { readonly type: "money" };

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** The host words its facts for agents, with ISO days; a person reads "Nov 12" and "November". */
export function kinPlainDates(text: string): string {
  return text
    .replace(/ \((\d{4}-\d{2}-\d{2})\)/g, "")
    .replace(
      /\b(\d{4})-(\d{2})-(\d{2})\b/g,
      (_, _year, month: string, day: string) =>
        `${MONTHS[Number(month) - 1]?.slice(0, 3) ?? month} ${Number(day)}`,
    )
    .replace(
      /\b(\d{4})-(\d{2})\b/g,
      (_, _year, month: string) => MONTHS[Number(month) - 1] ?? month,
    );
}

/** The badge's text: nothing at zero, and "99+" past what fits. */
export const kinAttentionBadge = (count: number) =>
  count === 0 ? null : count > 99 ? "99+" : String(count);
