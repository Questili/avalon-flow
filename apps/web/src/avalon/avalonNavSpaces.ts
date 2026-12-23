import { useAtomValue } from "@effect/atom-react";
import { avalonPrimarySpace } from "@t3tools/client-runtime/avalon/avalonNavigation";
import { avalonSetUpChief } from "@t3tools/client-runtime/avalon/avalonSetUp";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  AvalonSpaceBar,
  AvalonSpaceListResult,
  AvalonSpaceSetBarInput,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { Option } from "effect";
import { useGT } from "gt-react";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonClient } from "./avalonClient";
import { useAvalonOpenAgentChat } from "./useAvalonOpenChat";
import type { AvalonWorkTarget } from "./useAvalonWork";

export type AvalonNavSpace = (typeof AvalonSpaceListResult.Type)["spaces"][number];

/** Every Space this viewer may open, archived ones included, the bar they chose, and whether the host has answered. */
export function useAvalonNavDirectory(target: AvalonWorkTarget): {
  readonly spaces: ReadonlyArray<AvalonNavSpace>;
  readonly bar: AvalonSpaceBar | undefined;
  readonly answered: boolean;
} {
  const read = useAtomValue(
    avalonClient.spacesList({
      environmentId: target.environmentId,
      input: { orgId: target.orgId },
    }),
  );
  const held = Option.getOrNull(AsyncResult.value(read));
  return { spaces: held?.spaces ?? [], bar: held?.bar, answered: held !== null };
}

/** Saves the person's bar on the host, then reads the directory again: null, or why it didn't. */
export function useAvalonSetBar(target: AvalonWorkTarget) {
  const { environmentId, orgId } = target;
  const allowed = useAtomValue(avalonClient.spacesSetBar.permissionAtom(environmentId));
  const run = useAtomCommand(avalonClient.spacesSetBar, { reportFailure: false });
  const save = async (input: Omit<AvalonSpaceSetBarInput, "orgId">) => {
    const result = await run({ environmentId, input: { ...input, orgId } });
    appAtomRegistry.refresh(avalonClient.spacesList({ environmentId, input: { orgId } }));
    if (AsyncResult.isSuccess(result)) return null;
    return { cause: AsyncResult.isFailure(result) ? squashAtomCommandFailure(result) : null };
  };
  return { allowed, save };
}

/**
 * Opens the person's own chat with their Chief of staff with these words in its box, resolving to
 * the problem when the chat can't open. Null without a Chief of staff.
 */
export function useAvalonAskChief(target: AvalonWorkTarget) {
  const read = useAtomValue(
    avalonClient.leads({ environmentId: target.environmentId, input: { orgId: target.orgId } }),
  );
  const chief = avalonSetUpChief(Option.getOrNull(AsyncResult.value(read))?.leads ?? []);
  const openAgentChat = useAvalonOpenAgentChat();
  if (chief === null) return null;
  return (words: string) => openAgentChat(target.environmentId, target.orgId, chief.agentId, words);
}

/** Spaces' +: asks for a new Space, which the person finishes in their own words. */
export function useAvalonNewSpaceAsk(target: AvalonWorkTarget) {
  const gt = useGT();
  const ask = useAvalonAskChief(target);
  if (ask === null) return null;
  return () =>
    ask(gt({ context: "chat box, the person finishes the sentence" })`I'd like a new Space for `);
}

/**
 * The sidebar row a bar tab pins. Pins of lists stay with the utilities. `clients` is the row
 * Clients stands as, when another Space does (`avalonPlaceSpace`).
 */
export function avalonNavRowOf(tab: string, clients = "clients"): string {
  const id = tab.startsWith("space:") ? tab.slice(6) : tab;
  // An older bar's Deals is Prospects' page now; a pinned Tasks Space is Tasks.
  const primary = id === "deals" ? "prospects" : (avalonPrimarySpace(id) ?? id);
  return primary === "clients" ? clients : primary;
}
