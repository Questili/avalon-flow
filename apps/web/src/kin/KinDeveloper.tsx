import { useAtomValue } from "@effect/atom-react";
import {
  KIN_BLOCK_DAYS,
  KIN_DEVELOPER_COPY,
  kinBlockAttempt,
  kinBlockGroupLine,
  kinBlockPlace,
  kinBlockRule,
  kinBlocksTotal,
  kinLatestAgentTurn,
  kinTurnBlocksHint,
  type KinBlockDays,
} from "@t3tools/client-runtime/kin/kinBlocks";
import type {
  EnvironmentId,
  KinBlock,
  KinBlockGroup,
  KinBlocksCursor,
  KinBlocksRecentInput,
  KinChatId,
  KinMessage,
  KinWakeupId,
} from "@t3tools/contracts";
import { formatKinWhen, KinOrgId } from "@t3tools/contracts";
import { useParams } from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { ChevronRightIcon, ShieldAlertIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../components/ui/collapsible";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "../components/ui/sheet";
import { Skeleton } from "../components/ui/skeleton";
import { Switch } from "../components/ui/switch";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { cn } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { kinClient } from "./kinClient";
import {
  KIN_DEVELOPER_CORNERS,
  kinDeveloperCornerAtom,
  kinDeveloperMarkerHiddenAtom,
  kinDeveloperOnAtom,
  kinDeveloperPanelAtom,
  kinNearestCorner,
  openKinDeveloperPanel,
  setKinDeveloperCorner,
  setKinDeveloperOn,
  type KinDeveloperCorner,
} from "./kinDeveloperState";
import { KinSettingsRow, KinSettingsSection } from "./settings/KinSettingsLayout";
import { kinHostTarget, useKinHost } from "./useKinHost";

const COPY = KIN_DEVELOPER_COPY;
// Clear of the header's controls above and the composer below.
const CORNER_CLASS: Readonly<Record<KinDeveloperCorner, string>> = {
  "top-right": "top-14 right-3",
  "top-left": "top-14 left-3",
  "bottom-right": "bottom-36 right-3",
  "bottom-left": "bottom-36 left-3",
};
const MARKER_REFRESH_MS = 5 * 60_000;
const DRAG_START_PX = 6;

const usePermitted = (environmentId: EnvironmentId) =>
  useAtomValue(kinClient.blocksTopRead.permissionAtom(environmentId));

/** Settings › Avalon Flow's computer: the switch, for the owner and co-owners alone. */
export function KinDeveloperSetting(props: { readonly environmentId: EnvironmentId }) {
  const permitted = usePermitted(props.environmentId);
  const on = useAtomValue(kinDeveloperOnAtom);
  if (!permitted) return null;
  return (
    <KinSettingsSection title={COPY.title}>
      <KinSettingsRow
        title={COPY.setting}
        detail={COPY.settingDetail}
        wrap
        control={
          <Switch checked={on} onCheckedChange={setKinDeveloperOn} aria-label={COPY.setting} />
        }
      />
    </KinSettingsSection>
  );
}

/** The corner marker and its panel, while developer mode is on here. */
export function KinDeveloperHost() {
  const on = useAtomValue(kinDeveloperOnAtom);
  const target = kinHostTarget(useKinHost());
  const params = useParams({ strict: false });
  if (!on || target === null) return null;
  const chatId =
    params.chatId !== undefined && params.environmentId === target.environmentId
      ? (params.chatId as KinChatId)
      : null;
  return <PermittedHost {...target} chatId={chatId} />;
}

function PermittedHost(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly chatId: KinChatId | null;
}) {
  const hidden = useAtomValue(kinDeveloperMarkerHiddenAtom);
  if (!usePermitted(props.environmentId)) return null;
  return (
    <>
      {hidden ? null : <Marker {...props} />}
      <Panel {...props} />
    </>
  );
}

