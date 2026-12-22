import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

import type { KinClient } from "../kinClient.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";
import type { KinEngineShown } from "./hooks.ts";
import { kinBarOrder, kinSpacePlaces } from "./places.ts";
import { kinOpenSpaceCounts } from "./waits.ts";

interface Decided {
  readonly order: ReadonlyArray<string>;
  /** What waits was known when it was decided, so it holds for as long as the bar is on screen. */
  readonly sure: boolean;
}

/** `kinBarOrder` for one company on one app, or null while what waits isn't known yet. */
export function makeKinBarOrder(
  kinClient: Pick<KinClient, "openLive" | "openStreamed">,
  shown: (target: KinScreenTarget) => Atom.Atom<KinEngineShown>,
) {
  const decided = Atom.family((key: string) => {
    const [environmentId, orgId] = JSON.parse(key) as [
      KinScreenTarget["environmentId"],
      KinScreenTarget["orgId"],
    ];
    const at = { environmentId, input: { orgId } };
    return Atom.make((get): Decided | null => {
      const was = Option.getOrNull(get.self<Decided | null>());
      const { spaces, waiting } = get(shown({ environmentId, orgId }));
      const streamed = get(kinClient.openStreamed(at));
      if (waiting || streamed === null) return was;
      const read = streamed ? get(kinClient.openLive(at)) : null;
      const open = read === null ? null : Option.getOrNull(AsyncResult.value(read));
      if (read !== null && open === null && !AsyncResult.isFailure(read)) return was;
      return {
        order: kinBarOrder(
          kinSpacePlaces(spaces),
          kinOpenSpaceCounts(open),
          was?.sure === true ? was.order : [],
        ),
        sure: read === null || open !== null,
      };
    }).pipe(Atom.withLabel(`kin:engine:bar:${environmentId}`));
  });
  const order = Atom.family((key: string) => Atom.make((get) => get(decided(key))?.order ?? null));
  return ({ environmentId, orgId }: KinScreenTarget) =>
    order(JSON.stringify([environmentId, orgId]));
}
