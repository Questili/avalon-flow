import { useAtomValue } from "@effect/atom-react";
import {
  formatAvalonWhen,
  type AvalonEngineDraftView,
  type AvalonEngineVersion,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useLocale } from "gt-react";
import { useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { AvalonConfirm } from "../AvalonConfirm";
import { SpaceHeading, SpaceNote, SpaceSurface } from "../space/surfaces";
import type { AvalonWorkTarget } from "../useAvalonWork";
import type { EngineManagePartProps } from "./engineHost";
import { intoView, ManageGap, ManageNotice } from "./engineManageParts";
import { useAvalonEngineVersions } from "./avalonEngineGovernHooks";
import { avalonEngineShownAtom } from "./avalonEngineHooks";

/** Opens a Space's draft, where it is checked and put live. */
export function useOpenEngineDraft({ environmentId, orgId }: AvalonWorkTarget) {
  const navigate = useNavigate();
  return (space: string) =>
    void navigate({
      to: "/avalon/$environmentId/$orgId/engine/$space/draft",
      params: { environmentId, orgId, space },
    });
}

/** Whether a draft of this Space is waiting, which another draft would write over. */
export const useEngineDraftWaits = (target: AvalonWorkTarget, space: string) =>
  useAtomValue(avalonEngineShownAtom(target)).drafts.some((one) => one.draftId === space);

/** Every version of a Space, newest first, who put each live and when, and the way back to one. */
export function EngineManageVersions(props: EngineManagePartProps) {
  const { target, space, online } = props;
  const gt = useGT();
  const locale = useLocale();
  const { versions, refresh, may, busy, problem, clear, goBack } = useAvalonEngineVersions(
    target,
    space.space,
  );
  const waits = useEngineDraftWaits(target, space.space);
  const openDraft = useOpenEngineDraft(target);
  const [asking, setAsking] = useState<AvalonEngineVersion | null>(null);
  const [misfits, setMisfits] = useState<{
    readonly version: number;
    readonly draft: AvalonEngineDraftView;
  } | null>(null);
  if (versions._tag !== "ready")
    return <ManageGap target={target} state={versions} online={online} onRetry={refresh} />;
  const all = versions.value.versions;
  const live = all.find((one) => one.live);
  const blocked = busy || !online || !may;
  const back = async (version: number) => {
    setMisfits(null);
    const draft = await goBack(version, waits);
    refresh();
    if (draft === null) return;
    if (draft.problems.length > 0) setMisfits({ version, draft });
    else openDraft(space.space);
  };
  return (
    <>
      <ManageNotice online={online} may={may} problem={problem} />
      {misfits === null ? null : (
        <SpaceSurface ref={intoView} className="flex flex-col gap-3 px-4 py-3.5" role="alert">
          <SpaceHeading
            title={gt`Version ${{ version: misfits.version }} doesn't fit today's records`}
          />
          <p className="text-sm text-muted-foreground">
            {gt`Nothing has changed for anyone. Fix these first, then go back again.`}
          </p>
          <ul className="flex list-disc flex-col gap-1.5 ps-4 text-sm">
            {misfits.draft.problems.map((one) => (
              <li key={`${one.place}:${one.say}`} className="wrap-anywhere">
                {one.say}
              </li>
            ))}
          </ul>
          <Button
            size="sm"
            variant="outline"
            className="self-start"
            onClick={() => openDraft(space.space)}
          >
            {gt`Open the draft`}
          </Button>
        </SpaceSurface>
      )}
      <ol className="flex flex-col gap-3">
        {all.map((one) => {
          const when = formatAvalonWhen(one.at, "dateTimeYear", { zone: props.zone, locale });
          return (
            <li key={one.version}>
              <SpaceSurface
                className="flex flex-col gap-2 px-4 py-3.5"
                data-engine-version={one.version}
              >
                <SpaceHeading
                  title={gt`Version ${{ version: one.version }}`}
                  aside={
                    one.live ? (
                      <Badge variant="success">
                        {gt({ context: "badge, the version people use now" })`Live`}
                      </Badge>
                    ) : null
                  }
                />
                <p className="text-xs text-muted-foreground">
                  {gt`Published by ${{ name: one.by.name }}, ${{ when }}`}
                </p>
                {one.backTo === undefined ? null : (
                  <p className="text-sm text-foreground">
                    {gt`Went back to version ${{ version: one.backTo }}.`}
                  </p>
                )}
                {one.why === undefined ? null : (
                  <p className="text-sm text-foreground wrap-anywhere">{one.why}</p>
                )}
                <VersionSays says={one.says} />
                {one.live ? null : one.version === live?.backTo ? (
                  <p className="text-xs text-muted-foreground">{gt`This is what is live now.`}</p>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    className="self-start"
                    disabled={blocked}
                    aria-busy={busy}
                    onClick={() => {
                      clear();
                      setAsking(one);
                    }}
                  >
                    {gt`Go back to version ${{ version: one.version }}`}
                  </Button>
                )}
              </SpaceSurface>
            </li>
          );
        })}
      </ol>
      {all.length > 1 ? null : (
        <SpaceNote>{gt`When this Space changes, you can come back here to undo it.`}</SpaceNote>
      )}
      <AvalonConfirm
        ask={
          asking === null
            ? null
            : {
                title: gt`Go back to version ${{ version: asking.version }}?`,
                detail: gt`This makes a draft of it. Everyone keeps using version ${{ live: live?.version ?? 0 }} until the draft is checked and you put it live.`,
                action: gt`Make the draft`,
              }
        }
        onConfirm={() => {
          if (asking !== null) void back(asking.version);
        }}
        onClose={() => setAsking(null)}
      >
        <ul className="flex list-disc flex-col gap-1 ps-4 text-start text-sm text-muted-foreground">
          <li>
            {gt`Today's records are kept. If some don't fit that version, you're told which before anything changes.`}
          </li>
          <li>{gt`No version is lost, so you can come forward again.`}</li>
          {waits ? (
            <li className="text-foreground">
              {gt`The draft that is waiting now will be replaced.`}
            </li>
          ) : null}
        </ul>
      </AvalonConfirm>
    </>
  );
}

const SAYS_SHOWN = 3;
/** What a version changed: the first few lines, and the rest when asked. */
function VersionSays(props: { readonly says: ReadonlyArray<string> }) {
  const gt = useGT();
  const [all, setAll] = useState(false);
  const { says } = props;
  if (says.length === 0) return null;
  const rest = says.length - SAYS_SHOWN;
  return (
    <div className="flex flex-col items-start gap-1">
      <ul className="flex list-disc flex-col gap-1 ps-4 text-sm text-muted-foreground">
        {(all ? says : says.slice(0, SAYS_SHOWN)).map((line) => (
          <li key={line} className="wrap-anywhere">
            {line}
          </li>
        ))}
      </ul>
      {rest <= 0 ? null : (
        <Button size="xs" variant="ghost" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? gt`Show less` : gt`Show ${{ count: rest }} more`}
        </Button>
      )}
    </div>
  );
}
