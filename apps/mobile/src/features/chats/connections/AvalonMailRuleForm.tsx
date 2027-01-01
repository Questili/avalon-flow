import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonRuleMailboxes } from "@t3tools/client-runtime/avalon/avalonConnections";
import {
  AVALON_MAIL_RULE_DRAFT as COPY,
  AVALON_MAIL_RULE_KINDS,
  type AvalonMailRuleMailbox,
} from "@t3tools/client-runtime/avalon/avalonMailRuleDraft";
import {
  AVALON_MAIL_RULES as RULES,
  avalonMailRuleListsAfterTurnOn,
} from "@t3tools/client-runtime/avalon/avalonMailRules";
import type { AvalonMailRule } from "@t3tools/contracts/avalonMailRules";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";

import { AppBar } from "../../../components/ui/AppBar";
import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { ErrorBanner } from "../../../components/ui/ErrorBanner";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { appAtomRegistry } from "../../../state/atom-registry";
import { AvalonScrollView } from "../components/AvalonScrollView";
import {
  AvalonFoldSection,
  AvalonWorkLoading,
  AvalonWorkTextField,
  AvalonWorkToggleRow,
  useAvalonAskBeforeDiscard,
} from "../components/AvalonWorkPieces";
import { avalonClient } from "../state/avalonClient";
import { useAvalonFormLatch } from "../state/avalonFormLatch";
import {
  decodeConnectionId,
  decodeConnectionsTarget,
  AvalonConnectionsMissing,
  type AvalonConnectionsParams,
  type AvalonConnectionsTarget,
} from "./avalonConnectionTarget";
import { useAvalonMailRules, useMailRuleForm } from "./useAvalonMailRules";

/** New rule, on one mailbox or asking which; with `ruleId`, that rule's Edit. */
export type AvalonMailRuleFormParams = AvalonConnectionsParams & {
  readonly connectionId?: string;
  readonly ruleId?: string;
};

export function AvalonMailRuleFormScreen({ route }: StaticScreenProps<AvalonMailRuleFormParams>) {
  const m = useMessages();
  const { connectionId, ruleId } = route.params;
  const target = decodeConnectionsTarget(route.params);
  const mailbox =
    connectionId === undefined ? null : decodeConnectionId({ ...route.params, connectionId });
  if (target === null || (mailbox === null && (connectionId ?? ruleId) !== undefined))
    return <AvalonConnectionsMissing title={m(COPY.title)} sheet />;
  if (mailbox === null) return <NewOnAnyMailbox target={target} />;
  return ruleId === undefined ? (
    <RuleForm target={target} connectionId={mailbox} />
  ) : (
    <EditRule target={target} connectionId={mailbox} ruleId={ruleId} />
  );
}

/** Edit starts from the rule as it was when the sheet opened, whatever changes behind it. */
function EditRule(props: {
  readonly target: AvalonConnectionsTarget;
  readonly connectionId: string;
  readonly ruleId: string;
}) {
  const m = useMessages();
  const { block, reload } = useAvalonMailRules(props.target, props.connectionId);
  const rule = useAvalonFormLatch(
    props.ruleId,
    block._tag === "ready"
      ? (block.rules.find((one) => one.ruleId === props.ruleId) ?? null)
      : null,
  );
  if (rule !== null)
    return <RuleForm target={props.target} connectionId={props.connectionId} editing={rule} />;
  return (
    <Sheet title={m(COPY.editTitle)}>
      {block._tag === "loading" ? (
        <AvalonWorkLoading label={RULES.loading} />
      ) : (
        <Notice
          tone="danger"
          message={block._tag === "failed" ? block.text : RULES.gone}
          {...(block._tag === "failed"
            ? { action: { label: m(AVALON_RETRY), onPress: reload } }
            : {})}
        />
      )}
    </Sheet>
  );
}

function NewOnAnyMailbox(props: { readonly target: AvalonConnectionsTarget }) {
  const m = useMessages();
  const { environmentId, orgId } = props.target;
  const listAtom = avalonClient.connections({ environmentId, input: { orgId } });
  const result = useAtomValue(listAtom);
  const reload = useAtomRefresh(listAtom);
  const connections = Option.getOrNull(AsyncResult.value(result));
  const mailboxes = useAvalonFormLatch(
    orgId,
    connections === null ? null : avalonRuleMailboxes(connections.connections),
  );
  if (mailboxes !== null) return <RuleForm target={props.target} mailboxes={mailboxes} />;
  return (
    <Sheet title={m(COPY.title)}>
      {AsyncResult.isFailure(result) ? (
        <Notice
          tone="danger"
          message={m(COPY.mailboxesFailed)}
          action={{ label: m(AVALON_RETRY), onPress: reload }}
        />
      ) : (
        <AvalonWorkLoading label={RULES.loading} />
      )}
    </Sheet>
  );
}

function Sheet(props: {
  readonly title: string;
  readonly confirm?: {
    readonly label: string;
    readonly onPress: () => void;
    readonly loading: boolean;
    readonly disabled: boolean;
  };
  readonly children: ReactNode;
}) {
  const navigation = useNavigation();
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={props.title}
        onClose={() => navigation.goBack()}
        {...(props.confirm === undefined ? {} : { confirm: props.confirm })}
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          automaticallyAdjustKeyboardInsets
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 28 }}
        >
          {props.children}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

