// @effect-diagnostics globalDate:off globalTimers:off - React hooks read the clock and pace list reads outside an Effect runtime.
import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  KinBankSendersResult,
  KinBillSendersResult,
  KinCompanyProfile,
  KinDateRow,
  KinListDefineInput,
  KinListDefinition,
  KinListId,
  KinListTotals,
  KinListsResult,
  KinMoney,
  KinMoneySummary,
  KinRecord,
  KinRecordKey,
  KinWorkFile,
  KinWorkFilesResult,
  KinWorkListInput,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { mFallback, type M } from "gt-i18n";
import { useEffect, useState } from "react";

import type { KinBillSenderAction } from "../kinBillSenders.ts";
import { kinAccessMeAtom } from "../kinAccess.ts";
import type { KinClient } from "../kinClient.ts";
import { kinRatesOf, type KinRates } from "../kinCurrency.ts";
import { kinCalendarHeld, kinCalendarState, type KinCalendarHeld } from "../kinCalendar.ts";
import type { KinDatesRead, KinDatesWindow } from "../kinDates.ts";
import { KIN_INVOICES, kinIssueNotice, kinReceiptNotice } from "../kinInvoices.ts";
import {
  KIN_LIST_DEFAULT_FILTER,
  kinAmountConfirmed,
  kinListQuery,
  kinListSameFilter,
  kinListSend,
  type KinAmountAsk,
  type KinListContext,
  type KinListFilter,
} from "../kinLists.ts";
import { KIN_LIST_NEW } from "../kinListNew.ts";
import { kinListBeside, kinListBesideFor, type KinListBeside } from "../kinMoneyLists.ts";
import type { KinMoneyUse, KinScreenTarget } from "../kinScreenReads.ts";
import { kinWorkAgent, type KinWorkPlace } from "../kinWorkHome.ts";
import { kinWorkReadState, type KinWorkReadState } from "../kinWorkForms.ts";
import { kinFinancialYearStart, kinSubscriptionsView } from "../kinSubscriptions.ts";
import {
  createKinListEntries,
  createKinListKeeper,
  kinPagedListInitial,
  type KinPagedListState,
} from "../kinWorkList.ts";
import { kinSessionEnds } from "../kinSessionEnd.ts";
import type { KinHookApp, KinUseMoneyLive, KinUseOpenChat } from "./kinHookApp.ts";
import { runKinCommand } from "../kinRunCommand.ts";
import { useKinSessionEpoch, useKinViewer } from "./kinWorkHooks.ts";

const ALL_ENTRIES = { ...KIN_LIST_DEFAULT_FILTER, show: "all" as const };

/** The app's own hooks and atoms Money's hooks read through. */
export interface KinMoneyUses {
  readonly useNowMinuteMs: () => number;
  readonly useKinOpenChat: KinUseOpenChat;
  readonly useKinMoneyLive: KinUseMoneyLive;
  readonly kinWorkLiveAtom: (target: KinScreenTarget) => ReturnType<KinClient["workLive"]>;
  readonly kinWorkChoicesAtom: (target: KinScreenTarget) => ReturnType<KinClient["workChoices"]>;
}

/** What a list reads from Work's directory: the names it shows. */
export interface KinMoneyDirectory {
  readonly names: KinListContext["names"];
}

const noListsAtom: Atom.Atom<AsyncResult.AsyncResult<KinListsResult, unknown>> = Atom.make(
  AsyncResult.initial(),
);

const noMoneyAtom: Atom.Atom<AsyncResult.AsyncResult<KinMoneySummary, unknown>> = Atom.make(
  AsyncResult.initial(),
);

const noCompanyAtom: Atom.Atom<AsyncResult.AsyncResult<KinCompanyProfile, unknown>> = Atom.make(
  AsyncResult.initial(),
);

const noBankSendersAtom: Atom.Atom<AsyncResult.AsyncResult<KinBankSendersResult, unknown>> =
  Atom.make(AsyncResult.initial());

const noBillSendersAtom: Atom.Atom<AsyncResult.AsyncResult<KinBillSendersResult, unknown>> =
  Atom.make(AsyncResult.initial());

const noDatesAtom: Atom.Atom<
  AsyncResult.AsyncResult<
    { readonly rows: ReadonlyArray<KinDateRow>; readonly more: boolean },
    unknown
  >
> = Atom.make(AsyncResult.initial());

const noWorkFilesAtom: Atom.Atom<AsyncResult.AsyncResult<KinWorkFilesResult, unknown>> = Atom.make(
  AsyncResult.initial(),
);

