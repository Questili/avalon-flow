import { useGT, useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { KIN_OFFLINE_PAGE } from "@t3tools/client-runtime/kin/kinAnswers";
import {
  KIN_BILL_SENDERS,
  KIN_BILL_SENDER_LIST as LIST,
  kinBillSenderAddInput,
  kinBillSenderConfirm,
  kinBillSenderGroups,
  kinBillSenderPermissions,
  kinBillSenderReadResult,
  kinBillSenderSinceChoices,
  kinBillSenderSinceDefault,
  kinBillSenderToday,
  type KinBillSenderAction,
  type KinBillSenderRowView,
} from "@t3tools/client-runtime/kin/kinBillSenders";
import { KIN_COMPANY } from "@t3tools/client-runtime/kin/kinCompanyProfile";
import { kinListSend } from "@t3tools/client-runtime/kin/kinLists";
import { kinNow } from "@t3tools/client-runtime/kin/kinNow";
import { Fragment, useRef, useState, type ReactNode } from "react";
import { View, type TextInputInstance } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { RowPressable } from "../../components/ui/RowPressable";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { SearchField } from "../../components/ui/SearchField";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Notice } from "../../components/ui/Notice";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { KinDayField } from "./components/KinDayField";
import { KinLoadFailedRow } from "./components/KinLoadFailed";
import { KinSenderAddress } from "./components/KinSenderAddress";
import {
  KinGateView,
  KinWorkFrame,
  KinWorkLoading,
  KinWorkTextField,
  useKinAskBeforeDiscard,
} from "./components/KinWorkPieces";
import { NO_LINK, targetOf } from "./components/KinFormShell";
import { kinClient, retryKinAccess } from "./state/kinClient";
import { kinHostConnected, useKinGate } from "./state/useKinHost";
import { useKinBillSenders } from "./state/useKinMoney";
import { useKinSectionOn } from "./state/useKinShell";
import type { KinWorkTarget } from "./state/useKinWork";

export type KinBillSenderAddParams = {
  readonly environmentId: string;
  readonly orgId: string;
};

/** What the host said back on an add that reversed a decline, if anything. */
const messageOf = (value: unknown) =>
  typeof value === "object" && value !== null && "message" in value ? String(value.message) : null;

