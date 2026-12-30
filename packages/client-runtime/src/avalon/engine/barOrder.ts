import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import type { AvalonClient } from "../avalonClient.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import type { AvalonEngineShown } from "./hooks.ts";
import { avalonBarOrder, avalonSpacePlaces } from "./places.ts";
import { avalonOpenSpaceCounts } from "./waits.ts";

interface Decided {
  readonly order: ReadonlyArray<string>;
  /** What waits was known when it was decided, so it holds for as long as the bar is on screen. */
  readonly sure: boolean;
}

/** `avalonBarOrder` for one company on one app, or null while what waits isn't known yet. */
export function makeAvalonBarOrder(
  avalonClient: Pick<AvalonClient, "openLive" | "openStreamed">,
  shown: (target: AvalonScreenTarget) => Atom.Atom<AvalonEngineShown>,
) {
  const decided = Atom.family((key: string) => {
    const [environmentId, orgId] = JSON.parse(key) as [
      AvalonScreenTarget["environmentId"],
      AvalonScreenTarget["orgId"],
    ];
    const at = { environmentId, input: { orgId } };
    return Atom.make((get): Decided | null => {
      const was = Option.getOrNull(get.self<Decided | null>());
      const { spaces, waiting } = get(shown({ environmentId, orgId }));
      const streamed = get(avalonClient.openStreamed(at));
      if (waiting || streamed === null) return was;
      const read = streamed ? get(avalonClient.openLive(at)) : null;
      const open = read === null ? null : Option.getOrNull(AsyncResult.value(read));
      if (read !== null && open === null && !AsyncResult.isFailure(read)) return was;
      return {
        order: avalonBarOrder(
          avalonSpacePlaces(spaces),
          avalonOpenSpaceCounts(open),
          open?.counts.yours ?? {},
          was?.sure === true ? was.order : [],
        ),
        sure: read === null || open !== null,
      };
    }).pipe(Atom.withLabel(`avalon:engine:bar:${environmentId}`));
  });
  const order = Atom.family((key: string) => Atom.make((get) => get(decided(key))?.order ?? null));
  return ({ environmentId, orgId }: AvalonScreenTarget) =>
    order(JSON.stringify([environmentId, orgId]));
}
