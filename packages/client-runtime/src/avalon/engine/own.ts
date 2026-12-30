// oxlint-disable effecttsgo/global-date -- Read by React handlers and a stream's fold, outside an Effect runtime.
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineCommand } from "@t3tools/contracts/avalonEngine";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";

/** How long the host may take to tell of a change made here before it is anyone's again. */
const TELLS_MS = 10_000;
const told = new Map<string, number>();
const keyOf = ({ environmentId, orgId }: AvalonScreenTarget, id: string) =>
  JSON.stringify([environmentId, orgId, id]);

/** The newest change this person saved in a company, by its `seq`: 0 before there is one. */
const seqAtom = Atom.family((_company: string) => Atom.make(0).pipe(Atom.keepAlive));
export const avalonOwnSeqAtom = (environmentId: EnvironmentId, orgId: AvalonOrgId) =>
  seqAtom(JSON.stringify([environmentId, orgId]));

/** Records about to be changed from here, whose news is read at once instead of being gathered. */
export function avalonOwnStarts(
  at: AvalonScreenTarget,
  commands: ReadonlyArray<AvalonEngineCommand>,
  now = Date.now(),
) {
  for (const [key, until] of told) if (until < now) told.delete(key);
  for (const command of commands)
    if (command.do !== "add") told.set(keyOf(at, command.id), now + TELLS_MS);
}

export function avalonOwnSaved(
  registry: AtomRegistry.AtomRegistry,
  at: AvalonScreenTarget,
  answer: { readonly seq: number; readonly wrote: ReadonlyArray<{ readonly id: string }> },
  now = Date.now(),
) {
  for (const { id } of answer.wrote) told.set(keyOf(at, id), now + TELLS_MS);
  registry.update(avalonOwnSeqAtom(at.environmentId, at.orgId), (seq) => Math.max(seq, answer.seq));
}

export const avalonIsOwn = (
  at: AvalonScreenTarget,
  records: ReadonlyArray<string>,
  now = Date.now(),
): boolean => records.some((id) => (told.get(keyOf(at, id)) ?? 0) > now);
