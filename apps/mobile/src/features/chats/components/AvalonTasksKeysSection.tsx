import { useAtomValue } from "@effect/atom-react";
import { avalonFailureText, AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_TASKS_KEY_LABEL_MAX,
  AVALON_TASKS_KEY_REACHES,
  AVALON_TASKS_KEYS_COPY,
  avalonTasksKeyGuide,
  avalonTasksKeyLabelCheck,
  avalonTasksKeyRemoveCopy,
  avalonTasksKeyRows,
  type AvalonTasksKeyRow,
} from "@t3tools/client-runtime/avalon/avalonTasksKeys";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonTasksKeyReach,
  AvalonTasksKeysIssueResult,
} from "@t3tools/contracts/avalonTasksKey";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { ErrorBanner } from "../../../components/ui/ErrorBanner";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { ListToggleRow } from "../../../components/ui/ListToggleRow";
import { Notice } from "../../../components/ui/Notice";
import { Sheet } from "../../../components/ui/Sheet";
import { tryCopyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentSession } from "../../../state/session";
import { useAtomCommand } from "../../../state/use-atom-command";
import { avalonClient } from "../state/avalonClient";
import { AvalonScrollView } from "./AvalonScrollView";
import { useAvalonSheetTyping } from "./AvalonSheetTyping";
import { useAvalonShownOnce } from "../state/useAvalonShownOnce";
import { avalonTasksKeySheetView } from "./avalonTasksKeysSheet";

interface AvalonTasksKeysTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly personId: AvalonPersonId;
}

/**
 * A person's MCP keys on their phone profile. Mirrors Web `AvalonTasksKeysSection`:
 * list, make one (with once-only secret & MCP client setup snippets), setup guide, and remove.
 */
