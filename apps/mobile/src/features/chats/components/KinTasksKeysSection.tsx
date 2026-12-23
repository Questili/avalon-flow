import { useAtomValue } from "@effect/atom-react";
import { kinFailureText, KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import {
  KIN_TASKS_KEY_LABEL_MAX,
  KIN_TASKS_KEY_REACHES,
  KIN_TASKS_KEYS_COPY,
  kinTasksKeyGuide,
  kinTasksKeyLabelCheck,
  kinTasksKeyMade,
  kinTasksKeyRemoveCopy,
  kinTasksKeyRows,
  type KinTasksKeyRow,
} from "@t3tools/client-runtime/kin/kinTasksKeys";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  KinOrgId,
  KinPersonId,
  KinTasksKeyReach,
  KinTasksKeysIssueResult,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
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
import { kinClient } from "../state/kinClient";
import { KinScrollView } from "./KinScrollView";

interface KinTasksKeysTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly personId: KinPersonId;
}

/**
 * A person's MCP keys on their phone profile. Mirrors Web `KinTasksKeysSection`:
 * list, make one (with once-only secret & MCP client setup snippets), setup guide, and remove.
 */
export function KinTasksKeysSection(
  props: KinTasksKeysTarget & {
    /** Null on your own profile; the holder's name on someone else's. */
    readonly holder: string | null;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const cancel = gt`Cancel`;
  const { environmentId, orgId, personId, holder } = props;
  const query = kinClient.tasksKeys({ environmentId, input: { orgId, personId } });
  const result = useAtomValue(query);
  const canMake = useAtomValue(kinClient.tasksKeyIssue.permissionAtom(environmentId));
  const canRemove = useAtomValue(kinClient.tasksKeyRevoke.permissionAtom(environmentId));
  const revoke = useAtomCommand(kinClient.tasksKeyRevoke, { reportFailure: false });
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
  const rows = live === null ? null : kinTasksKeyRows(live, undefined, m);
  const refresh = () => appAtomRegistry.refresh(query);
  const guide =
    holder === null && listed !== null
      ? kinTasksKeyGuide({
          origin: listed.origin,
          httpBaseUrl: connection?.httpBaseUrl ?? null,
          device: "phone",
        })
      : undefined;

  const remove = async (row: KinTasksKeyRow) => {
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
        kinFailureText(
          squashAtomCommandFailure(outcome),
          KIN_TASKS_KEYS_COPY.removeFailed,
          { gone: KIN_TASKS_KEYS_COPY.removeGone },
          m,
        ),
      );
    }
    refresh();
  };

  const confirmRemove = (row: KinTasksKeyRow) => {
    const removal = kinTasksKeyRemoveCopy(row.label, holder);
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
        {...(folded ? {} : { title: KIN_TASKS_KEYS_COPY.title })}
        footer={
          folded
            ? undefined
            : holder === null
              ? KIN_TASKS_KEYS_COPY.intro
              : KIN_TASKS_KEYS_COPY.theirsIntro(holder)
        }
      >
        {folded ? (
          <ListActionRow
            label={KIN_TASKS_KEYS_COPY.title}
            description={KIN_TASKS_KEYS_COPY.foldedDetail}
            icon="terminal"
            onPress={() => setShown(true)}
          />
        ) : (
          <>
            {guide === undefined ? null : (
              <ListActionRow
                label={KIN_TASKS_KEYS_COPY.setupHow}
                description={
                  guide === null
                    ? KIN_TASKS_KEYS_COPY.addressMissing
                    : KIN_TASKS_KEYS_COPY.setupDetail
                }
                icon="terminal"
                onPress={() => setGuiding(true)}
              />
            )}
            {rows === null ? (
              AsyncResult.isFailure(result) ? (
                <View className="gap-2 border-t border-border-subtle px-4 py-3">
                  <ErrorBanner message={KIN_TASKS_KEYS_COPY.loadFailed} />
                  <Button tone="secondary" size="compact" label={KIN_RETRY} onPress={refresh} />
                </View>
              ) : (
                <View className="items-center border-t border-border-subtle py-4">
                  <AppActivityIndicator />
                </View>
              )
            ) : rows.length === 0 ? (
              <View className={guide === undefined ? undefined : "border-t border-border-subtle"}>
                <ListRowLayout label={KIN_TASKS_KEYS_COPY.none} />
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
                          label={KIN_TASKS_KEYS_COPY.remove}
                          accessibilityLabel={`${KIN_TASKS_KEYS_COPY.remove} ${row.label}`}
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
                  label={KIN_TASKS_KEYS_COPY.make}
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
        <KinTasksKeyGuideSheet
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
        <KinTasksKeyMakeSheet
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

function KinTasksKeyMakeSheet(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly httpBaseUrl: string | null;
  readonly onMade: () => void;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const issue = useAtomCommand(kinClient.tasksKeyIssue, { reportFailure: false });
  const [made, setMade] = useState<KinTasksKeysIssueResult | null>(null);
  const [label, setLabel] = useState("");
  const [reach, setReach] = useState<KinTasksKeyReach>("spaces");
  const [answerCards, setAnswerCards] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const checked = kinTasksKeyLabelCheck(label);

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
      },
    });
    setBusy(false);
    if (AsyncResult.isSuccess(outcome)) {
      setMade(outcome.value);
      props.onMade();
    } else {
      setProblem(
        kinFailureText(
          squashAtomCommandFailure(outcome),
          KIN_TASKS_KEYS_COPY.makeFailed,
          undefined,
          m,
        ),
      );
    }
  };

  const panel =
    made === null || props.httpBaseUrl === null
      ? null
      : kinTasksKeyMade({
          key: made.key,
          secret: made.secret,
          origin: made.origin,
          httpBaseUrl: props.httpBaseUrl,
          device: "phone",
        });

  return (
    <Sheet
      title={
        made === null
          ? KIN_TASKS_KEYS_COPY.makeTitle
          : KIN_TASKS_KEYS_COPY.madeTitle(made.key.label)
      }
      dismissDisabled={busy}
      onClose={props.onClose}
    >
      <KinScrollView
        className="flex-1"
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 16 }}
      >
        {made === null ? (
          <>
            <Text textRole="body" className="text-foreground-muted">
              {KIN_TASKS_KEYS_COPY.intro}
            </Text>
            <ListSection
              title={KIN_TASKS_KEYS_COPY.labelLabel}
              footer={KIN_TASKS_KEYS_COPY.labelHint}
            >
              <TextInput
                accessibilityLabel={KIN_TASKS_KEYS_COPY.labelLabel}
                value={label}
                maxLength={KIN_TASKS_KEY_LABEL_MAX}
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
              title={KIN_TASKS_KEYS_COPY.reachTitle}
              footer={KIN_TASKS_KEYS_COPY.reachFixed}
            >
              {KIN_TASKS_KEY_REACHES.map((choice, index) => {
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
                    label={m(KIN_TASKS_KEYS_COPY.answerCards)}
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
              label={KIN_TASKS_KEYS_COPY.create}
              loading={busy}
              disabled={!checked.ok || busy}
              onPress={() => void make()}
            />
          </>
        ) : panel === null ? (
          <>
            <ErrorBanner message={KIN_TASKS_KEYS_COPY.dropped} />
            <Button
              tone="secondary"
              fullWidth
              label={KIN_TASKS_KEYS_COPY.done}
              onPress={props.onClose}
            />
          </>
        ) : (
          <>
            <Text textRole="body" className="font-t3-medium text-foreground">
              {panel.reach}
            </Text>
            {panel.lines.map((line) => (
              <Text key={line} textRole="footnote" className="text-foreground-muted">
                {line}
              </Text>
            ))}
            <CopyBlock label={KIN_TASKS_KEYS_COPY.keyLabel} value={panel.secret} />
            <CopyBlock label={KIN_TASKS_KEYS_COPY.addressLabel} value={panel.address} />
            {panel.addressNote === null ? null : <Notice message={panel.addressNote} />}
            <Text textRole="headline" className="pt-1 font-t3-semibold text-foreground">
              {KIN_TASKS_KEYS_COPY.setupTitle}
            </Text>
            {panel.setups.map((setup) => (
              <CopyBlock
                key={setup.agent}
                label={setup.agent}
                hint={setup.where}
                value={setup.text}
              />
            ))}
            <Button
              tone="primary"
              fullWidth
              label={KIN_TASKS_KEYS_COPY.done}
              onPress={props.onClose}
            />
          </>
        )}
      </KinScrollView>
    </Sheet>
  );
}

function KinTasksKeyGuideSheet(props: {
  readonly guide: ReturnType<typeof kinTasksKeyGuide>;
  readonly onMake: (() => void) | null;
  readonly onClose: () => void;
}) {
  const { guide } = props;
  return (
    <Sheet title={KIN_TASKS_KEYS_COPY.setupTitle} onClose={props.onClose}>
      <KinScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 16 }}
      >
        <Text textRole="footnote" className="text-foreground-muted">
          {KIN_TASKS_KEYS_COPY.standIn}
        </Text>
        {guide === null ? (
          <ErrorBanner message={KIN_TASKS_KEYS_COPY.addressUnknown} />
        ) : (
          <>
            <CopyBlock label={KIN_TASKS_KEYS_COPY.addressLabel} value={guide.address} />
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
              {KIN_TASKS_KEYS_COPY.check}
            </Text>
          </>
        )}
        {props.onMake === null ? null : (
          <Button
            tone="primary"
            fullWidth
            label={KIN_TASKS_KEYS_COPY.makeTitle}
            onPress={props.onMake}
          />
        )}
        <Button
          tone="secondary"
          fullWidth
          label={KIN_TASKS_KEYS_COPY.done}
          onPress={props.onClose}
        />
      </KinScrollView>
    </Sheet>
  );
}

function CopyBlock(props: {
  readonly label: string;
  readonly hint?: string;
  readonly value: string;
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
            label={copied ? KIN_TASKS_KEYS_COPY.copied : KIN_TASKS_KEYS_COPY.copy}
            accessibilityLabel={`${KIN_TASKS_KEYS_COPY.copy} ${props.label}`}
            onPress={() => {
              void tryCopyTextWithHaptic(props.value, { target: props.label }).then((ok) => {
                if (ok) setCopied(true);
              });
            }}
          />
        </View>
      </View>
    </ListSection>
  );
}
