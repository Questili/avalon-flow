import {
  AvalonChatError,
  avalonOwnerLevel,
  type AvalonPersonAccess,
} from "@t3tools/contracts/avalonChat";
import type { AvalonHandover } from "@t3tools/contracts/avalonHandovers";
import type { AvalonAccessMeInput, AvalonAccessMeResult } from "@t3tools/contracts/avalonPeople";
import {
  avalonAccessAllows,
  avalonRpcAccess,
  type AvalonRpcAccess,
} from "@t3tools/contracts/avalonRpcs";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import type * as EnvironmentRegistry from "../connection/registry.ts";
import type { EnvironmentRpcInput, EnvironmentUnaryRpcTag } from "../rpc/client.ts";
import {
  awaitAtomResult,
  createEnvironmentQueryAtomFamily,
  createEnvironmentRpcCommand,
  environmentConnectionAtom,
  type AtomCommand,
} from "../state/runtime.ts";
import { sameData } from "../state/sameData.ts";
import { createEnvironmentSessionAtoms } from "../state/session.ts";
import type { AvalonLink } from "./avalonHost.ts";
import { createAvalonRefreshTriggers, avalonDirectoryOrgsAtom } from "./avalonRefresh.ts";

/**
 * Whether this session may make a call, once that is known. `unknown` until the session's scopes
 * and, for an owner-level call, the viewer's kind have arrived: not yet known is never a refusal.
 */
export type AvalonPermission = "unknown" | "granted" | "refused" | "failed";

export function avalonPermission(input: {
  /** The session's scopes have arrived (or their read failed). */
  readonly sessionKnown: boolean;
  readonly scopesGranted: boolean;
  /** `undefined` until the host has said; null when it answered with no kind. */
  readonly kind: AvalonPersonAccess | null | undefined;
  readonly access: AvalonRpcAccess | undefined;
  /** What owners handed the viewer, for a method that names a handover. */
  readonly handovers?: ReadonlyArray<AvalonHandover> | undefined;
  /** The last read of the scopes or the kind failed without an answer, and none is in flight. */
  readonly failed: boolean;
}): AvalonPermission {
  const pending = input.failed ? "failed" : "unknown";
  if (!input.sessionKnown) return pending;
  if (!input.scopesGranted) return "refused";
  if (input.access === undefined || input.access === "person") return "granted";
  if (input.kind === undefined) return pending;
  return avalonAccessAllows(input.kind, input.access, input.handovers) ? "granted" : "refused";
}

/**
 * What a page gated on one permission shows before its own reads: null once it may read. Until
 * the permission is known it is loading, offline once a connection failed, or failed once its
 * read failed on a live link; never a refusal.
 */
export type AvalonGate = "loading" | "offline" | "refused" | "failed" | null;
/** The heading on a gate whose read of what this person may open failed. */
export const AVALON_GATE_FAILED = "Couldn't load this page";

export function avalonGate(permission: AvalonPermission, link: AvalonLink): AvalonGate {
  if (permission === "refused") return "refused";
  if (permission === "granted") return null;
  if (link === "offline") return "offline";
  return permission === "failed" ? "failed" : "loading";
}

// A session read the host refused is an answer; a transport failure retries and says nothing.
const SESSION_REFUSED = new Set([
  "EnvironmentAuthInvalidError",
  "EnvironmentScopeRequiredError",
  "EnvironmentOperationForbiddenError",
]);
const errorTag = (error: unknown) =>
  typeof error === "object" && error !== null && "_tag" in error ? String(error._tag) : "";
// The host answering the kind read with a refusal is an answer; anything else says nothing.
const KIND_ANSWERED = new Set([
  "AvalonChatError",
  ...SESSION_REFUSED,
  "EnvironmentAuthorizationError",
]);
const failedWithoutAnswer = (
  result: AsyncResult.AsyncResult<unknown, unknown>,
  answered: ReadonlySet<string>,
) =>
  result._tag === "Failure" &&
  !result.waiting &&
  !answered.has(errorTag(Cause.squash(result.cause)));

