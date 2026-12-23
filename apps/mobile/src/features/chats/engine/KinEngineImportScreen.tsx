import { KIN_ENGINE_IMPORT_COPY } from "@t3tools/client-runtime/kin/engine/importCopy";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  useKinImport,
  useKinImportRuns,
  type KinImportCalls,
} from "@t3tools/client-runtime/kin/engine/importing";
import {
  KIN_IMPORT_FILE,
  kinImportLeftOut,
  kinImportSums,
  type KinImportGiven,
} from "@t3tools/client-runtime/kin/engine/importFile";
import { kinImportSpaces } from "@t3tools/client-runtime/kin/engine/transfer";
import { KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { kinListed } from "@t3tools/client-runtime/kin/kinList";
import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import {
  formatKinWhen,
  KIN_ENGINE_TRANSFER_MAX_ROWS,
  type KinEngineCard,
  type KinEngineTransferCheckInput,
  type KinEngineTransferSource,
  type KinEngineTransferUndone,
} from "@t3tools/contracts";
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
import {
  KinWorkFrame,
  KinWorkTextField,
  useKinAskBeforeDiscard,
} from "../components/KinWorkPieces";
import { kinHaptics } from "../kinHaptics";
import { targetOf } from "../components/KinFormShell";
import { kinHookApp } from "../state/kinHookApp";
import { importCalls, useEngineMayImport } from "./importCalls";
import { useKinHostAt } from "../state/useKinHost";
import { useKinWorkZone, type KinWorkTarget } from "../state/useKinWork";
import { pickEngineImportFile } from "./engineImportFile";
import { kinImportGiven, type KinImportFrom } from "./importFile";
import { EngineImportReview, PickRow } from "./EngineImportReview";
import { engineLocale } from "./enginePage";
import { EngineWaiting } from "./EngineWaiting";
import { useKinEngineSpaces } from "./useKinEngine";

/** Whether this phone may bring records into a Space. */
type Params = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly space: string;
  /** The kind of record to start on. */
  readonly kind?: string;
  /** A file already in hand, and what it is called. */
  readonly name?: string;
  readonly file?: KinImportFrom;
};

/** Brings a file's rows, or rows copied from a spreadsheet, into a Space, and takes them back. */
export function KinEngineImportScreen({ route }: StaticScreenProps<Params>) {
  const target = targetOf(route.params);
  return target === null ? <Gone /> : <Load target={target} params={route.params} />;
}

function Gone() {
  const navigation = useNavigation();
  const m = useMessages();
  return (
    <KinWorkFrame title={m(KIN_SPACE_COPY.gone)} onBack={() => navigation.goBack()}>
      <EmptyState
        variant="plain"
        title={m(KIN_SPACE_COPY.gone)}
        detail={m(KIN_SPACE_COPY.goneDetail)}
      />
    </KinWorkFrame>
  );
}

function Load({ params, target }: { readonly target: KinWorkTarget; readonly params: Params }) {
  const gt = useGT();
  const spaces = useKinEngineSpaces(target);
  if (spaces._tag !== "ready")
    return <EngineWaiting state={spaces} title={gt`Import`} onRetry={spaces.refresh} />;
  const card = spaces.value.spaces.find((one) => one.space === params.space);
  return card === undefined ? (
    <Gone />
  ) : (
    <Import
      target={target}
      spaces={kinImportSpaces(card, spaces.value.spaces)}
      kind={params.kind}
      given={
        params.file === undefined || params.name === undefined
          ? undefined
          : kinImportGiven(target, params.name, params.file)
      }
    />
  );
}

