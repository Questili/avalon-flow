import { useAvalonPreventRemove } from "./avalonFormNavigation";
import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AVALON_AMOUNT_SLIP, AVALON_LISTS } from "@t3tools/client-runtime/avalon/avalonLists";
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
  avalonInvoiceDueChoices,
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
  type AvalonBillFixDraft,
  type AvalonBillFixField,
} from "@t3tools/client-runtime/avalon/avalonBills";
import { avalonCurrencyName } from "@t3tools/client-runtime/avalon/avalonCurrency";
import {
  AVALON_GST_STATE_NAMES,
  AVALON_WORK_FORM_COPY,
  avalonIndiaFields,
} from "@t3tools/client-runtime/avalon/avalonWorkForms";
import {
  avalonWorkDayOf,
  avalonWorkDueLabel,
  type AvalonWorkRef,
} from "@t3tools/client-runtime/avalon/avalonWork";
import { avalonWorkRefOf } from "@t3tools/client-runtime/avalon/avalonWorkClients";
import {
  EnvironmentId,
  AVALON_DEFAULT_HOME_CURRENCY,
  AvalonBillSha256,
  AvalonOrgId,
  AvalonRecordKey,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";
import { AVALON_FILES } from "@t3tools/client-runtime/avalon/avalonFiles";
import { msg, useGT, useMessages } from "gt-react-native";
import { useRef, useState, type ComponentRef } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Menu } from "../../components/ui/Menu";
import { Notice } from "../../components/ui/Notice";
import type { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { removePersistedComposerAttachmentFile } from "../../lib/composerImages";
import {
  avalonFilesPick,
  avalonFilesReleaseUploads,
  avalonFilesUploadDrafts,
} from "./state/useAvalonFiles";
import { useNowMinuteMs } from "../../lib/clock";
import { uuidv4 } from "../../lib/uuid";
import { AvalonDayField } from "./components/AvalonDayField";
import { AvalonWorkPlacePicker } from "./components/AvalonWorkPlacePicker";
import { AvalonWorkFrame, AvalonWorkTextField } from "./components/AvalonWorkPieces";
import { AvalonBillPicture } from "./AvalonBills";
import { AvalonLinesFields } from "./AvalonMoneyAnswers";
import {
  avalonListsOf,
  useAvalonCompanyCountry,
  useAvalonCompanyProfile,
  useAvalonHomeCurrency,
  useAvalonLists,
  useAvalonWorkFiles,
} from "./state/useAvalonMoney";
import {
  avalonBillFixPictureOf,
  avalonBillFixStartOf,
  avalonExpenseStartOf,
  type AvalonBillFixParams,
  type AvalonExpenseNewParams,
} from "./state/avalonBillsPick";
import { useAvalonBillFix, useAvalonCanScanBills } from "./state/useAvalonBills";
import { useAvalonNewExpense, useAvalonNewInvoice } from "./state/useAvalonMoneyAnswers";
import {
  avalonWorkChoicesAtom,
  useAvalonClientAccountsForTax,
  useAvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./state/useAvalonWork";
import { useAvalonSectionNamed, useAvalonSectionOn } from "./state/useAvalonShell";

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodeKey = Schema.decodeUnknownOption(AvalonRecordKey);
const decodeBill = Schema.decodeUnknownOption(AvalonBillSha256);

const targetOf = (params: { readonly environmentId: string; readonly orgId: string }) => {
  const environmentId = Option.getOrNull(decodeEnvironmentId(params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(params.orgId));
  return environmentId === null || orgId === null ? null : { environmentId, orgId };
};

/**
 * Asks before the sheet closes over words typed; a saved form goes to what it made instead. The
 * returned `leave` replaces the form with the entry it made, so Back from there is the screen it
 * was opened from.
 */
function useFormGuard(typed: boolean, busy: boolean, discardTitle: string) {
  const navigation = useNavigation();
  const saved = useRef(false);
  useAvalonPreventRemove(typed || busy, ({ data }) => {
    if (saved.current) return navigation.dispatch(data.action);
    if (busy) return;
    Dialog.alert(discardTitle, AVALON_MONEY_FORMS.discard.detail, [
      { text: AVALON_MONEY_FORMS.discard.keep, style: "cancel" },
      {
        text: AVALON_MONEY_FORMS.discard.discard,
        style: "destructive",
        onPress: () => navigation.dispatch(data.action),
      },
    ]);
  });
  return {
    close: () => navigation.goBack(),
    leave: (target: AvalonWorkTarget, key: AvalonRecordKey) => {
      saved.current = true;
      navigation.dispatch(
        StackActions.replace("AvalonWorkItem", {
          environmentId: String(target.environmentId),
          orgId: String(target.orgId),
          task: key,
        }),
      );
    },
  };
}

/** One picked value among a few, as a row that opens the system menu. */
/** The one line a form asks under its amount when it reads like a slip. */
function Slip(props: { readonly line: string | null }) {
  return props.line === null ? null : (
    <Text textRole="body" accessibilityLiveRegion="polite" className="px-2 text-foreground">
      {props.line}
    </Text>
  );
}

function PickRow(props: {
  readonly label: string;
  readonly value: string;
  readonly shown: string;
  readonly options: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  readonly disabled?: boolean;
  readonly icon?: "clock";
  readonly onPick: (id: string) => void;
}) {
  return (
    <Menu
      title={props.label}
      accessibilityRole="button"
      accessibilityLabel={`${props.label}: ${props.shown}. Change`}
      actions={props.options.map((one) => ({
        id: one.id,
        title: one.title,
        state: one.id === props.value ? ("on" as const) : ("off" as const),
      }))}
      onPressAction={({ nativeEvent: { event } }) => {
        if (props.disabled !== true) props.onPick(event);
      }}
    >
      <View pointerEvents="none">
        <ListRowLayout
          {...(props.icon === undefined ? {} : { icon: props.icon })}
          label={props.shown}
          detail={props.label}
        />
      </View>
    </Menu>
  );
}

const NO_PLACE = "none";

/** Who an invoice bills when it isn't a client: a name, and its details behind More details. */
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
  const { value, disabled } = props;
  const party = AVALON_WORK_FORM_COPY.party;
  return (
    <>
      <AvalonWorkTextField
        label={AVALON_BILL_TO.name}
        value={value.name}
        placeholder={AVALON_BILL_TO.namePlaceholder}
        maxLength={200}
        disabled={disabled}
        onChangeText={(name) => props.onChange({ name })}
      />
      {props.choice}
      {more ? (
        <>
          <AvalonWorkTextField
            label={AVALON_BILL_TO.address}
            value={value.address}
            placeholder={party.addressPlaceholder}
            maxLength={500}
            multiline
            disabled={disabled}
            onChangeText={(address) => props.onChange({ address })}
          />
          <AvalonWorkTextField
            label={props.india ? party.gstin : AVALON_BILL_TO.taxNumber}
            value={value.taxNumber}
            maxLength={100}
            disabled={disabled}
            onChangeText={(taxNumber) => props.onChange({ taxNumber })}
          />
          {props.india ? (
            <ListSection>
              <PickRow
                label={party.place}
                value={value.place || NO_PLACE}
                shown={value.place || party.placeNone}
                options={[
                  { id: NO_PLACE, title: party.placeNone },
                  ...AVALON_GST_STATE_NAMES.map((name) => ({ id: name, title: name })),
                ]}
                disabled={disabled}
                onPick={(place) => props.onChange({ place: place === NO_PLACE ? "" : place })}
              />
            </ListSection>
          ) : (
            <AvalonWorkTextField
              label={AVALON_BILL_TO.place}
              value={value.place}
              maxLength={100}
              disabled={disabled}
              onChangeText={(place) => props.onChange({ place })}
            />
          )}
          <AvalonWorkTextField
            label={AVALON_BILL_TO.email}
            value={value.email}
            keyboard="email"
            maxLength={100}
            disabled={disabled}
            onChangeText={(email) => props.onChange({ email })}
          />
        </>
      ) : (
        <Button
          tone="secondary"
          fullWidth
          icon="chevron.down"
          label={AVALON_BILL_TO.more}
          onPress={() => setMore(true)}
        />
      )}
    </>
  );
}

export type AvalonInvoiceNewParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** The client it is opened from, already picked, and its name. */
  readonly party?: string;
  readonly partyName?: string;
};

/** A new invoice typed by hand: a Draft, made with its lines, which opens on its page. */
export function AvalonInvoiceNewScreen({ route }: StaticScreenProps<AvalonInvoiceNewParams>) {
  const navigation = useNavigation();
  const target = targetOf(route.params);
  if (target === null)
    return (
      <AvalonWorkFrame title={AVALON_MONEY_FORMS.invoice.title} onClose={() => navigation.goBack()}>
        <EmptyState variant="plain" {...AVALON_LISTS.entry.gone} />
      </AvalonWorkFrame>
    );
  const party = Option.getOrNull(decodeKey(route.params.party));
  return (
    <InvoiceForm
      {...target}
      party={party === null ? null : { key: party, name: route.params.partyName ?? String(party) }}
    />
  );
}

function InvoiceForm(
  props: AvalonWorkTarget & {
    readonly party: { readonly key: AvalonRecordKey; readonly name: string } | null;
  },
) {
  const [opened] = useState(() => avalonInvoiceDraft(props.party?.key ?? null));
  const [draft, setDraft] = useState<AvalonInvoiceDraft>(opened);
  const [problem, setProblem] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [picked, setPicked] = useState<AvalonWorkRef | null>(null);
  const [requestId] = useState(uuidv4);
  const [made, setMade] = useState<{
    readonly key: AvalonRecordKey;
    readonly problems: ReadonlyArray<string>;
  } | null>(null);
  const saving = useAvalonNewInvoice(props);
  const clientsOn = useAvalonSectionOn(props.environmentId, "clients");
  const named = useAvalonSectionNamed(props.environmentId);
  const held = Option.getOrNull(AsyncResult.value(useAtomValue(avalonWorkChoicesAtom(props))));
  // Clients off: no client or project to pick, so the form asks for a name.
  const choices = clientsOn ? held : null;
  const clients = (choices?.clients ?? []).filter((one) => one.kind !== "vendor");
  const projects = choices?.projects ?? [];
  const listsRead = useAvalonLists(props, { enabled: true }).state;
  const offered = listsRead._tag === "ready" && avalonBillToOffered(listsRead.value);
  const india = avalonIndiaFields(useAvalonCompanyCountry(props));
  const project = projects.find((one) => one.key === draft.project) ?? null;
  const projectClient = project?.party?.key ?? null;
  const byName = avalonInvoiceBillsByName(draft, { clientsOn, offered, projectClient });
  const profile = useAvalonCompanyProfile(props, true);
  const currency = useAvalonHomeCurrency(props) ?? AVALON_DEFAULT_HOME_CURRENCY;
  const tax = profile.state._tag === "ready" ? avalonInvoiceTax(profile.state.value) : null;
  const gst = tax?._tag === "gst";
  const taxText = tax === null ? null : avalonInvoiceTaxText(tax);
  const billedClient = byName ? null : (draft.party ?? projectClient);
  const clientAccountsForTax = useAvalonClientAccountsForTax(props, billedClient);
  const rawLineTax = avalonLineTax(tax, { gstRate: draft.gstRate, clientAccountsForTax });
  const lineTax = rawLineTax.show
    ? rawLineTax
    : { show: false as const, note: rawLineTax.note === null ? null : named(rawLineTax.note) };
  const now = new Date(useNowMinuteMs());
  const today = avalonWorkDayOf(now);
  const locked = saving.busy || made !== null;
  const guard = useFormGuard(
    avalonInvoiceTyped(draft, opened),
    saving.busy,
    AVALON_MONEY_FORMS.discard.invoice,
  );
  const set = (patch: Partial<AvalonInvoiceDraft>) => {
    if (locked) return;
    setDraft((current) => ({ ...current, ...patch }));
    setProblem(null);
  };
  const client =
    clients.find((one) => one.key === draft.party) ??
    (props.party !== null && props.party.key === draft.party ? props.party : null);
  const beforeTax = avalonInvoiceBeforeTax(draft.lines, currency);
  const about = avalonInvoiceAmountAbout(draft.lines);
  const slip = saving.slip(about);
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
    guard.leave(props, result.invoice);
  };
  const choice = !clientsOn ? null : project?.party != null ? (
    <Text textRole="footnote" className="px-2 text-foreground-muted">
      {AVALON_BILL_TO.projectBills(project.party.title)}
    </Text>
  ) : offered ? (
    <Button
      tone="secondary"
      fullWidth
      label={draft.byName ? named(AVALON_BILL_TO.pickClient) : AVALON_BILL_TO.byName}
      disabled={locked}
      onPress={() => set({ byName: !draft.byName })}
    />
  ) : null;
  const shown = problem ?? saving.problem;
  const saveLabel =
    made !== null
      ? AVALON_MONEY_FORMS.invoice.tryAgain
      : slip !== null
        ? AVALON_AMOUNT_SLIP.save
        : AVALON_MONEY_FORMS.invoice.save;
  return (
    <AvalonWorkFrame
      title={AVALON_MONEY_FORMS.invoice.title}
      form
      showTop={shown}
      onClose={guard.close}
      confirm={{
        label: saveLabel,
        onPress: () => void save(),
        loading: saving.busy,
        disabled: saving.busy,
      }}
    >
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {AVALON_MONEY_FORMS.invoice.detail}
      </Text>
      {shown === null ? null : <Notice message={shown} tone="danger" />}
      {made === null ? null : (
        <Notice
          message={AVALON_MONEY_FORMS.invoice.savedWithout(made.key, made.problems)}
          tone="danger"
          action={{
            label: AVALON_MONEY_FORMS.invoice.openDraft(made.key),
            onPress: () => guard.leave(props, made.key),
          }}
        />
      )}
      {byName ? (
        <BillToFields
          value={draft.billTo}
          disabled={locked}
          india={india}
          choice={choice}
          onChange={(patch) => set({ billTo: { ...draft.billTo, ...patch } })}
        />
      ) : (
        <ListSection>
          {clients.length === 0 && client === null ? (
            <ListRowLayout
              label={named(AVALON_MONEY_FORMS.invoice.noClients)}
              detail={named(AVALON_MONEY_FORMS.invoice.party)}
            />
          ) : (
            // The one client picker: typing asks the host about every client, not the page held here.
            <AvalonWorkPlacePicker
              target={props}
              noun="client"
              icon="person.2"
              label={named(AVALON_MONEY_FORMS.invoice.party)}
              none={named(AVALON_MONEY_FORMS.invoice.pickClient)}
              held={
                draft.party === null
                  ? null
                  : { key: draft.party, title: client?.name ?? picked?.title ?? draft.party }
              }
              choices={clients.map(avalonWorkRefOf)}
              disabled={locked}
              onPick={(ref) => {
                setPicked(ref);
                set({ party: ref?.key ?? null });
              }}
            />
          )}
        </ListSection>
      )}
      {byName ? null : choice}
      <AvalonWorkTextField
        label={AVALON_MONEY_FORMS.invoice.what}
        value={draft.title}
        placeholder={AVALON_MONEY_FORMS.invoice.whatPlaceholder}
        hint={AVALON_MONEY_FORMS.invoice.whatHint}
        maxLength={280}
        disabled={locked}
        onChangeText={(title) => set({ title })}
      />
      <AvalonLinesFields
        lines={draft.lines}
        disabled={locked}
        codes={gst}
        detail={AVALON_MONEY_FORMS.invoice.linesDetail}
        tax={lineTax}
        onChange={(lines) => set({ lines })}
      />
      {beforeTax === null ? null : (
        <Text textRole="body" className="px-2 text-foreground">
          {beforeTax}
        </Text>
      )}
      <Slip line={slip} />
      {!lineTax.show && lineTax.note !== null ? null : gst && tax.registered ? (
        <AvalonWorkTextField
          label={AVALON_MONEY_FORMS.invoice.gstRate}
          value={draft.gstRate}
          keyboard="decimal"
          hint={AVALON_MONEY_FORMS.invoice.gstHint}
          disabled={locked}
          onChangeText={(gstRate) => set({ gstRate })}
        />
      ) : taxText === null ? null : (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {taxText}
        </Text>
      )}
      <ListSection>
        <PickRow
          label={AVALON_MONEY_FORMS.invoice.due}
          icon="clock"
          value={draft.dueOn ?? ""}
          shown={
            draft.dueOn === null
              ? AVALON_MONEY_FORMS.invoice.noDue
              : avalonWorkDueLabel(draft.dueOn, now)
          }
          options={[
            { id: "", title: AVALON_MONEY_FORMS.invoice.noDue },
            ...avalonInvoiceDueChoices(today, now).map((one) => ({
              id: one.day,
              title: one.label,
            })),
          ]}
          disabled={locked}
          onPick={(day) => set({ dueOn: day === "" ? null : day })}
        />
      </ListSection>
      {more ? (
        <>
          <AvalonWorkTextField
            label={AVALON_MONEY_FORMS.invoice.notes}
            value={draft.notes}
            hint={AVALON_MONEY_FORMS.invoice.notesHint}
            maxLength={4_000}
            multiline
            disabled={locked}
            onChangeText={(notes) => set({ notes })}
          />
          {projects.length === 0 ? null : (
            <ListSection>
              <PickRow
                label={AVALON_MONEY_FORMS.invoice.project}
                value={draft.project ?? ""}
                shown={
                  projects.find((one) => one.key === draft.project)?.name ??
                  AVALON_MONEY_FORMS.invoice.noProject
                }
                options={[
                  { id: "", title: AVALON_MONEY_FORMS.invoice.noProject },
                  ...projects.map((one) => ({ id: one.key, title: one.name })),
                ]}
                disabled={locked}
                onPick={(key) =>
                  set({ project: projects.find((one) => one.key === key)?.key ?? null })
                }
              />
            </ListSection>
          )}
        </>
      ) : (
        <Button
          tone="secondary"
          fullWidth
          icon="chevron.down"
          label={AVALON_MONEY_FORMS.invoice.more}
          onPress={() => setMore(true)}
        />
      )}
      <Button
        tone="primary"
        fullWidth
        label={saveLabel}
        onPress={() => void save()}
        loading={saving.busy}
        disabled={saving.busy}
      />
    </AvalonWorkFrame>
  );
}

