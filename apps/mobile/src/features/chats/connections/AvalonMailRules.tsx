import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { makeAvalonLimitsOffHooks } from "@t3tools/client-runtime/avalon/react/avalonLimitsOffHooks";
import { useMessages } from "gt-react-native";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { avalonRuleMailboxes } from "@t3tools/client-runtime/avalon/avalonConnections";
import {
  AVALON_MAIL_RULE_DRAFT as DRAFT,
  type AvalonMailRuleMailbox,
} from "@t3tools/client-runtime/avalon/avalonMailRuleDraft";
import { AVALON_FORM_DISCARD } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonListSend } from "@t3tools/client-runtime/avalon/avalonLists";
import {
  AVALON_MAIL_RULES as COPY,
  AVALON_MAIL_RULES_IDLE,
  AVALON_MAIL_RULE_HISTORY_IDLE,
  avalonMailRuleActions,
  avalonMailRuleHistoryRows,
  avalonMailRulePageView,
  avalonMailRulePreviewView,
  avalonMailRuleRowView,
  avalonMailRuleRunNowAnswer,
  avalonMailRuleSetLimitSend,
  avalonMailRulesRead,
  avalonMailRulesShown,
  type AvalonMailRuleLead,
  type AvalonMailRuleLineView,
  avalonMailRuleList,
  avalonMailRuleMailboxName,
  AVALON_MAIL_RULE_LIST as LIST,
} from "@t3tools/client-runtime/avalon/avalonMailRules";
import { makeAvalonMailRulesHooks } from "@t3tools/client-runtime/avalon/react/avalonMailRulesHooks";
import type {
  EnvironmentId,
  AvalonAgentId,
  AvalonConnectionId,
  AvalonMailRule,
  AvalonOrgId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useState, type ReactNode } from "react";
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
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { AvalonScrollView } from "../components/AvalonScrollView";
import { useAvalonListPull } from "../components/useAvalonListPull";
import { useNowMinuteMs } from "../../../lib/clock";
import { useAtomCommand } from "../../../state/use-atom-command";
import { SettingsRow } from "../../settings/components/SettingsRow";
import { SettingsSection } from "../../settings/components/SettingsSection";
import {
  AvalonFoldSection,
  AvalonWorkLoading,
  AvalonWorkTextField,
  useAvalonAskBeforeDiscard,
} from "../components/AvalonWorkPieces";
import { avalonClient, retryAvalonAccess } from "../state/avalonClient";
import { avalonHookApp } from "../state/avalonHookApp";
import { avalonHostConnected, useAvalonHostAt } from "../state/useAvalonHost";
import { avalonFeedViewer } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { avalonPhoneBreakable } from "./avalonMailRuleText";
import {
  decodeConnectionId,
  decodeConnectionsTarget,
  AvalonConnectionsMissing,
  type AvalonConnectionsParams,
} from "./avalonConnectionTarget";

const { useAvalonLimitsOffLines } = makeAvalonLimitsOffHooks(avalonHookApp);

type Target = { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId };
export type AvalonMailRuleParams = AvalonConnectionsParams & {
  readonly connectionId: string;
  readonly ruleId: string;
  /** Opened from a mailbox's Removed group: read from the removed list, and read-only. */
  readonly removed?: boolean;
};

const HISTORY_FIRST = 20;
const {
  useMailRuleRequest,
  useMailRulePermissions,
  useMailRuleLeads,
  useMailRuleSends,
  useMailRuleSettle,
} = makeAvalonMailRulesHooks(avalonHookApp);

const breakable = avalonPhoneBreakable;

/**
 * One company's rules, or one mailbox's, with the block's state. `removed` reads the ones removed
 * in the last 30 days instead, and only while `wanted`.
 */
