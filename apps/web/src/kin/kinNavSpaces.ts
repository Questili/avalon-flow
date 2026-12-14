import { useAtomValue } from "@effect/atom-react";
import { kinPrimarySpace } from "@t3tools/client-runtime/kin/kinNavigation";
import { kinSetUpChief } from "@t3tools/client-runtime/kin/kinSetUp";
import type { KinSpaceBar, KinSpaceListResult } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { Option } from "effect";
import { useGT } from "gt-react";

import { kinClient } from "./kinClient";
import { useKinOpenAgentChat } from "./useKinOpenChat";
import type { KinWorkTarget } from "./useKinWork";

export type KinNavSpace = (typeof KinSpaceListResult.Type)["spaces"][number];

/** Every Space this viewer may open, archived ones included, and the bar they chose. */
export function useKinNavDirectory(target: KinWorkTarget): {
  readonly spaces: ReadonlyArray<KinNavSpace>;
  readonly bar: KinSpaceBar | undefined;
} {
  const read = useAtomValue(
    kinClient.spacesList({ environmentId: target.environmentId, input: { orgId: target.orgId } }),
  );
  const held = Option.getOrNull(AsyncResult.value(read));
  return { spaces: held?.spaces ?? [], bar: held?.bar };
}

/**
 * Spaces' +: opens the person's own chat with their Chief of staff with a new Space asked for in
 * its box, resolving to the problem when the chat can't open. Null without a Chief of staff.
 */
export function useKinNewSpaceAsk(target: KinWorkTarget) {
  const gt = useGT();
  const read = useAtomValue(
    kinClient.leads({ environmentId: target.environmentId, input: { orgId: target.orgId } }),
  );
  const chief = kinSetUpChief(Option.getOrNull(AsyncResult.value(read))?.leads ?? []);
  const openAgentChat = useKinOpenAgentChat();
  if (chief === null) return null;
  return () =>
    openAgentChat(
      target.environmentId,
      target.orgId,
      chief.agentId,
      gt({ context: "chat box, the person finishes the sentence" })`I'd like a new Space for `,
    );
}

/**
 * The sidebar's Spaces in the order the person pinned them on their bar (the team's when they
 * haven't chosen), then the rest in their default order. Pins of lists stay with the utilities.
 * `clients` is the row Clients stands as, when another Space does (`kinPlaceSpace`).
 */
export function kinNavSpaceOrder<Row extends { readonly id: string }>(
  rows: ReadonlyArray<Row>,
  bar: KinSpaceBar | undefined,
  clients = "clients",
): ReadonlyArray<Row> {
  const pins = (bar?.personal.tabs ?? bar?.team.tabs ?? []).map((tab) => {
    const id = tab.startsWith("space:") ? tab.slice(6) : tab;
    // An older bar's Deals is Prospects' page now; a pinned Tasks Space is Tasks.
    const primary = id === "deals" ? "prospects" : (kinPrimarySpace(id) ?? id);
    return primary === "clients" ? clients : primary;
  });
  const rank = (row: Row) => {
    const at = pins.indexOf(row.id);
    return at === -1 ? pins.length : at;
  };
  return rows
    .map((row, index) => ({ row, index }))
    .toSorted((a, b) => rank(a.row) - rank(b.row) || a.index - b.index)
    .map(({ row }) => row);
}
