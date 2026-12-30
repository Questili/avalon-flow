import { useAtomValue } from "@effect/atom-react";
import type {
  AvalonBillBatchSummary,
  AvalonBillRead,
  AvalonBillRow,
  AvalonBillSha256,
  AvalonBillsListResult,
} from "@t3tools/contracts/avalonBills";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useRef, useState } from "react";

import {
  createAvalonBillBatchesList,
  avalonBillCardKeep,
  avalonBillReaderState,
  avalonBillsKeptAll,
  type AvalonBillBatchCardView,
  type AvalonBillRowView,
} from "../avalonBills.ts";
import { avalonFeedViewer } from "../avalonChatFeed.ts";
import type { AvalonChatState } from "../avalonInboxModel.ts";
import { avalonListSend } from "../avalonLists.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import type { AtomCommandResult } from "../../state/runtime.ts";
import { avalonWorkReadState } from "../avalonWorkForms.ts";
import type { AvalonSynced } from "../avalonStreams.ts";
import { useRereadOnChange, type AvalonHookApp } from "./avalonHookApp.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";
import { type AvalonPeopleHooks } from "./avalonPeopleHooks.ts";

/** The app's own hooks bills' hooks read through. */
export interface AvalonBillsUses {
  readonly useAvalonPagedList: AvalonPeopleHooks["useAvalonPagedList"];
}

const none: Atom.Atom<AsyncResult.AsyncResult<AvalonBillsListResult, unknown>> = Atom.make(
  AsyncResult.initial(),
);
const NO_ROWS: ReadonlyArray<AvalonBillRow> = [];
type ChatResult = AsyncResult.AsyncResult<AvalonSynced<AvalonChatState>, unknown> | null;
const noChat: Atom.Atom<ChatResult> = Atom.make<ChatResult>(null);

/** The batch a card or address names, from the batches the host listed; null before it loads. */
const avalonBillBatchOf = (
  batches: ReadonlyArray<AvalonBillBatchSummary>,
  batchId: string,
): AvalonBillBatchSummary | null => batches.find((batch) => batch.batchId === batchId) ?? null;

export type AvalonBillTap = "keep" | "addAnyway" | "dismiss" | "readAgain";