/** One of the form's three steps, under its mark. */
function Step(props: {
  readonly icon: AppSymbolName;
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <View className="gap-3">
      <View className="flex-row items-center gap-3 px-1">
        <View className="size-8 items-center justify-center rounded-xl bg-subtle">
          <SymbolView
            name={props.icon}
            size={18}
            tintColorClassName="accent-foreground"
            type="monochrome"
          />
        </View>
        <Text
          accessibilityRole="header"
          textRole="body"
          className="min-w-0 shrink font-t3-medium text-foreground"
        >
          {props.title}
        </Text>
      </View>
      {props.children}
    </View>
  );
}

/** When mail arrives, this agent does that: New rule, or Edit with the mailbox and agent kept. */
function RuleForm(props: {
  readonly target: AvalonConnectionsTarget;
  readonly connectionId?: string;
  readonly mailboxes?: ReadonlyArray<AvalonMailRuleMailbox>;
  readonly editing?: AvalonMailRule;
}) {
  const { target, editing } = props;
  const m = useMessages();
  const navigation = useNavigation();
  const form = useMailRuleForm(target, {
    connectionId: props.connectionId,
    mailboxes: props.mailboxes,
    editing,
    resolve: m,
  });
  const { draft, edit, problems, saving } = form;
  const leave = useAvalonAskBeforeDiscard(form.typed, undefined, saving);
  const submit = async () => {
    const rule = await form.submit();
    if (rule === null) return;
    for (const input of avalonMailRuleListsAfterTurnOn(rule))
      appAtomRegistry.refresh(
        avalonClient.mailRules({ environmentId: target.environmentId, input }),
      );
    leave();
    navigation.goBack();
  };
  return (
    <Sheet
      title={m(editing === undefined ? COPY.title : COPY.editTitle)}
      confirm={{
        label: m(editing === undefined ? COPY.submit : COPY.editSubmit),
        onPress: () => void submit(),
        loading: saving,
        disabled: saving || form.notReady !== null,
      }}
    >
      {form.problem === null ? null : <ErrorBanner message={form.problem} />}
      {draft.retired === true ? <Notice message={m(COPY.retired)} /> : null}
      <Step icon="envelope" title={m(COPY.steps.when)}>
        {form.mailboxes === null ? null : (
          <ListSection title={m(COPY.mailbox)} problem={problems.connectionId}>
            {form.mailboxes.map((one) => (
              <ListChoiceRow
                key={one.connectionId}
                label={one.name}
                selected={draft.connectionId === one.connectionId}
                disabled={saving}
                onPress={() => edit("connectionId", one.connectionId)}
              />
            ))}
          </ListSection>
        )}
        <ListSection separated problem={problems.from ?? problems.subjectHas}>
          <AvalonWorkTextField
            key="from"
            label={m(COPY.from)}
            value={draft.from}
            keyboard="email"
            disabled={saving}
            placeholder={m(COPY.fromPlaceholder)}
            hint={m(COPY.fromHelp)}
            onChangeText={(text) => edit("from", text)}
          />
          <AvalonWorkTextField
            key="subject"
            label={m(COPY.subject)}
            value={draft.subjectHas}
            multiline
            disabled={saving}
            hint={m(COPY.subjectHelp)}
            onChangeText={(text) => edit("subjectHas", text)}
          />
          <AvalonWorkToggleRow
            key="file"
            label={m(COPY.withFile)}
            value={draft.withFile}
            disabled={saving}
            onValueChange={(on) => edit("withFile", on)}
          />
        </ListSection>
        <AvalonFoldSection
          title={m(
            draft.kinds.length === 0 ? COPY.moreFilters : COPY.moreFiltersOn(draft.kinds.length),
          )}
          summary={null}
          open={form.more}
          onOpenChange={form.setMore}
        >
          {AVALON_MAIL_RULE_KINDS.map((kind) => (
            <AvalonWorkToggleRow
              key={kind}
              label={m(COPY.kindNames[kind])}
              value={draft.kinds.includes(kind)}
              disabled={saving}
              onValueChange={(on) => form.toggleKind(kind, on)}
            />
          ))}
        </AvalonFoldSection>
        {problems.kinds === undefined ? null : <ErrorBanner message={problems.kinds} />}
      </Step>
      <Step icon="robot" title={m(COPY.steps.agent)}>
        {editing !== undefined ? (
          <ListSection>
            <View accessible>
              <ListRowLayout label={form.keptLead?.name ?? RULES.goneLead} />
            </View>
          </ListSection>
        ) : form.notReady !== null ? (
          <Text textRole="footnote" className="px-2 text-foreground-muted">
            {form.notReady}
          </Text>
        ) : (
          <ListSection footer={m(COPY.leadHelp)} problem={problems.agentId}>
            {form.leads.map((lead) => (
              <ListChoiceRow
                key={lead.agentId}
                label={lead.name}
                selected={form.agentId === lead.agentId}
                disabled={saving}
                onPress={() => edit("agentId", lead.agentId)}
              />
            ))}
          </ListSection>
        )}
      </Step>
      <Step icon="checklist" title={m(COPY.steps.do)}>
        <ListSection problem={problems.what}>
          <AvalonWorkTextField
            label={m(COPY.what)}
            value={draft.what}
            multiline
            disabled={saving}
            placeholder={m(COPY.whatPlaceholder)}
            hint={m(COPY.whatHelp)}
            onChangeText={(text) => edit("what", text)}
          />
        </ListSection>
      </Step>
    </Sheet>
  );
}
