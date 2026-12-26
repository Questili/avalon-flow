import { avalonAskAgents } from "@t3tools/client-runtime/avalon/avalonAskRecord";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import { avalonEngineMoment } from "@t3tools/client-runtime/avalon/engine/cells";
import {
  AVALON_ENGINE_HISTORY_STARTED_WITH,
  avalonEngineHistoryChanges,
  avalonEngineHistoryLine,
} from "@t3tools/client-runtime/avalon/engine/history";
import { AVALON_ENGINE_NOTES_COPY } from "@t3tools/client-runtime/avalon/engine/notes";
import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import { makeAvalonRecordStreamHooks } from "@t3tools/client-runtime/avalon/engine/stream";
import { useAtomValue } from "@effect/atom-react";
import type {
  AvalonEngineCard,
  AvalonEngineHistoryEntry,
  AvalonEngineHistoryFieldChange,
  AvalonEngineRecordNote,
  AvalonEngineRow,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { FilePreviewModal, type FilePreviewSource } from "../../../components/ui/FilePreviewModal";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { RowPressable } from "../../../components/ui/RowPressable";
import { avalonHaptics } from "../avalonHaptics";
import { AvalonLoadFailed } from "../components/AvalonLoadFailed";
import { AvalonSkeletonStatus, AvalonWorkRowSkeletons } from "../components/AvalonSkeletons";
import { avalonClient } from "../state/avalonClient";
import { avalonHookApp } from "../state/avalonHookApp";
import { useAvalonHostAt } from "../state/useAvalonHost";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { engineNoteFile, EngineNoteRow } from "./EngineNotes";
import { engineLocale } from "./enginePage";
import {
  avalonEngineDoneAtom,
  dismissAvalonEngineDone,
  engineDoneHere,
  sayAvalonEngineDone,
} from "./engineDone";
import { useAvalonEngineAct } from "./useAvalonEngine";

const { useAvalonRecordStream } = makeAvalonRecordStreamHooks(avalonHookApp);

/** What was said and done on a record, and what its menu offers of it. */
export function useEngineStream(
  target: AvalonWorkTarget,
  record: string | null,
  seq: number,
  now: number,
) {
  const stream = useAvalonRecordStream(target, { record, seq, now });
  const online = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
  const leads = useAtomValue(
    avalonClient.leads({ environmentId: target.environmentId, input: { orgId: target.orgId } }),
  );
  const agents = avalonAskAgents(Option.getOrNull(AsyncResult.value(leads)));
  const [talking, setTalking] = useState(false);
  const canTalk = record !== null && stream.notes.canTalk && agents.length > 0 && online;
  return {
    ...stream,
    agents,
    talking,
    talk: canTalk ? () => setTalking(true) : undefined,
    closeTalk: () => setTalking(false),
  };
}

/** Comments and changes in one stream, newest first, then the box to add to it. */
export function EngineStream(props: {
  readonly target: AvalonWorkTarget;
  readonly space: AvalonEngineCard;
  readonly now: number;
  readonly zone: string | null;
  readonly stream: ReturnType<typeof useEngineStream>;
  readonly box: ReactNode;
  readonly onOpen: (row: Pick<AvalonEngineRow, "id" | "kind">) => void;
  /** The record went with the change taken back. */
  readonly onGone: () => void;
}) {
  const { now, space, stream, target, zone } = props;
  const { notes, undo } = stream;
  const gt = useGT();
  const m = useMessages();
  const locale = engineLocale(useLocale());
  const online = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
  const { may } = useAvalonEngineAct(target);
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const context = { now, zone: zone ?? undefined, locale, m };
  const shut = notes.state._tag === "gone" || notes.state._tag === "refused";
  const confirmRemove = (note: AvalonEngineRecordNote) =>
    Dialog.confirm({
      title: m(AVALON_ENGINE_NOTES_COPY.removeTitle),
      message: m(AVALON_ENGINE_NOTES_COPY.removeDetail),
      confirmText: m(AVALON_ENGINE_NOTES_COPY.remove),
      destructive: true,
      onConfirm: () => void notes.remove(note.noteId),
    });
  const takeBack = async (seq: number) => {
    const before = engineDoneHere(
      avalonHookApp.registry.get(avalonEngineDoneAtom),
      target,
      space.space,
    );
    const { gone, outcome } = await undo.run(m, seq);
    if (outcome._tag !== "undone") {
      if (outcome._tag === "unsent") avalonHaptics.error();
      else avalonHaptics.warning();
      return;
    }
    avalonHaptics.success();
    // The page may still offer the same way back, and it has now been taken.
    if (before === avalonHookApp.registry.get(avalonEngineDoneAtom)) {
      if (gone) sayAvalonEngineDone({ ...target, space: space.space }, outcome.say, null);
      else if (before !== null) dismissAvalonEngineDone(before.at);
    }
    if (gone) props.onGone();
  };
  return (
    <View className="gap-4">
      {undo.problem === null ? null : (
        <Notice tone="danger" message={undo.problem} onDismiss={undo.clear} />
      )}
      {undo.offer === null || undo.offer.allowed || undo.offer.why === undefined ? null : (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {undo.offer.why}
        </Text>
      )}
      {notes.state._tag !== "failed" ? null : (
        <AvalonLoadFailed
          title={m(AVALON_ENGINE_NOTES_COPY.loadFailed)}
          cause={notes.state.cause}
          onRetry={notes.refresh}
        />
      )}
      {stream.failed === null ? null : (
        <Notice
          message={stream.failed.problem}
          {...(stream.failed.retry
            ? { action: { label: m(AVALON_RETRY), onPress: stream.retry } }
            : {})}
        />
      )}
      {stream.loading ? (
        <AvalonSkeletonStatus label={gt`Loading`}>
          <AvalonWorkRowSkeletons />
        </AvalonSkeletonStatus>
      ) : stream.items.length === 0 ? null : (
        <ListSection>
          {stream.items.map((item) =>
            item._tag === "note" ? (
              <EngineNoteRow
                key={item.id}
                note={item.note}
                when={avalonEngineMoment(item.at, context)}
                canRemove={
                  item.note.canRemove &&
                  notes.canRemove &&
                  online &&
                  !space.paused &&
                  notes.removingId === null
                }
                onRemove={() => confirmRemove(item.note)}
                onOpenFile={(file) => setPreview(engineNoteFile(target.environmentId, file))}
              />
            ) : (
              <View key={item.id}>
                <Entry
                  entry={item.entry}
                  now={now}
                  zone={zone}
                  locale={locale}
                  whole={stream.all}
                  onOpen={() => props.onOpen(item.entry.record)}
                />
                {undo.offer?.seq !== item.entry.seq || !undo.offer.allowed ? null : (
                  <ListActionRow
                    icon="arrow.uturn.backward"
                    tone="accent"
                    label={gt`Undo`}
                    loading={undo.busy}
                    disabled={!online || !undo.may || !may}
                    onPress={() => void takeBack(item.entry.seq)}
                  />
                )}
              </View>
            ),
          )}
          {stream.earlier === null ? null : (
            <ListActionRow
              tone="accent"
              label={m(AVALON_SPACE_COPY.showMore)}
              loading={stream.loadingEarlier}
              disabled={!online}
              onPress={stream.earlier}
            />
          )}
        </ListSection>
      )}
      {stream.earlierProblem === null ? null : (
        <Notice tone="danger" message={stream.earlierProblem} />
      )}
      {shut ? null : props.box}
      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
    </View>
  );
}

const ICONS = {
  add: "plus",
  edit: "pencil",
  move: "arrow.right",
  reverse: "trash",
} as const satisfies Record<AvalonEngineHistoryEntry["op"], AppSymbolName>;

function Entry(props: {
  readonly entry: AvalonEngineHistoryEntry;
  readonly now: number;
  readonly zone: string | null;
  readonly locale: string | undefined;
  /** With what it started with. */
  readonly whole: boolean;
  readonly onOpen: () => void;
}) {
  const { entry } = props;
  const gt = useGT();
  const [all, setAll] = useState(false);
  const m = useMessages();
  const line = avalonEngineHistoryLine(entry, {
    now: props.now,
    zone: props.zone ?? undefined,
    locale: props.locale,
    m,
  });
  const by = [
    line.who,
    line.forWhom === null ? null : gt`for ${{ name: line.forWhom }}`,
    line.through === null ? null : gt`through ${{ name: line.through }}`,
    line.when,
  ]
    .filter((part) => part !== null)
    .join(", ");
  // The record itself says what it started with.
  const changes = entry.op === "add" && !props.whole ? [] : avalonEngineHistoryChanges(entry);
  const folds = entry.op === "add" && changes.length > AVALON_ENGINE_HISTORY_STARTED_WITH;
  const shown = folds && !all ? [] : changes;
  const cut = !folds && changes.some(isCut);
  const spoken = [
    entry.summary,
    by,
    ...shown.map(({ label, from, to }) =>
      to === null
        ? gt`Cleared ${{ field: label }}`
        : from === null
          ? `${label}: ${to}`
          : `${label}: ${from} ${gt`to`} ${to}`,
    ),
  ].join(", ");
  const body = (
    <View className="flex-row items-start gap-3 px-4 py-3">
      <View className="min-h-6 w-6 items-center justify-center">
        <SymbolView
          name={entry.via?.kind === "undo" ? "arrow.uturn.backward" : ICONS[entry.op]}
          size={16}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </View>
      <View className="min-w-0 flex-1 gap-1">
        <Text textRole="body" className="text-foreground">
          {entry.summary}
        </Text>
        <Text textRole="footnote" className="text-foreground-muted">
          {by}
        </Text>
        {shown.map((change) => (
          <Change key={change.field} change={change} whole={all} />
        ))}
      </View>
      {entry.record.own ? null : (
        <View className="min-h-6 justify-center">
          <SymbolView
            name="chevron.right"
            size={16}
            tintColorClassName="accent-chevron"
            type="monochrome"
            weight="semibold"
          />
        </View>
      )}
    </View>
  );
  return (
    <>
      {entry.record.own ? (
        <View accessible accessibilityLabel={spoken}>
          {body}
        </View>
      ) : (
        <RowPressable
          accessibilityRole="button"
          accessibilityLabel={spoken}
          accessibilityHint={gt`Open ${{ record: entry.record.title || entry.record.one }}`}
          onPress={props.onOpen}
        >
          {body}
        </RowPressable>
      )}
      {folds || cut ? (
        <ListActionRow
          icon={all ? "chevron.up" : "chevron.down"}
          tone="accent"
          label={
            all
              ? gt`Show less`
              : folds
                ? m(AVALON_ENGINE_PAGE_COPY.startedWith(changes.length))
                : gt`Show all of it`
          }
          onPress={() => setAll(!all)}
        />
      ) : null}
    </>
  );
}

const LINES = 3;
/** Whether long words are likely to run past the lines shown at first. */
const isCut = ({ from, to, long }: AvalonEngineHistoryFieldChange) =>
  long === true &&
  [from, to].some(
    (text) => text !== null && (text.length > 100 || text.split("\n").length > LINES),
  );

/** One field, from what to what. Long words stand one over the other. */
function Change(props: {
  readonly change: AvalonEngineHistoryFieldChange;
  readonly whole: boolean;
}) {
  const lines = props.whole ? {} : { numberOfLines: LINES };
  const { label, from, to, long } = props.change;
  const gt = useGT();
  const quiet = "text-foreground-muted";
  if (long === true)
    return (
      <View className="gap-0.5">
        <Text textRole="footnote" className={quiet}>
          {label}
        </Text>
        {from === null ? null : (
          <Text textRole="footnote" {...lines} className="text-foreground-muted line-through">
            {from}
          </Text>
        )}
        {to === null ? null : (
          <Text textRole="footnote" {...lines} className="text-foreground">
            {to}
          </Text>
        )}
      </View>
    );
  if (to === null)
    return from === null ? null : (
      <Text textRole="footnote" className={quiet}>
        {gt`Cleared ${{ field: label }}`}{" "}
        <Text textRole="footnote" className="text-foreground-muted line-through">
          {from}
        </Text>
      </Text>
    );
  return (
    <Text textRole="footnote" className={quiet}>
      {label}:{" "}
      {from === null ? null : (
        <>
          <Text textRole="footnote" className="text-foreground-muted line-through">
            {from}
          </Text>{" "}
          {gt`to`}{" "}
        </>
      )}
      <Text textRole="footnote" className="text-foreground">
        {to}
      </Text>
    </Text>
  );
}
