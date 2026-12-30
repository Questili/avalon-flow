import { useAtomValue } from "@effect/atom-react";
import { useMessages } from "gt-react-native";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { avalonRuleMailboxes } from "@t3tools/client-runtime/avalon/avalonConnections";
import {
  AVALON_MAIL_RULE_DRAFT as DRAFT,
  avalonMailRuleNewOffered,
  type AvalonMailRuleMailbox,
} from "@t3tools/client-runtime/avalon/avalonMailRuleDraft";
import { AVALON_FORM_DISCARD } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import {
  AVALON_MAIL_RULES as COPY,
  avalonMailRuleActions,
  avalonMailRuleRowNote,
  avalonMailRuleRowView,
  avalonMailRuleSwitch,
  avalonMailRulesShown,
  type AvalonMailRuleLead,
  avalonMailRuleList,
  avalonMailRuleListsAfterTurnOn,
  avalonMailRuleMailboxName,
  AVALON_MAIL_RULE_LIST as LIST,
} from "@t3tools/client-runtime/avalon/avalonMailRules";
import type { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonMailRule } from "@t3tools/contracts/avalonMailRules";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { View } from "react-native";

import { AppBar } from "../../../components/ui/AppBar";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ErrorBanner } from "../../../components/ui/ErrorBanner";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { RefreshControl } from "../../../components/ui/RefreshControl";
import { RowPressable } from "../../../components/ui/RowPressable";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { ThemedSwitch } from "../../../components/ui/ThemedSwitch";
import { AvalonScrollView } from "../components/AvalonScrollView";
import { useAvalonListPull } from "../components/useAvalonListPull";
import { useNowMinuteMs } from "../../../lib/clock";
import { appAtomRegistry } from "../../../state/atom-registry";
import { SettingsRow } from "../../settings/components/SettingsRow";
import { SettingsSection } from "../../settings/components/SettingsSection";
import {
  AvalonWorkLoading,
  AvalonWorkTextField,
  useAvalonAskBeforeDiscard,
} from "../components/AvalonWorkPieces";
import { avalonClient, retryAvalonAccess } from "../state/avalonClient";
import { useAvalonHostAt } from "../state/useAvalonHost";
import { avalonFeedViewer } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { avalonPhoneBreakable } from "./avalonMailRuleText";
import {
  decodeConnectionsTarget,
  AvalonConnectionsMissing,
  type AvalonConnectionsParams,
  type AvalonConnectionsTarget,
} from "./avalonConnectionTarget";
import {
  useAvalonMailRules,
  useMailRulePermissions,
  useMailRuleRequest,
  useMailRuleSends,
  useMailRuleSettle,
} from "./useAvalonMailRules";

type Target = AvalonConnectionsTarget;
const breakable = avalonPhoneBreakable;

function RuleRows(props: {
  readonly target: Target;
  readonly rules: ReadonlyArray<AvalonMailRule>;
  readonly leads: ReadonlyArray<AvalonMailRuleLead>;
  readonly removed?: boolean;
  /** Every mailbox's rules in one list say whose each is. */
  readonly mailboxName?: (connectionId: string) => string;
  /** False while the host switches limits off. */
  readonly limitsOn?: boolean;
}) {
  const now = useNowMinuteMs();
  const host = useAvalonHostAt(props.target.environmentId);
  // An owner reads everyone's rules: one someone else set says whose it is.
  const viewer = avalonFeedViewer(
    host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs : null,
    props.target.orgId,
  ).personId;
  return (
    <>
      {props.rules.map((rule) => (
        <RuleRow key={rule.ruleId} {...props} rule={rule} now={now} viewer={viewer} />
      ))}
    </>
  );
}