/** A new expense typed by hand; the first one starts the company's Expenses list. */
export function AvalonExpenseNewScreen({ route }: StaticScreenProps<AvalonExpenseNewParams>) {
  const navigation = useNavigation();
  const target = targetOf(route.params);
  if (target === null)
    return (
      <AvalonWorkFrame title={AVALON_MONEY_FORMS.expense.title} onClose={() => navigation.goBack()}>
        <EmptyState variant="plain" {...AVALON_LISTS.entry.gone} />
      </AvalonWorkFrame>
    );
  return <ExpenseForm {...target} start={avalonExpenseStartOf(route.params)} />;
}

function ExpenseForm(
  props: AvalonWorkTarget & { readonly start: ReturnType<typeof avalonExpenseStartOf> },
) {
  const now = new Date(useNowMinuteMs());
  const today = avalonWorkDayOf(now);
  const [opened] = useState(() => ({ ...avalonExpenseDraft(today), ...props.start.draft }));
  const [draft, setDraft] = useState<AvalonExpenseDraft>(opened);
  const [problem, setProblem] = useState<string | null>(null);
  const [requestId] = useState(uuidv4);
  const saving = useAvalonNewExpense(props);
  const m = useMessages();
  const attach = async (from: "file" | "photo") => {
    setProblem(null);
    const error = await saving.attach(m(AVALON_FILES.uploadFailed), async () => {
      const picked = await avalonFilesPick(from);
      if (picked.error !== null || picked.drafts.length === 0) return picked.error;
      if (picked.drafts.length > 1) {
        await Promise.all(
          picked.drafts.map((one) => removePersistedComposerAttachmentFile(one.fileUri)),
        );
        return m(msg("Choose one receipt at a time."));
      }
      const result = await avalonFilesUploadDrafts(props.environmentId, picked.drafts);
      if (result._tag === "failed") return result.text;
      return {
        file: result.attachments[0]!,
        release: () => void avalonFilesReleaseUploads(props.environmentId, result.attachments),
      };
    });
    setProblem(error);
  };
  const navigation = useNavigation();
  const gt = useGT();
  const canScan = useAvalonCanScanBills(props);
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
  const chatFiles = files.state._tag === "ready" ? files.state.files.slice(0, 20) : [];
  // A bill's file may be in a chat this person isn't in; it is offered all the same.
  const start = props.start.receipt;
  const held =
    start === null || chatFiles.some((file) => file.attachmentId === start.attachmentId)
      ? chatFiles
      : [start, ...chatFiles];
  const guard = useFormGuard(
    saving.receipt !== null || avalonExpenseTyped(draft, opened),
    saving.busy,
    AVALON_MONEY_FORMS.discard.expense,
  );
  const set = (patch: Partial<AvalonExpenseDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setProblem(null);
  };
  const days = [0, 1, 2, 3, 4, 5, 6].map((back) => {
    const day = new Date(now);
    day.setDate(day.getDate() - back);
    return avalonWorkDayOf(day);
  });
  const save = async () => {
    const checked = avalonExpenseInput(props.orgId, draft, {
      currency,
      clientRequestId: requestId,
    });
    if (!checked.ok) return setProblem(checked.problem);
    setProblem(null);
    const key = await saving.save(checked.input, avalonExpenseAmountAbout(draft));
    if (key !== null) guard.leave(props, key);
  };
  const shown = problem ?? saving.problem;
  const slip = saving.slip(avalonExpenseAmountAbout(draft));
  const category = choices.categories.find((one) => one.value === draft.category);
  const receipt = held.find((file) => file.attachmentId === draft.receipt);
  return (
    <AvalonWorkFrame
      title={AVALON_MONEY_FORMS.expense.title}
      form
      showTop={shown}
      onClose={guard.close}
      confirm={{
        label: slip === null ? AVALON_MONEY_FORMS.expense.save : AVALON_AMOUNT_SLIP.save,
        onPress: () => void save(),
        loading: saving.busy,
        disabled: saving.busy,
      }}
    >
      {choices.first ? (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {AVALON_MONEY_FORMS.expense.firstList}
        </Text>
      ) : null}
      {shown === null ? null : <Notice message={shown} tone="danger" />}
      {choices.receipt && start === null && canScan ? (
        <ListSection>
          <ListActionRow
            icon="photo"
            tone="accent"
            label={AVALON_BILLS.add}
            description={gt`Opens an agent chat for photos or PDFs. Owners can see scanned bills.`}
            disabled={saving.busy}
            onPress={() =>
              navigation.dispatch(
                StackActions.replace("AvalonBillsAdd", {
                  environmentId: props.environmentId,
                  orgId: props.orgId,
                }),
              )
            }
          />
        </ListSection>
      ) : null}
      <AvalonWorkTextField
        label={AVALON_MONEY_FORMS.expense.what}
        value={draft.title}
        placeholder={AVALON_MONEY_FORMS.expense.whatPlaceholder}
        maxLength={280}
        autoFocus
        onChangeText={(title) => set({ title })}
      />
      <AvalonWorkTextField
        label={AVALON_MONEY_FORMS.expense.amount}
        value={draft.amount}
        placeholder={AVALON_MONEY_FORMS.expense.amountPlaceholder}
        hint={AVALON_MONEY_FORMS.expense.amountRefundHint}
        keyboard="numbers"
        onChangeText={(amount) => set({ amount })}
      />
      <Slip line={slip} />
      <ListSection>
        <PickRow
          label={AVALON_MONEY_FORMS.expense.currency}
          value={draft.currency || currency}
          shown={avalonCurrencyName(draft.currency || currency)}
          options={avalonBillCurrencies(currency, opened.currency).map((one) => ({
            id: one,
            title: avalonCurrencyName(one),
          }))}
          onPick={(picked) => set({ currency: picked === currency ? "" : picked })}
        />
        <PickRow
          label={AVALON_MONEY_FORMS.expense.paidOn}
          icon="clock"
          value={draft.paidOn}
          shown={avalonWorkDueLabel(draft.paidOn, now)}
          options={days.map((day) => ({ id: day, title: avalonWorkDueLabel(day, now) }))}
          onPick={(paidOn) => set({ paidOn })}
        />
      </ListSection>
      <AvalonWorkTextField
        label={AVALON_MONEY_FORMS.expense.vendor}
        value={draft.vendor}
        maxLength={200}
        onChangeText={(vendor) => set({ vendor })}
      />
      {choices.categories.length === 0 && choices.paidWith.length === 0 ? null : (
        <ListSection>
          {choices.categories.length === 0 ? null : (
            <PickRow
              label={AVALON_MONEY_FORMS.expense.category}
              value={draft.category}
              shown={category?.label ?? AVALON_MONEY_FORMS.expense.noCategory}
              options={[
                { id: "", title: AVALON_MONEY_FORMS.expense.noCategory },
                ...choices.categories.map((one) => ({ id: one.value, title: one.label })),
              ]}
              onPick={(picked) => set({ category: picked })}
            />
          )}
          {choices.paidWith.length === 0 ? null : (
            <PickRow
              label={AVALON_MONEY_FORMS.expense.paidWith}
              value={draft.paidWith}
              shown={draft.paidWith === "" ? AVALON_MONEY_FORMS.expense.notSaid : draft.paidWith}
              options={[
                { id: "", title: AVALON_MONEY_FORMS.expense.notSaid },
                ...choices.paidWith.map((one) => ({ id: one, title: one })),
              ]}
              onPick={(paidWith) => set({ paidWith })}
            />
          )}
        </ListSection>
      )}
      {choices.fundedByNote === null ? null : (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {choices.fundedByNote}
        </Text>
      )}
      {choices.fundedBy.length === 0 ? null : (
        <ListSection>
          <PickRow
            label={AVALON_MONEY_FORMS.expense.fundedBy}
            value={draft.fundedBy}
            shown={
              choices.fundedBy.find((one) => one.value === draft.fundedBy)?.label ??
              AVALON_MONEY_FORMS.expense.company
            }
            options={[
              { id: "", title: AVALON_MONEY_FORMS.expense.company },
              ...choices.fundedBy.map((one) => ({ id: one.value, title: one.label })),
            ]}
            onPick={(fundedBy) => set({ fundedBy })}
          />
        </ListSection>
      )}
      {choices.receipt ? (
        <>
          <ListSection>
            {saving.receipt !== null ? (
              <ListActionRow
                label={m(AVALON_MONEY_FORMS.expense.removeReceipt)}
                description={saving.receipt.name}
                disabled={saving.busy}
                onPress={saving.removeReceipt}
              />
            ) : (
              <>
                <ListActionRow
                  icon="doc.text"
                  tone="accent"
                  label={m(
                    saving.uploading
                      ? AVALON_FILES.uploading
                      : AVALON_MONEY_FORMS.expense.attachReceipt,
                  )}
                  disabled={saving.busy}
                  onPress={() =>
                    Dialog.alert(
                      m(AVALON_MONEY_FORMS.expense.attachReceipt),
                      m(AVALON_MONEY_FORMS.expense.directHint),
                      [
                        { text: m(msg("Choose photo")), onPress: () => void attach("photo") },
                        { text: m(msg("Choose file")), onPress: () => void attach("file") },
                        { text: m(AVALON_FILES.cancel), style: "cancel" },
                      ],
                    )
                  }
                />
                {held.length === 0 ? null : (
                  <PickRow
                    disabled={saving.busy}
                    label={AVALON_MONEY_FORMS.expense.receipt}
                    value={draft.receipt ?? ""}
                    shown={receipt?.name ?? AVALON_MONEY_FORMS.expense.noReceipt}
                    options={[
                      { id: "", title: AVALON_MONEY_FORMS.expense.noReceipt },
                      ...held.map((file) => ({ id: file.attachmentId, title: file.name })),
                    ]}
                    onPick={(picked) => set({ receipt: picked === "" ? null : picked })}
                  />
                )}
              </>
            )}
          </ListSection>
          <Text textRole="footnote" className="px-2 text-foreground-muted">
            {m(
              saving.receipt === null && held.length > 0
                ? AVALON_MONEY_FORMS.expense.receiptHint
                : AVALON_MONEY_FORMS.expense.directHint,
            )}
          </Text>
        </>
      ) : null}
    </AvalonWorkFrame>
  );
}

