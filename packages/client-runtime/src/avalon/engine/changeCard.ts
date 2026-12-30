import type { AvalonEnginePublishCard } from "@t3tools/contracts/avalonEngine";
import { avalonStarterUpdates } from "@t3tools/shared/avalonStarterUpdates";
import type { M } from "gt-i18n";

import { AVALON_ENGINE_CHANGE_COPY as COPY } from "./changeCopy.ts";
import { AVALON_ENGINE_PAGE_COPY } from "./pageCopy.ts";

/** The lines of ours an app can translate. All else is the host's words, braces and all. */
const OURS = new Set(
  Object.values(avalonStarterUpdates).flatMap((all) => all.flatMap(([, line]) => line ?? [])),
);

export interface AvalonChangeGroup {
  /** Null for what is new, which the card's own title already says. */
  readonly title: string | null;
  readonly lines: ReadonlyArray<string>;
}

/** What an owner reads on a card before its tap, alike on the web and the phone. */
export function avalonChangeCard(m: M, card: AvalonEnginePublishCard) {
  const { says } = card;
  const all: ReadonlyArray<AvalonChangeGroup> =
    says === undefined
      ? [
          { title: null, lines: card.lines },
          { title: m(COPY.inYourName), lines: card.itself },
        ]
      : [
          { title: null, lines: says.news.map((line) => (OURS.has(line) ? m(line) : line)) },
          { title: m(COPY.goes), lines: says.goes },
          { title: m(COPY.who), lines: says.who },
          { title: m(COPY.itself), lines: says.itself },
        ];
  const groups = all.filter((one) => one.lines.length > 0);
  const rest = (says?.rest ?? []).map(({ about = null, lines }): AvalonChangeGroup => ({
    title: about,
    lines,
  }));
  return {
    title:
      card.backTo !== undefined
        ? m(AVALON_ENGINE_PAGE_COPY.goBackToOf(card.backTo, card.name))
        : m(card.isNew ? COPY.publishNew(card.name) : COPY.changesIn(card.name)),
    act: m(
      card.backTo !== undefined ? COPY.goOn : card.isNew ? COPY.publish : COPY.update(card.name),
    ),
    /** With nothing to say first, the small print is all there is, so none of it is folded. */
    groups: groups.length > 0 ? groups : rest,
    more: groups.length > 0 ? rest : [],
  };
}
