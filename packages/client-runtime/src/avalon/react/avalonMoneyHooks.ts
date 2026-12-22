// oxlint-disable effecttsgo/global-date -- React hooks read the clock and pace list reads outside an Effect runtime.
import { useAtomValue } from "@effect/atom-react";
import { avalonInvoiceChatRecordId } from "@t3tools/contracts";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import type {
  AvalonBankSendersResult,
  AvalonBillSendersResult,
  AvalonCompanyProfile,
  AvalonListDefineInput,
  AvalonListDefinition,
  AvalonListId,
  AvalonListTotals,
  AvalonListsResult,
  AvalonMessageRef,
  AvalonMoney,
  AvalonMoneySummary,
  AvalonRecord,
  AvalonRecordKey,
  AvalonRecordState,
  AvalonWorkFile,
  AvalonWorkListInput,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { mSource, type M } from "gt-i18n";
import { useEffect, useRef, useState } from "react";

import type { AvalonBillSenderAction } from "../avalonBillSenders.ts";
import { avalonAccessMeAtom } from "../avalonAccess.ts";
import type { AvalonClient } from "../avalonClient.ts";
import { avalonRatesOf, type AvalonRates } from "../avalonCurrency.ts";
import {
  avalonCalendarHeld,
  avalonCalendarState,
  type AvalonCalendarHeld,
} from "../avalonCalendar.ts";
import { avalonReadDates, type AvalonDatesRead, type AvalonDatesWindow } from "../avalonDates.ts";
import { AVALON_INVOICES, avalonIssueNotice, avalonReceiptNotice } from "../avalonInvoices.ts";
import {
  AVALON_LIST_DEFAULT_FILTER,
  AVALON_LISTS,
  avalonAmountConfirmed,
  avalonListQuery,
  avalonListSameFilter,
  avalonListSend,
  type AvalonAmountAsk,
  type AvalonListContext,
  type AvalonListFilter,
  type AvalonRowPayable,
} from "../avalonLists.ts";
import { AVALON_LIST_NEW } from "../avalonListNew.ts";
import {
  avalonListBeside,
  avalonListBesideFor,
  type AvalonListBeside,
} from "../avalonMoneyLists.ts";
import type { AvalonMoneyUse, AvalonScreenTarget } from "../avalonScreenReads.ts";
import { avalonWorkAgent, type AvalonWorkPlace } from "../avalonWorkHome.ts";
import { avalonWorkReadState, type AvalonWorkReadState } from "../avalonWorkForms.ts";
import { avalonFinancialYearStart, avalonSubscriptionsView } from "../avalonSubscriptions.ts";
import {
  createAvalonListEntries,
  avalonPagedListInitial,
  type AvalonPagedListState,
} from "../avalonWorkList.ts";
import {
  createAvalonWorkEpochAtom,
  avalonNoWorkEpochAtom,
  avalonWorkChangeEpoch,
  avalonWorkChangeSeq,
  type AvalonWorkChange,
} from "../avalonWorkStream.ts";
import type { AvalonHookApp, AvalonUseMoneyLive, AvalonUseOpenChat } from "./avalonHookApp.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";

const ALL_ENTRIES = { ...AVALON_LIST_DEFAULT_FILTER, show: "all" as const };

/** The app's own hooks and atoms Money's hooks read through. */
export interface AvalonMoneyUses {
  readonly useNowMinuteMs: () => number;
  readonly useAvalonOpenChat: AvalonUseOpenChat;
  readonly useAvalonMoneyLive: AvalonUseMoneyLive;
  readonly avalonWorkLiveAtom: (target: AvalonScreenTarget) => ReturnType<AvalonClient["workLive"]>;
  readonly avalonWorkChoicesAtom: (
    target: AvalonScreenTarget,
  ) => ReturnType<AvalonClient["workChoices"]>;
}

/** What a list reads from Work's directory: the names it shows. */
export interface AvalonMoneyDirectory {
  readonly names: AvalonListContext["names"];
}

const noListsAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonListsResult, unknown>> = Atom.make(
  AsyncResult.initial(),
);

const noMoneyAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonMoneySummary, unknown>> = Atom.make(
  AsyncResult.initial(),
);

const noCompanyAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonCompanyProfile, unknown>> = Atom.make(
  AsyncResult.initial(),
);

const noBankSendersAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonBankSendersResult, unknown>> =
  Atom.make(AsyncResult.initial());

const noBillSendersAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonBillSendersResult, unknown>> =
  Atom.make(AsyncResult.initial());

const schedule = (run: () => void, ms: number) =>
  scheduleAvalonBounded({ delayMs: ms, maxRuns: 1 }, () => {
    run();
  });

export type AvalonDatesState =
  | { readonly _tag: "loading" }
  | Exclude<AvalonDatesRead, { readonly _tag: "ready" }>
  | (Extract<AvalonDatesRead, { readonly _tag: "ready" }> & { readonly refreshing: boolean });

export type AvalonWorkFilesState =
  | { readonly _tag: "loading" }
  | { readonly _tag: "failed" }
  | { readonly _tag: "ready"; readonly files: ReadonlyArray<AvalonWorkFile> };

export interface AvalonPreviewFile {
  readonly name: string;
  readonly mimeType: string;
  readonly base64: string;
}

/** Every list there is, as one app's `useAvalonLists` answers it. */
export interface AvalonListsHandle {
  readonly state: AvalonWorkReadState<AvalonListsResult>;
  readonly refresh: () => void;
}

export const avalonListsOf = (handle: AvalonListsHandle): ReadonlyArray<AvalonListDefinition> =>
  handle.state._tag === "ready" ? handle.state.value.lists : [];

/** Money's lists, entries, dates, documents and the company's money settings, on one app's client. */
export function makeAvalonMoneyHooks<R, ER>(app: AvalonHookApp<R, ER>, uses: AvalonMoneyUses) {
  const {
    avalonClient,
    avalonReads,
    registry,
    runtime,
    useAtomCommand,
    avalonHostConnected,
    newId,
  } = app;
  const {
    useNowMinuteMs,
    useAvalonOpenChat,
    useAvalonMoneyLive,
    avalonWorkLiveAtom,
    avalonWorkChoicesAtom,
  } = uses;
  const avalonWorkEpochAtom = createAvalonWorkEpochAtom(avalonWorkLiveAtom);
  /**
   * Keep or decline money an agent suggested, with the same Keep and Not needed a suggested task
   * has. The host refuses anyone below a co-owner; `allowed` hides the taps where it would.
   */
  function useAvalonKeepSuggestion(target: AvalonScreenTarget, onChanged: () => void) {
    const { environmentId, orgId } = target;
    const allowed = useAtomValue(avalonClient.workConfirm.permissionAtom(environmentId));
    const confirm = useAtomCommand(avalonClient.workConfirm, { reportFailure: false });
    const decline = useAtomCommand(avalonClient.workDecline, { reportFailure: false });
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<{ key: AvalonRecordKey; text: string } | null>(null);
    const act = async (
      row: { readonly key: AvalonRecordKey; readonly rev: number },
      keep: boolean,
    ) => {
      setBusy(true);
      setProblem(null);
      const input = { orgId, key: row.key, rev: row.rev };
      const sent = await avalonListSend({
        online: () => avalonHostConnected(environmentId),
        send: () => (keep ? confirm : decline)({ environmentId, input }),
      });
      setBusy(false);
      if (sent.ok) onChanged();
      else setProblem({ key: row.key, text: sent.problem });
    };
    return { allowed, busy, problem, act };
  }

  /** Every list there is, as its definition. `enabled` is off for a viewer the host would refuse. */
  function useAvalonLists(
    target: AvalonScreenTarget,
    options: {
      readonly enabled: boolean;
      readonly archived?: boolean;
      /** Money's own screen: from Money's stream where the host streams it. */
      readonly money?: boolean;
    },
  ) {
    const archived = options.archived === true;
    const streamed = useAvalonMoneyLive(target, "lists");
    const live = options.money === true && !archived ? streamed : null;
    const read = avalonReads.chosen(live, avalonReads.lists(target, archived), options.enabled);
    const result = useAtomValue(read.atom ?? noListsAtom);
    // A live stream stays waiting while open, so only a plain read says it is reading again.
    return {
      state: avalonWorkReadState(result),
      refresh: read.refresh,
      waiting: !live && result.waiting,
    };
  }

  /** The Money summary, kept current by Work's changes (`avalonWorkRefreshOn`). */
  function useAvalonMoneySummary(
    target: AvalonScreenTarget,
    options: {
      readonly enabled: boolean;
      readonly use?: AvalonMoneyUse;
      /** A client's page: the host answers what this viewer may see owed by that client. */
      readonly party?: AvalonRecordKey;
    },
  ) {
    const use = options.use ?? "line";
    const streamed = useAvalonMoneyLive(target, "summary", use === "line");
    const live = use === "rows" || use === "allClients" ? null : streamed;
    const read = avalonReads.chosen(
      live,
      avalonReads.money(target, use, options.party),
      options.enabled,
    );
    const result = useAtomValue(read.atom ?? noMoneyAtom);
    return {
      state: avalonWorkReadState(result),
      refresh: read.refresh,
      waiting: !live && result.waiting,
    };
  }

  const noChoicesAtom: ReturnType<typeof avalonWorkChoicesAtom> = Atom.make(AsyncResult.initial());

  /** What every list row and entry needs to read its values: names, clients and projects, now. */
  function useAvalonListContext(
    target: AvalonScreenTarget,
    directory: AvalonMoneyDirectory,
    enabled = true,
  ): AvalonListContext {
    const now = new Date(useNowMinuteMs());
    const held = Option.getOrNull(
      AsyncResult.value(useAtomValue(enabled ? avalonWorkChoicesAtom(target) : noChoicesAtom)),
    );
    const me = useAtomValue(avalonAccessMeAtom(runtime, target.environmentId));
    return {
      names: directory.names,
      // A link field stores the record's id, which the pickers' rows carry beside the name.
      refs: new Map(
        [...(held?.clients ?? []), ...(held?.projects ?? [])].map((row) => [
          row.recordId,
          { key: row.key, title: row.name },
        ]),
      ),
      now,
      ...(me?.financialYearStartMonth === undefined
        ? {}
        : { yearStartMonth: me.financialYearStartMonth }),
    };
  }

  /** One list's entries a page at a time, with the host's exact totals for the whole filter. */
  function useAvalonListEntries(
    { environmentId, orgId }: AvalonScreenTarget,
    list: AvalonListId,
    initial: AvalonListFilter,
    change: AvalonWorkChange | null,
    /** What Money's phone lists ask for beside each page: counts per tab, clients, bank matches. */
    extras: Pick<
      AvalonWorkListInput,
      "stateCounts" | "partyTotals" | "matches" | "newestFirst"
    > = {},
  ) {
    const liveEpoch = useAtomValue(
      typeof change === "number"
        ? avalonWorkEpochAtom({ environmentId, orgId })
        : avalonNoWorkEpochAtom,
    );
    const seq = change === null ? null : avalonWorkChangeSeq(change);
    const epoch = change === null ? null : (avalonWorkChangeEpoch(change) ?? liveEpoch);
    const [state, setState] = useState<AvalonPagedListState<AvalonListFilter, AvalonRecord>>(() =>
      avalonPagedListInitial(initial),
    );
    const [totals, setTotals] = useState<{
      readonly filter: AvalonListFilter;
      readonly totals: AvalonListTotals;
    } | null>(null);
    const [beside, setBeside] = useState<AvalonListBeside | null>(null);
    const [entries] = useState(() =>
      createAvalonListEntries<AvalonListFilter>({
        initial,
        sameFilter: avalonListSameFilter,
        query: (filter) => ({ ...avalonListQuery(orgId, list, filter), ...extras }),
        onChange: setState,
        schedule,
        read: (input) =>
          runAvalonCommand(registry, avalonClient.workList, { environmentId, input }),
        // Only a page the list takes speaks for it: an older answer landing late changes nothing.
        took: (input, filter, value) => {
          if (value === null) {
            setTotals(null);
            setBeside(null);
            return;
          }
          // A first page's sums are the read's: none there means none, not the last read's.
          if (value.totals !== undefined) setTotals({ filter, totals: value.totals });
          else if (input.cursor === undefined) setTotals(null);
          setBeside((before) => avalonListBeside(before, filter, input, value));
        },
        rows: () =>
          registry
            .get(avalonWorkLiveAtom({ environmentId, orgId }))
            .pipe(AsyncResult.value, Option.getOrNull)?.rows ?? null,
      }),
    );
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the list's reads from the host when it shows, and abandons what is in flight when it leaves
    useEffect(() => {
      entries.start();
      return entries.dispose;
    }, [entries]);
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the list's reader the host's latest change number, so it reads again only when the rows are behind
    useEffect(() => {
      if (seq !== null) entries.changed(epoch === null ? seq : { seq, epoch });
    }, [entries, seq, epoch]);
    return {
      state,
      entries,
      // Totals read for other words or another status can't stand in for these.
      totals:
        totals !== null && avalonListSameFilter(totals.filter, state.filter) ? totals.totals : null,
      beside: avalonListBesideFor(beside, state.filter),
    };
  }

  /** The subscriptions list's entries, read the way Money reads them, live, with its view. */
  function useAvalonSubscriptions(
    target: AvalonScreenTarget,
    def: AvalonListDefinition,
    directory: AvalonMoneyDirectory,
    change: AvalonWorkChange | null,
    rates: AvalonRates | null,
  ) {
    const context = useAvalonListContext(target, directory);
    const { state, entries } = useAvalonListEntries(target, def.list, ALL_ENTRIES, change);
    const view = avalonSubscriptionsView(
      def,
      state.records,
      context,
      rates,
      avalonFinancialYearStart(context.now, context.yearStartMonth),
    );
    return { state, entries, view };
  }
  /** Everything dated in a window, across lists, read again when the window or Work changes. */
  function useAvalonDates(
    { environmentId, orgId }: AvalonScreenTarget,
    window: AvalonDatesWindow | null,
    openOnly: boolean,
    change: AvalonWorkChange | null,
  ) {
    const liveEpoch = useAtomValue(
      typeof change === "number"
        ? avalonWorkEpochAtom({ environmentId, orgId })
        : avalonNoWorkEpochAtom,
    );
    const seq = change === null ? null : avalonWorkChangeSeq(change);
    const epoch = change === null ? null : (avalonWorkChangeEpoch(change) ?? liveEpoch);
    const [held, setHeld] = useState<{
      readonly request: string;
      readonly read: AvalonDatesRead;
    } | null>(null);
    const [attempt, setAttempt] = useState(0);
    const request = `${environmentId}:${orgId}:${window?.from}:${window?.to}:${openOnly}:${epoch}:${seq}:${attempt}`;
    const from = window?.from ?? null;
    const to = window?.to ?? null;
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the window's dates from the host, again when the window, the filter or Work changes
    useEffect(() => {
      if (from === null || to === null) return;
      let current = true;
      void avalonReadDates(
        (input) => runAvalonCommand(registry, avalonClient.workDates, { environmentId, input }),
        {
          orgId,
          from,
          to,
          ...(openOnly ? { open: true } : {}),
        },
      ).then((result) => {
        if (!current) return;
        setHeld((before) =>
          result._tag === "failed" && before?.read._tag === "ready"
            ? { ...before, request }
            : { request, read: result },
        );
      });
      return () => {
        current = false;
      };
    }, [environmentId, orgId, from, to, openOnly, request]);
    const state: AvalonDatesState =
      held === null || (held.read._tag !== "ready" && held.request !== request)
        ? { _tag: "loading" }
        : held.read._tag === "refused"
          ? // Money's dates are for people who see Money; the calendars beside them are everyone's.
            { _tag: "ready", rows: [], more: false, refreshing: false }
          : held.read._tag !== "ready"
            ? held.read
            : { ...held.read, refreshing: held.request !== request };
    return { state, retry: () => setAttempt((count) => count + 1) };
  }

  /**
   * The viewer's calendar events in a window, apart from Dates so Work's changes never read every
   * calendar again. `on` is this device's switch, null until known; off or unknown, nothing is asked.
   */
  function useAvalonCalendar(
    { environmentId, orgId }: AvalonScreenTarget,
    window: AvalonDatesWindow | null,
    on: boolean | null,
  ) {
    const [held, setHeld] = useState<AvalonCalendarHeld | null>(null);
    const [retried, setRetried] = useState({ window: "", count: 0 });
    const scope = `${environmentId}:${orgId}`;
    const from = on === true ? (window?.from ?? null) : null;
    const to = on === true ? (window?.to ?? null) : null;
    const asked = `${scope}:${from}:${to}`;
    // Try again skips the host's short-lived copy for this window only.
    const fresh = retried.window === asked;
    const request = from === null ? null : `${asked}:${fresh ? retried.count : 0}`;
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the window's events from the host's calendars, again when the window changes or Try again is pressed
    useEffect(() => {
      if (from === null || to === null || request === null) return;
      let current = true;
      void runAvalonCommand(registry, avalonClient.myCalendar, {
        environmentId,
        input: { orgId, from, to, ...(fresh ? { fresh: true } : {}) },
      }).then((result) => {
        if (current) setHeld(avalonCalendarHeld(scope, request, result));
      });
      return () => {
        current = false;
      };
    }, [environmentId, orgId, from, to, fresh, scope, request]);
    return {
      state: avalonCalendarState({ on, held, scope, request }),
      retry: () => setRetried((before) => ({ window: asked, count: before.count + 1 })),
    };
  }

  /** The owner's taps on an entry: its status, dates, repeat and payments. */
  function useAvalonEntryChanges(
    { environmentId, orgId }: AvalonScreenTarget,
    key: AvalonRecordKey,
  ) {
    const update = useAtomCommand(avalonClient.workUpdate, { reportFailure: false });
    const pay = useAtomCommand(avalonClient.workPaymentRecord, { reportFailure: false });
    const takeBack = useAtomCommand(avalonClient.workPaymentVoid, { reportFailure: false });
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const [asked, setAsked] = useState<AvalonAmountAsk | null>(null);
    const run = async <A>(
      send: () => Promise<AsyncResult.AsyncResult<A, unknown>>,
      about?: string,
    ) => {
      setBusy(true);
      setProblem(null);
      const outcome = await avalonReads.sendEntryChange(
        { environmentId, orgId },
        key,
        () => avalonHostConnected(environmentId),
        send as Parameters<typeof avalonListSend<A>>[0]["send"],
      );
      setBusy(false);
      if (!outcome.ok && outcome.slip !== undefined && about !== undefined)
        setAsked({ line: outcome.slip, about });
      return outcome;
    };
    const shown = async <A>(
      send: () => Promise<AsyncResult.AsyncResult<A, unknown>>,
      about?: string,
    ) => {
      const outcome = await run(send, about);
      if (!outcome.ok && outcome.slip === undefined) setProblem(outcome.problem);
      return outcome.ok;
    };
    type Patch = Omit<Parameters<typeof update>[0]["input"], "orgId" | "key" | "rev">;
    /** With the amount as typed, a form that asks once about an amount far above its list. */
    const send = (rev: number, patch: Patch, about: string | undefined) =>
      update({
        environmentId,
        input: {
          orgId,
          key,
          rev,
          ...patch,
          ...(about === undefined ? {} : avalonAmountConfirmed(asked, about)),
        },
      });
    return {
      busy,
      problem,
      /** The amount question standing, for the form to show while the amount is `about`. */
      ask: asked,
      dismiss: () => setProblem(null),
      update: (rev: number, patch: Patch, about?: string) =>
        shown(() => send(rev, patch, about), about),
      /** For a box that shows its own problem beside what was typed: the reason, or null once saved. */
      edit: async (rev: number, patch: Patch, about?: string) => {
        const outcome = await run(() => send(rev, patch, about), about);
        return outcome.ok ? null : outcome.problem;
      },
      /** `moved`: refused because what is owed is no longer the `owed` sent. */
      pay: async (
        input: Omit<Parameters<typeof pay>[0]["input"], "orgId" | "key">,
        resolve: M = mSource,
      ) => {
        const outcome = await run(() => pay({ environmentId, input: { orgId, key, ...input } }));
        const moved = !outcome.ok && outcome.changed;
        if (!outcome.ok) setProblem(moved ? resolve(AVALON_LISTS.entry.payMoved) : outcome.problem);
        return { ok: outcome.ok, moved };
      },
      takeBack: (paymentId: string) =>
        shown(() => takeBack({ environmentId, input: { orgId, key, paymentId } })),
    };
  }

  /**
   * What a payment form sends as still owed: what it opened with, so a payment that lands while
   * it is open is refused once and said. After that, what it shows now.
   */
  function useAvalonPaymentOwed(left: AvalonMoney | null) {
    const [opened, setOpened] = useState(left);
    const [told, setTold] = useState(false);
    if (opened === null && left !== null) setOpened(left);
    return { owed: (told ? left : opened) ?? undefined, tell: () => setTold(true) };
  }

  function useAvalonInlinePay(
    { environmentId, orgId }: AvalonScreenTarget,
    options?: { readonly onChanged?: () => void },
  ) {
    const canUpdate = useAtomValue(avalonClient.workUpdate.permissionAtom(environmentId));
    const update = useAtomCommand(avalonClient.workUpdate, { reportFailure: false });
    const [busyKey, setBusyKey] = useState<AvalonRecordKey | null>(null);
    const busyRef = useRef(false);
    const seqRef = useRef(0);
    const [notice, setNotice] = useState<{
      readonly id: number;
      readonly kind: "saved" | "failed";
      readonly text: string;
      readonly undo: (() => void) | null;
    } | null>(null);
    const canMark = (payable: AvalonRowPayable | null) => payable !== null && canUpdate;
    const undoState = async (
      key: AvalonRecordKey,
      title: string,
      rev: number,
      from: AvalonRecordState,
    ) => {
      if (busyRef.current) return;
      busyRef.current = true;
      setBusyKey(key);
      const outcome = await avalonReads.sendEntryChange(
        { environmentId, orgId },
        key,
        () => avalonHostConnected(environmentId),
        () => update({ environmentId, input: { orgId, key, rev, state: from } }),
      );
      busyRef.current = false;
      setBusyKey(null);
      options?.onChanged?.();
      setNotice({
        id: ++seqRef.current,
        kind: outcome.ok ? "saved" : "failed",
        text: outcome.ok ? AVALON_LISTS.entry.paymentUndone(title) : outcome.problem,
        undo: null,
      });
    };
    const markPaid = async (row: {
      readonly key: AvalonRecordKey;
      readonly title: string;
      readonly payable: AvalonRowPayable | null;
    }) => {
      const { payable } = row;
      if (payable === null || !canMark(payable) || busyRef.current) return;
      busyRef.current = true;
      setBusyKey(row.key);
      const outcome = await avalonReads.sendEntryChange(
        { environmentId, orgId },
        row.key,
        () => avalonHostConnected(environmentId),
        () =>
          update({
            environmentId,
            input: { orgId, key: row.key, rev: payable.rev, state: "done" },
          }),
      );
      busyRef.current = false;
      setBusyKey(null);
      options?.onChanged?.();
      if (!outcome.ok) {
        setNotice({ id: ++seqRef.current, kind: "failed", text: outcome.problem, undo: null });
        return;
      }
      const nextRev = outcome.value.rev;
      setNotice({
        id: ++seqRef.current,
        kind: "saved",
        text: AVALON_LISTS.entry.markedPaid(row.title),
        undo: () => void undoState(row.key, row.title, nextRev, payable.from),
      });
    };
    return {
      canMark,
      busyKey,
      notice: notice === null ? null : { ...notice, undo: busyKey === null ? notice.undo : null },
      markPaid,
      dismiss: () => setNotice(null),
    };
  }

  /** The newest files in the owner's chats whose names match `text`, read as it is typed. */
  function useAvalonWorkFiles({ environmentId, orgId }: AvalonScreenTarget, text: string) {
    const [held, setHeld] = useState<{
      readonly request: string;
      readonly files: ReadonlyArray<AvalonWorkFile> | null;
    } | null>(null);
    const [attempt, setAttempt] = useState(0);
    const words = text.trim();
    const request = `${environmentId}:${orgId}:${words}:${attempt}`;
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the matching files from the host, a moment after typing stops
    useEffect(() => {
      let current = true;
      const cancel = schedule(
        () =>
          void runAvalonCommand(registry, avalonClient.workFiles, {
            environmentId,
            input: { orgId, limit: 50, ...(words === "" ? {} : { text: words }) },
          }).then((result) => {
            if (current)
              setHeld({
                request,
                files: AsyncResult.isSuccess(result) ? result.value.files : null,
              });
          }),
        words === "" ? 0 : 250,
      );
      return () => {
        current = false;
        cancel();
      };
    }, [environmentId, orgId, words, request]);
    const state: AvalonWorkFilesState =
      held === null || held.request !== request
        ? { _tag: "loading" }
        : held.files === null
          ? { _tag: "failed" }
          : { _tag: "ready", files: held.files };
    return { state, retry: () => setAttempt((count) => count + 1) };
  }

  /** The owner's changes to a list itself: its names, its fields, and putting it away. */
  function useAvalonListChanges(target: AvalonScreenTarget) {
    const { environmentId } = target;
    const update = useAtomCommand(avalonClient.workListUpdate, { reportFailure: false });
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    return {
      busy,
      problem,
      dismiss: () => setProblem(null),
      setProblem,
      send: async (input: Parameters<typeof update>[0]["input"]) => {
        setBusy(true);
        setProblem(null);
        const outcome = await avalonListSend({
          online: () => avalonHostConnected(environmentId),
          send: () => update({ environmentId, input }),
        });
        setBusy(false);
        avalonReads.refreshLists(target);
        if (!outcome.ok) setProblem(outcome.problem);
        return outcome.ok;
      },
    };
  }

  /**
   * New list, for the owner level: `allowed` hides the button where the host would refuse. The
   * made list comes back so the screen can open it; a refusal is the host's own sentence.
   */
  function useAvalonListNew(target: AvalonScreenTarget) {
    const { environmentId } = target;
    const allowed = useAtomValue(avalonClient.workListDefine.permissionAtom(environmentId));
    const define = useAtomCommand(avalonClient.workListDefine, { reportFailure: false });
    return {
      allowed,
      create: async (input: AvalonListDefineInput, resolve: M = mSource) => {
        const outcome = await avalonListSend({
          online: () => avalonHostConnected(environmentId),
          send: () => define({ environmentId, input }),
        });
        avalonReads.refreshLists(target);
        return outcome.ok
          ? { ok: true as const, list: outcome.value }
          : { ok: false as const, problem: outcome.problem || resolve(AVALON_LIST_NEW.failed) };
      },
    };
  }

  /** Opens the chat with the agent a place hands over to, with a message ready to send. */
  function useAvalonAskAgent(
    { environmentId, orgId }: AvalonScreenTarget,
    place: AvalonWorkPlace | null = "money",
  ) {
    const openChat = useAvalonOpenChat();
    const canRestore = useAtomValue(avalonClient.leadRestore.permissionAtom(environmentId));
    const result = useAtomValue(avalonReads.askLeads({ environmentId, orgId }, canRestore));
    const agent = avalonWorkAgent(Option.getOrNull(AsyncResult.value(result))?.leads ?? [], place);
    if (agent === null) return null;
    return {
      name: agent.name,
      ask: (message: string | AvalonMessageRef) =>
        openChat(environmentId, orgId, agent.ownerChatId, message),
    };
  }

  /** The company's legal and bank details. `enabled` is off where the host would refuse. */
  function useAvalonCompanyProfile(target: AvalonScreenTarget, enabled: boolean) {
    const atom = avalonClient.companyProfile({
      environmentId: target.environmentId,
      input: { orgId: target.orgId },
    });
    const state = avalonWorkReadState(useAtomValue(enabled ? atom : noCompanyAtom));
    return { state, refresh: () => registry.refresh(atom) };
  }

  /** Bank alert addresses for the company. `enabled` is off where the host would refuse. */
  function useAvalonBankSenders({ environmentId, orgId }: AvalonScreenTarget, enabled: boolean) {
    const atom = avalonClient.bankSenders({ environmentId, input: { orgId } });
    const state = avalonWorkReadState(useAtomValue(enabled ? atom : noBankSendersAtom));
    const add = useAtomCommand(avalonClient.bankSendersAdd, { reportFailure: false });
    const remove = useAtomCommand(avalonClient.bankSendersRemove, { reportFailure: false });
    const approve = useAtomCommand(avalonClient.bankSendersApprove, { reportFailure: false });
    const decline = useAtomCommand(avalonClient.bankSendersDecline, { reportFailure: false });
    const online = () => avalonHostConnected(environmentId);
    return {
      state,
      refresh: () => registry.refresh(atom),
      add: (input: Parameters<typeof add>[0]["input"]) =>
        avalonListSend({ online, send: () => add({ environmentId, input }) }),
      remove: (address: string) =>
        avalonListSend({
          online,
          send: () => remove({ environmentId, input: { orgId, address } }),
        }),
      approve: (address: string, accounts: readonly [string, ...Array<string>]) =>
        avalonListSend({
          online,
          send: () => approve({ environmentId, input: { orgId, address, accounts } }),
        }),
      decline: (address: string) =>
        avalonListSend({
          online,
          send: () => decline({ environmentId, input: { orgId, address } }),
        }),
    };
  }

  /** Billing senders for the company. `enabled` is off where the host would refuse. */
  function useAvalonBillSenders({ environmentId, orgId }: AvalonScreenTarget, enabled: boolean) {
    const atom = avalonClient.billSenders({ environmentId, input: { orgId } });
    const state = avalonWorkReadState(useAtomValue(enabled ? atom : noBillSendersAtom));
    const commands = {
      approve: useAtomCommand(avalonClient.billSendersApprove, { reportFailure: false }),
      decline: useAtomCommand(avalonClient.billSendersDecline, { reportFailure: false }),
      remove: useAtomCommand(avalonClient.billSendersRemove, { reportFailure: false }),
      add: useAtomCommand(avalonClient.billSendersAdd, { reportFailure: false }),
    };
    const change = (action: AvalonBillSenderAction | "add", address: string) => {
      const command = commands[action === "addBack" ? "add" : action];
      return avalonListSend({
        online: () => avalonHostConnected(environmentId),
        send: () => command({ environmentId, input: { orgId, address } }),
      });
    };
    return { state, change, refresh: () => registry.refresh(atom) };
  }

  /** The owner's home currency and rates, for the estimates beside foreign amounts. Null for a teammate. */
  function useAvalonRates(target: AvalonScreenTarget, enabled = true) {
    // A teammate never asks: the host would refuse, and no figure reaches them anyway.
    const allowed = useAtomValue(avalonClient.companyRead.permissionAtom(target.environmentId));
    const profile = useAvalonCompanyProfile(target, enabled && allowed);
    return profile.state._tag === "ready" ? avalonRatesOf(profile.state.value) : null;
  }

  /** The company's home currency, which a form starts amounts in: every member reads it, rates or not. */
  function useAvalonHomeCurrency(target: AvalonScreenTarget) {
    return useAtomValue(avalonAccessMeAtom(runtime, target.environmentId))?.homeCurrency;
  }

  /** Whether the company was made new and its country is not chosen: no money is recorded until it is. */
  function useAvalonCountryNeeded(target: Pick<AvalonScreenTarget, "environmentId">) {
    return useAtomValue(avalonAccessMeAtom(runtime, target.environmentId))?.countryNeeded === true;
  }

  /** The company's country, which decides whether forms ask for India's tax fields. */
  function useAvalonCompanyCountry(target: AvalonScreenTarget) {
    return useAtomValue(avalonAccessMeAtom(runtime, target.environmentId))?.country;
  }

  const noReceiptsAtom: ReturnType<typeof avalonClient.receipts> = Atom.make(AsyncResult.initial());
  const noRecipesAtom: ReturnType<typeof avalonClient.recipes> = Atom.make(AsyncResult.initial());

  /** Money's receipts, newest first, kept current by Work's changes. */
  function useAvalonReceipts(target: AvalonScreenTarget, options: { readonly enabled: boolean }) {
    const read = avalonReads.chosen(
      useAvalonMoneyLive(target, "receipts"),
      avalonClient.receipts({
        environmentId: target.environmentId,
        input: { orgId: target.orgId },
      }),
      options.enabled,
    );
    const state = avalonWorkReadState(useAtomValue(read.atom ?? noReceiptsAtom));
    return { state, refresh: read.refresh };
  }

  /** The company's document templates; `enabled` is off where the host would refuse. */
  function useAvalonRecipes(target: AvalonScreenTarget, enabled: boolean) {
    const atom = avalonClient.recipes({
      environmentId: target.environmentId,
      input: { orgId: target.orgId },
    });
    const state = avalonWorkReadState(useAtomValue(enabled ? atom : noRecipesAtom));
    return { state, refresh: () => registry.refresh(atom) };
  }

  /**
   * The owner's taps on invoices and receipts: issue, void and undo it, make a receipt, set an
   * advance against an invoice, and make an entry's document, previewed first. Each says what it did.
   */
  function useAvalonMoneyActions({ environmentId, orgId }: AvalonScreenTarget) {
    const issue = useAtomCommand(avalonClient.workIssue, { reportFailure: false });
    const voidIt = useAtomCommand(avalonClient.workVoid, { reportFailure: false });
    const unvoid = useAtomCommand(avalonClient.workUnvoid, { reportFailure: false });
    const receipt = useAtomCommand(avalonClient.makeReceipt, { reportFailure: false });
    const undoCredit = useAtomCommand(avalonClient.undoCreditPayment, { reportFailure: false });
    const unapply = useAtomCommand(avalonClient.unapplyCredit, { reportFailure: false });
    const draftNote = useAtomCommand(avalonClient.draftCreditNote, { reportFailure: false });
    const render = useAtomCommand(avalonClient.docRender, { reportFailure: false });
    const readNext = useAtomCommand(avalonClient.workNextNumber, { reportFailure: false });
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    /** The document the last action filed, for its notice to open. */
    const [filed, setFiled] = useState<AvalonRecordKey | null>(null);
    const run = async <A>(
      send: () => Promise<AsyncResult.AsyncResult<A, unknown>>,
      key: AvalonRecordKey | undefined,
      said: (value: A) => string | null,
    ): Promise<A | null> => {
      setBusy(true);
      setProblem(null);
      setNotice(null);
      setFiled(null);
      const outcome = await avalonReads.sendEntryChange(
        { environmentId, orgId },
        key,
        () => avalonHostConnected(environmentId),
        send as Parameters<typeof avalonListSend<A>>[0]["send"],
      );
      registry.refresh(avalonClient.receipts({ environmentId, input: { orgId } }));
      setBusy(false);
      if (!outcome.ok) {
        setProblem(outcome.problem);
        return null;
      }
      setNotice(said(outcome.value));
      return outcome.value;
    };
    return {
      busy,
      problem,
      notice,
      filed,
      dismiss: () => {
        setProblem(null);
        setNotice(null);
        setFiled(null);
      },
      discussInvoice: async (key: AvalonRecordKey, openChat: ReturnType<AvalonUseOpenChat>) => {
        if (busy) return;
        setBusy(true);
        setProblem(null);
        const result = await avalonListSend({
          online: () => avalonHostConnected(environmentId),
          send: () =>
            runAvalonCommand(registry, avalonClient.workDiscuss, {
              environmentId,
              input: { orgId, key, invoice: true },
            }),
        });
        setBusy(false);
        if (!result.ok) return setProblem(result.problem);
        const opened = result.value;
        if (
          opened._tag !== "chat" ||
          opened.chat.kind !== "team_group" ||
          opened.chat.orgId !== orgId ||
          avalonInvoiceChatRecordId(opened.chat.teamId) === null
        )
          return setProblem("This host couldn't open a separate invoice discussion.");
        // Only a new breakout gets context. Reopening leaves even its own draft untouched.
        openChat(environmentId, orgId, opened.chat.chatId, opened.created ? `${key} ` : undefined);
      },
      issue: (key: AvalonRecordKey) =>
        run(() => issue({ environmentId, input: { orgId, key } }), key, avalonIssueNotice),
      void: (key: AvalonRecordKey) =>
        run(
          () => voidIt({ environmentId, input: { orgId, key } }),
          key,
          () => null,
        ),
      unvoid: (key: AvalonRecordKey) =>
        run(
          () => unvoid({ environmentId, input: { orgId, key } }),
          key,
          () => null,
        ),
      /** The number Issue would give now; null when it can't be read. Changes nothing. */
      nextNumber: async (key: AvalonRecordKey) => {
        const read = await avalonListSend({
          online: () => avalonHostConnected(environmentId),
          send: () => readNext({ environmentId, input: { orgId, key } }),
        });
        return read.ok ? read.value.number : null;
      },
      makeReceipt: (
        key: AvalonRecordKey | undefined,
        input: Omit<Parameters<typeof receipt>[0]["input"], "orgId" | "clientRequestId">,
        clientRequestId: string,
      ) =>
        run(
          () => receipt({ environmentId, input: { orgId, ...input, clientRequestId } }),
          key,
          avalonReceiptNotice,
        ),
      undoCreditPayment: (invoiceKey: AvalonRecordKey, bankKey: AvalonRecordKey) =>
        run(
          () => undoCredit({ environmentId, input: { orgId, key: bankKey } }),
          invoiceKey,
          () => null,
        ),
      unapplyCredit: (invoiceKey: AvalonRecordKey, receiptKey: AvalonRecordKey) =>
        run(
          () => unapply({ environmentId, input: { orgId, key: receiptKey } }),
          invoiceKey,
          () => null,
        ),
      draftCreditNote: async (
        invoiceKey: AvalonRecordKey,
        input: {
          readonly amount: AvalonMoney;
          readonly reason: string;
          readonly originKey: string;
        },
      ) => {
        const made = await run(
          () => draftNote({ environmentId, input: { orgId, invoice: invoiceKey, ...input } }),
          invoiceKey,
          () => null,
        );
        if (made !== null) avalonReads.refreshLists({ environmentId, orgId });
        return made;
      },
      /** The document as it would be made, never filed; null when it couldn't be made. */
      preview: async (
        recipe: string,
        entry: AvalonRecordKey | undefined,
        inputs?: Readonly<Record<string, unknown>>,
      ) => {
        const made = await run(
          () =>
            render({
              environmentId,
              input: {
                orgId,
                recipe,
                ...(entry === undefined ? {} : { entry }),
                ...(inputs === undefined ? {} : { inputs }),
                preview: true,
                clientRequestId: newId(),
              },
            }),
          undefined,
          () => null,
        );
        return made?.preview ?? null;
      },
      file: (
        recipe: string,
        entry: AvalonRecordKey,
        clientRequestId: string,
        inputs?: Readonly<Record<string, unknown>>,
      ) =>
        run(
          () =>
            render({
              environmentId,
              input: {
                orgId,
                recipe,
                entry,
                ...(inputs === undefined ? {} : { inputs }),
                clientRequestId,
              },
            }),
          entry,
          (made) => {
            setFiled(made.documents[0]?.key ?? null);
            return AVALON_INVOICES.filed(made.documents);
          },
        ),
    };
  }

  return {
    useAvalonKeepSuggestion,
    useAvalonLists,
    useAvalonMoneySummary,
    useAvalonListContext,
    useAvalonListEntries,
    useAvalonSubscriptions,
    useAvalonDates,
    useAvalonCalendar,
    useAvalonEntryChanges,
    useAvalonPaymentOwed,
    useAvalonInlinePay,
    useAvalonWorkFiles,
    useAvalonListChanges,
    useAvalonListNew,
    useAvalonAskAgent,
    useAvalonCompanyProfile,
    useAvalonBankSenders,
    useAvalonBillSenders,
    useAvalonRates,
    useAvalonHomeCurrency,
    useAvalonCountryNeeded,
    useAvalonCompanyCountry,
    useAvalonReceipts,
    useAvalonRecipes,
    useAvalonMoneyActions,
  };
}
