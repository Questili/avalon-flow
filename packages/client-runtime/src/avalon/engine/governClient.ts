import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineNote, AvalonEngineVersion } from "@t3tools/contracts/avalonEngine";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import { createAvalonQueryAtomFamily, createAvalonRpcCommand } from "../avalonAccess.ts";
import { avalonGuardedRead } from "../avalonClient.ts";
import { createAvalonRefreshTriggers } from "../avalonRefresh.ts";
import type { AvalonEngineHears } from "./live.ts";

/** Another owner's change is heard, so these only guard against reading twice in a row. */
const FRESH_MS = 5_000;

interface AvalonEngineOrgAsk {
  readonly orgId: AvalonOrgId;
  readonly viewer: string;
}
/** A signed-in viewer is part of what is asked, so nobody is shown what another was sent. */
export interface AvalonEngineSpaceAsk extends AvalonEngineOrgAsk {
  readonly space: string;
}
export interface AvalonEnginePeopleAsk extends AvalonEngineSpaceAsk {
  /** Other Spaces asked about together, such as those published with it. */
  readonly beside?: ReadonlyArray<string>;
}

/**
 * What an owner reads and does about a Space itself. Every read follows `engineDefinitions`, which
 * also moves when someone is given or loses a role, so two owners looking at once see the same.
 */
export function makeAvalonEngineGovernClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  { engineDefinitions }: AvalonEngineHears,
) {
  const connectionsMoved = createAvalonRefreshTriggers(runtime)("connections");
  const refreshTrigger = (target: {
    readonly environmentId: EnvironmentId;
    readonly input: AvalonEngineOrgAsk;
  }) => engineDefinitions(target.environmentId, target.input.viewer, target.input.orgId);

  const enginePeopleNow = createAvalonRpcCommand(runtime, {
    label: "avalon:engine:people:read",
    tag: "avalon.engine.people",
  });
  const readPeople = avalonGuardedRead(enginePeopleNow);
  const readPersonSpaces = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:personSpaces:read",
      tag: "avalon.engine.personSpaces",
    }),
  );
  const readVersions = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:versions:read",
      tag: "avalon.engine.versions",
    }),
  );
  const readNewer = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:newer:read",
      tag: "avalon.engine.newer",
    }),
  );
  const readArchived = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:archived:read",
      tag: "avalon.engine.archived",
    }),
  );
  const readNotes = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:notes:read",
      tag: "avalon.engine.notes",
    }),
  );
  const readTriggers = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:automations:read",
      tag: "avalon.engine.triggers",
    }),
  );
  const readFeeds = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:feeds:read",
      tag: "avalon.engine.feeds",
    }),
  );
  const companyMoved = createAvalonRefreshTriggers(runtime)("company");
  const readLooks = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:looks:read",
      tag: "avalon.engine.looks",
    }),
  );
  return {
    /** The Space's printed pages that have a look of their own. */
    engineLooks: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:engine:looks",
      execute: ({ orgId, space }: AvalonEngineSpaceAsk) => readLooks({ orgId, space }),
      staleTimeMs: FRESH_MS,
      refreshTrigger: companyMoved,
    }),
    engineSetLook: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:setLook",
      tag: "avalon.engine.setLook",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.kind}` },
    }),
    /** What a Space does by itself: what its definition brings, and what an owner added by hand. */
    engineAutomations: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:engine:automations",
      execute: ({ orgId, space }: AvalonEngineSpaceAsk) => readTriggers({ orgId, space }),
      staleTimeMs: FRESH_MS,
      // One that waits for a connected app starts when the app is there.
      refreshTrigger: (target: {
        readonly environmentId: EnvironmentId;
        readonly input: AvalonEngineSpaceAsk;
      }) => Atom.make((get) => `${get(refreshTrigger(target))}:${get(connectionsMoved(target))}`),
    }),
    engineAutomationPause: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:automations:pause",
      tag: "avalon.engine.triggerPause",
    }),
    engineAutomationRemove: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:automations:remove",
      tag: "avalon.engine.triggerRemove",
    }),
    engineAutomationRuns: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:automations:runs",
      tag: "avalon.engine.triggerRuns",
    }),
    enginePeople: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:engine:people",
      execute: ({ orgId, space, beside }: AvalonEnginePeopleAsk) =>
        readPeople({ orgId, space, ...(beside === undefined ? {} : { beside }) }),
      staleTimeMs: FRESH_MS,
      refreshTrigger,
    }),
    /** Read once, for a question asked at that moment. */
    enginePeopleNow,
    enginePersonSpaces: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:engine:personSpaces",
      execute: ({ orgId, person }: AvalonEngineOrgAsk & { readonly person: string }) =>
        readPersonSpaces({ orgId, person }),
      staleTimeMs: FRESH_MS,
      refreshTrigger,
    }),
    engineVersions: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:engine:versions",
      execute: ({ orgId, space }: AvalonEngineSpaceAsk) => readVersions({ orgId, space }),
      staleTimeMs: FRESH_MS,
      refreshTrigger,
    }),
    engineNewer: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:engine:newer",
      execute: ({ orgId, space, onPage }: AvalonEngineSpaceAsk & { readonly onPage: boolean }) =>
        readNewer({ orgId, space, ...(onPage ? { onPage } : {}) }),
      staleTimeMs: FRESH_MS,
      refreshTrigger,
    }),
    /** The newest notes; older ones come through `engineOlderNotes`. */
    engineNotes: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:engine:notes",
      execute: ({ orgId, space }: AvalonEngineSpaceAsk) => readNotes({ orgId, space }),
      staleTimeMs: FRESH_MS,
      refreshTrigger,
    }),
    engineArchived: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:engine:archived",
      execute: ({ orgId }: AvalonEngineOrgAsk) => readArchived({ orgId }),
      staleTimeMs: FRESH_MS,
      refreshTrigger,
    }),
    engineFeeds: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:engine:feeds",
      execute: ({ orgId, space, own }: AvalonEngineSpaceAsk & { readonly own: boolean }) =>
        readFeeds({ orgId, space, ...(own ? { own } : {}) }),
      staleTimeMs: FRESH_MS,
      refreshTrigger,
    }),
    engineFeedTry: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:feedTry",
      tag: "avalon.engine.feedTry",
    }),
    engineFeedSave: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:feedSave",
      tag: "avalon.engine.feedSave",
    }),
    engineFeedTurn: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:feedTurn",
      tag: "avalon.engine.feedTurn",
    }),
    engineFeedItems: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:feedItems",
      tag: "avalon.engine.feedItems",
    }),
    engineFeedItem: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:feedItem",
      tag: "avalon.engine.feedItem",
    }),
    engineOwnLines: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:ownLines",
      tag: "avalon.engine.ownLines",
    }),
    engineOwnLinesAdd: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:ownLinesAdd",
      tag: "avalon.engine.ownLinesAdd",
    }),
    engineOwnFollowStop: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:ownFollowStop",
      tag: "avalon.engine.ownFollowStop",
    }),
    engineOlderNotes: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:notes:older",
      tag: "avalon.engine.notes",
    }),
    engineSetRoles: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:setRoles",
      tag: "avalon.engine.setRoles",
    }),
    engineAskToOpen: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:askToOpen",
      tag: "avalon.engine.askToOpen",
    }),
    engineRestore: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:restore",
      tag: "avalon.engine.restore",
    }),
    enginePlace: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:place",
      tag: "avalon.engine.place",
    }),
    engineArchive: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:archive",
      tag: "avalon.engine.archive",
    }),
    engineDismissNewer: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:dismissNewer",
      tag: "avalon.engine.dismissNewer",
    }),
    engineTakeNewer: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:takeNewer",
      tag: "avalon.engine.takeNewer",
    }),
    engineBringBack: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:bringBack",
      tag: "avalon.engine.bringBack",
    }),
    enginePause: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:pause",
      tag: "avalon.engine.pause",
    }),
  };
}

/** The versions that are what is live now: itself, and those it is the same as by going back. */
export function avalonVersionsLikeLive(
  versions: ReadonlyArray<Pick<AvalonEngineVersion, "version" | "backTo" | "live">>,
): ReadonlySet<number> {
  const backTo = new Map(versions.map((one) => [one.version, one.backTo]));
  const first = (version: number): number => {
    const back = backTo.get(version);
    return back === undefined ? version : first(back);
  };
  const live = versions.find((one) => one.live);
  const like = live === undefined ? undefined : first(live.version);
  return new Set(versions.flatMap(({ version }) => (first(version) === like ? [version] : [])));
}

/** What going back to a version undoes and brings back, newest first, as each version said it then. */
export function avalonGoingBackSays(
  versions: ReadonlyArray<Pick<AvalonEngineVersion, "version" | "backTo" | "live" | "says">>,
  to: number,
): { readonly undone: ReadonlyArray<string>; readonly redone: ReadonlyArray<string> } {
  const newest = [...versions];
  newest.sort((a, b) => b.version - a.version);
  /** The versions one is made of: a way back holds only what the one it went back to did. */
  const madeOf = (version: number | undefined) => {
    const made: Array<(typeof newest)[number]> = [];
    let next = newest.find((one) => one.version === version);
    while (next !== undefined) {
      const { version: at, backTo } = next;
      if (backTo === undefined) made.push(next);
      next = newest.find((one) =>
        backTo === undefined ? one.version < at : one.version === backTo,
      );
    }
    return made;
  };
  const live = madeOf(newest.find((one) => one.live)?.version);
  const target = madeOf(to);
  const only = (some: typeof live, others: typeof live) => [
    ...new Set(some.filter((one) => !others.includes(one)).flatMap((one) => one.says)),
  ];
  return { undone: only(live, target), redone: only(target, live) };
}

/** Older notes under the newest ones; a note both reads hold is shown once. */
export function avalonNotesJoined(
  newest: ReadonlyArray<AvalonEngineNote>,
  older: ReadonlyArray<AvalonEngineNote>,
): ReadonlyArray<AvalonEngineNote> {
  const seen = new Set(newest.map((note) => note.seq));
  const all = [...newest, ...older.filter((note) => !seen.has(note.seq))];
  return all.sort((a, b) => b.seq - a.seq);
}