/** Bills added in bulk on one app's client: the batches, one batch's bills and its taps. */
export function makeAvalonBillsHooks<R, ER>(app: AvalonHookApp<R, ER>, uses: AvalonBillsUses) {
  const { avalonClient, registry, useAtomCommand, avalonHostConnected, newId } = app;
  const batchesAtom = ({ environmentId, orgId }: AvalonScreenTarget) =>
    avalonClient.bills({ environmentId, input: { orgId } });
  const refreshBatches = (target: AvalonScreenTarget) => registry.refresh(batchesAtom(target));

  /** The batches, newest first; nothing is asked of a host that would refuse this viewer. */
  function useAvalonBillBatches(target: AvalonScreenTarget, enabled = true) {
    const allowed = useAtomValue(avalonClient.billsRead.permissionAtom(target.environmentId));
    const state = avalonWorkReadState(
      useAtomValue(enabled && allowed ? batchesAtom(target) : none),
    );
    return { allowed, state, refresh: () => refreshBatches(target) };
  }

  /** Every batch, those waiting on someone first, a page at a time; the end of the list reads the next. */
  function useAvalonBillBatchesList(target: AvalonScreenTarget) {
    const { environmentId, orgId } = target;
    const allowed = useAtomValue(avalonClient.billsRead.permissionAtom(environmentId));
    const changes = avalonClient.billsChanges(target);
    const seq = useAtomValue(changes);
    const paged = uses.useAvalonPagedList<AvalonBillBatchSummary>(
      (onChange) =>
        createAvalonBillBatchesList({
          read: (cursor) =>
            runAvalonCommand(registry, avalonClient.billsRead, {
              environmentId,
              input: { orgId, needsFirst: true, ...(cursor === undefined ? {} : { cursor }) },
            }),
          changes: () => registry.get(changes),
          onChange,
        }),
      allowed ? seq : null,
      allowed,
    );
    return { allowed, ...paged };
  }

  /**
   * One batch's bills in the order added, with the batch itself. An add takes at most 100 files
   * and a page holds 50, so two pages hold any batch. The person who added it is in its card's
   * chat, so for them every step of the card reads the list again.
   */
  function useAvalonBillBatch(target: AvalonScreenTarget, batchId: string) {
    const { environmentId, orgId } = target;
    const batches = avalonWorkReadState(useAtomValue(batchesAtom(target)));
    const batch =
      batches._tag === "ready" ? avalonBillBatchOf(batches.value.batches, batchId) : null;
    const orgs = useAtomValue(avalonClient.orgs({ environmentId, input: {} }));
    const me = avalonFeedViewer(Option.getOrNull(AsyncResult.value(orgs)), orgId).personId;
    const card = batch !== null && batch.addedBy === me ? batch : null;
    const cardChat: Atom.Atom<ChatResult> =
      card === null ? noChat : avalonClient.chat({ environmentId, input: { chatId: card.chatId } });
    const chat = useAtomValue(cardChat);
    const revision =
      card === null || chat === null
        ? null
        : (Option.getOrNull(AsyncResult.value(chat))?.value.widgets.find(
            (widget) => widget.widgetId === card.widgetId,
          )?.revision ?? null);

    const input = { orgId, batchId };
    const firstAtom = avalonClient.bills({ environmentId, input });
    const first = avalonWorkReadState(useAtomValue(firstAtom));
    const next = first._tag === "ready" ? (first.value.next ?? null) : null;
    const secondAtom =
      next === null
        ? none
        : avalonClient.bills({ environmentId, input: { ...input, cursor: next } });
    const second = avalonWorkReadState(useAtomValue(secondAtom));
    const rows =
      first._tag !== "ready"
        ? NO_ROWS
        : second._tag === "ready"
          ? [...first.value.bills, ...second.value.bills]
          : first.value.bills;
    const refresh = () => {
      registry.refresh(firstAtom);
      if (next !== null) registry.refresh(secondAtom);
      refreshBatches(target);
    };
    useRereadOnChange(revision, refresh);
    return { state: first, rows, batch, refresh };
  }

  /**
   * A bill's taps and Keep all. Each request keeps its id until the host answers it, so a tap
   * repeated after a dropped connection is the same request.
   */
  function useAvalonBillActions(target: AvalonScreenTarget, batchId: string, refresh: () => void) {
    const { environmentId, orgId } = target;
    const allowed = useAtomValue(avalonClient.billsKeepRead.permissionAtom(environmentId));
    const addAnyway = useAtomCommand(avalonClient.billsAddAnyway, { reportFailure: false });
    const keepEntered = useAtomCommand(avalonClient.billsKeepEntered, { reportFailure: false });
    const dismiss = useAtomCommand(avalonClient.billsDismiss, { reportFailure: false });
    const readAgain = useAtomCommand(avalonClient.billsReadAgain, { reportFailure: false });
    const keepRead = useAtomCommand(avalonClient.billsKeepRead, { reportFailure: false });
    const ids = useRef(new Map<string, string>());
    const idFor = (key: string) => {
      const held = ids.current.get(key) ?? newId();
      ids.current.set(key, held);
      return held;
    };
    const [busy, setBusy] = useState<string | null>(null);
    const [problem, setProblem] = useState<{ readonly key: string; readonly text: string } | null>(
      null,
    );
    const [kept, setKept] = useState<ReturnType<typeof avalonBillsKeptAll> | null>(null);
    const online = () => avalonHostConnected(environmentId);

    // A keep is one request for the read it was tapped on; the same bill read anew is another.
    const requestKey = (view: AvalonBillRowView, tap: AvalonBillTap) =>
      tap === "keep"
        ? `keep:${view.row.sha256}:${view.keep?.expect ?? ""}`
        : `${tap}:${view.row.sha256}`;

    const send = (
      view: AvalonBillRowView,
      tap: AvalonBillTap,
    ): (() => Promise<AtomCommandResult<unknown, unknown>>) | null => {
      const sha256 = view.row.sha256;
      switch (tap) {
        case "keep": {
          const { keep } = view;
          if (keep === null) return null;
          return () =>
            keepEntered({
              environmentId,
              input: { orgId, sha256, clientRequestId: idFor(requestKey(view, tap)), ...keep },
            });
        }
        case "addAnyway":
          return () =>
            addAnyway({
              environmentId,
              input: { orgId, sha256, clientRequestId: idFor(requestKey(view, tap)) },
            });
        case "dismiss":
          return () => dismiss({ environmentId, input: { orgId, sha256 } });
        case "readAgain":
          return () => readAgain({ environmentId, input: { orgId, sha256 } });
      }
    };

    return {
      allowed,
      busy,
      problem,
      kept,
      act: async (view: AvalonBillRowView, tap: AvalonBillTap) => {
        const request = send(view, tap);
        if (busy !== null || request === null) return;
        setBusy(`${tap}:${view.key}`);
        setProblem(null);
        const outcome = await avalonListSend({ online, send: request });
        setBusy(null);
        if (outcome.ok) {
          ids.current.delete(requestKey(view, tap));
          refresh();
        } else {
          setProblem({ key: view.key, text: outcome.problem });
          // Refused when the bill moved on under the row: what it is now is drawn beside why.
          if (tap === "keep") refresh();
        }
      },
      /** Every bill reading again can change, asked for together, each as its own Read again. */
      readUnreadAgain: async (views: ReadonlyArray<AvalonBillRowView>) => {
        if (busy !== null || views.length === 0) return;
        setBusy("again");
        setProblem(null);
        const outcomes = await Promise.all(
          views.map((view) =>
            avalonListSend({
              online,
              send: () => readAgain({ environmentId, input: { orgId, sha256: view.row.sha256 } }),
            }),
          ),
        );
        setBusy(null);
        const [failed] = outcomes.flatMap((outcome) => (outcome.ok ? [] : [outcome.problem]));
        if (failed !== undefined) setProblem({ key: "all", text: failed });
        refresh();
      },
      keepAll: async () => {
        if (busy !== null) return;
        setBusy("all");
        setProblem(null);
        const key = `keepRead:${batchId}`;
        const outcome = await avalonListSend({
          online,
          send: () =>
            keepRead({
              environmentId,
              input: { orgId, batchId, clientRequestId: idFor(key) },
            }),
        });
        setBusy(null);
        if (outcome.ok) {
          ids.current.delete(key);
          setKept(avalonBillsKeptAll(outcome.value));
          refresh();
        } else {
          setProblem({ key: "all", text: outcome.problem });
        }
      },
    };
  }

  /**
   * Fix and keep: a bill not read cleanly kept with the person's own figures. Every list of bills
   * reads again after, as after an add, since the editor may be a screen of its own.
   */
  function useAvalonBillFix(target: AvalonScreenTarget) {
    const { environmentId, orgId } = target;
    const keepEntered = useAtomCommand(avalonClient.billsKeepEntered, { reportFailure: false });
    const [requestId] = useState(newId);
    const sending = useRef(false);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    return {
      busy,
      problem,
      save: async (sha256: AvalonBillSha256, entered: AvalonBillRead) => {
        // A second tap before the first draws busy would save, and close the form, twice.
        if (sending.current) return false;
        sending.current = true;
        setBusy(true);
        setProblem(null);
        const outcome = await avalonListSend({
          online: () => avalonHostConnected(environmentId),
          send: () =>
            keepEntered({
              environmentId,
              input: { orgId, sha256, clientRequestId: requestId, entered },
            }),
        });
        sending.current = false;
        setBusy(false);
        if (!outcome.ok) {
          setProblem(outcome.problem);
          return false;
        }
        registry.update(avalonClient.billsAdded({ environmentId, input: { orgId } }), (n) => n + 1);
        return true;
      },
    };
  }

  /**
   * Keep from the card in chat: exactly the set the card holds (`expect`), one request per tap.
   * A transport retry of the same snapshot reuses its id. Once the host says the set changed,
   * Keep waits for the card's next drawing; the card itself says what was kept.
   */
  function useAvalonBillCardKeep(environmentId: EnvironmentId, card: AvalonBillBatchCardView) {
    const allowed = useAtomValue(avalonClient.billsKeepRead.permissionAtom(environmentId));
    const keepRead = useAtomCommand(avalonClient.billsKeepRead, { reportFailure: false });
    const ids = useRef(new Map<string, string>());
    const sending = useRef(false);
    const [busy, setBusy] = useState(false);
    const [said, setSaid] = useState<{
      readonly revision: string;
      readonly stale: boolean;
      readonly text: string;
    } | null>(null);
    const expect = card.keepable;
    // A word about an earlier drawing of the card is no longer true of this one.
    const shown = said !== null && said.revision === expect?.revision ? said : null;
    return {
      allowed,
      busy,
      stale: shown?.stale === true,
      problem: shown?.text ?? null,
      keep: async () => {
        if (expect === null || sending.current || shown?.stale === true) return;
        sending.current = true;
        setBusy(true);
        setSaid(null);
        const snapshot = `${card.batchId}:${expect.count}:${expect.revision}`;
        const clientRequestId = ids.current.get(snapshot) ?? newId();
        ids.current.set(snapshot, clientRequestId);
        const outcome = await avalonBillCardKeep({
          online: () => avalonHostConnected(environmentId),
          send: () =>
            keepRead({
              environmentId,
              input: { orgId: card.orgId, batchId: card.batchId, clientRequestId, expect },
            }),
        });
        sending.current = false;
        setBusy(false);
        if (outcome._tag !== "failed") ids.current.delete(snapshot);
        if (outcome._tag !== "kept")
          setSaid({
            revision: expect.revision,
            stale: outcome._tag === "stale",
            text: outcome.text,
          });
      },
    };
  }

  const noLeads: ReturnType<typeof avalonClient.leads> = Atom.make(AsyncResult.initial());

  /** The agent bills are added with, or why there is none to name. No company reads nothing. */
  function useAvalonBillReader(target: AvalonScreenTarget | null) {
    const leads =
      target === null
        ? noLeads
        : avalonClient.leads({
            environmentId: target.environmentId,
            input: { orgId: target.orgId },
          });
    const state = avalonBillReaderState(useAtomValue(leads));
    return { state, refresh: () => registry.refresh(leads) };
  }

  /** Who may scan bills: anyone offered Money's Add › Scan bills, with an agent to read them. */
  function useAvalonCanScanBills(target: AvalonScreenTarget | null) {
    const { state } = useAvalonBillReader(target);
    const canAdd = useAtomValue(
      avalonClient.billsAdd.permissionAtom(target?.environmentId ?? null),
    );
    return canAdd && state._tag === "ready";
  }

  return {
    useAvalonBillBatches,
    useAvalonBillBatchesList,
    useAvalonBillBatch,
    useAvalonBillActions,
    useAvalonBillFix,
    useAvalonBillCardKeep,
    useAvalonBillReader,
    useAvalonCanScanBills,
  };
}