/** Fix and keep on the phone: a bill not read cleanly, its read filled in, kept on save. */
export function AvalonBillFixScreen({ route }: StaticScreenProps<AvalonBillFixParams>) {
  const navigation = useNavigation();
  const target = targetOf(route.params);
  const bill = Option.getOrNull(decodeBill(route.params.bill));
  if (target === null || bill === null)
    return (
      <AvalonWorkFrame title={AVALON_BILLS.fix.title} onClose={() => navigation.goBack()}>
        <EmptyState variant="plain" {...AVALON_BILLS.gone} />
      </AvalonWorkFrame>
    );
  return <BillFixForm {...target} bill={bill} params={route.params} />;
}

function BillFixForm(
  props: AvalonWorkTarget & {
    readonly bill: AvalonBillSha256;
    readonly params: AvalonBillFixParams;
  },
) {
  const navigation = useNavigation();
  const now = new Date(useNowMinuteMs());
  const home = useAvalonHomeCurrency(props) ?? AVALON_DEFAULT_HOME_CURRENCY;
  const [opened] = useState(() => avalonBillFixStartOf(props.params, home));
  const [draft, setDraft] = useState<AvalonBillFixDraft>(opened);
  const [problem, setProblem] = useState<{
    readonly field: AvalonBillFixField;
    readonly text: string;
  } | null>(null);
  const fix = useAvalonBillFix(props);
  const lists = useAvalonLists(props, { enabled: true });
  const categories = avalonExpenseChoices(
    lists.state._tag === "ready"
      ? avalonListsOf(lists).find((one) => one.list === "expenses")
      : undefined,
  ).categories;
  const saved = useRef(false);
  const typed = JSON.stringify(draft) !== JSON.stringify(opened);
  useAvalonPreventRemove(typed || fix.busy, ({ data }) => {
    if (saved.current) return navigation.dispatch(data.action);
    if (fix.busy) return;
    Dialog.alert(AVALON_MONEY_FORMS.discard.expense, AVALON_MONEY_FORMS.discard.detail, [
      { text: AVALON_MONEY_FORMS.discard.keep, style: "cancel" },
      {
        text: AVALON_MONEY_FORMS.discard.discard,
        style: "destructive",
        onPress: () => navigation.dispatch(data.action),
      },
    ]);
  });
  const needList = avalonBillFixNeeds(draft);
  const needs = new Set<string>(needList);
  const [opensOn] = useState(() => avalonBillFixFirstNeed(opened));
  const copy = AVALON_BILLS.fix;
  const field = AVALON_BILLS.field;
  const needed = (key: keyof AvalonBillFixDraft) => (needs.has(key) ? copy.needed : undefined);
  const set = (patch: Partial<AvalonBillFixDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setProblem(null);
  };
  const days = [0, 1, 2].map((back) => {
    const day = new Date(now);
    day.setDate(day.getDate() - back);
    return { day: avalonWorkDayOf(day), label: avalonWorkDueLabel(avalonWorkDayOf(day), now) };
  });
  const scroll = useRef<ComponentRef<typeof ScreenScrollView>>(null);
  const tops = useRef<Partial<Record<AvalonBillFixField, number>>>({});
  const bar = useBarOverlap();
  const save = async () => {
    const checked = avalonBillFixInput(draft);
    if (!checked.ok) {
      setProblem({ field: checked.field, text: checked.problem });
      // Drawn beside its field, which may sit above the screen at large text: brought into view.
      return scroll.current?.scrollTo({
        y: Math.max(0, (tops.current[checked.field] ?? 0) - bar - 8),
        animated: true,
      });
    }
    if (!(await fix.save(props.bill, checked.entered))) return;
    saved.current = true;
    navigation.goBack();
  };
  const at = (key: AvalonBillFixField) => ({
    className: "gap-2",
    onLayout: (event: { readonly nativeEvent: { readonly layout: { readonly y: number } } }) => {
      tops.current[key] = event.nativeEvent.layout.y;
    },
  });
  const beside = (key: AvalonBillFixField) =>
    problem?.field === key ? <Notice message={problem.text} tone="danger" /> : null;
  const picture = avalonBillFixPictureOf(props.params);
  const stillNeeded = avalonBillFixStillNeeded(needList);
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const category = categories.find((one) => one.value === draft.category);
  // Only a refusal about no one field shows at the top, right under Keep in the bar.
  const shown = fix.problem;
  return (
    <AvalonWorkFrame
      title={copy.title}
      form
      scrollRef={scroll}
      showTop={shown}
      onClose={() => navigation.goBack()}
      confirm={{
        label: copy.keep,
        onPress: () => void save(),
        loading: fix.busy,
        disabled: fix.busy,
      }}
    >
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {copy.hint}
      </Text>
      {shown === null ? null : <Notice message={shown} tone="danger" />}
      {picture === null ? null : (
        <AvalonBillPicture
          {...picture}
          name={props.params.receiptName}
          environmentId={props.environmentId}
          large
          onPreview={setPreview}
        />
      )}
      {stillNeeded === null ? null : (
        <Text textRole="footnote" className="px-2 text-warning-foreground">
          {stillNeeded}
        </Text>
      )}
      <View {...at("vendor")}>
        <AvalonWorkTextField
          label={field.vendor}
          value={draft.vendor}
          maxLength={200}
          wraps
          autoFocus={opensOn === "vendor"}
          hint={needed("vendor")}
          onChangeText={(vendor) => set({ vendor })}
        />
        {beside("vendor")}
      </View>
      <View {...at("date")}>
        <ListSection>
          <AvalonDayField
            label={field.date}
            icon="clock"
            day={draft.date === "" ? null : draft.date}
            zone={null}
            now={now}
            none={null}
            hint={needed("date") ?? null}
            choices={days}
            latest={days[0]!.day}
            onPick={(date) => set({ date: date ?? "" })}
          />
        </ListSection>
        {beside("date")}
      </View>
      <View {...at("amount")}>
        <AvalonWorkTextField
          label={field.amount}
          value={draft.amount}
          placeholder={AVALON_MONEY_FORMS.expense.amountPlaceholder}
          keyboard="numbers"
          autoFocus={opensOn === "amount"}
          hint={needed("amount")}
          onChangeText={(amount) => set({ amount })}
        />
        {beside("amount")}
      </View>
      <ListSection>
        <PickRow
          label={copy.currency}
          value={draft.currency}
          shown={avalonCurrencyName(draft.currency)}
          options={avalonBillCurrencies(home, opened.currency).map((one) => ({
            id: one,
            title: avalonCurrencyName(one),
          }))}
          onPick={(currency) => set({ currency })}
        />
      </ListSection>
      <View {...at("tax")}>
        <AvalonWorkTextField
          label={field.tax}
          value={draft.tax}
          keyboard="numbers"
          onChangeText={(tax) => set({ tax })}
        />
        {beside("tax")}
      </View>
      {categories.length === 0 ? null : (
        <ListSection>
          <PickRow
            label={field.category}
            value={draft.category}
            shown={category?.label ?? AVALON_MONEY_FORMS.expense.noCategory}
            options={[
              { id: "", title: AVALON_MONEY_FORMS.expense.noCategory },
              ...categories.map((one) => ({ id: one.value, title: one.label })),
            ]}
            onPick={(picked) => set({ category: picked })}
          />
        </ListSection>
      )}
      <AvalonWorkTextField
        label={field.number}
        value={draft.number}
        maxLength={200}
        onChangeText={(number) => set({ number })}
      />
      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
    </AvalonWorkFrame>
  );
}
