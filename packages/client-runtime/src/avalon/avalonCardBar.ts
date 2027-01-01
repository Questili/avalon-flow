import {
  AVALON_CHOICE_DISMISS_ACTION,
  type AvalonChoiceOption,
} from "@t3tools/contracts/avalonChat";
import { mSource, msg, type M } from "gt-i18n";

/** What a card offers, the same on web and phone: buttons in sight, and rows under "…". */
export interface AvalonCardBar {
  /** What will happen, over the buttons. */
  readonly lines: ReadonlyArray<string>;
  readonly buttons: ReadonlyArray<AvalonCardButton>;
  readonly rows: ReadonlyArray<AvalonCardRow>;
}
export interface AvalonCardButton {
  readonly id: string;
  readonly label: string;
  readonly tone: "main" | "plain" | "quiet";
  readonly name?: string;
  readonly hint?: string;
  readonly disabled?: boolean;
  /** Stands at the row's far end, so that no other button takes its place once it is pressed. */
  readonly apart?: boolean;
}
export interface AvalonCardRow {
  readonly id: string;
  readonly label: string;
  readonly icon: "ask" | "change" | "drop" | "edit" | "remove" | "save" | "wait";
  readonly disabled?: boolean;
}

export interface AvalonCardAnswer {
  readonly id: string;
  readonly label: string;
  readonly kind: "yes" | "no" | null;
  readonly refusal?: AvalonChoiceOption["refusal"] | null;
  /** What a tap does, in the host's words. */
  readonly line?: string | null;
  readonly main?: boolean;
  /** Opens a box for the person's own words, which any question may offer beside its answers. */
  readonly words?: boolean;
  readonly disabled?: boolean;
}

export const AVALON_CARD_BAR_COPY = {
  no: msg({ context: "button that refuses what a card asks, this once" })`No`,
  more: msg({ context: "button that opens a card's other actions" })`More`,
  dismiss: msg({ context: "button that closes a question without choosing" })`Dismiss`,
  dismissHint: msg("Closes this question without choosing"),
} as const;

/**
 * Names a row for its press guard: the card's revision, and which buttons, in order. Not their
 * words: Send is the same button once typing makes it "Send with edits".
 */
export const avalonCardBarRow = (bar: AvalonCardBar, revision: number) =>
  [revision, ...bar.buttons.map((one) => one.id)].join("\n");

/**
 * A yes/no question has one yes and at most a no beside it, by `kind` alone: the yes in its own
 * words, and No. Any other question is a choice, whose answers all stay in sight as written.
 */
export function avalonQuestionBar(
  answers: ReadonlyArray<AvalonCardAnswer>,
  dismissible: boolean,
  m: M = mSource,
): AvalonCardBar {
  const said = (one: AvalonCardAnswer, tone: "main" | "plain", label = one.label) => ({
    id: one.id,
    label,
    tone,
    ...(one.line ? { hint: one.line } : {}),
    ...(one.disabled === true ? { disabled: true } : {}),
  });
  const under = (one: AvalonCardAnswer): AvalonCardRow => ({
    id: one.id,
    label: one.label,
    icon: one.words === true ? "ask" : "drop",
    ...(one.disabled === true ? { disabled: true } : {}),
  });
  const dismiss = (tone: "plain" | "quiet"): AvalonCardButton => ({
    id: AVALON_CHOICE_DISMISS_ACTION,
    label: m(tone === "plain" ? AVALON_CARD_BAR_COPY.no : AVALON_CARD_BAR_COPY.dismiss),
    tone,
    hint: m(AVALON_CARD_BAR_COPY.dismissHint),
  });
  const linesOf = (some: ReadonlyArray<AvalonCardAnswer>) =>
    some.flatMap((one) => (one.line ? [one.line] : []));

  const yes = answers.filter((one) => one.kind === "yes");
  const words = answers.filter((one) => one.words === true && one.kind !== "yes");
  const lasting = answers.filter((one) => one.refusal === "lasting");
  const [no, ...rest] = answers.filter((one) => ![...yes, ...words, ...lasting].includes(one));
  if (yes.length !== 1 || rest.length > 0 || (no !== undefined && no.kind !== "no"))
    return {
      lines: linesOf(answers),
      buttons: [
        ...answers.map((one) => said(one, one.main === true ? "main" : "plain")),
        ...(dismissible ? [dismiss("quiet")] : []),
      ],
      rows: [],
    };
  // A card always keeps a way to refuse in sight.
  const refuses = no !== undefined || dismissible;
  return {
    lines: linesOf(yes),
    buttons: [
      said(yes[0]!, "main"),
      ...(no !== undefined
        ? [said(no, "plain", no.refusal === "own_words" ? no.label : m(AVALON_CARD_BAR_COPY.no))]
        : dismissible
          ? [dismiss("plain")]
          : lasting.map((one) => said(one, "plain"))),
    ],
    rows: [...words, ...(refuses ? lasting : [])].map(under),
  };
}
