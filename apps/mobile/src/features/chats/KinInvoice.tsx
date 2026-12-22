import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  KIN_CREDIT_NOTES_LIST,
  KIN_INVOICE_PAGE,
  KIN_INVOICES,
  KIN_RECEIPTS,
  kinReceiptModeLabel,
  kinReceiptModes,
  kinReceiptReferencePlaceholder,
  kinAdvanceDraft,
  kinAdvanceInput,
  kinBase64Bytes,
  kinDocFileLine,
  kinInvoiceActions,
  kinInvoiceMissingClient,
  kinInvoiceOffersMake,
  kinInvoicePaymentsFold,
  kinReceiptView,
  kinTemplatesFor,
  type KinAdvanceDraft,
  type KinInvoiceView,
} from "@t3tools/client-runtime/kin/kinInvoices";
import { KIN_LISTS, kinMoneyText } from "@t3tools/client-runtime/kin/kinLists";
import {
  KIN_LINES,
  kinLineDrafts,
  kinLinesInput,
  type KinLineDraft,
} from "@t3tools/client-runtime/kin/kinMoneyAnswers";
import {
  kinInvoiceTax,
  kinKeepsLineTax,
  kinLineTax,
} from "@t3tools/client-runtime/kin/kinMoneyForms";
import { kinDefaultTemplate, KIN_TEMPLATES } from "@t3tools/client-runtime/kin/kinTemplates";
import { kinWorkDayOf, kinWorkDueLabel } from "@t3tools/client-runtime/kin/kinWork";
import { KIN_WORK_COPY } from "@t3tools/client-runtime/kin/kinWorkChanges";
import {
  EnvironmentId,
  KinListId,
  KinOrgId,
  KinRecordKey,
  KinRecipe,
  type KinDocFile,
  type KinListDefinition,
  type KinRecord,
  KIN_DEFAULT_HOME_CURRENCY,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";
import { getMessages, T, useGT, useMessages, Var } from "gt-react-native";
import { type ComponentProps, useEffect, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { KinLoadFailed, KinLoadFailedRow } from "./components/KinLoadFailed";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Menu } from "../../components/ui/Menu";
import { Notice } from "../../components/ui/Notice";
import {
  downloadAndShareAttachment,
  nativeViewerErrorMessage,
  writeGeneratedAttachmentFile,
  type AttachmentPreviewFile,
} from "../../lib/attachmentDownload";
import { useNowMinuteMs } from "../../lib/clock";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAssetUrlState } from "../../state/assets";
import {
  KinFoldSection,
  KinWorkFrame,
  KinWorkLoading,
  KinWorkTextField,
} from "./components/KinWorkPieces";
import { KinLinesFields } from "./KinMoneyAnswers";
import type { KinMakeStep } from "./kinMakeStep";
import { useKinOpenChat } from "./state/useKinOpenChat";
import { kinClient } from "./state/kinClient";
import {
  useKinCompanyCountry,
  useKinCompanyProfile,
  useKinHomeCurrency,
  useKinMoneyActions,
  useKinReceipts,
  useKinRecipes,
} from "./state/useKinMoney";
import { useKinEntryLines } from "./state/useKinMoneyAnswers";
import {
  kinWorkChoicesAtom,
  useKinClientAccountsForTax,
  type KinWorkTarget,
} from "./state/useKinWork";
import { useKinSectionNamed } from "./state/useKinShell";
import { useKinWorkLink } from "./state/kinWorkLink";
import { kinDocFilePreview, kinDocFileResource } from "./kinDocFileLook";
import { useKinDocFileOpen, useKinInvoicePdf } from "./state/useKinDocPdf";
import { useKinGate } from "./state/useKinHost";
import { KinGateView } from "./components/KinWorkPieces";
import { runKinCommand } from "@t3tools/client-runtime/kin/kinRunCommand";

type MoneyActions = ReturnType<typeof useKinMoneyActions>;

const INVOICES = KinListId.make("invoices");

/** What a money action said: the number it got, what couldn't be made, or why not. */
export function KinMoneyActionNotice(
  props: Partial<KinWorkTarget> & { readonly actions: MoneyActions },
) {
  const { problem, notice, filed, dismiss } = props.actions;
  const { environmentId, orgId } = props;
  if (problem === null && notice === null) return null;
  if (problem !== null || filed === null || environmentId === undefined || orgId === undefined)
    return (
      <Notice
        message={problem ?? notice ?? ""}
        tone={problem === null ? "default" : "danger"}
        onDismiss={dismiss}
      />
    );
  return (
    <KinFiledNotice
      environmentId={environmentId}
      orgId={orgId}
      message={notice ?? ""}
      filed={filed}
      onDismiss={dismiss}
    />
  );
}

/** A filed document's notice, whose action opens the PDF it made in one tap. */
function KinFiledNotice(
  props: KinWorkTarget & {
    readonly message: string;
    readonly filed: KinRecordKey;
    readonly onDismiss: () => void;
  },
) {
  const gt = useGT();
  const docFile = useKinDocFileOpen(props);
  return (
    <>
      <Notice
        message={props.message}
        onDismiss={props.onDismiss}
        action={{
          label: gt`Open PDF`,
          pending: docFile.opening !== null,
          onPress: () => void docFile.open(props.filed),
        }}
      />
      <FilePreviewModal source={docFile.preview} onRequestClose={docFile.close} />
    </>
  );
}