/** The viewer's own kind in the org the directory named, or null until the host has said. */
function makeAvalonAccess<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  const refreshes = createAvalonRefreshTriggers(runtime);
  const triggers = new Map<string, Atom.Atom<string>>();
  const read = createEnvironmentRpcCommand(runtime, {
    label: "avalon:access:read",
    tag: "avalon.access.me",
  });
  const query = createAvalonQueryAtomFamily(runtime, {
    label: "avalon:access",
    execute: Effect.fn("AvalonAccess.me")(function* (input: AvalonAccessMeInput) {
      const registry = yield* AtomRegistry.AtomRegistry;
      const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
      const environmentId = supervisor.target.environmentId;
      // A failed read would leave a co-owner on a member's dock until the next refresh.
      return yield* Effect.suspend(() => read.run(registry, { environmentId, input })).pipe(
        Effect.retry({ times: 4, schedule: Schedule.exponential("1 second") }),
      );
    }),
    staleTimeMs: 30_000,
    // A kind change moves `leads` and `people` for everyone, members included; a country chosen
    // moves the company's money.
    refreshTrigger: (target: {
      readonly environmentId: EnvironmentId;
      readonly input: AvalonAccessMeInput;
    }) => {
      let trigger = triggers.get(`${target.environmentId}:${target.input.orgId}`);
      if (trigger === undefined) {
        const leads = refreshes("leads")(target);
        const people = refreshes("people")(target);
        const company = refreshes("company")(target);
        trigger = Atom.make((get) => `${get(leads)}|${get(people)}|${get(company)}`);
        triggers.set(`${target.environmentId}:${target.input.orgId}`, trigger);
      }
      return trigger;
    },
  });
  const accessAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): AvalonPersonAccess | null => {
      const [orgId] = get(avalonDirectoryOrgsAtom(environmentId));
      if (orgId === undefined) return null;
      const result = get(query({ environmentId, input: { orgId } }));
      return AsyncResult.getOrElse(result, () => null)?.access ?? null;
    }).pipe(Atom.withLabel(`avalon:access:${environmentId}`)),
  );
  // The kind once known: a refused read is an answer (null); one not back, or failed, is not.
  const knownAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): AvalonPersonAccess | null | undefined => {
      const [orgId] = get(avalonDirectoryOrgsAtom(environmentId));
      if (orgId === undefined) return undefined;
      const result = get(query({ environmentId, input: { orgId } }));
      if (result._tag === "Initial") return undefined;
      if (result._tag === "Failure")
        return result.waiting || failedWithoutAnswer(result, KIND_ANSWERED) ? undefined : null;
      return result.value.access ?? null;
    }).pipe(Atom.withLabel(`avalon:access:known:${environmentId}`)),
  );
  const kindFailedAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): boolean => {
      const [orgId] = get(avalonDirectoryOrgsAtom(environmentId));
      if (orgId === undefined) return false;
      return failedWithoutAnswer(get(query({ environmentId, input: { orgId } })), KIND_ANSWERED);
    }).pipe(Atom.withLabel(`avalon:access:failed:${environmentId}`)),
  );
  /** Reads the kind again, for a Retry after its read failed. */
  const retryKind = (registry: AtomRegistry.AtomRegistry, environmentId: EnvironmentId) => {
    const [orgId] = registry.get(avalonDirectoryOrgsAtom(environmentId));
    if (orgId !== undefined) registry.refresh(query({ environmentId, input: { orgId } }));
  };
  const ownerLevelAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => avalonOwnerLevel(get(accessAtom(environmentId)) ?? undefined)),
  );
  const meAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): AvalonAccessMeResult | null => {
      const [orgId] = get(avalonDirectoryOrgsAtom(environmentId));
      if (orgId === undefined) return null;
      return AsyncResult.getOrElse(get(query({ environmentId, input: { orgId } })), () => null);
    }).pipe(Atom.withLabel(`avalon:access:me:${environmentId}`)),
  );
  const NONE: ReadonlyArray<AvalonHandover> = [];
  const handoversAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => get(meAtom(environmentId))?.handovers ?? NONE),
  );
  return {
    accessAtom,
    knownAtom,
    kindFailedAtom,
    retryKind,
    ownerLevelAtom,
    meAtom,
    handoversAtom,
    query,
  };
}

const accessByRuntime = new WeakMap<object, ReturnType<typeof makeAvalonAccess>>();

/** One kind read per environment on a runtime. */
function avalonAccessAtoms<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  let atoms = accessByRuntime.get(runtime);
  if (atoms === undefined) {
    atoms = makeAvalonAccess(runtime);
    accessByRuntime.set(runtime, atoms);
  }
  return atoms;
}

export function avalonAccessAtom<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  environmentId: EnvironmentId,
) {
  return avalonAccessAtoms(runtime).accessAtom(environmentId);
}

