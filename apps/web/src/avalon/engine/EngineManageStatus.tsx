import {
  AVALON_ENGINE_MANAGE_COPY,
  avalonQuietSays,
} from "@t3tools/client-runtime/avalon/engine/manageCopy";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import { useAtomValue } from "@effect/atom-react";
import { avalonPartsStay } from "@t3tools/client-runtime/avalon/engine/places";
import { useGT, useLocale, useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Switch } from "../../components/ui/switch";
import { cn } from "../../lib/utils";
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
  const [asking, setAsking] = useState<"pause" | "archive" | null>(null);
  const [keeps, setKeeps] = useState(true);
  const ask = (what: "pause" | "archive") => {
    setKeeps(true);
    setAsking(what);
  };
  if (people._tag !== "ready")
    return <ManageGap target={target} state={people} online={online} onRetry={refresh} />;
  const { stays, roles, quiet } = people.value;
  const held = roles.some((role) => role.everyone !== undefined || role.people.length > 0);
  const blocked = busy || !online || !may;
  const { name } = space;
  const stay = avalonPartsStay(shown.spaces, space.space, locale, m);
  const goesOn = quiet?.goesOn === true;
  const stops = avalonQuietSays(
    quiet && { ...quiet, goesOn: goesOn && keeps },
    "asking",
    locale,
    m,
  );
  const withParts = (text: string) => [text, stops, stay].filter((one) => one !== null).join(" ");
  const cancel = stops === null ? {} : { cancel: m(AVALON_ENGINE_MANAGE_COPY.keepItRunning) };
  const asks = {
    pause: {
      title: gt`Pause ${name}?`,
      detail: withParts(m(AVALON_ENGINE_MANAGE_COPY.pauseDetail)),
      action: gt({ context: "button, pauses a Space" })`Pause`,
      ...cancel,
    },
    archive: {
      title: gt`Archive ${name}?`,
      detail: withParts(
        !held
          ? m(AVALON_ENGINE_MANAGE_COPY.archiveDetailSidebar)
          : m(AVALON_ENGINE_MANAGE_COPY.archiveRolesDetailSidebar),
      ),
      action: gt({ context: "button, archives a Space" })`Archive`,
      ...cancel,
      destructive: true,
    },
  };
  return (
    <>
      <ManageNotice online={online} may={may} problem={problem} />
      <SpaceSurface className="flex flex-col gap-3 px-4 py-3.5">
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden
            className={cn(
              "size-2 shrink-0 rounded-full",
              space.paused ? "bg-warning" : "bg-success",
            )}
          />
          <h3 className="min-w-0 flex-1 text-sm font-semibold text-foreground">
            {m(
              space.paused
                ? AVALON_ENGINE_MANAGE_COPY.itIsPaused
                : AVALON_ENGINE_MANAGE_COPY.itIsOn,
            )}
          </h3>
          <Switch
            size="sm"
            checked={!space.paused}
            disabled={blocked}
            aria-label={space.paused ? m(AVALON_ENGINE_MANAGE_COPY.turnItBackOn) : gt`Pause it`}
            onCheckedChange={(on) => (on ? void pause(space.space, false) : ask("pause"))}
          />
        </div>
        {space.paused ? (
          <p className="text-sm text-muted-foreground wrap-anywhere">
            {[
              m(AVALON_ENGINE_MANAGE_COPY.pausedDetail),
              avalonQuietSays(quiet, "paused", locale, m),
            ]
              .filter((one) => one !== null)
              .join(" ")}
          </p>
        ) : null}
      </SpaceSurface>
      <SpaceSurface className="flex flex-col gap-3 px-4 py-3.5" data-engine-archive>
        <SpaceHeading title={gt({ context: "heading, putting a Space away" })`Archive`} />
        {stays === undefined ? (
          <Button
            size="sm"
            variant="outline"
            className="self-start"
            disabled={blocked}
            aria-busy={busy}
            onClick={() => ask("archive")}
          >
            {gt`Archive it`}
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground wrap-anywhere">{stays}</p>
        )}
      </SpaceSurface>
      <EngineDone {...props} />
      <AvalonConfirm
        ask={asking === null ? null : asks[asking]}
        onConfirm={() => {
          const letGo = goesOn && !keeps;
          if (asking === "archive") void archive(space.space, letGo).then(refresh);
          else if (asking === "pause") void pause(space.space, true, letGo).then(refresh);
        }}
        onClose={() => setAsking(null)}
      >
        {goesOn ? (
          <label className="flex min-h-11 items-center justify-between gap-3 overflow-x-clip text-sm text-foreground">
            {m(AVALON_ENGINE_MANAGE_COPY.keepReminding)}
            <Switch size="sm" checked={keeps} onCheckedChange={setKeeps} />
          </label>
        ) : null}
      </AvalonConfirm>
    </>
  );
}

/** Everything an owner did to the Space itself, newest first. */
function EngineDone(props: EngineManagePartProps) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const { read, notes, more, busy, problem, refresh } = useAvalonEngineNotes(
    props.target,
    props.space.space,
  );
  return (
    <section className="flex flex-col gap-2">
      <SpaceHeading title={m(AVALON_ENGINE_MANAGE_COPY.whatWasDoneHere)} />
      {read._tag === "loading" && props.online ? (
        <SpaceRowSkeletons rows={2} />
      ) : read._tag !== "ready" ? (
        <ManageGap target={props.target} state={read} online={props.online} onRetry={refresh} />
      ) : notes.length === 0 ? (
        <p className="text-sm text-muted-foreground">{gt`Nothing yet.`}</p>
      ) : (
        <ol className="flex flex-col divide-y divide-border/60">
          {notes.map((note) => {
            const when = formatAvalonWhen(note.at, "dateTime", { locale });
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