function Marker(props: { readonly environmentId: EnvironmentId; readonly orgId: KinOrgId }) {
  const corner = useAtomValue(kinDeveloperCornerAtom);
  const atom = kinClient.blocksTop({
    environmentId: props.environmentId,
    input: { orgId: props.orgId, days: 1 },
  });
  const result = useAtomValue(atom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the host records blocks with no push to this page; the closed marker reads again every few minutes.
  useEffect(() => {
    const timer = window.setInterval(() => appAtomRegistry.refresh(atom), MARKER_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [atom]);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const dropped = useRef(false);
  const [offset, setOffset] = useState<{ x: number; y: number } | null>(null);
  const groups = Option.getOrNull(AsyncResult.value(result))?.groups;
  const count = groups === undefined ? null : kinBlocksTotal(groups);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    drag.current = { x: event.clientX, y: event.clientY, moved: false };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (start === null) return;
    const x = event.clientX - start.x;
    const y = event.clientY - start.y;
    if (!start.moved && Math.hypot(x, y) < DRAG_START_PX) return;
    if (!start.moved) event.currentTarget.setPointerCapture(event.pointerId);
    start.moved = true;
    setOffset({ x, y });
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    drag.current = null;
    setOffset(null);
    if (start === null || !start.moved) return;
    dropped.current = true;
    const box = event.currentTarget.offsetParent?.getBoundingClientRect();
    if (box === undefined) return;
    setKinDeveloperCorner(kinNearestCorner(event.clientX - box.left, event.clientY - box.top, box));
  };

  return (
    <div
      className={cn("absolute z-30 flex touch-none items-center gap-0.5", CORNER_CLASS[corner])}
      style={offset === null ? undefined : { translate: `${offset.x}px ${offset.y}px` }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        drag.current = null;
        setOffset(null);
      }}
      onClickCapture={(event) => {
        if (!dropped.current) return;
        dropped.current = false;
        event.stopPropagation();
      }}
    >
      <Button
        size="sm-pill"
        variant="glass"
        aria-label={count === null ? COPY.title : COPY.marker(count)}
        title={count === null ? COPY.title : COPY.marker(count)}
        onClick={() => openKinDeveloperPanel({ view: "top" })}
      >
        <ShieldAlertIcon />
        <span className="tabular-nums">
          {count === null ? (AsyncResult.isFailure(result) ? "!" : "…") : count}
        </span>
      </Button>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={COPY.hide}
        title={COPY.hide}
        onClick={() => appAtomRegistry.set(kinDeveloperMarkerHiddenAtom, true)}
      >
        <XIcon />
      </Button>
    </div>
  );
}

function Panel(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly chatId: KinChatId | null;
}) {
  const panel = useAtomValue(kinDeveloperPanelAtom);
  const corner = useAtomValue(kinDeveloperCornerAtom);
  const view = panel?.view === "chat" && props.chatId !== null ? "chat" : "top";
  const nextCorner =
    KIN_DEVELOPER_CORNERS[
      (KIN_DEVELOPER_CORNERS.indexOf(corner) + 1) % KIN_DEVELOPER_CORNERS.length
    ]!;
  return (
    <Sheet
      open={panel !== null}
      onOpenChange={(open) => (open ? undefined : openKinDeveloperPanel(null))}
    >
      <SheetPopup side="right">
        <SheetHeader>
          <SheetTitle>{COPY.title}</SheetTitle>
          <SheetDescription>{COPY.keeps}</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 pb-4">
          {props.chatId === null ? null : (
            <ToggleGroup
              aria-label={COPY.title}
              value={[view]}
              onValueChange={(values) => {
                if (values[0] === "chat") openKinDeveloperPanel({ view: "chat", turn: null });
                else if (values[0] === "top") openKinDeveloperPanel({ view: "top" });
              }}
            >
              <Toggle value="top">{COPY.top}</Toggle>
              <Toggle value="chat">{COPY.thisChat}</Toggle>
            </ToggleGroup>
          )}
          {view === "chat" && props.chatId !== null ? (
            <ChatBlocks
              key={`${props.chatId}:${panel?.view === "chat" ? panel.turn : ""}`}
              environmentId={props.environmentId}
              orgId={props.orgId}
              chatId={props.chatId}
              turn={panel?.view === "chat" ? panel.turn : null}
            />
          ) : (
            <TopBlocks environmentId={props.environmentId} orgId={props.orgId} />
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t px-6 py-3">
          <Button size="sm" variant="outline" onClick={() => setKinDeveloperOn(false)}>
            {COPY.turnOff}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setKinDeveloperCorner(nextCorner)}>
            {COPY.moveCorner}
          </Button>
        </div>
      </SheetPopup>
    </Sheet>
  );
}

function DaysChoice(props: {
  readonly days: KinBlockDays;
  readonly onChange: (days: KinBlockDays) => void;
}) {
  return (
    <ToggleGroup
      aria-label={COPY.daysLabel}
      value={[String(props.days)]}
      onValueChange={(values) => {
        const picked = KIN_BLOCK_DAYS.find((days) => String(days) === values[0]);
        if (picked !== undefined) props.onChange(picked);
      }}
    >
      {KIN_BLOCK_DAYS.map((days) => (
        <Toggle key={days} value={String(days)}>
          {COPY.days(days)}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}

function TopBlocks(props: { readonly environmentId: EnvironmentId; readonly orgId: KinOrgId }) {
  const [days, setDays] = useState<KinBlockDays>(1);
  const atom = kinClient.blocksTop({
    environmentId: props.environmentId,
    input: { orgId: props.orgId, days },
  });
  const result = useAtomValue(atom);
  const groups = Option.getOrNull(AsyncResult.value(result))?.groups;
  return (
    <section aria-label={COPY.top} className="flex flex-col gap-3">
      <DaysChoice days={days} onChange={setDays} />
      {groups === undefined ? (
        AsyncResult.isFailure(result) ? (
          <Failed onRetry={() => appAtomRegistry.refresh(atom)} />
        ) : (
          <Loading />
        )
      ) : groups.length === 0 ? (
        <Quiet>{COPY.noBlocks}</Quiet>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border">
          {groups.map((group) => (
            <li key={`${group.rule}|${group.detail ?? ""}|${group.attempted}|${group.place}`}>
              <TopRow {...props} days={days} group={group} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function TopRow(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly days: KinBlockDays;
  readonly group: KinBlockGroup;
}) {
  const { group } = props;
  const rule = kinBlockRule(group.rule, group.detail);
  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex w-full items-start gap-2 px-3 py-2.5 text-left outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <ChevronRightIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-90 motion-reduce:transition-none" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-sm font-medium text-foreground">{rule.name}</span>
          <span className="text-xs text-muted-foreground">{kinBlockGroupLine(group)}</span>
        </span>
        <Badge variant="outline">{group.count}</Badge>
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="flex flex-col gap-3 px-3 pb-3 ps-9">
          <RuleFacts rule={group.rule} detail={group.detail} />
          <BlockList
            key={props.days}
            environmentId={props.environmentId}
            input={{
              orgId: props.orgId,
              days: props.days,
              rule: group.rule,
              ...(group.detail === undefined ? {} : { detail: group.detail }),
              attempted: group.attempted,
              place: group.place,
            }}
            showRule={false}
            empty={COPY.noBlocks}
          />
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

function RuleFacts(props: { readonly rule: string; readonly detail?: string | null | undefined }) {
  const rule = kinBlockRule(props.rule, props.detail);
  return (
    <div className="flex flex-col gap-1 text-xs">
      <p className="text-foreground">{rule.stops}</p>
      <p className="text-muted-foreground">
        {rule.shown === null ? COPY.silent : `${COPY.shown}: “${rule.shown}”`}
      </p>
    </div>
  );
}

function ChatBlocks(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly chatId: KinChatId;
  readonly turn: KinWakeupId | null;
}) {
  const [scope, setScope] = useState<"turn" | "chat">(props.turn === null ? "chat" : "turn");
  const turn = scope === "turn" ? props.turn : null;
  return (
    <section aria-label={COPY.thisChat} className="flex flex-col gap-3">
      {props.turn === null ? null : (
        <ToggleGroup
          aria-label={COPY.thisChat}
          value={[scope]}
          onValueChange={(values) => {
            if (values[0] === "turn" || values[0] === "chat") setScope(values[0]);
          }}
        >
          <Toggle value="turn">{COPY.thisTurn}</Toggle>
          <Toggle value="chat">{COPY.allTurns}</Toggle>
        </ToggleGroup>
      )}
      <p className="text-xs text-muted-foreground">{COPY.chatMatch}</p>
      <BlockList
        key={turn ?? "chat"}
        environmentId={props.environmentId}
        input={{
          orgId: props.orgId,
          days: 7,
          chatId: props.chatId,
          ...(turn === null ? {} : { wakeupId: turn }),
        }}
        showRule
        empty={turn === null ? COPY.noChatBlocks : COPY.noTurnBlocks}
      />
    </section>
  );
}

function BlockList(props: {
  readonly environmentId: EnvironmentId;
  readonly input: KinBlocksRecentInput;
  readonly showRule: boolean;
  readonly empty: string;
}) {
  const atom = kinClient.blocksRecent({ environmentId: props.environmentId, input: props.input });
  const result = useAtomValue(atom);
  const readMore = useAtomCommand(kinClient.blocksRecentRead, { reportFailure: false });
  const [more, setMore] = useState<{
    readonly blocks: ReadonlyArray<KinBlock>;
    readonly next: KinBlocksCursor | null;
    readonly failed: boolean;
    readonly busy: boolean;
  } | null>(null);
  const first = Option.getOrNull(AsyncResult.value(result));
  if (first === null)
    return AsyncResult.isFailure(result) ? (
      <Failed onRetry={() => appAtomRegistry.refresh(atom)} />
    ) : (
      <Loading />
    );
  const blocks = [...first.blocks, ...(more?.blocks ?? [])];
  const next = more === null ? first.next : more.next;
  if (blocks.length === 0) return <Quiet>{props.empty}</Quiet>;
  const showMore = async () => {
    if (next === null || more?.busy === true) return;
    setMore({ blocks: more?.blocks ?? [], next, failed: false, busy: true });
    const page = await readMore({
      environmentId: props.environmentId,
      input: { ...props.input, before: next },
    });
    setMore(
      AsyncResult.isSuccess(page)
        ? {
            blocks: [...(more?.blocks ?? []), ...page.value.blocks],
            next: page.value.next,
            failed: false,
            busy: false,
          }
        : { blocks: more?.blocks ?? [], next, failed: true, busy: false },
    );
  };
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-3">
        {blocks.map((block) => (
          <li key={block.seq}>
            <BlockRow block={block} showRule={props.showRule} />
          </li>
        ))}
      </ul>
      {more?.failed === true ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {COPY.failed}
        </p>
      ) : null}
      {next === null ? null : (
        <Button
          size="xs"
          variant="outline"
          className="self-start"
          disabled={more?.busy === true}
          onClick={showMore}
        >
          {COPY.more}
        </Button>
      )}
    </div>
  );
}

function BlockRow(props: { readonly block: KinBlock; readonly showRule: boolean }) {
  const { block } = props;
  const rule = kinBlockRule(block.rule, block.detail);
  const who = [
    formatKinWhen(DateTime.toEpochMillis(block.at), "dateTime"),
    block.agent === null ? null : (block.agent.name ?? block.agent.agentId),
    block.person === null ? null : (block.person.name ?? block.person.personId),
    block.wakeupId === null ? null : `${COPY.turn} ${block.wakeupId}`,
  ].filter((part) => part !== null);
  return (
    <div className="flex flex-col gap-0.5 text-xs">
      {props.showRule ? (
        <span className="text-sm font-medium text-foreground">{rule.name}</span>
      ) : null}
      <span className="text-foreground">
        {kinBlockAttempt(block.attempted)} in {kinBlockPlace(block.place)}
      </span>
      {props.showRule && rule.shown !== null ? (
        <span className="line-clamp-2 text-muted-foreground">“{rule.shown}”</span>
      ) : null}
      {block.releaseAt != null ? (
        <span className="text-muted-foreground">
          {COPY.releaseAt(formatKinWhen(DateTime.toEpochMillis(block.releaseAt), "dateTime"))}
        </span>
      ) : null}
      <span className="break-all text-muted-foreground">{who.join(" · ")}</span>
    </div>
  );
}

function Loading() {
  return (
    <div role="status" aria-label="Loading" className="flex flex-col gap-2">
      <Skeleton className="h-3.5 w-3/5" />
      <Skeleton className="h-3.5 w-2/5" />
    </div>
  );
}

function Failed(props: { readonly onRetry: () => void }) {
  return (
    <div className="flex items-center gap-2">
      <p role="alert" className="text-sm text-muted-foreground">
        {COPY.failed}
      </p>
      <Button size="xs" variant="outline" onClick={props.onRetry}>
        {COPY.retry}
      </Button>
    </div>
  );
}

function Quiet(props: { readonly children: string }) {
  return <p className="text-sm text-muted-foreground">{props.children}</p>;
}

/** Under a chat's latest reply, while developer mode is on: how many things it had blocked. */
export function KinDeveloperTurnHint(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly messages: ReadonlyArray<Pick<KinMessage, "author" | "sourceWakeupId" | "seq">>;
}) {
  const on = useAtomValue(kinDeveloperOnAtom);
  const turn = kinLatestAgentTurn(props.messages);
  if (!on || turn === null) return null;
  return (
    <PermittedTurnHint
      environmentId={props.environmentId}
      orgId={KinOrgId.make(props.orgId)}
      turn={turn}
      seq={props.messages.at(-1)?.seq ?? 0}
    />
  );
}

function PermittedTurnHint(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly turn: KinWakeupId;
  readonly seq: number;
}) {
  if (!usePermitted(props.environmentId)) return null;
  return <TurnHint {...props} />;
}

function TurnHint(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly turn: KinWakeupId;
  readonly seq: number;
}) {
  const atom = kinClient.blocksRecent({
    environmentId: props.environmentId,
    input: { orgId: props.orgId, days: 1, wakeupId: props.turn, limit: 100 },
  });
  const result = useAtomValue(atom);
  const readSeq = useRef(props.seq);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the host records blocks while a turn runs, with no push; a new message in the chat is the cue to read its turn again.
  useEffect(() => {
    if (readSeq.current === props.seq) return;
    readSeq.current = props.seq;
    appAtomRegistry.refresh(atom);
  }, [atom, props.seq]);
  const count = Option.getOrNull(AsyncResult.value(result))?.blocks.length ?? 0;
  if (count === 0) return null;
  return (
    <div className="mx-auto flex w-full max-w-3xl px-5 pb-1">
      <button
        type="button"
        className="inline-flex max-w-full items-center gap-1 truncate rounded-md px-1 text-left text-xs text-muted-foreground outline-none ring-ring hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset"
        onClick={() => openKinDeveloperPanel({ view: "chat", turn: props.turn })}
      >
        <ShieldAlertIcon className="size-3.5 shrink-0" />
        {kinTurnBlocksHint(count)}
      </button>
    </div>
  );
}
