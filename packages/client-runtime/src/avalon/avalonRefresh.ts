import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AVALON_STREAMS,
  AvalonRefreshes,
  AvalonRefreshesSubscribeInput,
  AvalonRefreshTopic,
} from "@t3tools/contracts/avalonRefresh";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import { subscribe } from "../rpc/index.ts";
import {
  createEnvironmentSubscriptionAtomFamily,
  environmentSessionGenerationAtom,
} from "../state/runtime.ts";
import { avalonSessionEnds } from "./avalonSessionEnd.ts";
import { resubscribeWhenAvalonReturns, retryWhileAvalonUnavailable } from "./avalonStreams.ts";

const AVALON_REFRESHES_LABEL = "avalon:refreshes";

/** The host's revisions for the Avalon reads Work and Files don't announce. Nothing is read here. */
const avalonRefreshesStream = (input: AvalonRefreshesSubscribeInput) =>
  resubscribeWhenAvalonReturns(
    retryWhileAvalonUnavailable(subscribe("avalon.refreshes.subscribe", input)),
    Stream.empty,
    Stream.empty,
  );

/** A topic's last revision heard, in which run of the host, and how often it has moved since. */
interface AvalonRefreshMoves {
  readonly revision: number;
  readonly moves: number;
  readonly boot: string | undefined;
}

/**
 * Takes in a revision. The first one is where things stand, not a change; an unknown one (still
 * connecting, an older host, a topic the viewer can't read) changes nothing. A new run of the host
 * counts from zero again, so a revision heard in it moves whatever it reads. Moves count on from
 * `floor`.
 */
function avalonRefreshMoved(
  held: AvalonRefreshMoves | undefined,
  revision: number | undefined,
  boot: string | undefined,
  floor: number,
): AvalonRefreshMoves | undefined {
  if (revision === undefined) return held;
  if (held === undefined) return { revision, moves: floor, boot };
  if (held.boot !== boot) return { revision, moves: held.moves + 1, boot };
  return revision === held.revision ? held : { revision, moves: held.moves + 1, boot };
}

type Target = {
  readonly environmentId: EnvironmentId;
  readonly input: { readonly orgId: AvalonOrgId };
};

/**
 * Refresh signals for query atoms' `refreshTrigger`: a move of the read's topic. A host that names
 * its run (`boot`) resumes across a reconnect, so a new session alone moves nothing; an older one's
 * reads still follow each new session. What each signal has heard is kept outside its node, so a
 * read shown again after its screen was away still sees a move it missed.
 */
export function avalonRefreshTriggers(
  revisions: (target: Target) => Atom.Atom<AsyncResult.AsyncResult<AvalonRefreshes, unknown>>,
  generation: (environmentId: EnvironmentId) => Atom.Atom<number>,
  ends: Pick<typeof avalonSessionEnds, "onEnd"> = avalonSessionEnds,
) {
  const heard = new Map<string, AvalonRefreshMoves>();
  /** Where an ended host's moves count on from: past any that a read still held was told of. */
  const floors = new Map<EnvironmentId, number>();
  /** Hosts that named their run: their reads resume across reconnects. Read only on a new session. */
  const resuming = new Set<EnvironmentId>();
  const parse = (key: string) =>
    JSON.parse(key) as [EnvironmentId, AvalonOrgId, AvalonRefreshTopic];
  const moves = Atom.family((key: string) => {
    const [environmentId, orgId, topic] = parse(key);
    return Atom.make((get) => {
      const held = AsyncResult.getOrElse(
        get(revisions({ environmentId, input: { orgId } })),
        () => null,
      );
      if (held?.boot !== undefined) resuming.add(environmentId);
      const floor = floors.get(environmentId) ?? 0;
      const moved = avalonRefreshMoved(heard.get(key), held?.[topic], held?.boot, floor);
      if (moved !== undefined) heard.set(key, moved);
      // Until the host says again, the floor waits: said now, its first revision would move nothing.
      return moved?.moves ?? Option.getOrElse(get.self<number>(), () => 0);
    }).pipe(Atom.withLabel(`${AVALON_REFRESHES_LABEL}:${topic}:moves:${environmentId}`));
  });
  /** Sessions after the first on a host that can't resume; 0 on one that can. */
  const unresumed = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      const sessions = get(generation(environmentId));
      return resuming.has(environmentId) ? 0 : Math.max(0, sessions - 1);
    }).pipe(Atom.withLabel(`${AVALON_REFRESHES_LABEL}:unresumed:${environmentId}`)),
  );
  const family = Atom.family((key: string) => {
    const [environmentId, , topic] = parse(key);
    return Atom.make((get) => `${get(unresumed(environmentId))}:${get(moves(key))}`).pipe(
      Atom.withLabel(`${AVALON_REFRESHES_LABEL}:${topic}:${environmentId}`),
    );
  });
  const said = new Map<string, boolean>();
  /**
   * Whether the host streams `name` (`AvalonRefreshes.streams`); null until it has said. A reconnect
   * keeps its last answer, so the reads that hang on it keep what they hold.
   */
  const serves = Atom.family((key: string) => {
    const [environmentId, orgId, name] = parse(key);
    const source = revisions({ environmentId, input: { orgId } });
    // Refreshing it asks the host again, so a Try again while it hasn't said reaches the read.
    return Atom.readable(
      (get) => {
        const result = get(source);
        const failed = AsyncResult.isFailure(result);
        const held = failed ? null : AsyncResult.getOrElse(result, () => null);
        // No revisions ever read: the reads that follow moves are all there is.
        const answer =
          held !== null
            ? (held.streams ?? []).includes(name)
            : (said.get(key) ?? (failed ? false : null));
        if (answer !== null) said.set(key, answer);
        return answer;
      },
      (refresh) => refresh(source),
    ).pipe(Atom.withLabel(`${AVALON_REFRESHES_LABEL}:serves:${name}:${environmentId}`));
  });
  const hasTopic = Atom.family((key: string) => {
    const [environmentId, orgId, topic] = parse(key);
    return Atom.make((get) => {
      const revision = AsyncResult.value(get(revisions({ environmentId, input: { orgId } })));
      const held = Option.getOrUndefined(revision);
      return held === undefined
        ? get.self<boolean>().pipe(Option.getOrElse(() => false))
        : held[topic] !== undefined;
    }).pipe(Atom.withLabel(`${AVALON_REFRESHES_LABEL}:has:${topic}:${environmentId}`));
  });
  // Not on a lapse, which the same person returns from.
  ends.onEnd(({ orgId: environmentId }) => {
    resuming.delete(environmentId);
    for (const key of said.keys()) if (parse(key)[0] === environmentId) said.delete(key);
    for (const [key, { moves: count }] of heard) {
      if (parse(key)[0] !== environmentId) continue;
      heard.delete(key);
      floors.set(environmentId, Math.max(floors.get(environmentId) ?? 0, count + 1));
    }
  });
  const keyOf = (topic: string, target: Target) =>
    JSON.stringify([target.environmentId, target.input.orgId, topic]);
  return Object.assign(
    (topic: AvalonRefreshTopic) => (target: Target) => family(keyOf(topic, target)),
    {
      /** How often a topic has moved since this client first heard it; for a read over several orgs. */
      moves: (topic: AvalonRefreshTopic) => (target: Target) => moves(keyOf(topic, target)),
      unresumed,
      hasTopic: (topic: AvalonRefreshTopic) => (target: Target) => hasTopic(keyOf(topic, target)),
      serves: (name: (typeof AVALON_STREAMS)[number]) => (target: Target) =>
        serves(keyOf(name, target)),
    },
  );
}