/** Make invoice, Issue, Void and its way back. */
export function KinInvoiceActions(
  props: KinWorkTarget & {
    readonly itemKey: KinRecordKey;
    readonly invoice: KinInvoiceView;
    readonly def: KinListDefinition | null;
    readonly actions: MoneyActions;
    readonly busy: boolean;
    /** The invoice's client, to edit when Make invoice needs a detail of theirs. */
    readonly party: { readonly key: string; readonly title: string } | null;
    readonly currency?: string;
    /** Opens Make invoice as the entry sheet's next step. */
    readonly onMake: (step: KinMakeStep) => void;
    /** Opens the small form to draft a credit note on an issued open invoice. */
    readonly onCreditNote?: () => void;
  },
) {
  const { environmentId, invoice, actions, itemKey } = props;
  const gt = useGT();
  const m = useMessages();
  const openChat = useKinOpenChat();
  const canDiscuss = useAtomValue(kinClient.workDiscuss.permissionAtom(environmentId));
  const can = kinInvoiceActions(invoice, props.def, {
    render: useAtomValue(kinClient.docRender.permissionAtom(environmentId)),
    issue: useAtomValue(kinClient.workIssue.permissionAtom(environmentId)),
    receipt: useAtomValue(kinClient.makeReceipt.permissionAtom(environmentId)),
    creditNote: useAtomValue(kinClient.draftCreditNote.permissionAtom(environmentId)),
  });
  const found = useKinInvoicePdf(props, invoice);
  const pdf = found._tag === "file" ? found.file : null;
  const offersMake = kinInvoiceOffersMake(can.make, found);
  const [reading, setReading] = useState(false);
  const busy = props.busy || actions.busy || reading;
  const askIssue = async () => {
    setReading(true);
    const next = await actions.nextNumber(itemKey);
    setReading(false);
    Dialog.confirm({
      title: KIN_INVOICES.issueTitle,
      message: [
        invoice.issueTotal,
        next === null ? KIN_INVOICES.issueDetail(invoice.prefix) : KIN_INVOICES.issueNumber(next),
      ]
        .filter((line) => line !== null)
        .join("\n"),
      confirmText: KIN_INVOICES.issue,
      onConfirm: () => void actions.issue(itemKey),
    });
  };
  const offersCreditNote = can.creditNote && props.onCreditNote !== undefined;
  // Issue is this page's one filled button on a draft; the rest wait under More, Void last.
  const more = [
    ...(offersMake ? [{ id: MORE.pdf, title: KIN_INVOICES.makePdf, image: "doc.text" }] : []),
    ...(offersCreditNote ? [{ id: MORE.creditNote, title: KIN_INVOICES.creditNoteButton }] : []),
    ...(can.void
      ? [
          {
            id: MORE.void,
            title: KIN_INVOICES.voidAction,
            image: "nosign",
            attributes: { destructive: true },
          },
        ]
      : []),
  ];
  if (!canDiscuss && !can.issue && !can.unvoid && more.length === 0 && pdf === null) return null;
  return (
    <View className="gap-2">
      {can.issue ? (
        <Button
          tone="primary"
          fullWidth
          icon="checkmark.circle"
          label={KIN_INVOICE_PAGE.issue}
          loading={actions.busy || reading}
          disabled={busy}
          onPress={() => void askIssue()}
        />
      ) : null}
      {pdf === null ? null : (
        <KinPdfButtons environmentId={environmentId} file={pdf} disabled={busy} />
      )}
      {canDiscuss ? (
        <Button
          tone="secondary"
          fullWidth
          icon="bubble.left"
          label={gt`Discuss`}
          accessibilityHint={m(KIN_INVOICE_PAGE.discussion)}
          disabled={busy}
          onPress={() => void actions.discussInvoice(itemKey, openChat)}
        />
      ) : null}
      {can.unvoid ? (
        <Button
          tone="secondary"
          fullWidth
          icon="arrow.uturn.backward"
          label={KIN_INVOICES.unvoid}
          disabled={busy}
          onPress={() => void actions.unvoid(itemKey)}
        />
      ) : null}
      {more.length === 0 ? null : (
        <Menu
          title={KIN_INVOICE_PAGE.more}
          accessibilityRole="button"
          accessibilityLabel={KIN_INVOICE_PAGE.more}
          actions={more}
          onPressAction={({ nativeEvent: { event } }) => {
            if (busy) return;
            if (event === MORE.pdf)
              props.onMake({
                list: INVOICES,
                currency: props.currency ?? KIN_DEFAULT_HOME_CURRENCY,
                party: props.party,
              });
            else if (event === MORE.creditNote) {
              actions.dismiss();
              props.onCreditNote?.();
            } else if (event === MORE.void)
              Dialog.confirm({
                title: KIN_INVOICES.voidTitle,
                message: m(KIN_INVOICES.voidDetail),
                confirmText: KIN_INVOICES.voidAction,
                destructive: true,
                onConfirm: () => void actions.void(itemKey),
              });
          }}
        >
          <View pointerEvents="none">
            <Button
              tone="secondary"
              fullWidth
              icon="ellipsis"
              label={KIN_INVOICE_PAGE.more}
              disabled={busy}
              onPress={() => {}}
            />
          </View>
        </Menu>
      )}
    </View>
  );
}

const MORE = { pdf: "pdf", creditNote: "credit-note", void: "void" } as const;

/** Balance due and what came in; a void invoice says so instead of owing. */
/** Where the invoice was sent from Kin, newest first. */
export function KinInvoiceSent(props: { readonly invoice: KinInvoiceView }) {
  if (props.invoice.sent.length === 0) return null;
  return (
    <View className="gap-0.5">
      {props.invoice.sent.map((line) => (
        <Text key={line} textRole="footnote" className="text-foreground-muted">
          {line}
        </Text>
      ))}
    </View>
  );
}

