import { mSource, msg, part, plural, type M } from "gt-i18n";

import { AVALON_READ_COPY, avalonFailure } from "./avalonAnswers.ts";
import { avalonMoneyAgent } from "./avalonMoney.ts";

/** The places of Work, each a tab of the Avalon home: its list first, then a record. */
export type AvalonWorkPlace = "tasks" | "money" | "clients" | "files";

/**
 * "Dismiss all questions" on Needs you, web and phone: the questions waiting on the viewer go,
 * except cards the host keeps for their own answer (money or mail, shared, host setup, sealed).
 */
export const AVALON_DISMISS_ALL = {
  action: msg("Dismiss all questions"),
  title: msg("Dismiss the questions waiting on you?"),
  /** How many show now; the host decides at the press, so this is never a promise. */
  open: (count: number) =>
    msg`${plural({ count }, { one: part`You have ${{ count }} open question now.`, other: part`You have ${{ count }} open questions now.` })}`,
  detail: msg(
    "This dismisses what is waiting on you when you confirm, including anything that arrived since. Agents will see you dismissed them. Some cards need their own answer and stay, such as ones that would send money or mail, or that someone else is also waiting on.",
  ),
  dismiss: msg({ context: "button: dismiss every question waiting on you" })`Dismiss`,
  cancel: msg("Cancel"),
  refused: msg("You can't dismiss these questions."),
  device: msg("This device isn't allowed to dismiss questions."),
  offline: msg("You're not connected to Avalon Flow. You can dismiss them once you are."),
  failed: msg("Couldn't dismiss the questions."),
};

/** What the person reads after Dismiss all: the host's own counts, no reasons guessed. */
export function avalonDismissAllDone(
  done: { readonly dismissed: number; readonly skipped: number },
  resolve: M = mSource,
): string {
  const { dismissed, skipped } = done;
  const went = resolve(
    msg`${plural({ dismissed }, { "=0": "No questions dismissed.", one: part`Dismissed ${{ dismissed }} question.`, other: part`Dismissed ${{ dismissed }} questions.` })}`,
  );
  if (skipped === 0) return went;
  const stayed = resolve(
    msg`${plural({ skipped }, { one: part`${{ skipped }} stayed for its own answer.`, other: part`${{ skipped }} stayed for their own answers.` })}`,
  );
  return `${went} ${stayed}`;
}

/** Why Dismiss all didn't happen, and whether pressing it again can help. */
export function avalonDismissAllProblem(
  cause: unknown,
  resolve: M = mSource,
): { readonly text: string; readonly retry: boolean } {
  const failure = avalonFailure(cause, "", {
    refused: resolve(AVALON_DISMISS_ALL.refused),
    device: resolve(AVALON_DISMISS_ALL.device),
  });
  if (failure.kind === "refused") return { text: failure.text, retry: false };
  const what = resolve(AVALON_DISMISS_ALL.failed);
  if (failure.kind === "offline")
    return { text: resolve(AVALON_READ_COPY.unanswered(what)), retry: true };
  if (failure.kind === "busy") return { text: resolve(AVALON_READ_COPY.busy(what)), retry: true };
  return { text: what, retry: false };
}

// Handing over to an agent

/** The agent each place hands over to: money to whoever keeps the books, else the front door. */
export function avalonWorkAgent<
  Lead extends { readonly name: string; readonly domain: string; readonly retired?: unknown },
>(leads: ReadonlyArray<Lead>, place: AvalonWorkPlace | null): Lead | null {
  if (place === "money") return avalonMoneyAgent(leads);
  const live = leads.filter((lead) => lead.retired === undefined);
  return live.find((lead) => /chief/i.test(`${lead.name} ${lead.domain}`)) ?? live[0] ?? null;
}
