import {
  AVALON_BILLS,
  avalonBillCurrencies,
  avalonBillFixFirstNeed,
  avalonBillFixInput,
  avalonLocalBillFix,
  avalonBillFixNeeds,
  avalonBillFixStillNeeded,
  avalonBillName,
  type AvalonBillFixDraft,
  type AvalonBillFixField,
  type AvalonBillRowView,
} from "@t3tools/client-runtime/avalon/avalonBills";
import { useGT, useLocale } from "gt-react";
import { avalonCurrencyName } from "@t3tools/client-runtime/avalon/avalonCurrency";
import { AVALON_MONEY_FORMS } from "@t3tools/client-runtime/avalon/avalonMoneyForms";
import { avalonAmountTyped } from "@t3tools/client-runtime/avalon/avalonSpaceFields";
import { AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import { FileIcon } from "lucide-react";
import { useId, useRef, useState } from "react";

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
import { useAvalonBillFix } from "./useAvalonBills";
import type { AvalonWorkTarget } from "./useAvalonWork";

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
  /** What the fields are filled in from: beside them where there is room, else above. */
  readonly aside?: React.ReactNode;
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
          className={props.aside === undefined ? "max-w-2xl" : "max-w-5xl"}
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
              {props.aside === undefined ? (
                <div className="flex flex-col gap-4">{props.children}</div>
              ) : (
                <div className="grid gap-4 lg:grid-cols-2 lg:items-start lg:gap-6">
                  <div className="lg:sticky lg:top-0">{props.aside}</div>
                  <div className="flex min-w-0 flex-col gap-4">{props.children}</div>
                </div>
              )}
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
 * Fix and keep: a bill not read cleanly, its picture beside every figure read filled in and each
 * one still needed marked, kept as an expense with the person's figures on save.
 */
export function AvalonBillFixDialog(
  props: AvalonWorkTarget & {
    readonly view: AvalonBillRowView;
    /** The bill's smaller copy the form draws, and what opens on a tap. */
    readonly src: string | null;
    readonly original: string | null;
    readonly start: AvalonBillFixDraft;
    readonly home: string;
    readonly onClose: () => void;
  },
) {
  const locale = useLocale();
  const [opened] = useState(() => avalonLocalBillFix(props.start, locale));
  const [draft, setDraft] = useState(opened);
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
    paymentStatus: useId(),
    tax: useId(),
    category: useId(),
    number: useId(),
  };
  const set = (patch: Partial<AvalonBillFixDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setProblem(null);
  };
  const label = (key: keyof typeof ids, text: string) => (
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
  const typed = (key: "amount" | "tax") => {
    const amount = avalonAmountTyped(draft[key], draft.currency, locale);
    return amount === null || problem?.field === key ? null : (
      <p id={`${ids[key]}-typed`} className="text-xs text-muted-foreground tabular-nums">
        {amount}
      </p>
    );
  };
  const save = async () => {
    const checked = avalonBillFixInput(draft, locale);
    if (!checked.ok) return setProblem({ field: checked.field, text: checked.problem });
    if (await fix.save(props.view.row.sha256, checked.entered)) props.onClose();
  };
  const previewKey = `avalon-bill-fix:${props.view.key}`;
  const stillNeeded = avalonBillFixStillNeeded(needList);
  const picture = <BillPicture {...props} previewKey={previewKey} />;
  return (
    <FormDialog
      title={copy.title}
      detail={copy.hint}
      typed={JSON.stringify(draft) !== JSON.stringify(opened)}
      busy={fix.busy}
      discardTitle={AVALON_MONEY_FORMS.discard.expense}
      saveLabel={copy.keep}
      onSave={() => void save()}
      onClose={props.onClose}
      {...(props.view.asFile ? {} : { aside: picture })}
      {...(opensOn === null ? {} : { initialFocus: () => inputs.current[opensOn] ?? null })}
    >
      {props.view.asFile ? picture : null}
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
            aria-describedby={`${ids.amount}-typed`}
            autoComplete="off"
            aria-required
            placeholder={AVALON_MONEY_FORMS.expense.amountPlaceholder}
            value={draft.amount}
            onChange={(event) => set({ amount: event.target.value })}
          />
          {typed("amount")}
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
      {draft.paidPersonally ? null : (
        <div className="flex flex-col gap-1.5">
          {label("paymentStatus", field.paymentStatus)}
          <Select
            value={draft.paymentStatus ?? "unknown"}
            disabled={fix.busy}
            onValueChange={(paymentStatus) => {
              if (paymentStatus === "paid" || paymentStatus === "unpaid") set({ paymentStatus });
            }}
          >
            <SelectTrigger id={ids.paymentStatus} className="w-full">
              <SelectValue>{copy.statuses[draft.paymentStatus ?? "unknown"]}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {(["paid", "unpaid"] as const).map((one) => (
                <SelectItem key={one} value={one}>
                  {copy.statuses[one]}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          {beside("paymentStatus")}
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5">
          {label("tax", field.tax)}
          <Input
            {...input("tax")}
            aria-describedby={`${ids.tax}-typed`}
            autoComplete="off"
            value={draft.tax}
            onChange={(event) => set({ tax: event.target.value })}
          />
          {typed("tax")}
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
      {/* The host names the Space's own categories when what is typed isn't one of them. */}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={ids.category}>{field.category}</Label>
        <Input
          id={ids.category}
          maxLength={200}
          autoComplete="off"
          value={draft.category}
          onChange={(event) => set({ category: event.target.value })}
        />
      </div>
      {/* A refusal about no one field sits last, right above Keep. */}
      <Problem text={fix.problem} seen />
      <ExpandedImageDialogHost threadKey={previewKey} />
    </FormDialog>
  );
}

/**
 * The bill itself with its form, so a missing figure is read off it while typing: a photo large
 * enough to read that opens the full picture on a tap, or a file's row that opens it.
 */
function BillPicture(props: {
  readonly view: AvalonBillRowView;
  readonly src: string | null;
  readonly original: string | null;
  readonly previewKey: string;
}) {
  const gt = useGT();
  const { view, src } = props;
  const name = avalonBillName(view.row);
  const opens = props.original ?? src;
  if (view.asFile)
    return (
      <a
        {...(opens === null ? {} : { href: opens, download: view.file.name })}
        aria-label={gt`Download ${{ name }}`}
        aria-disabled={opens === null}
        className="flex min-w-0 items-center gap-2 py-1 text-sm text-foreground underline-offset-4 hover:underline"
      >
        <FileIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate">{name}</span>
      </a>
    );
  return src === null ? (
    <span className="block h-72 w-full rounded-lg border lg:h-[60vh] border-border/80 bg-muted" />
  ) : (
    <button
      type="button"
      aria-label={gt`Open ${{ name }}`}
      onClick={() =>
        openExpandedImagePreview(props.previewKey, {
          images: [{ src: opens ?? src, name, mimeType: view.file.mimeType }],
          index: 0,
        })
      }
      className="block h-72 w-full shrink-0 cursor-zoom-in lg:h-[60vh] overflow-hidden rounded-lg border border-border/80 bg-muted outline-none ring-ring focus-visible:ring-2 focus-visible:ring-inset"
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
