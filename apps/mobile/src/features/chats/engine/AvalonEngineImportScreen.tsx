import { AVALON_ENGINE_IMPORT_COPY } from "@t3tools/client-runtime/avalon/engine/importCopy";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  useAvalonImport,
  useAvalonImportRuns,
  type AvalonImportCalls,
} from "@t3tools/client-runtime/avalon/engine/importing";
import {
  AVALON_IMPORT_FILE,
  avalonImportLeftOut,
  avalonImportSums,
  type AvalonImportGiven,
} from "@t3tools/client-runtime/avalon/engine/importFile";
import { avalonImportSpaces } from "@t3tools/client-runtime/avalon/engine/transfer";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { avalonListed } from "@t3tools/client-runtime/avalon/avalonList";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import { AVALON_FORM_DISCARD } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type { AvalonEngineCard } from "@t3tools/contracts/avalonEngine";
import {
  AVALON_ENGINE_TRANSFER_MAX_ROWS,
  type AvalonEngineTransferCheckInput,
  type AvalonEngineTransferSource,
  type AvalonEngineTransferUndone,
} from "@t3tools/contracts/avalonEngineTransfer";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { SecretTextInput } from "../../../components/ui/SecretTextInput";
import { AvalonWorkFrame, AvalonWorkTextField } from "../components/AvalonWorkPieces";
import { useAvalonPreventRemove } from "../avalonFormNavigation";
import { avalonHaptics } from "../avalonHaptics";
import { targetOf } from "../components/AvalonFormShell";
import { avalonHookApp } from "../state/avalonHookApp";
import { importCalls, useEngineMayImport } from "./importCalls";
import { useAvalonHostAt } from "../state/useAvalonHost";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { pickEngineImportFile } from "./engineImportFile";
import {
  engineImportConfirmChooseAnother,
  engineImportExitGuard,
  engineImportHandleBeforeRemove,
} from "./engineImportGuards";
import { avalonImportGiven, type AvalonImportFrom } from "./importFile";
import { EngineImportReview, PickRow } from "./EngineImportReview";
import { engineLocale } from "./enginePage";
import { EngineWaiting } from "./EngineWaiting";
import { useAvalonEngineSpaces } from "./useAvalonEngine";

/** Whether this phone may bring records into a Space. */
type Params = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly space: string;
  /** The kind of record to start on. */
  readonly kind?: string;
  /** A file already in hand, and what it is called. */
  readonly name?: string;
  readonly file?: AvalonImportFrom;
};

/** Brings a file's rows, or rows copied from a spreadsheet, into a Space, and takes them back. */
export function AvalonEngineImportScreen({ route }: StaticScreenProps<Params>) {
  const target = targetOf(route.params);
  return target === null ? <Gone /> : <Load target={target} params={route.params} />;
}

function Gone() {
  const navigation = useNavigation();
  const m = useMessages();
  return (
    <AvalonWorkFrame title={m(AVALON_SPACE_COPY.gone)} onBack={() => navigation.goBack()}>
      <EmptyState
        variant="plain"
        title={m(AVALON_SPACE_COPY.gone)}
        detail={m(AVALON_SPACE_COPY.goneDetail)}
      />
    </AvalonWorkFrame>
  );
}

function Load({ params, target }: { readonly target: AvalonWorkTarget; readonly params: Params }) {
  const gt = useGT();
  const spaces = useAvalonEngineSpaces(target);
  if (spaces._tag !== "ready")
    return <EngineWaiting state={spaces} title={gt`Import`} onRetry={spaces.refresh} />;
  const card = spaces.value.spaces.find((one) => one.space === params.space);
  return card === undefined ? (
    <Gone />
  ) : (
    <Import
      target={target}
      spaces={avalonImportSpaces(card, spaces.value.spaces)}
      kind={params.kind}
      given={
        params.file === undefined || params.name === undefined
          ? undefined
          : avalonImportGiven(target, params.name, params.file)
      }
    />
  );
}

