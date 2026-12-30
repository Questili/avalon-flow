import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";

import { avalonTrayBadgeVersion } from "./avalonPushPayload";

type Scope = { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId };
const key = ({ environmentId, orgId }: Scope) => JSON.stringify([environmentId, orgId]);
const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Number)),
);

/** A silent wake may start a new JS runtime. Serialize native writes with their checkpoints,
 * so overlapping wakes cannot finish in reverse order. */
export function createAvalonBadges(
  file: { load: () => Promise<string | null>; save: (payload: string) => Promise<void> },
  setCount: (count: number) => Promise<boolean>,
) {
  let versions: Promise<Record<string, number>> | undefined;
  let pending = Promise.resolve();
  const enqueue = (write: () => Promise<void>) => {
    const next = pending.then(write);
    pending = next.catch(() => undefined);
    return next;
  };
  const counters = () =>
    (versions ??= file
      .load()
      .then((data) => {
        const saved = decode(data);
        return saved._tag === "Some" ? saved.value : {};
      })
      .catch((cause: unknown) => {
        versions = undefined;
        throw cause;
      }));

  return {
    live: (count: number) =>
      enqueue(async () => {
        await setCount(count);
      }),
    /** A restored host can restart lower, but never roll back a push received during the RPC. */
    checkpoint: async (scope: Scope) => {
      await pending;
      return (await counters())[key(scope)];
    },
    apply: (
      scope: Scope,
      snapshot: { readonly badge: number; readonly badgeVersion?: number | undefined },
      source?:
        | { readonly current: () => boolean; readonly checkpoint?: number | undefined }
        | { readonly presented: ReadonlyArray<unknown> },
    ) =>
      enqueue(async () => {
        const saved = await counters();
        if (source && "current" in source && !source.current()) return;
        const id = key(scope);
        const before = saved[id];
        const after = snapshot.badgeVersion;
        const reset = source && "checkpoint" in source && before === source.checkpoint;
        const tray =
          source && "presented" in source ? avalonTrayBadgeVersion(source.presented, scope) : -1;
        const newest = Math.max(before ?? -1, tray);
        if (!reset && newest >= 0 && (after === undefined || after <= newest)) {
          if (newest !== before) {
            saved[id] = newest;
            await file.save(JSON.stringify(saved));
          }
          return;
        }
        if (!(await setCount(snapshot.badge))) return;
        if (after === undefined) delete saved[id];
        else saved[id] = after;
        if (before !== after) await file.save(JSON.stringify(saved));
      }),
    forget: (environmentId: EnvironmentId, clear: boolean) =>
      enqueue(async () => {
        if (clear) await setCount(0);
        const saved = await counters();
        const host = `[${JSON.stringify(environmentId)},`;
        const keys = Object.keys(saved).filter((id) => id.startsWith(host));
        if (!keys.length) return;
        for (const id of keys) delete saved[id];
        await file.save(JSON.stringify(saved));
      }),
  };
}