/** Settings → Company details → Billing senders on the phone, for the owner and co-owners only. */
export function KinBillSendersSection(props: KinWorkTarget) {
  const m = useMessages();
  const gt = useGT();
  const { environmentId, orgId } = props;
  const navigation = useNavigation();
  const listPermission = useAtomValue(kinClient.billSendersList.permissionStateAtom(environmentId));
  const canApprove = useAtomValue(kinClient.billSendersApprove.permissionAtom(environmentId));
  const canDecline = useAtomValue(kinClient.billSendersDecline.permissionAtom(environmentId));
  const canRemove = useAtomValue(kinClient.billSendersRemove.permissionAtom(environmentId));
  const canAdd = useAtomValue(kinClient.billSendersAdd.permissionAtom(environmentId));
  const canReadSince = useAtomValue(kinClient.billSendersReadSince.permissionAtom(environmentId));
  const permissions = kinBillSenderPermissions({
    list: listPermission,
    grants: {
      approve: canApprove,
      decline: canDecline,
      remove: canRemove,
      addBack: canAdd,
      add: canAdd,
      readSince: canReadSince,
    },
  });
  const gate = useKinGate(
    kinClient.billSendersList.permissionStateAtom(environmentId),
    environmentId,
  );
  const { state, refresh, change } = useKinBillSenders(props, gate === null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [now] = useState(() => kinNow().getTime());
  const [readFrom, setReadFrom] = useState<string | null>(null);
  const [readingOpen, setReadingOpen] = useState(false);
  const moneyOn = useKinSectionOn(environmentId, "money");
  const [query, setQuery] = useState("");
  const [notReadingOpen, setNotReadingOpen] = useState(false);
  const searchRef = useRef<TextInputInstance | null>(null);

  if (!permissions.visible || state._tag === "refused") return null;

  const frame = (children: ReactNode, count?: number) => (
    <ListSection
      title={count ? KIN_BILL_SENDERS.titleCount(count) : KIN_BILL_SENDERS.title}
      {...(count === undefined ? { footer: KIN_BILL_SENDERS.description } : {})}
    >
      {children}
    </ListSection>
  );

  if (gate === "offline") return frame(<ListRowLayout label={m(KIN_OFFLINE_PAGE.detail)} />);
  if (gate === "failed")
    return frame(
      <KinLoadFailedRow
        title={KIN_BILL_SENDERS.loadFailed}
        cause={null}
        onRetry={() => retryKinAccess(environmentId)}
      />,
    );
  if (gate === "loading" || state._tag === "loading")
    return frame(<KinWorkLoading label={KIN_BILL_SENDERS.loading} />);
  if (state._tag !== "ready")
    return frame(
      <KinLoadFailedRow
        title={KIN_BILL_SENDERS.loadFailed}
        cause={state._tag === "failed" ? state.cause : null}
        onRetry={refresh}
      />,
    );

  const total = state.value.rows.length;
  const searching = query.trim() !== "";
  const groups = kinBillSenderGroups(state.value.rows, { now, query });
  const shown = groups.reduce((sum, group) => sum + group.rows.length, 0);
  const act = async (action: KinBillSenderAction, address: string) => {
    setBusy(address);
    setProblem(null);
    setSaid(null);
    const outcome = await change(action, address);
    setBusy(null);
    refresh();
    if (!outcome.ok) return setProblem(outcome.problem || KIN_BILL_SENDERS.failed[action]);
    setSaid(messageOf(outcome.value));
  };

  const ask = (action: KinBillSenderAction, address: string) => {
    const question = kinBillSenderConfirm(action, address);
    Dialog.confirm({
      title: question.title,
      message: question.detail,
      confirmText: question.action,
      destructive: question.destructive,
      onConfirm: () => {
        void act(action, address);
      },
    });
  };

  const senderRow = (row: KinBillSenderRowView) => (
    <BillSenderMobileRow
      key={row.address}
      row={row}
      can={permissions.can}
      busy={busy !== null}
      onAct={(action) => ask(action, row.address)}
      onRead={() => setReadFrom(row.address)}
      moneyOn={moneyOn}
    />
  );

  return frame(
    <>
      {problem === null ? null : (
        <Notice message={problem} tone="danger" onDismiss={() => setProblem(null)} />
      )}
      {readFrom === null || !permissions.can("readSince") ? null : (
        <ReadSince
          target={props}
          address={readFrom}
          approved={state.value.rows.some(
            (row) => row.address === readFrom && row.state === "approved",
          )}
          moneyOn={moneyOn}
          onClose={() => setReadFrom(null)}
        />
      )}
      {said === null ? null : <Notice message={said} onDismiss={() => setSaid(null)} />}
      {moneyOn ? null : (
        <View className="px-4 py-3">
          <Text textRole="footnote" className="text-foreground-muted">
            {KIN_BILL_SENDERS.moneyOff}
          </Text>
        </View>
      )}
      {total < LIST.searchFrom && !searching ? null : (
        <View className="px-4 pt-3">
          <SearchField
            autoFocus={false}
            inputRef={searchRef}
            accessibilityLabel={LIST.search}
            clearAccessibilityLabel={gt`Clear search`}
            placeholder={LIST.search}
            value={query}
            onChangeText={setQuery}
          />
        </View>
      )}
      {total === 0 ? (
        <View className="px-4 py-3">
          <Text textRole="footnote" className="text-foreground-muted">
            {KIN_BILL_SENDERS.empty}
          </Text>
        </View>
      ) : (
        groups.map((group) => {
          const title = `${group.title} · ${group.rows.length}`;
          if (group.state === "waiting" || searching)
            return (
              <Fragment key={group.state}>
                <View className="px-4 pt-3">
                  <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                    {title}
                  </Text>
                </View>
                {group.rows.map(senderRow)}
              </Fragment>
            );
          const reading = group.state === "approved";
          const open = reading ? readingOpen : notReadingOpen;
          return (
            <Fragment key={group.state}>
              <RowPressable
                accessibilityRole="button"
                accessibilityState={{ expanded: open }}
                onPress={() => (reading ? setReadingOpen(!open) : setNotReadingOpen(!open))}
              >
                <ListRowLayout
                  label={title}
                  accessory={
                    <SymbolView
                      name={open ? "chevron.up" : "chevron.down"}
                      size={13}
                      tintColorClassName="accent-icon-muted"
                      type="monochrome"
                    />
                  }
                />
              </RowPressable>
              {open ? group.rows.map(senderRow) : null}
            </Fragment>
          );
        })
      )}
      {!searching ? null : (
        <View className="px-4 py-3">
          <Text textRole="footnote" className="text-foreground-muted">
            {shown === 0 ? LIST.noMatch(query.trim()) : LIST.matched(shown, total)}
          </Text>
        </View>
      )}
      {permissions.can("add") ? (
        <ListActionRow
          icon="plus"
          label={KIN_BILL_SENDERS.addTitle}
          disabled={busy !== null}
          onPress={() => navigation.navigate("KinBillSenderAdd", { environmentId, orgId })}
        />
      ) : null}
    </>,
    total,
  );
}

function BillSenderMobileRow(props: {
  readonly row: KinBillSenderRowView;
  readonly can: ReturnType<typeof kinBillSenderPermissions>["can"];
  readonly busy: boolean;
  readonly onAct: (action: KinBillSenderAction) => void;
  readonly onRead: () => void;
  readonly moneyOn: boolean;
}) {
  const { row } = props;
  // One line under the address: what it waits on, else when it was last seen.
  const line = row.askedLine ?? row.seenLine ?? row.decidedLine;
  const actions = row.actions.filter(props.can);
  return (
    <View className="gap-1.5 px-4 py-3">
      <KinSenderAddress address={row.address} segments={row.addressSegments} />
      {line === null ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {line}
        </Text>
      )}
      {actions.length === 0 ? null : (
        <View className="flex-row flex-wrap gap-2 pt-1">
          {actions.map((action) => (
            <Button
              key={action}
              tone={action === "approve" ? "primary" : "outline"}
              size="compact"
              label={KIN_BILL_SENDERS.action[action]}
              accessibilityLabel={`${KIN_BILL_SENDERS.action[action]}: ${row.address}`}
              disabled={props.busy}
              onPress={() => props.onAct(action)}
            />
          ))}
        </View>
      )}
      {row.state === "approved" && props.can("readSince") ? (
        <View className="flex-row">
          <Button
            tone="outline"
            size="compact"
            label={KIN_BILL_SENDERS.readSince.open}
            accessibilityLabel={`${KIN_BILL_SENDERS.readSince.open} ${row.address}`}
            {...(props.moneyOn ? {} : { accessibilityHint: KIN_BILL_SENDERS.moneyOff })}
            disabled={!props.moneyOn || props.busy}
            onPress={props.onRead}
          />
        </View>
      ) : null}
    </View>
  );
}

