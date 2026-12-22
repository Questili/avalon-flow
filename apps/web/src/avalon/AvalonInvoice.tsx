import { useAtomValue } from "@effect/atom-react";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_CREDIT_NOTES_LIST,
  AVALON_INVOICE_PAGE,
  AVALON_INVOICES,
  avalonBase64Bytes,
  avalonConfirmTotal,
  avalonDocFileLine,
  avalonInvoiceActions,
  avalonInvoiceOffersMake,
  avalonInvoiceMissingClient,
  avalonInvoicePaymentsFold,
  avalonTemplatesFor,
  type AvalonInvoiceView,
} from "@t3tools/client-runtime/avalon/avalonInvoices";
import { AVALON_LISTS, avalonListSend } from "@t3tools/client-runtime/avalon/avalonLists";
import {
  AVALON_LINES,
  AVALON_QUOTES,
  avalonLineDrafts,
  avalonLinesInput,
  avalonQuoteActions,
  avalonQuoteInvoice,
  type AvalonLineDraft,
  type AvalonQuoteRowView,
} from "@t3tools/client-runtime/avalon/avalonMoneyAnswers";
import {
  avalonInvoiceTax,
  avalonKeepsLineTax,
  avalonLineTax,
} from "@t3tools/client-runtime/avalon/avalonMoneyForms";
import {
  AVALON_TEMPLATES,
  avalonDefaultTemplate,
} from "@t3tools/client-runtime/avalon/avalonTemplates";
import { AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import type {
  EnvironmentId,
  AvalonDocFile,
  AvalonListDefinition,
  AvalonOrgId,
  AvalonRecipe,
  AvalonPartyRef,
  AvalonRecordDetail,
  AvalonRecordKey,
  AvalonRecordState,
} from "@t3tools/contracts";
import {
  BanIcon,
  CheckIcon,
  ChevronLeftIcon,
  DownloadIcon,
  EllipsisIcon,
  EyeIcon,
  FileTextIcon,
  MessageSquareIcon,
  ReceiptIcon,
  RotateCcwIcon,
  StampIcon,
} from "lucide-react";
import { useMessages, useGT } from "gt-react";
import { useEffect, useId, useState } from "react";

import { useAtomCommand } from "../state/use-atom-command";
import { avalonHostConnected } from "./useAvalonHost";

import { useAssetUrls } from "../assets/assetUrls";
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
import { SheetDescription, SheetHeader, SheetTitle } from "../components/ui/sheet";
import { Label } from "../components/ui/label";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../components/ui/menu";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Spinner } from "../components/ui/spinner";
import { cn, randomUUID } from "../lib/utils";
import { AvalonConfirm } from "./AvalonConfirm";
import { avalonDocPreviewFile, openAvalonDoc, useAvalonOpenHere } from "./AvalonFilePreview";
import { LazyAttachmentFilePreview } from "./AvalonLazyFilePreview";
import { useAvalonOpenChat } from "./useAvalonOpenChat";
import { useAvalonInvoicePdf } from "./useAvalonInvoicePdf";
import { AvalonWorkSection as Section } from "./AvalonWorkParts";
import { avalonClient } from "./avalonClient";
import { AvalonLinesEditor } from "./AvalonMoneyAnswers";
import {
  useAvalonCompanyProfile,
  useAvalonMoneyActions,
  useAvalonRecipes,
  type AvalonPreviewFile,
} from "./useAvalonMoney";
import { useAvalonEntryLines, useAvalonInvoiceFromQuote } from "./useAvalonMoneyAnswers";
import { useAvalonClientAccountsForTax, type AvalonWorkTarget } from "./useAvalonWork";
import { useAvalonSectionNamed, useAvalonShell } from "./useAvalonShell";

type MoneyActions = ReturnType<typeof useAvalonMoneyActions>;

/** What an invoice's actions said: the number it got, what couldn't be made, or why not. */
export function AvalonMoneyActionNotice(props: {
  readonly actions: MoneyActions;
  readonly environmentId?: EnvironmentId;
  readonly orgId?: AvalonOrgId;
  /** Opens the document an action filed, named in its notice. */
  readonly onOpenDoc?: (key: AvalonRecordKey) => void;
}) {
  const gt = useGT();
  const here = useAvalonOpenHere();
  const { problem, notice, filed } = props.actions;
  const { onOpenDoc, environmentId, orgId } = props;
  if (problem === null && notice === null) return null;
  const openFiled = () => {
    if (filed === null || onOpenDoc === undefined) return;
    if (environmentId !== undefined && orgId !== undefined) {
      void openAvalonDoc({ environmentId, orgId }, filed, () => onOpenDoc(filed), here.file);
      return;
    }
    onOpenDoc(filed);
  };
  return (
    <Alert variant={problem === null ? "info" : "error"} controlAlignment="first-line">
      <AlertDescription>{problem ?? notice}</AlertDescription>
      {problem !== null || filed === null || onOpenDoc === undefined ? null : (
        <AlertAction>
          <Button size="xs" variant="link" onClick={openFiled}>
            {gt({ context: "verb, opens a filed PDF" })`Open PDF`}
          </Button>
        </AlertAction>
      )}
    </Alert>
  );
}

/** Make invoice, Issue, Void and its way back, beside the entry's own taps. */
export function AvalonInvoiceActions(
  props: AvalonWorkTarget & {
    readonly itemKey: AvalonRecordKey;
    readonly invoice: AvalonInvoiceView;
    readonly def: AvalonListDefinition | null;
    readonly actions: MoneyActions;
    /** The invoice's client, to edit when Make invoice needs a detail of theirs. */
    readonly party: AvalonPartyRef | null;
    readonly busy: boolean;
    /** Opens Make invoice as the sheet's next step. */
    readonly onMake: () => void;
    /** Opens the small form to draft a credit note on an issued open invoice. */
    readonly onCreditNote?: () => void;
  },
) {
  const { environmentId, orgId, invoice, actions } = props;
  const gt = useGT();
  const m = useMessages();
  const openChat = useAvalonOpenChat();
  const canDiscuss = useAtomValue(avalonClient.workDiscuss.permissionAtom(environmentId));
  const allowed = {
    render: useAtomValue(avalonClient.docRender.permissionAtom(environmentId)),
    issue: useAtomValue(avalonClient.workIssue.permissionAtom(environmentId)),
    receipt: useAtomValue(avalonClient.makeReceipt.permissionAtom(environmentId)),
    creditNote: useAtomValue(avalonClient.draftCreditNote.permissionAtom(environmentId)),
  };
  const can = avalonInvoiceActions(invoice, props.def, allowed);
  const found = useAvalonInvoicePdf(environmentId, orgId, invoice);
  const pdf = found._tag === "file" ? found.file : null;
  const offersMake = avalonInvoiceOffersMake(can.make, found);
  const [asking, setAsking] = useState<"issue" | "void" | null>(null);
  const readNext = useAtomCommand(avalonClient.workNextNumber, { reportFailure: false });
  const [next, setNext] = useState<{ readonly number: string | null } | "reading" | null>(null);
  const askIssue = async () => {
    setAsking("issue");
    setNext("reading");
    const read = await avalonListSend({
      online: () => avalonHostConnected(environmentId),
      send: () => readNext({ environmentId, input: { orgId, key: props.itemKey } }),
    });
    setNext(read.ok ? read.value : null);
  };
  const busy = props.busy || actions.busy;
  const offersCreditNote = can.creditNote && props.onCreditNote !== undefined;
  // Issue is this page's one filled button on a draft; Record payment, beside it, is the entry's.
  // Status is changed from the status line itself, so More keeps only these flat items.
  const inMenu = offersMake || offersCreditNote || can.void;
  if (!canDiscuss && !can.issue && !can.unvoid && !inMenu && pdf === null) return null;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {can.issue ? (
          <Button size="sm" disabled={busy} onClick={() => void askIssue()}>
            <StampIcon />
            {AVALON_INVOICE_PAGE.issue}
          </Button>
        ) : null}
        {canDiscuss ? (
          <Button
            size="sm"
            variant="outline"
            title={m(AVALON_INVOICE_PAGE.discussion)}
            disabled={busy}
            onClick={() => void actions.discussInvoice(props.itemKey, openChat)}
          >
            <MessageSquareIcon />
            {gt`Discuss`}
          </Button>
        ) : null}
        {pdf === null ? null : <AvalonPdfButtons environmentId={environmentId} file={pdf} />}
        {can.unvoid ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void actions.unvoid(props.itemKey)}
          >
            <RotateCcwIcon />
            {AVALON_INVOICES.unvoid}
          </Button>
        ) : null}
        {!inMenu ? null : (
          <Menu>
            <MenuTrigger render={<Button size="sm" variant="outline" disabled={busy} />}>
              <EllipsisIcon />
              {AVALON_INVOICE_PAGE.more}
            </MenuTrigger>
            <MenuPopup align="start">
              {offersMake ? (
                <MenuItem
                  onClick={() => {
                    actions.dismiss();
                    props.onMake();
                  }}
                >
                  <FileTextIcon />
                  {AVALON_INVOICES.makePdf}
                </MenuItem>
              ) : null}
              {offersCreditNote ? (
                <MenuItem
                  onClick={() => {
                    actions.dismiss();
                    props.onCreditNote?.();
                  }}
                >
                  <ReceiptIcon />
                  {AVALON_INVOICES.creditNoteButton}
                </MenuItem>
              ) : null}
              {can.void ? (
                <>
                  {offersMake || offersCreditNote ? <MenuSeparator /> : null}
                  <MenuItem variant="destructive" onClick={() => setAsking("void")}>
                    <BanIcon />
                    {AVALON_INVOICES.voidAction}
                  </MenuItem>
                </>
              ) : null}
            </MenuPopup>
          </Menu>
        )}
      </div>
      <AlertDialog
        open={asking !== null}
        onOpenChange={(next) => {
          if (!next) setAsking(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {asking === "void" ? AVALON_INVOICES.voidTitle : AVALON_INVOICES.issueTitle}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {asking === "issue" && invoice.issueTotal !== null ? (
                <span className="block">{invoice.issueTotal}</span>
              ) : null}
              {asking === "void"
                ? m(AVALON_INVOICES.voidDetail)
                : next !== null && next !== "reading" && next.number !== null
                  ? AVALON_INVOICES.issueNumber(next.number)
                  : AVALON_INVOICES.issueDetail(invoice.prefix)}
            </AlertDialogDescription>
            {asking === "issue" && next === "reading" ? (
              <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner />
                {AVALON_INVOICES.readingNumber}
              </p>
            ) : null}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              {AVALON_WORK_COPY.cancel}
            </AlertDialogClose>
            <Button
              variant={asking === "void" ? "destructive" : "default"}
              onClick={() => {
                const doing = asking;
                setAsking(null);
                if (doing === "issue") void actions.issue(props.itemKey);
                if (doing === "void") void actions.void(props.itemKey);
              }}
            >
              {asking === "void" ? AVALON_INVOICES.voidAction : AVALON_INVOICES.issue}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}

/** A quote's taps: its PDF, sent, accepted or declined and back, and its invoice made from it. */
export function AvalonQuoteActions(
  props: AvalonWorkTarget & {
    readonly item: AvalonRecordDetail;
    readonly quote: AvalonQuoteRowView;
    readonly def: AvalonListDefinition | null;
    readonly actions: MoneyActions;
    readonly busy: boolean;
    readonly canChange: boolean;
    readonly onState: (state: AvalonRecordState) => void;
    readonly onOpenKey: (key: AvalonRecordKey) => void;
    /** Opens Make its PDF as the sheet's next step. */
    readonly onMakePdf: () => void;
  },
) {
  const { environmentId, item, quote, actions } = props;
  const allowed = {
    render: useAtomValue(avalonClient.docRender.permissionAtom(environmentId)),
    issue: useAtomValue(avalonClient.workIssue.permissionAtom(environmentId)),
    invoice: useAtomValue(avalonClient.workInvoiceFromQuote.permissionAtom(environmentId)),
  };
  const m = useMessages();
  const invoicing = useAvalonInvoiceFromQuote(props, m);
  const gt = useGT();
  const invoiced = avalonQuoteInvoice(item.links, invoicing.invoice);
  const openLabel =
    invoiced?.number == null ? m(AVALON_QUOTES.openDraft) : AVALON_QUOTES.openInvoice;
  const can = avalonQuoteActions(
    quote.state,
    props.def?.numbering !== undefined,
    invoiced !== null,
    useAvalonShell(environmentId),
  );
  const [asking, setAsking] = useState<"send" | "decline" | null>(null);
  const [requestId] = useState(randomUUID);
  const busy = props.busy || actions.busy || invoicing.busy;
  const numbered = quote.number !== item.key;
  const sendTotal = avalonConfirmTotal(item.amount, item.party?.title);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {invoiced === null || invoicing.invoice !== null ? null : (
          <>
            {invoiced.number === null ? null : (
              <span className="text-sm text-muted-foreground">{invoiced.number}</span>
            )}
            <Button size="sm" variant="outline" onClick={() => props.onOpenKey(invoiced.key)}>
              <FileTextIcon />
              {openLabel}
            </Button>
          </>
        )}
        {can.makeInvoice && allowed.invoice ? (
          <Button
            size="sm"
            disabled={busy}
            aria-busy={invoicing.busy}
            onClick={() => void invoicing.make(item.key, requestId)}
          >
            <FileTextIcon />
            {m(invoicing.busy ? AVALON_QUOTES.makingInvoice : AVALON_QUOTES.makeInvoice)}
          </Button>
        ) : null}
        {can.send && allowed.issue ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setAsking("send")}>
            <StampIcon />
            {AVALON_QUOTES.send}
          </Button>
        ) : null}
        {can.accept && props.canChange ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => props.onState("done")}>
            <CheckIcon />
            {AVALON_QUOTES.accept}
          </Button>
        ) : null}
        {can.decline && allowed.issue ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAsking("decline")}>
            <BanIcon />
            {AVALON_QUOTES.decline}
          </Button>
        ) : null}
        {can.unaccept && props.canChange ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => props.onState(numbered ? "waiting" : "open")}
          >
            <RotateCcwIcon />
            {AVALON_QUOTES.unaccept}
          </Button>
        ) : null}
        {can.undecline && allowed.issue ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void actions.unvoid(item.key)}
          >
            <RotateCcwIcon />
            {AVALON_QUOTES.undecline}
          </Button>
        ) : null}
        {quote.state !== "declined" && allowed.render ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={props.onMakePdf}>
            <FileTextIcon />
            {AVALON_INVOICES.makePdf}
          </Button>
        ) : null}
      </div>
      {invoicing.problem === null && invoicing.notice === null ? null : (
        <Alert
          variant={invoicing.problem === null ? "info" : "error"}
          controlAlignment="first-line"
        >
          <AlertDescription>{invoicing.problem ?? invoicing.notice}</AlertDescription>
          {invoicing.invoice === null ? null : (
            <AlertAction>
              <Button
                size="xs"
                variant="outline"
                onClick={() => props.onOpenKey(invoicing.invoice!)}
              >
                {openLabel}
              </Button>
            </AlertAction>
          )}
        </Alert>
      )}
      <AlertDialog
        open={asking !== null}
        onOpenChange={(next) => {
          if (!next) setAsking(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {asking === "decline" ? gt`Decline this quote?` : AVALON_QUOTES.sendTitle}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {asking === "decline" ? (
                gt`This marks the quote as declined. You can restore it later if things change.`
              ) : (
                <>
                  {sendTotal === null ? null : <span className="block">{sendTotal}</span>}
                  {AVALON_QUOTES.sendDetail}
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              {AVALON_WORK_COPY.cancel}
            </AlertDialogClose>
            <Button
              variant={asking === "decline" ? "destructive" : "default"}
              onClick={() => {
                const doing = asking;
                setAsking(null);
                if (doing === "decline") void actions.void(item.key);
                if (doing === "send") void actions.issue(item.key);
              }}
            >
              {asking === "decline" ? AVALON_QUOTES.decline : AVALON_QUOTES.send}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}

/** A file shown from memory: a blob URL made when it arrives, let go when it is replaced. */
export function avalonPreviewUrl(file: AvalonPreviewFile) {
  const bytes = avalonBase64Bytes(file.base64);
  return URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: file.mimeType }));
}

/**
 * Pick a template, see the document as it would be made, then file it: a step inside the entry's
 * sheet, never a dialog over it, with the preview in the sheet and a way back to the entry.
 */
export function AvalonMakeDocumentStep(
  props: AvalonWorkTarget & {
    readonly itemKey: AvalonRecordKey;
    readonly list: string;
    readonly title?: string;
    /** The entry's currency: every line is in it. */
    readonly currency: string;
    readonly actions: MoneyActions;
    readonly party: AvalonPartyRef | null;
    /** What Back returns to: the entry's own heading. */
    readonly backLabel: string;
    readonly onOpenClient: (key: AvalonRecordKey) => void;
    readonly onClose: () => void;
  },
) {
  const m = useMessages();
  const { actions } = props;
  const hasLines = props.list !== AVALON_CREDIT_NOTES_LIST;
  const named = useAvalonSectionNamed(props.environmentId);
  const profile = useAvalonCompanyProfile(props, true);
  const tax = profile.state._tag === "ready" ? avalonInvoiceTax(profile.state.value) : null;
  const clientAccountsForTax = useAvalonClientAccountsForTax(props, props.party?.key ?? null);
  const [gstRate, setGstRate] = useState<string | null>(null);
  const rawLineTax = avalonLineTax(tax, { clientAccountsForTax, gstRate });
  const lineTax = rawLineTax.show
    ? rawLineTax
    : { show: false as const, note: rawLineTax.note === null ? null : named(rawLineTax.note) };
  const readLines = useAvalonEntryLines(props);
  const [lines, setLines] = useState<ReadonlyArray<AvalonLineDraft> | null>(hasLines ? null : []);
  const [linesProblem, setLinesProblem] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the lines its last document was made with from the host once, when the form opens
  useEffect(() => {
    if (!hasLines) return;
    let live = true;
    void readLines(props.itemKey).then((held) => {
      if (live) {
        setLines(avalonLineDrafts(held?.lines ?? null));
        setGstRate(held?.gstRate ?? null);
      }
    });
    return () => {
      live = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- once per entry; the reader is remade every render
  }, [props.itemKey, hasLines]);
  const inputsOf = (recipe: AvalonRecipe) => {
    if (!hasLines) return {};
    const checked = avalonLinesInput(lines ?? [], props.currency, {
      tax: lineTax.show,
      keepStoredTax: avalonKeepsLineTax(tax),
    });
    if (!checked.ok) {
      setLinesProblem(checked.problem);
      return null;
    }
    setLinesProblem(null);
    return {
      ...(checked.lines === null ? {} : { lines: checked.lines }),
      ...(tax?._tag === "gst" &&
      gstRate !== null &&
      recipe.inputs.some((input) => input.name === "gstRate" && input.from === "agent")
        ? { gstRate }
        : {}),
    };
  };
  const recipes = useAvalonRecipes(props, true);
  const templates: ReadonlyArray<AvalonRecipe> =
    recipes.state._tag === "ready"
      ? avalonTemplatesFor(recipes.state.value.recipes, props.list)
      : [];
  const [picked, setPicked] = useState<string | null>(null);
  const recipe = templates.find((one) => one.name === picked) ?? avalonDefaultTemplate(templates);
  const missing = avalonInvoiceMissingClient(actions.problem, props.party);
  const [shown, setShown] = useState<{
    readonly url: string;
    readonly file: AvalonPreviewFile;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const [requestId] = useState(randomUUID);
  const selectId = useId();
  const show = (next: typeof shown) => {
    if (shown !== null) URL.revokeObjectURL(shown.url);
    setShown(next);
  };
  const close = () => {
    show(null);
    props.onClose();
  };
  const preview = async () => {
    if (recipe === null) return;
    const inputs = inputsOf(recipe);
    if (inputs === null) return;
    setFailed(false);
    const files = await actions.preview(recipe.name, props.itemKey, inputs);
    const file = files?.[0];
    if (file === undefined) return setFailed(files !== null);
    show({ url: avalonPreviewUrl(file), file });
  };
  return (
    <>
      <SheetHeader>
        <div className="flex flex-col items-start gap-1 pe-8">
          <Button size="xs" variant="ghost" disabled={actions.busy} onClick={close}>
            <ChevronLeftIcon />
            {props.backLabel}
          </Button>
          <SheetTitle>{props.title ?? AVALON_INVOICES.makePdf}</SheetTitle>
          {recipe === null ? null : <SheetDescription>{recipe.description}</SheetDescription>}
        </div>
      </SheetHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 pb-6">
        {recipes.state._tag === "loading" ? (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner />
            Loading templates…
          </p>
        ) : recipes.state._tag !== "ready" ? (
          <div className="flex flex-col items-start gap-2">
            <Alert variant="error">
              <AlertDescription>{AVALON_TEMPLATES.loadFailed}</AlertDescription>
            </Alert>
            <Button size="sm" variant="outline" onClick={recipes.refresh}>
              {m(AVALON_RETRY)}
            </Button>
          </div>
        ) : recipe === null ? (
          <p className="text-sm text-muted-foreground">
            {AVALON_INVOICES.noTemplate(props.list).line}
          </p>
        ) : templates.length > 1 ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={selectId}>{AVALON_INVOICES.template}</Label>
            <Select
              value={recipe.name}
              onValueChange={(value) => {
                setPicked(templates.find((one) => one.name === value)?.name ?? null);
                show(null);
              }}
            >
              <SelectTrigger id={selectId} className="w-full sm:w-80">
                <SelectValue>{recipe.title}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {templates.map((one) => (
                  <SelectItem key={one.name} value={one.name}>
                    {one.title}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        ) : null}
        {!hasLines || recipe === null || shown !== null ? null : lines === null ? (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner />
            {AVALON_LINES.title}…
          </p>
        ) : (
          <AvalonLinesEditor
            lines={lines}
            disabled={actions.busy}
            {...(tax === null ? {} : { codes: tax._tag === "gst" })}
            tax={lineTax}
            onChange={(next) => {
              setLines(next);
              setLinesProblem(null);
            }}
          />
        )}
        {linesProblem === null ? null : (
          <Alert variant="error">
            <AlertDescription>{linesProblem}</AlertDescription>
          </Alert>
        )}
        {shown !== null ? (
          // oxlint-disable-next-line react/iframe-missing-sandbox -- Chrome will not render a PDF in a sandboxed frame; the src is a blob made here
          <iframe
            title={`${AVALON_INVOICES.preview}: ${shown.file.name}`}
            src={shown.url}
            className="h-[60vh] w-full rounded-md border border-border bg-white"
          />
        ) : actions.busy ? (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner />
            {AVALON_INVOICES.previewing}
          </p>
        ) : null}
        {failed ? (
          <Alert variant="error">
            <AlertDescription>{AVALON_INVOICES.previewFailed}</AlertDescription>
          </Alert>
        ) : null}
        <AvalonMoneyActionNotice actions={actions} />
        {missing === null ? null : (
          <div className="flex flex-col items-start gap-2">
            <p className="text-sm text-foreground">{AVALON_INVOICES.missingClient(missing.name)}</p>
            <Button size="sm" variant="outline" onClick={() => props.onOpenClient(missing.key)}>
              {AVALON_INVOICES.editClient(missing.name)}
            </Button>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="outline" disabled={actions.busy} onClick={close}>
            {AVALON_WORK_COPY.cancel}
          </Button>
          {shown !== null ? (
            <Button variant="outline" render={<a href={shown.url} download={shown.file.name} />}>
              Download preview
            </Button>
          ) : null}
          {recipe === null ? null : shown === null ? (
            <Button disabled={actions.busy} aria-busy={actions.busy} onClick={() => void preview()}>
              {AVALON_INVOICES.preview}
            </Button>
          ) : (
            <Button
              disabled={actions.busy}
              aria-busy={actions.busy}
              onClick={async () => {
                const inputs = inputsOf(recipe);
                if (inputs === null) return;
                const filed = await actions.file(recipe.name, props.itemKey, requestId, inputs);
                if (filed !== null) close();
              }}
            >
              {AVALON_INVOICES.file}
            </Button>
          )}
        </div>
      </div>
    </>
  );
}

/** Where the invoice was sent from Avalon, newest first. */
export function AvalonInvoiceSent(props: { readonly invoice: AvalonInvoiceView }) {
  if (props.invoice.sent.length === 0) return null;
  return (
    <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground">
      {props.invoice.sent.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

/** Total, what came in and what is left; a void invoice says so instead of owing. */
export function AvalonInvoiceFigures(props: { readonly invoice: AvalonInvoiceView }) {
  const { invoice } = props;
  if (invoice.void)
    return <p className="text-sm text-muted-foreground">{AVALON_INVOICES.voidNote}</p>;
  if (
    invoice.balance === null &&
    invoice.received === null &&
    invoice.credited === null &&
    invoice.tdsDeducted === null
  )
    return null;
  const figures = (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
      {invoice.balance === null ? null : (
        <div className="flex flex-col">
          <dt className="text-xs text-muted-foreground">{AVALON_INVOICES.balance}</dt>
          <dd className="text-foreground tabular-nums">
            {invoice.settled ? AVALON_INVOICES.paidInFull : invoice.balance}
          </dd>
        </div>
      )}
      {invoice.received === null ? null : (
        <div className="flex flex-col">
          <dt className="text-xs text-muted-foreground">{AVALON_INVOICES.received}</dt>
          <dd className="text-foreground tabular-nums">{invoice.received}</dd>
        </div>
      )}
      {invoice.credited === null ? null : (
        <div className="flex flex-col">
          <dt className="text-xs text-muted-foreground">{AVALON_INVOICES.credited}</dt>
          <dd className="text-foreground tabular-nums">{invoice.credited}</dd>
        </div>
      )}
      {invoice.tdsDeducted === null ? null : (
        <div className="flex flex-col">
          <dt className="text-xs text-muted-foreground">{AVALON_INVOICES.tdsDeducted}</dt>
          <dd className="text-foreground tabular-nums">{invoice.tdsDeducted}</dd>
        </div>
      )}
    </dl>
  );
  return invoice.bank === null ? (
    figures
  ) : (
    <>
      {figures}
      <p className="text-xs text-muted-foreground">{invoice.bank}</p>
    </>
  );
}

/** Offers an unapplied client credit that fits this invoice, owner level only. */
export function AvalonInvoiceCreditOffer(
  props: AvalonWorkTarget & {
    readonly itemKey: AvalonRecordKey;
    readonly invoice: AvalonInvoiceView;
    readonly actions: MoneyActions;
    readonly busy: boolean;
  },
) {
  const { invoice, actions } = props;
  const offer = invoice.creditOffer;
  const canApply = useAtomValue(avalonClient.makeReceipt.permissionAtom(props.environmentId));
  const [requestId, setRequestId] = useState<string | null>(null);
  if (offer === null || !canApply) return null;
  const busy = props.busy || actions.busy;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
        <span className="text-foreground">{offer.line}</span>
        <Button
          size="xs"
          variant="outline"
          disabled={busy}
          onClick={() => setRequestId(randomUUID())}
        >
          {offer.action}
        </Button>
      </div>
      <AvalonConfirm
        ask={requestId === null ? null : offer}
        onConfirm={() => {
          if (requestId === null) return;
          void actions.makeReceipt(
            props.itemKey,
            { key: offer.receipt, against: props.itemKey },
            requestId,
          );
        }}
        onClose={() => setRequestId(null)}
      />
    </>
  );
}

/** Each payment with its receipt: open it, or make one. Taking a payment back stays here too. */
export function AvalonInvoicePayments(
  props: AvalonWorkTarget & {
    readonly itemKey: AvalonRecordKey;
    readonly invoice: AvalonInvoiceView;
    readonly actions: MoneyActions;
    readonly canPay: boolean;
    readonly busy: boolean;
    readonly onTakeBack: (paymentId: string) => void;
    readonly onOpenDoc: (key: AvalonRecordKey) => void;
    readonly onOpenKey?: (key: AvalonRecordKey) => void;
  },
) {
  const { invoice, actions } = props;
  const gt = useGT();
  const here = useAvalonOpenHere();
  const canReceipt = useAtomValue(avalonClient.makeReceipt.permissionAtom(props.environmentId));
  const canUnapply = useAtomValue(avalonClient.unapplyCredit.permissionAtom(props.environmentId));
  const canUndoSplit = useAtomValue(
    avalonClient.undoCreditPayment.permissionAtom(props.environmentId),
  );
  const [confirming, setConfirming] = useState<{
    readonly ask: {
      readonly title: string;
      readonly detail: string;
      readonly action: string;
      readonly destructive?: boolean;
    };
    readonly run: () => void;
  } | null>(null);
  const busy = props.busy || actions.busy;
  const [earlierOpen, setEarlierOpen] = useState(false);
  const fold = avalonInvoicePaymentsFold(invoice.payments, earlierOpen);
  return (
    <Section title={AVALON_INVOICES.payments}>
      {invoice.payments.length === 0 ? (
        <p className="text-sm text-muted-foreground">{AVALON_INVOICES.noPayments}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border/60">
          {fold.shown.map((payment) => {
            const { receipt, creditNote, splitCredit, appliedCredit } = payment;
            const number = receipt === null || receipt._tag === "none" ? null : receipt.number;
            return (
              <li key={payment.paymentId} className="flex items-start gap-3 py-2 text-sm">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span
                    className={cn(
                      "tabular-nums",
                      payment.voided ? "text-muted-foreground line-through" : "text-foreground",
                    )}
                  >
                    {payment.amount}
                  </span>
                  {creditNote === null ? null : props.onOpenKey === undefined ? (
                    <span className="text-xs text-muted-foreground">{creditNote.label}</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => props.onOpenKey?.(creditNote.key)}
                      className="self-start rounded text-xs text-muted-foreground underline-offset-2 outline-none ring-ring hover:underline focus-visible:ring-2 focus-visible:ring-inset"
                    >
                      {creditNote.label}
                    </button>
                  )}
                  {splitCredit === null ? null : (
                    <span className="text-xs text-muted-foreground">{splitCredit.line}</span>
                  )}
                  <span className="text-xs break-words text-muted-foreground">
                    {[
                      payment.tds ? AVALON_INVOICES.tdsDeducted : null,
                      payment.when,
                      payment.note,
                      payment.source,
                      payment.voidedLine,
                    ]
                      .filter((part) => part !== null)
                      .join(" · ")}
                  </span>
                  {payment.received === null ? null : (
                    <span className="text-xs break-words text-muted-foreground tabular-nums">
                      {payment.received}
                    </span>
                  )}
                  {number === null ? null : (
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      <ReceiptIcon aria-hidden className="size-3" />
                      {number}
                    </span>
                  )}
                </span>
                <span className="flex shrink-0 flex-wrap justify-end gap-1">
                  {receipt?._tag === "ready" ? (
                    <>
                      <Button
                        size="xs"
                        variant="ghost"
                        aria-label={`${AVALON_INVOICES.openPdf}: ${number ?? payment.amount}`}
                        onClick={() =>
                          void openAvalonDoc(
                            props,
                            receipt.document,
                            () => props.onOpenDoc(receipt.document),
                            here.file,
                          )
                        }
                      >
                        {AVALON_INVOICES.openPdf}
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        aria-label={gt`Open document details: ${{ label: number ?? payment.amount }}`}
                        onClick={() => props.onOpenDoc(receipt.document)}
                      >
                        {gt({ context: "opens a document's details page" })`Details`}
                      </Button>
                    </>
                  ) : receipt === null || !canReceipt ? null : (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={busy}
                      aria-label={`${receipt._tag === "noPdf" ? AVALON_INVOICES.makePdf : AVALON_INVOICES.makeReceipt}: ${payment.amount}`}
                      onClick={() =>
                        void actions.makeReceipt(
                          props.itemKey,
                          receipt._tag === "noPdf"
                            ? { key: receipt.key }
                            : { paymentId: payment.paymentId },
                          `receipt:${payment.paymentId}`,
                        )
                      }
                    >
                      {receipt._tag === "noPdf"
                        ? AVALON_INVOICES.makePdf
                        : AVALON_INVOICES.makeReceipt}
                    </Button>
                  )}
                  {payment.voided || creditNote !== null ? null : splitCredit !== null ? (
                    canUndoSplit ? (
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={busy}
                        aria-label={`${splitCredit.action}: ${splitCredit.key}`}
                        onClick={() =>
                          setConfirming({
                            ask: {
                              title: splitCredit.title,
                              detail: splitCredit.detail,
                              action: splitCredit.action,
                              destructive: true,
                            },
                            run: () =>
                              void actions.undoCreditPayment(props.itemKey, splitCredit.key),
                          })
                        }
                      >
                        {splitCredit.action}
                      </Button>
                    ) : null
                  ) : appliedCredit !== null ? (
                    canUnapply ? (
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={busy}
                        aria-label={`${appliedCredit.action}: ${payment.amount}`}
                        onClick={() =>
                          setConfirming({
                            ask: {
                              title: appliedCredit.title,
                              detail: appliedCredit.detail,
                              action: appliedCredit.action,
                            },
                            run: () => void actions.unapplyCredit(props.itemKey, appliedCredit.key),
                          })
                        }
                      >
                        {appliedCredit.action}
                      </Button>
                    ) : null
                  ) : props.canPay ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={busy}
                      aria-label={`${AVALON_LISTS.entry.takeBack}: ${payment.amount}`}
                      onClick={() => props.onTakeBack(payment.paymentId)}
                    >
                      {AVALON_LISTS.entry.takeBack}
                    </Button>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {fold.earlier === null && fold.hide === null ? null : (
        <div>
          <Button
            size="xs"
            variant="ghost"
            aria-expanded={earlierOpen}
            onClick={() => setEarlierOpen(!earlierOpen)}
          >
            {fold.earlier ?? fold.hide}
          </Button>
        </div>
      )}
      <AvalonConfirm
        ask={confirming?.ask ?? null}
        onConfirm={() => confirming?.run()}
        onClose={() => setConfirming(null)}
      />
    </Section>
  );
}

/** The PDFs made for it, newest first; clicking opens the PDF directly, with Details to open the doc page. */
export function AvalonInvoiceDocuments(props: {
  readonly invoice: AvalonInvoiceView;
  readonly environmentId?: EnvironmentId;
  readonly orgId?: AvalonOrgId;
  readonly onOpenDoc: (key: AvalonRecordKey) => void;
}) {
  const gt = useGT();
  const here = useAvalonOpenHere();
  const { environmentId, orgId } = props;
  const openPdf = (key: AvalonRecordKey) => {
    if (environmentId !== undefined && orgId !== undefined) {
      void openAvalonDoc({ environmentId, orgId }, key, () => props.onOpenDoc(key), here.file);
      return;
    }
    props.onOpenDoc(key);
  };
  return (
    <Section title={AVALON_INVOICES.documents}>
      {props.invoice.documents.length === 0 ? (
        <p className="text-sm text-muted-foreground">{AVALON_INVOICES.noDocuments}</p>
      ) : (
        <ul className="flex flex-col">
          {props.invoice.documents.map((doc) => (
            <li key={doc.key} className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => openPdf(doc.key)}
                className="flex min-h-9 min-w-0 flex-1 items-center gap-3 rounded-md px-1 py-1.5 text-start text-sm outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
              >
                <FileTextIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate text-foreground">{doc.title}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {gt({ context: "verb, opens an invoice PDF" })`Open PDF`}
                </span>
              </button>
              <Button
                size="xs"
                variant="ghost"
                aria-label={gt`Open document details: ${{ title: doc.title }}`}
                onClick={() => props.onOpenDoc(doc.key)}
              >
                {gt({ context: "opens a document's details page" })`Details`}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/** A made file's one way in: it opens over the page, whose viewer also keeps a copy. */
function AvalonPdfButtons(props: {
  readonly environmentId: EnvironmentId;
  readonly file: AvalonDocFile;
}) {
  const { file } = props;
  const gt = useGT();
  const here = useAvalonOpenHere();
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={() => here.file(avalonDocPreviewFile(props.environmentId, file))}
    >
      <EyeIcon />
      {file.mimeType === "application/pdf"
        ? gt({ context: "verb, opens an invoice's PDF" })`Open PDF`
        : gt({ context: "verb, opens a file" })`Open`}
    </Button>
  );
}

/** A doc's made file, such as an invoice's PDF. The host serves these to keep, so the one button is Download. */
export function AvalonDocFileCard(props: {
  readonly environmentId: EnvironmentId;
  readonly file: AvalonDocFile;
}) {
  const { file } = props;
  const [url] = useAssetUrls(props.environmentId, [
    {
      _tag: "attachment",
      attachmentId: file.attachmentId,
      fileName: file.name,
      mimeType: file.mimeType,
    },
  ]);
  const href = url ?? null;
  const row = (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3">
      <FileTextIcon aria-hidden className="size-5 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium text-foreground">{file.name}</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {avalonDocFileLine(file)}
        </span>
      </span>
      <span className="flex gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={href === null}
          render={href === null ? undefined : <a href={href} download={file.name} />}
        >
          <DownloadIcon />
          Download
        </Button>
      </span>
    </div>
  );
  // A PDF is shown in place, above the row that downloads it, as Files shows any file.
  if (file.mimeType === "application/pdf")
    return (
      <>
        <div className="flex h-[70vh] min-h-80 flex-col overflow-hidden rounded-lg border border-border">
          <LazyAttachmentFilePreview
            name={file.name}
            mimeType={file.mimeType}
            sizeBytes={file.bytes}
            asset={{ environmentId: props.environmentId, attachmentId: file.attachmentId }}
          />
        </div>
        {row}
      </>
    );
  // A picture is shown as itself, above the row that downloads it.
  if (href === null || !file.mimeType.startsWith("image/")) return row;
  return (
    <>
      <img
        src={href}
        alt={file.name}
        className="block h-auto max-h-[70vh] w-auto max-w-full rounded-lg border border-border"
      />
      {row}
    </>
  );
}
