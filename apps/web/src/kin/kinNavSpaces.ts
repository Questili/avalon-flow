import { useAtomValue } from "@effect/atom-react";
import { kinNewSpaceAsk } from "@t3tools/client-runtime/kin/engine/drafts";
import { kinPrimarySpace } from "@t3tools/client-runtime/kin/kinNavigation";
import { kinSetUpChief } from "@t3tools/client-runtime/kin/kinSetUp";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { KinSpaceBar, KinSpaceListResult, KinSpaceSetBarInput } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { Option } from "effect";
import { useMessages } from "gt-react";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { kinClient } from "./kinClient";
import { useKinOpenAgentChat } from "./useKinOpenChat";
import type { KinWorkTarget } from "./useKinWork";

export type KinNavSpace = (typeof KinSpaceListResult.Type)["spaces"][number];

/** Every Space this viewer may open, archived ones included, the bar they chose, and whether the host has answered. */
export function useKinNavDirectory(target: KinWorkTarget): {
  readonly spaces: ReadonlyArray<KinNavSpace>;
  readonly bar: KinSpaceBar | undefined;
  readonly answered: boolean;
} {
  const read = useAtomValue(
    kinClient.spacesList({ environmentId: target.environmentId, input: { orgId: target.orgId } }),
  );
  const held = Option.getOrNull(AsyncResult.value(read));
  return { spaces: held?.spaces ?? [], bar: held?.bar, answered: held !== null };
}

/** Saves the person's bar on the host, then reads the directory again: null, or why it didn't. */
export function useKinSetBar(target: KinWorkTarget) {
  const { environmentId, orgId } = target;
  const allowed = useAtomValue(kinClient.spacesSetBar.permissionAtom(environmentId));
  const run = useAtomCommand(kinClient.spacesSetBar, { reportFailure: false });
  const save = async (input: Omit<KinSpaceSetBarInput, "orgId">) => {
    const result = await run({ environmentId, input: { ...input, orgId } });
    appAtomRegistry.refresh(kinClient.spacesList({ environmentId, input: { orgId } }));
    if (AsyncResult.isSuccess(result)) return null;
    return { cause: AsyncResult.isFailure(result) ? squashAtomCommandFailure(result) : null };
  };
  return { allowed, save };
}

/**
 * Opens the person's own chat with their Chief of staff with these words in its box, resolving to
 * the problem when the chat can't open. Null without a Chief of staff.
 */
export function useKinAskChief(target: KinWorkTarget) {
  const read = useAtomValue(
    kinClient.leads({ environmentId: target.environmentId, input: { orgId: target.orgId } }),
  );
  const chief = kinSetUpChief(Option.getOrNull(AsyncResult.value(read))?.leads ?? []);
  const openAgentChat = useKinOpenAgentChat();
  if (chief === null) return null;
  return (words: string) => openAgentChat(target.environmentId, target.orgId, chief.agentId, words);
}

/** Spaces' +: asks for a new Space, which the person finishes in their own words. */
export function useKinNewSpaceAsk(target: KinWorkTarget) {
  const m = useMessages();
  const ask = useKinAskChief(target);
  if (ask === null) return null;
  return () => ask(kinNewSpaceAsk(m, ""));
}

/**
 * The sidebar row a bar tab pins. Pins of lists stay with the utilities. `clients` is the row
 * Clients stands as, when another Space does (`kinPlaceSpace`).
 */
export function kinNavRowOf(tab: string, clients = "clients"): string {
  const id = tab.startsWith("space:") ? tab.slice(6) : tab;
  // An older bar's Deals is Prospects' page now; a pinned Tasks Space is Tasks.
  const primary = id === "deals" ? "prospects" : (kinPrimarySpace(id) ?? id);
  return primary === "clients" ? clients : primary;
}