function Import(props: {
  readonly target: AvalonWorkTarget;
  readonly spaces: ReadonlyArray<AvalonEngineCard>;
  readonly kind: string | undefined;
  readonly given: AvalonImportGiven | undefined;
}) {
  const { spaces, target } = props;
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const online = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
  const may = useEngineMayImport(target.environmentId);
  const calls = importCalls(target.environmentId);
  const importing = useAvalonImport({
    orgId: target.orgId,
    spaces,
    kind: props.kind,
    given: props.given,
    online: online && may,
    calls,
    newId: avalonHookApp.newId,
  });
  const {
    applied,
    blocked,
    book,
    busy,
    canApply,
    into: space,
    kinds,
    locked,
    picked,
    problem,
    recheckFailed,
    review,
    stale,
    undone,
  } = importing;
  const [pastedText, setPastedText] = useState("");
  const locale = useLocale();
  const list = (words: ReadonlyArray<string>) => avalonListed(words, locale, m);
  const said = (sums: ReturnType<typeof avalonImportSums>) =>
    list(sums.each.map(({ count, label }) => m(AVALON_IMPORT_FILE.sum(count, label))));
  const ready = review !== null && !stale && review.check.ready;
  const coming =
    review === null ? null : avalonImportSums({ ...review.check, added: review.check.willAdd });
  const leftOut = review === null || stale ? [] : avalonImportLeftOut(review.check);
  const exitGuard = engineImportExitGuard({
    pastedText,
    hasReview: review !== null,
    hasBook: book !== null,
    hasApplied: applied !== null,
    isLocked: locked !== null,
    busy,
  });
  const guardExit = exitGuard !== "none";
  // Guard unsaved pasted rows, active reviews, and in-flight imports against accidental dismissal.
  useAvalonPreventRemove(guardExit, ({ data }) => {
    engineImportHandleBeforeRemove({
      guard: exitGuard,
      onDispatch: () => navigation.dispatch(data.action),
      onAlertImporting: (onConfirmLeave) =>
        Dialog.alert(
          gt`Import still running`,
          gt`Your records are still being added. Leave anyway? You can check the result under Earlier imports.`,
          [
            { text: gt`Stay`, style: "cancel" },
            { text: gt`Leave`, style: "destructive", onPress: onConfirmLeave },
          ],
          { cancelable: true },
        ),
      onAlertDiscard: (onConfirmLeave) =>
        Dialog.alert(
          AVALON_FORM_DISCARD.title,
          undefined,
          [
            { text: AVALON_FORM_DISCARD.keep, style: "cancel" },
            { text: AVALON_FORM_DISCARD.discard, style: "destructive", onPress: onConfirmLeave },
          ],
          { cancelable: true },
        ),
    });
  });

  const startOver = () => {
    setPastedText("");
    importing.startOver();
  };
  const chooseAnotherFile = () => {
    engineImportConfirmChooseAnother({
      hasReview: review !== null,
      pastedText,
      onDiscard: startOver,
      confirm: (onConfirm) =>
        void Dialog.confirm({
          title: gt`Choose another file?`,
          message: gt`Your column matches, fixes, and row choices for this file will be lost.`,
          confirmText: gt`Discard`,
          destructive: true,
          onConfirm,
        }),
    });
  };
  const apply = async () => {
    if (await importing.apply()) avalonHaptics.success();
    else avalonHaptics.error();
  };
  const undo = (batch: string, label: string) =>
    void Dialog.confirm({
      title: m(AVALON_ENGINE_IMPORT_COPY.undoAsk(label)),
      message: m(AVALON_ENGINE_IMPORT_COPY.undoDetail),
      confirmText: gt`Undo import`,
      destructive: true,
      onConfirm: () =>
        void importing.undo(batch).then((done) => {
          if (done) avalonHaptics.success();
          else avalonHaptics.error();
        }),
    });

  if (kinds.length === 0)
    return (
      <AvalonWorkFrame title={gt`Import`} onBack={() => navigation.goBack()}>
        <EmptyState
          variant="plain"
          title={gt`You can't add records here`}
          detail={gt`An owner can give you a role that adds them.`}
        />
      </AvalonWorkFrame>
    );
  return (
    <AvalonWorkFrame
      form
      title={gt`Import into ${{ name: space.name }}`}
      onBack={() => navigation.goBack()}
      guardBack={guardExit}
      showTop={problem}
    >
      {online ? null : <Notice message={m(AVALON_ENGINE_IMPORT_COPY.offline)} />}
      {may ? null : <Notice message={gt`This phone can't add records. Sign in on it again.`} />}
      {space.paused ? <Notice icon="pause" message={m(AVALON_ENGINE_IMPORT_COPY.paused)} /> : null}
      {problem === null ? null : (
        <Notice tone="danger" message={problem} onDismiss={() => importing.setProblem(null)} />
      )}
      {undone === null ? null : <Undone undone={undone} />}

      {applied !== null ? (
        <ListSection title={gt`Import finished`}>
          <ListRowLayout
            icon="checkmark.circle"
            label={gt`Added ${{ added: said(avalonImportSums(applied)) }}`}
            {...(applied.skipped > 0
              ? { description: gt`Skipped ${{ skipped: applied.skipped }}` }
              : {})}
          />
          <ListActionRow
            icon="arrow.uturn.backward"
            tone="danger"
            label={m(AVALON_ENGINE_IMPORT_COPY.undoThisImport)}
            loading={busy === "undoing"}
            disabled={blocked}
            onPress={() => undo(applied.batch, applied.kindLabel)}
          />
          {importing.given === null ? null : (
            <ListActionRow
              tone="accent"
              label={m(AVALON_IMPORT_FILE.open(space.name))}
              disabled={busy !== null}
              onPress={() =>
                navigation.navigate("AvalonEngine", {
                  environmentId: String(target.environmentId),
                  orgId: String(target.orgId),
                  space: space.space,
                })
              }
            />
          )}
          <ListActionRow
            tone="accent"
            label={gt`Import another`}
            disabled={busy !== null}
            onPress={startOver}
          />
        </ListSection>
      ) : review !== null || book !== null ? (
        <>
          <ListSection>
            <ListRowLayout
              icon="doc.text"
              label={review?.label ?? book?.name ?? ""}
              description={
                review !== null
                  ? review.check.rows === 1
                    ? gt`1 row for ${{ kind: review.check.kindLabel }}`
                    : gt`${{ rows: review.check.rows }} rows for ${{ kind: review.check.kindLabel }}`
                  : busy === "checking"
                    ? gt`Checking…`
                    : m(AVALON_ENGINE_IMPORT_COPY.checkSheetAgain)
              }
            />
            {book === null
              ? null
              : book.sheets.map((sheet) => (
                  <ListChoiceRow
                    key={sheet}
                    label={gt`Sheet: ${{ sheet }}`}
                    selected={sheet === book.sheet}
                    disabled={blocked}
                    onPress={() => void importing.pickSheet(sheet)}
                  />
                ))}
            {recheckFailed ? (
              <ListActionRow
                tone="accent"
                label={m(AVALON_RETRY)}
                disabled={blocked}
                onPress={() => void importing.retryCheck()}
              />
            ) : null}
            <ListActionRow
              tone="accent"
              label={m(AVALON_ENGINE_IMPORT_COPY.chooseAnotherFile)}
              disabled={busy !== null}
              onPress={chooseAnotherFile}
            />
          </ListSection>
          {importing.adds === null ? null : <Notice message={importing.adds} />}
          {review === null ? null : (
            <EngineImportReview
              check={review.check}
              answers={review.answers}
              busy={blocked}
              stale={stale}
              onAnswer={(change) => void importing.answer(change)}
            />
          )}
          <View className="gap-2">
            {leftOut.length === 0 ? null : (
              <Text textRole="footnote" className="px-2 text-foreground">
                {m(
                  AVALON_IMPORT_FILE.leftOut(
                    list(
                      leftOut.map((one) => one.header || m(AVALON_IMPORT_FILE.column(one.number))),
                    ),
                    leftOut.length,
                  ),
                )}
              </Text>
            )}
            <Button
              fullWidth
              tone="primary"
              label={
                !ready || coming === null
                  ? gt`Import`
                  : coming.total === 1
                    ? gt`Import 1 record`
                    : gt`Import ${{ count: coming.total }} records`
              }
              loading={busy === "importing" || busy === "checking"}
              disabled={!canApply}
              onPress={() => void apply()}
            />
            <Text textRole="footnote" className="px-2 text-foreground-muted">
              {busy === "importing"
                ? m(AVALON_ENGINE_IMPORT_COPY.goesOn)
                : busy === "checking"
                  ? gt`Checking every row again…`
                  : recheckFailed
                    ? m(
                        review === null
                          ? AVALON_ENGINE_IMPORT_COPY.checkSheetAgain
                          : AVALON_ENGINE_IMPORT_COPY.checkChangesAgain,
                      )
                    : ready
                      ? coming !== null && coming.each.length > 1
                        ? gt`This adds ${{ added: said(coming) }}.`
                        : null
                      : m(AVALON_ENGINE_IMPORT_COPY.addsWhenReady)}
            </Text>
          </View>
        </>
      ) : (
        <>
          {/* Where a file in hand goes was picked on the way here. */}
          {kinds.length < 2 || importing.given !== null ? null : (
            <ListSection>
              <PickRow
                label={gt`Import into`}
                shown={kinds.find((one) => one.kind === picked)?.many ?? ""}
                current={picked}
                choices={kinds.map((one) => ({ id: one.kind, label: one.many }))}
                disabled={busy !== null}
                onPick={importing.pickKind}
              />
            </ListSection>
          )}
          {importing.given === null || locked !== null ? null : (
            <Button
              fullWidth
              tone="primary"
              label={m(AVALON_IMPORT_FILE.use(importing.given.name))}
              loading={busy === "checking"}
              disabled={blocked || !may}
              onPress={() => void importing.given?.take()}
            />
          )}
          {locked === null ? (
            <Choose
              environmentId={target.environmentId}
              disabled={blocked || !may}
              checking={busy === "checking"}
              pastedText={pastedText}
              onChangePastedText={setPastedText}
              onProblem={importing.setProblem}
              onChoose={(source, label) =>
                void importing.choose(source, label).then((ok) => {
                  if (ok) setPastedText("");
                })
              }
            />
          ) : (
            <EngineUnlock
              name={locked.name}
              wrong={locked.wrong}
              disabled={blocked}
              checking={busy === "checking"}
              onOpen={(password) => void importing.unlock(password)}
              onCancel={startOver}
            />
          )}
        </>
      )}

      {review !== null || book !== null ? null : (
        <Runs
          key={picked}
          target={target}
          space={space.space}
          kind={picked}
          changes={importing.changes}
          besides={applied?.batch}
          calls={calls}
          online={online}
          disabled={blocked}
          onUndo={undo}
          onAgain={(check) => void importing.again(check)}
        />
      )}
    </AvalonWorkFrame>
  );
}

