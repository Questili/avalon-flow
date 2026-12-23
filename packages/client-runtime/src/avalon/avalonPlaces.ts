import type { EnvironmentId, AvalonAccessMeResult, AvalonOrgId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import { avalonAccessMeAtom } from "./avalonAccess.ts";
import type { AvalonClient } from "./avalonClient.ts";
import { avalonPlaceReach } from "./avalonJoin.ts";
import {
  avalonDestinations,
  type AvalonDestination,
  type AvalonPlacesRefused,
} from "./avalonNavigation.ts";
import type { AvalonScreenTarget } from "./avalonScreenReads.ts";
import {
  avalonWorkFailuresOf,
  avalonWorkHostClients,
  avalonWorkRefused,
  avalonWorkScreenState,
} from "./avalonWork.ts";

export interface AvalonPlaces {
  readonly destinations: ReadonlyArray<AvalonDestination>;
  /** The host has said who this is (`avalon.access.me`). */
  readonly answered: boolean;
}

const NONE: AvalonPlacesRefused = { money: false, clients: false };
const idle = Atom.make(AsyncResult.initial<never, never>());
const refusedBy = (result: AsyncResult.AsyncResult<unknown, unknown>) =>
  AsyncResult.isFailure(result) && avalonWorkFailuresOf(result.cause).some(avalonWorkRefused);

/**
 * The destinations from what the host said of this viewer (`me`, null until it has); null from a
 * host older than `refused`, whose places each say for themselves.
 */
export function avalonPlacesFromMe(input: {
  readonly me: AvalonAccessMeResult | null;
  readonly ownerLevel: boolean;
  readonly work: boolean;
}): AvalonPlaces | null {
  const { me } = input;
  if (me !== null && me.refused === undefined) return null;
  return {
    destinations: avalonDestinations({
      work: input.work,
      ownerLevel: input.ownerLevel,
      refused: { ...NONE, ...me?.refused },
      reaches: avalonPlaceReach(me),
      shell: me?.shell,
    }),
    answered: me !== null,
  };
}

/**
 * The destinations this person has, for the nav, the palette, the shortcuts and the phone's dock:
 * from what the host's `avalon.access.me` says it refuses. Only a host older than that answer is
 * asked through Work and Money; a newer one's stay shut outside the place.
 */
export function makeAvalonPlaces<R, ER>(input: {
  readonly avalonClient: AvalonClient;
  readonly runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>;
  /** The app's own rule for whether this viewer runs the company here. */
  readonly ownerLevel: (environmentId: EnvironmentId) => Atom.Atom<boolean>;
}) {
  const { avalonClient, runtime } = input;
  const family = Atom.family((key: string) => {
    const [environmentId, orgId] = JSON.parse(key) as [EnvironmentId, AvalonOrgId];
    return Atom.make((get): AvalonPlaces => {
      const me = get(avalonAccessMeAtom(runtime, environmentId));
      const ownerLevel = get(input.ownerLevel(environmentId));
      const allowed = get(avalonClient.workRead.permissionStateAtom(environmentId));
      const fromMe = avalonPlacesFromMe({ me, ownerLevel, work: allowed !== "refused" });
      if (fromMe !== null) return fromMe;
      // An older host: each place's own answer says whether it refuses this viewer.
      const live = get(
        allowed === "granted" ? avalonClient.workLive({ environmentId, input: { orgId } }) : idle,
      );
      const work = avalonWorkScreenState({ allowed, link: "connected", live });
      const ready = work._tag === "ready";
      // A legacy host needs a refusal probe, not a live Money screen in the dock.
      const moneyRefused =
        ready &&
        refusedBy(
          get(avalonClient.workOwed({ environmentId, input: { orgId, upcomingRows: false } })),
        );
      const destinations = avalonDestinations({
        work: work._tag !== "refused",
        ownerLevel,
        refused: {
          money: moneyRefused,
          // Only an answer from an older host takes Clients away, never one still on its way.
          clients: ready && !avalonWorkHostClients(work.live.summary),
        },
        reaches: avalonPlaceReach(me),
        shell: me?.shell,
      });
      return { destinations, answered: true };
    }).pipe(Atom.withLabel(`avalon:places:${environmentId}`));
  });
  return (target: AvalonScreenTarget) =>
    family(JSON.stringify([target.environmentId, target.orgId]));
}
