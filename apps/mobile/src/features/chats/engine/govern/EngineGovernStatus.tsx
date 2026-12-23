import { useAtomValue } from "@effect/atom-react";
import { avalonPartsStay } from "@t3tools/client-runtime/avalon/engine/places";
import { formatAvalonWhen } from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../../../components/ui/Dialog";
import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
import { ListSection } from "../../../../components/ui/ListSection";
import { AvalonSkeletonStatus, AvalonWorkRowSkeletons } from "../../components/AvalonSkeletons";
import { avalonHaptics } from "../../avalonHaptics";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import { engineLocale } from "../enginePage";
import { avalonEngineShownAtom } from "../useAvalonEngine";
import { EngineGovernIcon } from "./EngineGovernIcon";
import { GovernGap, GovernNotice } from "./EngineGovernParts";
import { governBlocked, governRoleHoldersCount } from "./governState";
import type {
  useAvalonEngineArchive,
  useAvalonEngineNotes,
  useAvalonEnginePeople,
} from "./useAvalonEngineGovern";

const withParts = (say: string, stay: string | null) => (stay === null ? say : `${say} ${stay}`);

/** Whether a Space is on: pausing it, putting it away, and everything done to it so far. */
export function EngineGovernStatus(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly spaceName: string;
  readonly paused: boolean;
  readonly zone: string | null;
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
  const [pending, setPending] = useState<"pause" | "archive" | null>(null);

  if (people._tag !== "ready")
    return <GovernGap target={target} state={people} online={online} onRetry={refresh} />;

  const { stays } = people.value;
  const holders = governRoleHoldersCount(people.value);
  const blocked = governBlocked({ online, may, busy });

  const runPause = async (nextPaused: boolean) => {
    if (busy) return;
    setPending("pause");
    const done = await pause(space, nextPaused);
    setPending(null);
    if (done !== null) {
      avalonHaptics.success();
      notesState.refresh();
    } else {
      avalonHaptics.error();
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
      avalonHaptics.success();
      props.onArchived();
    } else {
      avalonHaptics.error();
      props.onProblem();
    }
  };

  const askPause = () => {
    clear();
    void Dialog.confirm(
      paused
        ? {
            title: gt`Turn ${{ name: spaceName }} back on?`,
            message: gt`People can change its records again.`,
            confirmText: gt({ context: "button, turns a paused Space on" })`Turn on`,
            onConfirm: () => void runPause(false),
          }
        : {
            title: gt`Pause ${{ name: spaceName }}?`,
            message: withParts(
              gt`People can still read it. Nothing in it can be changed, by a person or an agent, until an owner turns it back on.`,
              stay,
            ),
            confirmText: gt({ context: "button, pauses a Space" })`Pause`,
            onConfirm: () => void runPause(true),
          },
    );
  };

  const askArchive = () => {
    clear();
    void Dialog.confirm({
      title: gt`Archive ${{ name: spaceName }}?`,
      message: withParts(
        holders === 0
          ? gt`It leaves everyone's Spaces and nobody can open it. Its records, versions and roles are kept, and you can bring it back from Archived in All Spaces.`
          : gt`It leaves everyone's Spaces, and people with a role lose it until it is back. Its records, versions and roles are kept, and you can bring it back from Archived in All Spaces.`,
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
          label={paused ? gt`It is paused` : gt`It is on`}
          description={
            paused
              ? gt`People can read it, but nothing in it can be changed.`
              : gt`Pause it to stop every change while people can still read it.`
          }
        />
        <ListActionRow
          icon={paused ? "play" : "pause"}
          tone="accent"
          label={paused ? gt`Turn it back on` : gt`Pause it`}
          disabled={blocked}
          loading={busy && pending === "pause"}
          onPress={askPause}
        />
      </ListSection>
      <EngineGovernIcon target={target} space={space} spaceName={spaceName} online={online} />
      <ListSection title={gt({ context: "heading, putting a Space away" })`Archive`}>
        <ListRowLayout
          label={stays === undefined ? gt`Put this Space away` : gt`Can't be archived right now`}
          description={
            stays ??
            gt`Take it out of everyone's way. Everything in it is kept, and you can bring it back.`
          }
        />
        {stays === undefined ? (
          <ListActionRow
            icon="archivebox"
            tone="danger"
            label={gt`Archive it`}
            disabled={blocked}
            loading={busy && pending === "archive"}
            onPress={askArchive}
          />
        ) : null}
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
  readonly target: AvalonWorkTarget;
  readonly zone: string | null;
  readonly locale: string;
  readonly online: boolean;
  readonly state: ReturnType<typeof useAvalonEngineNotes>;
}) {
  const gt = useGT();
  const { read, notes, more, busy, problem, clear, refresh } = props.state;
  return (
    <>
      {read._tag === "loading" && props.online ? (
        <ListSection title={gt`What was done here`}>
          <AvalonSkeletonStatus label={gt`Loading`}>
            <AvalonWorkRowSkeletons />
          </AvalonSkeletonStatus>
        </ListSection>
      ) : read._tag !== "ready" ? (
        <GovernGap target={props.target} state={read} online={props.online} onRetry={refresh} />
      ) : (
        <ListSection title={gt`What was done here`}>
          {notes.length === 0 ? (
            <ListRowLayout label={gt`Nothing yet.`} disabled />
          ) : (
            notes.map((note) => {
              const when = formatAvalonWhen(note.at, "dateTime", {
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