export function KinInvoiceFigures(props: { readonly invoice: KinInvoiceView }) {
  const { invoice } = props;
  if (invoice.void)
    return (
      <Text textRole="footnote" className="text-foreground-muted">
        {KIN_INVOICES.voidNote}
      </Text>
    );
  if (
    invoice.balance === null &&
    invoice.received === null &&
    invoice.credited === null &&
    invoice.tdsDeducted === null
  )
    return null;
  return (
    <View className="flex-row flex-wrap gap-x-6 gap-y-2">
      {invoice.balance === null ? null : (
        <View className="gap-0.5">
          <Text textRole="footnote" className="text-foreground-muted">
            {KIN_INVOICES.balance}
          </Text>
          <Text textRole="body" selectable className="tabular-nums text-foreground">
            {invoice.settled ? KIN_INVOICES.paidInFull : invoice.balance}
          </Text>
        </View>
      )}
      {invoice.received === null ? null : (
        <View className="gap-0.5">
          <Text textRole="footnote" className="text-foreground-muted">
            {KIN_INVOICES.received}
          </Text>
          <Text textRole="body" selectable className="tabular-nums text-foreground">
            {invoice.received}
          </Text>
        </View>
      )}
      {invoice.credited === null ? null : (
        <View className="gap-0.5">
          <Text textRole="footnote" className="text-foreground-muted">
            {KIN_INVOICES.credited}
          </Text>
          <Text textRole="body" selectable className="tabular-nums text-foreground">
            {invoice.credited}
          </Text>
        </View>
      )}
      {invoice.tdsDeducted === null ? null : (
        <View className="gap-0.5">
          <Text textRole="footnote" className="text-foreground-muted">
            {KIN_INVOICES.tdsDeducted}
          </Text>
          <Text textRole="body" selectable className="tabular-nums text-foreground">
            {invoice.tdsDeducted}
          </Text>
        </View>
      )}
      {invoice.bank === null ? null : (
        <Text textRole="footnote" className="w-full text-foreground-muted">
          {invoice.bank}
        </Text>
      )}
    </View>
  );
}

/** Offers an unapplied client credit that fits this invoice, owner level only. */
export function KinInvoiceCreditOffer(
  props: KinWorkTarget & {
    readonly itemKey: KinRecordKey;
    readonly invoice: KinInvoiceView;
    readonly actions: MoneyActions;
    readonly busy: boolean;
  },
) {
  const { invoice, actions } = props;
  const offer = invoice.creditOffer;
  const canApply = useAtomValue(kinClient.makeReceipt.permissionAtom(props.environmentId));
  if (offer === null || !canApply) return null;
  const busy = props.busy || actions.busy;
  return (
    <ListSection>
      <ListRowLayout label={offer.line} />
      <ListActionRow
        label={offer.action}
        disabled={busy}
        onPress={() => {
          const requestId = uuidv4();
          Dialog.confirm({
            title: offer.title,
            message: offer.detail,
            confirmText: offer.action,
            onConfirm: () =>
              void actions.makeReceipt(
                props.itemKey,
                { key: offer.receipt, against: props.itemKey },
                requestId,
              ),
          });
        }}
      />
    </ListSection>
  );
}

/** Each payment with its receipt, and taking a payment back. */
export function KinInvoicePayments(
  props: KinWorkTarget & {
    readonly itemKey: KinRecordKey;
    readonly invoice: KinInvoiceView;
    readonly actions: MoneyActions;
    readonly canPay: boolean;
    readonly busy: boolean;
    readonly onTakeBack: (paymentId: string) => void;
  },
) {
  const openRecord = useKinWorkLink();
  const gt = useGT();
  const { environmentId, orgId, invoice, actions } = props;
  const docFile = useKinDocFileOpen(props);
  const canReceipt = useAtomValue(kinClient.makeReceipt.permissionAtom(environmentId));
  const canUnapply = useAtomValue(kinClient.unapplyCredit.permissionAtom(environmentId));
  const canUndoSplit = useAtomValue(kinClient.undoCreditPayment.permissionAtom(environmentId));
  const busy = props.busy || actions.busy;
  const [earlierOpen, setEarlierOpen] = useState(false);
  const fold = kinInvoicePaymentsFold(invoice.payments, earlierOpen);
  return (
    <ListSection title={KIN_INVOICES.payments}>
      {invoice.payments.length === 0 ? (
        <Text textRole="body" className="px-4 py-3 text-foreground-muted">
          {KIN_INVOICES.noPayments}
        </Text>
      ) : (
        fold.shown.map((payment) => {
          const { receipt, creditNote, splitCredit, appliedCredit } = payment;
          const number = receipt === null || receipt._tag === "none" ? null : receipt.number;
          const detail = [
            creditNote?.label ?? null,
            splitCredit?.line ?? null,
            payment.tds ? KIN_INVOICES.tdsDeducted : null,
            payment.when,
            payment.note,
            payment.source,
            number === null ? null : `Receipt ${number}`,
            payment.voidedLine,
          ]
            .filter((part) => part !== null)
            .join(" · ");
          return (
            <View key={payment.paymentId}>
              {creditNote !== null ? (
                <ListRow
                  label={payment.amount}
                  description={detail}
                  disabled={payment.voided}
                  onPress={() =>
                    openRecord("KinWorkItem", { environmentId, orgId, task: creditNote.key })
                  }
                />
              ) : receipt?._tag === "ready" ? (
                // A payment with its receipt opens the receipt's PDF from its own row.
                <ListRow
                  label={payment.amount}
                  description={detail}
                  {...(payment.received === null
                    ? {}
                    : {
                        meta: (
                          <Text textRole="footnote" className="tabular-nums text-foreground-muted">
                            {payment.received}
                          </Text>
                        ),
                      })}
                  disabled={docFile.opening !== null}
                  onPress={() => void docFile.open(receipt.document)}
                />
              ) : (
                <ListRowLayout
                  label={payment.amount}
                  description={detail}
                  {...(payment.received === null
                    ? {}
                    : {
                        meta: (
                          <Text textRole="footnote" className="tabular-nums text-foreground-muted">
                            {payment.received}
                          </Text>
                        ),
                      })}
                  disabled={payment.voided}
                />
              )}
              {receipt?._tag === "ready" || receipt === null || !canReceipt ? null : (
                <ListActionRow
                  label={
                    receipt._tag === "noPdf"
                      ? gt`Make PDF for ${{ amount: payment.amount }}`
                      : gt`Issue receipt for ${{ amount: payment.amount }}`
                  }
                  disabled={busy}
                  onPress={() =>
                    void actions.makeReceipt(
                      props.itemKey,
                      receipt._tag === "noPdf"
                        ? { key: receipt.key }
                        : { paymentId: payment.paymentId },
                      `receipt:${payment.paymentId}`,
                    )
                  }
                />
              )}
              {payment.voided || creditNote !== null ? null : splitCredit !== null ? (
                canUndoSplit ? (
                  <ListActionRow
                    label={splitCredit.action}
                    tone="danger"
                    disabled={busy}
                    onPress={() =>
                      Dialog.confirm({
                        title: splitCredit.title,
                        message: splitCredit.detail,
                        confirmText: splitCredit.action,
                        destructive: true,
                        onConfirm: () =>
                          void actions.undoCreditPayment(props.itemKey, splitCredit.key),
                      })
                    }
                  />
                ) : null
              ) : appliedCredit !== null ? (
                canUnapply ? (
                  <ListActionRow
                    label={appliedCredit.action}
                    disabled={busy}
                    onPress={() =>
                      Dialog.confirm({
                        title: appliedCredit.title,
                        message: appliedCredit.detail,
                        confirmText: appliedCredit.action,
                        onConfirm: () =>
                          void actions.unapplyCredit(props.itemKey, appliedCredit.key),
                      })
                    }
                  />
                ) : null
              ) : props.canPay ? (
                <ListActionRow
                  label={`${KIN_LISTS.entry.takeBack} ${payment.amount}`}
                  tone="danger"
                  disabled={busy}
                  onPress={() => props.onTakeBack(payment.paymentId)}
                />
              ) : null}
            </View>
          );
        })
      )}
      {fold.earlier === null && fold.hide === null ? null : (
        <ListActionRow
          label={fold.earlier ?? fold.hide ?? ""}
          onPress={() => setEarlierOpen(!earlierOpen)}
        />
      )}
      <FilePreviewModal source={docFile.preview} onRequestClose={docFile.close} />
    </ListSection>
  );
}

