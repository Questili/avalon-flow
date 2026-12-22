import { useAtomValue } from "@effect/atom-react";
import type {
  AvalonDocDetail,
  AvalonDocVersion,
  AvalonFilesListResult,
  AvalonRecordKey,
  AvalonSearchKind,
  AvalonWidgetId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect, useRef, useState } from "react";

import { runAvalonCommand } from "../avalonRunCommand.ts";
import {
  AVALON_SEARCH_INITIAL,
  createAvalonSearch,
  avalonDocState,
  avalonWhatWeSellAgent,
  type AvalonSearchState,
} from "../avalonDocs.ts";
import type { AvalonFilesClient } from "../avalonFilesClient.ts";
import { avalonListSend } from "../avalonLists.ts";
import { avalonDocLabelAction } from "../avalonTemplates.ts";
import { avalonWhatWeSellAnswer } from "../avalonSetUp.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { createAvalonPagedList, mapPage } from "../avalonWorkList.ts";
import type { AvalonHookApp, AvalonUseOpenChat } from "./avalonHookApp.ts";
import { avalonSchedule, type AvalonWorkHooks } from "./avalonWorkHooks.ts";

/** The app's own hooks and Files client Docs' hooks read through. */
export interface AvalonDocsUses {
  readonly useAvalonOpenChat: AvalonUseOpenChat;
  readonly useAvalonPagedList: AvalonWorkHooks["useAvalonPagedList"];
  /** A doc lives in Files: Files' change key says when an open one may have changed. */
  readonly files: AvalonFilesClient;
}

const noList: Atom.Atom<AsyncResult.AsyncResult<AvalonFilesListResult, unknown>> = Atom.make(
  AsyncResult.initial(),
);

const noDocAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonDocDetail, unknown>> = Atom.make(
  AsyncResult.initial(),
);

const NO_WORDS = { text: "" };