/** A route can name another company than the directory's first. Use its own live access answer. */
export function avalonTeamAccessAtom<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  environmentId: EnvironmentId,
  orgId: AvalonAccessMeInput["orgId"],
) {
  return avalonAccessAtoms(runtime).query({ environmentId, input: { orgId } });
}

/** The viewer's kind, places and the projects they lead, or null until the host has said. */
export function avalonAccessMeAtom<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  environmentId: EnvironmentId,
) {
  return avalonAccessAtoms(runtime).meAtom(environmentId);
}

/** Whether the viewer is the owner or a co-owner; false until known. */
export function avalonOwnerLevelAtom<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  environmentId: EnvironmentId,
) {
  return avalonAccessAtoms(runtime).ownerLevelAtom(environmentId);
}

/** Reads this session's scopes and kind again, for the Retry on a gate whose read failed. */
export function retryAvalonAccess<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
) {
  registry.refresh(createEnvironmentSessionAtoms(runtime).sessionStateAtom(environmentId));
  avalonAccessAtoms(runtime).retryKind(registry, environmentId);
}

/** Reads `avalon.access.me` again: a link about to be shown must carry the host's current address. */
export function refreshAvalonAccessMe<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
) {
  avalonAccessAtoms(runtime).retryKind(registry, environmentId);
}

/** The scheduler's key locks a resource, not a particular edit. A different edit must
 * never receive its predecessor's answer. Keep the payload out of keys and logs. */
function shareAvalonIntent<W extends { readonly input: unknown }, A, E>(
  command: AtomCommand<W, A, E>,
  key: (target: W) => string,
) {
  type Flight = { readonly input: W["input"]; callers: number };
  const active = new WeakMap<AtomRegistry.AtomRegistry, Map<string, Flight>>();
  return (registry: AtomRegistry.AtomRegistry, target: W) =>
    Effect.acquireUseRelease(
      Effect.gen(function* () {
        const lane = key(target);
        let flights = active.get(registry);
        if (!flights) {
          flights = new Map();
          active.set(registry, flights);
        }
        const flight = flights.get(lane) ?? { input: target.input, callers: 0 };
        if (!sameData(flight.input, target.input))
          return yield* new AvalonChatError({
            reason: "conflict",
            message: "Another change is in progress.",
          });
        flight.callers++;
        flights.set(lane, flight);
        return { flights, lane, flight };
      }),
      () => command.run(registry, target),
      ({ flights, lane, flight }) =>
        Effect.sync(() => {
          if (--flight.callers === 0) flights.delete(lane);
        }),
    );
}

/**
 * `createEnvironmentRpcCommand` for an Avalon method: its `permissionAtom` also needs the viewer's
 * kind to allow the method, so a member never sees an owner-level control. The host decides.
 */
export function createAvalonRpcCommand<
  R,
  ER,
  TTag extends EnvironmentUnaryRpcTag,
  Input extends EnvironmentRpcInput<TTag> = EnvironmentRpcInput<TTag>,
  Started = undefined,
