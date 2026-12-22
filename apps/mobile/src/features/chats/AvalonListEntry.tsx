import { useAvalonSpaceHeading } from "./state/avalonSpaceKit";
import {
  AVALON_QUOTES_LIST,
  avalonQuoteRow,
} from "@t3tools/client-runtime/avalon/avalonMoneyAnswers";
import { useAtomValue } from "@effect/atom-react";
import { avalonPersonChoices } from "@t3tools/client-runtime/avalon/avalonMoneyForms";
import {
  AVALON_BILL_TO,
  AVALON_BILL_TO_NAME,
  avalonBilledName,
  avalonUseClientInstead,
} from "@t3tools/client-runtime/avalon/avalonBillTo";
import { avalonOwnerLevel } from "@t3tools/contracts";
import { useAvalonListViewer } from "./state/avalonChatOnly";
import { avalonListEntryControls } from "@t3tools/client-runtime/avalon/avalonListEntryControls";
import { avalonListVoidText } from "@t3tools/client-runtime/avalon/avalonListColumnCopy";
import { avalonHasNotesHistory } from "@t3tools/client-runtime/avalon/avalonTemplates";
import { avalonAskRecordRef } from "@t3tools/client-runtime/avalon/avalonAskRecord";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { avalonDatesMonth, avalonShiftMonth } from "@t3tools/client-runtime/avalon/avalonDates";
import { avalonEntryFacts } from "@t3tools/client-runtime/avalon/avalonAttention";
import { avalonListCanBeSection } from "@t3tools/client-runtime/avalon/avalonShell";
import { avalonRecordHeld } from "@t3tools/client-runtime/avalon/avalonTaskRecord";
import {
  AVALON_YES_NO,
  AVALON_LISTS,
  avalonEntryPrivateLine,
  avalonEntryWhoSees,
  AVALON_LIST_LABEL_MAX,
  avalonListEditDraftOf,
  avalonListEditInput,
  AVALON_FIELD_FILES_MAX,
  avalonCategoryLabel,
  avalonListCanOpenToTeam,
  avalonListOffersArchiveOrRestore,
  avalonListCanTogglePayments,
  avalonListEntryView,
  avalonListStateLabel,
  avalonPaymentCheck,
  avalonSuggestion,
  type AvalonListEntryView,
  type AvalonPaymentDraft,
} from "@t3tools/client-runtime/avalon/avalonLists";
import {
  AVALON_INVOICE_NUMBER_FIELD,
  AVALON_INVOICES,
  avalonInvoiceView,
  avalonIsInvoice,
  avalonInvoiceFileDoc,
  avalonInvoiceDraftNote,
  avalonInvoiceDue,
  avalonInvoiceHead,
  avalonPaymentSaveLabel,
  avalonPaymentStart,
  AVALON_INVOICE_PAGE,
} from "@t3tools/client-runtime/avalon/avalonInvoices";
import {
  AVALON_ENTRY_SHARE,
  avalonWorkDayOf,
  avalonWorkDueChoices,
  avalonWorkDueLabel,
  avalonWorkItemState,
  type AvalonWorkItemView,
} from "@t3tools/client-runtime/avalon/avalonWork";
import {
  ChatAttachmentId,
  EnvironmentId,
  AvalonListId,
  AvalonOrgId,
  AvalonRecordKey,
  type AvalonFieldValue,
  type AvalonFileRef,
  type AvalonListDefinition,
  type AvalonRecordDetail,
  AVALON_DEFAULT_HOME_CURRENCY,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { msg, useMessages } from "gt-react-native";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Menu } from "../../components/ui/Menu";
