import { useMessages } from "gt-react-native";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { avalonCurrencyName } from "@t3tools/client-runtime/avalon/avalonCurrency";
import {
  AVALON_IMPORT,
  AVALON_IMPORT_DATE_FORMATS,
  AVALON_IMPORT_NO_CHOICES,
  AVALON_IMPORT_TARGET_LABELS,
  AVALON_IMPORT_TARGETS,
  avalonImportCheckButton,
  avalonImportChooseClient,
  avalonImportChooseStage,
  avalonImportClientChoice,
  avalonImportClientOptions,
  avalonImportCandidate,
  avalonImportDecimalChoice,
  avalonImportDecisions,
  avalonImportDoneLine,
  avalonImportFileLine,
  avalonImportKeptLine,
  avalonImportLeftOutLine,
  avalonImportMatchedBy,
  avalonImportMatchName,
  avalonImportMoreLine,
  avalonImportOtherIssues,
  avalonImportNoticed,
  avalonImportOwnersLine,
  avalonImportProgress,
  avalonImportReady,
  avalonImportRemap,
  avalonImportRunLine,
  avalonImportRunningByLine,
  avalonImportRunningLine,
  avalonImportRunningOf,
  avalonImportStoppedLines,
  avalonImportWriting,
  avalonImportStageChoice,
  avalonImportStageLine,
  avalonImportStagePick,
  avalonImportTiles,
  avalonImportTooBig,
  avalonImportUndoneLine,
  avalonImportUndoneLines,
  type AvalonImportChoices,
} from "@t3tools/client-runtime/avalon/avalonImport";
import { isAvalonCurrency } from "@t3tools/contracts";
import type {
  AvalonImportApplied,
  AvalonImportCheck,
  AvalonImportClientDecision,
  AvalonImportFile,
  AvalonImportMapping,
  AvalonImportTarget,
  AvalonImportUndone,
} from "@t3tools/contracts";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { Button } from "../../components/ui/Button";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Menu } from "../../components/ui/Menu";
import { Notice } from "../../components/ui/Notice";
import { beginForegroundHandoff } from "../../lib/foreground-handoff";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { AvalonWorkFrame, AvalonWorkLoading } from "./components/AvalonWorkPieces";
import { forgetAvalonSharedFile } from "./state/avalonSharedFileCopy";
import { NO_LINK, targetOf } from "./AvalonWorkFormScreens";
import { useAvalonImportRuns, useAvalonImportSend } from "./state/useAvalonImport";
import { useAvalonSectionNamed, useAvalonShell } from "./state/useAvalonShell";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "./state/useAvalonWork";

export type AvalonImportParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** A file shared into Avalon from another app (`avalonSharedFileInbox`): picked, not yet read. */
  readonly file?: string;
  readonly fileName?: string;
};

const OTHER = "other";
type Busy = { readonly doing: "reading" | "checking" | "importing"; readonly rows: number };

/** Clients → Import a file: the same steps as the web's, one list at a time. */
export function AvalonImportScreen({ route }: StaticScreenProps<AvalonImportParams>) {
  const navigation = useNavigation();
  const target = targetOf(route.params);
  if (target === null)
    return (
      <AvalonWorkFrame title={AVALON_IMPORT.entry} onBack={() => navigation.goBack()}>
        {NO_LINK}
      </AvalonWorkFrame>
    );
  const { file, fileName } = route.params;
  return (
    <Importing
      {...target}
      shared={file === undefined ? null : { uri: file, name: fileName ?? "file.csv" }}
    />
  );
}

type ImportAsset = { readonly uri: string; readonly name: string; readonly size?: number };

/** Opens the document picker; undefined when the person cancelled. */
async function pickImportAsset(): Promise<ImportAsset | undefined> {
  const { getDocumentAsync } = await import("expo-document-picker");
  const endHandoff = beginForegroundHandoff();
  try {
    const result = await getDocumentAsync({ copyToCacheDirectory: true, multiple: false });
    return result.canceled ? undefined : result.assets[0];
  } finally {
    endHandoff();
  }
}