>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  options: Parameters<typeof createEnvironmentRpcCommand<R, ER, TTag, Input, Started>>[1],
) {
  const concurrency = options.concurrency;
  const scoped =
    !concurrency || concurrency.mode === "parallel"
      ? undefined
      : {
          mode: concurrency.mode,
          key: (target: { readonly environmentId: EnvironmentId; readonly input: Input }) => {
            const { environmentId, input } = target;
            const org =
              typeof input === "object" && input !== null && "orgId" in input ? input.orgId : null;
            return JSON.stringify([environmentId, org, concurrency.key(target)]);
          },
        };
  const raw = createEnvironmentRpcCommand<R, ER, TTag, Input, Started>(
    runtime,
    scoped ? { ...options, concurrency: scoped } : options,
  );
  const command =
    scoped?.mode === "singleFlight" ? { ...raw, run: shareAvalonIntent(raw, scoped.key) } : raw;
  const access = avalonRpcAccess(options.tag);
  const sessions = createEnvironmentSessionAtoms(runtime);
  const states = new WeakMap<object, Atom.Atom<AvalonPermission>>();
  /** `permissionAtom` that tells "not known yet" from a refusal, for a screen that says which. */
  const permissionStateAtom = (environmentId: EnvironmentId, input?: unknown) => {
    const granted = command.permissionAtom(environmentId, input);
    let atom = states.get(granted);
    if (atom === undefined) {
      const session = sessions.sessionStateAtom(environmentId);
      const kind = avalonAccessAtoms(runtime).knownAtom(environmentId);
      const kindFailed = avalonAccessAtoms(runtime).kindFailedAtom(environmentId);
      const handovers = avalonAccessAtoms(runtime).handoversAtom(environmentId);
      const needsKind = access !== undefined && access !== "person";
      atom = Atom.make((get) => {
        const state = get(session);
        return avalonPermission({
          sessionKnown:
            state._tag === "Success" ||
            (state._tag === "Failure" && SESSION_REFUSED.has(errorTag(Cause.squash(state.cause)))),
          scopesGranted: get(granted),
          kind: needsKind ? get(kind) : null,
          access,
          handovers: get(handovers),
          failed: failedWithoutAnswer(state, SESSION_REFUSED) || (needsKind && get(kindFailed)),
        });
      });
      states.set(granted, atom);
    }
    return atom;
  };
  if (access === undefined || access === "person") return { ...command, permissionStateAtom };
  const combined = new WeakMap<object, Atom.Atom<boolean>>();
  const permissionAtom = (environmentId: EnvironmentId | null, input?: unknown) => {
    const granted = command.permissionAtom(environmentId, input);
    if (environmentId === null) return granted;
    const kind = avalonAccessAtom(runtime, environmentId);
    const handovers = avalonAccessAtoms(runtime).handoversAtom(environmentId);
    let atom = combined.get(granted);
    if (atom === undefined) {
      atom = Atom.make(
        (get) =>
          get(granted) &&
          (access === undefined || avalonAccessAllows(get(kind), access, get(handovers))),
      );
      combined.set(granted, atom);
    }
    return atom;
  };
  return { ...command, permissionAtom, permissionStateAtom };
}

/** Every Avalon read's kept answer, with whether its host can be asked right now. */
const keptAnswers = new WeakMap<object, (registry: AtomRegistry.AtomRegistry) => boolean>();
type KeptAnswer = Atom.Atom<AsyncResult.AsyncResult<unknown>>;

/**
 * Asks the hosts again for every answer Avalon holds, shown or not, and ends once they are in, or
 * after a few seconds. A page that breaks on an answer never mounts, so it would never read past it
 * on its own. Each answer stays until the next one replaces it, and where the host can't be reached.
 */
export const askAvalonAgain = (registry: AtomRegistry.AtomRegistry): Effect.Effect<void> =>
  Effect.suspend(() => {
    const kept = [...registry.getNodes().values()].flatMap(({ atom }) =>
      keptAnswers.get(atom)?.(registry) === true ? [atom as KeptAnswer] : [],
    );
    // The newest first: what the broken page asked for is among them.
    return Effect.forEach(
      kept.reverse(),
      (atom) => Effect.exit(awaitAtomResult(registry, atom, { refresh: true })),
      { concurrency: 8, discard: true },
    );
  }).pipe(Effect.timeoutOption("5 seconds"), Effect.asVoid);

/** Options for an Avalon read that `askAvalonAgain` asks again. */
function askedAgain<R, ER, Input, A, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  options: Parameters<typeof createEnvironmentQueryAtomFamily<R, ER, Input, A, E>>[1],
): typeof options {
  return {
    ...options,
    refreshTrigger: (target, kept) => {
      const connection = environmentConnectionAtom(runtime, target.environmentId);
      keptAnswers.set(
        kept,
        (registry) =>
          AsyncResult.getOrElse(registry.get(connection), () => null)?.[0].phase === "connected",
      );
      return options.refreshTrigger?.(target, kept);
    },
  };
}

/** An Avalon read that is asked for again on each connection, with no change numbers to follow. */
export function createAvalonVisitQueryAtomFamily<R, ER, Input, A, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  options: Parameters<typeof createEnvironmentQueryAtomFamily<R, ER, Input, A, E>>[1],
) {
  return createEnvironmentQueryAtomFamily<R, ER, Input, A, E>(
    runtime,
    askedAgain(runtime, options),
  );
}

/**
 * An Avalon read whose `refreshTrigger` follows the host's revisions and change numbers, which resume
 * across a reconnect: its answer stays through one, and it reads again only when the trigger moves.
 */
export function createAvalonQueryAtomFamily<R, ER, Input, A, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  options: Parameters<typeof createEnvironmentQueryAtomFamily<R, ER, Input, A, E>>[1],
) {
  return createEnvironmentQueryAtomFamily<R, ER, Input, A, E>(runtime, {
    ...askedAgain(runtime, options),
    keepAcrossSessions: true,
  });
}