let nextAnonymousViewerKey = 0;

/**
 * Session- and KinScopes-scoped query key: a resolved viewer+reach token is shared across remounts
 * within the same session epoch; null gets an isolated per-mount key. Any destructive session end
 * (`SessionEvictor`) or KinScopes reach change advances the key immediately.
 */
function useKinViewerQueryKey<R, ER>(
  runtime: KinHookApp<R, ER>["runtime"],
  environmentId: EnvironmentId,
): string {
  const epoch = useKinSessionEpoch(environmentId);
  const viewer = useKinViewer(runtime, environmentId);
  const [anonKey] = useState(() => `null:${++nextAnonymousViewerKey}`);
  return viewer === null ? `epoch:${epoch}:${anonKey}` : `epoch:${epoch}:person:${viewer}`;
}

type KinListTotalsHeld = {
  readonly filter: KinListFilter;
  readonly totals: KinListTotals;
};

type KinListEntriesSnapshot = {
  readonly state: KinPagedListState<KinListFilter, KinRecord>;
  readonly totals: KinListTotalsHeld | null;
  readonly beside: KinListBeside | null;
};

type KinListEntriesController = ReturnType<typeof createKinListEntries<KinListFilter>> & {
  readonly getSnapshot: () => KinListEntriesSnapshot;
};

const MAX_TRACKED_DATES_SEQ = 64;

const schedule = (run: () => void, ms: number) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

export type KinDatesState =
  | { readonly _tag: "loading" }
  | Exclude<KinDatesRead, { readonly _tag: "ready" }>
  | (Extract<KinDatesRead, { readonly _tag: "ready" }> & { readonly refreshing: boolean });

export type KinWorkFilesState =
  | { readonly _tag: "loading" }
  | { readonly _tag: "failed" }
  | { readonly _tag: "ready"; readonly files: ReadonlyArray<KinWorkFile> };

export interface KinPreviewFile {
  readonly name: string;
  readonly mimeType: string;
  readonly base64: string;
}

/** Every list there is, as one app's `useKinLists` answers it. */
export interface KinListsHandle {
  readonly state: KinWorkReadState<KinListsResult>;
  readonly refresh: () => void;
}

export const kinListsOf = (handle: KinListsHandle): ReadonlyArray<KinListDefinition> =>
  handle.state._tag === "ready" ? handle.state.value.lists : [];

