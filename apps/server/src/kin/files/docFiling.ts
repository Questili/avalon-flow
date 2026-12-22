import type { KinOrgId, KinPersonId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

const unfiled = {
  attached: (_orgId: KinOrgId) => Effect.void,
  written: (_orgId: KinOrgId, _recordId: string) => Effect.void,
  ownOwnersLabel: (_orgId: KinOrgId, _recordId: string) => Effect.succeed(false),
  clearOwnersLabel: (_orgId: KinOrgId, _personId: KinPersonId, _recordId: string) => Effect.void,
};

/**
 * Told by Docs when a doc's version or home commits, so its row in Files follows before the write
 * returns: who may read a doc is read from where Files holds it, so a refile or a delete must
 * never leave it filed wider. Index rows only, nothing on disk. A no-op wherever Files isn't
 * running (tests, the `kin` CLI); the sweep files anything a failed step left behind.
 */
export class KinDocFiling extends Context.Reference<{
  /** A record was given a file Kin keeps that isn't in Files yet. */
  readonly attached: (orgId: KinOrgId) => Effect.Effect<void>;
  readonly written: (orgId: KinOrgId, recordId: string) => Effect.Effect<void>;
  readonly ownOwnersLabel: (orgId: KinOrgId, recordId: string) => Effect.Effect<boolean>;
  readonly clearOwnersLabel: (
    orgId: KinOrgId,
    personId: KinPersonId,
    recordId: string,
  ) => Effect.Effect<void>;
}>("t3/kin/files/KinDocFiling", { defaultValue: () => unfiled }) {}

/** A doc change whose file the caller files itself, as its person's change in their batch. */
export const filedByCaller = <A, E, R>(change: Effect.Effect<A, E, R>) =>
  Effect.provideService(change, KinDocFiling, unfiled);