/** A file from the phone's own picker, or rows copied from a spreadsheet. */
function Choose(props: {
  readonly environmentId: AvalonWorkTarget["environmentId"];
  readonly disabled: boolean;
  readonly checking: boolean;
  readonly pastedText: string;
  readonly onChangePastedText: (text: string) => void;
  readonly onChoose: (source: AvalonEngineTransferSource, label: string) => void;
  readonly onProblem: (problem: string | null) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const most = new Intl.NumberFormat(engineLocale(useLocale())).format(
    AVALON_ENGINE_TRANSFER_MAX_ROWS,
  );
  const { checking, disabled, pastedText } = props;
  const [pasting, setPasting] = useState(pastedText !== "");
  const [opening, setOpening] = useState(false);
  const pick = async () => {
    props.onProblem(null);
    setOpening(true);
    const file = await pickEngineImportFile(props.environmentId);
    setOpening(false);
    if (file._tag === "problem") return props.onProblem(file.say);
    if (file._tag === "file") props.onChoose(file.source, file.name);
  };
  return (
    <View className="gap-3">
      <Button
        fullWidth
        tone="primary"
        icon="tray.and.arrow.down"
        label={checking && !pasting ? gt`Checking…` : m(AVALON_ENGINE_IMPORT_COPY.chooseAFile)}
        loading={opening || (checking && !pasting)}
        disabled={disabled || opening}
        onPress={() => void pick()}
      />
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {m(AVALON_ENGINE_IMPORT_COPY.fileKinds(most))}
      </Text>
      <ListSection>
        {pasting ? (
          <>
            <AvalonWorkTextField
              label={gt`Rows from a spreadsheet, with the column names first`}
              value={pastedText}
              multiline
              autoFocus
              disabled={disabled}
              onChangeText={props.onChangePastedText}
            />
            <ListActionRow
              tone="accent"
              label={checking ? gt`Checking…` : gt`Check these rows`}
              loading={checking}
              disabled={disabled || pastedText.trim() === ""}
              onPress={() => props.onChoose({ _tag: "paste", text: pastedText }, gt`Pasted rows`)}
            />
          </>
        ) : (
          <ListActionRow
            tone="accent"
            icon="doc.on.doc"
            label={gt`Paste rows instead`}
            disabled={disabled || opening}
            onPress={() => setPasting(true)}
          />
        )}
      </ListSection>
    </View>
  );
}

/** Asks for the password a statement opens with. */
export function EngineUnlock(props: {
  readonly name: string;
  readonly wrong: boolean;
  readonly disabled: boolean;
  readonly checking: boolean;
  readonly onOpen: (password: string) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [password, setPassword] = useState("");
  const open = (typed: string) => {
    if (typed === "" || props.disabled) return;
    setPassword("");
    props.onOpen(typed);
  };
  return (
    <View className="gap-3">
      <Text textRole="body" className="px-2 text-foreground">
        {props.wrong
          ? m(AVALON_ENGINE_IMPORT_COPY.wrongPassword(props.name))
          : m(AVALON_ENGINE_IMPORT_COPY.needsPassword(props.name))}
      </Text>
      <SecretTextInput
        accessibilityLabel={gt`Password for ${{ file: props.name }}`}
        placeholder={gt`Password`}
        value={password}
        editable={!props.disabled}
        onChangeText={setPassword}
        onSubmitEditing={open}
      />
      <Button
        fullWidth
        tone="primary"
        label={gt`Open it`}
        loading={props.checking}
        disabled={props.disabled || password === ""}
        onPress={() => open(password)}
      />
      <Button
        fullWidth
        tone="secondary"
        label={m(AVALON_ENGINE_IMPORT_COPY.chooseAnotherFile)}
        disabled={props.checking}
        onPress={props.onCancel}
      />
    </View>
  );
}

/** What was imported here before, newest first, and the way to take each back. */
function Runs(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly kind: string;
  readonly changes: number;
  readonly besides: string | undefined;
  readonly calls: Pick<AvalonImportCalls, "runs">;
  readonly online: boolean;
  readonly disabled: boolean;
  readonly onUndo: (batch: string, label: string) => void;
  readonly onAgain: (check: AvalonEngineTransferCheckInput) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = engineLocale(useLocale());
  const { disabled, online } = props;
  const { earlier, lost, problem, reading, retry, running, runs } = useAvalonImportRuns(props);
  const none =
    runs === null || (runs.length + running.length + lost.length === 0 && earlier === null);
  if (problem === null && none) return null;
  return (
    <ListSection title={gt`Earlier imports`}>
      {running.map((file) => (
        <ListRowLayout
          key={file ?? ""}
          icon="clock"
          label={m(AVALON_ENGINE_IMPORT_COPY.stillAdding(file))}
        />
      ))}
      {lost.map(({ again, batch, file }) => (
        <View key={batch}>
          <ListRowLayout icon="doc.text" label={m(AVALON_ENGINE_IMPORT_COPY.notAdded(file))} />
          {again === undefined ? null : (
            <ListActionRow
              tone="accent"
              label={m(AVALON_RETRY)}
              accessibilityLabel={m(AVALON_ENGINE_IMPORT_COPY.tryAgainNamed(file))}
              disabled={disabled}
              onPress={() => props.onAgain(again)}
            />
          )}
        </View>
      ))}
      {(runs ?? []).map((run) => {
        const label = run.file ?? run.kindLabel;
        const when = formatAvalonWhen(run.at, "dateTimeYear", {
          locale,
        });
        return (
          <View key={run.batch}>
            <ListRowLayout
              icon="doc.text"
              label={label}
              description={[
                gt`${{ added: avalonImportSums(run).total }} added by ${{ name: run.byName }}, ${{ when }}`,
                ...(run.undone === null
                  ? []
                  : [
                      run.undone.left === 0
                        ? gt`Undone by ${{ name: run.undone.byName }}`
                        : gt`Undone by ${{ name: run.undone.byName }}, ${{ left: run.undone.left }} still here`,
                      ...(run.undone.stayed === undefined ? [] : [m(run.undone.stayed)]),
                    ]),
              ].join("\n")}
            />
            {run.undone?.left === 0 && run.undone.stayed === undefined ? null : (
              <ListActionRow
                icon="arrow.uturn.backward"
                tone="danger"
                label={run.undone === null ? gt`Undo` : gt`Undo the rest`}
                accessibilityLabel={m(AVALON_ENGINE_IMPORT_COPY.undoNamed(label))}
                disabled={disabled}
                onPress={() => props.onUndo(run.batch, label)}
              />
            )}
          </View>
        );
      })}
      {problem !== null ? (
        <ListActionRow
          tone="accent"
          label={m(AVALON_RETRY)}
          description={problem}
          loading={reading}
          disabled={reading || !online}
          onPress={retry}
        />
      ) : earlier === null ? null : (
        <ListActionRow
          tone="accent"
          label={gt`Show earlier`}
          loading={reading}
          disabled={reading || !online}
          onPress={earlier}
        />
      )}
    </ListSection>
  );
}

const KEPT_SHOWN = 10;

/** What an undo took back, and what it had to leave, with why. */
function Undone({ undone }: { readonly undone: AvalonEngineTransferUndone }) {
  const gt = useGT();
  const m = useMessages();
  const { stayed } = undone;
  const shown = undone.kept.slice(0, KEPT_SHOWN);
  const rest = undone.left - shown.length;
  const title =
    undone.removed === 1
      ? gt`Removed 1 imported record`
      : gt`Removed ${{ count: undone.removed }} imported records`;
  return (
    <ListSection
      {...(stayed === undefined ? { title } : {})}
      {...(rest <= 0 ? {} : { footer: gt`${{ count: rest }} more are still here.` })}
    >
      {undone.left === 0 && stayed === undefined ? (
        <ListRowLayout icon="checkmark.circle" label={gt`None of them are left`} />
      ) : null}
      {shown.map((one) => (
        <ListRowLayout
          key={one.id}
          label={gt`Still here: ${{ title: one.title }}`}
          description={one.reason}
        />
      ))}
      {stayed === undefined ? null : <ListRowLayout icon="info.circle" label={m(stayed)} />}
    </ListSection>
  );
}