import { AvalonListPickRow } from "./components/AvalonListPickRow";
import { AvalonPageFold } from "./components/AvalonPageFold";
import { Notice } from "../../components/ui/Notice";
import { useNowMinuteMs } from "../../lib/clock";
import { uuidv4 } from "../../lib/uuid";
import { MessageAttachmentList } from "../threads/ThreadFeed";
import { useAvalonSectionNamed, useAvalonSectionOn } from "./state/useAvalonShell";
import {
  AvalonInvoiceActions,
  AvalonInvoiceCreditOffer,
  AvalonInvoiceDocuments,
  AvalonInvoiceFigures,
  AvalonInvoiceSent,
  AvalonInvoicePayments,
  AvalonMoneyActionNotice,
} from "./AvalonInvoice";
import { AvalonCreditNoteActions, AvalonCreditNoteDraftForm } from "./AvalonCreditNote";
import type { AvalonMakeStep } from "./avalonMakeStep";
import { AvalonAsideNote } from "./AvalonAttention";
import { AvalonSuggestionKeep } from "./AvalonMoneySuggested";
import { AvalonQuoteActions } from "./AvalonMoneyAnswers";
import { AvalonNotesVersions } from "./AvalonNotesVersions";
import { AvalonMonthGrid, avalonPhoneWeekStartsOn } from "./components/AvalonMonthGrid";
import {
  AvalonWorkFrame,
  AvalonWorkLoading,
  AvalonWorkPrivateMark,
  AvalonWorkTextField,
  AvalonWorkToggleRow,
  useAvalonAskBeforeDiscard,
} from "./components/AvalonWorkPieces";
import { AvalonWorkStateSymbol } from "./components/AvalonWorkStateSymbol";
import { avalonClient } from "./state/avalonClient";
import { AvalonWorkShareRow } from "./AvalonWorkShareRow";
import {
  avalonListsOf,
  useAvalonAskAgent,
  useAvalonEntryChanges,
  useAvalonPaymentOwed,
  useAvalonListChanges,
  useAvalonListContext,
  useAvalonLists,
  useAvalonMoneyActions,
  useAvalonRates,
} from "./state/useAvalonMoney";
import { useAvalonAttention } from "./state/useAvalonAttention";
import { AvalonInvoiceCurrency } from "./AvalonMoneyEstimate";
import {
  avalonWorkChoicesAtom,
  useAvalonWorkDirectory,
  useAvalonWorkItemWatch,
  type AvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./state/useAvalonWork";
import { useAvalonWorkLink } from "./state/avalonWorkLink";
import { useAvalonGate } from "./state/useAvalonHost";
import { AvalonGateView } from "./components/AvalonWorkPieces";
import type { AvalonSinceLookedView } from "@t3tools/client-runtime/avalon/avalonSinceLooked";
import { AvalonRecordFields } from "./AvalonRecordFields";
import { AvalonSinceLookedLine } from "./components/AvalonSinceLookedLine";

const NO_PLAYBACK = () => {};
const DAY = "day:";
const NO_DAY = "none";
const STATE = "state:";
const OTHER_DAY = "other";

/** An entry's files, opened by the app's own previews. */
function EntryFiles(props: {
  readonly environmentId: EnvironmentId;
  readonly files: ReadonlyArray<AvalonFileRef>;
  readonly onPreview: (source: FilePreviewSource) => void;
}) {
  return (
    <View className="w-[280px] max-w-full gap-2">
      <MessageAttachmentList
        attachments={props.files.map((file) => ({
          type: file.mimeType.startsWith("image/") ? ("image" as const) : ("file" as const),
          id: ChatAttachmentId.make(file.attachmentId),
          name: file.name,
          mimeType: file.mimeType,
          sizeBytes: 1,
        }))}
        environmentId={props.environmentId}
        onPressPreview={props.onPreview}
        onPlaybackStart={NO_PLAYBACK}
      />
    </View>
  );
}

/** A date of the entry: the days people pick most, any other day from a calendar, or none. */
function DayRow(props: {
  readonly label: string;
  readonly text: string | null;
  readonly day: string | null;
  readonly now: Date;
  readonly zone: string | null;
  readonly disabled: boolean;
  readonly onPick: (day: string | null) => void;
  /** Opens the calendar, for a day the menu doesn't offer. */
  readonly onOther: () => void;
}) {
  const m = useMessages();
  const shown = props.text ?? m(AVALON_LISTS.entry.noDate);
  return (
    <Menu
      title={props.label}
      accessibilityRole="button"
      accessibilityLabel={`${props.label}: ${shown}. Change`}
      actions={[
        ...avalonWorkDueChoices(props.now, props.zone).map((choice) => {
          const date = avalonWorkDueLabel(choice.day, props.now, props.zone);
          return {
            id: `${DAY}${choice.day}`,
            title: choice.label,
            ...(date.toLowerCase() === choice.label.toLowerCase() ? {} : { subtitle: date }),
            state: choice.day === props.day ? ("on" as const) : ("off" as const),
          };
        }),
        { id: OTHER_DAY, title: "Pick a day", image: "calendar" },
        ...(props.text === null ? [] : [{ id: NO_DAY, title: m(AVALON_LISTS.entry.noDate) }]),
      ]}
      onPressAction={({ nativeEvent: { event } }) => {
        if (props.disabled) return;
        if (event === OTHER_DAY) return props.onOther();
        if (event === NO_DAY) return props.onPick(null);
        if (event.startsWith(DAY)) props.onPick(event.slice(DAY.length));
      }}
    >
      <View pointerEvents="none">
        <ListRowLayout icon="clock" label={shown} detail={props.label} disabled={props.disabled} />
      </View>
    </Menu>
  );
}

/**
 * An entry of any list: every field by its type, its files, what repeats, and for an entry that
 * takes payments, what came in and what is left. The quick taps are here; anything else is a
 * message to an agent.
 */
export function AvalonListEntryBody(
  props: AvalonWorkTarget & {
    readonly item: AvalonRecordDetail;
    /** The same entry as a task reads it: its notes, links, history and privacy. */
    readonly view: AvalonWorkItemView;
    readonly directory: AvalonWorkDirectory;
    readonly now: Date;
    readonly links: React.ReactNode;
    readonly history: React.ReactNode;
    readonly sinceLooked?: AvalonSinceLookedView | null;
    readonly onOpenSinceLooked?: () => void;
    /** Make invoice and Make its PDF turn the sheet into their form. */
    readonly onMake: (step: AvalonMakeStep) => void;
    /** Rendered inside a Space record page, which already draws its own custom fields. */
    readonly inline?: boolean | undefined;
  },
) {
  const headingInBar = useAvalonSpaceHeading(props.item.key);
  const m = useMessages();
  const navigation = useNavigation();
  const openRecord = useAvalonWorkLink();
  const { item, view, environmentId, orgId } = props;
  const lists = useAvalonLists(props, { enabled: true, archived: true });
  const context = useAvalonListContext(props, props.directory);
  const def = avalonListsOf(lists).find((one) => one.list === item.list) ?? null;
  const said = avalonEntryFacts(useAvalonAttention(props)).get(item.key);
  const invoice = avalonIsInvoice(item)
    ? avalonInvoiceView(item, def, props.now, props.directory.names)
    : null;
  const quote = item.list === AVALON_QUOTES_LIST ? avalonQuoteRow(item, null, props.now) : null;
  const money = useAvalonMoneyActions(props);
  const rates = useAvalonRates(props, invoice !== null || quote !== null);
  const changes = useAvalonEntryChanges(props, item.key);
  const agent = useAvalonAskAgent(props);
  const mayUpdate = useAtomValue(avalonClient.workUpdate.permissionAtom(environmentId));
  const me = useAvalonListViewer(environmentId, orgId);
  const { entry, ownerLevel, creditNote, canChange, canDraft, canEditField, states } =
    avalonListEntryControls(
      item,
      def,
      context,
      me,
      mayUpdate && lists.state._tag === "ready" && !lists.state.stale,
      m,
    );
  const whoSees = avalonEntryWhoSees(item, def, me?.shell, ownerLevel);
  const canPay = useAtomValue(avalonClient.workPaymentRecord.permissionAtom(environmentId));
  const canGive = useAtomValue(avalonClient.workAssign.permissionAtom(environmentId));
  // A company's own list: who has an entry opens the hand-over, as a task's Held by does.
  const gives =
    def !== null &&
    avalonListCanBeSection({ ...def, archivedAt: null }) &&
    avalonRecordHeld({ item, view, names: props.directory.names, give: canGive }).opens;
  const giveTo = () =>
    navigation.navigate("AvalonWorkAssign", { environmentId, orgId, task: item.key });
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const [draftingCreditNote, setDraftingCreditNote] = useState(false);
  const { busy } = changes;
  const draftNote = avalonInvoiceDraftNote(item, invoice, def);
  // A draft invoice takes no payment: it says what Issue does, under its amount. Any invoice is
  // paid only through Record payment, which covers a part and the whole.
  const finish =
    invoice !== null || !states.some((choice) => choice.state === "done") ? null : entry.finish;
  const recordsPayment = invoice !== null && draftNote === null && entry.finish?.pays != null;
  const paysLeft = invoice === null && entry.finish?.pays != null;
  const invoiceHead =
    invoice === null
      ? null
      : avalonInvoiceHead(
          invoice,
          avalonBilledName(item),
          props.inline !== true && invoice.number !== null,
        );
  const due = invoice === null ? null : avalonInvoiceDue(item, invoice);
  const heading = invoiceHead?.title ?? creditNote?.heading ?? item.title;
  const barHeading = headingInBar ?? (props.inline === true ? null : (invoice?.number ?? null));
  const headingShown = barHeading !== heading;
  const held = Option.getOrNull(AsyncResult.value(useAtomValue(avalonWorkChoicesAtom(props))));
  const clients = held?.clients ?? [];
  const projects = held?.projects ?? [];
  const clientsOn = useAvalonSectionOn(environmentId, "clients");
  const named = useAvalonSectionNamed(environmentId);
  // Clients off: an entry's client and project are names alone, with no link or picker.
  const billing = clientsOn;
  const { billTo } = entry;
  const billsByName = billTo !== null && item.party === undefined && (billTo.typed || !clientsOn);
  const canName = billTo !== null && canDraft && billTo.editable;
  const { names } = props.directory;
  const people = [
    ...[...names.people].map(([id, name]) => ({ value: `person:${id}`, label: name })),
    ...[...names.agents]
      .filter(([id]) => names.retired?.has(id) !== true)
      .map(([id, name]) => ({ value: `agent:${id}`, label: name })),
  ];
  const edit = (what: string) =>
    navigation.navigate("AvalonEntryEdit", { environmentId, orgId, task: item.key, what });
  const setField = (key: string, value: AvalonFieldValue | null) =>
    void changes.update(item.rev, { fields: { [key]: value } });
  const today = avalonWorkDayOf(props.now);
  const openPlace = (fact: AvalonListEntryView["facts"][number]) => {
    if (fact.opens === null) return;
    if (fact.id === "project")
      return openRecord("AvalonProject", { environmentId, orgId, project: fact.opens });
    openRecord("AvalonClient", { environmentId, orgId, party: fact.opens });
  };
  const details = (
    <>
      <ListSection>
        {!states.some((choice) => !choice.current) ||
        quote !== null ||
        creditNote !== null ? null : (
          <Menu
            title={m(AVALON_LISTS.entry.status)}
            accessibilityRole="button"
            accessibilityLabel={`${m(AVALON_LISTS.entry.status)}: ${entry.stateLabel}. Change`}
            actions={states.map((choice) => ({
              id: `${STATE}${choice.state}`,
              title: choice.label,
              state: choice.current ? ("on" as const) : ("off" as const),
            }))}
            onPressAction={({ nativeEvent: { event } }) => {
              const choice = states.find((held) => `${STATE}${held.state}` === event);
              if (busy || choice === undefined || choice.current) return;
              void changes.update(item.rev, { state: choice.state });
            }}
          >
            <View pointerEvents="none">
              <ListRowLayout
                label={entry.stateLabel}
                detail={m(AVALON_LISTS.entry.status)}
                disabled={busy}
              />
            </View>
          </Menu>
        )}
        {entry.dateLabel === null ? null : canChange ? (
          <DayRow
            label={entry.dateLabel}
            text={entry.date}
            day={entry.dateDay}
            now={props.now}
            zone={names.zone}
            disabled={busy}
            onOther={() => edit("date")}
            onPick={(day) =>
              void changes.update(
                item.rev,
                day === null ? { dateAt: null } : { dateAt: day, dateAllDay: true },
              )
            }
          />
        ) : (
          <ListRowLayout
            icon="clock"
            label={entry.date ?? m(AVALON_LISTS.entry.noDate)}
            detail={entry.dateLabel}
          />
        )}
        {entry.dueLabel === null ? null : canChange && !entry.closed ? (
          <DayRow
            label={entry.dueLabel}
            text={entry.due}
            day={entry.dueDay}
            now={props.now}
            zone={names.zone}
            disabled={busy}
            onOther={() => edit("due")}
            onPick={(day) =>
              void changes.update(
                item.rev,
                day === null ? { dueAt: null } : { dueAt: day, dueAllDay: true },
              )
            }
          />
        ) : (
          <ListRowLayout
            icon="clock"
            label={entry.due ?? m(AVALON_LISTS.entry.noDate)}
            detail={entry.dueLabel}
          />
        )}
        {entry.facts
          .map((said) => ({ ...said, label: said.id === "party" ? named(said.label) : said.label }))
          .map((fact) =>
            fact.id === "owner" && gives ? (
              <ListRow
                key={fact.id}
                label={fact.value ?? ""}
                detail={fact.label}
                disabled={busy}
                onPress={giveTo}
              />
            ) : fact.id === "party" && billTo !== null && billsByName ? (
              <View key={fact.id}>
                {[billTo.name, ...(billTo.typed ? billTo.details : [])].map((field) => {
                  const label =
                    field.key === AVALON_BILL_TO_NAME ? AVALON_BILL_TO.label : field.label;
                  return canName ? (
                    <ListRow
                      key={field.key}
                      label={field.text ?? "–"}
                      detail={label}
                      disabled={busy}
                      onPress={() => edit(`field:${field.key}`)}
                    />
                  ) : field.text === null ? null : (
                    <ListRowLayout key={field.key} label={field.text} detail={label} />
                  );
                })}
                {canChange && billTo.editable && clientsOn && billTo.typed && clients.length > 0 ? (
                  <Menu
                    title={named(AVALON_BILL_TO.useClient)}
                    accessibilityRole="button"
                    accessibilityLabel={named(AVALON_BILL_TO.useClient)}
                    actions={clients.map((row) => ({ id: row.key, title: row.name }))}
                    onPressAction={({ nativeEvent: { event } }) => {
                      const client = clients.find((row) => row.key === event);
                      if (!busy && client !== undefined)
                        void changes.update(item.rev, avalonUseClientInstead(client.key));
                    }}
                  >
                    <View pointerEvents="none">
                      <ListRowLayout label={named(AVALON_BILL_TO.useClient)} disabled={busy} />
                    </View>
                  </Menu>
                ) : null}
              </View>
            ) : (fact.id === "party" || fact.id === "project") && !billing ? (
              fact.value === null ? null : (
                <ListRowLayout key={fact.id} label={fact.value} detail={fact.label} />
              )
            ) : canChange &&
              fact.id !== "owner" &&
              !(creditNote !== null && fact.id === "party") &&
              (fact.id === "category" || billing) ? (
              <AvalonListPickRow
                key={fact.id}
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
                onOpen={fact.opens === null || !billing ? undefined : () => openPlace(fact)}
                onPick={(value) =>
                  void changes.update(
                    item.rev,
                    fact.id === "category"
                      ? { listCategory: value as never }
                      : fact.id === "project"
                        ? { project: value as never }
                        : { party: value as never },
                  )
                }
              />
            ) : fact.value === null ? null : fact.opens === null || !billing ? (
              <ListRowLayout key={fact.id} label={fact.value} detail={fact.label} />
            ) : (
              <ListRow
                key={fact.id}
                label={fact.value}
                detail={fact.label}
                onPress={() => openPlace(fact)}
              />
            ),
          )}
        {canName && !billsByName && item.party === undefined ? (
          <ListActionRow
            label={AVALON_BILL_TO.byName}
            disabled={busy}
            onPress={() => edit(`field:${AVALON_BILL_TO_NAME}`)}
          />
        ) : null}
        {entry.repeat === null ? null : (
          <>
            <ListRowLayout label={entry.repeat} detail={m(AVALON_LISTS.entry.repeats)} />
            {canChange ? (
              <ListActionRow
                label={AVALON_LISTS.entry.stopRepeat}
                disabled={busy}
                onPress={() => void changes.update(item.rev, { repeat: null })}
              />
            ) : null}
          </>
        )}
      </ListSection>
      {whoSees !== null ? (
        <ListSection>
          <ListRowLayout icon="person.2" label={whoSees.line} />
        </ListSection>
      ) : ownerLevel && view.can.share ? (
        <ListSection>
          <AvalonWorkShareRow
            environmentId={environmentId}
            orgId={orgId}
            itemKey={item.key}
            shared={view.shared}
            disabled={busy}
            copy={AVALON_ENTRY_SHARE}
          />
        </ListSection>
      ) : null}
      {entry.fields.length === 0 ? null : (
        <ListSection
          {...(view.privacy.private && ownerLevel && !view.shared
            ? { footer: avalonEntryPrivateLine(item.owner, props.directory.names) }
            : {})}
        >
          {entry.fields
            .filter(
              (field) =>
                (invoice === null && creditNote === null) ||
                field.key !== AVALON_INVOICE_NUMBER_FIELD,
            )
            .map((field) => {
              const { opens } = field;
              const label = (
                <View className="flex-row items-center gap-2">
                  <Text className="text-sm text-foreground-muted">{field.label}</Text>
                  {field.private ? <AvalonWorkPrivateMark label="" /> : null}
                  {field.retired ? (
                    <Text textRole="footnote" className="text-foreground-muted">
                      {AVALON_LISTS.entry.retiredField}
                    </Text>
                  ) : null}
                </View>
              );
              const editable = canEditField(field);
              const current = typeof field.value === "string" ? field.value : null;
              const openLink =
                creditNote !== null && field.key === "invoice" && creditNote.invoiceKey !== null
                  ? () =>
                      openRecord("AvalonWorkItem", {
                        environmentId,
                        orgId,
                        task: creditNote.invoiceKey!,
                      })
                  : opens === null
                    ? undefined
                    : () =>
                        opens.list === "projects"
                          ? openRecord("AvalonProject", {
                              environmentId,
                              orgId,
                              project: opens.key,
                            })
                          : openRecord("AvalonClient", {
                              environmentId,
                              orgId,
                              party: opens.key,
                            });
              const fileDoc = avalonInvoiceFileDoc(field, invoice ?? creditNote);
              if (
                field.files.length > 0 ||
                fileDoc !== null ||
                (editable && field.type === "file")
              ) {
                const ids = field.files.map((file) => file.attachmentId);
                return (
                  <View key={field.key}>
                    <View className="gap-2 px-4 py-3">
                      {label}
                      {field.files.length === 0 ? null : (
                        <EntryFiles
                          environmentId={environmentId}
                          files={field.files}
                          onPreview={setPreview}
                        />
                      )}
                    </View>
                    {fileDoc === null ? null : (
                      <ListRow
                        icon="doc.text"
                        label={fileDoc.title}
                        detail={fileDoc.key}
                        onPress={() =>
                          openRecord("AvalonDoc", { environmentId, orgId, doc: fileDoc.key })
                        }
                      />
                    )}
                    {!editable
                      ? null
                      : field.files.map((file) => (
                          <ListActionRow
                            key={file.attachmentId}
                            label={`${AVALON_LISTS.entry.removeFile} ${file.name}`}
                            tone="danger"
                            disabled={busy}
                            onPress={() =>
                              setField(
                                field.key,
                                ids.length === 1
                                  ? null
                                  : ids.filter((id) => id !== file.attachmentId),
                              )
                            }
                          />
                        ))}
                    {editable && ids.length < AVALON_FIELD_FILES_MAX ? (
                      <ListActionRow
                        label={AVALON_LISTS.entry.addFile}
                        disabled={busy}
                        onPress={() => edit(`field:${field.key}`)}
                      />
                    ) : null}
                  </View>
                );
              }
              if (editable && field.type === "date")
                return (
                  <DayRow
                    key={field.key}
                    label={field.label}
                    text={field.text}
                    day={current}
                    now={props.now}
                    zone={names.zone}
                    disabled={busy}
                    onOther={() => edit(`field:${field.key}`)}
                    onPick={(day) => setField(field.key, day)}
                  />
                );
              if (
                editable &&
                (field.type === "choice" ||
                  field.type === "person" ||
                  field.type === "link" ||
                  field.type === "yesno")
              )
                return (
                  <AvalonListPickRow
                    key={field.key}
                    label={field.label}
                    shown={field.text}
                    current={current}
                    disabled={busy}
                    choices={
                      field.type === "yesno"
                        ? AVALON_YES_NO
                        : field.type === "person"
                          ? avalonPersonChoices(field.key, people)
                          : field.type === "choice"
                            ? field.choices.map((choice) => ({ value: choice, label: choice }))
                            : (field.link === "projects" ? projects : clients).map((row) => ({
                                value: row.recordId,
                                label: row.name,
                              }))
                    }
                    onOpen={openLink}
                    onPick={(value) => setField(field.key, value)}
                  />
                );
              if (
                editable &&
                (field.type === "text" || field.type === "money" || field.type === "number")
              )
                return (
                  <ListRow
                    key={field.key}
                    label={field.text ?? "–"}
                    detail={field.label}
                    disabled={busy}
                    onPress={() => edit(`field:${field.key}`)}
                  />
                );
              return openLink === undefined ? (
                <View key={field.key} className="min-h-14 justify-center gap-1 px-4 py-3">
                  {label}
                  <Text
                    textRole="body"
                    selectable
                    className={field.text === null ? "text-foreground-muted" : "text-foreground"}
                  >
                    {field.text ?? "–"}
                  </Text>
                </View>
              ) : (
                <ListRow
                  key={field.key}
                  label={
                    creditNote !== null && field.key === "invoice"
                      ? (creditNote.invoiceName ?? field.text ?? "–")
                      : (field.text ?? "–")
                  }
                  detail={field.label}
                  onPress={openLink}
                />
              );
            })}
        </ListSection>
      )}
      {entry.otherFiles.length === 0 ? null : (
        <View className="gap-2 px-2">
          <Text textRole="footnote" className="text-foreground-muted">
            {m(AVALON_LISTS.entry.files)}
          </Text>
          <EntryFiles
            environmentId={environmentId}
            files={entry.otherFiles}
            onPreview={setPreview}
          />
        </View>
      )}
    </>
  );
  const takeBack = (paymentId: string) =>
    Dialog.confirm({
      title: AVALON_LISTS.entry.takeBackTitle,
      message: AVALON_LISTS.entry.takeBackDetail,
      confirmText: AVALON_LISTS.entry.takeBack,
      destructive: true,
      onConfirm: () => void changes.takeBack(paymentId),
    });
  return (
    <>
      <View className="gap-3 px-2">
        {/* The bar names the list or the invoice's number, so this line never repeats it. */}
        <Text textRole="footnote" selectable className="text-foreground-muted">
          {invoiceHead?.quiet ?? item.key}
        </Text>
        {headingShown ? (
          <Text
            textRole="headline"
            accessibilityRole="header"
            className="font-t3-bold text-foreground"
          >
            {heading}
          </Text>
        ) : null}
        {due !== null ? (
          <View className="gap-0.5">
            <Text textRole="title" selectable className="font-t3-bold tabular-nums text-foreground">
              {due.figure}{" "}
              <Text textRole="body" className="font-t3-regular text-foreground-muted">
                {AVALON_INVOICE_PAGE.due}
              </Text>
            </Text>
            {entry.due === null ? null : (
              <Text
                textRole="footnote"
                className={entry.late ? "text-danger-foreground" : "text-foreground-muted"}
              >
                {AVALON_INVOICE_PAGE.dueLine(entry.due, entry.late)}
              </Text>
            )}
            {due.line === null ? null : (
              <Text textRole="footnote" className="tabular-nums text-foreground-muted">
                {due.line}
              </Text>
            )}
          </View>
        ) : entry.amountEdit !== null && canDraft ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${m(AVALON_LISTS.entry.amount)}: ${entry.amount ?? m(AVALON_LISTS.entry.none)}. ${m(AVALON_LISTS.entry.edit)}`}
            disabled={busy}
            onPress={() => edit("amount")}
            className="min-h-11 flex-row items-center gap-2 self-start active:opacity-60"
          >
            <Text
              textRole="title"
              className={
                entry.amount === null
                  ? "text-foreground-muted"
                  : "font-t3-bold tabular-nums text-foreground"
              }
            >
              {entry.amount ?? `Add ${AVALON_LISTS.entry.amount.toLowerCase()}`}
            </Text>
            <SymbolView name="square.and.pencil" size={15} tintColorClassName="accent-icon-muted" />
          </Pressable>
        ) : entry.amount === null ? null : (
          <Text textRole="title" selectable className="font-t3-bold tabular-nums text-foreground">
            {entry.amount}
          </Text>
        )}
        <View className="flex-row flex-wrap items-center gap-2">
          <AvalonWorkStateSymbol state={entry.state} />
          <Text textRole="body" className="text-foreground">
            {quote?.stateLabel ?? creditNote?.stateLabel ?? entry.stateLabel}
          </Text>
          {invoice?.void === true ? (
            entry.stateLabel === avalonListVoidText(m) ? null : (
              <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                {AVALON_INVOICES.void}
              </Text>
            )
          ) : entry.late && quote === null && creditNote === null && due === null ? (
            <Text textRole="footnote" className="font-t3-medium text-danger-foreground">
              {m(AVALON_LISTS.late)}
            </Text>
          ) : null}
        </View>
        {said === undefined ? null : (
          <Text textRole="footnote" className="text-danger-foreground">
            {said.join(" ")}
          </Text>
        )}
        {invoice !== null ? (
          <>
            <AvalonInvoiceCurrency
              environmentId={environmentId}
              orgId={orgId}
              item={item}
              rates={rates}
              settled={invoice.settled}
            />
            {due === null ? <AvalonInvoiceFigures invoice={invoice} /> : null}
            {draftNote === null ? null : (
              <Text textRole="footnote" className="text-foreground-muted">
                {AVALON_INVOICE_PAGE.issueLine(invoice.prefix)}
              </Text>
            )}
            <AvalonInvoiceSent invoice={invoice} />
          </>
        ) : entry.balance === null ? null : (
          <View className="flex-row gap-6">
            <View className="gap-0.5">
              <Text textRole="footnote" className="text-foreground-muted">
                {AVALON_LISTS.entry.left}
              </Text>
              <Text textRole="body" selectable className="tabular-nums text-foreground">
                {entry.balance.settled ? AVALON_LISTS.entry.paidInFull : entry.balance.leftText}
              </Text>
            </View>
            <View className="gap-0.5">
              <Text textRole="footnote" className="text-foreground-muted">
                {entry.balance.receivedLabel}
              </Text>
              <Text textRole="body" selectable className="tabular-nums text-foreground">
                {entry.balance.receivedText}
              </Text>
            </View>
          </View>
        )}
      </View>
      {invoice === null ? null : (
        <AvalonInvoiceCreditOffer
          {...props}
          itemKey={item.key}
          invoice={invoice}
          actions={money}
          busy={busy}
        />
      )}
      {quote !== null ? (
        <AvalonQuoteActions
          {...props}
          item={item}
          quote={quote}
          def={def}
          busy={busy}
          canChange={canChange}
          onState={(state) => void changes.update(item.rev, { state })}
          onMakePdf={props.onMake}
        />
      ) : creditNote !== null ? (
        <AvalonCreditNoteActions
          {...props}
          item={item}
          note={creditNote}
          def={def}
          actions={money}
          busy={busy}
          onMakePdf={props.onMake}
        />
      ) : !canChange && !((recordsPayment || paysLeft) && canPay) ? null : (
        // Recording a payment is its own gate: a teammate keeping the books has it without `canChange`.
        <View className="gap-2">
          {finish === null || !canChange ? null : (
            <Button
              tone="primary"
              fullWidth
              icon="checkmark"
              label={finish.label}
              loading={busy}
              disabled={busy || (finish.pays !== null && !canPay)}
              onPress={() =>
                void (finish.pays === null
                  ? changes.update(item.rev, { state: "done" })
                  : changes.pay(
                      {
                        amount: finish.pays,
                        paidOn: today,
                        owed: finish.pays,
                        clientRequestId: uuidv4(),
                      },
                      m,
                    ))
              }
            />
          )}
          {!recordsPayment || !canPay ? null : (
            <Button
              tone="primary"
              fullWidth
              label={AVALON_INVOICE_PAGE.recordPayment}
              disabled={busy}
              onPress={() =>
                navigation.navigate("AvalonPayment", { environmentId, orgId, task: item.key })
              }
            />
          )}
          {!paysLeft || !canPay ? null : (
            <Button
              tone="secondary"
              fullWidth
              label={AVALON_LISTS.entry.recordPayment}
              disabled={busy}
              onPress={() =>
                navigation.navigate("AvalonPayment", { environmentId, orgId, task: item.key })
              }
            />
          )}
        </View>
      )}
      {canChange && avalonSuggestion(item) ? (
        <AvalonSuggestionKeep {...props} item={item} def={def} />
      ) : null}
      {invoice === null ? null : (
        <AvalonInvoiceActions
          {...props}
          itemKey={item.key}
          invoice={invoice}
          def={def}
          actions={money}
          busy={busy}
          party={item.party ?? null}
          currency={item.amount?.currency ?? def?.currency ?? AVALON_DEFAULT_HOME_CURRENCY}
          onMake={props.onMake}
          onCreditNote={() => setDraftingCreditNote(true)}
        />
      )}
      {draftingCreditNote && invoice?.creditNoteMax != null ? (
        <AvalonCreditNoteDraftForm
          owed={invoice.creditNoteMax}
          busy={busy || money.busy}
          onSave={async (input) => {
            const made = await money.draftCreditNote(item.key, input);
            if (made === null) return false;
            setDraftingCreditNote(false);
            openRecord("AvalonWorkItem", { environmentId, orgId, task: made.key });
            return true;
          }}
          onCancel={() => setDraftingCreditNote(false)}
        />
      ) : null}
      <AvalonMoneyActionNotice
        actions={money}
        environmentId={props.environmentId}
        orgId={props.orgId}
      />
      {changes.problem === null ? null : (
        <Notice message={changes.problem} tone="danger" onDismiss={changes.dismiss} />
      )}
      <AvalonAsideNote
        environmentId={environmentId}
        orgId={orgId}
        record={item.key}
        names={names}
      />
      <AvalonSinceLookedLine
        view={props.sinceLooked ?? null}
        onPress={() => props.onOpenSinceLooked?.()}
        className="px-2"
      />
      {invoice === null || props.inline ? null : (
        <AvalonRecordFields target={props} record={item.key} list="invoices" />
      )}
      {invoice === null ? details : null}
      {invoice !== null ? (
        <>
          <AvalonInvoicePayments
            {...props}
            itemKey={item.key}
            invoice={invoice}
            actions={money}
            canPay={canPay}
            busy={busy}
            onTakeBack={takeBack}
          />
          <AvalonPageFold
            title={AVALON_INVOICE_PAGE.details}
            summary={AVALON_INVOICE_PAGE.detailsLine}
          >
            {due === null ? null : (
              <ListSection>
                {entry.amountEdit !== null && canDraft ? (
                  <ListRow
                    label={entry.amount ?? m(AVALON_LISTS.entry.none)}
                    detail={AVALON_INVOICES.total}
                    disabled={busy}
                    onPress={() => edit("amount")}
                  />
                ) : entry.amount === null ? null : (
                  <ListRowLayout label={entry.amount} detail={AVALON_INVOICES.total} />
                )}
              </ListSection>
            )}
            {due === null ? null : <AvalonInvoiceFigures invoice={invoice} />}
            {details}
            <AvalonInvoiceDocuments {...props} invoice={invoice} />
          </AvalonPageFold>
        </>
      ) : entry.balance === null ? null : (
        <ListSection title={m(AVALON_LISTS.entry.payments)}>
          {entry.payments.length === 0 ? (
            <Text textRole="body" className="px-4 py-3 text-foreground-muted">
              {m(AVALON_LISTS.entry.noPayments)}
            </Text>
          ) : (
            entry.payments.map((payment) => {
              const detail = [
                payment.when,
                payment.note,
                payment.source,
                payment.voided ? AVALON_LISTS.entry.takenBack : null,
              ]
                .filter((part) => part !== null)
                .join(" · ");
              return (
                <View key={payment.paymentId}>
                  <ListRowLayout
                    label={payment.amount}
                    description={detail}
                    disabled={payment.voided}
                  />
                  {payment.voided || !canPay ? null : (
                    <ListActionRow
                      label={`${AVALON_LISTS.entry.takeBack} ${payment.amount}`}
                      tone="danger"
                      disabled={busy}
                      onPress={() => takeBack(payment.paymentId)}
                    />
                  )}
                </View>
              );
            })
          )}
        </ListSection>
      )}
      {view.notes === null && !avalonHasNotesHistory(item) ? null : (
        <View className="gap-2 px-2">
          <Text textRole="footnote" className="text-foreground-muted">
            {m(AVALON_LISTS.entry.notes)}
          </Text>
          {view.notes === null ? null : (
            <Text textRole="body" selectable className="text-foreground">
              {view.notes}
            </Text>
          )}
          <AvalonNotesVersions
            item={item}
            names={names}
            now={props.now}
            busy={changes.busy}
            onRestore={canChange ? (notes) => void changes.update(item.rev, { notes }) : null}
          />
        </View>
      )}
      {props.links}
      {props.history}
      {invoice !== null || agent === null ? null : (
        <Button
          tone="secondary"
          icon="bubble.left"
          label={AVALON_LISTS.entry.askChange}
          onPress={() => {
            navigation.goBack();
            agent.ask(
              avalonAskRecordRef({
                key: item.key,
                title: item.title,
                number: item.fields?.number,
              }),
            );
          }}
        />
      )}
      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
    </>
  );
}

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodeKey = Schema.decodeUnknownOption(AvalonRecordKey);
const decodeList = Schema.decodeUnknownOption(AvalonListId);

export type AvalonPaymentParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly task: string;
};

/** Money that came in against an entry: how much, when, and a word about how. */
export function AvalonPaymentScreen({ route }: StaticScreenProps<AvalonPaymentParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const key = Option.getOrNull(decodeKey(route.params.task));
  const close = () => navigation.goBack();
  if (environmentId === null || orgId === null || key === null) {
    return (
      <AvalonWorkFrame title={AVALON_LISTS.entry.recordPayment} onClose={close}>
        <EmptyState variant="plain" {...AVALON_LISTS.entry.gone} />
      </AvalonWorkFrame>
    );
  }
  return <AvalonPaymentForm environmentId={environmentId} orgId={orgId} itemKey={key} />;
}

function AvalonPaymentForm(props: AvalonWorkTarget & { readonly itemKey: AvalonRecordKey }) {
  const navigation = useNavigation();
  const { environmentId, orgId, itemKey } = props;
  const gate = useAvalonGate(
    avalonClient.workPaymentRecord.permissionStateAtom(environmentId),
    environmentId,
  );
  const allowed = gate === null;
  const state = avalonWorkItemState(
    useAtomValue(avalonClient.workItem({ environmentId, input: { orgId, key: itemKey } })),
    null,
  );
  const item = state._tag === "ready" ? state.item : null;
  useAvalonWorkItemWatch(props, itemKey, item === null ? null : item.seq);
  const directory = useAvalonWorkDirectory(props, allowed);
  const lists = useAvalonLists(props, { enabled: allowed, archived: true });
  const context = useAvalonListContext(props, directory, allowed);
  const m = useMessages();
  const changes = useAvalonEntryChanges(props, itemKey);
  const now = new Date(useNowMinuteMs());
  const today = avalonWorkDayOf(now);
  const [draft, setDraft] = useState<AvalonPaymentDraft>({
    amount: "",
    paidOn: today,
    note: "",
    tds: "",
  });
  // Until an amount is typed, it is what is still owed; a part payment is typed over it.
  const [amountTyped, setAmountTyped] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [requestId] = useState(uuidv4);
  const [month, setMonth] = useState<string | null>(null);
  const def = avalonListsOf(lists).find((one) => one.list === item?.list) ?? null;
  const entry = item === null ? null : avalonListEntryView(item, def, context);
  const left = entry?.balance?.left ?? null;
  const { owed, tell } = useAvalonPaymentOwed(left);
  const leave = useAvalonAskBeforeDiscard(
    [draft.amount, draft.note, draft.tds ?? ""].some((typed) => typed.trim() !== ""),
  );
  const close = () => navigation.goBack();
  const title = AVALON_LISTS.entry.recordPayment;
  if (!allowed) {
    return (
      <AvalonWorkFrame title={title} onClose={close}>
        <AvalonGateView gate={gate ?? "refused"} refused={AVALON_LISTS.onlyOwner} label={title} />
      </AvalonWorkFrame>
    );
  }
  if (item === null || entry === null) {
    return (
      <AvalonWorkFrame title={title} onClose={close}>
        {state._tag === "loading" ? (
          <AvalonWorkLoading label="Loading entry" />
        ) : (
          <EmptyState variant="plain" {...AVALON_LISTS.entry.gone} />
        )}
      </AvalonWorkFrame>
    );
  }
  if (left === null || entry.balance === null) {
    return (
      <AvalonWorkFrame title={title} onClose={close}>
        <EmptyState
          variant="plain"
          title="Nothing to receive"
          detail="This entry doesn't take payments."
        />
      </AvalonWorkFrame>
    );
  }
  const days = [0, 1, 2, 3, 4, 5, 6].map((back) =>
    avalonWorkDayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - back)),
  );
  const paying = amountTyped ? draft : { ...draft, amount: avalonPaymentStart(left, today).amount };
  const save = async () => {
    const checked = avalonPaymentCheck(paying, left, entry.balance?.owed);
    if (!checked.ok) return setProblem(checked.problem);
    setProblem(null);
    const saved = await changes.pay(
      {
        amount: checked.amount,
        ...(checked.tds === undefined ? {} : { tds: checked.tds }),
        paidOn: draft.paidOn,
        ...(draft.note.trim() === "" ? {} : { note: draft.note.trim() }),
        owed,
        clientRequestId: requestId,
      },
      m,
    );
    if (saved.moved) tell();
    if (!saved.ok) return;
    leave();
    close();
  };
  const shown = problem ?? changes.problem;
  return (
    <AvalonWorkFrame
      title={title}
      form
      onClose={close}
      confirm={{
        label: avalonPaymentSaveLabel(paying, left),
        onPress: () => void save(),
        loading: changes.busy,
        disabled: changes.busy || (paying.amount.trim() === "" && paying.tds?.trim() === ""),
      }}
    >
      <View className="gap-1 px-2">
        <Text textRole="body" className="text-foreground">
          {item.title}
        </Text>
        <Text textRole="footnote" className="tabular-nums text-foreground-muted">
          {entry.balance.leftCaption}
        </Text>
      </View>
      {shown === null ? null : <Notice message={shown} tone="danger" />}
      <ListSection footer={AVALON_INVOICE_PAGE.payNoteFull}>
        <AvalonWorkTextField
          label={AVALON_LISTS.entry.payAmount}
          value={paying.amount}
          autoFocus
          keyboard="numbers"
          disabled={changes.busy}
          onChangeText={(amount) => {
            setAmountTyped(true);
            setDraft({ ...draft, amount });
          }}
        />
        {entry.takesTds ? (
          <AvalonWorkTextField
            label={AVALON_LISTS.entry.payTds}
            placeholder={AVALON_INVOICE_PAGE.tdsNone}
            value={draft.tds ?? ""}
            keyboard="numbers"
            disabled={changes.busy}
            onChangeText={(tds) => setDraft({ ...draft, tds })}
          />
        ) : null}
      </ListSection>
      <ListSection>
        <Menu
          title={AVALON_LISTS.entry.payDay}
          accessibilityRole="button"
          accessibilityLabel={`${AVALON_LISTS.entry.payDay}: ${avalonWorkDueLabel(draft.paidOn, now)}. Change`}
          actions={[
            ...days.map((day) => ({
              id: `${DAY}${day}`,
              title: avalonWorkDueLabel(day, now),
              state: day === draft.paidOn ? ("on" as const) : ("off" as const),
            })),
            { id: OTHER_DAY, title: "Pick a day", image: "calendar" },
          ]}
          onPressAction={({ nativeEvent: { event } }) => {
            if (event === OTHER_DAY) return setMonth(draft.paidOn.slice(0, 7));
            if (event.startsWith(DAY)) {
              setMonth(null);
              setDraft({ ...draft, paidOn: event.slice(DAY.length) });
            }
          }}
        >
          <View pointerEvents="none">
            <ListRowLayout
              icon="clock"
              label={avalonWorkDueLabel(draft.paidOn, now)}
              detail={AVALON_LISTS.entry.payDay}
            />
          </View>
        </Menu>
      </ListSection>
      {month === null ? null : (
        <AvalonMonthGrid
          label={avalonDatesMonth(month, [], directory.names, now).label}
          weeks={
            avalonDatesMonth(month, [], directory.names, now, undefined, avalonPhoneWeekStartsOn())
              .weeks
          }
          selected={draft.paidOn}
          disabled={changes.busy}
          onPick={(paidOn) => {
            setDraft({ ...draft, paidOn });
            setMonth(null);
          }}
          onShift={(by) => setMonth(avalonShiftMonth(month, by))}
        />
      )}
      <ListSection>
        <AvalonWorkTextField
          label={AVALON_LISTS.entry.payNote}
          value={draft.note}
          maxLength={500}
          disabled={changes.busy}
          placeholder={AVALON_LISTS.entry.payNotePlaceholder}
          onChangeText={(note) => setDraft({ ...draft, note })}
        />
      </ListSection>
    </AvalonWorkFrame>
  );
}

export type AvalonListSettingsParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly list: string;
};

/** A list's own names, the details it keeps, and putting it away. */
export function AvalonListSettingsScreen({ route }: StaticScreenProps<AvalonListSettingsParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const list = Option.getOrNull(decodeList(route.params.list));
  const close = () => navigation.goBack();
  if (environmentId === null || orgId === null || list === null) {
    return (
      <AvalonWorkFrame title={AVALON_LISTS.edit.title} onClose={close}>
        <EmptyState
          variant="plain"
          title="This link doesn't open a list"
          detail="Open Lists from Work."
        />
      </AvalonWorkFrame>
    );
  }
  return <AvalonListSettingsGate environmentId={environmentId} orgId={orgId} list={list} />;
}

function AvalonListSettingsGate(props: AvalonWorkTarget & { readonly list: AvalonListId }) {
  const m = useMessages();
  const navigation = useNavigation();
  const gate = useAvalonGate(
    avalonClient.workListUpdate.permissionStateAtom(props.environmentId),
    props.environmentId,
  );
  const allowed = gate === null;
  const lists = useAvalonLists(props, { enabled: allowed, archived: true });
  const def = avalonListsOf(lists).find((one) => one.list === props.list);
  const close = () => navigation.goBack();
  if (!allowed || lists.state._tag === "refused") {
    return (
      <AvalonWorkFrame title={AVALON_LISTS.edit.title} onClose={close}>
        <AvalonGateView
          gate={gate ?? "refused"}
          refused={AVALON_LISTS.onlyOwner}
          label={AVALON_LISTS.edit.title}
        />
      </AvalonWorkFrame>
    );
  }
  if (def === undefined) {
    return (
      <AvalonWorkFrame title={AVALON_LISTS.edit.title} onClose={close}>
        {lists.state._tag === "loading" ? (
          <AvalonWorkLoading label="Loading list" />
        ) : (
          <EmptyState
            variant="plain"
            title={m(AVALON_LISTS.listGone)}
            detail={m(AVALON_LISTS.goneDetail)}
            action={<Button tone="secondary" label={m(msg("Close"))} onPress={close} />}
          />
        )}
      </AvalonWorkFrame>
    );
  }
  // The form restarts from the list as it is after each change to its fields.
  return <AvalonListSettingsForm key={def.rev} {...props} def={def} />;
}

function AvalonListSettingsForm(props: AvalonWorkTarget & { readonly def: AvalonListDefinition }) {
  const navigation = useNavigation();
  const { def, environmentId, orgId } = props;
  const ownerLevel = avalonOwnerLevel(useAvalonListViewer(environmentId, orgId)?.access);
  const changes = useAvalonListChanges(props);
  const [draft, setDraft] = useState(() => avalonListEditDraftOf(def));
  const close = () => navigation.goBack();
  const save = async () => {
    const checked = avalonListEditInput(orgId, def, draft);
    if (!checked.ok) return changes.setProblem(checked.problem);
    if (checked.input === null || (await changes.send(checked.input))) close();
  };
  const change = (patch: {
    readonly archived?: boolean;
    readonly retireFields?: ReadonlyArray<string>;
    readonly restoreFields?: ReadonlyArray<string>;
  }) => changes.send({ orgId, list: def.list, rev: def.rev, ...patch });
  return (
    <AvalonWorkFrame
      title={AVALON_LISTS.edit.title}
      form
      onClose={close}
      confirm={{
        label: AVALON_LISTS.edit.save,
        onPress: () => void save(),
        loading: changes.busy,
        disabled: changes.busy,
      }}
    >
      {changes.problem === null ? null : (
        <Notice message={changes.problem} tone="danger" onDismiss={changes.dismiss} />
      )}
      <ListSection>
        <AvalonWorkTextField
          label={AVALON_LISTS.edit.name}
          value={draft.name}
          maxLength={AVALON_LIST_LABEL_MAX}
          disabled={changes.busy}
          onChangeText={(name) => setDraft({ ...draft, name })}
        />
      </ListSection>
      <ListSection title={AVALON_LISTS.edit.states}>
        {def.states.map((state) => (
          <AvalonWorkTextField
            key={state}
            label={avalonListStateLabel(null, state)}
            value={draft.stateLabels[state] ?? ""}
            maxLength={AVALON_LIST_LABEL_MAX}
            disabled={changes.busy}
            onChangeText={(text) =>
              setDraft({ ...draft, stateLabels: { ...draft.stateLabels, [state]: text } })
            }
          />
        ))}
      </ListSection>
      {def.categories.length === 0 ? null : (
        <ListSection title={AVALON_LISTS.edit.categories}>
          {def.categories.map((category) => (
            <AvalonWorkTextField
              key={category}
              label={avalonCategoryLabel(category, null)}
              value={draft.categoryLabels[category] ?? ""}
              placeholder={avalonCategoryLabel(category, null)}
              maxLength={AVALON_LIST_LABEL_MAX}
              disabled={changes.busy}
              onChangeText={(text) =>
                setDraft({
                  ...draft,
                  categoryLabels: { ...draft.categoryLabels, [category]: text },
                })
              }
            />
          ))}
        </ListSection>
      )}
      {!(ownerLevel && avalonListCanTogglePayments(def)) ? null : (
        <ListSection footer={AVALON_LISTS.edit.paymentsDetail}>
          <AvalonWorkToggleRow
            label={AVALON_LISTS.edit.payments}
            value={draft.payments}
            disabled={changes.busy}
            onValueChange={(payments) => setDraft({ ...draft, payments })}
          />
        </ListSection>
      )}
      {!(ownerLevel && avalonListCanOpenToTeam(def)) ? null : (
        <ListSection footer={AVALON_LISTS.edit.teamDetail}>
          <AvalonWorkToggleRow
            label={AVALON_LISTS.edit.team}
            value={draft.team}
            disabled={changes.busy}
            onValueChange={(team) => setDraft({ ...draft, team })}
          />
        </ListSection>
      )}
      {def.fields.length === 0 ? null : (
        <ListSection title={AVALON_LISTS.edit.fields}>
          {def.fields.map((field) => {
            const canChangeField =
              ownerLevel || (field.type !== "money" && !(field.sensitive && field.type !== "file"));
            return (
              <View key={field.key}>
                <ListRowLayout
                  label={field.label}
                  {...(field.retired ? { description: AVALON_LISTS.edit.retired } : {})}
                />
                {canChangeField ? (
                  <ListActionRow
                    label={`${field.retired ? AVALON_LISTS.edit.restore : AVALON_LISTS.edit.retire}: ${field.label}`}
                    disabled={changes.busy}
                    onPress={() =>
                      void change(
                        field.retired
                          ? { restoreFields: [field.key] }
                          : { retireFields: [field.key] },
                      )
                    }
                  />
                ) : null}
              </View>
            );
          })}
        </ListSection>
      )}
      {!avalonListOffersArchiveOrRestore(def, ownerLevel) ? null : (
        <ListSection
          {...(def.archivedAt === null ? { footer: AVALON_LISTS.edit.archiveDetail } : {})}
        >
          <ListActionRow
            label={
              def.archivedAt === null ? AVALON_LISTS.edit.archive : AVALON_LISTS.edit.restoreList
            }
            disabled={changes.busy}
            onPress={() =>
              void change({ archived: def.archivedAt === null }).then((ok) => {
                if (ok) close();
              })
            }
          />
        </ListSection>
      )}
    </AvalonWorkFrame>
  );
}
