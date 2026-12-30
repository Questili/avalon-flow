import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import { useAtomValue } from "@effect/atom-react";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import { useGT, useLocale, useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { AvalonConfirm } from "../AvalonConfirm";
import { SpaceHeading, SpaceSurface } from "../space/surfaces";
import { useAvalonOwnerLevel } from "../useAvalonOwnerLevel";
import { ManageNotice } from "./engineManageParts";
import { avalonEngineShownAtom } from "./avalonEngineHooks";
import { useOpenEngineDraft } from "./engineSettingsDraft";
import type { EngineHost } from "./engineHost";
import { EnginePage, type EnginePageState } from "./EnginePage";
import { useAvalonAskToOpen, useAvalonEngineArchive } from "./avalonEngineGovernHooks";

/**
 * A Space's address with no page behind it: an owner learns it is archived and can bring it back, and
 * anyone else can ask the owners for it.
 */
export function EngineGonePage(props: {
  readonly host: EngineHost;
  readonly space: string;
  readonly main: boolean;
}) {
  return useAvalonOwnerLevel(props.host.target.environmentId) ? (
    <OwnersGone {...props} />
  ) : (
    <ClosedToThem {...props} />
  );
}

function ClosedToThem(props: React.ComponentProps<typeof EngineGonePage>) {
  const { target, online } = props.host;
  const m = useMessages();
  const { may, busy, problem, asked, ask } = useAvalonAskToOpen(target, props.space);
  const state: EnginePageState = {
    _tag: "gone",
    detail: problem ?? m(asked ? AVALON_SPACE_COPY.askedToOpen : AVALON_SPACE_COPY.noAccessDetail),
    ...(asked
      ? {}
      : {
          ask: (
            <Button
              size="sm"
              disabled={busy || !online || !may}
              aria-busy={busy}
              onClick={() => void ask()}
            >
              {m(AVALON_SPACE_COPY.askToOpen)}
            </Button>
          ),
        }),
  };
  return <EnginePage state={state} record={null} host={props.host} main={props.main} />;
}

function OwnersGone(props: React.ComponentProps<typeof EngineGonePage>) {
  const { host, space } = props;
  const { target, online } = host;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const { archived, refresh, may, busy, problem, bringBack } = useAvalonEngineArchive(target);
  const waits = useAtomValue(avalonEngineShownAtom(target)).drafts.some(
    (one) => one.draftId === space,
  );
  const openDraft = useOpenEngineDraft(target);
  const [asking, setAsking] = useState(false);
  const away =
    archived._tag === "ready"
      ? archived.value.spaces.find((one) => one.space === space)
      : undefined;
  const state: EnginePageState =
    away !== undefined
      ? { _tag: "blank", name: away.name }
      : archived._tag === "loading"
        ? { _tag: "loading" }
        : archived._tag === "failed"
          ? { _tag: "failed", cause: archived.cause, retry: refresh }
          : { _tag: "gone" };
  const back = async () => {
    const done = await bringBack(space, waits);
    if (done?._tag === "draft") openDraft(space);
  };
  const { name } = away ?? { name: space };
  const when = away === undefined ? "" : formatAvalonWhen(away.at, "dateYear", { locale });
  return (
    <EnginePage
      state={state}
      record={null}
      host={host}
      main={props.main}
      notice={
        away === undefined ? null : (
          <>
            <ManageNotice online={online} may={may} problem={problem} />
            <SpaceSurface
              className="flex flex-col gap-3 px-4 py-4 sm:px-5"
              data-engine-archived={space}
            >
              <SpaceHeading title={gt`${{ name }} is archived`} />
              <p className="text-sm text-muted-foreground">
                {gt`${{ by: away.by.name }} archived it on ${{ when }}.`}
              </p>
              {away.quiet === undefined ? null : (
                <p className="text-sm text-muted-foreground">
                  {m(AVALON_ENGINE_MANAGE_COPY.quietSince(away.quiet))}
                </p>
              )}
              <Button
                size="sm"
                className="self-start"
                disabled={busy || !online || !may}
                aria-busy={busy}
                onClick={() => setAsking(true)}
              >
                {m(AVALON_ENGINE_MANAGE_COPY.bringItBack)}
              </Button>
            </SpaceSurface>
            <AvalonConfirm
              ask={
                asking
                  ? {
                      title: gt`Bring ${{ name }} back?`,
                      detail: m(AVALON_ENGINE_MANAGE_COPY.bringBackDetail),
                      action: gt({ context: "button, brings an archived Space back" })`Bring back`,
                    }
                  : null
              }
              onConfirm={() => void back()}
              onClose={() => setAsking(false)}
            >
              <ul className="flex list-disc flex-col gap-1 ps-4 text-start text-sm text-muted-foreground">
                {away.everyone.map((role) => (
                  <li key={role}>{m(AVALON_ENGINE_MANAGE_COPY.everyoneGetsBack(role))}</li>
                ))}
                {away.people.map((one) => (
                  <li key={`${one.id}:${one.role}`}>
                    {gt`${{ person: one.name }} gets ${{ role: one.role }} back.`}
                  </li>
                ))}
                {waits ? <li>{m(AVALON_ENGINE_MANAGE_COPY.bringBackReplaces)}</li> : null}
              </ul>
            </AvalonConfirm>
          </>
        )
      }
    />
  );
}
