import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

const unfiled = {
  attached: (_orgId: AvalonOrgId) => Effect.void,
  written: (_orgId: AvalonOrgId, _recordId: string) => Effect.void,
  ownOwnersLabel: (_orgId: AvalonOrgId, _recordId: string) => Effect.succeed(false),
  clearOwnersLabel: (_orgId: AvalonOrgId, _personId: AvalonPersonId, _recordId: string) =>
    Effect.void,
};

/**
 * Told by Docs when a doc's version or home commits, so its row in Files follows before the write
 * returns: who may read a doc is read from where Files holds it, so a refile or a delete must
 * never leave it filed wider. Index rows only, nothing on disk. A no-op wherever Files isn't
 * running (tests, the `avalon` CLI); the sweep files anything a failed step left behind.
 */
export class AvalonDocFiling extends Context.Reference<{
  /** A record was given a file Avalon keeps that isn't in Files yet. */
  readonly attached: (orgId: AvalonOrgId) => Effect.Effect<void>;
  readonly written: (orgId: AvalonOrgId, recordId: string) => Effect.Effect<void>;
  readonly ownOwnersLabel: (orgId: AvalonOrgId, recordId: string) => Effect.Effect<boolean>;
  readonly clearOwnersLabel: (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
    recordId: string,
  ) => Effect.Effect<void>;
}>("t3/avalon/files/AvalonDocFiling", { defaultValue: () => unfiled }) {}

/** A doc change whose file the caller files itself, as its person's change in their batch. */
export const filedByCaller = <A, E, R>(change: Effect.Effect<A, E, R>) =>
  Effect.provideService(change, AvalonDocFiling, unfiled);
