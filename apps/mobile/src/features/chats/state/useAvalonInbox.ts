import { avalonReread } from "@t3tools/client-runtime/avalon/react/avalonHookApp";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import type * as AsyncResult from "effect/reactivity/AsyncResult";

import { appAtomRegistry } from "../../../state/atom-registry";
import { avalonClient, type AvalonSynced } from "./avalonClient";
import type { AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import type { AvalonInboxState } from "@t3tools/client-runtime/avalon/avalonInboxModel";
import { avalonWorkingAgents } from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import type { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  avalonInboxScreenState,
  type AvalonInboxScreenState,
} from "@t3tools/client-runtime/avalon/avalonScreenState";
import { filterAvalonInboxState } from "../avalonWaitingTarget";
import { useAvalonHost, useAvalonHostAt } from "./useAvalonHost";

export { filterAvalonInboxState };

type InboxResult = AsyncResult.AsyncResult<AvalonSynced<AvalonInboxState>, unknown> | null;

const noInboxAtom: Atom.Atom<InboxResult> = Atom.make<InboxResult>(null);

/** The agents on a live run, from the chat list's live rows (`avalonWorkingAgents`). */
export function useAvalonWorkingAgents(
  environmentId: EnvironmentId,
  orgId: AvalonOrgId,
): ReadonlySet<AvalonAgentId> {
  const inbox = useAtomValue(avalonClient.inbox({ environmentId, input: {} }));
  const leads = useAtomValue(avalonClient.leads({ environmentId, input: { orgId } }));
  return avalonWorkingAgents(
    inbox._tag === "Success" ? inbox.value.value.chats : null,
    leads._tag === "Success" ? leads.value.leads : [],
  );
}

/**
 * The Avalon host's inbox as one screen state, a retry for whichever read failed, and a re-read for
 * a row the host says has moved on.
 */
export function useAvalonInbox() {
  return useAvalonInboxAt(useAvalonHost());
}

/** One host's inbox, for a screen that names its host: never the usual one's chats on it. */
export function useAvalonInboxOf(environmentId: EnvironmentId) {
  const routeHost = useAvalonHostAt(environmentId);
  const inbox = useAvalonInboxAt(routeHost._tag === "unpaired" ? { _tag: "none" } : routeHost);
  return { ...inbox, routeHost };
}

export function useAvalonInboxAt(host: AvalonHost): {
  readonly host: AvalonHost;
  readonly state: AvalonInboxScreenState;
  readonly retry: () => void;
  /** Resolves once the newest is there. */
  readonly reread: () => Promise<void>;
} {
  const environmentId = host._tag === "host" ? host.environmentId : null;
  const inboxAtom: Atom.Atom<InboxResult> =
    environmentId === null ? noInboxAtom : avalonClient.inbox({ environmentId, input: {} });
  const state = avalonInboxScreenState(host, useAtomValue(inboxAtom));
  const retry = () => {
    if (environmentId === null || state._tag !== "error") return;
    if (state.retry === "orgs")
      appAtomRegistry.refresh(avalonClient.orgs({ environmentId, input: {} }));
    else appAtomRegistry.refresh(inboxAtom);
  };
  const reread = async () => {
    if (environmentId !== null)
      await avalonReread(appAtomRegistry, avalonClient.inbox({ environmentId, input: {} }));
  };
  return { host, state, retry, reread };
}
