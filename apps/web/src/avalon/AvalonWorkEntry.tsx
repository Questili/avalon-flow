import { avalonEntryFacts } from "@t3tools/client-runtime/avalon/avalonAttention";
import { useGT, useMessages } from "gt-react";
import { weekStartsOn } from "../timestampFormat";
import { AvalonAsideNote } from "./AvalonAttention";
import { useAvalonAttention } from "./useAvalonAttention";
import { AvalonRecordFields } from "./space/RecordFields";
import { AvalonSinceLookedLine, scrollIntoViewRespectingMotion } from "./AvalonSinceLookedLine";
import type { AvalonSinceLookedView } from "@t3tools/client-runtime/avalon/avalonSinceLooked";
import { avalonPersonChoices } from "@t3tools/client-runtime/avalon/avalonMoneyForms";
import { useAvalonOpensClients } from "./useAvalonOwnerLevel";
import { AVALON_DEFAULT_HOME_CURRENCY } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { avalonHasNotesHistory } from "@t3tools/client-runtime/avalon/avalonTemplates";
import { avalonAskRecordRef } from "@t3tools/client-runtime/avalon/avalonAskRecord";
import {
  AVALON_FIELD_FILES_MAX,
  AVALON_YES_NO,
  AVALON_LISTS,
  avalonEntryPrivateLine,
  avalonEntryWhoSees,
  avalonAmountCheck,
  avalonFieldCheck,
  avalonListEntryView,
  avalonPaymentCheck,
  avalonSuggestion,
  type AvalonListEntryView,
  type AvalonListFieldView,
  type AvalonPaymentDraft,
} from "@t3tools/client-runtime/avalon/avalonLists";
import { avalonListVoidText } from "@t3tools/client-runtime/avalon/avalonListColumnCopy";
import {
  AVALON_ENTRY_SHARE,
  avalonWorkDayOf,
  avalonWorkDueChoices,
  type AvalonWorkItemView,
} from "@t3tools/client-runtime/avalon/avalonWork";
import {
  AVALON_QUOTES_LIST,
  avalonQuoteRow,
} from "@t3tools/client-runtime/avalon/avalonMoneyAnswers";
import { AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import {
  AVALON_CREDIT_NOTES_LIST,
  AVALON_INVOICE_NUMBER_FIELD,
  AVALON_INVOICES,
  avalonCreditNoteView,
  avalonInvoiceView,
  avalonIsCreditNote,
  avalonIsInvoice,
  avalonInvoiceFileDoc,
  avalonInvoiceDraftNote,
  avalonInvoiceDue,
  avalonInvoiceHead,
  avalonInvoiceHistoryFold,
  avalonIssuedAmountQuestion,
  avalonPaymentSaveLabel,
  avalonPaymentStart,
  AVALON_INVOICE_PAGE,
} from "@t3tools/client-runtime/avalon/avalonInvoices";
import type {
  AvalonFieldValue,
  AvalonFileRef,
  AvalonMoney,
  AvalonRecordDetail,
  AvalonRecordKey,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import {
  CheckIcon,
  ChevronDownIcon,
  FileIcon,
  FileTextIcon,
  MessageSquareIcon,
  PlusIcon,
  RepeatIcon,
  XIcon,
} from "lucide-react";
import { type ComponentProps, useId, useRef, useState } from "react";

import { useAssetUrls } from "../assets/assetUrls";
import {
  ExpandedImageDialogHost,
  openExpandedImagePreview,
} from "../components/chat/ExpandedImageDialog";
import { AttachmentImage } from "../components/media/AttachmentImage";
import { Alert, AlertDescription } from "../components/ui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Calendar } from "../components/ui/calendar";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../components/ui/menu";
import { cn, randomUUID } from "../lib/utils";
import {
  AvalonInvoiceActions,
  AvalonInvoiceCreditOffer,
  AvalonMakeDocumentStep,
  AvalonQuoteActions,
  AvalonInvoiceDocuments,
  AvalonInvoiceFigures,
  AvalonInvoiceSent,
  AvalonInvoicePayments,
  AvalonMoneyActionNotice,
} from "./AvalonInvoice";
import { AvalonCreditNoteActions, AvalonCreditNoteDraftForm } from "./AvalonCreditNote";
import { AvalonSuggestionKeep } from "./AvalonMoneySuggested";
import { AvalonInvoiceCurrency } from "./AvalonMoneyEstimate";
import { AvalonNotesVersions } from "./AvalonConfirm";
import { AvalonEntryFilePicker, AvalonEntryPick, AvalonEntryText } from "./AvalonWorkEntryEdit";
import type { AvalonItemFrame } from "./AvalonWorkItemSheet";
import { AvalonCountryFirstField } from "./AvalonCountryFirst";
import { AvalonWorkPrivateMark, AvalonWorkSection as Section } from "./AvalonWorkParts";
import { AvalonWorkShareRow } from "./AvalonWorkShareRow";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
import { AvalonWorkStateIcon } from "./AvalonWorkStateIcon";
import { avalonClient } from "./avalonClient";
import { useAvalonInvoicePdf } from "./useAvalonInvoicePdf";
import {
  avalonListsOf,
  useAvalonAskAgent,
  useAvalonEntryChanges,
  useAvalonPaymentOwed,
  useAvalonListContext,
  useAvalonLists,
  useAvalonMoneyActions,
  useAvalonRates,
} from "./useAvalonMoney";
import {
  avalonWorkChoicesAtom,
  type AvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./useAvalonWork";
import { useAvalonSectionNamed, useAvalonSectionOn, useAvalonShell } from "./useAvalonShell";
import { avalonListCanBeSection } from "@t3tools/client-runtime/avalon/avalonShell";
import {
  AVALON_BILL_TO,
  avalonBilledName,
  avalonBillToFieldPatch,
  avalonUseClientInstead,
} from "@t3tools/client-runtime/avalon/avalonBillTo";

const isImage = (file: AvalonFileRef) => file.mimeType.startsWith("image/");

/** An entry's files: a photo opens large, anything else downloads. */
function EntryFiles(
  props: AvalonWorkTarget & {
    readonly files: ReadonlyArray<AvalonFileRef>;
    readonly previewKey: string;
    /** Takes the file off the entry; the file itself stays in its chat. */
    readonly onRemove?: ((file: AvalonFileRef) => void) | undefined;
  },
) {
  const { files } = props;
  const urls = useAssetUrls(
    props.environmentId,
    files.map((file) => ({
      _tag: "attachment" as const,
      attachmentId: file.attachmentId,
      fileName: file.name,
      mimeType: file.mimeType,
    })),
  );
  const images = files.flatMap((file, index) => {
    const src = urls[index];
    return isImage(file) && src != null
      ? [{ id: file.attachmentId, src, name: file.name, mimeType: file.mimeType }]
      : [];
  });
  return (
    <ul className="flex flex-wrap gap-2">
      {files.map((file, index) => {
        const src = urls[index] ?? null;
        const at = images.findIndex((image) => image.id === file.attachmentId);
        return (
          <li key={file.attachmentId} className="relative min-w-0">
            {props.onRemove === undefined ? null : (
              <div className="absolute -end-2 -top-2 z-10">
                <Button
                  size="icon-xs"
                  variant="outline"
                  aria-label={`${AVALON_LISTS.entry.removeFile} ${file.name}`}
                  onClick={() => props.onRemove?.(file)}
                >
                  <XIcon />
                </Button>
              </div>
            )}
            {isImage(file) && src !== null ? (
              <button
                type="button"
                aria-label={`Open ${file.name}`}
                onClick={() =>
                  openExpandedImagePreview(props.previewKey, {
                    images: images.map(({ id: _id, ...image }) => image),
                    index: Math.max(at, 0),
                  })
                }
                className="block size-24 cursor-zoom-in overflow-hidden rounded-lg border border-border/80 outline-none ring-ring focus-visible:ring-2 focus-visible:ring-inset"
              >
                <AttachmentImage
                  name={file.name}
                  mimeType={file.mimeType}
                  src={src}
                  alt={file.name}
                  decoding="async"
                  className="block size-full object-cover"
                />
              </button>
            ) : (
              <a
                {...(src === null ? {} : { href: src, download: file.name })}
                aria-disabled={src === null}
                className="flex max-w-56 items-center gap-2 rounded-md border border-border/80 px-2 py-1.5 text-sm text-foreground outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
              >
                <FileIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span className="truncate">{file.name}</span>
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** One of the entry's two dates as its own control: the days people pick, any other day, or none. */
function DayMenu(props: {
  readonly label: string;
  readonly text: string | null;
  readonly day: string | null;
  readonly now: Date;
  readonly zone: string | null;
  readonly disabled: boolean;
  readonly onPick: (day: string | null) => void;
}) {
  const m = useMessages();
  const picked = props.day === null ? undefined : new Date(`${props.day}T00:00:00`);
  const shown = props.text ?? m(AVALON_LISTS.entry.noDate);
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="xs"
            variant="outline"
            disabled={props.disabled}
            aria-label={`${props.label}: ${shown}. Change`}
          />
        }
      >
        {shown}
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuPopup align="start">
        {avalonWorkDueChoices(props.now, props.zone).map((choice) => (
          <MenuItem
            key={choice.day}
            disabled={choice.day === props.day}
            onClick={() => props.onPick(choice.day)}
          >
            {choice.label}
          </MenuItem>
        ))}
        <MenuSub>
          <MenuSubTrigger>{AVALON_WORK_COPY.pickDate}</MenuSubTrigger>
          <MenuSubPopup>
            <Calendar
              mode="single"
              {...(weekStartsOn === undefined ? {} : { weekStartsOn })}
              selected={picked}
              defaultMonth={picked ?? props.now}
              onSelect={(date) => {
                if (date !== undefined) props.onPick(avalonWorkDayOf(date));
              }}
            />
          </MenuSubPopup>
        </MenuSub>
        {props.text === null ? null : (
          <>
            <MenuSeparator />
            <MenuItem onClick={() => props.onPick(null)}>{m(AVALON_LISTS.entry.noDate)}</MenuItem>
          </>
        )}
      </MenuPopup>
    </Menu>
  );
}

/** Money that came in against the entry: how much, when, and a word about how. */
function PaymentForm(props: {
  readonly entry: AvalonListEntryView;
  readonly today: string;
  readonly busy: boolean;
  readonly onSave: (
    draft: AvalonPaymentDraft,
    form: { readonly owed: AvalonMoney | undefined; readonly clientRequestId: string },
  ) => Promise<{ readonly ok: boolean; readonly moved: boolean }>;
  readonly onCancel: () => void;
}) {
  const left = props.entry.balance?.left ?? null;
  const { owed, tell } = useAvalonPaymentOwed(left);
  const [clientRequestId] = useState(randomUUID);
  const [typed, setDraft] = useState<AvalonPaymentDraft>({
    amount: "",
    paidOn: props.today,
    note: "",
    tds: "",
  });
  // Until an amount is typed, it is what is still owed; a part payment is typed over it.
  const [amountTyped, setAmountTyped] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const ids = { amount: useId(), day: useId(), note: useId(), tds: useId() };
  if (left === null) return null;
  const draft = amountTyped
    ? typed
    : { ...typed, amount: avalonPaymentStart(left, props.today).amount };
  return (
    <form
      className="flex flex-col gap-3 rounded-lg border border-border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        const checked = avalonPaymentCheck(draft, left, props.entry.balance?.owed);
        if (!checked.ok) return setProblem(checked.problem);
        setProblem(null);
        void props.onSave(draft, { owed, clientRequestId }).then((saved) => {
          if (saved.ok) props.onCancel();
          else if (saved.moved) tell();
        });
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={ids.amount}>{AVALON_LISTS.entry.payAmount}</Label>
          <Input
            id={ids.amount}
            inputMode="decimal"
            autoComplete="off"
            autoFocus
            value={draft.amount}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => {
              setAmountTyped(true);
              setDraft({ ...draft, amount: event.target.value });
            }}
          />
          <span className="text-xs text-muted-foreground">{AVALON_INVOICE_PAGE.payNoteFull}</span>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={ids.day}>{AVALON_LISTS.entry.payDay}</Label>
          <Input
            id={ids.day}
            type="date"
            max={props.today}
            value={draft.paidOn}
            onChange={(event) => setDraft({ ...draft, paidOn: event.target.value })}
          />
        </div>
      </div>
      {props.entry.takesTds ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={ids.tds}>{AVALON_LISTS.entry.payTds}</Label>
          <Input
            id={ids.tds}
            inputMode="decimal"
            autoComplete="off"
            placeholder={AVALON_INVOICE_PAGE.tdsNone}
            value={draft.tds}
            onChange={(event) => setDraft({ ...draft, tds: event.target.value })}
          />
        </div>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={ids.note}>{AVALON_LISTS.entry.payNote}</Label>
        <Input
          id={ids.note}
          maxLength={500}
          autoComplete="off"
          placeholder={AVALON_LISTS.entry.payNotePlaceholder}
          value={draft.note}
          onChange={(event) => setDraft({ ...draft, note: event.target.value })}
        />
      </div>
      {problem === null ? null : (
        <Alert variant="error">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      )}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={props.busy}
          onClick={props.onCancel}
        >
          {AVALON_WORK_COPY.cancel}
        </Button>
        <Button type="submit" size="sm" disabled={props.busy} aria-busy={props.busy}>
          {avalonPaymentSaveLabel(draft, left)}
        </Button>
      </div>
    </form>
  );
}

type Choice = { readonly value: string; readonly label: string };
type Ref = { readonly recordId: string; readonly key: AvalonRecordKey; readonly name: string };

/** One of the list's own details with the control its type calls for, saved as it is changed. */
function FieldEdit(
  props: AvalonWorkTarget & {
    readonly field: AvalonListFieldView;
    readonly currency: string;
    readonly busy: boolean;
    readonly now: Date;
    readonly zone: string | null;
    readonly previewKey: string;
    readonly people: ReadonlyArray<Choice>;
    readonly clients: ReadonlyArray<Ref>;
    readonly projects: ReadonlyArray<Ref>;
    readonly onSet: (value: AvalonFieldValue | null) => Promise<boolean>;
    readonly onEdit: (value: AvalonFieldValue | null) => Promise<string | null>;
    readonly onOpenClient: (key: AvalonRecordKey) => void;
    readonly onOpenProject: (key: AvalonRecordKey) => void;
  },
) {
  const { field, busy } = props;
  const [picking, setPicking] = useState(false);
  const current = typeof field.value === "string" ? field.value : null;
  switch (field.type) {
    case "yesno":
      return (
        <AvalonEntryPick
          label={field.label}
          shown={field.text}
          current={current}
          disabled={busy}
          choices={AVALON_YES_NO}
          onPick={(value) => void props.onSet(value)}
        />
      );
    case "text":
    case "number":
    case "money": {
      const edit = (
        <AvalonEntryText
          label={field.label}
          shown={field.text}
          draft={field.draft}
          numeric={field.type === "money" || field.type === "number"}
          {...(field.type === "money" ? { placeholder: AVALON_LISTS.entry.amountPlaceholder } : {})}
          disabled={busy}
          onSave={async (text) => {
            const checked = avalonFieldCheck(field, text, props.currency);
            return checked.ok ? props.onEdit(checked.value) : checked.problem;
          }}
        />
      );
      return field.type === "money" ? (
        <AvalonCountryFirstField environmentId={props.environmentId} label={field.label}>
          {edit}
        </AvalonCountryFirstField>
      ) : (
        edit
      );
    }
    case "date":
      return (
        <DayMenu
          label={field.label}
          text={field.text}
          day={current}
          now={props.now}
          zone={props.zone}
          disabled={busy}
          onPick={(day) => void props.onSet(day)}
        />
      );
    case "choice":
    case "person":
      return (
        <AvalonEntryPick
          label={field.label}
          shown={field.text}
          current={current}
          disabled={busy}
          choices={
            field.type === "person"
              ? avalonPersonChoices(field.key, props.people)
              : field.choices.map((choice) => ({ value: choice, label: choice }))
          }
          onPick={(value) => void props.onSet(value)}
        />
      );
    case "link": {
      const { opens } = field;
      return (
        <div className="flex flex-wrap items-center gap-1">
          <AvalonEntryPick
            label={field.label}
            shown={field.text}
            current={current}
            disabled={busy}
            choices={(field.link === "projects" ? props.projects : props.clients).map((row) => ({
              value: row.recordId,
              label: row.name,
            }))}
            onPick={(value) => void props.onSet(value)}
          />
          {opens === null ? null : (
            <Button
              size="xs"
              variant="ghost"
              onClick={() =>
                opens.list === "projects"
                  ? props.onOpenProject(opens.key)
                  : props.onOpenClient(opens.key)
              }
            >
              Open
            </Button>
          )}
        </div>
      );
    }
    case "file": {
      const ids = field.files.map((file) => file.attachmentId);
      return (
        <>
          {field.files.length === 0 ? null : (
            <EntryFiles
              {...props}
              files={field.files}
              onRemove={(file) =>
                void props.onSet(
                  ids.length === 1 ? null : ids.filter((id) => id !== file.attachmentId),
                )
              }
            />
          )}
          {ids.length >= AVALON_FIELD_FILES_MAX ? null : (
            <Button size="xs" variant="outline" disabled={busy} onClick={() => setPicking(true)}>
              <PlusIcon />
              {AVALON_LISTS.entry.addFile}
            </Button>
          )}
          {picking ? (
            <AvalonEntryFilePicker
              environmentId={props.environmentId}
              orgId={props.orgId}
              label={field.label}
              held={ids}
              onClose={() => setPicking(false)}
              onPick={(file) => {
                setPicking(false);
                void props.onSet([...ids, file.attachmentId]);
              }}
            />
          ) : null}
        </>
      );
    }
  }
}

/**
 * An entry of any list beside the page: every field by its type, its files, what repeats, and
 * for an entry that takes payments, what came in and what is left. The quick taps are here;
 * anything else is a message to an agent.
 */
export function AvalonListEntry(
  props: AvalonWorkTarget & {
    readonly frame: AvalonItemFrame;
    readonly item: AvalonRecordDetail;
    /** The same entry as a task reads it: its notes, links, history and privacy. */
    readonly view: AvalonWorkItemView;
    readonly directory: AvalonWorkDirectory;
    readonly now: Date;
    readonly links: React.ReactNode;
    /** Giving it to someone, where the host lets this reader; shown on a company's own list. */
    readonly give?: React.ReactNode;
    /** That its section is off, for an entry opened by its link; null while it is on. */
    readonly offLine?: string | null;
    readonly sinceLooked?: AvalonSinceLookedView | null;
    readonly onOpenClient: (key: AvalonRecordKey) => void;
    readonly onOpenProject: (key: AvalonRecordKey) => void;
    readonly onOpenDoc: (key: AvalonRecordKey) => void;
    readonly onOpenKey: (key: AvalonRecordKey) => void;
  },
) {
  const { item, view, environmentId, frame: Frame } = props;
  const gt = useGT();
  const m = useMessages();
  const clientsOn = useAvalonSectionOn(environmentId, "clients");
  const named = useAvalonSectionNamed(environmentId);
  const shell = useAvalonShell(environmentId);
  // Clients off: an entry's client and project are names alone, with no link or picker.
  const billing = clientsOn;
  const opensClients = useAvalonOpensClients(environmentId) && billing;
  const [naming, setNaming] = useState(false);
  const historyRef = useRef<HTMLDivElement>(null);
  const lists = useAvalonLists(props, { enabled: true, archived: true });
  const context = useAvalonListContext(props, props.directory);
  const def = avalonListsOf(lists).find((one) => one.list === item.list) ?? null;
  const entry = avalonListEntryView(item, def, context, m);
  const said = avalonEntryFacts(useAvalonAttention(props)).get(item.key);
  const invoice = avalonIsInvoice(item)
    ? avalonInvoiceView(item, def, props.now, props.directory.names)
    : null;
  const quote = item.list === AVALON_QUOTES_LIST ? avalonQuoteRow(item, null, props.now) : null;
  const creditNote = avalonIsCreditNote(item) ? avalonCreditNoteView(item) : null;
  const pdf = useAvalonInvoicePdf(environmentId, props.orgId, invoice ?? creditNote);
  const creditNoteLocked = creditNote !== null && creditNote.state !== "draft";
  const money = useAvalonMoneyActions(props);
  const rates = useAvalonRates(props, invoice !== null || quote !== null);
  const changes = useAvalonEntryChanges(props, item.key);
  const agent = useAvalonAskAgent(props);
  const mayUpdate = useAtomValue(avalonClient.workUpdate.permissionAtom(environmentId));
  const ownerLevel = useAvalonOwnerLevel(environmentId);
  const whoSees = avalonEntryWhoSees(item, def, shell, ownerLevel);
  // A project's lead drafts its entries' words and figures (`can.edit`); state, files and the
  // rest are owner-level, which the host says by letting this reader set its client.
  const canChange = mayUpdate && view.can.party && !creditNoteLocked;
  const canDraft = mayUpdate && view.can.edit && !creditNoteLocked;
  // A company's own list: its status and who has it, as far as the host lets this reader.
  const ownList = def !== null && avalonListCanBeSection({ ...def, archivedAt: null });
  const moves = canChange || (ownList && mayUpdate && view.can.states.length > 0);
  const give = ownList ? (props.give ?? null) : null;
  // Recording a payment is its own gate: a teammate keeping the books has it without `canChange`.
  const canPay = useAtomValue(avalonClient.workPaymentRecord.permissionAtom(environmentId));
  const [paying, setPaying] = useState(false);
  const [draftingCreditNote, setDraftingCreditNote] = useState(false);
  const [takingBack, setTakingBack] = useState<string | null>(null);
  // The amount box waits on this question's answer: the reason it wasn't saved, or null.
  const [askingAmount, setAskingAmount] = useState<{
    readonly question: NonNullable<ReturnType<typeof avalonIssuedAmountQuestion>>;
    readonly save: () => Promise<string | null>;
    readonly done: (failed: string | null) => void;
  } | null>(null);
  // Make invoice and Make its PDF are a step of this sheet, never a dialog over it.
  const [making, setMaking] = useState<"invoice" | "pdf" | null>(null);
  const today = avalonWorkDayOf(props.now);
  const previewKey = `avalon-entry:${environmentId}:${item.key}`;
  const { busy } = changes;
  const pay: ComponentProps<typeof PaymentForm>["onSave"] = (draft, form) => {
    const checked =
      entry.balance === null
        ? null
        : avalonPaymentCheck(draft, entry.balance.left, entry.balance.owed);
    if (checked === null || !checked.ok) return Promise.resolve({ ok: false, moved: false });
    return changes.pay(
      {
        amount: checked.amount,
        ...(checked.tds === undefined ? {} : { tds: checked.tds }),
        paidOn: draft.paidOn,
        ...(draft.note.trim() === "" ? {} : { note: draft.note.trim() }),
        ...form,
      },
      m,
    );
  };
  const draftNote = avalonInvoiceDraftNote(item, invoice, def);
  // A draft invoice takes no payment: it says what Issue does, under its amount. Any invoice is
  // paid only through Record payment, which covers a part and the whole.
  const finish = invoice !== null ? null : entry.finish;
  const recordsPayment =
    invoice !== null && draftNote === null && entry.finish?.pays != null && entry.balance !== null;
  const invoiceHead = invoice === null ? null : avalonInvoiceHead(invoice, avalonBilledName(item));
  const due = invoice === null ? null : avalonInvoiceDue(item, invoice);
  const [historyOpen, setHistoryOpen] = useState(false);
  // The entry's amount, as the headline, or as a row where an invoice leads with what is due.
  const amountBlock = (headline: boolean) =>
    amountEdit !== null && canDraft ? (
      <AvalonCountryFirstField environmentId={environmentId} label={AVALON_LISTS.entry.amount}>
        <div>
          <AvalonEntryText
            headline={headline}
            numeric
            label={AVALON_LISTS.entry.amount}
            shown={entry.amount}
            draft={amountEdit.draft}
            placeholder={AVALON_LISTS.entry.amountPlaceholder}
            disabled={busy}
            ask={changes.ask}
            onSave={async (text) => {
              const checked = avalonAmountCheck(
                text,
                amountEdit.currency,
                amountEdit.received,
                amountEdit.belowZero,
              );
              if (!checked.ok) return checked.problem;
              const save = () => changes.edit(item.rev, { amount: checked.value }, text.trim());
              const question = avalonIssuedAmountQuestion(item, checked.value, shell);
              if (question === null) return save();
              return new Promise<string | null>((done) =>
                setAskingAmount({ question, save, done }),
              );
            }}
          />
        </div>
      </AvalonCountryFirstField>
    ) : entry.amount === null ? null : (
      <p
        className={
          headline
            ? "text-2xl font-semibold tracking-tight text-foreground tabular-nums"
            : "text-sm text-foreground tabular-nums"
        }
      >
        {entry.amount}
      </p>
    );
  const stateItems = entry.states
    .filter((choice) => canChange || choice.current || view.can.states.includes(choice.state))
    .map((choice) => (
      <MenuItem
        key={choice.state}
        disabled={choice.current}
        onClick={() => void changes.update(item.rev, { state: choice.state })}
      >
        <AvalonWorkStateIcon state={choice.state} />
        {choice.label}
      </MenuItem>
    ));
  const history =
    invoice === null
      ? { shown: view.history, earlier: null, hide: null }
      : avalonInvoiceHistoryFold(view.history, historyOpen);
  const { amountEdit } = entry;
  const held = Option.getOrNull(AsyncResult.value(useAtomValue(avalonWorkChoicesAtom(props))));
  const clients = held?.clients ?? [];
  const projects = held?.projects ?? [];
  const { names } = props.directory;
  const people = [
    ...[...names.people].map(([id, name]) => ({ value: `person:${id}`, label: name })),
    ...[...names.agents]
      .filter(([id]) => names.retired?.has(id) !== true)
      .map(([id, name]) => ({ value: `agent:${id}`, label: name })),
  ];
  const open = (fact: AvalonListEntryView["facts"][number]) =>
    fact.opens === null || !billing || (fact.id !== "project" && !opensClients)
      ? null
      : fact.id === "project"
        ? () => props.onOpenProject(fact.opens!)
        : () => props.onOpenClient(fact.opens!);
  if (making !== null)
    return (
      <AvalonMakeDocumentStep
        {...props}
        itemKey={item.key}
        list={
          def?.list ??
          (creditNote !== null
            ? AVALON_CREDIT_NOTES_LIST
            : making === "pdf"
              ? "quotes"
              : "invoices")
        }
        {...(making === "pdf" ? { title: AVALON_INVOICES.makePdf } : {})}
        currency={item.amount?.currency ?? def?.currency ?? AVALON_DEFAULT_HOME_CURRENCY}
        actions={money}
        party={item.party ?? null}
        backLabel={invoice?.heading ?? creditNote?.heading ?? item.title}
        onClose={() => setMaking(null)}
      />
    );
  const shownFields = entry.fields.filter(
    (field) =>
      (invoice === null && creditNote === null) || field.key !== AVALON_INVOICE_NUMBER_FIELD,
  );
  // On an expense, its own details fold away under Details; the vendor and receipt stay in view.
  const isFoldedField = (field: (typeof shownFields)[number]) =>
    item.list === "expenses" && field.type !== "file" && field.key !== "vendor";
  const foldedFields = shownFields.filter(isFoldedField);
  const fieldRow = (field: (typeof shownFields)[number]) => (
    <div key={field.key} className="contents">
      <dt className="flex items-center gap-1.5 self-start pt-0.5 text-muted-foreground">
        {field.label}
        {field.private ? <AvalonWorkPrivateMark /> : null}
      </dt>
      <dd className="flex min-w-0 flex-col items-start gap-1.5 text-foreground">
        <InvoiceFileDoc
          doc={avalonInvoiceFileDoc(field, invoice ?? creditNote, pdf)}
          onOpenDoc={props.onOpenDoc}
        />
        {canDraft &&
        !field.retired &&
        (canChange || field.type !== "file") &&
        !(creditNote !== null && field.key === "invoice") &&
        !(item.list === "receipts" && field.key === AVALON_INVOICE_NUMBER_FIELD) ? (
          <FieldEdit
            {...props}
            field={field}
            currency={amountEdit?.currency ?? def?.currency ?? AVALON_DEFAULT_HOME_CURRENCY}
            busy={busy}
            zone={names.zone}
            previewKey={previewKey}
            people={people}
            clients={clients}
            projects={projects}
            onSet={(value) => changes.update(item.rev, { fields: { [field.key]: value } })}
            onEdit={(value) => changes.edit(item.rev, { fields: { [field.key]: value } })}
          />
        ) : creditNote !== null && field.key === "invoice" && creditNote.invoiceKey !== null ? (
          <div>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => props.onOpenKey(creditNote.invoiceKey!)}
            >
              {creditNote.invoiceName ?? field.text}
            </Button>
          </div>
        ) : field.files.length > 0 ? (
          <EntryFiles {...props} files={field.files} previewKey={previewKey} />
        ) : field.opens !== null && (field.opens.list === "projects" || opensClients) ? (
          <div>
            <Button
              size="xs"
              variant="ghost"
              onClick={() =>
                field.opens?.list === "projects"
                  ? props.onOpenProject(field.opens.key)
                  : field.opens === null
                    ? undefined
                    : props.onOpenClient(field.opens.key)
              }
            >
              {field.text}
            </Button>
          </div>
        ) : (
          <span
            className={cn("whitespace-pre-wrap", field.text === null && "text-muted-foreground")}
          >
            {field.text ?? "–"}
          </span>
        )}
        {field.retired ? (
          <span className="text-xs text-muted-foreground">{AVALON_LISTS.entry.retiredField}</span>
        ) : null}
      </dd>
    </div>
  );
  const details = (
    <>
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm">
        {entry.dateLabel === null ? null : (
          <>
            <dt className="text-muted-foreground">{entry.dateLabel}</dt>
            <dd className="flex min-w-0 items-center text-foreground">
              {canChange ? (
                <DayMenu
                  label={entry.dateLabel}
                  text={entry.date}
                  day={entry.dateDay}
                  now={props.now}
                  zone={names.zone}
                  disabled={busy}
                  onPick={(day) =>
                    void changes.update(
                      item.rev,
                      day === null ? { dateAt: null } : { dateAt: day, dateAllDay: true },
                    )
                  }
                />
              ) : (
                (entry.date ?? m(AVALON_LISTS.entry.noDate))
              )}
            </dd>
          </>
        )}
        {entry.dueLabel === null ? null : (
          <>
            <dt className="text-muted-foreground">{entry.dueLabel}</dt>
            <dd className="flex min-w-0 items-center text-foreground">
              {canChange && !entry.closed ? (
                <DayMenu
                  label={entry.dueLabel}
                  text={entry.due}
                  day={entry.dueDay}
                  now={props.now}
                  zone={names.zone}
                  disabled={busy}
                  onPick={(day) =>
                    void changes.update(
                      item.rev,
                      day === null ? { dueAt: null } : { dueAt: day, dueAllDay: true },
                    )
                  }
                />
              ) : (
                (entry.due ?? m(AVALON_LISTS.entry.noDate))
              )}
            </dd>
          </>
        )}
        {entry.facts
          .map((said) => ({
            ...said,
            label: said.id === "party" ? named(said.label) : said.label,
          }))
          .map((fact) => {
            const { billTo } = entry;
            if (
              fact.id === "party" &&
              billTo !== null &&
              item.party === undefined &&
              (billTo.typed || naming || !clientsOn)
            )
              return (
                <BillToRows
                  key={fact.id}
                  billTo={billTo}
                  canName={canDraft && billTo.editable}
                  canUseClient={canChange && billTo.editable && clientsOn && billTo.typed}
                  useClientLabel={named(AVALON_BILL_TO.useClient)}
                  opening={naming}
                  busy={busy}
                  clients={clients.map((row) => ({ value: row.key, label: row.name }))}
                  onSave={async (key, value) => {
                    const failed = await changes.edit(item.rev, {
                      fields: avalonBillToFieldPatch(key, value),
                    });
                    if (failed === null) setNaming(false);
                    return failed;
                  }}
                  onCancelName={() => setNaming(false)}
                  onUseClient={(key) => void changes.update(item.rev, avalonUseClientInstead(key))}
                />
              );
            const opens = open(fact);
            const picks =
              canChange &&
              fact.id !== "owner" &&
              !(creditNote !== null && fact.id === "party") &&
              (fact.id === "category" || billing);
            const offersName =
              fact.id === "party" &&
              billTo !== null &&
              item.party === undefined &&
              canDraft &&
              billTo.editable;
            if (!picks && fact.value === null) return null;
            return (
              <div key={fact.id} className="contents">
                <dt className="text-muted-foreground">{fact.label}</dt>
                <dd className="flex min-w-0 flex-wrap items-center gap-1 text-foreground">
                  {picks ? (
                    <AvalonEntryPick
                      label={fact.label}
                      shown={fact.value}
                      current={fact.current}
                      disabled={busy}
                      choices={
                        fact.id === "category"
                          ? fact.choices
                          : (fact.id === "project" ? projects : clients).map((row) => ({
                              value: row.key,
                              label: row.name,
                            }))
                      }
                      onPick={(value) =>
                        void changes.update(
                          item.rev,
                          fact.id === "category"
                            ? { listCategory: value as never }
                            : fact.id === "project"
                              ? { project: value }
                              : { party: value },
                        )
                      }
                    />
                  ) : opens === null ? (
                    <span className="truncate">{fact.value}</span>
                  ) : null}
                  {opens === null ? null : (
                    <Button size="xs" variant="ghost" className="max-w-full" onClick={opens}>
                      <span className="truncate">{picks ? "Open" : fact.value}</span>
                    </Button>
                  )}
                  {offersName ? (
                    <Button size="xs" variant="ghost" onClick={() => setNaming(true)}>
                      {AVALON_BILL_TO.byName}
                    </Button>
                  ) : null}
                </dd>
              </div>
            );
          })}
        {entry.repeat === null ? null : (
          <>
            <dt className="text-muted-foreground">{m(AVALON_LISTS.entry.repeats)}</dt>
            <dd className="flex min-w-0 flex-wrap items-center gap-2 text-foreground">
              <span className="inline-flex items-center gap-1.5">
                <RepeatIcon aria-hidden className="size-3.5 text-muted-foreground" />
                {entry.repeat}
              </span>
              {canChange ? (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void changes.update(item.rev, { repeat: null })}
                >
                  {AVALON_LISTS.entry.stopRepeat}
                </Button>
              ) : null}
            </dd>
          </>
        )}
        {shownFields.filter((field) => !isFoldedField(field)).map(fieldRow)}
      </dl>
      {view.privacy.private && ownerLevel && !view.shared ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <AvalonWorkPrivateMark />
          {avalonEntryPrivateLine(item.owner, props.directory.names)}
        </p>
      ) : null}
      {whoSees !== null ? (
        <p className="text-xs text-muted-foreground">{whoSees.line}</p>
      ) : view.can.share ? (
        <AvalonWorkShareRow
          environmentId={environmentId}
          orgId={props.orgId}
          itemKey={item.key}
          shared={view.shared}
          disabled={busy}
          copy={AVALON_ENTRY_SHARE}
        />
      ) : null}
    </>
  );
  return (
    <>
      <Frame.Header>
        <div className="flex flex-col gap-1 pe-8">
          <Frame.Description>{invoiceHead?.quiet ?? entry.heading}</Frame.Description>
          <Frame.Title>{invoiceHead?.title ?? creditNote?.heading ?? item.title}</Frame.Title>
          <AvalonAsideNote {...props} record={item.key} names={props.directory.names} />
          <AvalonSinceLookedLine
            view={props.sinceLooked ?? null}
            onOpen={() => scrollIntoViewRespectingMotion(historyRef.current)}
          />
          {props.offLine == null ? null : (
            <p role="note" className="text-pretty text-sm text-muted-foreground">
              {props.offLine}
            </p>
          )}
        </div>
      </Frame.Header>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pb-5">
        <div className="flex flex-col gap-3">
          {due === null ? (
            amountBlock(true)
          ) : (
            <div className="flex flex-col gap-0.5">
              <p className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                {due.figure}{" "}
                <span className="text-sm font-normal text-muted-foreground">
                  {AVALON_INVOICE_PAGE.due}
                </span>
              </p>
              {entry.due === null ? null : (
                <p
                  className={cn(
                    "text-sm",
                    entry.late ? "text-destructive-foreground" : "text-muted-foreground",
                  )}
                >
                  {AVALON_INVOICE_PAGE.dueLine(entry.due, entry.late)}
                </p>
              )}
              {due.line === null ? null : (
                <p className="text-sm text-muted-foreground tabular-nums">{due.line}</p>
              )}
            </div>
          )}
          {draftNote === null || invoice === null ? null : (
            <p className="text-sm text-muted-foreground">
              {AVALON_INVOICE_PAGE.issueLine(invoice.prefix)}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2 text-sm text-foreground">
            {moves && quote === null && creditNote === null && stateItems.length > 1 ? (
              <Menu>
                <MenuTrigger
                  disabled={busy}
                  aria-label={gt`Change status: ${{ state: entry.stateLabel }}`}
                  render={
                    <button
                      type="button"
                      className="inline-flex items-center gap-2 rounded-md outline-none hover:text-foreground/80 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                    />
                  }
                >
                  <AvalonWorkStateIcon state={entry.state} />
                  <span>{entry.stateLabel}</span>
                  <ChevronDownIcon aria-hidden className="size-3.5 text-muted-foreground" />
                </MenuTrigger>
                <MenuPopup align="start">{stateItems}</MenuPopup>
              </Menu>
            ) : (
              <>
                <AvalonWorkStateIcon state={entry.state} />
                <span>{quote?.stateLabel ?? creditNote?.stateLabel ?? entry.stateLabel}</span>
              </>
            )}
            {invoice?.void === true ? (
              entry.stateLabel === avalonListVoidText(m) ? null : (
                <Badge size="sm" variant="secondary">
                  {AVALON_INVOICES.void}
                </Badge>
              )
            ) : entry.late && quote === null && creditNote === null && due === null ? (
              <Badge size="sm" variant="error">
                {m(AVALON_LISTS.late)}
              </Badge>
            ) : null}
            {busy ? (
              <span role="status" className="text-xs text-muted-foreground">
                {AVALON_WORK_COPY.saving}
              </span>
            ) : null}
          </div>
          {said === undefined ? null : (
            <p className="text-sm text-destructive-foreground">{said.join(" ")}</p>
          )}
          {invoice !== null ? (
            <>
              <AvalonInvoiceCurrency
                {...props}
                item={item}
                rates={rates}
                settled={invoice.settled}
              />
              {due === null ? <AvalonInvoiceFigures invoice={invoice} /> : null}
              <AvalonInvoiceSent invoice={invoice} />
              <AvalonInvoiceCreditOffer
                {...props}
                itemKey={item.key}
                invoice={invoice}
                actions={money}
                busy={busy}
              />
            </>
          ) : entry.balance === null ? null : (
            <dl className="grid grid-cols-2 gap-x-6 text-sm">
              <div className="flex flex-col">
                <dt className="text-xs text-muted-foreground">{AVALON_LISTS.entry.left}</dt>
                <dd className="text-foreground tabular-nums">
                  {entry.balance.settled ? AVALON_LISTS.entry.paidInFull : entry.balance.leftText}
                </dd>
              </div>
              <div className="flex flex-col">
                <dt className="text-xs text-muted-foreground">{entry.balance.receivedLabel}</dt>
                <dd className="text-foreground tabular-nums">{entry.balance.receivedText}</dd>
              </div>
            </dl>
          )}
          {invoice !== null ? (
            <div className="flex flex-wrap items-center gap-2">
              {!recordsPayment || !canPay || paying ? null : (
                <Button size="sm" disabled={busy} onClick={() => setPaying(true)}>
                  {AVALON_INVOICE_PAGE.recordPayment}
                </Button>
              )}
              <AvalonInvoiceActions
                {...props}
                itemKey={item.key}
                invoice={invoice}
                def={def}
                actions={money}
                busy={busy}
                party={item.party ?? null}
                onMake={() => setMaking("invoice")}
                onCreditNote={() => setDraftingCreditNote(true)}
              />
              {give}
            </div>
          ) : quote !== null ? (
            <AvalonQuoteActions
              {...props}
              item={item}
              quote={quote}
              def={def}
              actions={money}
              busy={busy}
              canChange={canChange}
              onState={(state) => void changes.update(item.rev, { state })}
              onMakePdf={() => setMaking("pdf")}
            />
          ) : creditNote !== null ? (
            <AvalonCreditNoteActions
              {...props}
              item={item}
              note={creditNote}
              actions={money}
              busy={busy}
              onMakePdf={() => setMaking("pdf")}
            />
          ) : (finish === null || !(canChange || (finish.pays !== null && canPay))) &&
            give === null ? null : (
            <div className="flex flex-wrap items-center gap-2">
              {finish === null || !canChange ? null : (
                <Button
                  size="sm"
                  disabled={busy || (finish.pays !== null && !canPay)}
                  onClick={() =>
                    void (finish.pays === null
                      ? changes.update(item.rev, { state: "done" })
                      : changes.pay(
                          {
                            amount: finish.pays,
                            paidOn: today,
                            owed: finish.pays,
                            clientRequestId: randomUUID(),
                          },
                          m,
                        ))
                  }
                >
                  <CheckIcon />
                  {finish.label}
                </Button>
              )}
              {finish?.pays == null || !canPay || paying ? null : (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPaying(true)}>
                  {AVALON_LISTS.entry.recordPayment}
                </Button>
              )}
              {give}
            </div>
          )}
          {canChange && avalonSuggestion(item) ? (
            <AvalonSuggestionKeep {...props} item={item} def={def} />
          ) : null}
          <AvalonMoneyActionNotice
            actions={money}
            environmentId={props.environmentId}
            orgId={props.orgId}
            onOpenDoc={props.onOpenDoc}
          />
          {paying ? (
            <PaymentForm
              entry={entry}
              today={today}
              busy={busy}
              onSave={pay}
              onCancel={() => setPaying(false)}
            />
          ) : null}
          {draftingCreditNote && invoice?.creditNoteMax != null ? (
            <AvalonCreditNoteDraftForm
              owed={invoice.creditNoteMax}
              busy={busy || money.busy}
              onSave={async (input) => {
                const made = await money.draftCreditNote(item.key, input);
                if (made === null) return false;
                setDraftingCreditNote(false);
                props.onOpenKey(made.key);
                return true;
              }}
              onCancel={() => setDraftingCreditNote(false)}
            />
          ) : null}
          {changes.problem === null ? null : (
            <Alert variant="error">
              <AlertDescription>{changes.problem}</AlertDescription>
            </Alert>
          )}
          {invoice === null ? details : null}
        </div>
        {invoice === null ? null : (
          <AvalonRecordFields target={props} record={item.key} list="invoices" />
        )}
        {foldedFields.length === 0 ? null : (
          <Section
            title={AVALON_INVOICE_PAGE.details}
            fold={{ summary: foldedFields.map((field) => field.label).join(", ") }}
          >
            <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 px-2 text-sm">
              {foldedFields.map(fieldRow)}
            </dl>
          </Section>
        )}
        {invoice === null ? null : (
          <Section
            title={AVALON_INVOICE_PAGE.details}
            fold={{ summary: AVALON_INVOICE_PAGE.detailsLine }}
          >
            <div className="flex flex-col gap-4 px-2">
              {due === null ? null : (
                <>
                  {amountBlock(false)}
                  <AvalonInvoiceFigures invoice={invoice} />
                </>
              )}
              {details}
              {entry.otherFiles.length === 0 ? null : (
                <EntryFiles {...props} files={entry.otherFiles} previewKey={previewKey} />
              )}
              <AvalonInvoiceDocuments
                environmentId={props.environmentId}
                orgId={props.orgId}
                invoice={invoice}
                onOpenDoc={props.onOpenDoc}
              />
            </div>
          </Section>
        )}
        {invoice !== null || entry.otherFiles.length === 0 ? null : (
          <Section title={m(AVALON_LISTS.entry.files)}>
            <EntryFiles {...props} files={entry.otherFiles} previewKey={previewKey} />
          </Section>
        )}
        {invoice !== null ? (
          <>
            <AvalonInvoicePayments
              {...props}
              itemKey={item.key}
              invoice={invoice}
              actions={money}
              canPay={canPay}
              busy={busy}
              onTakeBack={setTakingBack}
              onOpenKey={props.onOpenKey}
            />
          </>
        ) : entry.balance === null ? null : (
          <Section title={m(AVALON_LISTS.entry.payments)}>
            {entry.payments.length === 0 ? (
              <p className="text-sm text-muted-foreground">{m(AVALON_LISTS.entry.noPayments)}</p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {entry.payments.map((payment) => (
                  <li key={payment.paymentId} className="flex items-start gap-3 text-sm">
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span
                        className={cn(
                          "tabular-nums",
                          payment.voided ? "text-muted-foreground line-through" : "text-foreground",
                        )}
                      >
                        {payment.amount}
                      </span>
                      <span className="text-xs break-words text-muted-foreground">
                        {[
                          payment.when,
                          payment.note,
                          payment.source,
                          payment.voided ? AVALON_LISTS.entry.takenBack : null,
                        ]
                          .filter((part) => part !== null)
                          .join(" · ")}
                      </span>
                    </span>
                    {payment.voided || !canPay ? null : (
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={busy}
                        aria-label={`${AVALON_LISTS.entry.takeBack}: ${payment.amount}`}
                        onClick={() => setTakingBack(payment.paymentId)}
                      >
                        {AVALON_LISTS.entry.takeBack}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Section>
        )}
        {view.notes === null && !avalonHasNotesHistory(item) ? null : (
          <Section title={m(AVALON_LISTS.entry.notes)}>
            {view.notes === null ? null : (
              <p className="whitespace-pre-wrap text-sm text-foreground">{view.notes}</p>
            )}
            <AvalonNotesVersions
              item={item}
              names={names}
              now={props.now}
              busy={changes.busy}
              onRestore={canChange ? (notes) => void changes.edit(item.rev, { notes }) : null}
            />
          </Section>
        )}
        {props.links}
        <div ref={historyRef}>
          <Section title={m(AVALON_LISTS.entry.history)}>
            <ol className="flex flex-col gap-1.5">
              {history.shown.map((line) => (
                <li key={line.key} className="flex gap-3 text-sm">
                  <span className="w-14 shrink-0 text-xs leading-5 text-muted-foreground tabular-nums">
                    {line.when}
                  </span>
                  <span className="min-w-0 flex-1 text-foreground">{line.text}</span>
                </li>
              ))}
            </ol>
            {history.earlier === null && history.hide === null ? null : (
              <div>
                <Button
                  size="xs"
                  variant="ghost"
                  aria-expanded={historyOpen}
                  onClick={() => setHistoryOpen(!historyOpen)}
                >
                  {history.earlier ?? history.hide}
                </Button>
              </div>
            )}
            {view.historyNote === null || history.earlier !== null ? null : (
              <p className="text-xs text-muted-foreground">{view.historyNote}</p>
            )}
          </Section>
        </div>
        {invoice !== null || agent === null ? null : (
          <div>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                agent.ask(
                  avalonAskRecordRef({
                    key: item.key,
                    title: item.title,
                    number: item.fields?.number,
                  }),
                )
              }
            >
              <MessageSquareIcon />
              {AVALON_LISTS.entry.askChange}
            </Button>
          </div>
        )}
      </div>
      <ExpandedImageDialogHost threadKey={previewKey} />
      <AlertDialog
        open={askingAmount !== null}
        onOpenChange={(next) => {
          if (next || askingAmount === null) return;
          setAskingAmount(null);
          askingAmount.done(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{askingAmount?.question.title}</AlertDialogTitle>
            <AlertDialogDescription>{askingAmount?.question.message}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              {AVALON_WORK_COPY.cancel}
            </AlertDialogClose>
            <Button
              onClick={() => {
                const asked = askingAmount;
                setAskingAmount(null);
                if (asked !== null) void asked.save().then(asked.done);
              }}
            >
              {askingAmount?.question.confirm}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
      <AlertDialog
        open={takingBack !== null}
        onOpenChange={(next) => {
          if (!next) setTakingBack(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{AVALON_LISTS.entry.takeBackTitle}</AlertDialogTitle>
            <AlertDialogDescription>{AVALON_LISTS.entry.takeBackDetail}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              {AVALON_WORK_COPY.cancel}
            </AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                const paymentId = takingBack;
                setTakingBack(null);
                if (paymentId !== null) void changes.takeBack(paymentId);
              }}
            >
              {AVALON_LISTS.entry.takeBack}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}

/**
 * Who an invoice or quote with no client bills: its typed name and the details this reader was
 * sent, edited in place on a draft. Clearing the name clears the details, as the host does.
 */
function BillToRows(props: {
  readonly billTo: NonNullable<AvalonListEntryView["billTo"]>;
  readonly canName: boolean;
  readonly canUseClient: boolean;
  /** "Use a client instead", in the company's word for Clients. */
  readonly useClientLabel: string;
  /** The person just chose to bill by name: the name opens as a box. */
  readonly opening: boolean;
  readonly busy: boolean;
  readonly clients: ReadonlyArray<{ readonly value: AvalonRecordKey; readonly label: string }>;
  readonly onSave: (key: string, value: string) => Promise<string | null>;
  readonly onCancelName: () => void;
  readonly onUseClient: (key: AvalonRecordKey) => void;
}) {
  const { name, details } = props.billTo;
  const rows = [name, ...(props.billTo.typed ? details : [])];
  return (
    <>
      {rows.map((field) => {
        if (!props.canName && field.text === null) return null;
        const isName = field === name;
        return (
          <div key={field.key} className="contents">
            <dt className="flex items-center gap-1.5 self-start pt-0.5 text-muted-foreground">
              {isName ? AVALON_BILL_TO.label : field.label}
              {field.private ? <AvalonWorkPrivateMark /> : null}
            </dt>
            <dd className="flex min-w-0 flex-col items-start gap-1.5 text-foreground">
              {props.canName ? (
                <AvalonEntryText
                  label={isName ? AVALON_BILL_TO.label : field.label}
                  shown={field.text}
                  draft={field.draft}
                  disabled={props.busy}
                  {...(isName && props.opening && field.text === null
                    ? { open: true, onCancel: props.onCancelName }
                    : {})}
                  onSave={(text) => props.onSave(field.key, text)}
                />
              ) : (
                <span className="whitespace-pre-wrap">{field.text}</span>
              )}
              {isName && props.canUseClient && props.clients.length > 0 ? (
                <Menu>
                  <MenuTrigger render={<Button size="xs" variant="ghost" disabled={props.busy} />}>
                    {props.useClientLabel}
                    <ChevronDownIcon />
                  </MenuTrigger>
                  <MenuPopup align="start">
                    {props.clients.map((client) => (
                      <MenuItem key={client.value} onClick={() => props.onUseClient(client.value)}>
                        {client.label}
                      </MenuItem>
                    ))}
                  </MenuPopup>
                </Menu>
              ) : null}
            </dd>
          </div>
        );
      })}
    </>
  );
}

/** The PDF Avalon made for an invoice, shown in its empty file slot and opened on its doc's page. */
function InvoiceFileDoc(props: {
  readonly doc: { readonly key: AvalonRecordKey; readonly title: string } | null;
  readonly onOpenDoc: (key: AvalonRecordKey) => void;
}) {
  const { doc } = props;
  if (doc === null) return null;
  return (
    <Button
      size="xs"
      variant="ghost"
      className="max-w-full"
      title={`${doc.title} · ${doc.key}`}
      onClick={() => props.onOpenDoc(doc.key)}
    >
      <FileTextIcon />
      <span className="truncate">
        {doc.title} · {doc.key}
      </span>
    </Button>
  );
}
