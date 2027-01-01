import { avalonHostWhen } from "@t3tools/client-runtime/avalon/avalonHostCare";
import {
  AVALON_ENGINE_SYNC_COPY as COPY,
  avalonSourceLines,
  avalonSyncEvery,
} from "@t3tools/client-runtime/avalon/engine/syncCopy";
import type { AvalonSyncActs } from "@t3tools/client-runtime/avalon/engine/syncHooks";
import type {
  AvalonEngineAppLink,
  AvalonEngineSync,
  AvalonEngineSyncs,
} from "@t3tools/contracts/avalonEngineSync";
import { useGT, useMessages } from "gt-react";
import { EllipsisIcon, PlusIcon, RefreshCwIcon, UnplugIcon } from "lucide-react";
import { useEffect, useEffectEvent, useId, useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { Spinner } from "../../components/ui/spinner";
import { Switch } from "../../components/ui/switch";
import { ACTION_ICONS } from "../avalonActionIcons";
import { AvalonConfirm } from "../AvalonConfirm";
import { SpaceHeading, SpaceNote, SpaceSurface } from "../space/surfaces";
import { useNowMinuteMs } from "../useAvalonClock";
import { useAvalonSyncs } from "./avalonEngineSyncHooks";
import { EngineAppPlan } from "./EngineAppPlan";
import type { EngineManagePartProps } from "./engineHost";
import { ManageGap, ManageNotice } from "./engineManageParts";

type Props = EngineManagePartProps & {
  readonly onTyped?: ((typed: boolean) => void) | undefined;
};

/** Which connected app fills this Space, how that goes, and the link to it. */
export function EngineManageApp(props: Props) {
  const { syncs, refresh, ...acts } = useAvalonSyncs(props.target, props.space.space);
  if (syncs._tag !== "ready")
    return (
      <ManageGap
        target={props.target}
        state={syncs}
        online={props.online}
        onRetry={() => void refresh()}
      />
    );
  return <EngineApps {...props} read={syncs.value} acts={acts} />;
}

function EngineApps(
  props: Props & { readonly read: AvalonEngineSyncs; readonly acts: AvalonSyncActs },
) {
  const { read, acts, online } = props;
  const m = useMessages();
  const [editing, setEditing] = useState<AvalonEngineSync | "new" | null>(null);
  const open = (next: typeof editing) => {
    acts.clear();
    setEditing(next);
  };
  if (editing !== null)
    return (
      <EngineAppPlan
        space={props.space}
        sync={editing === "new" ? null : editing}
        read={read}
        online={online}
        acts={acts}
        onTyped={props.onTyped}
        onDone={() => open(null)}
      />
    );
  const blocked = acts.busy || !online || !acts.may;
  const kept = new Set(read.syncs.map((one) => one.plan.kind));
  const isFree = read.kinds.some((one) => one.no === undefined && !kept.has(one.kind));
  const [stuck] = read.kinds.flatMap((one) => one.no ?? []);
  return (
    <>
      <ManageNotice online={online} may={acts.may} problem={acts.problem} />
      <p className="text-sm text-muted-foreground">{m(COPY.intro)}</p>
      <section className="flex flex-col gap-3">
        {read.syncs.map((sync) => (
          <SyncCard
            key={sync.syncId}
            sync={sync}
            acts={acts}
            online={online}
            blocked={blocked}
            onEdit={() => open(sync)}
          />
        ))}
        {read.services.length === 0 ? (
          <SpaceNote>{m(COPY.noApps)}</SpaceNote>
        ) : isFree ? (
          <Button
            size="sm"
            variant={read.syncs.length === 0 ? "default" : "outline"}
            className="self-start"
            disabled={blocked}
            onClick={() => open("new")}
          >
            <PlusIcon />
            {m(COPY.setUp)}
          </Button>
        ) : read.syncs.length === 0 && stuck !== undefined ? (
          <SpaceNote>{stuck}</SpaceNote>
        ) : null}
      </section>
      <AppLink
        key={`${read.link?.name ?? ""}:${read.link?.url ?? ""}`}
        link={read.link}
        acts={acts}
        blocked={blocked}
        onTyped={props.onTyped}
      />
    </>
  );
}

function SyncCard(props: {
  readonly sync: AvalonEngineSync;
  readonly acts: AvalonSyncActs;
  readonly online: boolean;
  readonly blocked: boolean;
  readonly onEdit: () => void;
}) {
  const { sync, acts, blocked } = props;
  const gt = useGT();
  const m = useMessages();
  const now = useNowMinuteMs();
  const [asking, setAsking] = useState<"ended" | "removed" | null>(null);
  const { label, state, last } = sync;
  const late = sync.why !== undefined;
  const [line] = avalonSourceLines(
    [
      {
        ...sync,
        kind: sync.plan.kind,
        state:
          state !== "on" ? state : sync.readAt === undefined ? "first" : late ? "late" : "current",
        fields: [],
        leftCount: 0,
      },
    ],
    now,
    avalonHostWhen(now),
    m,
  );
  const isReading = sync.reading === true;
  return (
    <SpaceSurface className="flex flex-col gap-3 px-4 py-3.5" data-engine-sync={state}>
      <div className="flex min-w-0 items-center gap-2">
        <h3 className="min-w-0 flex-1 text-sm font-semibold text-foreground wrap-anywhere">
          {sync.kindLabel}
        </h3>
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="icon-sm"
                variant="ghost-muted"
                aria-label={gt`More for ${{ name: sync.kindLabel }}`}
              />
            }
          >
            <EllipsisIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup align="end">
            {state === "on" ? (
              <MenuItem
                disabled={blocked || isReading}
                onClick={() => void acts.readNow(sync.syncId)}
              >
                <RefreshCwIcon aria-hidden />
                {m(COPY.readNow)}
              </MenuItem>
            ) : null}
            <MenuItem disabled={blocked} onClick={props.onEdit}>
              <ACTION_ICONS.edit aria-hidden />
              {m(state === "ended" ? COPY.setUpAgain : COPY.change)}
            </MenuItem>
            {state === "ended" ? null : (
              <MenuItem disabled={blocked} onClick={() => setAsking("ended")}>
                <UnplugIcon aria-hidden />
                {m(COPY.disconnect)}
              </MenuItem>
            )}
            <MenuItem variant="destructive" disabled={blocked} onClick={() => setAsking("removed")}>
              <ACTION_ICONS.remove aria-hidden />
              {m(COPY.takeOut)}
            </MenuItem>
          </MenuPopup>
        </Menu>
        {state === "ended" ? null : (
          <Switch
            size="sm"
            checked={state === "on"}
            disabled={blocked}
            aria-label={label}
            onCheckedChange={(on) =>
              void acts.turn({ syncId: sync.syncId, to: on ? "on" : "paused" })
            }
          />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge
          size="lg"
          variant={state !== "on" ? "secondary" : line?.tone === "late" ? "warning" : "success"}
        >
          {m(state === "on" ? COPY.on : state === "paused" ? COPY.paused : COPY.ended)}
        </Badge>
        <Badge size="lg" variant="secondary">
          {m(COPY.kept(sync.here))}
        </Badge>
        {state === "on" ? (
          <Badge size="lg" variant="secondary">
            {m(avalonSyncEvery(sync.plan.every))}
          </Badge>
        ) : null}
        {isReading ? (
          <Badge size="lg" variant="secondary">
            <Spinner />
            {m(COPY.reading)}
          </Badge>
        ) : null}
      </div>
      <div className="flex flex-col gap-0.5 text-xs text-muted-foreground wrap-anywhere">
        {line === undefined ? null : (
          <p className={line.tone === "late" && state === "on" ? "text-warning-foreground" : ""}>
            {line.text}
          </p>
        )}
        {last === undefined || state !== "on" ? null : (
          <p className="tabular-nums">
            {m(COPY.lastRead(last.added + last.back, last.changed, last.gone))}
          </p>
        )}
      </div>
      {sync.leftCount === 0 ? null : (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer text-warning-foreground">
            {m(COPY.differ(sync.leftCount))}
          </summary>
          <ul className="mt-2 flex flex-col gap-1">
            {sync.left.map((one) => (
              <li key={one.id} className="wrap-anywhere">
                <bdi className="font-medium text-foreground">{one.id}</bdi> {one.say}
              </li>
            ))}
          </ul>
        </details>
      )}
      <AvalonConfirm
        ask={
          asking === "ended"
            ? {
                title: m(COPY.disconnectTitle(label)),
                detail: m(COPY.disconnectDetail),
                action: m(COPY.disconnect),
              }
            : asking === "removed"
              ? {
                  title: m(COPY.takeOutTitle(label)),
                  detail: m(COPY.takeOutDetail(sync.away)),
                  action: m(COPY.takeOut),
                  destructive: true,
                }
              : null
        }
        onConfirm={() => {
          if (asking !== null) void acts.turn({ syncId: sync.syncId, to: asking });
        }}
        onClose={() => setAsking(null)}
      />
    </SpaceSurface>
  );
}

/** The app's own address, which this Space's page then opens. */
function AppLink(props: {
  readonly link: AvalonEngineAppLink | undefined;
  readonly acts: AvalonSyncActs;
  readonly blocked: boolean;
  readonly onTyped?: ((typed: boolean) => void) | undefined;
}) {
  const { link, acts, blocked } = props;
  const m = useMessages();
  const id = useId();
  const [name, setName] = useState(link?.name ?? "");
  const [url, setUrl] = useState(link?.url ?? "");
  const next = { name: name.trim(), url: url.trim() };
  const isSame = next.name === (link?.name ?? "") && next.url === (link?.url ?? "");
  const unsaved = !isSame && !acts.busy;
  const reportTyped = useEffectEvent((next: boolean) => props.onTyped?.(next));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- informs the enclosing sheet whether closing would lose a typed address
  useEffect(() => {
    reportTyped(unsaved);
    return () => reportTyped(false);
  }, [unsaved]);
  return (
    <section className="flex flex-col gap-3" data-engine-app-link>
      <SpaceHeading title={m(COPY.link)} />
      <p className="text-sm text-muted-foreground">{m(COPY.linkHint)}</p>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void acts.link(next);
        }}
      >
        <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-name`} className="text-xs font-medium text-muted-foreground">
              {m(COPY.linkName)}
            </label>
            <Input
              id={`${id}-name`}
              maxLength={60}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-url`} className="text-xs font-medium text-muted-foreground">
              {m(COPY.linkUrl)}
            </label>
            <Input
              id={`${id}-url`}
              type="url"
              dir="ltr"
              maxLength={2000}
              placeholder="https://"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
            />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            size="sm"
            variant="outline"
            disabled={blocked || isSame || next.name === "" || !/^https?:\/\/\S+$/i.test(next.url)}
          >
            {m(COPY.save)}
          </Button>
          {link === undefined ? null : (
            <Button
              size="sm"
              variant="ghost"
              disabled={blocked}
              onClick={() => void acts.link(null)}
            >
              {m(COPY.removeLink)}
            </Button>
          )}
        </div>
      </form>
    </section>
  );
}
