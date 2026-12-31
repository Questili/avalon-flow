import {
  AVALON_ENGINE_MANAGE_COPY,
  avalonQuietSays,
} from "@t3tools/client-runtime/avalon/engine/manageCopy";
import { useAtomValue } from "@effect/atom-react";
import { avalonPartsStay } from "@t3tools/client-runtime/avalon/engine/places";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../../../components/ui/Dialog";
import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
import { ListSection } from "../../../../components/ui/ListSection";
import { ThemedSwitch } from "../../../../components/ui/ThemedSwitch";
import { AvalonDot } from "../../components/AvalonMarks";
import { AvalonSkeletonStatus, AvalonWorkRowSkeletons } from "../../components/AvalonSkeletons";
import { avalonHaptics } from "../../avalonHaptics";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import { engineLocale } from "../enginePage";
import { avalonEngineShownAtom } from "../useAvalonEngine";
import { GovernGap, GovernNotice } from "./EngineGovernParts";
import { governBlocked, governHeld } from "./governState";
import type {
  useAvalonEngineArchive,
  useAvalonEngineNotes,
  useAvalonEnginePeople,
} from "./useAvalonEngineGovern";

const together = (...said: ReadonlyArray<string | null>) =>
  said.filter((one) => one !== null).join(" ");

/** Whether a Space is on: pausing it, putting it away, and everything done to it so far. */
export function EngineGovernStatus(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly spaceName: string;
  readonly paused: boolean;
  readonly online: boolean;
  readonly peopleState: ReturnType<typeof useAvalonEnginePeople>;
  readonly archiveState: ReturnType<typeof useAvalonEngineArchive>;
  readonly notesState: ReturnType<typeof useAvalonEngineNotes>;
  readonly onArchived: () => void;
  readonly onProblem: () => void;
}) {
  const { target, space, spaceName, paused, online, peopleState, archiveState, notesState } = props;
  const { people, refresh } = peopleState;
  const { may, busy, problem, clear, archive, pause } = archiveState;
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const stay = avalonPartsStay(
    useAtomValue(avalonEngineShownAtom(target)).spaces,
    space,
    locale,
    m,
  );
  const [pending, setPending] = useState<"archive" | null>(null);

  if (people._tag !== "ready")
    return <GovernGap target={target} state={people} online={online} onRetry={refresh} />;

  const { stays, quiet } = people.value;
  const stops = avalonQuietSays(quiet, "asking", locale, m);
  const cancel = stops === null ? {} : { cancelText: m(AVALON_ENGINE_MANAGE_COPY.keepItRunning) };
  const held = governHeld(people.value);
  const blocked = governBlocked({ online, may, busy });

  const runPause = async (nextPaused: boolean, letGo = false) => {
    if (busy) return;
    const done = await pause(space, nextPaused, letGo);
    if (done !== null) {
      avalonHaptics.success();
      refresh();
      notesState.refresh();
    } else {
      avalonHaptics.error();
      props.onProblem();
    }
  };

  const runArchive = async (letGo = false) => {
    if (busy) return;
    setPending("archive");
    const done = await archive(space, letGo);
    setPending(null);
    refresh();
    if (done !== null) {
      avalonHaptics.success();
      props.onArchived();
    } else {
      avalonHaptics.error();
      props.onProblem();
    }
  };

  /** With something still due that can go on elsewhere, letting its reminders go is a third answer. */
  const confirm = (
    ask: Parameters<typeof Dialog.confirm>[0] & { readonly message: string },
    letGo: { readonly text: string; readonly onPress: () => void },
  ) => {
    if (quiet?.goesOn !== true) return void Dialog.confirm(ask);
    Dialog.alert(ask.title, ask.message, [
      // Plain: Android puts a bin over a dialog with a destructive answer, and nothing is deleted.
      letGo,
      { text: m(AVALON_ENGINE_MANAGE_COPY.keepItRunning), style: "cancel" },
      { text: ask.confirmText, onPress: ask.onConfirm },
    ]);
  };

  const askPause = () => {
    clear();
    if (paused) return void runPause(false);
    confirm(
      {
        title: gt`Pause ${{ name: spaceName }}?`,
        message: together(m(AVALON_ENGINE_MANAGE_COPY.pauseDetail), stops, stay),
        ...cancel,
        confirmText: gt({ context: "button, pauses a Space" })`Pause`,
        onConfirm: () => void runPause(true),
      },
      {
        text: m(AVALON_ENGINE_MANAGE_COPY.pauseLetGo),
        onPress: () => void runPause(true, true),
      },
    );
  };

  const askArchive = () => {
    clear();
    confirm(
      {
        title: gt`Archive ${{ name: spaceName }}?`,
        message: together(
          !held
            ? m(AVALON_ENGINE_MANAGE_COPY.archiveDetailAllSpaces)
            : m(AVALON_ENGINE_MANAGE_COPY.archiveRolesDetailAllSpaces),
          stops,
          stay,
        ),
        ...cancel,
        confirmText: gt({ context: "button, archives a Space" })`Archive`,
        destructive: true,
        onConfirm: () => void runArchive(),
      },
      {
        text: m(AVALON_ENGINE_MANAGE_COPY.archiveLetGo),
        onPress: () => void runArchive(true),
      },
    );
  };

  return (
    <>
      <GovernNotice online={online} may={may} problem={problem} onDismiss={clear} />
      <ListSection>
        <ListRowLayout
          leading={<AvalonDot tone={paused ? "warning" : "ok"} />}
          label={
            paused ? m(AVALON_ENGINE_MANAGE_COPY.itIsPaused) : m(AVALON_ENGINE_MANAGE_COPY.itIsOn)
          }
          {...(paused
            ? {
                description: together(
                  m(AVALON_ENGINE_MANAGE_COPY.pausedDetail),
                  avalonQuietSays(quiet, "paused", locale, m),
                ),
              }
            : {})}
          accessory={
            <ThemedSwitch
              accessibilityLabel={paused ? m(AVALON_ENGINE_MANAGE_COPY.turnItBackOn) : gt`Pause it`}
              disabled={blocked}
              style={{ alignSelf: "center" }}
              onValueChange={askPause}
              value={!paused}
            />
          }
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
      <EngineDone target={target} locale={locale} online={online} state={notesState} />
    </>
  );
}

/** Everything an owner did to the Space itself, newest first. */
function EngineDone(props: {
  readonly target: AvalonWorkTarget;
  readonly locale: string;
  readonly online: boolean;
  readonly state: ReturnType<typeof useAvalonEngineNotes>;
}) {
  const gt = useGT();
  const m = useMessages();
  const { read, notes, more, busy, problem, clear, refresh } = props.state;
  return (
    <>
      {read._tag === "loading" && props.online ? (
        <ListSection title={m(AVALON_ENGINE_MANAGE_COPY.whatWasDoneHere)}>
          <AvalonSkeletonStatus label={gt`Loading`}>
            <AvalonWorkRowSkeletons />
          </AvalonSkeletonStatus>
        </ListSection>
      ) : read._tag !== "ready" ? (
        <GovernGap target={props.target} state={read} online={props.online} onRetry={refresh} />
      ) : (
        <ListSection title={m(AVALON_ENGINE_MANAGE_COPY.whatWasDoneHere)}>
          {notes.length === 0 ? (
            <ListRowLayout label={gt`Nothing yet.`} disabled />
          ) : (
            notes.map((note) => {
              const when = formatAvalonWhen(note.at, "dateTime", {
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
