import { formatAvalonWhen } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { avalonPartsStay } from "@t3tools/client-runtime/avalon/engine/places";
import { useGT, useLocale, useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { AvalonConfirm } from "../AvalonConfirm";
import { SpaceHeading, SpaceRowSkeletons, SpaceSurface } from "../space/surfaces";
import type { EngineManagePartProps } from "./engineHost";
import { ManageGap, ManageNotice } from "./engineManageParts";
import { avalonEngineShownAtom } from "./avalonEngineHooks";
import {
  useAvalonEngineArchive,
  useAvalonEngineNotes,
  useAvalonEnginePeople,
} from "./avalonEngineGovernHooks";

/** Whether a Space is on: pausing it, putting it away, and everything done to it so far. */
export function EngineManageStatus(props: EngineManagePartProps) {
  const { target, space, online } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const shown = useAtomValue(avalonEngineShownAtom(target));
  const { people, refresh } = useAvalonEnginePeople(target, space.space);
  const { may, busy, problem, archive, pause } = useAvalonEngineArchive(target);
  const [asking, setAsking] = useState<"pause" | "resume" | "archive" | null>(null);
  if (people._tag !== "ready")
    return <ManageGap target={target} state={people} online={online} onRetry={refresh} />;
  const { stays, roles } = people.value;
  const holders = new Set(roles.flatMap((role) => role.people.map((one) => one.id))).size;
  const blocked = busy || !online || !may;
  const { name } = space;
  const stay = avalonPartsStay(shown.spaces, space.space, locale, m);
  const withParts = (text: string) => (stay === null ? text : `${text} ${stay}`);
  const asks = {
    pause: {
      title: gt`Pause ${name}?`,
      detail: withParts(
        gt`People can still read it. Nothing in it can be changed, by a person or an agent, until an owner turns it back on.`,
      ),
      action: gt({ context: "button, pauses a Space" })`Pause`,
    },
    resume: {
      title: gt`Turn ${name} back on?`,
      detail: gt`People can change its records again.`,
      action: gt({ context: "button, turns a paused Space on" })`Turn on`,
    },
    archive: {
      title: gt`Archive ${name}?`,
      detail: withParts(
        holders === 0
          ? gt`It leaves everyone's Spaces and nobody can open it. Its records, versions and roles are kept, and you can bring it back from Archived in the sidebar.`
          : gt`It leaves everyone's Spaces, and people with a role lose it until it is back. Its records, versions and roles are kept, and you can bring it back from Archived in the sidebar.`,
      ),
      action: gt({ context: "button, archives a Space" })`Archive`,
      destructive: true,
    },
  };
  return (
    <>
      <ManageNotice online={online} may={may} problem={problem} />
      <SpaceSurface className="flex flex-col gap-3 px-4 py-3.5">
        <SpaceHeading title={space.paused ? gt`It is paused` : gt`It is on`} />
        <p className="text-sm text-muted-foreground">
          {space.paused
            ? gt`People can read it, but nothing in it can be changed.`
            : gt`Pause it to stop every change while people can still read it.`}
        </p>
        <Button
          size="sm"
          variant={space.paused ? "default" : "outline"}
          className="self-start"
          disabled={blocked}
          aria-busy={busy}
          onClick={() => setAsking(space.paused ? "resume" : "pause")}
        >
          {space.paused ? gt`Turn it back on` : gt`Pause it`}
        </Button>
      </SpaceSurface>
      <SpaceSurface className="flex flex-col gap-3 px-4 py-3.5" data-engine-archive>
        <SpaceHeading title={gt({ context: "heading, putting a Space away" })`Archive`} />
        <p className="text-sm text-muted-foreground wrap-anywhere">
          {stays ??
            gt`Take it out of everyone's way. Everything in it is kept, and you can bring it back.`}
        </p>
        {stays === undefined ? (
          <Button
            size="sm"
            variant="outline"
            className="self-start"
            disabled={blocked}
            aria-busy={busy}
            onClick={() => setAsking("archive")}
          >
            {gt`Archive it`}
          </Button>
        ) : null}
      </SpaceSurface>
      <EngineDone {...props} />
      <AvalonConfirm
        ask={asking === null ? null : asks[asking]}
        onConfirm={() => {
          if (asking === "archive") void archive(space.space).then(refresh);
          else if (asking !== null) void pause(space.space, asking === "pause");
        }}
        onClose={() => setAsking(null)}
      />
    </>
  );
}

/** Everything an owner did to the Space itself, newest first. */
function EngineDone(props: EngineManagePartProps) {
  const gt = useGT();
  const locale = useLocale();
  const { read, notes, more, busy, problem, refresh } = useAvalonEngineNotes(
    props.target,
    props.space.space,
  );
  return (
    <section className="flex flex-col gap-2">
      <SpaceHeading title={gt`What was done here`} />
      {read._tag === "loading" && props.online ? (
        <SpaceRowSkeletons rows={2} />
      ) : read._tag !== "ready" ? (
        <ManageGap target={props.target} state={read} online={props.online} onRetry={refresh} />
      ) : notes.length === 0 ? (
        <p className="text-sm text-muted-foreground">{gt`Nothing yet.`}</p>
      ) : (
        <ol className="flex flex-col divide-y divide-border/60">
          {notes.map((note) => {
            const when = formatAvalonWhen(note.at, "dateTime", { zone: props.zone, locale });
            return (
              <li key={note.seq} className="flex flex-col gap-0.5 py-2.5">
                <span className="text-sm text-foreground wrap-anywhere">{note.say}</span>
                <span className="text-xs text-muted-foreground">
                  {gt`${{ name: note.by.name }}, ${{ when }}`}
                </span>
              </li>
            );
          })}
        </ol>
      )}
      <ManageNotice online may problem={problem} />
      {more === null ? null : (
        <Button
          size="sm"
          variant="ghost"
          className="self-start"
          disabled={busy || !props.online}
          aria-busy={busy}
          onClick={() => void more()}
        >
          {gt`Show older`}
        </Button>
      )}
    </section>
  );
}