/** The PDFs made for it, newest first, each opened straight in the viewer. */
export function KinInvoiceDocuments(props: KinWorkTarget & { readonly invoice: KinInvoiceView }) {
  const gt = useGT();
  const docFile = useKinDocFileOpen(props);
  const found = useKinInvoicePdf(props, props.invoice);
  return (
    <ListSection title={KIN_INVOICES.documents}>
      {props.invoice.documents.length === 0 ? (
        <Text textRole="body" className="px-4 py-3 text-foreground-muted">
          {KIN_INVOICES.noDocuments}
        </Text>
      ) : (
        props.invoice.documents.map((doc) => (
          <ListRow
            key={doc.key}
            icon="doc.text"
            label={doc.title}
            detail={
              found._tag === "file" && found.key === doc.key ? gt`Open PDF` : gt`Open document`
            }
            disabled={docFile.opening !== null}
            onPress={() => void docFile.open(doc.key)}
          />
        ))
      )}
      <FilePreviewModal source={docFile.preview} onRequestClose={docFile.close} />
    </ListSection>
  );
}

/** A doc's made file, such as an invoice's PDF: open it in the system viewer, or share it. */
// Outside the components: the React Compiler can't lower try statements.
async function shareFile(
  url: string,
  attachment: { readonly name: string; readonly mimeType: string },
): Promise<string | null> {
  try {
    await downloadAndShareAttachment({ url, attachment, signal: new AbortController().signal });
    return null;
  } catch (cause) {
    return nativeViewerErrorMessage(cause, await getMessages());
  }
}

async function kinSharePreview(shown: {
  readonly file: AttachmentPreviewFile;
}): Promise<string | null> {
  try {
    await shown.file.share(new AbortController().signal);
    return null;
  } catch (cause) {
    return nativeViewerErrorMessage(cause, await getMessages());
  }
}

async function kinWritePreview(file: {
  readonly name: string;
  readonly mimeType: string;
  readonly base64: string;
}): Promise<AttachmentPreviewFile | string> {
  try {
    return await writeGeneratedAttachmentFile({
      bytes: kinBase64Bytes(file.base64),
      attachment: { name: file.name, mimeType: file.mimeType },
    });
  } catch (cause) {
    return nativeViewerErrorMessage(cause, await getMessages());
  }
}

/** Shares a doc's made file through the system sheet, once its download address is known. */
function useKinDocFileShare(environmentId: EnvironmentId, file: KinDocFile) {
  const preview = kinDocFilePreview(environmentId, file);
  const asset = useAssetUrlState(environmentId, kinDocFileResource(file));
  const url = asset._tag === "Success" ? asset.url : null;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const share = async () => {
    if (url === null) return;
    setBusy(true);
    setProblem(null);
    setProblem(await shareFile(url, { name: file.name, mimeType: file.mimeType }));
    setBusy(false);
  };
  return { preview, ready: url !== null, busy, problem, share };
}

export function KinDocFileRows(props: {
  readonly environmentId: EnvironmentId;
  readonly file: KinDocFile;
}) {
  const { file } = props;
  const shared = useKinDocFileShare(props.environmentId, file);
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  return (
    <View className="gap-2">
      <ListSection>
        {/* The file's own row opens it. */}
        <ListRow
          icon="doc.text"
          label={file.name}
          description={kinDocFileLine(file)}
          onPress={() => setPreview(shared.preview)}
        />
        <ListActionRow
          label="Share or save"
          loading={shared.busy}
          disabled={!shared.ready || shared.busy}
          onPress={() => void shared.share()}
        />
      </ListSection>
      {shared.problem === null ? null : <Notice message={shared.problem} tone="danger" />}
      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
    </View>
  );
}