/** One doc, its history, What we sell and search, on one app's client. */
export function makeAvalonDocsHooks<R, ER>(app: AvalonHookApp<R, ER>, uses: AvalonDocsUses) {
  const { avalonClient, avalonReads, registry, useAtomCommand, avalonHostConnected } = app;
  const { useAvalonOpenChat, useAvalonPagedList, files } = uses;

  /** Files' change key for this company, which moves whenever a doc this viewer sees changes. */
  const useFilesRev = ({ environmentId, orgId }: AvalonScreenTarget) =>
    useAtomValue(files.rev(JSON.stringify([environmentId, orgId])));

  /**
   * The company's What we sell, pinned in Files › Company: its key, null when there is none,
   * undefined until read. Off, it reads nothing.
   */
  function useAvalonWhatWeSell(target: AvalonScreenTarget, enabled: boolean) {
    const { environmentId, orgId } = target;
    const top = useAtomValue(enabled ? files.list({ environmentId, input: { orgId } }) : noList);
    const topHeld = Option.getOrNull(AsyncResult.value(top));
    const company = topHeld?.items.find((item) => item.role === "company") ?? null;
    const inside = useAtomValue(
      company === null
        ? noList
        : files.list({ environmentId, input: { orgId, folderId: company.id } }),
    );
    if (!enabled || topHeld === null) return undefined;
    if (company === null) return null;
    const held = Option.getOrNull(AsyncResult.value(inside));
    if (held === null) return undefined;
    const key = held.items.find((item) => item.doc?.whatWeSell === true)?.doc?.key;
    return key === undefined ? null : { key };
  }

  /**
   * The answer a new company gave to what it sells, read from What we sell; null when it has none,
   * undefined until read. Off, it reads nothing.
   */
  function useAvalonWhatWeSellAnswer(target: AvalonScreenTarget, enabled: boolean) {
    const row = useAvalonWhatWeSell(target, enabled);
    const atom =
      row === undefined || row === null
        ? noDocAtom
        : avalonClient.doc({
            environmentId: target.environmentId,
            input: { orgId: target.orgId, key: row.key },
          });
    const detail = Option.getOrNull(AsyncResult.value(useAtomValue(atom)));
    if (row === null) return null;
    return detail === null ? undefined : avalonWhatWeSellAnswer(detail.body);
  }

  /**
   * The owner level's way into What we sell: Avalon makes its outline (or brings it back), then the
   * sales agent's chat opens with the first words ready. Null where this viewer can't start it.
   */
  function useAvalonWhatWeSellStart(target: AvalonScreenTarget) {
    const { environmentId, orgId } = target;
    const openChat = useAvalonOpenChat();
    const canStart = useAtomValue(avalonClient.docStartWhatWeSell.permissionAtom(environmentId));
    const canRestore = useAtomValue(avalonClient.leadRestore.permissionAtom(environmentId));
    const leads = useAtomValue(avalonReads.askLeads(target, canRestore));
    const startDoc = useAtomCommand(avalonClient.docStartWhatWeSell, { reportFailure: false });
    const agent = avalonWhatWeSellAgent(Option.getOrNull(AsyncResult.value(leads))?.leads ?? []);
    if (!canStart || agent === null) return null;
    return {
      agent: agent.name,
      /** False when the host couldn't start it; nothing opens then. */
      start: async (draft: string) => {
        const result = await startDoc({ environmentId, input: { orgId } });
        if (!AsyncResult.isSuccess(result)) return false;
        openChat(environmentId, orgId, agent.ownerChatId, draft);
        return true;
      },
    };
  }

  /** One doc at a version, kept current when the host says it changed. */
  /** `card`: the long draft card it was opened from, which reads it without the Docs place. */
  function useAvalonDoc(
    target: AvalonScreenTarget,
    key: AvalonRecordKey,
    version: number | null,
    card: AvalonWidgetId | null = null,
  ) {
    const { environmentId, orgId } = target;
    const atom = avalonClient.doc({
      environmentId,
      input: {
        orgId,
        key,
        ...(version === null ? {} : { version }),
        ...(card === null ? {} : { card }),
      },
    });
    const state = avalonDocState(useAtomValue(atom));
    const rev = useFilesRev(target);
    const seen = useRef(rev);
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the open doc from the host again when Files says something this viewer sees changed
    useEffect(() => {
      if (rev === null || rev === seen.current) return;
      const first = seen.current === null;
      seen.current = rev;
      if (!first) registry.refresh(atom);
    }, [rev, atom]);
    return { state, refresh: () => registry.refresh(atom) };
  }

  /** A doc's versions, newest first, read again when the doc changes. */
  function useAvalonDocHistory(
    { environmentId, orgId }: AvalonScreenTarget,
    key: AvalonRecordKey,
    seq: number | null,
  ) {
    return useAvalonPagedList<typeof NO_WORDS, AvalonDocVersion>(
      NO_WORDS,
      (onChange) =>
        createAvalonPagedList({
          initial: NO_WORDS,
          sameFilter: () => true,
          idOf: (version) => String(version.version),
          onChange,
          schedule: avalonSchedule,
          read: async (_filter, page) =>
            mapPage(
              await runAvalonCommand(registry, avalonClient.docHistory, {
                environmentId,
                input: { orgId, key, ...page },
              }),
              (value) => ({ ...value, rows: value.versions, total: value.versions.length }),
            ),
        }),
      seq,
    );
  }

  /** One search box: everything this viewer may open (money, memory and chat messages too), or only the kinds named, with deals if asked. */
  function useAvalonSearch(
    { environmentId, orgId }: AvalonScreenTarget,
    kinds: ReadonlyArray<AvalonSearchKind> | null,
    deals = false,
  ) {
    const [state, setState] = useState<AvalonSearchState>(AVALON_SEARCH_INITIAL);
    const [search] = useState(() =>
      createAvalonSearch({
        onChange: setState,
        schedule: avalonSchedule,
        read: ({ text, closed, limit }) =>
          runAvalonCommand(registry, avalonClient.search, {
            environmentId,
            input: {
              orgId,
              text,
              closed,
              limit,
              ...(kinds === null ? { everything: true, messages: true } : { kinds }),
              ...(deals ? { deals: true } : {}),
            },
          }),
      }),
    );
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- abandons the search in flight when its box leaves the screen, and asks again if it comes back
    useEffect(() => {
      search.resume();
      return search.dispose;
    }, [search]);
    return { state, search };
  }

  /** Raising or lowering a doc's private label from its menu, with the result of applying it. */
  function useAvalonDocLabelAction(target: AvalonScreenTarget, doc: AvalonDocDetail) {
    const allowed = useAtomValue(avalonClient.docLabel.permissionAtom(target.environmentId));
    const send = useAtomCommand(avalonClient.docLabel, { reportFailure: false });
    const [problem, setProblem] = useState<string | null>(null);
    const action = allowed ? avalonDocLabelAction(doc) : null;
    const apply = async () => {
      if (action === null) return;
      setProblem(null);
      const sent = await avalonListSend({
        online: () => avalonHostConnected(target.environmentId),
        send: () =>
          send({
            environmentId: target.environmentId,
            input: { orgId: target.orgId, key: doc.key, sensitive: action.sensitive },
          }),
      });
      if (!sent.ok) setProblem(sent.problem);
      else {
        registry.refresh(
          avalonClient.doc({
            environmentId: target.environmentId,
            input: { orgId: target.orgId, key: doc.key },
          }),
        );
        if (doc.version.version !== doc.latest.version)
          registry.refresh(
            avalonClient.doc({
              environmentId: target.environmentId,
              input: { orgId: target.orgId, key: doc.key, version: doc.version.version },
            }),
          );
      }
    };
    return {
      action,
      problem,
      dismiss: () => setProblem(null),
      apply,
    };
  }

  return {
    useAvalonDocLabelAction,
    useAvalonWhatWeSell,
    useAvalonWhatWeSellAnswer,
    useAvalonWhatWeSellStart,
    useAvalonDoc,
    useAvalonDocHistory,
    useAvalonSearch,
  };
}