const triggersByRuntime = new WeakMap<object, ReturnType<typeof avalonRefreshTriggers>>();

/** One `avalon.refreshes.subscribe` per environment and org on a runtime, shared by every read. */
export function createAvalonRefreshTriggers<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  const existing = triggersByRuntime.get(runtime);
  if (existing !== undefined) return existing;
  const revisions = createEnvironmentSubscriptionAtomFamily(runtime, {
    label: AVALON_REFRESHES_LABEL,
    subscribe: avalonRefreshesStream,
  });
  const triggers = avalonRefreshTriggers(revisions, (environmentId) =>
    environmentSessionGenerationAtom(runtime, environmentId),
  );
  triggersByRuntime.set(runtime, triggers);
  return triggers;
}

/** The orgs the directory (`avalon.orgs.list`) last named per environment; see `avalonDirectoryTrigger`. */
export const avalonDirectoryOrgsAtom = Atom.family((_environmentId: EnvironmentId) =>
  Atom.make<ReadonlyArray<AvalonOrgId>>([]).pipe(Atom.keepAlive),
);

/** Notes the orgs a directory answer named, leaving the atom alone when they are the same. */
export function noteAvalonDirectoryOrgs(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  orgIds: ReadonlyArray<AvalonOrgId>,
) {
  const atom = avalonDirectoryOrgsAtom(environmentId);
  const unique = [...new Set(orgIds)];
  if (unique.join("\n") !== registry.get(atom).join("\n")) registry.set(atom, unique);
}

/**
 * A read across the directory's orgs: a move of any watched topic, or a new session
 * on a host that can't resume,
 * so an agent made or a person renamed on another device has its name here. Orgs being noted move
 * nothing.
 */
export function createAvalonDirectoryTrigger<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  ...topics: ReadonlyArray<AvalonRefreshTopic>
) {
  const triggers = createAvalonRefreshTriggers(runtime);
  return ({ environmentId }: { readonly environmentId: EnvironmentId }) =>
    Atom.make((get) => {
      let moved = 0;
      for (const orgId of get(avalonDirectoryOrgsAtom(environmentId)))
        for (const topic of topics)
          moved += get(triggers.moves(topic)({ environmentId, input: { orgId } }));
      return `${get(triggers.unresumed(environmentId))}:${moved}`;
    });
}

/**
 * Moves when what the viewer may see could have changed: a person's access, places or projects
 * (`people`) or whose agents they may reach (`leads`), in any org the directory named.
 */
export function avalonAccessMoves<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  registry: AtomRegistry.AtomRegistry,
) {
  const triggers = createAvalonRefreshTriggers(runtime);
  return (environmentId: EnvironmentId) =>
    AtomRegistry.toStream(
      registry,
      Atom.make((get) => {
        let moved = 0;
        for (const orgId of get(avalonDirectoryOrgsAtom(environmentId)))
          for (const topic of ["people", "leads"] as const)
            moved += get(triggers.moves(topic)({ environmentId, input: { orgId } }));
        return String(moved);
      }),
    );
}
