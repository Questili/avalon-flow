import { useGT, useMessages } from "gt-react";
import { useAtomValue } from "@effect/atom-react";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_INVOICES,
  AVALON_RECEIPTS,
  avalonReceiptModeLabel,
  avalonReceiptModes,
  avalonReceiptReferencePlaceholder,
  avalonAdvanceDraft,
  avalonAdvanceInput,
  avalonReceiptView,
  type AvalonAdvanceDraft,
  type AvalonReceiptView,
} from "@t3tools/client-runtime/avalon/avalonInvoices";
import { avalonMoneyText } from "@t3tools/client-runtime/avalon/avalonLists";
import { avalonWorkDayOf } from "@t3tools/client-runtime/avalon/avalonWork";
import { AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import {
  AvalonListId,
  type AvalonRecord,
  type AvalonRecordKey,
  AVALON_DEFAULT_HOME_CURRENCY,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { PlusIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";

import { Alert, AlertDescription } from "../components/ui/alert";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Skeleton } from "../components/ui/skeleton";
import { randomUUID } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { openAvalonDoc, useAvalonOpenHere } from "./AvalonFilePreview";
import { AvalonMoneyActionNotice } from "./AvalonInvoice";
import { AvalonWorkSection, AvalonLoadFailed } from "./AvalonWorkParts";
import { avalonClient } from "./avalonClient";
import { useNowMinuteMs } from "./useAvalonClock";
import { useAvalonSectionNamed } from "./useAvalonShell";
import {
  useAvalonCompanyCountry,
  useAvalonHomeCurrency,
  useAvalonMoneyActions,
  useAvalonReceipts,
} from "./useAvalonMoney";
import { avalonWorkChoicesAtom, type AvalonWorkTarget } from "./useAvalonWork";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";

const SHOWN = 8;
const AVALON_INVOICES_LIST = AvalonListId.make("invoices");
const NO_CLIENT = "none";

/** Money's receipts: what came in, from whom, and the advances still to set against an invoice. */
export function AvalonReceiptsSection(
  props: AvalonWorkTarget & {
    readonly onOpenDoc: (key: AvalonRecordKey) => void;
    readonly onOpenKey: (key: AvalonRecordKey) => void;
  },
) {
  const { environmentId } = props;
  const gt = useGT();
  const here = useAvalonOpenHere();
  const named = useAvalonSectionNamed(environmentId);
  const canRead = useAtomValue(avalonClient.receiptsRead.permissionAtom(environmentId));
  const canMake = useAtomValue(avalonClient.makeReceipt.permissionAtom(environmentId));
  const { state, refresh } = useAvalonReceipts(props, { enabled: canRead });
  const actions = useAvalonMoneyActions(props);
  const now = new Date(useNowMinuteMs());
  const [all, setAll] = useState(false);
  const [adding, setAdding] = useState(false);
  const [setting, setSetting] = useState<AvalonReceiptView | null>(null);
  if (!canRead || state._tag === "refused") return null;
  const receipts =
    state._tag === "ready" ? state.value.receipts.map((one) => avalonReceiptView(one, now)) : [];
  const shown = all ? receipts : receipts.slice(0, SHOWN);
  // Absent with none: Money's Add makes the first one.
  if (state._tag === "ready" && receipts.length === 0) return null;
  const settable = receipts.filter((one) => one.settable !== null).length;
  return (
    <AvalonWorkSection
      title={AVALON_RECEIPTS.title}
      fold={{
        summary:
          state._tag !== "ready"
            ? null
            : [
                receipts.length === 1 ? "1 receipt" : `${receipts.length} receipts`,
                settable === 0 ? null : `${settable} to set against an invoice`,
              ]
                .filter((part) => part !== null)
                .join(", "),
      }}
      action={
        canMake ? (
          <Button size="xs" variant="ghost" onClick={() => setAdding(true)}>
            <PlusIcon />
            {AVALON_RECEIPTS.newReceipt}
          </Button>
        ) : null
      }
    >
      {state._tag === "loading" ? (
        <div className="flex flex-col gap-2 px-2" role="status" aria-label="Loading receipts">
          <Skeleton className="h-4 w-3/5" />
          <Skeleton className="h-4 w-2/5" />
        </div>
      ) : state._tag !== "ready" ? (
        <AvalonLoadFailed
          what={AVALON_RECEIPTS.loadFailed}
          cause={state._tag === "failed" ? state.cause : null}
          onRetry={refresh}
          className="px-2"
        />
      ) : receipts.length === 0 ? (
        <p className="px-2 text-sm text-muted-foreground">{named(AVALON_RECEIPTS.empty)}</p>
      ) : (
        <>
          <AvalonMoneyActionNotice actions={actions} />
          <ul className="flex flex-col divide-y divide-border/60">
            {shown.map((receipt) => (
              <li key={receipt.key} className="flex items-start gap-3 px-2 py-2 text-sm">
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={
                        receipt.void
                          ? "text-muted-foreground line-through"
                          : "font-medium text-foreground tabular-nums"
                      }
                    >
                      {receipt.heading}
                    </span>
                    {receipt.advance ? (
                      <Badge size="sm" variant="info">
                        {AVALON_RECEIPTS.advance}
                      </Badge>
                    ) : null}
                    {receipt.void ? (
                      <Badge size="sm" variant="secondary">
                        {AVALON_RECEIPTS.void}
                      </Badge>
                    ) : null}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {[receipt.when, receipt.from, receipt.towards]
                      .filter((part) => part !== null)
                      .join(" · ")}
                  </span>
                  {receipt.applied === null ? null : receipt.invoice === null ? (
                    <span className="text-xs text-muted-foreground">{receipt.applied}</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => receipt.invoice !== null && props.onOpenKey(receipt.invoice)}
                      className="self-start rounded text-xs text-muted-foreground underline-offset-2 outline-none ring-ring hover:underline focus-visible:ring-2 focus-visible:ring-inset"
                    >
                      {receipt.applied}
                    </button>
                  )}
                  {(receipt.settable !== null && canMake) || receipt.document !== null ? (
                    <span className="mt-1 flex flex-wrap gap-1">
                      {receipt.settable !== null && canMake ? (
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={actions.busy}
                          onClick={() => setSetting(receipt)}
                        >
                          {AVALON_RECEIPTS.setAgainst}
                        </Button>
                      ) : null}
                      {receipt.document === null ? null : (
                        <>
                          <Button
                            size="xs"
                            variant="ghost"
                            aria-label={`Open PDF: ${receipt.heading}`}
                            onClick={() =>
                              receipt.document !== null &&
                              void openAvalonDoc(
                                props,
                                receipt.document,
                                () => props.onOpenDoc(receipt.document!),
                                here.file,
                              )
                            }
                          >
                            Open PDF
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            aria-label={gt`Open document details: ${{ heading: receipt.heading }}`}
                            onClick={() =>
                              receipt.document !== null && props.onOpenDoc(receipt.document)
                            }
                          >
                            {gt({ context: "opens a document's details page" })`Details`}
                          </Button>
                        </>
                      )}
                    </span>
                  ) : null}
                </span>
                <span className="shrink-0 text-foreground tabular-nums">
                  {receipt.amount ?? "–"}
                </span>
              </li>
            ))}
          </ul>
          {receipts.length > SHOWN && !all ? (
            <div className="px-2">
              <Button size="xs" variant="ghost" onClick={() => setAll(true)}>
                Show all {receipts.length}
              </Button>
            </div>
          ) : null}
        </>
      )}
      {adding ? (
        <AvalonAdvanceDialog {...props} actions={actions} onClose={() => setAdding(false)} />
      ) : null}
      {setting !== null ? (
        <AvalonSetAgainstDialog
          {...props}
          receipt={setting}
          actions={actions}
          onClose={() => setSetting(null)}
        />
      ) : null}
    </AvalonWorkSection>
  );
}

type Actions = ReturnType<typeof useAvalonMoneyActions>;

/** A new receipt from outside the receipts section, which is absent until the first one. */
export function AvalonNewReceiptDialog(props: AvalonWorkTarget & { readonly onClose: () => void }) {
  const actions = useAvalonMoneyActions(props);
  return <AvalonAdvanceDialog {...props} actions={actions} onClose={props.onClose} />;
}

/** Money received before any invoice: its receipt, numbered, with its PDF. */
function AvalonAdvanceDialog(
  props: AvalonWorkTarget & { readonly actions: Actions; readonly onClose: () => void },
) {
  const { actions, orgId } = props;
  const named = useAvalonSectionNamed(props.environmentId);
  const today = avalonWorkDayOf(new Date(useNowMinuteMs()));
  const [draft, setDraft] = useState<AvalonAdvanceDraft>(() => avalonAdvanceDraft(today));
  const [problem, setProblem] = useState<string | null>(null);
  const [requestId] = useState(randomUUID);
  // A plain number is in the home currency; a typed symbol or code still names its own.
  const home = useAvalonHomeCurrency(props) ?? AVALON_DEFAULT_HOME_CURRENCY;
  const country = useAvalonCompanyCountry(props);
  const clients =
    Option.getOrNull(AsyncResult.value(useAtomValue(avalonWorkChoicesAtom(props))))?.clients ?? [];
  const ids = {
    party: useId(),
    amount: useId(),
    day: useId(),
    towards: useId(),
    mode: useId(),
    reference: useId(),
  };
  const payer = clients.find((one) => one.key === draft.party) ?? null;
  const save = async () => {
    const checked = avalonAdvanceInput(orgId, draft, home, requestId);
    if (!checked.ok) return setProblem(checked.problem);
    setProblem(null);
    const { orgId: _orgId, clientRequestId, ...input } = checked.input;
    const made = await actions.makeReceipt(undefined, input, clientRequestId);
    if (made !== null) props.onClose();
  };
  const text = (
    key: "towards" | "reference",
    label: string,
    placeholder: string | undefined,
    max: number,
  ) => (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={ids[key]}>{label}</Label>
      <Input
        id={ids[key]}
        maxLength={max}
        autoComplete="off"
        placeholder={placeholder}
        value={draft[key]}
        onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
      />
    </div>
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !actions.busy) props.onClose();
      }}
    >
      <DialogPopup className="max-w-lg">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle>{AVALON_RECEIPTS.newReceipt}</DialogTitle>
            <DialogDescription>{AVALON_RECEIPTS.newDetail}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={ids.party}>{AVALON_RECEIPTS.party}</Label>
                <Select
                  value={draft.party ?? NO_CLIENT}
                  onValueChange={(value) =>
                    setDraft({
                      ...draft,
                      party: clients.find((one) => one.key === value)?.key ?? null,
                    })
                  }
                >
                  <SelectTrigger id={ids.party} className="w-full">
                    <SelectValue>{payer?.name ?? named(AVALON_RECEIPTS.noClient)}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value={NO_CLIENT}>{named(AVALON_RECEIPTS.noClient)}</SelectItem>
                    {clients.map((one) => (
                      <SelectItem key={one.key} value={one.key}>
                        {one.name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={ids.amount}>{AVALON_RECEIPTS.amount}</Label>
                  <Input
                    id={ids.amount}
                    inputMode="decimal"
                    autoComplete="off"
                    autoFocus
                    value={draft.amount}
                    onChange={(event) => setDraft({ ...draft, amount: event.target.value })}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={ids.day}>{AVALON_RECEIPTS.day}</Label>
                  <Input
                    id={ids.day}
                    type="date"
                    max={today}
                    value={draft.receivedOn}
                    onChange={(event) => setDraft({ ...draft, receivedOn: event.target.value })}
                  />
                </div>
              </div>
              {text("towards", AVALON_RECEIPTS.towards, undefined, 300)}
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={ids.mode}>{AVALON_RECEIPTS.mode}</Label>
                  <Select
                    value={draft.mode === "" ? NO_CLIENT : draft.mode}
                    onValueChange={(value) =>
                      setDraft({ ...draft, mode: value === NO_CLIENT ? "" : String(value) })
                    }
                  >
                    <SelectTrigger id={ids.mode} className="w-full">
                      <SelectValue>{avalonReceiptModeLabel(draft.mode)}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value={NO_CLIENT}>{AVALON_RECEIPTS.noMode}</SelectItem>
                      {avalonReceiptModes(country).map((one) => (
                        <SelectItem key={one.value} value={one.value}>
                          {one.label}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
                {text(
                  "reference",
                  AVALON_RECEIPTS.reference,
                  avalonReceiptReferencePlaceholder(country),
                  120,
                )}
              </div>
              {problem === null ? null : (
                <Alert variant="error">
                  <AlertDescription>{problem}</AlertDescription>
                </Alert>
              )}
              {actions.problem === null ? null : (
                <Alert variant="error">
                  <AlertDescription>{actions.problem}</AlertDescription>
                </Alert>
              )}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={actions.busy} onClick={props.onClose}>
              {AVALON_WORK_COPY.cancel}
            </Button>
            <Button type="submit" disabled={actions.busy} aria-busy={actions.busy}>
              {AVALON_RECEIPTS.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

/** Puts an advance against one of the client's open invoices, as a payment on it. */
function AvalonSetAgainstDialog(
  props: AvalonWorkTarget & {
    readonly receipt: AvalonReceiptView;
    readonly actions: Actions;
    readonly onClose: () => void;
  },
) {
  const m = useMessages();
  const { environmentId, orgId, receipt, actions } = props;
  const named = useAvalonSectionNamed(environmentId);
  const [attempt, setAttempt] = useState(0);
  const [held, setHeld] = useState<{
    readonly attempt: number;
    readonly invoices: ReadonlyArray<AvalonRecord> | null;
  } | null>(null);
  const [picked, setPicked] = useState<AvalonRecordKey | null>(null);
  const [requestId] = useState(randomUUID);
  const payer = receipt.settable?.party ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the client's open invoices from the host when the dialog opens or Retry is pressed
  useEffect(() => {
    let current = true;
    void runAvalonCommand(appAtomRegistry, avalonClient.workList, {
      environmentId,
      input: {
        orgId,
        list: AVALON_INVOICES_LIST,
        states: ["waiting"],
        ...(payer === null ? {} : { party: payer }),
        limit: 50,
      },
    }).then((result) => {
      if (current)
        setHeld({
          attempt,
          invoices: AsyncResult.isSuccess(result) ? result.value.records : null,
        });
    });
    return () => {
      current = false;
    };
  }, [environmentId, orgId, payer, attempt]);
  const invoices = held?.attempt === attempt ? held.invoices : undefined;
  const choice = invoices?.find((one) => one.key === picked) ?? invoices?.[0] ?? null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !actions.busy) props.onClose();
      }}
    >
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{AVALON_RECEIPTS.setAgainst}</DialogTitle>
          <DialogDescription>
            {`${receipt.heading} · ${receipt.amount ?? ""}. ${AVALON_RECEIPTS.setAgainstDetail}`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {invoices === undefined ? (
            <div role="status" aria-label="Loading invoices">
              <Skeleton className="h-9 w-full" />
            </div>
          ) : invoices === null ? (
            <div className="flex flex-col items-start gap-2">
              <Alert variant="error">
                <AlertDescription>{AVALON_INVOICES.loadFailed}</AlertDescription>
              </Alert>
              <Button size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
                {m(AVALON_RETRY)}
              </Button>
            </div>
          ) : invoices.length === 0 || choice === null ? (
            <p className="text-sm text-muted-foreground">{named(AVALON_RECEIPTS.noInvoices)}</p>
          ) : (
            <Select
              value={choice.key}
              onValueChange={(value) =>
                setPicked(invoices.find((one) => one.key === value)?.key ?? null)
              }
            >
              <SelectTrigger aria-label={AVALON_RECEIPTS.pickInvoice} className="w-full">
                <SelectValue>{choice.title}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {invoices.map((one) => (
                  <SelectItem key={one.key} value={one.key}>
                    {one.title}
                    {one.balance === undefined ? null : (
                      <span className="ms-auto ps-3 text-muted-foreground tabular-nums">
                        {avalonMoneyText(one.balance)}
                      </span>
                    )}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          )}
          {actions.problem === null ? null : (
            <Alert variant="error" className="mt-3">
              <AlertDescription>{actions.problem}</AlertDescription>
            </Alert>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={actions.busy} onClick={props.onClose}>
            {AVALON_WORK_COPY.cancel}
          </Button>
          <Button
            disabled={actions.busy || choice === null}
            aria-busy={actions.busy}
            onClick={async () => {
              if (choice === null) return;
              const made = await actions.makeReceipt(
                choice.key,
                { key: receipt.key, against: choice.key },
                requestId,
              );
              if (made !== null) props.onClose();
            }}
          >
            {AVALON_RECEIPTS.setAgainst}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