export function AvalonTasksKeysSection(
  props: AvalonTasksKeysTarget & {
    /** Null on your own profile; the holder's name on someone else's. */
    readonly holder: string | null;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const cancel = gt`Cancel`;
  const { environmentId, orgId, personId, holder } = props;
  const query = avalonClient.tasksKeys({ environmentId, input: { orgId, personId } });
  const result = useAtomValue(query);
  const canMake = useAtomValue(avalonClient.tasksKeyIssue.permissionAtom(environmentId));
  const canRemove = useAtomValue(avalonClient.tasksKeyRevoke.permissionAtom(environmentId));
  const revoke = useAtomCommand(avalonClient.tasksKeyRevoke, { reportFailure: false });
  const connection = Option.getOrNull(
    useAtomValue(environmentSession.preparedConnectionValueAtom(environmentId)),
  );
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [making, setMaking] = useState(false);
  const [shown, setShown] = useState(false);
  const [guiding, setGuiding] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const listed = Option.getOrNull(AsyncResult.value(result));
  const keys = listed?.keys ?? null;
  const live = keys?.filter((key) => !removed.has(key.sessionId)) ?? null;
  const rows = live === null ? null : avalonTasksKeyRows(live, undefined, m);
  const refresh = () => appAtomRegistry.refresh(query);
  const guide =
    holder === null && listed !== null
      ? avalonTasksKeyGuide({
          origin: listed.origin,
          httpBaseUrl: connection?.httpBaseUrl ?? null,
          device: "phone",
        })
      : undefined;

  const remove = async (row: AvalonTasksKeyRow) => {
    setProblem(null);
    setRemoved((held) => new Set(held).add(row.sessionId));
    const outcome = await revoke({ environmentId, input: { orgId, sessionId: row.sessionId } });
    if (!AsyncResult.isSuccess(outcome)) {
      setRemoved((held) => {
        const next = new Set(held);
        next.delete(row.sessionId);
        return next;
      });
      setProblem(
        avalonFailureText(
          squashAtomCommandFailure(outcome),
          AVALON_TASKS_KEYS_COPY.removeFailed,
          { gone: AVALON_TASKS_KEYS_COPY.removeGone },
          m,
        ),
      );
    }
    refresh();
  };

  const confirmRemove = (row: AvalonTasksKeyRow) => {
    const removal = avalonTasksKeyRemoveCopy(row.label, holder);
    Dialog.alert(
      removal.title,
      removal.detail,
      [
        { text: cancel, style: "cancel" },
        {
          text: removal.confirm,
          style: "destructive",
          onPress: () => {
            void remove(row);
          },
        },
      ],
      { cancelable: true },
    );
  };

  const hasKeys = rows !== null && rows.length > 0;
  // Someone else's keys show only once they have some.
  if (holder !== null && !hasKeys) return null;
  // Most people never use one, so your own section stays folded until you have a key or ask.
  const folded = holder === null && !hasKeys && !shown;
  const mayMake = holder === null && canMake;

  return (
    <View className="gap-2">
      <ListSection
        {...(folded ? {} : { title: AVALON_TASKS_KEYS_COPY.title })}
        footer={
          folded
            ? undefined
            : holder === null
              ? AVALON_TASKS_KEYS_COPY.intro
              : AVALON_TASKS_KEYS_COPY.theirsIntro(holder)
        }
      >
        {folded ? (
          <ListActionRow
            label={AVALON_TASKS_KEYS_COPY.title}
            description={AVALON_TASKS_KEYS_COPY.foldedDetail}
            icon="terminal"
            onPress={() => setShown(true)}
          />
        ) : (
          <>
            {guide === undefined ? null : (
              <ListActionRow
                label={AVALON_TASKS_KEYS_COPY.setupHow}
                description={
                  guide === null
                    ? AVALON_TASKS_KEYS_COPY.addressMissing
                    : AVALON_TASKS_KEYS_COPY.setupDetail
                }
                icon="terminal"
                onPress={() => setGuiding(true)}
              />
            )}
            {rows === null ? (
              AsyncResult.isFailure(result) ? (
                <View className="gap-2 border-t border-border-subtle px-4 py-3">
                  <ErrorBanner message={AVALON_TASKS_KEYS_COPY.loadFailed} />
                  <Button tone="secondary" size="compact" label={AVALON_RETRY} onPress={refresh} />
                </View>
              ) : (
                <View className="items-center border-t border-border-subtle py-4">
                  <AppActivityIndicator />
                </View>
              )
            ) : rows.length === 0 ? (
              <View className={guide === undefined ? undefined : "border-t border-border-subtle"}>
                <ListRowLayout label={AVALON_TASKS_KEYS_COPY.none} />
              </View>
            ) : (
              rows.map((row, index) => (
                <View
                  key={row.sessionId}
                  className={
                    index > 0 || guide !== undefined ? "border-t border-border-subtle" : undefined
                  }
                >
                  <ListRowLayout
                    label={row.label}
                    description={`${row.reach} · ${row.line}`}
                    accessory={
                      canRemove && row.canRemove ? (
                        <Button
                          tone="text"
                          size="compact"
                          label={AVALON_TASKS_KEYS_COPY.remove}
                          accessibilityLabel={`${AVALON_TASKS_KEYS_COPY.remove} ${row.label}`}
                          onPress={() => confirmRemove(row)}
                        />
                      ) : undefined
                    }
                  />
                </View>
              ))
            )}
            {mayMake ? (
              <View className="border-t border-border-subtle">
                <ListActionRow
                  label={AVALON_TASKS_KEYS_COPY.make}
                  icon="plus"
                  disabled={rows === null}
                  onPress={() => setMaking(true)}
                />
              </View>
            ) : null}
          </>
        )}
      </ListSection>
      {problem === null ? null : <ErrorBanner message={problem} />}
      {guiding && guide !== undefined ? (
        <AvalonTasksKeyGuideSheet
          guide={guide}
          onMake={
            mayMake && rows?.length === 0
              ? () => {
                  setGuiding(false);
                  setMaking(true);
                }
              : null
          }
          onClose={() => setGuiding(false)}
        />
      ) : null}
      {making ? (
        <AvalonTasksKeyMakeSheet
          environmentId={environmentId}
          orgId={orgId}
          httpBaseUrl={connection?.httpBaseUrl ?? null}
          onMade={refresh}
          onClose={() => setMaking(false)}
        />
      ) : null}
    </View>
  );
}

function AvalonTasksKeyMakeSheet(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly httpBaseUrl: string | null;
  readonly onMade: () => void;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const typing = useAvalonSheetTyping();
  const issue = useAtomCommand(avalonClient.tasksKeyIssue, { reportFailure: false });
  const [made, setMade] = useState<AvalonTasksKeysIssueResult | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [label, setLabel] = useState("");
  const [reach, setReach] = useState<AvalonTasksKeyReach>("spaces");
  const [answerCards, setAnswerCards] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const checked = avalonTasksKeyLabelCheck(label);

  const make = async () => {
    if (!checked.ok || busy) return;
    setBusy(true);
    setProblem(null);
    const outcome = await issue({
      environmentId: props.environmentId,
      input: {
        orgId: props.orgId,
        label: checked.label,
        reach,
        ...(reach === "everything" && answerCards ? { answerCards: true } : {}),
        untilSeen: true,
      },
    });
    setBusy(false);
    if (AsyncResult.isSuccess(outcome)) {
      setMade(outcome.value);
      setCopiedSecret(false);
      props.onMade();
    } else {
      setProblem(
        avalonFailureText(
          squashAtomCommandFailure(outcome),
          AVALON_TASKS_KEYS_COPY.makeFailed,
          undefined,
          m,
        ),
      );
    }
  };

  const view = avalonTasksKeySheetView({
    made,
    httpBaseUrl: props.httpBaseUrl,
    copiedSecret,
    busy,
  });

  const once = useAvalonShownOnce({
    what: "key",
    unsaved: view.unsavedSecret,
    over: made === null,
    receipt:
      made?.unseenUntil === undefined
        ? null
        : {
            environmentId: props.environmentId,
            input: { orgId: props.orgId, what: { _tag: "key", sessionId: made.key.sessionId } },
            until: made.unseenUntil,
          },
  });
  const closeMade = () => once.close(props.onClose);

  return (
    <Sheet
      title={
        made === null
          ? AVALON_TASKS_KEYS_COPY.makeTitle
          : AVALON_TASKS_KEYS_COPY.madeTitle(made.key.label)
      }
      dismissDisabled={busy}
      {...(once.asks ? { onCloseRequest: closeMade } : {})}
      onClose={props.onClose}
    >
      <AvalonScrollView
        className="flex-1"
        {...typing}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 16 }}
      >
        {once.notice === null ? null : <ErrorBanner message={once.notice} />}
        {made === null ? (
          <>
            <Text textRole="body" className="text-foreground-muted">
              {AVALON_TASKS_KEYS_COPY.intro}
            </Text>
            <ListSection
              title={AVALON_TASKS_KEYS_COPY.labelLabel}
              footer={AVALON_TASKS_KEYS_COPY.labelHint}
            >
              <TextInput
                accessibilityLabel={AVALON_TASKS_KEYS_COPY.labelLabel}
                value={label}
                maxLength={AVALON_TASKS_KEY_LABEL_MAX}
                autoCapitalize="sentences"
                autoCorrect={false}
                autoFocus
                editable={!busy}
                onChangeText={(value) => {
                  setLabel(value);
                  setProblem(null);
                }}
                className="min-h-11 px-4 py-3 font-sans text-base text-foreground"
              />
            </ListSection>
            <ListSection
              title={AVALON_TASKS_KEYS_COPY.reachTitle}
              footer={AVALON_TASKS_KEYS_COPY.reachFixed}
            >
              {AVALON_TASKS_KEY_REACHES.map((choice, index) => {
                const selected = reach === choice.reach;
                return (
                  <Pressable
                    key={choice.reach}
                    disabled={busy}
                    accessibilityRole="radio"
                    accessibilityState={{ selected, disabled: busy }}
                    onPress={() => {
                      setReach(choice.reach);
                      if (choice.reach !== "everything") setAnswerCards(false);
                    }}
                    className={
                      index > 0
                        ? "min-h-11 flex-row items-center justify-between gap-3 border-t border-border-subtle px-4 py-3 active:opacity-70"
                        : "min-h-11 flex-row items-center justify-between gap-3 px-4 py-3 active:opacity-70"
                    }
                  >
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text textRole="body" className="font-t3-medium text-foreground">
                        {choice.label}
                      </Text>
                      <Text textRole="footnote" className="text-foreground-muted">
                        {choice.hint}
                      </Text>
                    </View>
                    {selected ? (
                      <SymbolView
                        name="checkmark.circle.fill"
                        size={20}
                        tintColorClassName="accent-foreground"
                      />
                    ) : null}
                  </Pressable>
                );
              })}
              {reach === "everything" ? (
                <View className="border-t border-border-subtle">
                  <ListToggleRow
                    label={m(AVALON_TASKS_KEYS_COPY.answerCards)}
                    value={answerCards}
                    disabled={busy}
                    onValueChange={setAnswerCards}
                  />
                </View>
              ) : null}
            </ListSection>
            {problem === null ? null : <ErrorBanner message={problem} />}
            <Button
              tone="primary"
              fullWidth
              label={AVALON_TASKS_KEYS_COPY.create}
              loading={busy}
              disabled={!checked.ok || busy}
              onPress={() => void make()}
            />
          </>
        ) : view.panel === null ? (
          <>
            <Text textRole="body" className="font-t3-medium text-foreground">
              {view.reachLabel}
            </Text>
            <Text textRole="footnote" className="text-foreground-muted">
              {AVALON_TASKS_KEYS_COPY.once}
            </Text>
            <CopyBlock
              label={AVALON_TASKS_KEYS_COPY.keyLabel}
              value={view.secret ?? made.secret}
              onCopied={() => setCopiedSecret(true)}
            />
            <Notice message={AVALON_TASKS_KEYS_COPY.addressUnknown} />
            <Button
              tone="primary"
              fullWidth
              label={AVALON_TASKS_KEYS_COPY.done}
              onPress={closeMade}
            />
          </>
        ) : (
          <>
            <Text textRole="body" className="font-t3-medium text-foreground">
              {view.panel.reach}
            </Text>
            {view.panel.lines.map((line) => (
              <Text key={line} textRole="footnote" className="text-foreground-muted">
                {line}
              </Text>
            ))}
            <CopyBlock
              label={AVALON_TASKS_KEYS_COPY.keyLabel}
              value={view.panel.secret}
              onCopied={() => setCopiedSecret(true)}
            />
            <CopyBlock label={AVALON_TASKS_KEYS_COPY.addressLabel} value={view.panel.address} />
            {view.panel.addressNote === null ? null : <Notice message={view.panel.addressNote} />}
            <Text textRole="headline" className="pt-1 font-t3-semibold text-foreground">
              {AVALON_TASKS_KEYS_COPY.setupTitle}
            </Text>
            {view.panel.setups.map((setup) => (
              <CopyBlock
                key={setup.agent}
                label={setup.agent}
                hint={setup.where}
                value={setup.text}
                onCopied={() => setCopiedSecret(true)}
              />
            ))}
            <Button
              tone="primary"
              fullWidth
              label={AVALON_TASKS_KEYS_COPY.done}
              onPress={closeMade}
            />
          </>
        )}
      </AvalonScrollView>
    </Sheet>
  );
}