function Import(props: {
  readonly target: KinWorkTarget;
  readonly spaces: ReadonlyArray<KinEngineCard>;
  readonly kind: string | undefined;
  readonly given: KinImportGiven | undefined;
}) {
  const { spaces, target } = props;
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const online = kinHostLink(useKinHostAt(target.environmentId)) === "connected";
  const may = useEngineMayImport(target.environmentId);
  const { zone } = useKinWorkZone(target);
  const calls = importCalls(target.environmentId);
  const importing = useKinImport({
    orgId: target.orgId,
    spaces,
    kind: props.kind,
    given: props.given,
    online: online && may,
    calls,
    newId: kinHookApp.newId,
  });
  const {
    applied,
    blocked,
    book,
    busy,
    into: space,
    kinds,
    locked,
    picked,
    problem,
    review,
    undone,
  } = importing;
  const locale = useLocale();
  const list = (words: ReadonlyArray<string>) => kinListed(words, locale, m);
  const said = (sums: ReturnType<typeof kinImportSums>) =>
    list(sums.each.map(({ count, label }) => m(KIN_IMPORT_FILE.sum(count, label))));
  const coming =
    review === null ? null : kinImportSums({ ...review.check, added: review.check.willAdd });
  const leftOut = review === null ? [] : kinImportLeftOut(review.check);
  // Nothing is saved until the last tap, so leaving a file half settled asks first.
  useKinAskBeforeDiscard(review !== null && busy !== "importing");

  const apply = async () => {
    if (await importing.apply()) kinHaptics.success();
    else kinHaptics.error();
  };
  const undo = (batch: string, label: string) =>
    void Dialog.confirm({
      title: m(KIN_ENGINE_IMPORT_COPY.undoAsk(label)),
      message: m(KIN_ENGINE_IMPORT_COPY.undoDetail),
      confirmText: gt`Undo import`,
      destructive: true,
      onConfirm: () =>
        void importing.undo(batch).then((done) => {
          if (done) kinHaptics.success();
          else kinHaptics.error();
        }),
    });

  if (kinds.length === 0)
    return (
      <KinWorkFrame title={gt`Import`} onBack={() => navigation.goBack()}>
        <EmptyState
          variant="plain"
          title={gt`You can't add records here`}
          detail={gt`An owner can give you a role that adds them.`}
        />
      </KinWorkFrame>
    );
  return (
    <KinWorkFrame
      form
      title={gt`Import into ${{ name: space.name }}`}
      onBack={() => navigation.goBack()}
      guardBack={review !== null}
      showTop={problem}
    >
      {online ? null : <Notice message={m(KIN_ENGINE_IMPORT_COPY.offline)} />}
      {may ? null : <Notice message={gt`This phone can't add records. Sign in on it again.`} />}
      {space.paused ? <Notice icon="pause" message={m(KIN_ENGINE_IMPORT_COPY.paused)} /> : null}
      {problem === null ? null : (
        <Notice tone="danger" message={problem} onDismiss={() => importing.setProblem(null)} />
      )}
      {undone === null ? null : <Undone undone={undone} />}

      {applied !== null ? (
        <ListSection title={gt`Import finished`}>
          <ListRowLayout
            icon="checkmark.circle"
            label={gt`Added ${{ added: said(kinImportSums(applied)) }}`}
            {...(applied.skipped > 0
              ? { description: gt`Skipped ${{ skipped: applied.skipped }}` }
              : {})}
          />
          <ListActionRow
            icon="arrow.uturn.backward"
            tone="danger"
            label={m(KIN_ENGINE_IMPORT_COPY.undoThisImport)}
            loading={busy === "undoing"}
            disabled={blocked}
            onPress={() => undo(applied.batch, applied.kindLabel)}
          />
          {importing.given === null ? null : (
            <ListActionRow
              tone="accent"
              label={m(KIN_IMPORT_FILE.open(space.name))}
              disabled={busy !== null}
              onPress={() =>
                navigation.navigate("KinEngine", {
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
            onPress={importing.startOver}
          />
        </ListSection>
      ) : review !== null ? (
        <>
          <ListSection>
            <ListRowLayout
              icon="doc.text"
              label={review.label}
              description={
                review.check.rows === 1
                  ? gt`1 row for ${{ kind: review.check.kindLabel }}`
                  : gt`${{ rows: review.check.rows }} rows for ${{ kind: review.check.kindLabel }}`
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
            <ListActionRow
              label={m(KIN_ENGINE_IMPORT_COPY.chooseAnotherFile)}
              disabled={busy !== null}
              onPress={importing.startOver}
            />
          </ListSection>
          {importing.adds === null ? null : <Notice message={importing.adds} />}
          <EngineImportReview
            check={review.check}
            answers={review.answers}
            busy={blocked}
            onAnswer={(change) => void importing.answer(change)}
          />
          <View className="gap-2">
            {leftOut.length === 0 ? null : (
              <Text textRole="footnote" className="px-2 text-foreground">
                {m(
                  KIN_IMPORT_FILE.leftOut(
                    list(leftOut.map((one) => one.header || m(KIN_IMPORT_FILE.column(one.number)))),
                    leftOut.length,
                  ),
                )}
              </Text>
            )}
            <Button
              fullWidth
              tone="primary"
              label={
                !review.check.ready || coming === null
                  ? gt`Import`
                  : coming.total === 1
                    ? gt`Import 1 record`
                    : gt`Import ${{ count: coming.total }} records`
              }
              loading={busy === "importing" || busy === "checking"}
              disabled={!review.check.ready || blocked}
              onPress={() => void apply()}
            />
            <Text textRole="footnote" className="px-2 text-foreground-muted">
              {busy === "importing"
                ? m(KIN_ENGINE_IMPORT_COPY.goesOn)
                : busy === "checking"
                  ? gt`Checking every row again…`
                  : review.check.ready
                    ? coming !== null && coming.each.length > 1
                      ? gt`This adds ${{ added: said(coming) }}.`
                      : null
                    : m(KIN_ENGINE_IMPORT_COPY.addsWhenReady)}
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
              label={m(KIN_IMPORT_FILE.use(importing.given.name))}
              loading={busy === "checking"}
              disabled={blocked || !may}
              onPress={() => void importing.given?.take()}
            />
          )}
          {locked === null ? (
            <Choose
              disabled={blocked || !may}
              checking={busy === "checking"}
              onProblem={importing.setProblem}
              onChoose={(source, label) => void importing.choose(source, label)}
            />
          ) : (
            <Unlock
              name={locked.name}
              wrong={locked.wrong}
              disabled={blocked}
              checking={busy === "checking"}
              onOpen={(password) => void importing.unlock(password)}
              onCancel={importing.startOver}
            />
          )}
        </>
      )}

      {review !== null ? null : (
        <Runs
          key={picked}
          target={target}
          space={space.space}
          kind={picked}
          changes={importing.changes}
          besides={applied?.batch}
          calls={calls}
          online={online}
          zone={zone}
          disabled={blocked}
          onUndo={undo}
          onAgain={(check) => void importing.again(check)}
        />
      )}
    </KinWorkFrame>
  );
}

/** A file from the phone's own picker, or rows copied from a spreadsheet. */
function Choose(props: {
  readonly disabled: boolean;
  readonly checking: boolean;
  readonly onChoose: (source: KinEngineTransferSource, label: string) => void;
  readonly onProblem: (problem: string | null) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const most = new Intl.NumberFormat(engineLocale(useLocale())).format(
    KIN_ENGINE_TRANSFER_MAX_ROWS,
  );
  const { checking, disabled } = props;
  const [pasting, setPasting] = useState(false);
  const [text, setText] = useState("");
  const [opening, setOpening] = useState(false);
  const pick = async () => {
    props.onProblem(null);
    setOpening(true);
    const file = await pickEngineImportFile();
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
        label={checking && !pasting ? gt`Checking…` : m(KIN_ENGINE_IMPORT_COPY.chooseAFile)}
        loading={opening || (checking && !pasting)}
        disabled={disabled || opening}
        onPress={() => void pick()}
      />
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {m(KIN_ENGINE_IMPORT_COPY.fileKinds(most))}
      </Text>
      <ListSection>
        {pasting ? (
          <>
            <KinWorkTextField
              label={gt`Rows from a spreadsheet, with the column names first`}
              value={text}
              multiline
              autoFocus
              disabled={disabled}
              onChangeText={setText}
            />
            <ListActionRow
              tone="accent"
              label={checking ? gt`Checking…` : gt`Check these rows`}
              loading={checking}
              disabled={disabled || text.trim() === ""}
              onPress={() => props.onChoose({ _tag: "paste", text }, gt`Pasted rows`)}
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
function Unlock(props: {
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
          ? m(KIN_ENGINE_IMPORT_COPY.wrongPassword(props.name))
          : m(KIN_ENGINE_IMPORT_COPY.needsPassword(props.name))}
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
        label={m(KIN_ENGINE_IMPORT_COPY.chooseAnotherFile)}
        disabled={props.checking}
        onPress={props.onCancel}
      />
    </View>
  );
}

/** What was imported here before, newest first, and the way to take each back. */
function Runs(props: {
  readonly target: KinWorkTarget;
  readonly space: string;
  readonly kind: string;
  readonly changes: number;
  readonly besides: string | undefined;
  readonly calls: Pick<KinImportCalls, "runs">;
  readonly online: boolean;
  readonly zone: string | null;
  readonly disabled: boolean;
  readonly onUndo: (batch: string, label: string) => void;
  readonly onAgain: (check: KinEngineTransferCheckInput) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = engineLocale(useLocale());
  const { disabled, online } = props;
  const { earlier, lost, problem, reading, retry, running, runs } = useKinImportRuns(props);
  const none =
    runs === null || (runs.length + running.length + lost.length === 0 && earlier === null);
  if (problem === null && none) return null;
  return (
    <ListSection title={gt`Earlier imports`}>
      {running.map((file) => (
        <ListRowLayout
          key={file ?? ""}
          icon="clock"
          label={m(KIN_ENGINE_IMPORT_COPY.stillAdding(file))}
        />
      ))}
      {lost.map(({ again, batch, file }) => (
        <View key={batch}>
          <ListRowLayout icon="doc.text" label={m(KIN_ENGINE_IMPORT_COPY.notAdded(file))} />
          {again === undefined ? null : (
            <ListActionRow
              tone="accent"
              label={m(KIN_RETRY)}
              accessibilityLabel={m(KIN_ENGINE_IMPORT_COPY.tryAgainNamed(file))}
              disabled={disabled}
              onPress={() => props.onAgain(again)}
            />
          )}
        </View>
      ))}
      {(runs ?? []).map((run) => {
        const label = run.file ?? run.kindLabel;
        const when = formatKinWhen(run.at, "dateTimeYear", {
          zone: props.zone ?? undefined,
          locale,
        });
        return (
          <View key={run.batch}>
            <ListRowLayout
              icon="doc.text"
              label={label}
              description={[
                gt`${{ added: kinImportSums(run).total }} added by ${{ name: run.byName }}, ${{ when }}`,
                ...(run.undone === null
                  ? []
                  : [
                      run.undone.left === 0
                        ? gt`Undone by ${{ name: run.undone.byName }}`
                        : gt`Undone by ${{ name: run.undone.byName }}, ${{ left: run.undone.left }} still here`,
                    ]),
              ].join("\n")}
            />
            {run.undone?.left === 0 ? null : (
              <ListActionRow
                icon="arrow.uturn.backward"
                tone="danger"
                label={run.undone === null ? gt`Undo` : gt`Undo the rest`}
                accessibilityLabel={m(KIN_ENGINE_IMPORT_COPY.undoNamed(label))}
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
          label={m(KIN_RETRY)}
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
function Undone({ undone }: { readonly undone: KinEngineTransferUndone }) {
  const gt = useGT();
  const shown = undone.kept.slice(0, KEPT_SHOWN);
  const rest = undone.left - shown.length;
  return (
    <ListSection
      title={
        undone.removed === 1
          ? gt`Removed 1 imported record`
          : gt`Removed ${{ count: undone.removed }} imported records`
      }
      {...(rest <= 0
        ? {}
        : {
            footer:
              shown.length === 0
                ? gt`${{ count: rest }} are still here, and you can't open them.`
                : gt`${{ count: rest }} more are still here.`,
          })}
    >
      {undone.left === 0 ? (
        <ListRowLayout icon="checkmark.circle" label={gt`None of them are left`} />
      ) : (
        shown.map((one) => (
          <ListRowLayout
            key={one.id}
            label={gt`Still here: ${{ title: one.title }}`}
            description={one.reason}
          />
        ))
      )}
    </ListSection>
  );
}