/** An invoice's made PDF at the top of its page: open it in one tap, or share it. */
function KinPdfButtons(props: {
  readonly environmentId: EnvironmentId;
  readonly file: KinDocFile;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const shared = useKinDocFileShare(props.environmentId, props.file);
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  return (
    <View className="gap-2">
      <View className="flex-row gap-2">
        <View className="flex-1">
          <Button
            tone="secondary"
            fullWidth
            icon="doc.text"
            label={gt`Open PDF`}
            accessibilityHint={props.file.name}
            disabled={props.disabled}
            onPress={() => setPreview(shared.preview)}
          />
        </View>
        <View className="flex-1">
          <Button
            tone="secondary"
            fullWidth
            icon="square.and.arrow.up"
            label={gt({ context: "verb, shares a file" })`Share`}
            loading={shared.busy}
            disabled={props.disabled || !shared.ready || shared.busy}
            onPress={() => void shared.share()}
          />
        </View>
      </View>
      {shared.problem === null ? null : <Notice message={shared.problem} tone="danger" />}
      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
    </View>
  );
}

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(KinOrgId);
const decodeKey = Schema.decodeUnknownOption(KinRecordKey);

const targetOf = (params: { readonly environmentId: string; readonly orgId: string }) => {
  const environmentId = Option.getOrNull(decodeEnvironmentId(params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(params.orgId));
  return environmentId === null || orgId === null ? null : { environmentId, orgId };
};

/**
 * Pick a template, see the PDF as it would be made, then file it: the entry's sheet turns into
 * this form, with Back to the entry, never a second sheet over it.
 */
export function KinMakeDocumentStep(
  props: KinWorkTarget &
    KinMakeStep & {
      readonly itemKey: KinRecordKey;
      readonly onBack: () => void;
      readonly inline?: boolean | undefined;
    },
) {
  const navigation = useNavigation();
  const gt = useGT();
  const actions = useKinMoneyActions(props);
  const hasLines = props.list !== KIN_CREDIT_NOTES_LIST;
  const named = useKinSectionNamed(props.environmentId);
  const profile = useKinCompanyProfile(props, true);
  const tax = profile.state._tag === "ready" ? kinInvoiceTax(profile.state.value) : null;
  const partyKey = Option.getOrNull(decodeKey(props.party?.key));
  const clientAccountsForTax = useKinClientAccountsForTax(props, partyKey);
  const [gstRate, setGstRate] = useState<string | null>(null);
  const rawLineTax = kinLineTax(tax, { clientAccountsForTax, gstRate });
  const lineTax = rawLineTax.show
    ? rawLineTax
    : { show: false as const, note: rawLineTax.note === null ? null : named(rawLineTax.note) };
  const readLines = useKinEntryLines(props);
  const [lines, setLines] = useState<ReadonlyArray<KinLineDraft> | null>(hasLines ? null : []);
  const [linesProblem, setLinesProblem] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the lines its last document was made with from the host once, when the sheet opens
  useEffect(() => {
    if (!hasLines) return;
    let live = true;
    void readLines(props.itemKey).then((held) => {
      if (live) {
        setLines(kinLineDrafts(held?.lines ?? null));
        setGstRate(held?.gstRate ?? null);
      }
    });
    return () => {
      live = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- once per entry; the reader is remade every render
  }, [props.itemKey, hasLines]);
  const inputsOf = (recipe: KinRecipe) => {
    if (!hasLines) return {};
    const checked = kinLinesInput(lines ?? [], props.currency, {
      tax: lineTax.show,
      keepStoredTax: kinKeepsLineTax(tax),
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
  const gate = useKinGate(
    kinClient.docRender.permissionStateAtom(props.environmentId),
    props.environmentId,
  );
  const allowed = gate === null;
  const recipes = useKinRecipes(props, allowed);
  const [picked, setPicked] = useState<string | null>(null);
  const [previewed, setPreviewed] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [shown, setShown] = useState<{
    readonly file: AttachmentPreviewFile;
    readonly name: string;
    readonly mimeType: string;
  } | null>(null);
  const [viewing, setViewing] = useState(false);
  const [sharing, setSharing] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- deletes the preview's cached file once a new preview replaces it or the step closes
  useEffect(() => () => shown?.file.dispose(), [shown]);
  const [requestId] = useState(uuidv4);
  const close = props.onBack;
  const title = KIN_INVOICES.makePdf;
  if (!allowed) {
    const gateView = (
      <KinGateView gate={gate ?? "refused"} refused={KIN_LISTS.onlyOwner} label={title} />
    );
    if (props.inline)
      return (
        <View className="gap-3">
          {gateView}
          <View className="flex-row justify-start">
            <Button tone="secondary" size="compact" label={KIN_WORK_COPY.cancel} onPress={close} />
          </View>
        </View>
      );
    return (
      <KinWorkFrame title={title} onBack={close} guardBack>
        {gateView}
      </KinWorkFrame>
    );
  }
  const { state } = recipes;
  const templates = state._tag === "ready" ? kinTemplatesFor(state.value.recipes, props.list) : [];
  const recipe = templates.find((one) => one.name === picked) ?? kinDefaultTemplate(templates);
  const missing = kinInvoiceMissingClient(actions.problem, props.party);
  const preview = async () => {
    if (recipe === null) return;
    const inputs = inputsOf(recipe);
    if (inputs === null) return;
    setFailed(null);
    const files = await actions.preview(recipe.name, props.itemKey, inputs);
    const file = files?.[0];
    if (file === undefined) {
      if (files !== null) setFailed(KIN_INVOICES.previewFailed);
      return;
    }
    const written = await kinWritePreview(file);
    if (typeof written === "string") return setFailed(written);
    setShown({ file: written, name: file.name, mimeType: file.mimeType });
    setViewing(true);
    setPreviewed(recipe.name);
  };
  const sharePreview = async () => {
    if (shown === null) return;
    setSharing(true);
    setFailed(null);
    setFailed(await kinSharePreview(shown));
    setSharing(false);
  };
  const ready = recipe !== null && previewed === recipe.name;
  const confirm =
    recipe === null
      ? undefined
      : {
          label: KIN_INVOICES.file,
          loading: actions.busy && ready,
          disabled: actions.busy || !ready,
          onPress: async () => {
            const inputs = inputsOf(recipe);
            if (inputs === null) return;
            if ((await actions.file(recipe.name, props.itemKey, requestId, inputs)) !== null)
              close();
          },
        };
  const body = (
    <>
      {state._tag === "loading" ? (
        <KinWorkLoading label="Loading templates" />
      ) : state._tag !== "ready" ? (
        <KinLoadFailed
          title={KIN_TEMPLATES.loadFailed}
          cause={state._tag === "failed" ? state.cause : null}
          onRetry={recipes.refresh}
        />
      ) : recipe === null ? (
        <EmptyState
          variant="plain"
          title={KIN_INVOICES.noTemplate(props.list).title}
          detail={KIN_INVOICES.noTemplate(props.list).detail}
        />
      ) : (
        <>
          {templates.length > 1 ? (
            <ListSection title={KIN_INVOICES.template}>
              <Menu
                title={KIN_INVOICES.template}
                accessibilityRole="button"
                accessibilityLabel={`${KIN_INVOICES.template}: ${recipe.title}. Change`}
                actions={templates.map((one) => ({
                  id: one.name,
                  title: one.title,
                  state: one.name === recipe.name ? ("on" as const) : ("off" as const),
                }))}
                onPressAction={({ nativeEvent: { event } }) => {
                  setPicked(templates.find((one) => one.name === event)?.name ?? null);
                  setPreviewed(null);
                }}
              >
                <View pointerEvents="none">
                  <ListRowLayout label={recipe.title} detail={KIN_INVOICES.template} />
                </View>
              </Menu>
            </ListSection>
          ) : null}
          {recipe.description.trim() === "" ? null : (
            <Text textRole="footnote" className="px-2 text-foreground-muted">
              {recipe.description}
            </Text>
          )}
          {!hasLines ? null : lines === null ? (
            <KinWorkLoading label={KIN_LINES.title} />
          ) : (
            <KinLinesFields
              lines={lines}
              disabled={actions.busy}
              {...(tax === null ? {} : { codes: tax._tag === "gst" })}
              tax={lineTax}
              onChange={(next) => {
                setLines(next);
                setLinesProblem(null);
                setPreviewed(null);
              }}
            />
          )}
          {linesProblem === null ? null : <Notice message={linesProblem} tone="danger" />}
          <Button
            tone={ready ? "secondary" : "primary"}
            fullWidth
            label={actions.busy && !ready ? KIN_INVOICES.previewing : KIN_INVOICES.preview}
            loading={actions.busy && !ready}
            disabled={actions.busy}
            onPress={() => void preview()}
          />
          {ready && shown !== null ? (
            <>
              <View className="flex-row gap-2">
                <View className="flex-1">
                  <Button
                    tone="secondary"
                    fullWidth
                    icon="doc.text"
                    label={gt`View again`}
                    disabled={actions.busy}
                    onPress={() => setViewing(true)}
                  />
                </View>
                <View className="flex-1">
                  <Button
                    tone="secondary"
                    fullWidth
                    icon="square.and.arrow.up"
                    label={gt`Share preview`}
                    loading={sharing}
                    disabled={actions.busy || sharing}
                    onPress={() => void sharePreview()}
                  />
                </View>
              </View>
              <Text textRole="footnote" className="px-2 text-foreground-muted">
                <T>
                  Looks right? Tap <Var>{KIN_INVOICES.file}</Var> to keep it under Documents.
                </T>
              </Text>
            </>
          ) : null}
          {failed === null ? null : <Notice message={failed} tone="danger" />}
          <KinMoneyActionNotice actions={actions} />
          {missing === null ? null : (
            <View className="gap-2 px-2">
              <Text textRole="body" className="text-foreground">
                {KIN_INVOICES.missingClient(missing.name)}
              </Text>
              <Button
                tone="secondary"
                fullWidth
                label={KIN_INVOICES.editClient(missing.name)}
                onPress={() => {
                  actions.dismiss();
                  navigation.navigate("KinClientForm", {
                    environmentId: props.environmentId,
                    orgId: props.orgId,
                    party: missing.key,
                  });
                }}
              />
            </View>
          )}
        </>
      )}
      <FilePreviewModal
        source={
          shown === null || !viewing
            ? null
            : { kind: "pdf", uri: shown.file.uri, name: shown.name, mimeType: shown.mimeType }
        }
        onRequestClose={() => setViewing(false)}
      />
    </>
  );
  if (props.inline) {
    return (
      <View className="gap-4">
        <View className="flex-row items-center justify-between gap-2 px-2">
          <Text textRole="headline" accessibilityRole="header" className="font-t3-medium">
            {title}
          </Text>
          <Button
            tone="secondary"
            size="compact"
            label={KIN_WORK_COPY.cancel}
            disabled={actions.busy}
            onPress={close}
          />
        </View>
        {body}
        {confirm === undefined ? null : (
          <Button
            tone="primary"
            fullWidth
            label={confirm.label}
            loading={confirm.loading}
            disabled={confirm.disabled}
            onPress={() => void confirm.onPress()}
          />
        )}
      </View>
    );
  }
  return (
    <KinWorkFrame
      title={title}
      form
      showTop={linesProblem}
      onBack={close}
      guardBack
      confirm={confirm}
    >
      {body}
    </KinWorkFrame>
  );
}

/** Money's receipts, inside Money. */
export function KinReceiptsSection(props: KinWorkTarget & { readonly seq: number | null }) {
  const navigation = useNavigation();
  const docFile = useKinDocFileOpen(props);
  const { environmentId, orgId } = props;
  const named = useKinSectionNamed(environmentId);
  const gt = useGT();
  const canRead = useAtomValue(kinClient.receiptsRead.permissionAtom(environmentId));
  const canMake = useAtomValue(kinClient.makeReceipt.permissionAtom(environmentId));
  const { state, refresh } = useKinReceipts(props, { enabled: canRead });
  const now = new Date(useNowMinuteMs());
  const [all, setAll] = useState(false);
  if (!canRead || state._tag === "refused") return null;
  const receipts =
    state._tag === "ready" ? state.value.receipts.map((one) => kinReceiptView(one, now)) : [];
  const shown = all ? receipts : receipts.slice(0, 8);
  // Absent with none: Money's Add makes the first one.
  if (state._tag === "ready" && receipts.length === 0) return null;
  const settable = receipts.filter((one) => one.settable !== null).length;
  return (
    <KinFoldSection
      title={KIN_RECEIPTS.title}
      summary={
        state._tag !== "ready"
          ? null
          : [
              receipts.length === 1 ? "1 receipt" : `${receipts.length} receipts`,
              settable === 0 ? null : `${settable} to set against an invoice`,
            ]
              .filter((part) => part !== null)
              .join(", ")
      }
    >
      {state._tag === "loading" ? (
        <KinWorkLoading label="Loading receipts" />
      ) : state._tag !== "ready" ? (
        <KinLoadFailedRow
          title="Couldn't load receipts"
          cause={state._tag === "failed" ? state.cause : null}
          onRetry={refresh}
        />
      ) : receipts.length === 0 ? (
        <Text textRole="body" className="px-4 py-3 text-foreground-muted">
          {named(KIN_RECEIPTS.empty)}
        </Text>
      ) : (
        shown.map((receipt) => (
          <View key={receipt.key}>
            {/* A receipt with its PDF opens it from its own row. */}
            <KinReceiptRow
              label={[
                receipt.heading,
                receipt.advance ? KIN_RECEIPTS.advance : null,
                receipt.void ? KIN_RECEIPTS.void : null,
              ]
                .filter((part) => part !== null)
                .join(" · ")}
              description={[receipt.when, receipt.from, receipt.towards, receipt.applied]
                .filter((part) => part !== null)
                .join(" · ")}
              detail={receipt.amount ?? undefined}
              disabled={receipt.void || docFile.opening !== null}
              onOpen={
                receipt.document === null
                  ? null
                  : () => receipt.document !== null && void docFile.open(receipt.document)
              }
            />
            {receipt.settable === null || !canMake ? null : (
              <ListActionRow
                label={KIN_RECEIPTS.setAgainst}
                onPress={() =>
                  navigation.navigate("KinReceiptApply", {
                    environmentId,
                    orgId,
                    receipt: receipt.key,
                    ...(receipt.settable?.party == null ? {} : { party: receipt.settable.party }),
                  })
                }
              />
            )}
          </View>
        ))
      )}
      {receipts.length > 8 && !all ? (
        <ListActionRow label={`Show all ${receipts.length}`} onPress={() => setAll(true)} />
      ) : null}
      {canMake ? (
        <ListActionRow
          label={gt`Issue receipt`}
          description={KIN_RECEIPTS.newDetail}
          onPress={() => navigation.navigate("KinReceiptNew", { environmentId, orgId })}
        />
      ) : null}
      <FilePreviewModal source={docFile.preview} onRequestClose={docFile.close} />
    </KinFoldSection>
  );
}

export type KinReceiptNewParams = { readonly environmentId: string; readonly orgId: string };

/** Money received before any invoice: its receipt, numbered, with its PDF. */
export function KinReceiptNewScreen({ route }: StaticScreenProps<KinReceiptNewParams>) {
  const navigation = useNavigation();
  const target = targetOf(route.params);
  if (target === null)
    return (
      <KinWorkFrame title={KIN_RECEIPTS.newReceipt} onClose={() => navigation.goBack()}>
        <EmptyState variant="plain" {...KIN_LISTS.entry.gone} />
      </KinWorkFrame>
    );
  return <ReceiptForm {...target} />;
}

function ReceiptForm(props: KinWorkTarget) {
  const gt = useGT();
  const navigation = useNavigation();
  const named = useKinSectionNamed(props.environmentId);
  const actions = useKinMoneyActions(props);
  // A plain number is in the home currency; a typed symbol or code still names its own.
  const home = useKinHomeCurrency(props) ?? KIN_DEFAULT_HOME_CURRENCY;
  const country = useKinCompanyCountry(props);
  const now = new Date(useNowMinuteMs());
  const today = kinWorkDayOf(now);
  const [draft, setDraft] = useState<KinAdvanceDraft>(() => kinAdvanceDraft(today));
  const [problem, setProblem] = useState<string | null>(null);
  const [requestId] = useState(uuidv4);
  const clients =
    Option.getOrNull(AsyncResult.value(useAtomValue(kinWorkChoicesAtom(props))))?.clients ?? [];
  const payer = clients.find((one) => one.key === draft.party) ?? null;
  const days = [0, 1, 2, 3, 4, 5, 6].map((back) => {
    const day = new Date(now);
    day.setDate(day.getDate() - back);
    return kinWorkDayOf(day);
  });
  const close = () => navigation.goBack();
  const save = async () => {
    const checked = kinAdvanceInput(props.orgId, draft, home, requestId);
    if (!checked.ok) return setProblem(checked.problem);
    setProblem(null);
    const { orgId: _orgId, clientRequestId, ...input } = checked.input;
    if ((await actions.makeReceipt(undefined, input, clientRequestId)) !== null) close();
  };
  return (
    <KinWorkFrame
      title={KIN_RECEIPTS.newReceipt}
      form
      onClose={close}
      confirm={{
        label: gt`Issue receipt`,
        onPress: () => void save(),
        loading: actions.busy,
        disabled: actions.busy || draft.amount.trim() === "",
      }}
    >
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {KIN_RECEIPTS.newDetail}
      </Text>
      {problem === null && actions.problem === null ? null : (
        <Notice message={problem ?? actions.problem ?? ""} tone="danger" />
      )}
      <ListSection>
        <Menu
          title={KIN_RECEIPTS.party}
          accessibilityRole="button"
          accessibilityLabel={`${KIN_RECEIPTS.party}: ${payer?.name ?? named(KIN_RECEIPTS.noClient)}. Change`}
          actions={[
            { id: "", title: named(KIN_RECEIPTS.noClient), state: payer === null ? "on" : "off" },
            ...clients.map((one) => ({
              id: one.key,
              title: one.name,
              state: one.key === draft.party ? ("on" as const) : ("off" as const),
            })),
          ]}
          onPressAction={({ nativeEvent: { event } }) =>
            setDraft({ ...draft, party: clients.find((one) => one.key === event)?.key ?? null })
          }
        >
          <View pointerEvents="none">
            <ListRowLayout
              label={payer?.name ?? named(KIN_RECEIPTS.noClient)}
              detail={KIN_RECEIPTS.party}
            />
          </View>
        </Menu>
        <Menu
          title={KIN_RECEIPTS.day}
          accessibilityRole="button"
          accessibilityLabel={`${KIN_RECEIPTS.day}: ${kinWorkDueLabel(draft.receivedOn, now)}. Change`}
          actions={days.map((day) => ({
            id: day,
            title: kinWorkDueLabel(day, now),
            state: day === draft.receivedOn ? ("on" as const) : ("off" as const),
          }))}
          onPressAction={({ nativeEvent: { event } }) => setDraft({ ...draft, receivedOn: event })}
        >
          <View pointerEvents="none">
            <ListRowLayout
              icon="clock"
              label={kinWorkDueLabel(draft.receivedOn, now)}
              detail={KIN_RECEIPTS.day}
            />
          </View>
        </Menu>
      </ListSection>
      <KinWorkTextField
        label={KIN_RECEIPTS.amount}
        value={draft.amount}
        onChangeText={(amount) => setDraft({ ...draft, amount })}
        keyboard="numbers"
        autoFocus
      />
      <KinWorkTextField
        label={KIN_RECEIPTS.towards}
        value={draft.towards}
        onChangeText={(towards) => setDraft({ ...draft, towards })}
        maxLength={300}
      />
      <ListSection>
        <Menu
          title={KIN_RECEIPTS.mode}
          accessibilityRole="button"
          accessibilityLabel={`${KIN_RECEIPTS.mode}: ${kinReceiptModeLabel(draft.mode)}. Change`}
          actions={[
            { id: "", title: KIN_RECEIPTS.noMode, state: draft.mode === "" ? "on" : "off" },
            ...kinReceiptModes(country).map((one) => ({
              id: one.value,
              title: one.label,
              state: one.value === draft.mode ? ("on" as const) : ("off" as const),
            })),
          ]}
          onPressAction={({ nativeEvent: { event } }) => setDraft({ ...draft, mode: event })}
        >
          <View pointerEvents="none">
            <ListRowLayout label={kinReceiptModeLabel(draft.mode)} detail={KIN_RECEIPTS.mode} />
          </View>
        </Menu>
      </ListSection>
      <KinWorkTextField
        label={KIN_RECEIPTS.reference}
        value={draft.reference}
        onChangeText={(reference) => setDraft({ ...draft, reference })}
        placeholder={kinReceiptReferencePlaceholder(country)}
        maxLength={120}
      />
    </KinWorkFrame>
  );
}

export type KinReceiptApplyParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly receipt: string;
  readonly party?: string;
};

/** Puts an advance against one of the client's open invoices, as a payment on it. */
export function KinReceiptApplyScreen({ route }: StaticScreenProps<KinReceiptApplyParams>) {
  const navigation = useNavigation();
  const target = targetOf(route.params);
  const receipt = Option.getOrNull(decodeKey(route.params.receipt));
  if (target === null || receipt === null)
    return (
      <KinWorkFrame title={KIN_RECEIPTS.setAgainst} onClose={() => navigation.goBack()}>
        <EmptyState variant="plain" {...KIN_LISTS.entry.gone} />
      </KinWorkFrame>
    );
  return (
    <ApplyReceipt
      {...target}
      receipt={receipt}
      party={Option.getOrNull(decodeKey(route.params.party))}
    />
  );
}

function ApplyReceipt(
  props: KinWorkTarget & { readonly receipt: KinRecordKey; readonly party: KinRecordKey | null },
) {
  const navigation = useNavigation();
  const { environmentId, orgId, party: payer } = props;
  const named = useKinSectionNamed(environmentId);
  const actions = useKinMoneyActions(props);
  const [attempt, setAttempt] = useState(0);
  const [held, setHeld] = useState<{
    readonly attempt: number;
    readonly invoices: ReadonlyArray<KinRecord> | null;
    readonly cause: unknown;
  } | null>(null);
  const [requestId] = useState(uuidv4);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the client's open invoices from the host when the sheet opens or Try again is pressed
  useEffect(() => {
    let current = true;
    void runKinCommand(appAtomRegistry, kinClient.workList, {
      environmentId,
      input: {
        orgId,
        list: INVOICES,
        states: ["waiting"],
        ...(payer === null ? {} : { party: payer }),
        limit: 50,
      },
    }).then((result) => {
      if (current)
        setHeld({
          attempt,
          invoices: AsyncResult.isSuccess(result) ? result.value.records : null,
          cause: result,
        });
    });
    return () => {
      current = false;
    };
  }, [environmentId, orgId, payer, attempt]);
  const invoices = held?.attempt === attempt ? held.invoices : undefined;
  const close = () => navigation.goBack();
  return (
    <KinWorkFrame title={KIN_RECEIPTS.setAgainst} onClose={close}>
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {KIN_RECEIPTS.setAgainstDetail}
      </Text>
      <KinMoneyActionNotice actions={actions} />
      {invoices === undefined ? (
        <KinWorkLoading label="Loading invoices" />
      ) : invoices === null ? (
        <KinLoadFailed
          title={KIN_INVOICES.loadFailed}
          cause={held?.cause}
          onRetry={() => setAttempt((count) => count + 1)}
        />
      ) : invoices.length === 0 ? (
        <EmptyState
          variant="plain"
          title="No open invoice"
          detail={named(KIN_RECEIPTS.noInvoices)}
        />
      ) : (
        <ListSection title={KIN_RECEIPTS.pickInvoice}>
          {invoices.map((invoice) => (
            <ListRow
              key={invoice.key}
              label={invoice.title}
              detail={invoice.balance === undefined ? undefined : kinMoneyText(invoice.balance)}
              disabled={actions.busy}
              onPress={async () => {
                const made = await actions.makeReceipt(
                  invoice.key,
                  { key: props.receipt, against: invoice.key },
                  requestId,
                );
                if (made !== null) close();
              }}
            />
          ))}
        </ListSection>
      )}
    </KinWorkFrame>
  );
}

/** A row that opens what it names when there is something to open, and is plain text otherwise. */
function KinReceiptRow(
  props: Omit<ComponentProps<typeof ListRowLayout>, "accessory"> & {
    readonly onOpen: (() => void) | null;
  },
) {
  // A void receipt's PDF still opens; its label says Void.
  const { onOpen, disabled, ...row } = props;
  return onOpen === null ? (
    <ListRowLayout {...row} disabled={disabled} />
  ) : (
    <ListRow {...row} onPress={onOpen} />
  );
}