/** Keep the day, progress and host answer outside the search results and groups. */
function ReadSince(props: {
  readonly onClose: () => void;
  readonly target: KinWorkTarget;
  readonly address: string;
  readonly approved: boolean;
  readonly moneyOn: boolean;
}) {
  const gt = useGT();
  const { environmentId, orgId } = props.target;
  const command = useAtomCommand(kinClient.billSendersReadSince, { reportFailure: false });
  const [opened] = useState(() => kinNow());
  const [since, setSince] = useState(() => kinBillSenderSinceDefault(opened));
  const [reading, setReading] = useState(false);
  const [result, setResult] = useState<{ line: string; problem: boolean } | null>(null);

  const read = async () => {
    if (reading || !props.approved || !props.moneyOn) return;
    setReading(true);
    const outcome = await kinListSend({
      online: () => kinHostConnected(environmentId),
      send: () => command({ environmentId, input: { orgId, address: props.address, since } }),
    });
    setReading(false);
    setResult(
      outcome.ok
        ? { line: kinBillSenderReadResult(outcome.value).line, problem: false }
        : { line: outcome.problem || KIN_BILL_SENDERS.readSince.failed, problem: true },
    );
  };

  return (
    <Sheet
      title={KIN_BILL_SENDERS.readSince.submit}
      dismissDisabled={reading}
      onClose={props.onClose}
    >
      <SheetScrollView contentContainerClassName="gap-3 px-4 pt-2">
        <Text textRole="body" className="text-foreground">
          {props.address}
        </Text>
        <ListSection
          footer={
            !props.approved
              ? gt`This sender is no longer approved.`
              : props.moneyOn
                ? KIN_BILL_SENDERS.readSince.detail
                : KIN_BILL_SENDERS.moneyOff
          }
        >
          <KinDayField
            label={KIN_BILL_SENDERS.readSince.day}
            day={since}
            zone={null}
            now={opened}
            none={null}
            choices={kinBillSenderSinceChoices(opened)}
            latest={kinBillSenderToday(opened)}
            disabled={reading}
            onPick={(day) => setSince(day ?? since)}
          />
          <ListActionRow
            tone="accent"
            label={reading ? KIN_BILL_SENDERS.readSince.working : KIN_BILL_SENDERS.readSince.submit}
            loading={reading}
            disabled={reading || !props.moneyOn || !props.approved}
            onPress={() => void read()}
          />
        </ListSection>
        {reading ? (
          <Text textRole="footnote" accessibilityLiveRegion="polite" className="text-foreground">
            {KIN_BILL_SENDERS.readSince.reading}
          </Text>
        ) : null}
        {result === null || reading ? null : (
          <Text
            textRole="footnote"
            accessibilityLiveRegion="polite"
            className={result.problem ? "text-danger-foreground" : "text-foreground"}
          >
            {result.line}
          </Text>
        )}
      </SheetScrollView>
    </Sheet>
  );
}

