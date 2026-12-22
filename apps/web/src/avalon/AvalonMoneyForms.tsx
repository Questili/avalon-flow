import {
  AVALON_MONEY_FORMS,
  avalonExpenseAmountAbout,
  avalonExpenseChoices,
  avalonExpenseDraft,
  avalonExpenseInput,
  avalonExpenseTyped,
  avalonInvoiceAmountAbout,
  avalonInvoiceBeforeTax,
  avalonInvoiceBillsByName,
  avalonInvoiceDraft,
  avalonInvoiceInput,
  avalonInvoiceTax,
  avalonInvoiceTaxText,
  avalonInvoiceTyped,
  avalonLineTax,
  type AvalonBillToDraft,
  type AvalonExpenseDraft,
  type AvalonInvoiceDraft,
} from "@t3tools/client-runtime/avalon/avalonMoneyForms";
import { AVALON_BILL_TO, avalonBillToOffered } from "@t3tools/client-runtime/avalon/avalonBillTo";
import {
  AVALON_BILLS,
  avalonBillCurrencies,
  avalonBillFixFirstNeed,
  avalonBillFixInput,
  avalonBillFixNeeds,
  avalonBillFixStillNeeded,
  avalonBillName,
  type AvalonBillFixDraft,
  type AvalonBillFixField,
  type AvalonBillRowView,
} from "@t3tools/client-runtime/avalon/avalonBills";
import { avalonCurrencyName } from "@t3tools/client-runtime/avalon/avalonCurrency";
import {
  AVALON_GST_STATE_NAMES,
  AVALON_WORK_FORM_COPY,
  avalonIndiaFields,
} from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { AVALON_AMOUNT_SLIP } from "@t3tools/client-runtime/avalon/avalonLists";
import type { AvalonWorkRef } from "@t3tools/client-runtime/avalon/avalonWork";
import { avalonWorkDayOf } from "@t3tools/client-runtime/avalon/avalonWork";
import { AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import {
  AVALON_DEFAULT_HOME_CURRENCY,
  type AvalonFileRef,
  type AvalonRecordKey,
} from "@t3tools/contracts";
import { AVALON_FILES, avalonFilesUploadRefused } from "@t3tools/client-runtime/avalon/avalonFiles";
import { useMessages } from "gt-react";
import { ChevronDownIcon, FileIcon } from "lucide-react";
import { useId, useRef, useState } from "react";

import {
  ExpandedImageDialogHost,
  openExpandedImagePreview,
} from "../components/chat/ExpandedImageDialog";
import { AttachmentImage } from "../components/media/AttachmentImage";
import { Alert, AlertAction, AlertDescription } from "../components/ui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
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
import { Spinner } from "../components/ui/spinner";
import { Textarea } from "../components/ui/textarea";
import { releaseAttachmentUpload } from "../lib/attachmentUploadQueue";
import { uploadAvalonFile } from "./useAvalonFiles";
import { randomUUID } from "../lib/utils";
import { AvalonLinesEditor } from "./AvalonMoneyAnswers";
import { AvalonPlaceCombobox } from "./AvalonPlaceCombobox";
import { useAvalonBillFix } from "./useAvalonBills";
import { useNowMinuteMs } from "./useAvalonClock";
import {
  avalonListsOf,
  useAvalonCompanyCountry,
  useAvalonCompanyProfile,
  useAvalonHomeCurrency,
  useAvalonLists,
  useAvalonWorkFiles,
} from "./useAvalonMoney";
import { useAvalonNewExpense, useAvalonNewInvoice } from "./useAvalonMoneyAnswers";
import {
  useAvalonClientAccountsForTax,
  useAvalonWorkChoices,
  useAvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./useAvalonWork";
import { useAvalonSectionNamed, useAvalonSectionOn } from "./useAvalonShell";

const NONE = "none";

/** A form's frame: it asks before closing over words typed, and never closes while it saves. */
function FormDialog(props: {
  readonly title: string;
  readonly detail?: string;
  readonly typed: boolean;
  readonly busy: boolean;
  readonly discardTitle: string;
  readonly saveLabel: string;
  readonly onSave: () => void;
  readonly onClose: () => void;
  /** The field the form opens on, instead of its first control. */
  readonly initialFocus?: () => HTMLElement | null;
  readonly children: React.ReactNode;
}) {
  const [asking, setAsking] = useState(false);
  const { initialFocus } = props;
  const close = () => {
    if (props.busy) return;
    if (props.typed) setAsking(true);
    else props.onClose();
  };
  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogPopup
          className="max-w-2xl"
          {...(initialFocus === undefined ? {} : { initialFocus: () => initialFocus() ?? true })}
        >
          <form
            className="contents"
            onSubmit={(event) => {
              event.preventDefault();
              if (!props.busy) props.onSave();
            }}
          >
            <DialogHeader>
              <DialogTitle>{props.title}</DialogTitle>
              {props.detail === undefined ? null : (
                <DialogDescription>{props.detail}</DialogDescription>
              )}
            </DialogHeader>
            <DialogPanel>
              <div className="flex flex-col gap-4">{props.children}</div>
            </DialogPanel>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={props.busy} onClick={close}>
                {AVALON_WORK_COPY.cancel}
              </Button>
              <Button type="submit" disabled={props.busy} aria-busy={props.busy}>
                {props.busy ? (
                  <>
                    <Spinner aria-hidden />
                    {AVALON_WORK_COPY.saving}
                  </>
                ) : (
                  props.saveLabel
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogPopup>
      </Dialog>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{props.discardTitle}</AlertDialogTitle>
            <AlertDialogDescription>{AVALON_MONEY_FORMS.discard.detail}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              {AVALON_MONEY_FORMS.discard.keep}
            </AlertDialogClose>
            <Button variant="destructive" onClick={props.onClose}>
              {AVALON_MONEY_FORMS.discard.discard}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}

function Problem(props: { readonly text: string | null; readonly seen?: boolean }) {
  return props.text === null ? null : (
    <Alert
      variant="error"
      {...(props.seen === true
        ? { ref: (node: HTMLElement | null) => node?.scrollIntoView({ block: "nearest" }) }
        : {})}
    >
      <AlertDescription>{props.text}</AlertDescription>
    </Alert>
  );
}

/** The one line a form asks under its amount when it reads like a slip. */
function Slip(props: { readonly line: string | null }) {
  return props.line === null ? null : (
    <p role="status" className="text-sm text-foreground">
      {props.line}
    </p>
  );
}

const NO_PLACE = "none";

/** Who an invoice bills when it isn't a client: a name, and its details folded under More details. */
function BillToFields(props: {
  readonly value: AvalonBillToDraft;
  readonly disabled: boolean;
  /** India's tax number and state, as the client form asks them. */
  readonly india: boolean;
  /** The way back to the client picker, beside the name. */
  readonly choice: React.ReactNode;
  readonly onChange: (patch: Partial<AvalonBillToDraft>) => void;
}) {
  const [more, setMore] = useState(false);
  const ids = { name: useId(), address: useId(), tax: useId(), place: useId(), email: useId() };
  const { value, disabled } = props;
  const party = AVALON_WORK_FORM_COPY.party;
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={ids.name}>{AVALON_BILL_TO.name}</Label>
        <Input
          id={ids.name}
          maxLength={200}
          autoComplete="off"
          disabled={disabled}
          placeholder={AVALON_BILL_TO.namePlaceholder}
          value={value.name}
          onChange={(event) => props.onChange({ name: event.target.value })}
        />
      </div>
      {props.choice}
      <div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-expanded={more}
          onClick={() => setMore(!more)}
        >
          <ChevronDownIcon className={more ? "rotate-180" : undefined} />
          {AVALON_BILL_TO.more}
        </Button>
      </div>
      {more ? (
        <>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={ids.address}>{AVALON_BILL_TO.address}</Label>
            <Textarea
              id={ids.address}
              rows={3}
              maxLength={500}
              disabled={disabled}
              placeholder={party.addressPlaceholder}
              value={value.address}
              onChange={(event) => props.onChange({ address: event.target.value })}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={ids.tax}>
                {props.india ? party.gstin : AVALON_BILL_TO.taxNumber}
              </Label>
              <Input
                id={ids.tax}
                maxLength={100}
                autoComplete="off"
                autoCapitalize={props.india ? "characters" : undefined}
                spellCheck={false}
                disabled={disabled}
                value={value.taxNumber}
                onChange={(event) => props.onChange({ taxNumber: event.target.value })}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={ids.place}>{props.india ? party.place : AVALON_BILL_TO.place}</Label>
              {props.india ? (
                <Select
                  value={value.place || NO_PLACE}
                  disabled={disabled}
                  onValueChange={(next) =>
                    props.onChange({ place: next === NO_PLACE ? "" : String(next) })
                  }
                >
                  <SelectTrigger id={ids.place} className="w-full min-w-0">
                    <SelectValue>{value.place || party.placeNone}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup alignItemWithTrigger={false}>
                    <SelectItem value={NO_PLACE}>{party.placeNone}</SelectItem>
                    {AVALON_GST_STATE_NAMES.map((name) => (
                      <SelectItem key={name} value={name}>
                        {name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              ) : (
                <Input
                  id={ids.place}
                  maxLength={100}
                  autoComplete="off"
                  disabled={disabled}
                  value={value.place}
                  onChange={(event) => props.onChange({ place: event.target.value })}
                />
              )}
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={ids.email}>{AVALON_BILL_TO.email}</Label>
            <Input
              id={ids.email}
              type="email"
              maxLength={100}
              autoComplete="off"
              disabled={disabled}
              value={value.email}
              onChange={(event) => props.onChange({ email: event.target.value })}
            />
          </div>
        </>
      ) : null}
    </>
  );
}

/**
 * A new invoice typed by hand: a Draft for its client, made with its lines, which opens on its
 * page, where Issue takes over.
 */
export function AvalonNewInvoiceDialog(
  props: AvalonWorkTarget & {
    /** The client it is opened from, already picked. */
    readonly party?: AvalonWorkRef | null;
    readonly onOpenKey: (key: AvalonRecordKey) => void;
    readonly onClose: () => void;
  },
) {
  const [opened] = useState(() => avalonInvoiceDraft(props.party?.key ?? null));
  const [draft, setDraft] = useState<AvalonInvoiceDraft>(opened);
  const [problem, setProblem] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [requestId] = useState(randomUUID);
  const [made, setMade] = useState<{
    readonly key: AvalonRecordKey;
    readonly problems: ReadonlyArray<string>;
  } | null>(null);
  const saving = useAvalonNewInvoice(props);
  const { clients, projects, projectClients } = useAvalonWorkChoices(props, true);
  const clientsOn = useAvalonSectionOn(props.environmentId, "clients");
  const named = useAvalonSectionNamed(props.environmentId);
  const listsRead = useAvalonLists(props, { enabled: true }).state;
  const offered = listsRead._tag === "ready" && avalonBillToOffered(listsRead.value);
  const india = avalonIndiaFields(useAvalonCompanyCountry(props));
  const projectClient = draft.project === null ? null : (projectClients.get(draft.project) ?? null);
  const byName = avalonInvoiceBillsByName(draft, { clientsOn, offered, projectClient });
  const projectBills =
    projectClient === null
      ? null
      : (clients.find((one) => one.key === projectClient)?.title ?? null);
  const profile = useAvalonCompanyProfile(props, true);
  const currency = useAvalonHomeCurrency(props) ?? AVALON_DEFAULT_HOME_CURRENCY;
  const tax = profile.state._tag === "ready" ? avalonInvoiceTax(profile.state.value) : null;
  const gst = tax?._tag === "gst";
  const taxText = tax === null ? null : avalonInvoiceTaxText(tax);
  const billedClient = byName ? null : (draft.party ?? (projectClient as AvalonRecordKey | null));
  const clientAccountsForTax = useAvalonClientAccountsForTax(props, billedClient);
  const rawLineTax = avalonLineTax(tax, { gstRate: draft.gstRate, clientAccountsForTax });
  const lineTax = rawLineTax.show
    ? rawLineTax
    : { show: false as const, note: rawLineTax.note === null ? null : named(rawLineTax.note) };
  const ids = { what: useId(), rate: useId(), due: useId(), notes: useId() };
  const today = avalonWorkDayOf(new Date(useNowMinuteMs()));
  const clientRef =
    clients.find((one) => one.key === draft.party) ??
    (props.party?.key === draft.party ? (props.party ?? null) : null);
  const set = (patch: Partial<AvalonInvoiceDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setProblem(null);
  };
  const save = async () => {
    const checked = avalonInvoiceInput(props.orgId, draft, {
      currency,
      gst: gst && tax.registered && !clientAccountsForTax,
      clientRequestId: requestId,
      byName,
      india,
      tax: lineTax.show,
      projectClient,
    });
    if (!checked.ok) return setProblem(checked.problem);
    setProblem(null);
    const result = await saving.save(checked.input, about);
    if (result === null) return;
    if (result.problems.length > 0)
      return setMade({ key: result.invoice, problems: result.problems });
    props.onOpenKey(result.invoice);
    props.onClose();
  };
  const locked = saving.busy || made !== null;
  const about = avalonInvoiceAmountAbout(draft.lines);
  const choice = !clientsOn ? null : projectClient !== null ? (
    projectBills === null ? null : (
      <p className="text-sm text-muted-foreground">{AVALON_BILL_TO.projectBills(projectBills)}</p>
    )
  ) : offered ? (
    <div>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        disabled={locked}
        onClick={() => set({ byName: !draft.byName })}
      >
        {draft.byName ? named(AVALON_BILL_TO.pickClient) : AVALON_BILL_TO.byName}
      </Button>
    </div>
  ) : null;
  const slip = saving.slip(about);
  return (
    <FormDialog
      title={AVALON_MONEY_FORMS.invoice.title}
      detail={AVALON_MONEY_FORMS.invoice.detail}
      typed={avalonInvoiceTyped(draft, opened)}
      busy={saving.busy}
      discardTitle={AVALON_MONEY_FORMS.discard.invoice}
      saveLabel={
        made !== null
          ? AVALON_MONEY_FORMS.invoice.tryAgain
          : slip !== null
            ? AVALON_AMOUNT_SLIP.save
            : AVALON_MONEY_FORMS.invoice.save
      }
      onSave={() => void save()}
      onClose={props.onClose}
    >
      {byName ? (
        <BillToFields
          value={draft.billTo}
          disabled={locked}
          india={india}
          choice={choice}
          onChange={(patch) => set({ billTo: { ...draft.billTo, ...patch } })}
        />
      ) : (
        <>
          <AvalonPlaceCombobox
            target={props}
            noun="client"
            label={AVALON_MONEY_FORMS.invoice.party}
            placeholder={AVALON_MONEY_FORMS.invoice.pickClient}
            value={clientRef}
            choices={clients}
            onChange={(client) => {
              if (!locked) set({ party: client?.key ?? null });
            }}
          />
          {choice}
        </>
      )}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={ids.what}>{AVALON_MONEY_FORMS.invoice.what}</Label>
        <Input
          id={ids.what}
          maxLength={280}
          autoComplete="off"
          disabled={locked}
          placeholder={AVALON_MONEY_FORMS.invoice.whatPlaceholder}
          value={draft.title}
          onChange={(event) => set({ title: event.target.value })}
        />
        <span className="text-xs text-muted-foreground">{AVALON_MONEY_FORMS.invoice.whatHint}</span>
      </div>
      <AvalonLinesEditor
        lines={draft.lines}
        disabled={locked}
        codes={gst}
        detail={AVALON_MONEY_FORMS.invoice.linesDetail}
        tax={lineTax}
        onChange={(lines) => set({ lines })}
      />
      {avalonInvoiceBeforeTax(draft.lines, currency) === null ? null : (
        <p className="text-sm text-foreground tabular-nums">
          {avalonInvoiceBeforeTax(draft.lines, currency)}
        </p>
      )}
      <Slip line={slip} />
      {!lineTax.show && lineTax.note !== null ? null : gst && tax.registered ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={ids.rate}>{AVALON_MONEY_FORMS.invoice.gstRate}</Label>
          <Input
            id={ids.rate}
            className="w-28"
            inputMode="decimal"
            autoComplete="off"
            disabled={locked}
            value={draft.gstRate}
            onChange={(event) => set({ gstRate: event.target.value })}
          />
          <span className="text-xs text-muted-foreground">
            {AVALON_MONEY_FORMS.invoice.gstHint}
          </span>
        </div>
      ) : taxText === null ? null : (
        <p className="text-sm text-muted-foreground">{taxText}</p>
      )}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={ids.due}>{AVALON_MONEY_FORMS.invoice.due}</Label>
        <Input
          id={ids.due}
          type="date"
          className="w-48"
          min={today}
          disabled={locked}
          value={draft.dueOn ?? ""}
          onChange={(event) =>
            set({ dueOn: event.target.value === "" ? null : event.target.value })
          }
        />
      </div>
      <div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-expanded={more}
          onClick={() => setMore(!more)}
        >
          <ChevronDownIcon className={more ? "rotate-180" : undefined} />
          {AVALON_MONEY_FORMS.invoice.more}
        </Button>
      </div>
      {more ? (
        <>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={ids.notes}>{AVALON_MONEY_FORMS.invoice.notes}</Label>
            <Textarea
              id={ids.notes}
              maxLength={4_000}
              disabled={locked}
              value={draft.notes}
              onChange={(event) => set({ notes: event.target.value })}
            />
            <span className="text-xs text-muted-foreground">
              {AVALON_MONEY_FORMS.invoice.notesHint}
            </span>
          </div>
          {!clientsOn ? null : (
            <AvalonPlaceCombobox
              target={props}
              noun="project"
              label={AVALON_MONEY_FORMS.invoice.project}
              placeholder={AVALON_MONEY_FORMS.invoice.noProject}
              value={projects.find((one) => one.key === draft.project) ?? null}
              choices={projects}
              onChange={(project) => {
                if (!locked) set({ project: project?.key ?? null });
              }}
            />
          )}
        </>
      ) : null}
      <Problem text={problem ?? saving.problem} />
      {made === null ? null : (
        <Alert variant="error" controlAlignment="first-line">
          <AlertDescription>
            {AVALON_MONEY_FORMS.invoice.savedWithout(made.key, made.problems)}
          </AlertDescription>
          <AlertAction>
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                props.onOpenKey(made.key);
                props.onClose();
              }}
            >
              {AVALON_MONEY_FORMS.invoice.openDraft(made.key)}
            </Button>
          </AlertAction>
        </Alert>
      )}
    </FormDialog>
  );
}

/** The currency a plain amount is in: the company's unless another is picked. */
function CurrencyPick(props: {
  readonly id: string;
  readonly label: React.ReactNode;
  readonly value: string;
  readonly options: ReadonlyArray<string>;
  readonly onPick: (currency: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={props.id}>{props.label}</Label>
      <Select
        value={props.value}
        onValueChange={(picked) => {
          if (picked !== null) props.onPick(picked);
        }}
      >
        <SelectTrigger id={props.id} className="w-full">
          <SelectValue>{avalonCurrencyName(props.value)}</SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {props.options.map((one) => (
            <SelectItem key={one} value={one}>
              {avalonCurrencyName(one)}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}

/**
 * Fix and keep: a bill not read cleanly, its picture above every figure read filled in and each
 * one still needed marked, kept as an expense with the person's figures on save.
 */
export function AvalonBillFixDialog(
  props: AvalonWorkTarget & {
    readonly view: AvalonBillRowView;
    /** The bill's smaller copy the form draws, and what opens on a tap. */
    readonly src: string | null;
    readonly original: string | null;
    readonly start: AvalonBillFixDraft;
    readonly categories: ReadonlyArray<{ readonly value: string; readonly label: string }>;
    readonly home: string;
    readonly onClose: () => void;
  },
) {
  const [draft, setDraft] = useState(props.start);
  const [problem, setProblem] = useState<{
    readonly field: AvalonBillFixField;
    readonly text: string;
  } | null>(null);
  const fix = useAvalonBillFix(props);
  const needList = avalonBillFixNeeds(draft);
  const needs = new Set<string>(needList);
  const [opensOn] = useState(() => avalonBillFixFirstNeed(props.start));
  const inputs = useRef<Partial<Record<AvalonBillFixField, HTMLInputElement | null>>>({});
  const copy = AVALON_BILLS.fix;
  const field = AVALON_BILLS.field;
  const ids = {
    vendor: useId(),
    date: useId(),
    amount: useId(),
    currency: useId(),
    tax: useId(),
    category: useId(),
    number: useId(),
  };
  const set = (patch: Partial<AvalonBillFixDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setProblem(null);
  };
  const label = (key: keyof AvalonBillFixDraft, text: string) => (
    <Label htmlFor={ids[key]}>
      {text}
      {needs.has(key) ? (
        <span className="font-normal text-warning-foreground">{copy.needed}</span>
      ) : null}
    </Label>
  );
  const input = (key: AvalonBillFixField) => ({
    id: ids[key],
    ref: (node: HTMLInputElement | null) => {
      inputs.current[key] = node;
    },
    "aria-invalid": problem?.field === key ? true : undefined,
  });
  const beside = (key: AvalonBillFixField) =>
    problem?.field === key ? <Problem text={problem.text} seen /> : null;
  const save = async () => {
    const checked = avalonBillFixInput(draft);
    if (!checked.ok) return setProblem({ field: checked.field, text: checked.problem });
    if (await fix.save(props.view.row.sha256, checked.entered)) props.onClose();
  };
  const previewKey = `avalon-bill-fix:${props.view.key}`;
  const stillNeeded = avalonBillFixStillNeeded(needList);
  return (
    <FormDialog
      title={copy.title}
      detail={copy.hint}
      typed={JSON.stringify(draft) !== JSON.stringify(props.start)}
      busy={fix.busy}
      discardTitle={AVALON_MONEY_FORMS.discard.expense}
      saveLabel={copy.keep}
      onSave={() => void save()}
      onClose={props.onClose}
      {...(opensOn === null ? {} : { initialFocus: () => inputs.current[opensOn] ?? null })}
    >
      <BillPicture {...props} previewKey={previewKey} />
      {stillNeeded === null ? null : (
        <p className="text-sm text-warning-foreground">{stillNeeded}</p>
      )}
      <div className="flex flex-col gap-1.5">
        {label("vendor", field.vendor)}
        <Input
          {...input("vendor")}
          maxLength={200}
          autoComplete="off"
          aria-required
          value={draft.vendor}
          onChange={(event) => set({ vendor: event.target.value })}
        />
        {beside("vendor")}
      </div>
      <div className="flex flex-col gap-1.5">
        {label("date", field.date)}
        <Input
          {...input("date")}
          type="date"
          aria-required
          value={draft.date}
          onChange={(event) => set({ date: event.target.value })}
        />
        {beside("date")}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5">
          {label("amount", field.amount)}
          <Input
            {...input("amount")}
            autoComplete="off"
            aria-required
            placeholder={AVALON_MONEY_FORMS.expense.amountPlaceholder}
            value={draft.amount}
            onChange={(event) => set({ amount: event.target.value })}
          />
        </div>
        <CurrencyPick
          id={ids.currency}
          label={copy.currency}
          value={draft.currency}
          options={avalonBillCurrencies(props.home, props.start.currency)}
          onPick={(currency) => set({ currency })}
        />
      </div>
      {beside("amount")}
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5">
          {label("tax", field.tax)}
          <Input
            {...input("tax")}
            autoComplete="off"
            value={draft.tax}
            onChange={(event) => set({ tax: event.target.value })}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          {label("number", field.number)}
          <Input
            id={ids.number}
            maxLength={200}
            autoComplete="off"
            value={draft.number}
            onChange={(event) => set({ number: event.target.value })}
          />
        </div>
      </div>
      {beside("tax")}
      {props.categories.length === 0 ? null : (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={ids.category}>{field.category}</Label>
          <Select
            value={draft.category === "" ? NONE : draft.category}
            onValueChange={(picked) =>
              set({ category: picked === NONE || picked === null ? "" : picked })
            }
          >
            <SelectTrigger id={ids.category} className="w-full">
              <SelectValue>
                {props.categories.find((one) => one.value === draft.category)?.label ??
                  AVALON_MONEY_FORMS.expense.noCategory}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value={NONE}>{AVALON_MONEY_FORMS.expense.noCategory}</SelectItem>
              {props.categories.map((one) => (
                <SelectItem key={one.value} value={one.value}>
                  {one.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
      )}
      {/* A refusal about no one field sits last, right above Keep. */}
      <Problem text={fix.problem} seen />
      <ExpandedImageDialogHost threadKey={previewKey} />
    </FormDialog>
  );
}

/**
 * The bill itself above its form, so a missing figure is read off it while typing: a photo large
 * enough to read that opens the full picture on a tap, or a file's row that opens it.
 */
function BillPicture(props: {
  readonly view: AvalonBillRowView;
  readonly src: string | null;
  readonly original: string | null;
  readonly previewKey: string;
}) {
  const { view, src } = props;
  const name = avalonBillName(view.row);
  const opens = props.original ?? src;
  if (view.asFile)
    return (
      <a
        {...(opens === null ? {} : { href: opens, download: view.file.name })}
        aria-label={`Download ${name}`}
        aria-disabled={opens === null}
        className="flex min-w-0 items-center gap-2 py-1 text-sm text-foreground underline-offset-4 hover:underline"
      >
        <FileIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate">{name}</span>
      </a>
    );
  return src === null ? (
    <span className="block h-72 w-full rounded-lg border border-border/80 bg-muted" />
  ) : (
    <button
      type="button"
      aria-label={`Open ${name}`}
      onClick={() =>
        openExpandedImagePreview(props.previewKey, {
          images: [{ src: opens ?? src, name, mimeType: view.file.mimeType }],
          index: 0,
        })
      }
      className="block h-72 w-full shrink-0 cursor-zoom-in overflow-hidden rounded-lg border border-border/80 bg-muted outline-none ring-ring focus-visible:ring-2 focus-visible:ring-inset"
    >
      <AttachmentImage
        name={view.file.name}
        mimeType={view.picture.mimeType}
        src={src}
        alt={name}
        decoding="async"
        className="block size-full object-contain"
      />
    </button>
  );
}

/** A new expense typed by hand; the first one starts the company's Expenses list. */
export function AvalonNewExpenseDialog(
  props: AvalonWorkTarget & {
    readonly onOpenKey: (key: AvalonRecordKey) => void;
    readonly onClose: () => void;
    /** A bill Avalon couldn't read, typed by hand: its file as the receipt and what was read. */
    readonly start?: {
      readonly draft: Partial<AvalonExpenseDraft>;
      readonly receipt: AvalonFileRef;
    };
  },
) {
  const today = avalonWorkDayOf(new Date(useNowMinuteMs()));
  const [opened] = useState(() => ({ ...avalonExpenseDraft(today), ...props.start?.draft }));
  const [draft, setDraft] = useState<AvalonExpenseDraft>(opened);
  const [problem, setProblem] = useState<string | null>(null);
  const [requestId] = useState(randomUUID);
  const saving = useAvalonNewExpense(props);
  const m = useMessages();
  const picker = useRef<HTMLInputElement>(null);
  const attach = async (file: File) => {
    setProblem(null);
    const error = await saving.attach(m(AVALON_FILES.uploadFailed), async () => {
      const refused = avalonFilesUploadRefused([file], m);
      if (refused !== null) return refused;
      const held = new Set<string>();
      const release = () => {
        for (const id of held) releaseAttachmentUpload(id);
      };
      const failed = m(AVALON_FILES.uploadFailed);
      const uploaded = await uploadAvalonFile(props.environmentId, file, held, failed).catch(
        () => null,
      );
      if (uploaded === null) {
        release();
        return failed;
      }
      return { file: uploaded, release };
    });
    setProblem(error);
  };
  const currency = useAvalonHomeCurrency(props) ?? AVALON_DEFAULT_HOME_CURRENCY;
  const lists = useAvalonLists(props, { enabled: true });
  const directory = useAvalonWorkDirectory(props, true);
  const choices = avalonExpenseChoices(
    lists.state._tag === "ready"
      ? avalonListsOf(lists).find((one) => one.list === "expenses")
      : undefined,
    directory.names.people,
  );
  const files = useAvalonWorkFiles(props, "");
  const chatFiles = files.state._tag === "ready" ? files.state.files : [];
  // A bill's file may be in a chat this person isn't in; it is offered all the same.
  const start = props.start?.receipt;
  const held =
    start === undefined || chatFiles.some((file) => file.attachmentId === start.attachmentId)
      ? chatFiles
      : [start, ...chatFiles];
  const currencies = avalonBillCurrencies(currency, opened.currency);
  const ids = {
    what: useId(),
    amount: useId(),
    amountHint: useId(),
    currency: useId(),
    day: useId(),
    vendor: useId(),
    category: useId(),
    paidWith: useId(),
    fundedBy: useId(),
    receipt: useId(),
  };
  const slip = saving.slip(avalonExpenseAmountAbout(draft));
  const set = (patch: Partial<AvalonExpenseDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setProblem(null);
  };
  const save = async () => {
    const checked = avalonExpenseInput(props.orgId, draft, {
      currency,
      clientRequestId: requestId,
    });
    if (!checked.ok) return setProblem(checked.problem);
    setProblem(null);
    const key = await saving.save(checked.input, avalonExpenseAmountAbout(draft));
    if (key === null) return;
    props.onOpenKey(key);
    props.onClose();
  };
  const pick = (
    id: string,
    label: string,
    value: string,
    none: string,
    options: ReadonlyArray<{ readonly value: string; readonly label: string }>,
    onPick: (value: string) => void,
  ) => (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select
        value={value === "" ? NONE : value}
        onValueChange={(picked) => onPick(picked === NONE || picked === null ? "" : picked)}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue>{options.find((one) => one.value === value)?.label ?? none}</SelectValue>
        </SelectTrigger>
        <SelectPopup>
          <SelectItem value={NONE}>{none}</SelectItem>
          {options.map((one) => (
            <SelectItem key={one.value} value={one.value}>
              {one.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
  return (
    <FormDialog
      title={AVALON_MONEY_FORMS.expense.title}
      {...(choices.first ? { detail: AVALON_MONEY_FORMS.expense.firstList } : {})}
      typed={saving.receipt !== null || avalonExpenseTyped(draft, opened)}
      busy={saving.busy}
      discardTitle={AVALON_MONEY_FORMS.discard.expense}
      saveLabel={slip === null ? AVALON_MONEY_FORMS.expense.save : AVALON_AMOUNT_SLIP.save}
      onSave={() => void save()}
      onClose={props.onClose}
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={ids.what}>{AVALON_MONEY_FORMS.expense.what}</Label>
        <Input
          id={ids.what}
          maxLength={280}
          autoComplete="off"
          autoFocus
          placeholder={AVALON_MONEY_FORMS.expense.whatPlaceholder}
          value={draft.title}
          onChange={(event) => set({ title: event.target.value })}
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={ids.amount}>{AVALON_MONEY_FORMS.expense.amount}</Label>
          {/* No decimal keypad: the iPhone's has no minus, and a refund needs one. */}
          <Input
            id={ids.amount}
            autoComplete="off"
            placeholder={AVALON_MONEY_FORMS.expense.amountPlaceholder}
            aria-describedby={ids.amountHint}
            value={draft.amount}
            onChange={(event) => set({ amount: event.target.value })}
          />
          <p id={ids.amountHint} className="text-xs text-muted-foreground">
            {AVALON_MONEY_FORMS.expense.amountRefundHint}
          </p>
        </div>
        <CurrencyPick
          id={ids.currency}
          label={AVALON_MONEY_FORMS.expense.currency}
          value={draft.currency || currency}
          options={currencies}
          onPick={(picked) => set({ currency: picked === currency ? "" : picked })}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={ids.day}>{AVALON_MONEY_FORMS.expense.paidOn}</Label>
        <Input
          id={ids.day}
          type="date"
          value={draft.paidOn}
          onChange={(event) => set({ paidOn: event.target.value })}
        />
      </div>
      <Slip line={slip} />
      {draft.paidOn > today ? (
        <p className="text-xs text-muted-foreground">{AVALON_MONEY_FORMS.expense.paidOnHint}</p>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={ids.vendor}>{AVALON_MONEY_FORMS.expense.vendor}</Label>
        <Input
          id={ids.vendor}
          maxLength={200}
          autoComplete="off"
          value={draft.vendor}
          onChange={(event) => set({ vendor: event.target.value })}
        />
      </div>
      {choices.categories.length === 0 && choices.paidWith.length === 0 ? null : (
        <div className="grid grid-cols-2 gap-3">
          {choices.categories.length === 0
            ? null
            : pick(
                ids.category,
                AVALON_MONEY_FORMS.expense.category,
                draft.category,
                AVALON_MONEY_FORMS.expense.noCategory,
                choices.categories,
                (category) => set({ category }),
              )}
          {choices.paidWith.length === 0
            ? null
            : pick(
                ids.paidWith,
                AVALON_MONEY_FORMS.expense.paidWith,
                draft.paidWith,
                AVALON_MONEY_FORMS.expense.notSaid,
                choices.paidWith.map((value) => ({ value, label: value })),
                (paidWith) => set({ paidWith }),
              )}
        </div>
      )}
      {choices.fundedByNote === null ? null : (
        <p className="text-xs text-muted-foreground">{choices.fundedByNote}</p>
      )}
      {choices.fundedBy.length === 0 ? null : (
        <div className="flex flex-col gap-1.5">
          {pick(
            ids.fundedBy,
            AVALON_MONEY_FORMS.expense.fundedBy,
            draft.fundedBy,
            AVALON_MONEY_FORMS.expense.company,
            choices.fundedBy,
            (fundedBy) => set({ fundedBy }),
          )}
          {draft.fundedBy === "" ? null : (
            <span className="text-xs text-muted-foreground">
              {AVALON_MONEY_FORMS.expense.fundedByHint}
            </span>
          )}
        </div>
      )}
      {choices.receipt ? (
        <div className="flex flex-col gap-1.5">
          {saving.receipt !== null ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 break-all text-sm">{saving.receipt.name}</span>
              <Button
                type="button"
                variant="outline"
                disabled={saving.busy}
                onClick={saving.removeReceipt}
              >
                {m(AVALON_MONEY_FORMS.expense.removeReceipt)}
              </Button>
            </div>
          ) : (
            <>
              <input
                type="file"
                ref={picker}
                hidden
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file !== undefined) void attach(file);
                }}
              />
              <div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={saving.busy}
                  onClick={() => picker.current?.click()}
                >
                  <FileIcon />
                  {m(
                    saving.uploading
                      ? AVALON_FILES.uploading
                      : AVALON_MONEY_FORMS.expense.attachReceipt,
                  )}
                </Button>
              </div>
              {held.length === 0
                ? null
                : pick(
                    ids.receipt,
                    AVALON_MONEY_FORMS.expense.receipt,
                    draft.receipt ?? "",
                    AVALON_MONEY_FORMS.expense.noReceipt,
                    held
                      .slice(0, 30)
                      .map((file) => ({ value: file.attachmentId, label: file.name })),
                    (receipt) => set({ receipt: receipt === "" ? null : receipt }),
                  )}
              {held.length === 0 ? null : (
                <span className="text-xs text-muted-foreground">
                  {m(AVALON_MONEY_FORMS.expense.receiptHint)}
                </span>
              )}
            </>
          )}
          <span className="text-xs text-muted-foreground">
            {m(AVALON_MONEY_FORMS.expense.directHint)}
          </span>
        </div>
      ) : null}
      <Problem text={problem ?? saving.problem} />
    </FormDialog>
  );
}
