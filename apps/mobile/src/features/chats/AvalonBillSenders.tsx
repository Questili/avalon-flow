import { useGT, useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AVALON_OFFLINE_PAGE } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_BILL_SENDERS,
  AVALON_BILL_SENDER_LIST as LIST,
  avalonBillSenderAddInput,
  avalonBillSenderConfirm,
  avalonBillSenderGroups,
  avalonBillSenderPermissions,
  avalonBillSenderReadResult,
  avalonBillSenderSinceChoices,
  avalonBillSenderSinceDefault,
  avalonBillSenderToday,
  type AvalonBillSenderAction,
  type AvalonBillSenderRowView,
} from "@t3tools/client-runtime/avalon/avalonBillSenders";
import { AVALON_COMPANY } from "@t3tools/client-runtime/avalon/avalonCompanyProfile";
import { avalonListSend } from "@t3tools/client-runtime/avalon/avalonLists";
import { avalonNow } from "@t3tools/client-runtime/avalon/avalonNow";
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
import { AvalonDayField } from "./components/AvalonDayField";
import { AvalonLoadFailedRow } from "./components/AvalonLoadFailed";
import { AvalonSenderAddress } from "./components/AvalonSenderAddress";
import {
  AvalonGateView,
  AvalonWorkFrame,
  AvalonWorkLoading,
  AvalonWorkTextField,
  useAvalonAskBeforeDiscard,
} from "./components/AvalonWorkPieces";
import { NO_LINK, targetOf } from "./AvalonWorkFormScreens";
import { avalonClient, retryAvalonAccess } from "./state/avalonClient";
import { avalonHostConnected, useAvalonGate } from "./state/useAvalonHost";
import { useAvalonBillSenders } from "./state/useAvalonMoney";
import { useAvalonSectionOn } from "./state/useAvalonShell";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

export type AvalonBillSenderAddParams = {
  readonly environmentId: string;
  readonly orgId: string;
};

/** What the host said back on an add that reversed a decline, if anything. */
const messageOf = (value: unknown) =>
  typeof value === "object" && value !== null && "message" in value ? String(value.message) : null;

