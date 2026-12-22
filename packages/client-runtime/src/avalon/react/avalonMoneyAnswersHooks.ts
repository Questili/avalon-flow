import { useAtomValue } from "@effect/atom-react";
import type {
  AvalonAttachment,
  AvalonCash,
  AvalonEntryLines,
  AvalonMoneyBudgetSetInput,
  AvalonMoneyBudgets,
  AvalonNewExpenseInput,
  AvalonNewInvoiceInput,
  AvalonOutlook,
  AvalonPersonId,
  AvalonRecordKey,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { mSource, type M } from "gt-i18n";
import { useEffect, useRef, useState } from "react";

import {
  avalonAmountAsking,
  avalonAmountConfirmed,
  avalonListSend,
  type AvalonAmountAsk,
} from "../avalonLists.ts";
import { AVALON_OUTLOOK, AVALON_QUOTES, type AvalonPartnerSeen } from "../avalonMoneyAnswers.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { avalonWorkReadState } from "../avalonWorkForms.ts";
import type { AtomCommandResult } from "../../state/runtime.ts";
import type { AvalonHookApp, AvalonUseMoneyLive } from "./avalonHookApp.ts";

const none = <A>(): Atom.Atom<AsyncResult.AsyncResult<A, unknown>> =>
  Atom.make(AsyncResult.initial());
const noCash = none<AvalonCash>();
const noOutlook = none<AvalonOutlook>();
const noBudgets = none<AvalonMoneyBudgets>();

/** Cash, the outlook, budgets and invoices made from quotes, on one app's client. */
export function makeAvalonMoneyAnswersHooks<R, ER>(
  app: AvalonHookApp<R, ER>,
  uses: { readonly useAvalonMoneyLive: AvalonUseMoneyLive },
) {
  const { avalonClient, registry, useAtomCommand, avalonHostConnected } = app;
  const { useAvalonMoneyLive } = uses;
  const cashAtom = ({ environmentId, orgId }: AvalonScreenTarget) =>
    avalonClient.workCash({ environmentId, input: { orgId } });
  const outlookAtom = ({ environmentId, orgId }: AvalonScreenTarget) =>
    avalonClient.workOutlook({ environmentId, input: { orgId } });
  const budgetsAtom = ({ environmentId, orgId }: AvalonScreenTarget) =>
    avalonClient.workBudgets({ environmentId, input: { orgId } });

  /**
   * A Money answer: from Money's stream where the host streams it to this viewer, else read again
   * when its topic moves and whenever a money list changes.
   */
  function useAnswer<A>(
    read: Atom.Atom<AsyncResult.AsyncResult<A, unknown>>,
    live:
      | {
          readonly atom: Atom.Atom<AsyncResult.AsyncResult<A, unknown>>;
          readonly refresh: () => void;
        }
      | null
      | undefined,
    fallback: Atom.Atom<AsyncResult.AsyncResult<A, unknown>>,
    enabled: boolean,
  ) {
    const atom = live?.atom ?? read;
    const state = avalonWorkReadState(
      useAtomValue(enabled && live !== undefined ? atom : fallback),
    );
    return { state, refresh: live?.refresh ?? (() => registry.refresh(atom)) };
  }

  const useAvalonCash = (target: AvalonScreenTarget, enabled: boolean) =>
    useAnswer(cashAtom(target), useAvalonMoneyLive(target, "cash"), noCash, enabled);
  const useAvalonOutlook = (target: AvalonScreenTarget, enabled: boolean) =>
    useAnswer(outlookAtom(target), useAvalonMoneyLive(target, "outlook"), noOutlook, enabled);
  const useAvalonBudgets = (target: AvalonScreenTarget, enabled: boolean) =>
    useAnswer(budgetsAtom(target), useAvalonMoneyLive(target, "budgets"), noBudgets, enabled);

  /** The owner's set, change and removal of a budget; says why when the host refuses. */
  function useAvalonBudgetSet(target: AvalonScreenTarget) {
    const send = useAtomCommand(avalonClient.workSetBudget, { reportFailure: false });
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    return {
      busy,
      problem,
      dismiss: () => setProblem(null),
      set: async (input: AvalonMoneyBudgetSetInput) => {
        setBusy(true);
        setProblem(null);
        const outcome = await avalonListSend({
          online: () => avalonHostConnected(target.environmentId),
          send: () => send({ environmentId: target.environmentId, input }),
        });
        setBusy(false);
        registry.refresh(budgetsAtom(target));
        if (!outcome.ok) setProblem(outcome.problem);
        return outcome.ok;
      },
    };
  }

  /** The lines an entry's latest document was made with, for its Make invoice form. */
  function useAvalonEntryLines(target: AvalonScreenTarget) {
    const read = useAtomCommand(avalonClient.workEntryLines, { reportFailure: false });
    return async (key: AvalonRecordKey): Promise<AvalonEntryLines | null> => {
      const outcome = await avalonListSend({
        online: () => avalonHostConnected(target.environmentId),
        send: () =>
          read({ environmentId: target.environmentId, input: { orgId: target.orgId, key } }),
      });
      return outcome.ok ? outcome.value : null;
    };
  }

  /** "Create draft invoice" on a quote: the draft invoice from it, and what Avalon said. */
  function useAvalonInvoiceFromQuote(target: AvalonScreenTarget, resolve: M = mSource) {
    const send = useAtomCommand(avalonClient.workInvoiceFromQuote, { reportFailure: false });
    const [busy, setBusy] = useState(false);
    const [said, setSaid] = useState<{
      readonly problem: string | null;
      readonly notice: string | null;
      readonly invoice: AvalonRecordKey | null;
    }>({ problem: null, notice: null, invoice: null });
    return {
      busy,
      ...said,
      make: async (key: AvalonRecordKey, clientRequestId: string) => {
        setBusy(true);
        setSaid({ problem: null, notice: null, invoice: null });
        const outcome = await avalonListSend({
          online: () => avalonHostConnected(target.environmentId),
          send: () =>
            send({
              environmentId: target.environmentId,
              input: { orgId: target.orgId, key, clientRequestId },
            }),
        });
        setBusy(false);
        registry.refresh(outlookAtom(target));
        if (!outcome.ok) return setSaid({ problem: outcome.problem, notice: null, invoice: null });
        const { invoice, problems } = outcome.value;
        const made = resolve(AVALON_QUOTES.invoiceMade);
        setSaid({
          problem: null,
          notice:
            problems.length === 0
              ? made
              : `${made} ${AVALON_QUOTES.invoiceProblems} ${problems.join(" ")}`,
          invoice,
        });
      },
    };
  }

  /**
   * An invoice typed by hand: the draft and its document, or why nothing was saved. The form keeps
   * every word either way; a retry with the same request id finishes the same draft.
   */
  function useAvalonNewInvoice(target: AvalonScreenTarget) {
    const send = useAtomCommand(avalonClient.workNewInvoice, { reportFailure: false });
    const saving = useAsking(target);
    return {
      busy: saving.busy,
      problem: saving.problem,
      slip: saving.slip,
      /** `about` is the amount as the form holds it (`avalonInvoiceAmountAbout`). */
      save: (input: AvalonNewInvoiceInput, about: string) =>
        saving.send(about, (confirmed) =>
          send({ environmentId: target.environmentId, input: { ...input, ...confirmed } }),
        ),
    };
  }

  type Receipt = { readonly file: AvalonAttachment; readonly release: () => void };
  /** An expense typed by hand: its key, or why nothing was saved, the words kept. */
  function useAvalonNewExpense(target: AvalonScreenTarget) {
    const send = useAtomCommand(avalonClient.workNewExpense, { reportFailure: false });
    const saving = useAsking(target);
    const [receipt, setReceipt] = useState<Receipt | null>(null);
    const [uploading, setUploading] = useState(false);
    const active = useRef(false);
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- release a picker result that arrived after leaving this form
    useEffect(() => {
      active.current = true;
      return () => {
        active.current = false;
      };
    }, []);
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- release pending uploads on removal or discard; retain the same upload across retries
    useEffect(() => () => receipt?.release(), [receipt]);
    return {
      busy: saving.busy || uploading,
      uploading,
      problem: saving.problem,
      slip: saving.slip,
      receipt: receipt?.file ?? null,
      removeReceipt: () => setReceipt(null),
      attach: async (failed: string, pick: () => Promise<Receipt | string | null>) => {
        if (saving.busy || uploading) return null;
        setUploading(true);
        const result = await pick().catch(() => failed);
        setUploading(false);
        if (result === null || typeof result === "string") return result;
        if (active.current) setReceipt(result);
        else result.release();
        return null;
      },
      save: async (input: AvalonNewExpenseInput, about: string) => {
        if (uploading) return null;
        const direct =
          receipt === null ? {} : { receipt: [receipt.file.id], receiptUpload: receipt.file };
        return (
          (
            await saving.send(about, (confirmed) =>
              send({
                environmentId: target.environmentId,
                input: { ...input, ...direct, ...confirmed },
              }),
            )
          )?.expense ?? null
        );
      },
    };
  }

  /**
   * The owner or a co-owner names the person an import's partner address is (null: the owed
   * expenses with none); Money reads again after, and says so when nothing was left to match.
   */
  function useAvalonMatchPartner(target: AvalonScreenTarget) {
    const send = useAtomCommand(avalonClient.workMatchPartner, { reportFailure: false });
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    return {
      busy,
      problem,
      match: async (
        address: string | null,
        seen: AvalonPartnerSeen,
        personId: AvalonPersonId,
        settled?: "owed" | "repaid",
      ) => {
        setBusy(true);
        setProblem(null);
        const outcome = await avalonListSend({
          online: () => avalonHostConnected(target.environmentId),
          send: () =>
            send({
              environmentId: target.environmentId,
              input: {
                orgId: target.orgId,
                personId,
                ...(address === null ? {} : { address }),
                ...(settled === undefined ? {} : { settled }),
                seen,
              },
            }),
        });
        setBusy(false);
        registry.refresh(outlookAtom(target));
        if (!outcome.ok) setProblem(outcome.changed ? AVALON_OUTLOOK.matchMoved : outcome.problem);
        else if (outcome.value.matched.length === 0) setProblem(AVALON_OUTLOOK.nothingMatched);
        return outcome.ok;
      },
    };
  }

  /**
   * One form's save that asks once about an amount far above its list: the line stands while the
   * amount is the one asked about, and the next save of it keeps it.
   */
  function useAsking(target: AvalonScreenTarget) {
    const inFlight = useRef(false);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const [asked, setAsked] = useState<AvalonAmountAsk | null>(null);
    return {
      busy,
      problem,
      slip: (about: string) => avalonAmountAsking(asked, about)?.line ?? null,
      send: async <A>(
        about: string,
        send: (confirmed: {
          readonly amountConfirmed: boolean;
        }) => Promise<AtomCommandResult<A, unknown>>,
      ) => {
        if (inFlight.current) return null;
        inFlight.current = true;
        setBusy(true);
        setProblem(null);
        const outcome = await avalonListSend({
          online: () => avalonHostConnected(target.environmentId),
          send: () => send(avalonAmountConfirmed(asked, about)),
        });
        inFlight.current = false;
        setBusy(false);
        if (!outcome.ok && outcome.slip !== undefined) setAsked({ line: outcome.slip, about });
        else if (!outcome.ok) setProblem(outcome.problem);
        return outcome.ok ? outcome.value : null;
      },
    };
  }

  return {
    useAvalonNewInvoice,
    useAvalonNewExpense,
    useAvalonMatchPartner,
    useAvalonCash,
    useAvalonOutlook,
    useAvalonBudgets,
    useAvalonBudgetSet,
    useAvalonEntryLines,
    useAvalonInvoiceFromQuote,
  };
}
