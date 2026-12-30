import type { AvalonEnginePageView } from "@t3tools/contracts/avalonEngine";
import * as Effect from "effect/Effect";

import { roleWord } from "../build/words.ts";
import { OWNERS } from "../lang.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { readUnasked } from "./query.ts";

/** A record's page with one line on it while it waits for an answer nobody here can give. */
export const withUnasked = Effect.fn("SpaceWaits.withUnasked")(function* (
  one: SpaceAsker,
  view: AvalonEnginePageView,
) {
  const { about } = view;
  if (about === undefined) return view;
  const role = yield* readUnasked(one.org, one.now ?? `${one.today}T00:00`, one.who, about.row.id);
  if (role === undefined) return view;
  const help = !one.who.owner
    ? "Tell an owner."
    : role === OWNERS
      ? "It needs another owner."
      : `Someone else needs the role “${roleWord(role)}”.`;
  return { ...view, about: { ...about, unasked: `Nobody here can be asked about this. ${help}` } };
});