/** Settings → Company details → Billing senders on the phone, for the owner and co-owners only. */
export function AvalonBillSendersSection(props: AvalonWorkTarget) {
  const m = useMessages();
  const gt = useGT();
  const { environmentId, orgId } = props;
  const navigation = useNavigation();
  const listPermission = useAtomValue(
    avalonClient.billSendersList.permissionStateAtom(environmentId),
  );
  const canApprove = useAtomValue(avalonClient.billSendersApprove.permissionAtom(environmentId));
  const canDecline = useAtomValue(avalonClient.billSendersDecline.permissionAtom(environmentId));
  const canRemove = useAtomValue(avalonClient.billSendersRemove.permissionAtom(environmentId));
  const canAdd = useAtomValue(avalonClient.billSendersAdd.permissionAtom(environmentId));
  const canReadSince = useAtomValue(
    avalonClient.billSendersReadSince.permissionAtom(environmentId),
  );
  const permissions = avalonBillSenderPermissions({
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
  const gate = useAvalonGate(
    avalonClient.billSendersList.permissionStateAtom(environmentId),
    environmentId,
  );
  const { state, refresh, change } = useAvalonBillSenders(props, gate === null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [now] = useState(() => avalonNow().getTime());
  const [readFrom, setReadFrom] = useState<string | null>(null);
  const [readingOpen, setReadingOpen] = useState(false);
  const moneyOn = useAvalonSectionOn(environmentId, "money");
  const [query, setQuery] = useState("");
  const [notReadingOpen, setNotReadingOpen] = useState(false);
  const searchRef = useRef<TextInputInstance | null>(null);

  if (!permissions.visible || state._tag === "refused") return null;

  const frame = (children: ReactNode, count?: number) => (
    <ListSection
      title={count ? AVALON_BILL_SENDERS.titleCount(count) : AVALON_BILL_SENDERS.title}
      {...(count === undefined ? { footer: AVALON_BILL_SENDERS.description } : {})}
    >
      {children}
    </ListSection>
  );

  if (gate === "offline") return frame(<ListRowLayout label={m(AVALON_OFFLINE_PAGE.detail)} />);
  if (gate === "failed")
    return frame(
      <AvalonLoadFailedRow
        title={AVALON_BILL_SENDERS.loadFailed}
        cause={null}
        onRetry={() => retryAvalonAccess(environmentId)}
      />,
    );
  if (gate === "loading" || state._tag === "loading")
    return frame(<AvalonWorkLoading label={AVALON_BILL_SENDERS.loading} />);
  if (state._tag !== "ready")
    return frame(
      <AvalonLoadFailedRow
        title={AVALON_BILL_SENDERS.loadFailed}
        cause={state._tag === "failed" ? state.cause : null}
        onRetry={refresh}
      />,
    );

  const total = state.value.rows.length;
  const searching = query.trim() !== "";
  const groups = avalonBillSenderGroups(state.value.rows, { now, query });
  const shown = groups.reduce((sum, group) => sum + group.rows.length, 0);
  const act = async (action: AvalonBillSenderAction, address: string) => {
    setBusy(address);
    setProblem(null);
    setSaid(null);
    const outcome = await change(action, address);
    setBusy(null);
    refresh();
    if (!outcome.ok) return setProblem(outcome.problem || AVALON_BILL_SENDERS.failed[action]);
    setSaid(messageOf(outcome.value));
  };

  const ask = (action: AvalonBillSenderAction, address: string) => {
    const question = avalonBillSenderConfirm(action, address);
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

  const senderRow = (row: AvalonBillSenderRowView) => (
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
            {AVALON_BILL_SENDERS.moneyOff}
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
            {AVALON_BILL_SENDERS.empty}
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
          label={AVALON_BILL_SENDERS.addTitle}
          disabled={busy !== null}
          onPress={() => navigation.navigate("AvalonBillSenderAdd", { environmentId, orgId })}
        />
      ) : null}
    </>,
    total,
  );
}

function BillSenderMobileRow(props: {
  readonly row: AvalonBillSenderRowView;
  readonly can: ReturnType<typeof avalonBillSenderPermissions>["can"];
  readonly busy: boolean;
  readonly onAct: (action: AvalonBillSenderAction) => void;
  readonly onRead: () => void;
  readonly moneyOn: boolean;
}) {
  const { row } = props;
  // One line under the address: what it waits on, else when it was last seen.
  const line = row.askedLine ?? row.seenLine ?? row.decidedLine;
  const actions = row.actions.filter(props.can);
  return (
    <View className="gap-1.5 px-4 py-3">
      <AvalonSenderAddress address={row.address} segments={row.addressSegments} />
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
              label={AVALON_BILL_SENDERS.action[action]}
              accessibilityLabel={`${AVALON_BILL_SENDERS.action[action]}: ${row.address}`}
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
            label={AVALON_BILL_SENDERS.readSince.open}
            accessibilityLabel={`${AVALON_BILL_SENDERS.readSince.open} ${row.address}`}
            {...(props.moneyOn ? {} : { accessibilityHint: AVALON_BILL_SENDERS.moneyOff })}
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
  readonly target: AvalonWorkTarget;
  readonly address: string;
  readonly approved: boolean;
  readonly moneyOn: boolean;
}) {
  const gt = useGT();
  const { environmentId, orgId } = props.target;
  const command = useAtomCommand(avalonClient.billSendersReadSince, { reportFailure: false });
  const [opened] = useState(() => avalonNow());
  const [since, setSince] = useState(() => avalonBillSenderSinceDefault(opened));
  const [reading, setReading] = useState(false);
  const [result, setResult] = useState<{ line: string; problem: boolean } | null>(null);

  const read = async () => {
    if (reading || !props.approved || !props.moneyOn) return;
    setReading(true);
    const outcome = await avalonListSend({
      online: () => avalonHostConnected(environmentId),
      send: () => command({ environmentId, input: { orgId, address: props.address, since } }),
    });
    setReading(false);
    setResult(
      outcome.ok
        ? { line: avalonBillSenderReadResult(outcome.value).line, problem: false }
        : { line: outcome.problem || AVALON_BILL_SENDERS.readSince.failed, problem: true },
    );
  };

  return (
    <Sheet
      title={AVALON_BILL_SENDERS.readSince.submit}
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
                ? AVALON_BILL_SENDERS.readSince.detail
                : AVALON_BILL_SENDERS.moneyOff
          }
        >
          <AvalonDayField
            label={AVALON_BILL_SENDERS.readSince.day}
            day={since}
            zone={null}
            now={opened}
            none={null}
            choices={avalonBillSenderSinceChoices(opened)}
            latest={avalonBillSenderToday(opened)}
            disabled={reading}
            onPick={(day) => setSince(day ?? since)}
          />
          <ListActionRow
            tone="accent"
            label={
              reading ? AVALON_BILL_SENDERS.readSince.working : AVALON_BILL_SENDERS.readSince.submit
            }
            loading={reading}
            disabled={reading || !props.moneyOn || !props.approved}
            onPress={() => void read()}
          />
        </ListSection>
        {reading ? (
          <Text textRole="footnote" accessibilityLiveRegion="polite" className="text-foreground">
            {AVALON_BILL_SENDERS.readSince.reading}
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
export function AvalonBillSenderAddScreen({ route }: StaticScreenProps<AvalonBillSenderAddParams>) {
  const navigation = useNavigation();
  const target = targetOf(route.params);
  if (target === null) {
    return (
      <AvalonWorkFrame
        title={AVALON_BILL_SENDERS.addTitle}
        form
        onClose={() => navigation.goBack()}
      >
        {NO_LINK}
      </AvalonWorkFrame>
    );
  }
  return <AddPermitted {...target} />;
}

function AddPermitted(props: AvalonWorkTarget) {
  const navigation = useNavigation();
  const gate = useAvalonGate(
    avalonClient.billSendersAdd.permissionStateAtom(props.environmentId),
    props.environmentId,
  );
  if (gate !== null) {
    return (
      <AvalonWorkFrame
        title={AVALON_BILL_SENDERS.addTitle}
        form
        onClose={() => navigation.goBack()}
      >
        <AvalonGateView
          gate={gate}
          refused={AVALON_COMPANY.onlyOwner}
          label={AVALON_BILL_SENDERS.addTitle}
        />
      </AvalonWorkFrame>
    );
  }
  return <AddForm {...props} />;
}

function AddForm(props: AvalonWorkTarget) {
  const { environmentId, orgId } = props;
  const navigation = useNavigation();
  const { change } = useAvalonBillSenders(props, false);
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const dirty = draft.trim() !== "";
  const leave = useAvalonAskBeforeDiscard(dirty && !saving);

  const send = async (address: string) => {
    setSaving(true);
    const outcome = await change("add", address);
    setSaving(false);
    appAtomRegistry.refresh(avalonClient.billSenders({ environmentId, input: { orgId } }));
    if (!outcome.ok) return setProblem(outcome.problem || AVALON_BILL_SENDERS.addFailed);
    const said = messageOf(outcome.value);
    leave();
    navigation.goBack();
    if (said !== null) Dialog.alert(AVALON_BILL_SENDERS.addedTitle, said);
  };

  const submit = () => {
    if (saving) return;
    const checked = avalonBillSenderAddInput(orgId, draft);
    if (!checked.ok) return setProblem(checked.problem);
    setProblem(null);
    const question = avalonBillSenderConfirm("add", checked.input.address);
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
    <AvalonWorkFrame
      title={AVALON_BILL_SENDERS.addTitle}
      form
      guardBack={dirty && !saving}
      showTop={problem}
      onClose={() => navigation.goBack()}
      confirm={{
        label: AVALON_BILL_SENDERS.addSubmit,
        onPress: submit,
        loading: saving,
        disabled: saving,
      }}
    >
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {AVALON_BILL_SENDERS.addDescription}
      </Text>
      {problem === null ? null : (
        <Notice message={problem} tone="danger" onDismiss={() => setProblem(null)} />
      )}
      <ListSection>
        <AvalonWorkTextField
          label={AVALON_BILL_SENDERS.addressLabel}
          value={draft}
          placeholder={AVALON_BILL_SENDERS.addressPlaceholder}
          keyboard="email"
          disabled={saving}
          onChangeText={(value) => {
            setDraft(value);
            setProblem(null);
          }}
        />
      </ListSection>
    </AvalonWorkFrame>
  );
}
