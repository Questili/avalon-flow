import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_SEARCH_INITIAL,
  createAvalonSearch,
  avalonDocChat,
  avalonDocSuggestStarter,
  avalonPendingRefAtom,
  avalonPendingRefKey,
  type AvalonDocAsk,
  type AvalonSearchState,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import { makeAvalonDocsHooks } from "@t3tools/client-runtime/avalon/react/avalonDocsHooks";
import type { AvalonMessageRef } from "@t3tools/contracts/avalonChat";
import type { AvalonDocDetail } from "@t3tools/contracts/avalonDocs";
import type { AvalonLeadsListResult } from "@t3tools/contracts/avalonLead";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useState } from "react";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { prefillAvalonDraft } from "./avalonDraft";
import { avalonClient } from "./avalonClient";
import { avalonHookApp } from "./avalonHookApp";
import { avalonFiles } from "./useAvalonFiles";
import { useAvalonOpenChat } from "./useAvalonOpenChat";
import { useAvalonInbox } from "./useAvalonHost";
import { avalonSchedule, useAvalonPagedList, type AvalonWorkTarget } from "./useAvalonWork";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";
import {
  avalonSearchStands,
  avalonSearchWords,
} from "@t3tools/client-runtime/avalon/avalonSearchStands";

export const {
  useAvalonDocSight,
  useAvalonWhatWeSell,
  useAvalonWhatWeSellStart,
  useAvalonDoc,
  useAvalonDocHistory,
  useAvalonSearch,
} = makeAvalonDocsHooks(avalonHookApp, {
  useAvalonOpenChat,
  useAvalonPagedList,
  files: avalonFiles,
});

/** What matches the words typed in the command palette, chat messages too; none without a host. */
export function useAvalonPaletteHits(target: AvalonWorkTarget | null, text: string) {
  const [state, setState] = useState<AvalonSearchState>(AVALON_SEARCH_INITIAL);
  const environmentId = target?.environmentId ?? null;
  const orgId = target?.orgId ?? null;
  const [held, setHeld] = useState<{
    readonly at: string | null;
    readonly search: ReturnType<typeof createAvalonSearch> | null;
  }>({ at: null, search: null });
  const at = environmentId === null || orgId === null ? null : `${environmentId}:${orgId}`;
  if (held.at !== at)
    setHeld({
      at,
      search:
        environmentId === null || orgId === null
          ? null
          : createAvalonSearch({
              onChange: setState,
              schedule: avalonSchedule,
              read: ({ text: asked, limit, messageCursor }) =>
                runAvalonCommand(appAtomRegistry, avalonClient.search, {
                  environmentId,
                  input: {
                    orgId,
                    text: asked,
                    closed: true,
                    limit,
                    everything: true,
                    messages: true,
                    ...(messageCursor === undefined ? {} : { messageCursor }),
                  },
                }),
            }),
    });
  const { search } = held;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- abandons the search in flight when the palette or its host goes
  useEffect(() => search?.dispose, [search]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the palette owns its box; the server is asked as it settles
  useEffect(() => {
    search?.setText(text);
  }, [search, text]);
  const { hits, messages, memoryMissed } =
    search === null || state.answered !== avalonSearchWords(text) ? AVALON_SEARCH_INITIAL : state;
  return {
    stands: avalonSearchStands(state, search === null ? "" : text),
    retry: () => search?.retry(),
    hits: hits ?? [],
    messages,
    memoryMissed: memoryMissed === true,
    moreMessages:
      state.messageCursor !== undefined &&
      !state.loading &&
      state.answered === avalonSearchWords(text)
        ? search?.moreMessages
        : undefined,
  };
}

/**
 * Opens the chat with the agent that keeps a doc, with what was pointed at waiting above its
 * composer. A teammate, who can't change a company doc, suggests instead: in their chat with that
 * agent or else the team agent, with a starter line, and the agent puts it to the owner. Null where
 * there is nobody to ask.
 */
export function useAvalonDocAsk(
  target: AvalonWorkTarget,
  doc: Pick<AvalonDocDetail, "owner" | "latest"> | null,
  me: Parameters<typeof avalonDocChat>[2],
  ownerLevel: boolean,
) {
  const navigate = useNavigate();
  const inbox = useAvalonInbox();
  const leads = useAtomValue(
    ownerLevel
      ? noLeadsAtom
      : avalonClient.leads({ environmentId: target.environmentId, input: { orgId: target.orgId } }),
  );
  const chats = inbox.state._tag === "ready" ? inbox.state.inbox.value.chats : [];
  const held = leads === null ? null : Option.getOrNull(AsyncResult.value(leads));
  const teamChat =
    held?.contacts?.find((contact) => contact.agentId === held.teamAgentId)?.chatId ?? null;
  const chatId =
    doc === null ? null : (avalonDocChat(chats, doc, me)?.chatId ?? (ownerLevel ? null : teamChat));
  if (chatId === null) return null;
  return (ref: AvalonMessageRef, asked: AvalonDocAsk) => {
    const intent = ownerLevel || asked === "ask" ? asked : "suggest";
    appAtomRegistry.set(avalonPendingRefAtom(avalonPendingRefKey(target.environmentId, chatId)), {
      ref,
      intent,
    });
    if (intent === "suggest")
      prefillAvalonDraft(target.environmentId, target.orgId, chatId, avalonDocSuggestStarter(ref));
    void navigate({
      to: "/avalon/$environmentId/$orgId/$chatId",
      params: { environmentId: target.environmentId, orgId: target.orgId, chatId },
    });
  };
}

const noLeadsAtom = Atom.make<AsyncResult.AsyncResult<AvalonLeadsListResult, unknown> | null>(null);