function AvalonTasksKeyGuideSheet(props: {
  readonly guide: ReturnType<typeof avalonTasksKeyGuide>;
  readonly onMake: (() => void) | null;
  readonly onClose: () => void;
}) {
  const { guide } = props;
  return (
    <Sheet title={AVALON_TASKS_KEYS_COPY.setupTitle} onClose={props.onClose}>
      <AvalonScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 16 }}
      >
        <Text textRole="footnote" className="text-foreground-muted">
          {AVALON_TASKS_KEYS_COPY.standIn}
        </Text>
        {guide === null ? (
          <ErrorBanner message={AVALON_TASKS_KEYS_COPY.addressUnknown} />
        ) : (
          <>
            <CopyBlock label={AVALON_TASKS_KEYS_COPY.addressLabel} value={guide.address} />
            {guide.addressNote === null ? null : <Notice message={guide.addressNote} />}
            {guide.setups.map((setup) => (
              <CopyBlock
                key={setup.agent}
                label={setup.agent}
                hint={setup.where}
                value={setup.text}
              />
            ))}
            <Text textRole="footnote" className="text-foreground-muted">
              {AVALON_TASKS_KEYS_COPY.check}
            </Text>
          </>
        )}
        {props.onMake === null ? null : (
          <Button
            tone="primary"
            fullWidth
            label={AVALON_TASKS_KEYS_COPY.makeTitle}
            onPress={props.onMake}
          />
        )}
        <Button
          tone="secondary"
          fullWidth
          label={AVALON_TASKS_KEYS_COPY.done}
          onPress={props.onClose}
        />
      </AvalonScrollView>
    </Sheet>
  );
}

function CopyBlock(props: {
  readonly label: string;
  readonly hint?: string;
  readonly value: string;
  readonly onCopied?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <ListSection title={props.label} footer={props.hint}>
      <View className="gap-2.5 px-4 py-3">
        <Text selectable textRole="footnote" className="font-mono text-foreground">
          {props.value}
        </Text>
        <View className="flex-row justify-end">
          <Button
            tone="secondary"
            size="compact"
            icon={copied ? "checkmark" : "doc.on.doc"}
            label={copied ? AVALON_TASKS_KEYS_COPY.copied : AVALON_TASKS_KEYS_COPY.copy}
            accessibilityLabel={`${AVALON_TASKS_KEYS_COPY.copy} ${props.label}`}
            onPress={() => {
              void tryCopyTextWithHaptic(props.value, { target: props.label }).then((ok) => {
                if (ok) {
                  setCopied(true);
                  props.onCopied?.();
                }
              });
            }}
          />
        </View>
      </View>
    </ListSection>
  );
}
