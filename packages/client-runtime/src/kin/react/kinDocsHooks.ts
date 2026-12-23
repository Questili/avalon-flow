import { useAtomValue } from "@effect/atom-react";
import type {
  KinDocDetail,
  KinDocVersion,
  KinFilesListResult,
  KinRecordKey,
  KinSearchKind,
  KinWidgetId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect, useRef, useState } from "react";

import { runKinCommand } from "../kinRunCommand.ts";
import {
  KIN_SEARCH_INITIAL,
  createKinSearch,
  kinDocState,
  kinWhatWeSellAgent,
  type KinSearchState,
} from "../kinDocs.ts";
import type { KinFilesClient } from "../kinFilesClient.ts";
import { kinListSend } from "../kinLists.ts";
import { kinDocLabelAction } from "../kinTemplates.ts";
import { kinWhatWeSellAnswer } from "../kinSetUp.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";
import { createKinPagedList, mapPage } from "../kinWorkList.ts";
import type { KinHookApp, KinUseOpenChat } from "./kinHookApp.ts";
import { kinSchedule, type KinPeopleHooks } from "./kinPeopleHooks.ts";

/** The app's own hooks and Files client Docs' hooks read through. */
export interface KinDocsUses {
  readonly useKinOpenChat: KinUseOpenChat;
  readonly useKinPagedList: KinPeopleHooks["useKinPagedList"];
  /** A doc lives in Files: Files' change key says when an open one may have changed. */
  readonly files: KinFilesClient;
}

const noList: Atom.Atom<AsyncResult.AsyncResult<KinFilesListResult, unknown>> = Atom.make(
  AsyncResult.initial(),
);

const noDocAtom: Atom.Atom<AsyncResult.AsyncResult<KinDocDetail, unknown>> = Atom.make(
  AsyncResult.initial(),
);

const NO_WORDS = { text: "" };

/** One doc, its history, What we sell and search, on one app's client. */
export function makeKinDocsHooks<R, ER>(app: KinHookApp<R, ER>, uses: KinDocsUses) {
  const { kinClient, kinReads, registry, useAtomCommand, kinHostConnected } = app;
  const { useKinOpenChat, useKinPagedList, files } = uses;

  /** Files' change key for this company, which moves whenever a doc this viewer sees changes. */
  const useFilesRev = ({ environmentId, orgId }: KinScreenTarget) =>
    useAtomValue(files.rev(JSON.stringify([environmentId, orgId])));

  /**
   * The company's What we sell, pinned in Files › Company: its key, null when there is none,
   * undefined until read. Off, it reads nothing.
   */
  function useKinWhatWeSell(target: KinScreenTarget, enabled: boolean) {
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
  function useKinWhatWeSellAnswer(target: KinScreenTarget, enabled: boolean) {
    const row = useKinWhatWeSell(target, enabled);
    const atom =
      row === undefined || row === null
        ? noDocAtom
        : kinClient.doc({
            environmentId: target.environmentId,
            input: { orgId: target.orgId, key: row.key },
          });
    const detail = Option.getOrNull(AsyncResult.value(useAtomValue(atom)));
    if (row === null) return null;
    return detail === null ? undefined : kinWhatWeSellAnswer(detail.body);
  }

  /**
   * The owner level's way into What we sell: Kin makes its outline (or brings it back), then the
   * sales agent's chat opens with the first words ready. Null where this viewer can't start it.
   */
  function useKinWhatWeSellStart(target: KinScreenTarget) {
    const { environmentId, orgId } = target;
    const openChat = useKinOpenChat();
    const canStart = useAtomValue(kinClient.docStartWhatWeSell.permissionAtom(environmentId));
    const canRestore = useAtomValue(kinClient.leadRestore.permissionAtom(environmentId));
    const leads = useAtomValue(kinReads.askLeads(target, canRestore));
    const startDoc = useAtomCommand(kinClient.docStartWhatWeSell, { reportFailure: false });
    const agent = kinWhatWeSellAgent(Option.getOrNull(AsyncResult.value(leads))?.leads ?? []);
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
  function useKinDoc(
    target: KinScreenTarget,
    key: KinRecordKey,
    version: number | null,
    card: KinWidgetId | null = null,
  ) {
    const { environmentId, orgId } = target;
    const atom = kinClient.doc({
      environmentId,
      input: {
        orgId,
        key,
        ...(version === null ? {} : { version }),
        ...(card === null ? {} : { card }),
      },
    });
    const state = kinDocState(useAtomValue(atom));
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
  function useKinDocHistory(
    { environmentId, orgId }: KinScreenTarget,
    key: KinRecordKey,
    seq: number | null,
  ) {
    return useKinPagedList<typeof NO_WORDS, KinDocVersion>(
      NO_WORDS,
      (onChange) =>
        createKinPagedList({
          initial: NO_WORDS,
          sameFilter: () => true,
          idOf: (version) => String(version.version),
          onChange,
          schedule: kinSchedule,
          read: async (_filter, page) =>
            mapPage(
              await runKinCommand(registry, kinClient.docHistory, {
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
  function useKinSearch(
    { environmentId, orgId }: KinScreenTarget,
    kinds: ReadonlyArray<KinSearchKind> | null,
    deals = false,
  ) {
    const [state, setState] = useState<KinSearchState>(KIN_SEARCH_INITIAL);
    const [search] = useState(() =>
      createKinSearch({
        onChange: setState,
        schedule: kinSchedule,
        read: ({ text, closed, limit }) =>
          runKinCommand(registry, kinClient.search, {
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
  function useKinDocLabelAction(target: KinScreenTarget, doc: KinDocDetail) {
    const allowed = useAtomValue(kinClient.docLabel.permissionAtom(target.environmentId));
    const send = useAtomCommand(kinClient.docLabel, { reportFailure: false });
    const [problem, setProblem] = useState<string | null>(null);
    const action = allowed ? kinDocLabelAction(doc) : null;
    const apply = async () => {
      if (action === null) return;
      setProblem(null);
      const sent = await kinListSend({
        online: () => kinHostConnected(target.environmentId),
        send: () =>
          send({
            environmentId: target.environmentId,
            input: { orgId: target.orgId, key: doc.key, sensitive: action.sensitive },
          }),
      });
      if (!sent.ok) setProblem(sent.problem);
      else {
        registry.refresh(
          kinClient.doc({
            environmentId: target.environmentId,
            input: { orgId: target.orgId, key: doc.key },
          }),
        );
        if (doc.version.version !== doc.latest.version)
          registry.refresh(
            kinClient.doc({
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
    useKinDocLabelAction,
    useKinWhatWeSell,
    useKinWhatWeSellAnswer,
    useKinWhatWeSellStart,
    useKinDoc,
    useKinDocHistory,
    useKinSearch,
  };
}