/** Money's lists, entries, dates, documents and the company's money settings, on one app's client. */
export function makeKinMoneyHooks<R, ER>(app: KinHookApp<R, ER>, uses: KinMoneyUses) {
  const { kinClient, kinReads, registry, runtime, useAtomCommand, kinHostConnected, newId } = app;
  const { useNowMinuteMs, useKinOpenChat, useKinMoneyLive, kinWorkLiveAtom, kinWorkChoicesAtom } =
    uses;
  const listEntriesKeeper = createKinListKeeper<KinListEntriesController, KinListEntriesSnapshot>(
    Date.now,
    { name: "money-list-entries" },
  );
  const lastDatesSeq = new Map<string, number>();
  const clearDatesSeqFor = (environmentId: EnvironmentId) => {
    const prefix = `${environmentId}:`;
    for (const key of lastDatesSeq.keys()) {
      if (key.startsWith(prefix)) lastDatesSeq.delete(key);
    }
  };
  kinSessionEnds.onEnd(({ orgId, reason }) => {
    if (reason !== "session_lapsed") clearDatesSeqFor(orgId);
  });
  kinSessionEnds.register({
    name: "money-dates-seq",
    evict: ({ orgId, reason }) => {
      if (reason !== "session_lapsed") clearDatesSeqFor(orgId);
    },
  });
  /**
   * Keep or decline money an agent suggested, with the same Keep and Not needed a suggested task
   * has. The host refuses anyone below a co-owner; `allowed` hides the taps where it would.
   */
  function useKinKeepSuggestion(target: KinScreenTarget, onChanged: () => void) {
    const { environmentId, orgId } = target;
    const allowed = useAtomValue(kinClient.workConfirm.permissionAtom(environmentId));
    const confirm = useAtomCommand(kinClient.workConfirm, { reportFailure: false });
    const decline = useAtomCommand(kinClient.workDecline, { reportFailure: false });
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<{ key: KinRecordKey; text: string } | null>(null);
    const act = async (
      row: { readonly key: KinRecordKey; readonly rev: number },
      keep: boolean,
    ) => {
      setBusy(true);
      setProblem(null);
      const input = { orgId, key: row.key, rev: row.rev };
      const sent = await kinListSend({
        online: () => kinHostConnected(environmentId),
        send: () => (keep ? confirm : decline)({ environmentId, input }),
      });
      setBusy(false);
      if (sent.ok) onChanged();
      else setProblem({ key: row.key, text: sent.problem });
    };
    return { allowed, busy, problem, act };
  }

  /** Every list there is, as its definition. `enabled` is off for a viewer the host would refuse. */
  function useKinLists(
    target: KinScreenTarget,
    options: {
      readonly enabled: boolean;
      readonly archived?: boolean;
      /** Money's own screen: from Money's stream where the host streams it. */
      readonly money?: boolean;
    },
  ) {
    const archived = options.archived === true;
    const streamed = useKinMoneyLive(target, "lists");
    const read = kinReads.chosen(
      options.money === true && !archived ? streamed : null,
      kinReads.lists(target, archived),
      options.enabled,
    );
    const state = kinWorkReadState(useAtomValue(read.atom ?? noListsAtom));
    return { state, refresh: read.refresh };
  }

  /** The Money summary, kept current by Work's changes (`kinWorkRefreshOn`). */
  function useKinMoneySummary(
    target: KinScreenTarget,
    options: {
      readonly enabled: boolean;
      readonly use?: KinMoneyUse;
      /** A client's page: the host answers what this viewer may see owed by that client. */
      readonly party?: KinRecordKey;
    },
  ) {
    const use = options.use ?? "line";
    const streamed = useKinMoneyLive(target, "summary");
    const read = kinReads.chosen(
      use === "rows" || use === "allClients" ? null : streamed,
      kinReads.money(target, use, options.party),
      options.enabled,
    );
    const state = kinWorkReadState(useAtomValue(read.atom ?? noMoneyAtom));
    return { state, refresh: read.refresh };
  }

  const noChoicesAtom: ReturnType<typeof kinWorkChoicesAtom> = Atom.make(AsyncResult.initial());

  /** What every list row and entry needs to read its values: names, clients and projects, now. */
  function useKinListContext(
    target: KinScreenTarget,
    directory: KinMoneyDirectory,
    enabled = true,
  ): KinListContext {
    const now = new Date(useNowMinuteMs());
    const held = Option.getOrNull(
      AsyncResult.value(useAtomValue(enabled ? kinWorkChoicesAtom(target) : noChoicesAtom)),
    );
    const me = useAtomValue(kinAccessMeAtom(runtime, target.environmentId));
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
  function useKinListEntries(
    { environmentId, orgId }: KinScreenTarget,
    list: KinListId,
    initial: KinListFilter,
    seq: number | null,
    /** What Money's phone lists ask for beside each page: counts per tab, clients, bank matches. */
    extras: Pick<KinWorkListInput, "stateCounts" | "partyTotals" | "matches" | "newestFirst"> = {},
  ) {
    const viewer = useKinViewer(runtime, environmentId);
    const key = JSON.stringify([
      environmentId,
      orgId,
      list,
      initial,
      extras.stateCounts === true,
      extras.partyTotals === true,
      extras.matches === true,
      extras.newestFirst === true,
    ]);
    const make = (onChange: (next: KinListEntriesSnapshot) => void): KinListEntriesController => {
      let totals: KinListTotalsHeld | null = null;
      let beside: KinListBeside | null = null;
      const controller = createKinListEntries<KinListFilter>({
        initial,
        sameFilter: kinListSameFilter,
        query: (filter) => ({ ...kinListQuery(orgId, list, filter), ...extras }),
        onChange: (state) => onChange({ state, totals, beside }),
        schedule,
        read: (input) => runKinCommand(registry, kinClient.workList, { environmentId, input }),
        // Only a page the list takes speaks for it: an older answer landing late changes nothing.
        took: (input, filter, value) => {
          if (value === null) {
            totals = null;
            beside = null;
            return;
          }
          // A first page's sums are the read's: none there means none, not the last read's.
          if (value.totals !== undefined) totals = { filter, totals: value.totals };
          else if (input.cursor === undefined) totals = null;
          beside = kinListBeside(beside, filter, input, value);
        },
        rows: () =>
          registry
            .get(kinWorkLiveAtom({ environmentId, orgId }))
            .pipe(AsyncResult.value, Option.getOrNull)?.rows ?? null,
      });
      return {
        ...controller,
        getSnapshot: () => ({ state: controller.getState(), totals, beside }),
      };
    };
    const [slot, setSlot] = useState(() => {
      const kept = listEntriesKeeper.take(key, make, viewer, environmentId);
      return { kept, resumed: listEntriesKeeper.wasKept(kept) };
    });
    const [snapshot, setSnapshot] = useState<KinListEntriesSnapshot>(() =>
      slot.resumed
        ? slot.kept.list.getSnapshot()
        : { state: kinPagedListInitial(initial), totals: null, beside: null },
    );
    useKinSessionEpoch(environmentId);
    const kept = slot.kept;
    const resumed = slot.resumed;
    const entries = kept.list;
    if (kept.evicted || (kept.viewer !== null && viewer !== kept.viewer)) {
      listEntriesKeeper.evictKey(kept.key);
      const fresh = listEntriesKeeper.take(key, make, viewer, environmentId);
      const freshResumed = listEntriesKeeper.wasKept(fresh);
      setSnapshot(
        freshResumed
          ? fresh.list.getSnapshot()
          : { state: kinPagedListInitial(initial), totals: null, beside: null },
      );
      setSlot({ kept: fresh, resumed: freshResumed });
    } else if (kept.viewer === null && viewer !== null) {
      const adopted = listEntriesKeeper.adopt(kept, viewer);
      if (adopted.entry !== kept) {
        setSnapshot(adopted.entry.list.getSnapshot());
        setSlot({ kept: adopted.entry, resumed: adopted.resumed });
      }
    }
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the list's reads from the host when it shows (or catches a kept one up), and abandons what is in flight when it leaves
    useEffect(() => {
      listEntriesKeeper.show(kept, setSnapshot);
      if (resumed) listEntriesKeeper.resume(kept);
      else entries.start();
      return () => listEntriesKeeper.hide(kept);
    }, [kept, entries, resumed]);
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the list's reader the host's latest change number, so it reads again only when the rows are behind
    useEffect(() => {
      if (seq !== null) entries.changed(seq);
    }, [entries, seq]);
    return {
      state: snapshot.state,
      entries,
      // Totals read for other words or another status can't stand in for these.
      totals:
        snapshot.totals !== null && kinListSameFilter(snapshot.totals.filter, snapshot.state.filter)
          ? snapshot.totals.totals
          : null,
      beside: kinListBesideFor(snapshot.beside, snapshot.state.filter),
    };
  }

  /** The subscriptions list's entries, read the way Money reads them, live, with its view. */
  function useKinSubscriptions(
    target: KinScreenTarget,
    def: KinListDefinition,
    directory: KinMoneyDirectory,
    seq: number | null,
    rates: KinRates | null,
  ) {
    const context = useKinListContext(target, directory);
    const { state, entries } = useKinListEntries(target, def.list, ALL_ENTRIES, seq);
    const view = kinSubscriptionsView(
      def,
      state.records,
      context,
      rates,
      kinFinancialYearStart(context.now, context.yearStartMonth),
    );
    return { state, entries, view };
  }
  /** Everything dated in a window, across lists, read again when the window or Work changes. */
  function useKinDates(
    { environmentId, orgId }: KinScreenTarget,
    window: KinDatesWindow | null,
    openOnly: boolean,
    seq: number | null,
  ) {
    const viewerKey = useKinViewerQueryKey(runtime, environmentId);
    const scope = `${environmentId}:${orgId}:${viewerKey}`;
    const from = window?.from ?? null;
    const to = window?.to ?? null;
    const datesKey =
      from === null || to === null ? null : `${scope}:${from}:${to}:${openOnly ? "1" : "0"}`;
    const datesAtom =
      from === null || to === null
        ? null
        : kinClient.workDatesQuery({
            environmentId,
            input: {
              orgId,
              from,
              to,
              ...(openOnly ? { open: true } : {}),
              viewer: viewerKey,
            },
          });
    const result = useAtomValue(datesAtom ?? noDatesAtom);
    const [lastReady, setLastReady] = useState<{
      readonly scope: string;
      readonly rows: ReadonlyArray<KinDateRow>;
      readonly more: boolean;
    } | null>(null);
    if (
      AsyncResult.isSuccess(result) &&
      (lastReady?.scope !== scope ||
        lastReady.rows !== result.value.rows ||
        lastReady.more !== result.value.more)
    ) {
      setLastReady({ scope, rows: result.value.rows, more: result.value.more });
    } else if (
      AsyncResult.isFailure(result) &&
      kinWorkReadState(result)._tag === "refused" &&
      lastReady !== null
    ) {
      setLastReady(null);
    }
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes cached dates when the host's Work change number advances
    useEffect(() => {
      if (seq === null || datesKey === null || datesAtom === null) return;
      const prev = lastDatesSeq.get(datesKey);
      if (prev === undefined) {
        lastDatesSeq.set(datesKey, seq);
        if (lastDatesSeq.size > MAX_TRACKED_DATES_SEQ) {
          const oldest = lastDatesSeq.keys().next().value;
          if (oldest !== undefined) lastDatesSeq.delete(oldest);
        }
        return;
      }
      if (prev !== seq) {
        lastDatesSeq.set(datesKey, seq);
        registry.refresh(datesAtom);
      }
    }, [seq, datesKey, datesAtom]);
    let state: KinDatesState;
    if (datesAtom === null) {
      state = { _tag: "loading" };
    } else if (AsyncResult.isSuccess(result)) {
      state = {
        _tag: "ready",
        rows: result.value.rows,
        more: result.value.more,
        refreshing: result.waiting,
      };
    } else if (AsyncResult.isFailure(result)) {
      if (kinWorkReadState(result)._tag === "refused") {
        state = { _tag: "refused" };
      } else if (Option.isSome(result.previousSuccess)) {
        state = {
          _tag: "ready",
          rows: result.previousSuccess.value.value.rows,
          more: result.previousSuccess.value.value.more,
          refreshing: result.waiting,
        };
      } else {
        state = { _tag: "failed" };
      }
    } else if (lastReady !== null && lastReady.scope === scope) {
      state = {
        _tag: "ready",
        rows: lastReady.rows,
        more: lastReady.more,
        refreshing: true,
      };
    } else {
      state = { _tag: "loading" };
    }
    return {
      state,
      retry: () => {
        if (datesAtom !== null) registry.refresh(datesAtom);
      },
    };
  }

  /**
   * The viewer's calendar events in a window, apart from Dates so Work's changes never read every
   * calendar again. `on` is this device's switch, null until known; off or unknown, nothing is asked.
   * Calendar data is read live from the host and never kept in a client cache.
   */
  function useKinCalendar(
    { environmentId, orgId }: KinScreenTarget,
    window: KinDatesWindow | null,
    on: boolean | null,
  ) {
    const [held, setHeld] = useState<KinCalendarHeld | null>(null);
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
      void runKinCommand(registry, kinClient.myCalendar, {
        environmentId,
        input: { orgId, from, to, ...(fresh ? { fresh: true } : {}) },
      }).then((result) => {
        if (current) setHeld(kinCalendarHeld(scope, request, result));
      });
      return () => {
        current = false;
      };
    }, [environmentId, orgId, from, to, fresh, scope, request]);
    return {
      state: kinCalendarState({ on, held, scope, request }),
      retry: () => setRetried((before) => ({ window: asked, count: before.count + 1 })),
    };
  }

  /** The owner's taps on an entry: its status, dates, repeat and payments. */
  function useKinEntryChanges({ environmentId, orgId }: KinScreenTarget, key: KinRecordKey) {
    const update = useAtomCommand(kinClient.workUpdate, { reportFailure: false });
    const pay = useAtomCommand(kinClient.workPaymentRecord, { reportFailure: false });
    const takeBack = useAtomCommand(kinClient.workPaymentVoid, { reportFailure: false });
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const [asked, setAsked] = useState<KinAmountAsk | null>(null);
    const run = async <A>(
      send: () => Promise<AsyncResult.AsyncResult<A, unknown>>,
      about?: string,
    ) => {
      setBusy(true);
      setProblem(null);
      const outcome = await kinReads.sendEntryChange(
        { environmentId, orgId },
        key,
        () => kinHostConnected(environmentId),
        send as Parameters<typeof kinListSend<A>>[0]["send"],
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
          ...(about === undefined ? {} : kinAmountConfirmed(asked, about)),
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
      pay: (input: Omit<Parameters<typeof pay>[0]["input"], "orgId" | "key">) =>
        shown(() => pay({ environmentId, input: { orgId, key, ...input } })),
      takeBack: (paymentId: string) =>
        shown(() => takeBack({ environmentId, input: { orgId, key, paymentId } })),
    };
  }

  /** The newest files in the owner's chats whose names match `text`, read as it is typed. */
  function useKinWorkFiles({ environmentId, orgId }: KinScreenTarget, text: string) {
    const viewerKey = useKinViewerQueryKey(runtime, environmentId);
    const words = text.trim();
    const [debouncedWords, setDebouncedWords] = useState(words);
    if (words === "" && debouncedWords !== "") {
      setDebouncedWords("");
    }
    const pending = words !== "" && words !== debouncedWords;
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounces non-empty file search input by 250ms before querying the host
    useEffect(() => {
      if (words === "" || words === debouncedWords) return;
      return schedule(() => setDebouncedWords(words), 250);
    }, [words, debouncedWords]);
    const filesAtom = pending
      ? null
      : kinClient.workFilesQuery({
          environmentId,
          input: {
            orgId,
            limit: 50,
            ...(words === "" ? {} : { text: words }),
            viewer: viewerKey,
          },
        });
    const result = useAtomValue(filesAtom ?? noWorkFilesAtom);
    let state: KinWorkFilesState;
    if (pending || AsyncResult.isInitial(result)) {
      state = { _tag: "loading" };
    } else if (AsyncResult.isSuccess(result)) {
      state = { _tag: "ready", files: result.value.files };
    } else if (result.waiting && Option.isSome(result.previousSuccess)) {
      state = { _tag: "ready", files: result.previousSuccess.value.value.files };
    } else {
      state = { _tag: "failed" };
    }
    return {
      state,
      retry: () => {
        if (filesAtom !== null) registry.refresh(filesAtom);
      },
    };
  }

  /** The owner's changes to a list itself: its names, its fields, and putting it away. */
  function useKinListChanges(target: KinScreenTarget) {
    const { environmentId } = target;
    const update = useAtomCommand(kinClient.workListUpdate, { reportFailure: false });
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
        const outcome = await kinListSend({
          online: () => kinHostConnected(environmentId),
          send: () => update({ environmentId, input }),
        });
        setBusy(false);
        kinReads.refreshLists(target);
        if (!outcome.ok) setProblem(outcome.problem);
        return outcome.ok;
      },
    };
  }

  /**
   * New list, for the owner level: `allowed` hides the button where the host would refuse. The
   * made list comes back so the screen can open it; a refusal is the host's own sentence.
   */
  function useKinListNew(target: KinScreenTarget) {
    const { environmentId } = target;
    const allowed = useAtomValue(kinClient.workListDefine.permissionAtom(environmentId));
    const define = useAtomCommand(kinClient.workListDefine, { reportFailure: false });
    return {
      allowed,
      create: async (input: KinListDefineInput, resolve: M = mFallback) => {
        const outcome = await kinListSend({
          online: () => kinHostConnected(environmentId),
          send: () => define({ environmentId, input }),
        });
        kinReads.refreshLists(target);
        return outcome.ok
          ? { ok: true as const, list: outcome.value }
          : { ok: false as const, problem: outcome.problem || resolve(KIN_LIST_NEW.failed) };
      },
    };
  }

  /** Opens the chat with the agent a place hands over to, with a message ready to send. */
  function useKinAskAgent(
    { environmentId, orgId }: KinScreenTarget,
    place: KinWorkPlace | null = "money",
  ) {
    const openChat = useKinOpenChat();
    const canRestore = useAtomValue(kinClient.leadRestore.permissionAtom(environmentId));
    const result = useAtomValue(kinReads.askLeads({ environmentId, orgId }, canRestore));
    const agent = kinWorkAgent(Option.getOrNull(AsyncResult.value(result))?.leads ?? [], place);
    if (agent === null) return null;
    return {
      name: agent.name,
      ask: (message: string) => openChat(environmentId, orgId, agent.ownerChatId, message),
    };
  }

  /** The company's legal and bank details. `enabled` is off where the host would refuse. */
  function useKinCompanyProfile(target: KinScreenTarget, enabled: boolean) {
    const atom = kinClient.companyProfile({
      environmentId: target.environmentId,
      input: { orgId: target.orgId },
    });
    const state = kinWorkReadState(useAtomValue(enabled ? atom : noCompanyAtom));
    return { state, refresh: () => registry.refresh(atom) };
  }

  /** Bank alert addresses for the company. `enabled` is off where the host would refuse. */
  function useKinBankSenders({ environmentId, orgId }: KinScreenTarget, enabled: boolean) {
    const atom = kinClient.bankSenders({ environmentId, input: { orgId } });
    const state = kinWorkReadState(useAtomValue(enabled ? atom : noBankSendersAtom));
    const add = useAtomCommand(kinClient.bankSendersAdd, { reportFailure: false });
    const remove = useAtomCommand(kinClient.bankSendersRemove, { reportFailure: false });
    const approve = useAtomCommand(kinClient.bankSendersApprove, { reportFailure: false });
    const decline = useAtomCommand(kinClient.bankSendersDecline, { reportFailure: false });
    const online = () => kinHostConnected(environmentId);
    return {
      state,
      refresh: () => registry.refresh(atom),
      add: (input: Parameters<typeof add>[0]["input"]) =>
        kinListSend({ online, send: () => add({ environmentId, input }) }),
      remove: (address: string) =>
        kinListSend({ online, send: () => remove({ environmentId, input: { orgId, address } }) }),
      approve: (address: string, accounts: readonly [string, ...Array<string>]) =>
        kinListSend({
          online,
          send: () => approve({ environmentId, input: { orgId, address, accounts } }),
        }),
      decline: (address: string) =>
        kinListSend({ online, send: () => decline({ environmentId, input: { orgId, address } }) }),
    };
  }

  /** Billing senders for the company. `enabled` is off where the host would refuse. */
  function useKinBillSenders({ environmentId, orgId }: KinScreenTarget, enabled: boolean) {
    const atom = kinClient.billSenders({ environmentId, input: { orgId } });
    const state = kinWorkReadState(useAtomValue(enabled ? atom : noBillSendersAtom));
    const commands = {
      approve: useAtomCommand(kinClient.billSendersApprove, { reportFailure: false }),
      decline: useAtomCommand(kinClient.billSendersDecline, { reportFailure: false }),
      remove: useAtomCommand(kinClient.billSendersRemove, { reportFailure: false }),
      add: useAtomCommand(kinClient.billSendersAdd, { reportFailure: false }),
    };
    const change = (action: KinBillSenderAction | "add", address: string) => {
      const command = commands[action === "addBack" ? "add" : action];
      return kinListSend({
        online: () => kinHostConnected(environmentId),
        send: () => command({ environmentId, input: { orgId, address } }),
      });
    };
    return { state, change, refresh: () => registry.refresh(atom) };
  }

  /** The owner's home currency and rates, for the estimates beside foreign amounts. Null for a teammate. */
  function useKinRates(target: KinScreenTarget, enabled = true) {
    // A teammate never asks: the host would refuse, and no figure reaches them anyway.
    const allowed = useAtomValue(kinClient.companyRead.permissionAtom(target.environmentId));
    const profile = useKinCompanyProfile(target, enabled && allowed);
    return profile.state._tag === "ready" ? kinRatesOf(profile.state.value) : null;
  }

  /** The company's home currency, which a form starts amounts in: every member reads it, rates or not. */
  function useKinHomeCurrency(target: KinScreenTarget) {
    return useAtomValue(kinAccessMeAtom(runtime, target.environmentId))?.homeCurrency;
  }

  /** Whether the company was made new and its country is not chosen: no money is recorded until it is. */
  function useKinCountryNeeded(target: Pick<KinScreenTarget, "environmentId">) {
    return useAtomValue(kinAccessMeAtom(runtime, target.environmentId))?.countryNeeded === true;
  }

  /** The company's country, which decides whether forms ask for India's tax fields. */
  function useKinCompanyCountry(target: KinScreenTarget) {
    return useAtomValue(kinAccessMeAtom(runtime, target.environmentId))?.country;
  }

  const noReceiptsAtom: ReturnType<typeof kinClient.receipts> = Atom.make(AsyncResult.initial());
  const noRecipesAtom: ReturnType<typeof kinClient.recipes> = Atom.make(AsyncResult.initial());

  /** Money's receipts, newest first, kept current by Work's changes. */
  function useKinReceipts(target: KinScreenTarget, options: { readonly enabled: boolean }) {
    const read = kinReads.chosen(
      useKinMoneyLive(target, "receipts"),
      kinClient.receipts({ environmentId: target.environmentId, input: { orgId: target.orgId } }),
      options.enabled,
    );
    const state = kinWorkReadState(useAtomValue(read.atom ?? noReceiptsAtom));
    return { state, refresh: read.refresh };
  }

  /** The company's document templates; `enabled` is off where the host would refuse. */
  function useKinRecipes(target: KinScreenTarget, enabled: boolean) {
    const atom = kinClient.recipes({
      environmentId: target.environmentId,
      input: { orgId: target.orgId },
    });
    const state = kinWorkReadState(useAtomValue(enabled ? atom : noRecipesAtom));
    return { state, refresh: () => registry.refresh(atom) };
  }

  /**
   * The owner's taps on invoices and receipts: issue, void and undo it, make a receipt, set an
   * advance against an invoice, and make an entry's document, previewed first. Each says what it did.
   */
  function useKinMoneyActions({ environmentId, orgId }: KinScreenTarget) {
    const issue = useAtomCommand(kinClient.workIssue, { reportFailure: false });
    const voidIt = useAtomCommand(kinClient.workVoid, { reportFailure: false });
    const unvoid = useAtomCommand(kinClient.workUnvoid, { reportFailure: false });
    const receipt = useAtomCommand(kinClient.makeReceipt, { reportFailure: false });
    const undoCredit = useAtomCommand(kinClient.undoCreditPayment, { reportFailure: false });
    const unapply = useAtomCommand(kinClient.unapplyCredit, { reportFailure: false });
    const draftNote = useAtomCommand(kinClient.draftCreditNote, { reportFailure: false });
    const render = useAtomCommand(kinClient.docRender, { reportFailure: false });
    const readNext = useAtomCommand(kinClient.workNextNumber, { reportFailure: false });
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    /** The document the last action filed, for its notice to open. */
    const [filed, setFiled] = useState<KinRecordKey | null>(null);
    const run = async <A>(
      send: () => Promise<AsyncResult.AsyncResult<A, unknown>>,
      key: KinRecordKey | undefined,
      said: (value: A) => string | null,
    ): Promise<A | null> => {
      setBusy(true);
      setProblem(null);
      setNotice(null);
      setFiled(null);
      const outcome = await kinReads.sendEntryChange(
        { environmentId, orgId },
        key,
        () => kinHostConnected(environmentId),
        send as Parameters<typeof kinListSend<A>>[0]["send"],
      );
      registry.refresh(kinClient.receipts({ environmentId, input: { orgId } }));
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
      issue: (key: KinRecordKey) =>
        run(() => issue({ environmentId, input: { orgId, key } }), key, kinIssueNotice),
      void: (key: KinRecordKey) =>
        run(
          () => voidIt({ environmentId, input: { orgId, key } }),
          key,
          () => null,
        ),
      unvoid: (key: KinRecordKey) =>
        run(
          () => unvoid({ environmentId, input: { orgId, key } }),
          key,
          () => null,
        ),
      /** The number Issue would give now; null when it can't be read. Changes nothing. */
      nextNumber: async (key: KinRecordKey) => {
        const read = await kinListSend({
          online: () => kinHostConnected(environmentId),
          send: () => readNext({ environmentId, input: { orgId, key } }),
        });
        return read.ok ? read.value.number : null;
      },
      makeReceipt: (
        key: KinRecordKey | undefined,
        input: Omit<Parameters<typeof receipt>[0]["input"], "orgId" | "clientRequestId">,
        clientRequestId: string,
      ) =>
        run(
          () => receipt({ environmentId, input: { orgId, ...input, clientRequestId } }),
          key,
          kinReceiptNotice,
        ),
      undoCreditPayment: (invoiceKey: KinRecordKey, bankKey: KinRecordKey) =>
        run(
          () => undoCredit({ environmentId, input: { orgId, key: bankKey } }),
          invoiceKey,
          () => null,
        ),
      unapplyCredit: (invoiceKey: KinRecordKey, receiptKey: KinRecordKey) =>
        run(
          () => unapply({ environmentId, input: { orgId, key: receiptKey } }),
          invoiceKey,
          () => null,
        ),
      draftCreditNote: async (
        invoiceKey: KinRecordKey,
        input: {
          readonly amount: KinMoney;
          readonly reason: string;
          readonly originKey: string;
        },
      ) => {
        const made = await run(
          () => draftNote({ environmentId, input: { orgId, invoice: invoiceKey, ...input } }),
          invoiceKey,
          () => null,
        );
        if (made !== null) kinReads.refreshLists({ environmentId, orgId });
        return made;
      },
      /** The document as it would be made, never filed; null when it couldn't be made. */
      preview: async (
        recipe: string,
        entry: KinRecordKey | undefined,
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
        entry: KinRecordKey,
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
            return KIN_INVOICES.filed(made.documents);
          },
        ),
    };
  }

  return {
    useKinKeepSuggestion,
    useKinLists,
    useKinMoneySummary,
    useKinListContext,
    useKinListEntries,
    useKinSubscriptions,
    useKinDates,
    useKinCalendar,
    useKinEntryChanges,
    useKinWorkFiles,
    useKinListChanges,
    useKinListNew,
    useKinAskAgent,
    useKinCompanyProfile,
    useKinBankSenders,
    useKinBillSenders,
    useKinRates,
    useKinHomeCurrency,
    useKinCountryNeeded,
    useKinCompanyCountry,
    useKinReceipts,
    useKinRecipes,
    useKinMoneyActions,
  };
}
