import { formatAvalonWhen, type AvalonEngineArchived } from "@t3tools/contracts";
import { useGT, useLocale } from "gt-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { AvalonConfirm } from "../AvalonConfirm";
import { SpaceHeading, SpaceSurface } from "../space/surfaces";
import { useAvalonOwnerLevel } from "../useAvalonOwnerLevel";
import type { AvalonWorkTarget } from "../useAvalonWork";
import { ManageNotice } from "./engineManageParts";
import { useEngineDraftWaits, useOpenEngineDraft } from "./EngineManageVersions";
import type { EngineHost } from "./engineHost";
import { EnginePage, type EnginePageState } from "./EnginePage";
import { useAvalonEngineArchive } from "./avalonEngineGovernHooks";

/** The archived Spaces, for whoever runs the company; none, and nothing asked, for anyone else. */
export function EngineArchivedSpaces(props: {
  readonly target: AvalonWorkTarget;
  readonly children: (spaces: ReadonlyArray<AvalonEngineArchived>) => React.ReactNode;
}) {
  return useAvalonOwnerLevel(props.target.environmentId) ? (
    <OwnersArchived {...props} />
  ) : (
    props.children([])
  );
}

function OwnersArchived(props: React.ComponentProps<typeof EngineArchivedSpaces>) {
  const { archived } = useAvalonEngineArchive(props.target);
  return props.children(archived._tag === "ready" ? archived.value.spaces : []);
}

/** A Space's address with no page behind it: an owner learns it is archived and can bring it back. */
export function EngineGonePage(props: {
  readonly host: EngineHost;
  readonly space: string;
  readonly main: boolean;
}) {
  const gone = <EnginePage state={{ _tag: "gone" }} record={null} {...props} />;
  return useAvalonOwnerLevel(props.host.target.environmentId) ? <OwnersGone {...props} /> : gone;
}

function OwnersGone(props: React.ComponentProps<typeof EngineGonePage>) {
  const { host, space } = props;
  const { target, online } = host;
  const gt = useGT();
  const locale = useLocale();
  const { archived, may, busy, problem, bringBack } = useAvalonEngineArchive(target);
  const waits = useEngineDraftWaits(target, space);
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
        : { _tag: "gone" };
  const back = async () => {
    const done = await bringBack(space, waits);
    if (done?._tag === "draft") openDraft(space);
  };
  const { name } = away ?? { name: space };
  const when =
    away === undefined ? "" : formatAvalonWhen(away.at, "dateYear", { zone: host.zone, locale });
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
                {gt`${{ by: away.by.name }} archived it on ${{ when }}. Nobody can open it until it is back. Its records, versions and roles are kept.`}
              </p>
              <Button
                size="sm"
                className="self-start"
                disabled={busy || !online || !may}
                aria-busy={busy}
                onClick={() => setAsking(true)}
              >
                {gt`Bring it back`}
              </Button>
            </SpaceSurface>
            <AvalonConfirm
              ask={
                asking
                  ? {
                      title: gt`Bring ${{ name }} back?`,
                      detail: gt`Its records come back with it. If Spaces beside it changed meanwhile, it comes back as a draft to check first.`,
                      action: gt({ context: "button, brings an archived Space back" })`Bring back`,
                    }
                  : null
              }
              onConfirm={() => void back()}
              onClose={() => setAsking(false)}
            >
              <ul className="flex list-disc flex-col gap-1 ps-4 text-start text-sm text-muted-foreground">
                {away.everyone.map((role) => (
                  <li key={role}>{gt`Everyone on the team gets ${{ role }} back.`}</li>
                ))}
                {away.people.map((one) => (
                  <li key={`${one.id}:${one.role}`}>
                    {gt`${{ person: one.name }} gets ${{ role: one.role }} back.`}
                  </li>
                ))}
                {waits ? (
                  <li>{gt`If it comes back as a draft, the draft that is waiting now is replaced.`}</li>
                ) : null}
              </ul>
            </AvalonConfirm>
          </>
        )
      }
    />
  );
}