/** Full sheet to add a billing sender on the phone. */
export function KinBillSenderAddScreen({ route }: StaticScreenProps<KinBillSenderAddParams>) {
  const navigation = useNavigation();
  const target = targetOf(route.params);
  if (target === null) {
    return (
      <KinWorkFrame title={KIN_BILL_SENDERS.addTitle} form onClose={() => navigation.goBack()}>
        {NO_LINK}
      </KinWorkFrame>
    );
  }
  return <AddPermitted {...target} />;
}

function AddPermitted(props: KinWorkTarget) {
  const navigation = useNavigation();
  const gate = useKinGate(
    kinClient.billSendersAdd.permissionStateAtom(props.environmentId),
    props.environmentId,
  );
  if (gate !== null) {
    return (
      <KinWorkFrame title={KIN_BILL_SENDERS.addTitle} form onClose={() => navigation.goBack()}>
        <KinGateView
          gate={gate}
          refused={KIN_COMPANY.onlyOwner}
          label={KIN_BILL_SENDERS.addTitle}
        />
      </KinWorkFrame>
    );
  }
  return <AddForm {...props} />;
}

function AddForm(props: KinWorkTarget) {
  const { environmentId, orgId } = props;
  const navigation = useNavigation();
  const { change } = useKinBillSenders(props, false);
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const dirty = draft.trim() !== "";
  const leave = useKinAskBeforeDiscard(dirty && !saving);

  const send = async (address: string) => {
    setSaving(true);
    const outcome = await change("add", address);
    setSaving(false);
    appAtomRegistry.refresh(kinClient.billSenders({ environmentId, input: { orgId } }));
    if (!outcome.ok) return setProblem(outcome.problem || KIN_BILL_SENDERS.addFailed);
    const said = messageOf(outcome.value);
    leave();
    navigation.goBack();
    if (said !== null) Dialog.alert(KIN_BILL_SENDERS.addedTitle, said);
  };

  const submit = () => {
    if (saving) return;
    const checked = kinBillSenderAddInput(orgId, draft);
    if (!checked.ok) return setProblem(checked.problem);
    setProblem(null);
    const question = kinBillSenderConfirm("add", checked.input.address);
    Dialog.confirm({
      title: question.title,
      message: question.detail,
      confirmText: question.action,
      onConfirm: () => {
        void send(checked.input.address);
      },
    });
  };

  return (
    <KinWorkFrame
      title={KIN_BILL_SENDERS.addTitle}
      form
      guardBack={dirty && !saving}
      showTop={problem}
      onClose={() => navigation.goBack()}
      confirm={{
        label: KIN_BILL_SENDERS.addSubmit,
        onPress: submit,
        loading: saving,
        disabled: saving,
      }}
    >
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {KIN_BILL_SENDERS.addDescription}
      </Text>
      {problem === null ? null : (
        <Notice message={problem} tone="danger" onDismiss={() => setProblem(null)} />
      )}
      <ListSection>
        <KinWorkTextField
          label={KIN_BILL_SENDERS.addressLabel}
          value={draft}
          placeholder={KIN_BILL_SENDERS.addressPlaceholder}
          keyboard="email"
          disabled={saving}
          onChangeText={(value) => {
            setDraft(value);
            setProblem(null);
          }}
        />
      </ListSection>
    </KinWorkFrame>
  );
}