/** One rule: a tap opens it, and its switch turns it on or off from here. */
function RuleRow(
  props: Omit<React.ComponentProps<typeof RuleRows>, "rules"> & {
    readonly rule: AvalonMailRule;
    readonly now: number;
    readonly viewer: AvalonPersonId | null;
  },
) {
  const { rule, target, leads } = props;
  const m = useMessages();
  const navigation = useNavigation();
  const { can } = useMailRulePermissions(target.environmentId);
  const sends = useMailRuleSends(target);
  // Its page reads the mailbox's own list, so both lists are read again.
  const { busy, problem, settle } = useMailRuleSettle(() => {
    for (const input of avalonMailRuleListsAfterTurnOn(rule))
      appAtomRegistry.refresh(
        avalonClient.mailRules({ environmentId: target.environmentId, input }),
      );
  });
  const row = avalonMailRuleRowView(rule, {
    leads,
    now: props.now,
    limitsOn: props.limitsOn,
    resolve: m,
    viewer: props.viewer,
  });
  const actions = avalonMailRuleActions(rule, can, props.limitsOn);
  const flip = avalonMailRuleSwitch(actions);
  const open = () =>
    navigation.navigate("AvalonMailRule", {
      environmentId: target.environmentId,
      orgId: target.orgId,
      connectionId: rule.connectionId,
      ruleId: rule.ruleId,
      ...(props.removed === true ? { removed: true } : {}),
    });
  const turn = (on: boolean) => {
    if (!on) return void settle(rule.ruleId, COPY.pauseFailed, () => sends.pause(rule.ruleId));
    // Its agent is gone: the rule's page asks which one runs it now.
    if (row.state.needsLead) return open();
    void settle(rule.ruleId, COPY.resumeFailed, () => sends.resume(rule, rule.agentId));
  };
  const note = avalonMailRuleRowNote(rule, row.state, actions);
  // What it does. Its counts, maker and history are on its page.
  const does =
    props.mailboxName === undefined
      ? row.does
      : `${props.mailboxName(rule.connectionId)} · ${row.does}`;
  const content = {
    label: breakable(row.title),
    description: note === null ? does : `${does}\n${note}`,
    ...(row.state.tone === "ok" || (flip !== null && row.state.tone === "quiet")
      ? {}
      : { detail: row.state.label }),
  };
  if (flip === null) return <ListRow {...content} onPress={open} />;
  return (
    <View className="bg-grouped-card">
      <View className="flex-row items-center pr-4">
        <RowPressable
          accessibilityRole="button"
          accessibilityLabel={[row.title, content.description, content.detail]
            .filter(Boolean)
            .join(", ")}
          onPress={open}
          className="min-w-0 flex-1"
        >
          <ListRowLayout {...content} />
        </RowPressable>
        <ThemedSwitch
          accessibilityLabel={row.title}
          disabled={busy !== null}
          style={{ alignSelf: "center" }}
          onValueChange={turn}
          value={flip.on}
        />
      </View>
      {problem === null ? null : (
        <View accessibilityLiveRegion="polite" className="px-4 pb-3">
          <Text textRole="footnote" className="text-danger-foreground">
            {problem}
          </Text>
        </View>
      )}
    </View>
  );
}

/** A company mailbox's Rules on its Connection screen; absent for a teammate or an older host. */
export function AvalonMailRulesSection(
  props: Target & {
    readonly connectionId: string;
    /** This mailbox while it is on; none while the host takes no rule on it. */
    readonly mailboxes: ReadonlyArray<AvalonMailRuleMailbox>;
    /** Why it takes no new rule now, and what to do. */
    readonly mailboxOff: string | null;
  },
) {
  const m = useMessages();
  const navigation = useNavigation();
  const { block, can, reload, leads } = useAvalonMailRules(props, props.connectionId);
  // Removed rules are read only while their group is open, never on every screen load.
  const [showRemoved, setShowRemoved] = useState(false);
  const removed = useAvalonMailRules(props, props.connectionId, {
    removed: true,
    wanted: showRemoved,
  });
  if (block._tag === "absent") return null;
  const listed = block._tag === "ready" || block._tag === "empty";
  const offered = can.create && avalonMailRuleNewOffered(props);
  return (
    <>
      <ListSection
        title={COPY.title}
        {...(block._tag === "empty"
          ? { footer: offered ? m(DRAFT.empty) : can.create ? m(DRAFT.emptyNoMailbox) : COPY.empty }
          : {})}
      >
        {block._tag === "loading" ? (
          <AvalonWorkLoading label={COPY.loading} />
        ) : block._tag === "failed" ? (
          <ListActionRow label={block.text} tone="danger" onPress={reload} />
        ) : block._tag === "empty" ? (
          <View className="bg-grouped-card">
            <ListRowLayout label={COPY.emptyTitle} />
          </View>
        ) : (
          <RuleRows target={props} rules={block.rules} leads={leads} limitsOn={block.limitsOn} />
        )}
        {listed && offered ? (
          <ListActionRow
            tone="accent"
            icon="plus"
            label={m(DRAFT.newRule)}
            onPress={() =>
              navigation.navigate("AvalonMailRuleForm", {
                environmentId: props.environmentId,
                orgId: props.orgId,
                connectionId: props.connectionId,
              })
            }
          />
        ) : null}
        {listed ? (
          <ListActionRow
            label={showRemoved ? COPY.removedHide : COPY.removedShow}
            onPress={() => setShowRemoved((shown) => !shown)}
          />
        ) : null}
      </ListSection>
      {listed && can.create ? (
        <MailRuleRequest
          target={props}
          mailboxes={props.mailboxes}
          off={props.mailboxOff}
          leads={leads}
        />
      ) : null}
      {listed && showRemoved ? (
        <ListSection title={COPY.removedTitle}>
          {removed.block._tag === "loading" ? (
            <AvalonWorkLoading label={COPY.removedLoading} />
          ) : removed.block._tag === "ready" ? (
            <RuleRows target={props} rules={removed.block.rules} leads={leads} removed />
          ) : removed.block._tag === "empty" ? (
            <View className="bg-grouped-card">
              <ListRowLayout label={COPY.removedEmpty} />
            </View>
          ) : (
            <ListActionRow label={COPY.removedFailed} tone="danger" onPress={removed.reload} />
          )}
        </ListSection>
      ) : null}
    </>
  );
}

