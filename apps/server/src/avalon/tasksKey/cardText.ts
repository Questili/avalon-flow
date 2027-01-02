import { decodeAvalonAskBlocks } from "@t3tools/contracts/avalonAsk";
import {
  AvalonChoiceCardState,
  AvalonTaskCardState,
  type AvalonWidget,
} from "@t3tools/contracts/avalonChat";
import { AvalonDocCardState, AVALON_DOC_CARD } from "@t3tools/contracts/avalonDocs";
import { AvalonDeferralCard } from "@t3tools/contracts/avalonLead";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { guardMailText } from "../connections/mailSecretGuard.ts";
import { filesBackForModel } from "../files/filesBack.ts";

const choice = Schema.decodeUnknownOption(AvalonChoiceCardState);
const deferral = Schema.decodeUnknownOption(AvalonDeferralCard);
const task = Schema.decodeUnknownOption(AvalonTaskCardState);
const doc = Schema.decodeUnknownOption(AvalonDocCardState);
const lines = (...parts: ReadonlyArray<string | null | undefined>) =>
  parts.filter((part) => part !== null && part !== undefined && part !== "").join("\n\n");

const reminderOptions: Readonly<Record<string, string>> = {
  undo: "Undo",
  change: "Change",
  remind: "Just remind me",
  done: "Done",
  snooze_10m: "Snooze 10 min",
  start_now: "Start now",
  start_again: "Start again",
  monday: "Monday",
  cancel: "Cancel",
};

export function cardText(widget: AvalonWidget) {
  const state = widget.closedAt === null ? "open" : "closed";
  const base = {
    kind: widget.type,
    state,
    text: "",
    options: [] as ReadonlyArray<string>,
    askedBy: null as string | null,
  };
  if (widget.type === "choice") {
    const card = Option.getOrUndefined(choice(widget.state));
    if (card === undefined) return base;
    const blocks = decodeAvalonAskBlocks(card.blocks);
    const extra = [...(blocks?.show ?? []), ...(blocks?.ask ?? [])].map((block) =>
      "text" in block && typeof block.text === "string" ? block.text : block.fallback,
    );
    const send = card.send;
    // The person's card shows the mail it answers as it came; a key reads it as an agent does.
    const answered = guardMailText(send?.subject ?? "", send?.quoted ?? "");
    const detail = card.detail?.replaceAll(send?.subject ?? "", () => answered.subject);
    return {
      ...base,
      text: lines(
        card.question,
        detail,
        card.draft !== card.detail ? card.draft : null,
        ...extra,
        blocks?.status?.text,
        card.outcome?.title,
        filesBackForModel(card.outcome?.text),
        card.answerWords,
        answered.subject,
        send?.body,
        send?.quoted ? answered.text : null,
        send === undefined
          ? null
          : lines(
              ...send.to,
              ...send.cc,
              ...send.attachments.map(({ name, label }) => label ?? name),
            ),
      ),
      options:
        blocks === null
          ? card.options.map((option) => lines(option.label, option.action?.line))
          : blocks.buttons.map((option) => lines(option.label, option.line)),
      state:
        card.replaced === true
          ? "replaced"
          : card.dismissed !== undefined
            ? "dismissed"
            : card.answer !== null && card.answer !== undefined
              ? "answered"
              : (send?.outcome?.state ?? state),
      askedBy: card.askedBy ?? null,
    };
  }
  if (widget.type === "deferral") {
    const card = Option.getOrUndefined(deferral(widget.state));
    if (card === undefined) return base;
    return {
      ...base,
      text: lines(card.title, card.text, card.note),
      state: card.closed ?? card.phase ?? state,
      options: (card.actions ?? []).flatMap((action) => reminderOptions[action] ?? []),
      askedBy: card.askedBy?.name ?? null,
    };
  }
  if (widget.type === "task") {
    const card = Option.getOrUndefined(task(widget.state));
    if (card !== undefined) return { ...base, text: card.title, state: card.status };
  }
  if (widget.type === AVALON_DOC_CARD) {
    const card = Option.getOrUndefined(doc(widget.state));
    if (card !== undefined) return { ...base, text: lines(card.title, card.change.summary) };
  }
  return base;
}