function useMailRules(
  target: Target,
  connectionId: string | undefined,
  options: { readonly removed?: boolean; readonly wanted?: boolean } = {},
) {
  const { list, can } = useMailRulePermissions(target.environmentId);
  const removed = options.removed === true ? { removed: true as const } : {};
  const listAtom = avalonClient.mailRules({
    environmentId: target.environmentId,
    input:
      connectionId === undefined
        ? { orgId: target.orgId, ...removed }
        : { orgId: target.orgId, connectionId, ...removed },
  });
  const result = useAtomValue(
    can.ready && options.wanted !== false ? listAtom : AVALON_MAIL_RULES_IDLE,
  );
  const reload = useAtomRefresh(listAtom);
  const leads = useMailRuleLeads(target, can.ready);
  return { block: avalonMailRulesRead(list, result), can, reload, leads, waiting: result.waiting };
}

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
  const m = useMessages();
  const navigation = useNavigation();
  const now = useNowMinuteMs();
  const host = useAvalonHostAt(props.target.environmentId);
  // An owner reads everyone's rules: one someone else set says whose it is.
  const viewer = avalonFeedViewer(
    host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs : null,
    props.target.orgId,
  ).personId;
  return (
    <>
      {props.rules.map((rule) => {
        const row = avalonMailRuleRowView(rule, {
          leads: props.leads,
          now,
          limitsOn: props.limitsOn,
          resolve: m,
          viewer,
        });
        return (
          <ListRow
            key={rule.ruleId}
            label={breakable(row.title)}
            // One line: what it does. Its counts, maker and history are on its page.
            description={
              props.mailboxName === undefined
                ? row.does
                : `${props.mailboxName(rule.connectionId)} · ${row.does}`
            }
            {...(row.state.tone === "ok" ? {} : { detail: row.state.label })}
            onPress={() =>
              navigation.navigate("AvalonMailRule", {
                environmentId: props.target.environmentId,
                orgId: props.target.orgId,
                connectionId: rule.connectionId,
                ruleId: rule.ruleId,
                ...(props.removed === true ? { removed: true } : {}),
              })
            }
          />
        );
      })}
    </>
  );
}

