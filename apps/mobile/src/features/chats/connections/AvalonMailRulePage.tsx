import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useMessages } from "gt-react-native";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AVALON_MAIL_RULE_DRAFT as DRAFT } from "@t3tools/client-runtime/avalon/avalonMailRuleDraft";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonListSend } from "@t3tools/client-runtime/avalon/avalonLists";
import {
  AVALON_MAIL_RULES as COPY,
  AVALON_MAIL_RULE_HISTORY_IDLE,
  avalonMailRuleActions,
  avalonMailRuleHistoryRows,
  avalonMailRulePageView,
  avalonMailRulePreviewView,
  avalonMailRuleRunNowAnswer,
  avalonMailRuleSetLimitSend,
  type AvalonMailRuleLineView,
} from "@t3tools/client-runtime/avalon/avalonMailRules";
import type { AvalonAgentId } from "@t3tools/contracts/avalonChat";
import type { AvalonConnectionId } from "@t3tools/contracts/avalonConnections";
import type { AvalonMailRule } from "@t3tools/contracts/avalonMailRules";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { AppBar } from "../../../components/ui/AppBar";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { ErrorBanner } from "../../../components/ui/ErrorBanner";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { AvalonScrollView } from "../components/AvalonScrollView";
import { useNowMinuteMs } from "../../../lib/clock";
import { useAtomCommand } from "../../../state/use-atom-command";
import { AvalonFoldSection, AvalonWorkLoading } from "../components/AvalonWorkPieces";
import { avalonClient } from "../state/avalonClient";
import { avalonHostConnected } from "../state/useAvalonHost";
import { avalonPhoneBreakable } from "./avalonMailRuleText";
import {
  decodeConnectionId,
  decodeConnectionsTarget,
  AvalonConnectionsMissing,
  type AvalonConnectionsParams,
  type AvalonConnectionsTarget,
} from "./avalonConnectionTarget";
import { useAvalonMailRules, useMailRuleSends, useMailRuleSettle } from "./useAvalonMailRules";

type Target = AvalonConnectionsTarget;
export type AvalonMailRuleParams = AvalonConnectionsParams & {
  readonly connectionId: string;
  readonly ruleId: string;
  /** Opened from a mailbox's Removed group: read from the removed list, and read-only. */
  readonly removed?: boolean;
};

const HISTORY_FIRST = 20;
const breakable = avalonPhoneBreakable;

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
  const { block, can, reload, leads } = useAvalonMailRules(target, connectionId, {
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
      ? saved.updatedAt > listed.updatedAt
        ? saved
        : listed
      : listed;
  const limitsOn = block._tag !== "ready" || block.limitsOn;
  const actions = rule === null ? null : avalonMailRuleActions(rule, can, limitsOn);
  const historyAtom =
    actions?.history === true
      ? avalonClient.mailRuleHistory({ environmentId, input: { orgId, ruleId } })
      : AVALON_MAIL_RULE_HISTORY_IDLE;
  const history = useAtomValue(historyAtom);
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
    limitsOn,
    resolve: m,
    viewer: can.viewer?.personId,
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

      {actions.update || actions.pause || actions.resume || actions.remove ? (
        <ListSection>
          {actions.update ? (
            <ListActionRow
              tone="accent"
              label={m(DRAFT.edit)}
              disabled={busy !== null}
              onPress={() =>
                navigation.navigate("AvalonMailRuleForm", {
                  environmentId,
                  orgId,
                  connectionId,
                  ruleId,
                })
              }
            />
          ) : null}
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