async function readImportFile(asset: ImportAsset): Promise<AvalonImportFile> {
  const { File } = await import("expo-file-system");
  const data = await new File(asset.uri).base64();
  return { name: (asset.name.trim() || "file.csv").slice(0, 200), data };
}

/** A row whose value is picked from a menu: a column's destination, a decision, a stage. */
function PickRow(props: {
  readonly label: string;
  readonly detail?: string;
  readonly value: string | null;
  readonly placeholder?: string;
  readonly options: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly disabled?: boolean;
  readonly onPick: (id: string) => void;
}) {
  const shown =
    props.options.find((one) => one.id === props.value)?.label ?? props.placeholder ?? "";
  return (
    <Menu
      actions={props.options.map((one) => ({
        id: one.id,
        title: one.label,
        state: one.id === props.value ? "on" : "off",
      }))}
      onPressAction={({ nativeEvent: { event } }) => {
        if (props.disabled !== true) props.onPick(event);
      }}
    >
      <View pointerEvents="none">
        <ListRowLayout
          label={props.label}
          {...(props.detail === undefined ? {} : { description: props.detail })}
          detail={shown}
        />
      </View>
    </Menu>
  );
}

function Importing(props: AvalonWorkTarget & { readonly shared: ImportAsset | null }) {
  const navigation = useNavigation();
  const [pending, setPending] = useState(props.shared);
  const sharedUri = props.shared?.uri;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the system's copy of a shared file is removed once this import is done or left
  useEffect(
    () => () => {
      if (sharedUri !== undefined) void forgetAvalonSharedFile(sharedUri);
    },
    [sharedUri],
  );
  const host = useAvalonImportSend(props);
  const { state: runs, refresh } = useAvalonImportRuns(props);
  const shell = useAvalonShell(props.environmentId);
  const named = useAvalonSectionNamed(props.environmentId);
  const directory = useAvalonWorkDirectory(props, true);
  const nameOf = (personId: string) => directory.names.people.get(personId) ?? "Someone";
  const [picked, setPicked] = useState<AvalonImportFile | null>(null);
  const [checked, setChecked] = useState<AvalonImportCheck | null>(null);
  const m = useMessages();
  const decimal = avalonImportDecimalChoice(checked, m);
  const [mapping, setMapping] = useState<AvalonImportMapping | null>(null);
  const [choices, setChoices] = useState<AvalonImportChoices>(AVALON_IMPORT_NO_CHOICES);
  const [applied, setApplied] = useState<AvalonImportApplied | null>(null);
  const [undone, setUndone] = useState<AvalonImportUndone | null>(null);
  const [busy, setBusy] = useState<Busy | null>(null);
  const [undoing, setUndoing] = useState<string | null>(null);
  const writing = useRef(false);
  const [problem, setProblem] = useState<string | null>(null);
  const step = applied !== null ? 3 : checked?.checked === true ? 2 : checked !== null ? 1 : 0;

  const send = async (
    file: AvalonImportFile,
    nextMapping: AvalonImportMapping | undefined,
    nextChoices: AvalonImportChoices,
    rows: number,
  ) => {
    setProblem(null);
    setBusy({ doing: nextMapping === undefined ? "reading" : "checking", rows });
    const outcome = await host.check({
      file,
      ...(nextMapping === undefined ? {} : { mapping: nextMapping }),
      decisions: avalonImportDecisions(nextChoices),
    });
    setBusy(null);
    if (!outcome.ok) return setProblem(outcome.problem);
    setChecked(outcome.value);
    setMapping(outcome.value.mapping);
  };

  const choose = async (given?: ImportAsset) => {
    setProblem(null);
    const asset = given ?? (await pickImportAsset());
    if (asset === undefined) return;
    setPending(null);
    const tooBig = avalonImportTooBig(asset.size ?? 0);
    if (tooBig !== null) return setProblem(tooBig);
    setBusy({ doing: "reading", rows: 0 });
    const file = await readImportFile(asset);
    setPicked(file);
    setChoices(AVALON_IMPORT_NO_CHOICES);
    setApplied(null);
    setUndone(null);
    await send(file, undefined, AVALON_IMPORT_NO_CHOICES, 0);
  };

  const recheck = (next: AvalonImportMapping, nextChoices = choices) => {
    if (busy !== null) return;
    setMapping(next);
    setChoices(nextChoices);
    if (picked !== null && checked !== null) void send(picked, next, nextChoices, checked.rows);
  };

  const importNow = async () => {
    // A second press before the first re-renders would otherwise send the file twice.
    if (
      picked === null ||
      checked === null ||
      mapping === null ||
      writing.current ||
      busy !== null ||
      !avalonImportReady(checked, choices, mapping)
    )
      return;
    writing.current = true;
    setProblem(null);
    setBusy({ doing: "importing", rows: checked.rows });
    const outcome = await host.apply({
      file: picked,
      mapping,
      decisions: avalonImportDecisions(choices),
      batch: checked.batch,
      clientReview: checked.clientReview,
      ...(checked.rowReview ? { rowReview: checked.rowReview } : {}),
    });
    writing.current = false;
    setBusy(null);
    if (!outcome.ok) return setProblem(outcome.problem);
    setApplied(outcome.value);
  };

  const undoBatch = async (batch: string) => {
    if (writing.current) return;
    writing.current = true;
    setProblem(null);
    setUndoing(batch);
    const outcome = await host.undo(batch);
    writing.current = false;
    setUndoing(null);
    if (!outcome.ok) return setProblem(outcome.problem);
    setUndone(outcome.value);
  };

  const startOver = () => {
    setPicked(null);
    setChecked(null);
    setMapping(null);
    setApplied(null);
    setUndone(null);
    setChoices(AVALON_IMPORT_NO_CHOICES);
  };

  // The host's own count of each run, live on the imports topic; this screen's own runs first.
  const running = runs._tag === "ready" ? runs.value.running : undefined;
  const mine =
    busy?.doing === "checking"
      ? avalonImportRunningOf(running, "check", checked?.batch ?? null)
      : busy?.doing === "importing"
        ? avalonImportRunningOf(running, "apply", checked?.batch ?? null)
        : undoing !== null
          ? avalonImportRunningOf(running, "undo", undoing)
          : null;
  const others = (running ?? []).filter((one) => one !== mine);
  // Someone's import or undo, or this one's from before the screen closed: a second waits for it.
  const othersWriting = avalonImportWriting(others);
  const mineLine = mine === null ? null : avalonImportRunningLine(mine);
  const notices = (
    <>
      {busy === null && undoing === null ? null : (
        <Notice
          message={
            mineLine ??
            (busy === null ? AVALON_IMPORT.undoing : avalonImportProgress(busy.doing, busy.rows))
          }
        />
      )}
      {others.map((one) => (
        <Notice
          key={`${one.action}:${one.batch}:${one.by}:${one.at}`}
          message={avalonImportRunningByLine(one, nameOf(one.by))}
        />
      ))}
      {problem === null ? null : (
        <Notice message={problem} tone="danger" onDismiss={() => setProblem(null)} />
      )}
      {undone === null ? null : (
        <ListSection title={AVALON_IMPORT.undone}>
          {avalonImportUndoneLines(undone, shell).map((line) => (
            <ListRowLayout key={line} label={line} />
          ))}
        </ListSection>
      )}
    </>
  );
  const working = busy !== null || undoing !== null;
  const back = () => {
    if (step === 2 && checked !== null) {
      setChoices(AVALON_IMPORT_NO_CHOICES);
      setChecked({ ...checked, checked: false });
    } else if (step === 1) startOver();
    else navigation.goBack();
  };

  if (step === 0)
    return (
      <AvalonWorkFrame
        title={AVALON_IMPORT.entry}
        onBack={() => navigation.goBack()}
        refresh={{ accessibilityLabel: "Refresh", onPress: refresh }}
      >
        <Text textRole="headline" className="px-2">
          {named(AVALON_IMPORT.title)}
        </Text>
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {AVALON_IMPORT.intro}
        </Text>
        {pending === null ? null : (
          <Button
            tone="primary"
            label={AVALON_IMPORT.checkFile(pending.name)}
            disabled={working}
            onPress={() => void choose(pending)}
          />
        )}
        <Button
          tone={pending === null ? "primary" : "secondary"}
          label={AVALON_IMPORT.chooseFile}
          disabled={working}
          onPress={() => void choose()}
        />
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {AVALON_IMPORT.limits}
        </Text>
        {notices}
        <ListSection title={AVALON_IMPORT.earlier}>
          {runs._tag === "loading" ? (
            <AvalonWorkLoading label={AVALON_IMPORT.earlier} />
          ) : runs._tag === "failed" ? (
            <AvalonLoadFailed title={AVALON_IMPORT.earlier} cause={runs.cause} onRetry={refresh} />
          ) : runs._tag === "refused" ? (
            <ListRowLayout label={AVALON_IMPORT.onlyOwner} disabled />
          ) : runs._tag === "gone" || runs.value.runs.length === 0 ? (
            <ListRowLayout label={AVALON_IMPORT.noneEarlier} disabled />
          ) : (
            runs.value.runs.flatMap((run) => {
              const why = avalonImportUndoneLine(run, nameOf);
              const description = [why, ...avalonImportStoppedLines(run)]
                .filter((line) => line !== null)
                .join("\n");
              return [
                <ListRowLayout
                  key={run.batch}
                  icon="doc.text"
                  label={avalonImportRunLine(run, nameOf(run.by), shell)}
                  {...(description === "" ? {} : { description })}
                />,
                ...(why === null
                  ? [
                      <ListActionRow
                        key={`${run.batch}:undo`}
                        icon="arrow.uturn.backward"
                        label={AVALON_IMPORT.undo}
                        tone="danger"
                        disabled={working || othersWriting}
                        onPress={() => void undoBatch(run.batch)}
                      />,
                    ]
                  : []),
              ];
            })
          )}
        </ListSection>
      </AvalonWorkFrame>
    );

  if (step === 1 && checked !== null && mapping !== null && picked !== null)
    return (
      <AvalonWorkFrame
        title={AVALON_IMPORT.steps[1]}
        onBack={back}
        confirm={{
          label: avalonImportCheckButton(checked.rows),
          onPress: () => void send(picked, mapping, choices, checked.rows),
          loading: busy !== null,
          disabled: working,
        }}
      >
        <Text textRole="headline" className="px-2">
          {avalonImportFileLine(picked.name, checked.rows)}
        </Text>
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {AVALON_IMPORT.columnsIntro}
        </Text>
        {notices}
        <ListSection title={AVALON_IMPORT.goesTo}>
          {checked.columns
            .map((column, at) => ({ ...column, at }))
            .map((column) => (
              <PickRow
                key={`column-${column.at}`}
                label={column.header || AVALON_IMPORT.unnamed}
                detail={column.note ?? column.sample}
                value={mapping.columns[column.at] ?? "skip"}
                options={AVALON_IMPORT_TARGETS.map((id) => ({
                  id,
                  label: named(AVALON_IMPORT_TARGET_LABELS[id]),
                }))}
                disabled={working}
                onPick={(id) =>
                  setMapping(
                    avalonImportRemap(mapping, {
                      index: column.at,
                      target: id as AvalonImportTarget,
                    }),
                  )
                }
              />
            ))}
        </ListSection>
      </AvalonWorkFrame>
    );

  if (step === 2 && checked !== null && mapping !== null)
    return (
      <AvalonWorkFrame
        title={AVALON_IMPORT.steps[2]}
        onBack={back}
        confirm={{
          label: AVALON_IMPORT.import,
          onPress: () => void importNow(),
          loading: busy?.doing === "importing",
          disabled: working || othersWriting || !avalonImportReady(checked, choices, mapping),
        }}
      >
        {notices}
        {checked.asks.currency || checked.asks.dateFormat ? (
          <ListSection title={AVALON_IMPORT.decide}>
            {checked.asks.currency ? (
              <PickRow
                label={AVALON_IMPORT.currencyAsk}
                value={mapping.currency ?? null}
                placeholder={AVALON_IMPORT.currencyPick}
                options={[
                  ...new Set([
                    checked.homeCurrency,
                    ...(mapping.currency === undefined ? [] : [mapping.currency]),
                  ]),
                ]
                  .map((id) => ({ id, label: avalonCurrencyName(id) }))
                  .concat([{ id: OTHER, label: AVALON_IMPORT.otherCurrency }])}
                disabled={working}
                onPick={(id) =>
                  id !== OTHER
                    ? recheck(avalonImportRemap(mapping, { currency: id }))
                    : Dialog.prompt({
                        title: AVALON_IMPORT.otherCurrency,
                        message: AVALON_IMPORT.currencyCode,
                        initialValue: "",
                        confirmText: AVALON_IMPORT.currencyPick,
                        onConfirm: (typed) => {
                          const code = typed.trim().toUpperCase();
                          if (isAvalonCurrency(code))
                            recheck(avalonImportRemap(mapping, { currency: code }));
                        },
                      })
                }
              />
            ) : null}
            {checked.asks.dateFormat ? (
              <PickRow
                label={`${AVALON_IMPORT.dateAsk} ${checked.asks.dateExamples.join(", ")} ${AVALON_IMPORT.dateAskAfter}`}
                value={mapping.dateFormat ?? null}
                placeholder={AVALON_IMPORT.decide}
                options={AVALON_IMPORT_DATE_FORMATS}
                disabled={working}
                onPick={(id) => recheck({ ...mapping, dateFormat: id === "mdy" ? "mdy" : "dmy" })}
              />
            ) : null}
          </ListSection>
        ) : null}
        {decimal ? (
          <ListSection title={decimal.title} footer={decimal.detail}>
            {decimal.options.map((option) => (
              <ListChoiceRow
                key={option.id}
                label={option.label}
                {...(option.note ? { description: option.note } : {})}
                selected={checked.mapping.decimalMark === option.id}
                disabled={working}
                onPress={() => recheck({ ...mapping, decimalMark: option.id })}
              />
            ))}
          </ListSection>
        ) : null}
        <ListSection title={AVALON_IMPORT.whatWillHappen}>
          {avalonImportTiles(checked, shell).map((tile) => (
            <ListRowLayout
              key={tile.id}
              label={tile.label}
              detail={tile.value.toLocaleString()}
              {...(tile.alert ? { icon: "exclamationmark.triangle" as const } : {})}
            />
          ))}
        </ListSection>
        {checked.matches.length + checked.decide.length === 0 ? null : (
          <ListSection title={AVALON_IMPORT.matchesTitle} footer={m(AVALON_IMPORT.matchesHint)}>
            {checked.matches.map((match) => (
              <PickRow
                key={match.source}
                label={avalonImportMatchName(match)}
                detail={[
                  avalonImportMatchedBy(match),
                  ...(match.kept.length === 0 ? [] : [avalonImportKeptLine(match.kept)]),
                ].join(" · ")}
                value={avalonImportClientChoice(match, choices)}
                options={avalonImportClientOptions(match)}
                disabled={working}
                onPick={(id) =>
                  recheck(
                    mapping,
                    avalonImportChooseClient(
                      choices,
                      match.source,
                      id as AvalonImportClientDecision,
                    ),
                  )
                }
              />
            ))}
            {checked.decide.map((near) => (
              <PickRow
                key={near.source}
                label={near.name}
                detail={near.candidates.map(avalonImportCandidate).join(", ")}
                value={avalonImportClientChoice(near, choices)}
                placeholder={AVALON_IMPORT.decide}
                options={avalonImportClientOptions(near)}
                disabled={working}
                onPick={(id) =>
                  recheck(
                    mapping,
                    avalonImportChooseClient(
                      choices,
                      near.source,
                      id as AvalonImportClientDecision,
                    ),
                  )
                }
              />
            ))}
          </ListSection>
        )}
        {avalonImportOtherIssues(checked) === 0 ? null : (
          <ListSection title={`${AVALON_IMPORT.needLook} · ${avalonImportOtherIssues(checked)}`}>
            {checked.stages.map((stage) => (
              <PickRow
                key={stage.value}
                label={avalonImportStageLine(stage)}
                value={avalonImportStageChoice(checked, choices, stage.value)}
                placeholder={AVALON_IMPORT.decide}
                options={[
                  ...checked.companyStages.map((one) => ({
                    id: one.id,
                    label: avalonImportStagePick(one),
                  })),
                  { id: "skip", label: AVALON_IMPORT.leaveOut },
                ]}
                disabled={working}
                onPick={(id) => setChoices(avalonImportChooseStage(choices, stage.value, id))}
              />
            ))}
            {checked.ownersUnknown === 0 ? null : (
              <ListRowLayout label={avalonImportOwnersLine(checked.ownersUnknown)} />
            )}
          </ListSection>
        )}
        {checked.leftOut.length + checked.notImported.length === 0 ? null : (
          <ListSection
            title={AVALON_IMPORT.leftOut}
            {...(avalonImportMoreLine(checked.more) === null
              ? {}
              : { footer: avalonImportMoreLine(checked.more) ?? "" })}
          >
            {checked.notImported.map((one) => (
              <ListRowLayout key={one.header} label={one.header} description={one.reason} />
            ))}
            {checked.leftOut.slice(0, 30).map((one) => (
              <ListRowLayout
                key={`${one.line}:${one.reason}`}
                label={avalonImportLeftOutLine(one)}
              />
            ))}
          </ListSection>
        )}
        {checked.asks.decimalMark || avalonImportReady(checked, choices, mapping) ? null : (
          <Text textRole="footnote" className="px-2 text-foreground-muted">
            {checked.clientReview ? AVALON_IMPORT.decideFirst : AVALON_IMPORT.updateHost}
          </Text>
        )}
      </AvalonWorkFrame>
    );

  return (
    <AvalonWorkFrame
      title={AVALON_IMPORT.imported}
      onBack={() => navigation.goBack()}
      confirm={{ label: AVALON_IMPORT.close, onPress: () => navigation.goBack() }}
    >
      {applied === null ? null : (
        <>
          <Text textRole="body" className="px-2">
            {avalonImportDoneLine(applied, shell)}
          </Text>
          {avalonImportNoticed(applied, shell).length === 0 ? null : (
            <ListSection title={AVALON_IMPORT.noticed}>
              {avalonImportNoticed(applied, shell).map((line) => (
                <ListRowLayout key={line} icon="exclamationmark.triangle" label={line} />
              ))}
            </ListSection>
          )}
          {applied.leftOut.length === 0 ? null : (
            <ListSection title={AVALON_IMPORT.leftOut}>
              {applied.leftOut.slice(0, 30).map((one) => (
                <ListRowLayout
                  key={`${one.line}:${one.reason}`}
                  label={avalonImportLeftOutLine(one)}
                />
              ))}
            </ListSection>
          )}
          {notices}
          {undone === null ? (
            <ListSection footer={named(AVALON_IMPORT.undoAfter)}>
              <ListActionRow
                icon="arrow.uturn.backward"
                label={AVALON_IMPORT.undo}
                tone="danger"
                disabled={working || othersWriting}
                onPress={() => void undoBatch(applied.batch)}
              />
            </ListSection>
          ) : (
            <Button label={AVALON_IMPORT.another} onPress={startOver} />
          )}
        </>
      )}
    </AvalonWorkFrame>
  );
}