/** A company mailbox's Rules on its Connection screen; absent for a teammate or an older host. */
export function AvalonMailRulesSection(
  props: Target & {
    readonly connectionId: string;
    readonly mailboxes: ReadonlyArray<AvalonMailRuleMailbox>;
  },
) {
  const { block, can, reload, leads } = useMailRules(props, props.connectionId);
  // Removed rules are read only while their group is open, never on every screen load.
  const [showRemoved, setShowRemoved] = useState(false);
  const removed = useMailRules(props, props.connectionId, { removed: true, wanted: showRemoved });
  if (block._tag === "absent") return null;
  const listed = block._tag === "ready" || block._tag === "empty";
  return (
    <>
      <ListSection title={COPY.title} {...(block._tag === "empty" ? { footer: COPY.empty } : {})}>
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
        {listed ? (
          <ListActionRow
            tone="accent"
            label={showRemoved ? COPY.removedHide : COPY.removedShow}
            onPress={() => setShowRemoved((shown) => !shown)}
          />
        ) : null}
      </ListSection>
      {listed && can.create ? (
        <MailRuleRequest target={props} mailboxes={props.mailboxes} leads={leads} />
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
  const { block, can } = useMailRules(props, undefined);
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
  const { block, can, reload, leads, waiting } = useMailRules(target, undefined);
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
  const [pausedOpen, setPausedOpen] = useState(false);
  const [draftOpen, setDraftOpen] = useState(false);
  const [draftSent, setDraftSent] = useState<string | null>(null);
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
        {...(canDraft && ruleMailboxes.length > 0 && !draftOpen
          ? {
              actions: [
                {
                  accessibilityLabel: m(DRAFT.request),
                  icon: "plus",
                  primary: true,
                  onPress: () => {
                    setDraftSent(null);
                    setDraftOpen(true);
                  },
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
          {canDraft && draftOpen ? (
            <MailRuleRequestEditor
              target={target}
              mailboxes={ruleMailboxes}
              leads={leads}
              onClose={(message) => {
                setDraftOpen(false);
                setDraftSent(message);
              }}
            />
          ) : canDraft && ruleMailboxes.length === 0 ? (
            <Text textRole="footnote" className="px-2 text-foreground-muted">
              {m(DRAFT.connect)}
            </Text>
          ) : draftSent !== null ? (
            <Text textRole="footnote" className="px-2 text-foreground-muted">
              {draftSent}
            </Text>
          ) : null}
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
            <EmptyState variant="plain" title={COPY.emptyTitle} detail={COPY.empty} />
          ) : (
            <>
              {group(LIST.waiting, list.waiting)}
              {group(LIST.on, list.on)}
              {list.paused.length === 0 ? null : (
                <AvalonFoldSection
                  title={`${LIST.paused} · ${list.paused.length}`}
                  summary={null}
                  open={pausedOpen || (searching && list.on.length + list.waiting.length === 0)}
                  onOpenChange={setPausedOpen}
                >
                  <RuleRows
                    target={target}
                    rules={list.paused}
                    leads={leads}
                    mailboxName={mailboxName}
                    limitsOn={limitsOn}
                  />
                </AvalonFoldSection>
              )}
              <Text textRole="footnote" className="px-4 text-foreground-muted">
                {searching
                  ? list.shown === 0
                    ? LIST.noMatch(query.trim())
                    : LIST.matched(list.shown, total)
                  : LIST.end(total)}
              </Text>
            </>
          )}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

type MailRuleRequestProps = {
  readonly target: Target;
  readonly mailboxes: ReadonlyArray<AvalonMailRuleMailbox>;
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
      {m(DRAFT.connect)}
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

type Asked<A> =
  | { readonly _tag: "idle" }
  | { readonly _tag: "busy" }
  | { readonly _tag: "done"; readonly value: A }
  | { readonly _tag: "failed"; readonly text: string };

function LineRows(props: { readonly rows: ReadonlyArray<AvalonMailRuleLineView> }) {
  return (
    <>
      {props.rows.map((row) => (
        <View key={row.key} accessible className="bg-grouped-card">
          <ListRowLayout
            label={breakable(row.title)}
            {...(row.detail === null ? {} : { description: row.detail })}
          />
        </View>
      ))}
    </>
  );
}

/** One rule: its words whole, who set it, its limit, Run now, Preview, its runs and its controls. */
export function AvalonMailRuleScreen({ route }: StaticScreenProps<AvalonMailRuleParams>) {
  const target = decodeConnectionsTarget(route.params);
  const connectionId = decodeConnectionId(route.params);
  return target === null || connectionId === null ? (
    <AvalonConnectionsMissing title={COPY.pageTitle} />
  ) : (
    <RulePage
      target={target}
      connectionId={connectionId}
      ruleId={route.params.ruleId}
      removed={route.params.removed === true}
    />
  );
}

function RulePage(props: {
  readonly target: Target;
  readonly connectionId: AvalonConnectionId;
  readonly ruleId: string;
  readonly removed: boolean;
}) {
  const m = useMessages();
  const navigation = useNavigation();
  const { target, connectionId, ruleId } = props;
  const { environmentId, orgId } = target;
  const { block, can, reload, leads } = useMailRules(target, connectionId, {
    removed: props.removed,
  });
  // Rules aren't pushed: after any answer both lists a rule shows in are read again.
  const reloadAll = useAtomRefresh(avalonClient.mailRules({ environmentId, input: { orgId } }));
  const now = useNowMinuteMs();
  const listed =
    block._tag === "ready" ? (block.rules.find((one) => one.ruleId === ruleId) ?? null) : null;
  // The host's answer to a limit change shows at once, until the list read again catches up.
  const [saved, setSaved] = useState<AvalonMailRule | null>(null);
  const rule =
    listed !== null && saved !== null && saved.ruleId === listed.ruleId
      ? saved.updatedAt >= listed.updatedAt
        ? saved
        : listed
      : listed;
  const limitsOn = block._tag !== "ready" || block.limitsOn;
  const offLines = useAvalonLimitsOffLines(environmentId, useMessages());
  const actions = rule === null ? null : avalonMailRuleActions(rule, can, limitsOn);
  const historyAtom = avalonClient.mailRuleHistory({ environmentId, input: { orgId, ruleId } });
  const history = useAtomValue(
    actions?.history === true ? historyAtom : AVALON_MAIL_RULE_HISTORY_IDLE,
  );
  const reloadHistory = useAtomRefresh(historyAtom);
  const connection = Option.getOrNull(
    AsyncResult.value(
      useAtomValue(avalonClient.connection({ environmentId, input: { orgId, connectionId } })),
    ),
  );
  const sends = useMailRuleSends(target);
  const previewCommand = useAtomCommand(avalonClient.mailRulePreview, { reportFailure: false });
  const runNowCommand = useAtomCommand(avalonClient.mailRuleRunNow, { reportFailure: false });
  const setLimitCommand = useAtomCommand(avalonClient.mailRuleSetLimit, { reportFailure: false });
  const { busy, problem, settle } = useMailRuleSettle(() => {
    reload();
    reloadAll();
  });
  const [chosen, setChosen] = useState<AvalonAgentId | null>(null);
  const [preview, setPreview] = useState<Asked<ReturnType<typeof avalonMailRulePreviewView>>>({
    _tag: "idle",
  });
  const [ran, setRan] = useState<Asked<string>>({ _tag: "idle" });
  const [allRuns, setAllRuns] = useState(false);
  const online = () => avalonHostConnected(environmentId);
  const frame = (children: ReactNode) => (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={COPY.pageTitle} onBack={() => navigation.goBack()} />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          {children}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );

  if (block._tag === "loading") return frame(<AvalonWorkLoading label={COPY.loading} />);
  if (block._tag === "failed")
    return frame(
      <ListSection>
        <ListActionRow label={block.text} tone="danger" onPress={reload} />
      </ListSection>,
    );
  if (block._tag === "absent" || rule === null || actions === null)
    return frame(
      <ListSection>
        <View className="bg-grouped-card">
          <ListRowLayout label={block._tag === "absent" ? COPY.notHere : COPY.gone} />
        </View>
      </ListSection>,
    );

  const mailbox =
    connection === null
      ? (rule.mailboxLabel ?? COPY.goneMailbox)
      : (connection.connection.accountLabel ?? connection.connection.label);
  const view = avalonMailRulePageView(rule, {
    leads,
    mailbox,
    now,
    limitsOff: limitsOn ? undefined : offLines,
    resolve: m,
  });
  const active = leads.filter((lead) => lead.retired === undefined);
  const mustChoose = view.state.needsLead;
  const leadId = mustChoose
    ? (active.find((one) => one.agentId === chosen)?.agentId ?? null)
    : rule.agentId;

  const pause = () => void settle("pause", COPY.pauseFailed, () => sends.pause(ruleId));
  // The rule's own lead (a teammate's leads list may not hold it), or the one just picked above.
  const resume = () => {
    if (leadId === null) return;
    const agentId = leadId as AvalonAgentId;
    void settle("resume", COPY.resumeFailed, () => sends.resume(rule, agentId));
  };
  const remove = () =>
    Dialog.confirm({
      title: COPY.removeTitle,
      message: COPY.removeDetail,
      confirmText: COPY.removeConfirm,
      destructive: true,
      onConfirm: () =>
        void settle("remove", COPY.removeFailed, () => sends.remove(ruleId)).then((ok) => {
          if (ok) navigation.goBack();
        }),
    });
  // A refused number comes back in the prompt with why, so it can be fixed rather than retyped.
  const changeLimit = (refused?: { readonly text: string; readonly problem: string }) =>
    Dialog.prompt({
      title: COPY.limitTitle,
      message: refused?.problem ?? COPY.limitHint,
      initialValue: refused?.text ?? String(rule.monthlyCap),
      keyboard: "number",
      cancelText: COPY.limitCancel,
      confirmText: COPY.limitSave,
      onConfirm: (text) => {
        let problem: string | null = null;
        void settle("limit", COPY.limitFailed, async () => {
          const outcome = await avalonMailRuleSetLimitSend({
            rule,
            text,
            online,
            send: (input) => setLimitCommand({ environmentId, input }),
          });
          if (outcome.ok) setSaved(outcome.rule);
          else problem = outcome.problem;
          // A refusal is said once, in the prompt that comes back, not on the screen behind it.
          return { ok: true } as const;
        }).then(() => {
          if (problem !== null) changeLimit({ text, problem });
        });
      },
    });
  const runPreview = async () => {
    setPreview({ _tag: "busy" });
    const sent = await avalonListSend({
      online,
      send: () => previewCommand({ environmentId, input: { orgId, ruleId } }),
    });
    setPreview(
      sent.ok
        ? { _tag: "done", value: avalonMailRulePreviewView(sent.value, { now }) }
        : { _tag: "failed", text: sent.problem || COPY.previewFailed },
    );
  };
  const runNow = async () => {
    setRan({ _tag: "busy" });
    const sent = await avalonListSend({
      online,
      send: () => runNowCommand({ environmentId, input: { orgId, ruleId } }),
    });
    if (!sent.ok) return setRan({ _tag: "failed", text: sent.problem || COPY.runNowFailed });
    const answer = avalonMailRuleRunNowAnswer(sent.value);
    setRan({ _tag: "done", value: answer.text });
    if (answer.ran) reloadHistory();
  };
  const entries = history._tag === "Success" ? history.value.entries : [];
  // Keep the first page through the last hold, gap, open run or card awaiting a tap.
  const attention = entries
    .slice(0, HISTORY_FIRST)
    .findLastIndex(
      (entry) =>
        entry.kind === "gap" ||
        entry.state.startsWith("held_") ||
        entry.holdReason != null ||
        entry.runOutcome === "held" ||
        entry.runOutcome === "raised_card" ||
        entry.outcome === "draft" ||
        (entry.state === "woke" && entry.settledAt === null),
    );
  const shownRuns = avalonMailRuleHistoryRows(
    allRuns ? entries : entries.slice(0, Math.max(3, attention + 1)),
    { now },
  );

  return frame(
    <>
      {(view.removed ?? view.state.detail) === null ? null : (
        <ListSection>
          <View accessible className="bg-grouped-card">
            <ListRowLayout
              label={view.state.label}
              description={view.removed ?? view.state.detail ?? ""}
            />
          </View>
        </ListSection>
      )}
      {problem === null ? null : <ErrorBanner message={problem} />}

      <ListSection title={COPY.pageWhat}>
        <View accessible className="bg-grouped-card px-4 py-3">
          <Text textRole="body" className="text-foreground">
            {breakable(view.what)}
          </Text>
        </View>
      </ListSection>

      {actions.resume && mustChoose ? (
        <ListSection
          title={COPY.leadLabel}
          footer={active.length === 0 ? COPY.resumeNoLeads : COPY.resumeChoose}
        >
          {active.map((one) => (
            <ListChoiceRow
              key={one.agentId}
              label={one.name}
              selected={chosen === one.agentId}
              onPress={() => setChosen(one.agentId as AvalonAgentId)}
            />
          ))}
        </ListSection>
      ) : null}

      {actions.pause || actions.resume || actions.remove ? (
        <ListSection>
          {actions.pause ? (
            <ListActionRow
              tone="accent"
              label={COPY.pause}
              loading={busy === "pause"}
              disabled={busy !== null}
              onPress={pause}
            />
          ) : null}
          {actions.resume ? (
            <ListActionRow
              tone="accent"
              label={COPY.resume}
              loading={busy === "resume"}
              disabled={busy !== null || leadId === null}
              onPress={resume}
            />
          ) : null}
          {actions.remove ? (
            <ListActionRow
              tone="danger"
              label={COPY.remove}
              loading={busy === "remove"}
              disabled={busy !== null}
              onPress={remove}
            />
          ) : null}
        </ListSection>
      ) : null}

      {actions.runNow ? (
        <ListSection
          title={COPY.runNowTitle}
          footer={
            ran._tag === "done"
              ? ran.value
              : ran._tag === "failed"
                ? ran.text
                : limitsOn
                  ? COPY.runNowDescription
                  : COPY.runNowDescriptionLimitsOff
          }
        >
          <ListActionRow
            tone="accent"
            label={ran._tag === "busy" ? COPY.running : COPY.runNow}
            loading={ran._tag === "busy"}
            onPress={() => void runNow()}
          />
        </ListSection>
      ) : null}

      {actions.preview ? (
        <ListSection
          title={COPY.previewTitle}
          footer={
            preview._tag === "failed"
              ? preview.text
              : preview._tag === "done"
                ? (preview.value.note ?? COPY.previewDescription)
                : COPY.previewDescription
          }
        >
          {preview._tag === "done" ? (
            preview.value.empty === null ? (
              <LineRows rows={preview.value.rows} />
            ) : (
              <View className="bg-grouped-card">
                <ListRowLayout label={preview.value.empty} />
              </View>
            )
          ) : null}
          <ListActionRow
            tone="accent"
            label={preview._tag === "busy" ? COPY.previewing : COPY.preview}
            loading={preview._tag === "busy"}
            onPress={() => void runPreview()}
          />
        </ListSection>
      ) : null}

      <ListSection title={COPY.matchesTitle}>
        {view.facts.map((fact) =>
          fact.label === COPY.facts.limit && actions.setLimit ? (
            <ListRow
              key={fact.label}
              label={breakable(fact.value)}
              description={fact.label}
              detail={busy === "limit" ? COPY.limitSaving : COPY.limitChange}
              disabled={busy !== null}
              onPress={() => changeLimit()}
            />
          ) : (
            <View key={fact.label} accessible className="bg-grouped-card">
              <ListRowLayout label={breakable(fact.value)} description={fact.label} />
            </View>
          ),
        )}
      </ListSection>

      {actions.history ? (
        <AvalonFoldSection
          title={COPY.historyTitle}
          summary={history._tag === "Success" ? String(entries.length) : null}
        >
          {history._tag === "Initial" ? (
            <AvalonWorkLoading label={COPY.loading} />
          ) : history._tag === "Failure" ? (
            <ListActionRow
              label={avalonFailureText(history.cause, COPY.historyFailed, undefined, m)}
              tone="danger"
              onPress={reloadHistory}
            />
          ) : entries.length === 0 ? (
            <View className="bg-grouped-card">
              <ListRowLayout label={COPY.historyEmpty} />
            </View>
          ) : (
            <>
              <LineRows rows={shownRuns} />
              {shownRuns.length < entries.length ? (
                <ListActionRow
                  tone="accent"
                  label={COPY.historyShowAll(entries.length)}
                  onPress={() => setAllRuns(true)}
                />
              ) : null}
            </>
          )}
        </AvalonFoldSection>
      ) : null}
    </>,
  );
}
