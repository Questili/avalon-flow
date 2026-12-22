import { makeAvalonAgreement } from "@t3tools/client-runtime/avalon/react/avalonAgreementHooks";
import { avalonHookApp } from "./state/avalonHookApp";
import { AvalonRecordFields } from "./AvalonRecordFields";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_DEALS,
  avalonDealChangeText,
  avalonDealMoves,
  avalonDealNext,
  avalonDealNextStage,
  avalonDealPill,
  avalonDealQuoteChoices,
  avalonDealStageName,
  avalonDealSteps,
  avalonDealStrip,
  avalonDealWinQuestion,
  avalonDealWithoutConcern,
  avalonDealWhen,
  avalonDealChangeWhen,
} from "@t3tools/client-runtime/avalon/avalonDeals";
import { AVALON_INVOICES } from "@t3tools/client-runtime/avalon/avalonInvoices";
import { avalonMoneyText } from "@t3tools/client-runtime/avalon/avalonLists";
import { AVALON_PROMISES, avalonDealPromises } from "@t3tools/client-runtime/avalon/avalonPromises";
import { avalonSectionOffLine } from "@t3tools/client-runtime/avalon/avalonShell";
import {
  AVALON_WORK_NEW_COPY,
  avalonWorkAssignees,
  avalonWorkDueText,
  avalonWorkName,
} from "@t3tools/client-runtime/avalon/avalonWork";
import {
  EnvironmentId,
  AvalonOrgId,
  AvalonRecordKey,
  type AvalonDealMove,
  type AvalonDealPage,
  type AvalonDealRow,
  type AvalonDealUpdateInput,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { msg } from "gt-react-native";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import type { AppBarMenu } from "../../components/ui/AppBar.types";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { IconButton } from "../../components/ui/IconButton";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { cn } from "../../lib/cn";
import { useNowMinuteMs } from "../../lib/clock";
import { uuidv4 } from "../../lib/uuid";
import { AvalonAsideNote } from "./AvalonAttention";
import { AvalonSpaceInlineBar } from "./AvalonSpaceInline";
import { avalonHaptics } from "./avalonHaptics";
import { AvalonDayField } from "./components/AvalonDayField";
import { AvalonDealOwnerRow, AvalonDealQuoteRow } from "./components/AvalonDealPicks";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { AvalonLoading } from "./components/AvalonScreenState";
import { AvalonDetailSkeleton } from "./components/AvalonSkeletons";
import {
  AvalonWorkFrame,
  AvalonWorkPrivateMark,
  AvalonWorkTaskRow,
  AvalonWorkTextField,
} from "./components/AvalonWorkPieces";
import { AvalonDealNextLine } from "./AvalonDealsList";
import { useAvalonIsOwnerLevel } from "./state/avalonChatOnly";
import { avalonClient } from "./state/avalonClient";
import { useAvalonWorkLink } from "./state/avalonWorkLink";
import { useAvalonDealPage, useAvalonDealSend } from "./state/useAvalonDeals";
import { useAvalonSectionNamed, useAvalonShell } from "./state/useAvalonShell";
import { useAvalonInvoiceFromQuote } from "./state/useAvalonMoneyAnswers";
import {
  useAvalonWorkDirectory,
  type AvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./state/useAvalonWork";
import { useAvalonTaskRowChat } from "./components/AvalonTaskDiscuss";

const useAvalonAgreement = makeAvalonAgreement(avalonHookApp);

export type AvalonDealParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** The deal's short handle, such as `DL-7`. */
  readonly deal: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodeKey = Schema.decodeUnknownOption(AvalonRecordKey);

/** One deal: its stage and moves, value, next step, details and what happened to it. */
export function AvalonDealScreen({ route }: StaticScreenProps<AvalonDealParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const key = Option.getOrNull(decodeKey(route.params.deal));
  if (environmentId === null || orgId === null || key === null)
    return (
      <AvalonWorkFrame title={AVALON_DEALS.title} onBack={() => navigation.goBack()}>
        <EmptyState variant="plain" title={AVALON_DEALS.title} detail={AVALON_DEALS.gone} />
      </AvalonWorkFrame>
    );
  return <AvalonDealStates key={key} environmentId={environmentId} orgId={orgId} dealKey={key} />;
}

/** Canonical governed deal panel embedded inside a Space record page, which owns bar and scroll. */
export function AvalonDealInline(
  props: AvalonWorkTarget & { readonly dealKey: AvalonRecordKey; readonly fieldsOnPage: boolean },
) {
  return (
    <AvalonDealStates
      key={`${props.environmentId}:${props.orgId}:${props.dealKey}`}
      environmentId={props.environmentId}
      orgId={props.orgId}
      dealKey={props.dealKey}
      inline
      fieldsOnPage={props.fieldsOnPage}
    />
  );
}

type DealTarget = AvalonWorkTarget & {
  readonly dealKey: AvalonRecordKey;
  readonly inline?: boolean | undefined;
  readonly fieldsOnPage?: boolean;
};

function AvalonDealStates(props: DealTarget) {
  const navigation = useNavigation();
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const { state, refresh } = useAvalonDealPage(target, props.dealKey);
  const directory = useAvalonWorkDirectory(target, true);
  if (state._tag === "ready")
    return (
      <AvalonDealBody
        key={directory.names.me}
        {...props}
        page={state.value}
        directory={directory}
        onRefresh={refresh}
      />
    );
  const pending =
    state._tag === "loading" ? (
      <AvalonLoading label="Loading deal" onRetry={refresh} skeleton={<AvalonDetailSkeleton />} />
    ) : state._tag === "failed" ? (
      <AvalonLoadFailed title={AVALON_DEALS.loadFailed} cause={state.cause} onRetry={refresh} />
    ) : null;
  // A deal that is gone or not the viewer's leaves the Space page's other blocks to speak.
  if (props.inline) return pending;
  return (
    <AvalonWorkFrame title={AVALON_DEALS.title} onBack={() => navigation.goBack()}>
      {pending ?? (
        <EmptyState variant="plain" title={AVALON_DEALS.title} detail={AVALON_DEALS.gone} />
      )}
    </AvalonWorkFrame>
  );
}

const PILL_TONE = {
  open: "text-primary-text",
  won: "text-adaptive-emerald-700-300",
  lost: "text-danger-foreground",
} as const;

function AvalonDealBody(
  props: DealTarget & {
    readonly page: AvalonDealPage;
    readonly directory: AvalonWorkDirectory;
    readonly onRefresh: () => void;
  },
) {
  const navigation = useNavigation();
  const openRecord = useAvalonWorkLink();
  const { environmentId, orgId, page } = props;
  const target = { environmentId, orgId };
  const rowChat = useAvalonTaskRowChat(environmentId, orgId);
  const { deal, stages } = page;
  const quotes = avalonDealQuoteChoices(page);
  const { names } = props.directory;
  const now = new Date(useNowMinuteMs());
  const send = useAvalonDealSend(target);
  const ownerLevel = useAvalonIsOwnerLevel(environmentId);
  const named = useAvalonSectionNamed(environmentId);
  // Deals switched off: the deal still opens by its link, and says so.
  const offLine = avalonSectionOffLine(useAvalonShell(environmentId), "deals", ownerLevel);
  const canProject = useAtomValue(avalonClient.workProjectCreate.permissionAtom(environmentId));
  const canInvoice = useAtomValue(avalonClient.workInvoiceFromQuote.permissionAtom(environmentId));
  const m = useMessages();
  const invoice = useAvalonInvoiceFromQuote(target, m);
  const canAddTask = useAtomValue(avalonClient.workCreate.permissionAtom(environmentId));
  const promises = avalonDealPromises(page, names, now);
  const gt = useGT();
  const form = useAvalonAgreement(target, deal, names, now);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [becameClient, setBecameClient] = useState(false);
  // One id for the page's life: a retried invoice never makes a second.
  const [requestId] = useState(uuidv4);

  const winQuestion = avalonDealWinQuestion(deal, named("client"), m);
  const move = (to: AvalonDealMove) => {
    if (to._tag === "won" && winQuestion !== null) {
      return Dialog.confirm({
        title: winQuestion.title,
        message: winQuestion.detail,
        confirmText: winQuestion.action,
        onConfirm: () => void commitMove(to),
      });
    }
    return commitMove(to);
  };
  const commitMove = async (to: AvalonDealMove) => {
    if (busy) return;
    if (to._tag !== "won" && to._tag !== "lost") avalonHaptics.selection();
    setBusy(true);
    setProblem(null);
    const outcome = await send.move(deal, to);
    setBusy(false);
    if (!outcome.ok) return setProblem(outcome.problem);
    if (to._tag === "won") avalonHaptics.success();
    else if (to._tag === "lost") avalonHaptics.warning();
    setBecameClient(outcome.value.becameClient === true);
  };
  // The reason is required: an empty answer asks again.
  const askLost = () =>
    Dialog.prompt({
      title: AVALON_DEALS.lostAsk,
      message: AVALON_DEALS.lostHint,
      initialValue: "",
      confirmText: AVALON_DEALS.lostConfirm,
      onConfirm: (typed) => {
        const reason = typed.trim().slice(0, 280);
        if (reason === "") return askLost();
        void move({ _tag: "lost", reason });
      },
    });
  const change = async (input: Omit<AvalonDealUpdateInput, "orgId">) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const outcome = await send.update(input);
    setBusy(false);
    if (!outcome.ok) setProblem(outcome.problem);
  };
  const openTask = (task: AvalonRecordKey) =>
    openRecord("AvalonWorkItem", { environmentId, orgId, task });
  const nextStage = avalonDealNextStage(deal, stages);
  const when = avalonDealWhen(deal, names, now);
  const next = avalonDealNext(deal, names, now);
  const steps = avalonDealSteps(page);
  const lastStage = avalonDealStageName(stages, deal.stage);
  // As on web: invoicing follows the host's permission; starting a project stays owner-level.
  const offersProject = ownerLevel && canProject;
  const offersInvoice = canInvoice && deal.quote !== undefined;
  const moveMenu: AppBarMenu = {
    title: AVALON_DEALS.moveTo,
    icon: "ellipsis",
    items: avalonDealMoves(deal, stages).map((choice) => ({
      id: choice.id,
      title: choice.label,
      selected: choice.current,
      disabled: busy || choice.current,
      destructive: choice.id === "lost",
      onPress: () => (choice.to === null ? askLost() : void move(choice.to)),
    })),
  };

  const content = (
    <>
      {offLine === null ? null : (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {offLine}
        </Text>
      )}
      <View className="gap-1 px-2">
        <View className="flex-row items-center gap-2">
          <View className="rounded-full bg-subtle px-2 py-0.5">
            <Text textRole="footnote" className={cn("font-t3-medium", PILL_TONE[deal.state])}>
              {avalonDealPill(deal, stages)}
            </Text>
          </View>
          {deal.sensitive ? <AvalonWorkPrivateMark /> : null}
        </View>
        {props.inline ? (
          <View className="-mx-4">
            <AvalonSpaceInlineBar
              title={deal.title}
              menus={deal.can.move ? [moveMenu] : []}
              refresh={{ accessibilityLabel: gt`Refresh`, onPress: props.onRefresh }}
            />
          </View>
        ) : (
          <Text
            textRole="headline"
            accessibilityRole="header"
            className="font-t3-bold text-foreground"
          >
            {deal.title}
          </Text>
        )}
        {deal.value === undefined && when === null ? null : (
          <View className="flex-row flex-wrap items-baseline gap-2">
            {deal.value === undefined ? null : (
              <Text textRole="title" className="font-t3-medium text-foreground tabular-nums">
                {avalonMoneyText(deal.value)}
              </Text>
            )}
            {when === null ? null : (
              <Text textRole="footnote" className="text-foreground-muted">
                {when}
              </Text>
            )}
          </View>
        )}
      </View>
      <AvalonAsideNote {...target} record={deal.key} names={names} />
      {!props.fieldsOnPage && deal.state === "open" ? (
        <AvalonRecordFields list="deals" record={deal.key} target={target} />
      ) : null}

      {deal.state !== "open" ? null : <DealStrip deal={deal} stages={stages} />}

      {!deal.can.move ? null : (
        <View className="flex-row flex-wrap gap-2 px-2">
          {deal.state === "open" ? (
            <>
              {nextStage === null ? null : (
                <Button
                  size="compact"
                  tone="outline"
                  icon="arrow.right"
                  label={AVALON_DEALS.moveToStage(nextStage.name)}
                  disabled={busy}
                  onPress={() => void move({ _tag: "stage", stage: nextStage.id })}
                />
              )}
              <Button
                size="compact"
                tone="outline"
                icon="star"
                label={AVALON_DEALS.won}
                disabled={busy}
                onPress={() => void move({ _tag: "won" })}
              />
              <Button
                size="compact"
                tone="outline"
                icon="xmark"
                label={AVALON_DEALS.lost}
                disabled={busy}
                onPress={askLost}
              />
            </>
          ) : (
            <Button
              size="compact"
              tone="outline"
              icon="arrow.uturn.backward"
              label={AVALON_DEALS.reopen}
              disabled={busy}
              onPress={() => void move({ _tag: "reopen" })}
            />
          )}
          {!deal.can.edit ? null : (
            <Button
              size="compact"
              tone="outline"
              icon="pencil"
              label={AVALON_DEALS.edit}
              disabled={busy}
              onPress={() =>
                navigation.navigate("AvalonDealEdit", { environmentId, orgId, deal: deal.key })
              }
            />
          )}
        </View>
      )}

      {problem === null ? null : (
        <Notice message={problem} tone="danger" onDismiss={() => setProblem(null)} />
      )}

      {deal.state === "open" && deal.quote?.accepted === true && deal.can.move ? (
        <ListSection>
          <View className="gap-3 bg-grouped-card px-4 py-3">
            <Text textRole="body" className="text-foreground">
              {AVALON_DEALS.quoteAcceptedHint(deal.quote.title)}
            </Text>
            <View className="flex-row">
              <Button
                size="compact"
                tone="primary"
                icon="star"
                label={AVALON_DEALS.markWon}
                disabled={busy}
                onPress={() => void move({ _tag: "won" })}
              />
            </View>
          </View>
        </ListSection>
      ) : null}

      {deal.state === "won" && (offersProject || offersInvoice) ? (
        <ListSection>
          <View className="gap-3 bg-grouped-card px-4 py-3">
            <Text textRole="body" className="text-foreground">
              {becameClient ? `${AVALON_DEALS.becameClient(deal.party.title)} ` : ""}
              {AVALON_DEALS.whatNext}
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {!offersProject ? null : (
                <Button
                  size="compact"
                  tone="primary"
                  icon="plus"
                  label={AVALON_DEALS.startProject}
                  onPress={() =>
                    navigation.navigate("AvalonProjectForm", {
                      environmentId,
                      orgId,
                      party: deal.party.key,
                      partyName: deal.party.title,
                    })
                  }
                />
              )}
              {!offersInvoice || deal.quote === undefined ? null : (
                <Button
                  size="compact"
                  tone="outline"
                  label={AVALON_DEALS.invoiceFrom(deal.quote.title)}
                  loading={invoice.busy}
                  disabled={invoice.busy}
                  onPress={() => {
                    if (deal.quote !== undefined) void invoice.make(deal.quote.key, requestId);
                  }}
                />
              )}
            </View>
            {invoice.problem === null ? null : (
              <Text textRole="footnote" className="text-danger-foreground">
                {invoice.problem}
              </Text>
            )}
          </View>
          {invoice.invoice === null ? null : (
            <ListRow
              label={m(AVALON_INVOICES.openDraftInvoice)}
              {...(invoice.notice === null ? {} : { description: invoice.notice })}
              onPress={() => {
                if (invoice.invoice !== null) openTask(invoice.invoice);
              }}
            />
          )}
        </ListSection>
      ) : deal.state === "won" && becameClient ? (
        <Notice message={AVALON_DEALS.becameClient(deal.party.title)} />
      ) : null}

      {deal.state === "lost" && deal.lostReason !== undefined ? (
        <ListSection>
          <View className="bg-grouped-card px-4 py-3">
            <Text textRole="body" className="text-foreground">
              {AVALON_DEALS.lostWhy(deal.lostReason)}
            </Text>
          </View>
        </ListSection>
      ) : null}

      {steps === null ? null : (
        <ListSection title={AVALON_DEALS.nextStep}>
          {page.steps.length === 0 ? (
            <View className="bg-grouped-card px-4 py-3">
              <AvalonDealNextLine next={next} />
            </View>
          ) : (
            steps.map((step) => {
              const due = avalonWorkDueText(
                { dueAt: step.dueAt, dueAllDay: step.dueAllDay },
                names,
                now,
              );
              return (
                <ListRow
                  key={step.key}
                  label={step.late ? AVALON_DEALS.late(step.title) : step.title}
                  {...(due === null ? {} : { detail: due })}
                  onPress={() => openTask(step.key)}
                />
              );
            })
          )}
          {deal.can.edit ? <AddStep {...target} deal={deal} names={names} now={now} /> : null}
        </ListSection>
      )}

      {promises === null ? null : (
        <ListSection title={AVALON_PROMISES.title}>
          {promises.ours.length + promises.theirs.length === 0 ? (
            <ListRowLayout label={AVALON_PROMISES.none} disabled />
          ) : (
            [
              ...promises.ours.map((row) => ({ row, mark: AVALON_PROMISES.oursShort })),
              ...promises.theirs.map((row) => ({ row, mark: AVALON_PROMISES.theirsShort })),
            ].map(({ row, mark }) => (
              <AvalonWorkTaskRow
                key={row.key}
                inset
                row={row}
                saving={false}
                discussion={rowChat(row.key)}
                onPress={() => openTask(row.key)}
                onAct={null}
                promise={{
                  mark,
                  from: row.promise?.from ?? null,
                  onOpen:
                    row.promise?.open == null
                      ? null
                      : () => {
                          const at = row.promise?.open;
                          if (at != null)
                            navigation.navigate("AvalonChat", {
                              environmentId,
                              orgId,
                              chatId: at.chatId,
                              message: at.messageId,
                            });
                        },
                }}
              />
            ))
          )}
          {!canAddTask ? null : !form.open ? (
            <ListActionRow
              label={form.text ? m(msg("Resume draft")) : m(AVALON_PROMISES.question)}
              onPress={() => form.setOpen(true)}
            />
          ) : (
            <>
              <View className="gap-2 px-4 py-2">
                <AvalonWorkTextField
                  label={m(AVALON_PROMISES.question)}
                  multiline
                  value={form.text}
                  onChangeText={form.setText}
                  disabled={form.busy}
                  hint={m(AVALON_PROMISES.audience)}
                  placeholder={m(AVALON_PROMISES.example)}
                  maxLength={4000}
                />
                {form.text && !form.preview.length ? (
                  <Text className="text-foreground-muted">{m(AVALON_PROMISES.clarify)}</Text>
                ) : null}
                {form.preview.map((line) => (
                  <Text key={line} className="text-foreground">
                    {line}
                  </Text>
                ))}
              </View>
              <ListActionRow
                label={m(AVALON_PROMISES.save)}
                disabled={form.disabled}
                loading={form.busy}
                onPress={() => void form.save()}
              />
              <ListActionRow
                label={form.text ? m(AVALON_PROMISES.saveDraft) : m(msg("Cancel"))}
                disabled={form.busy}
                onPress={() => form.setOpen(false)}
              />
            </>
          )}
          {form.problem ? (
            <Text className="px-4 py-2 text-danger-foreground">{form.problem}</Text>
          ) : null}
          {form.recorded.map((item) => (
            <View key={item.key}>
              <Text className="px-4 py-2 text-foreground">
                {m(msg`Recorded: ${{ title: item.title }}`)}
              </Text>
              <ListActionRow label={m(msg("Correct"))} onPress={() => openTask(item.key)} />
              {item.can?.undoPromise ? (
                <ListActionRow
                  label={m(msg("Undo"))}
                  disabled={form.busy}
                  onPress={() => void form.undo(item)}
                />
              ) : null}
            </View>
          ))}
        </ListSection>
      )}
      {deal.concerns === undefined ? null : (
        <ListSection title={AVALON_DEALS.concernsRaised}>
          {deal.concerns.map((concern) => (
            <ListRowLayout
              key={concern.label}
              label={concern.label}
              {...(concern.heard === undefined
                ? {}
                : { description: AVALON_DEALS.heard(concern.heard) })}
              accessory={
                deal.can.edit ? (
                  <IconButton
                    icon="xmark"
                    accessibilityLabel={AVALON_DEALS.removeConcern(concern.label)}
                    disabled={busy}
                    onPress={() => void change(avalonDealWithoutConcern(deal, concern.label))}
                  />
                ) : null
              }
            />
          ))}
        </ListSection>
      )}

      <ListSection title={AVALON_DEALS.details}>
        <ListRow
          label={named(AVALON_DEALS.clientField)}
          detail={deal.party.title}
          onPress={() =>
            openRecord("AvalonClient", { environmentId, orgId, party: deal.party.key })
          }
        />
        {deal.can.give ? (
          <AvalonDealOwnerRow
            name={avalonWorkName(deal.owner, names)}
            assignees={avalonWorkAssignees({ ...props.directory, orgId, current: deal.owner })}
            disabled={busy}
            onGive={(to) => void change({ key: deal.key, rev: deal.rev, owner: to })}
          />
        ) : (
          <ListRowLayout
            label={AVALON_DEALS.lookedAfterBy}
            detail={avalonWorkName(deal.owner, names)}
          />
        )}
        {deal.source === undefined ? null : (
          <ListRowLayout label={AVALON_DEALS.cameFrom} detail={deal.source} />
        )}
        {deal.can.edit && quotes !== null ? (
          <AvalonDealQuoteRow
            quotes={quotes}
            disabled={busy}
            onPick={(quote) => void change({ key: deal.key, rev: deal.rev, quote })}
            onOpen={
              deal.quote === undefined
                ? undefined
                : { title: deal.quote.title, open: () => deal.quote && openTask(deal.quote.key) }
            }
          />
        ) : deal.quote === undefined ? null : (
          <ListRow
            label={AVALON_DEALS.quote}
            detail={
              deal.quote.accepted ? AVALON_DEALS.quoteAccepted(deal.quote.title) : deal.quote.title
            }
            onPress={() => {
              if (deal.quote !== undefined) openTask(deal.quote.key);
            }}
          />
        )}
        {deal.state !== "lost" || lastStage === null ? null : (
          <ListRowLayout label={AVALON_DEALS.lastStage} detail={lastStage} />
        )}
      </ListSection>

      {page.notes === "" ? null : (
        <ListSection title={AVALON_DEALS.notes}>
          <View className="bg-grouped-card px-4 py-3">
            <Text textRole="body" selectable className="text-foreground">
              {page.notes}
            </Text>
          </View>
        </ListSection>
      )}

      {page.changes.length === 0 ? null : (
        <ListSection title={AVALON_DEALS.activity}>
          <View className="gap-2 bg-grouped-card px-4 py-3">
            {page.changes.map((change) => (
              <View key={change.seq} className="flex-row gap-2">
                <Text textRole="footnote" className="min-w-0 flex-1 text-foreground">
                  {avalonDealChangeText(change, names, now)}
                </Text>
                <Text textRole="footnote" className="shrink-0 text-foreground-muted">
                  {avalonDealChangeWhen(change, now)}
                </Text>
              </View>
            ))}
          </View>
        </ListSection>
      )}
    </>
  );
  if (props.inline) return <View className="gap-4">{content}</View>;
  return (
    <AvalonWorkFrame
      title="Deal"
      onBack={() => navigation.goBack()}
      refresh={{ accessibilityLabel: "Refresh", onPress: props.onRefresh }}
      {...(deal.can.move ? { menus: [moveMenu] } : {})}
    >
      {content}
    </AvalonWorkFrame>
  );
}

/** The stages in order: those reached filled, the current one named in full. */
function DealStrip(props: {
  readonly deal: AvalonDealRow;
  readonly stages: AvalonDealPage["stages"];
}) {
  const strip = avalonDealStrip(props.deal, props.stages);
  const current = strip.find((step) => step.current);
  return (
    <View
      accessible
      accessibilityLabel={`${AVALON_DEALS.stage}: ${current?.name ?? ""}`}
      className="flex-row gap-1 px-2"
    >
      {strip.map((step) => (
        <View key={step.id} className="min-w-0 flex-1 gap-1">
          <View
            className={cn("h-1 rounded-full", step.reached ? "bg-primary" : "bg-subtle-strong")}
          />
          <Text
            textRole="footnote"
            numberOfLines={1}
            className={step.current ? "font-t3-medium text-foreground" : "text-foreground-muted"}
          >
            {step.name}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** A follow-up of ours, linked to the deal: what, and the day if there is one. */
function AddStep(
  props: AvalonWorkTarget & {
    readonly deal: AvalonDealRow;
    readonly names: AvalonWorkDirectory["names"];
    readonly now: Date;
  },
) {
  const send = useAvalonDealSend(props);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [day, setDay] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [requestId, setRequestId] = useState(uuidv4);
  if (!open)
    return <ListActionRow icon="plus" label={AVALON_DEALS.addStep} onPress={() => setOpen(true)} />;
  const close = () => {
    setTitle("");
    setDay(null);
    setProblem(null);
    setRequestId(uuidv4());
    setOpen(false);
  };
  const add = async () => {
    if (busy || title.trim() === "") return;
    setBusy(true);
    setProblem(null);
    const outcome = await send.step(
      props.deal.key,
      { title: title.trim(), ...(day === null ? {} : { dueAt: day, dueAllDay: true }) },
      requestId,
    );
    setBusy(false);
    if (!outcome.ok) return setProblem(outcome.problem);
    close();
  };
  return (
    <>
      <View className="bg-grouped-card">
        <AvalonWorkTextField
          label={AVALON_DEALS.nextStep}
          value={title}
          autoFocus
          maxLength={280}
          disabled={busy}
          onChangeText={setTitle}
        />
      </View>
      <AvalonDayField
        label={AVALON_WORK_NEW_COPY.dueLabel}
        day={day}
        zone={props.names.zone}
        now={props.now}
        disabled={busy}
        onPick={setDay}
      />
      {problem === null ? null : (
        <View className="bg-grouped-card px-4 py-2">
          <Text textRole="footnote" className="text-danger-foreground">
            {problem}
          </Text>
        </View>
      )}
      <ListActionRow
        icon="plus"
        label={AVALON_DEALS.addStep}
        loading={busy}
        disabled={title.trim() === ""}
        onPress={() => void add()}
      />
      <ListActionRow label="Cancel" disabled={busy} onPress={close} />
    </>
  );
}
