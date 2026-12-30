import { avalonRowCurrency } from "@t3tools/client-runtime/avalon/engine/forms";
import {
  avalonEngineQuickAddDescription,
  avalonEngineQuickAddMatches,
} from "@t3tools/client-runtime/avalon/engine/search";
import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import type { AvalonEngineQuickAddResult } from "@t3tools/contracts/avalonEngineSearch";

export type QuickAddRead = AtomCommandResult<AvalonEngineQuickAddResult, unknown> | null;

/** Only a successful answer can supply actions or the parent that initializes their forms. */
export function engineQuickAddRows(read: QuickAddRead, words: string) {
  if (read === null) return { status: "loading", rows: [] } as const;
  if (read._tag === "Failure") return { status: "failed", cause: read.cause, rows: [] } as const;
  const { options, about } = read.value;
  const currency = avalonRowCurrency(about);
  const matches = words.trim() ? avalonEngineQuickAddMatches(options, words) : options;
  return {
    status: "ready",
    rows: matches.map((option) => ({
      id: `add:${option.space}:${option.kind}`,
      description: avalonEngineQuickAddDescription(option),
      form: {
        space: option.space,
        doable: option.doable,
        row: null,
        ...(about === undefined ? {} : { about }),
        ...(currency === undefined ? {} : { currency }),
      },
    })),
  } as const;
}
