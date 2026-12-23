import { KIN_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/kin/engine/manageCopy";
import { useAtomValue } from "@effect/atom-react";
import { kinPartsStay } from "@t3tools/client-runtime/kin/engine/places";
import { formatKinWhen } from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../../../components/ui/Dialog";
import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
import { ListSection } from "../../../../components/ui/ListSection";
import { KinSkeletonStatus, KinWorkRowSkeletons } from "../../components/KinSkeletons";
import { kinHaptics } from "../../kinHaptics";
import type { KinWorkTarget } from "../../state/useKinWork";
import { engineLocale } from "../enginePage";
import { kinEngineShownAtom } from "../useKinEngine";
import { GovernGap, GovernNotice } from "./EngineGovernParts";
import { governBlocked, governHeld } from "./governState";
import type {
  useKinEngineArchive,
  useKinEngineNotes,
  useKinEnginePeople,
} from "./useKinEngineGovern";

const withParts = (say: string, stay: string | null) => (stay === null ? say : `${say} ${stay}`);

/** Whether a Space is on: pausing it, putting it away, and everything done to it so far. */
export function EngineGovernStatus(props: {
  readonly target: KinWorkTarget;
  readonly space: string;
  readonly spaceName: string;
  readonly paused: boolean;
  readonly zone: string | null;
  readonly online: boolean;
  readonly peopleState: ReturnType<typeof useKinEnginePeople>;
  readonly archiveState: ReturnType<typeof useKinEngineArchive>;
  readonly notesState: ReturnType<typeof useKinEngineNotes>;
  readonly onArchived: () => void;
  readonly onProblem: () => void;
}) {
  const { target, space, spaceName, paused, online, peopleState, archiveState, notesState } = props;
  const { people, refresh } = peopleState;
  const { may, busy, problem, clear, archive, pause } = archiveState;
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const stay = kinPartsStay(useAtomValue(kinEngineShownAtom(target)).spaces, space, locale, m);
  const [pending, setPending] = useState<"pause" | "archive" | null>(null);

  if (people._tag !== "ready")
    return <GovernGap target={target} state={people} online={online} onRetry={refresh} />;

  const { stays } = people.value;
  const held = governHeld(people.value);
  const blocked = governBlocked({ online, may, busy });

  const runPause = async (nextPaused: boolean) => {
    if (busy) return;
    setPending("pause");
    const done = await pause(space, nextPaused);
    setPending(null);
    if (done !== null) {
      kinHaptics.success();
      notesState.refresh();
    } else {
      kinHaptics.error();
      props.onProblem();
    }
  };

  const runArchive = async () => {
    if (busy) return;
    setPending("archive");
    const done = await archive(space);
    setPending(null);
    refresh();
    if (done !== null) {
      kinHaptics.success();
      props.onArchived();
    } else {
      kinHaptics.error();
      props.onProblem();
    }
  };

  const askPause = () => {
    clear();
    if (paused) return void runPause(false);
    void Dialog.confirm({
      title: gt`Pause ${{ name: spaceName }}?`,
      message: withParts(m(KIN_ENGINE_MANAGE_COPY.pauseDetail), stay),
      confirmText: gt({ context: "button, pauses a Space" })`Pause`,
      onConfirm: () => void runPause(true),
    });
  };

  const askArchive = () => {
    clear();
    void Dialog.confirm({
      title: gt`Archive ${{ name: spaceName }}?`,
      message: withParts(
        !held
          ? m(KIN_ENGINE_MANAGE_COPY.archiveDetailAllSpaces)
          : m(KIN_ENGINE_MANAGE_COPY.archiveRolesDetailAllSpaces),
        stay,
      ),
      confirmText: gt({ context: "button, archives a Space" })`Archive`,
      destructive: true,
      onConfirm: () => void runArchive(),
    });
  };

  return (
    <>
      <GovernNotice online={online} may={may} problem={problem} onDismiss={clear} />
      <ListSection>
        <ListRowLayout
          label={paused ? m(KIN_ENGINE_MANAGE_COPY.itIsPaused) : m(KIN_ENGINE_MANAGE_COPY.itIsOn)}
          {...(paused ? { description: m(KIN_ENGINE_MANAGE_COPY.pausedDetail) } : {})}
        />
        <ListActionRow
          icon={paused ? "play" : "pause"}
          tone="accent"
          label={paused ? m(KIN_ENGINE_MANAGE_COPY.turnItBackOn) : gt`Pause it`}
          disabled={blocked}
          loading={busy && pending === "pause"}
          onPress={askPause}
        />
      </ListSection>
      <ListSection title={gt({ context: "heading, putting a Space away" })`Archive`}>
        {stays === undefined ? (
          <ListActionRow
            icon="archivebox"
            tone="danger"
            label={gt`Archive it`}
            disabled={blocked}
            loading={busy && pending === "archive"}
            onPress={askArchive}
          />
        ) : (
          <ListRowLayout label={gt`Can't be archived right now`} description={stays} />
        )}
      </ListSection>
      <EngineDone
        target={target}
        zone={props.zone}
        locale={locale}
        online={online}
        state={notesState}
      />
    </>
  );
}

/** Everything an owner did to the Space itself, newest first. */
function EngineDone(props: {
  readonly target: KinWorkTarget;
  readonly zone: string | null;
  readonly locale: string;
  readonly online: boolean;
  readonly state: ReturnType<typeof useKinEngineNotes>;
}) {
  const gt = useGT();
  const m = useMessages();
  const { read, notes, more, busy, problem, clear, refresh } = props.state;
  return (
    <>
      {read._tag === "loading" && props.online ? (
        <ListSection title={m(KIN_ENGINE_MANAGE_COPY.whatWasDoneHere)}>
          <KinSkeletonStatus label={gt`Loading`}>
            <KinWorkRowSkeletons />
          </KinSkeletonStatus>
        </ListSection>
      ) : read._tag !== "ready" ? (
        <GovernGap target={props.target} state={read} online={props.online} onRetry={refresh} />
      ) : (
        <ListSection title={m(KIN_ENGINE_MANAGE_COPY.whatWasDoneHere)}>
          {notes.length === 0 ? (
            <ListRowLayout label={gt`Nothing yet.`} disabled />
          ) : (
            notes.map((note) => {
              const when = formatKinWhen(note.at, "dateTime", {
                zone: props.zone ?? undefined,
                locale: engineLocale(props.locale),
              });
              return (
                <ListRowLayout
                  key={note.seq}
                  label={note.say}
                  description={gt`${{ name: note.by.name }}, ${{ when }}`}
                />
              );
            })
          )}
          {more === null ? null : (
            <ListActionRow
              tone="accent"
              label={gt`Show older`}
              disabled={busy || !props.online}
              loading={busy}
              onPress={() => void more()}
            />
          )}
        </ListSection>
      )}
      <GovernNotice online may problem={problem} onDismiss={clear} />
    </>
  );
}