/** Settings → Mail rules: for the owner level, and a teammate's own rules once they hold a company mailbox. */
export function AvalonMailRulesSettingsRow(props: Target & { readonly sectionTitle?: string }) {
  const navigation = useNavigation();
  const { block, can } = useAvalonMailRules(props, undefined);
  if (!avalonMailRulesShown(block, can)) return null;
  const row = (
    <SettingsRow
      labelWholeWords
      icon="envelope.badge"
      label={COPY.allTitle}
      onPress={() => navigation.navigate("AvalonMailRules", props)}
    />
  );
  return props.sectionTitle === undefined ? (
    row
  ) : (
    <SettingsSection title={props.sectionTitle}>{row}</SettingsSection>
  );
}

/** Every company mailbox's rules, one section per mailbox, from Settings on the phone. */
export function AvalonMailRulesScreen({ route }: StaticScreenProps<AvalonConnectionsParams>) {
  const target = decodeConnectionsTarget(route.params);
  return target === null ? (
    <AvalonConnectionsMissing title={COPY.allTitle} />
  ) : (
    <AllRules target={target} />
  );
}

function AllRules(props: { readonly target: Target }) {
  const m = useMessages();
  const navigation = useNavigation();
  const { target } = props;
  const { block, can, reload, leads, waiting } = useAvalonMailRules(target, undefined);
  const pull = useAvalonListPull(waiting, reload);
  const connections = Option.getOrNull(
    AsyncResult.value(
      useAtomValue(
        avalonClient.connections({
          environmentId: target.environmentId,
          input: { orgId: target.orgId },
        }),
      ),
    ),
  );
  // A teammate lists no connections: their rules carry the host's name for each mailbox.
  const mailboxName = (connectionId: string) =>
    avalonMailRuleMailboxName(
      connectionId,
      connections?.connections ?? [],
      block._tag === "ready" ? block.rules : [],
    );
  const [query, setQuery] = useState("");
  const total = block._tag === "ready" ? block.rules.length : 0;
  const limitsOn = block._tag !== "ready" || block.limitsOn;
  const list =
    block._tag === "ready" ? avalonMailRuleList(block.rules, { query, leads, mailboxName }) : null;
  const searching = query.trim() !== "";
  const searchable = block._tag === "ready" && (total >= LIST.searchFrom || searching);
  const ruleMailboxes = connections === null ? [] : avalonRuleMailboxes(connections.connections);
  const canDraft =
    can.create && connections !== null && (block._tag === "empty" || block._tag === "ready");
  const group = (title: string, rules: ReadonlyArray<AvalonMailRule>) =>
    rules.length === 0 ? null : (
      <ListSection title={`${title} · ${rules.length}`}>
        <RuleRows
          target={target}
          rules={rules}
          leads={leads}
          mailboxName={mailboxName}
          limitsOn={limitsOn}
        />
      </ListSection>
    );
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={COPY.allTitle}
        onBack={() => navigation.goBack()}
        {...(canDraft && ruleMailboxes.length > 0
          ? {
              actions: [
                {
                  accessibilityLabel: m(DRAFT.newRule),
                  icon: "plus",
                  primary: true,
                  onPress: () =>
                    navigation.navigate("AvalonMailRuleForm", {
                      environmentId: target.environmentId,
                      orgId: target.orgId,
                    }),
                },
              ],
            }
          : {})}
        {...(searchable
          ? {
              search: {
                placement: "top",
                compactToolbar: false,
                value: query,
                onChangeText: setQuery,
                placeholder: LIST.search,
                closeAccessibilityLabel: "Close search",
                clearAccessibilityLabel: "Clear search",
              },
            }
          : {})}
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
          refreshControl={
            can.ready && block._tag !== "absent" ? <RefreshControl {...pull} /> : undefined
          }
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          {block._tag === "absent" ? (
            <ListSection>
              <View className="bg-grouped-card">
                <ListRowLayout label={COPY.notHere} />
              </View>
            </ListSection>
          ) : block._tag === "loading" ? (
            <AvalonWorkLoading label={COPY.loading} />
          ) : block._tag === "failed" ? (
            <ListSection>
              <ListActionRow
                label={block.text}
                tone="danger"
                onPress={() => {
                  retryAvalonAccess(target.environmentId);
                  reload();
                }}
              />
            </ListSection>
          ) : block._tag === "empty" || list === null ? (
            <EmptyState
              variant="plain"
              title={COPY.emptyTitle}
              detail={canDraft && ruleMailboxes.length > 0 ? m(DRAFT.empty) : COPY.empty}
            />
          ) : (
            <>
              {group(LIST.waiting, list.waiting)}
              {group(LIST.rules, list.rules)}
              <Text textRole="footnote" className="px-4 text-foreground-muted">
                {searching
                  ? list.shown === 0
                    ? LIST.noMatch(query.trim())
                    : LIST.matched(list.shown, total)
                  : LIST.end(total)}
              </Text>
            </>
          )}
          {canDraft ? (
            <MailRuleRequest target={target} mailboxes={ruleMailboxes} leads={leads} />
          ) : null}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

type MailRuleRequestProps = {
  readonly target: Target;
  readonly mailboxes: ReadonlyArray<AvalonMailRuleMailbox>;
  /** Said in place of the request while the one mailbox meant is off. */
  readonly off?: string | null;
  readonly leads: ReadonlyArray<AvalonMailRuleLead>;
};

function MailRuleRequest(props: MailRuleRequestProps) {
  const m = useMessages();
  const [opened, setOpened] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  if (opened)
    return (
      <MailRuleRequestEditor
        {...props}
        onClose={(message) => {
          setOpened(false);
          setSent(message);
        }}
      />
    );
  return props.mailboxes.length === 0 ? (
    <Text textRole="footnote" className="px-2 text-foreground-muted">
      {props.off ?? m(DRAFT.connect)}
    </Text>
  ) : (
    <ListSection {...(sent === null ? {} : { footer: sent })}>
      <ListActionRow tone="accent" label={m(DRAFT.request)} onPress={() => setOpened(true)} />
    </ListSection>
  );
}

function MailRuleRequestEditor(
  props: MailRuleRequestProps & { readonly onClose: (message: string | null) => void },
) {
  const m = useMessages();
  const request = useMailRuleRequest(props.target, props.mailboxes, props.leads, m);
  const typed = request.text.trim() !== "";
  useAvalonAskBeforeDiscard(typed);
  const cancel = () => {
    if (!typed) return props.onClose(null);
    Dialog.alert(
      AVALON_FORM_DISCARD.title,
      undefined,
      [
        { text: AVALON_FORM_DISCARD.keep, style: "cancel" },
        {
          text: AVALON_FORM_DISCARD.discard,
          style: "destructive",
          onPress: () => props.onClose(null),
        },
      ],
      { cancelable: true },
    );
  };
  return (
    <>
      {request.choices.map((choice) => (
        <ListSection title={choice.label} key={choice.label}>
          {choice.options.map((option) => (
            <ListChoiceRow
              key={option.value}
              label={option.label}
              selected={choice.value === option.value}
              disabled={request.busy}
              onPress={() => choice.choose(option.value)}
            />
          ))}
        </ListSection>
      ))}
      <ListSection title={m(DRAFT.request)} footer={m(DRAFT.requestHelp)}>
        <View className="p-3">
          <AvalonWorkTextField
            label={m(DRAFT.requestText)}
            value={request.text}
            multiline
            disabled={request.busy}
            placeholder={m(DRAFT.requestExample)}
            onChangeText={request.setText}
          />
          {request.problem ? <ErrorBanner message={request.problem} /> : null}
          {request.notReady ? (
            <Text textRole="footnote" className="text-foreground-muted">
              {request.notReady}
            </Text>
          ) : null}
        </View>
        <ListActionRow
          tone="accent"
          label={m(DRAFT.sendRequest)}
          disabled={request.busy || request.notReady !== null}
          loading={request.busy}
          onPress={() =>
            void request.submit().then((sent) => {
              if (sent !== null) props.onClose(sent);
            })
          }
        />
        <ListActionRow disabled={request.busy} label={m(DRAFT.cancel)} onPress={cancel} />
      </ListSection>
    </>
  );
}
