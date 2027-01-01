import { AVALON_ENGINE_CHANGE_COPY as COPY } from "@t3tools/client-runtime/avalon/engine/changeCopy";
import {
  avalonChangeCard,
  type AvalonChangeGroup,
} from "@t3tools/client-runtime/avalon/engine/changeCard";
import {
  avalonChangeCounts,
  avalonChangeFold,
} from "@t3tools/client-runtime/avalon/engine/changeCounts";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import type { AvalonEnginePublishCard } from "@t3tools/contracts/avalonEngine";
import { useGT, useMessages } from "gt-react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  EllipsisIcon,
  PencilIcon,
  PlusIcon,
  TriangleAlertIcon,
  ZapIcon,
} from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../../components/ui/collapsible";
import { Input } from "../../components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { cn } from "../../lib/utils";
import { ACTION_ICONS } from "../avalonActionIcons";
import { AvalonCardPresses } from "../AvalonCardPresses";
import { AvalonPendingLabel } from "../AvalonPendingLabel";
import { SpaceHeading, SpaceSurface } from "../space/surfaces";
import { ShareBar } from "../space/values";
import { NeedRow } from "./EngineNeeds";

/** The ways out of a change that waits; a new Space has its own beside its name. */
export interface EngineChangeOuts {
  /** Who made it, where that is someone else. */
  readonly by: string | null;
  readonly onClose: () => void;
  readonly starter?: boolean;
  readonly onKeep?: (() => void) | undefined;
  readonly onAsk?: (() => void) | undefined;
  /** Null where this device may not. */
  readonly onDiscard: (() => void) | null;
}

export function EngineChangeLines(props: { readonly lines: ReadonlyArray<string> }) {
  if (props.lines.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1.5 text-sm text-foreground">
      {props.lines.map((line) => (
        <li key={line} className="wrap-anywhere">
          {line}
        </li>
      ))}
    </ul>
  );
}

const COUNT_LOOK = {
  new: { icon: PlusIcon, variant: "info" },
  changed: { icon: PencilIcon, variant: "secondary" },
  access: { icon: TriangleAlertIcon, variant: "warning" },
  automatic: { icon: ZapIcon, variant: "secondary" },
} as const;

/** How much of each sort the change holds, before any of its lines is read. */
function ChangeCounts(props: { readonly card: AvalonEnginePublishCard }) {
  const m = useMessages();
  const counts = avalonChangeCounts(m, props.card);
  if (counts.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5" data-engine-change-counts>
      {counts.map(({ kind, label }) => {
        const { icon: Icon, variant } = COUNT_LOOK[kind];
        return (
          <li key={kind}>
            <Badge size="lg" variant={variant} data-kind={kind}>
              <Icon aria-hidden />
              {label}
            </Badge>
          </li>
        );
      })}
    </ul>
  );
}

function ChangeGroups(props: { readonly groups: ReadonlyArray<AvalonChangeGroup> }) {
  return props.groups.map((group) => <ChangeGroup key={group.title} group={group} />);
}

function ChangeGroup({ group }: { readonly group: AvalonChangeGroup }) {
  const gt = useGT();
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const { access, first, rest } = avalonChangeFold(m, group);
  return (
    <section className="flex flex-col gap-1.5">
      {group.title === null ? null : (
        <h4
          className={cn(
            "flex items-center gap-1.5 text-xs font-medium wrap-anywhere",
            access ? "text-warning-foreground" : "text-muted-foreground",
          )}
        >
          {access ? <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0" /> : null}
          {group.title}
        </h4>
      )}
      <EngineChangeLines lines={open ? group.lines : first} />
      {rest === 0 ? null : (
        <AvalonCardPresses row={open ? "whole" : "start"} className="contents">
          <Button
            size="xs"
            variant="ghost-muted"
            className="self-start"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? gt`Show less` : gt`Show ${{ count: rest }} more`}
          </Button>
        </AvalonCardPresses>
      )}
    </section>
  );
}

function AllChanges(props: { readonly groups: ReadonlyArray<AvalonChangeGroup> }) {
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="-mx-1 flex min-h-8 items-center gap-1.5 rounded-md px-1 text-sm text-muted-foreground hover:text-foreground">
        <Chevron aria-hidden className="size-4 shrink-0 rtl:-scale-x-100" />
        {m(COPY.all)}
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="flex flex-col gap-4 pt-2 ps-6">
          <ChangeGroups groups={props.groups} />
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

function EngineChangeBar(props: {
  readonly outs: EngineChangeOuts | null;
  readonly blocked: boolean;
  readonly ready?: boolean;
  readonly checking?: boolean;
  readonly onWhy?: (() => void) | undefined;
  /** Names the act that stands first in the row, and what it acts on; null with none. */
  readonly act: string | null;
  /** The act. */
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const { outs, onWhy } = props;
  const starts = outs?.starter === true && props.checking !== true;
  const row = [props.act, starts && (outs.onKeep ? "keep" : "close")].join("\n");
  if (outs && (outs.starter || props.checking))
    return (
      <AvalonCardPresses row={row} className="flex flex-wrap gap-2">
        {props.children}
        {!props.checking && outs.onKeep ? (
          <Button
            size="sm-multiline"
            variant="outline"
            disabled={props.blocked}
            onClick={outs.onKeep}
          >
            {m(COPY.keep)}
          </Button>
        ) : null}
        {!props.ready || !outs.onKeep ? (
          <Button size="sm-multiline" variant="outline" onClick={outs.onClose}>
            {m(AVALON_SPACE_COPY.close)}
          </Button>
        ) : null}
        {!props.checking && outs.onAsk ? (
          <Button size="sm-multiline" variant="ghost" disabled={props.blocked} onClick={outs.onAsk}>
            {m(COPY.workOut)}
          </Button>
        ) : null}
      </AvalonCardPresses>
    );
  return (
    <AvalonCardPresses row={row} className="flex flex-wrap items-center gap-1.5">
      {props.children}
      {outs === null ? null : (
        <Button size="sm-multiline" variant="outline" onClick={outs.onClose}>
          {m(AVALON_SPACE_COPY.close)}
        </Button>
      )}
      {outs === null || (onWhy === undefined && outs.onDiscard === null) ? null : (
        <Menu>
          <MenuTrigger
            render={<Button size="icon-sm" variant="ghost-muted" aria-label={gt`More`} />}
          >
            <EllipsisIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup align="start">
            {onWhy === undefined ? null : (
              <MenuItem disabled={props.blocked} onClick={onWhy}>
                <ACTION_ICONS.edit aria-hidden />
                {m(COPY.sayWhy)}
              </MenuItem>
            )}
            {outs.onDiscard === null ? null : (
              <MenuItem disabled={props.blocked} onClick={outs.onDiscard}>
                <ACTION_ICONS.remove aria-hidden />
                {m(COPY.discardDraft)}
              </MenuItem>
            )}
          </MenuPopup>
        </Menu>
      )}
    </AvalonCardPresses>
  );
}

/** A change nobody can put live yet, under the same title and over the same ways out as its card. */
export function EngineChangeWaits(props: {
  readonly outs: EngineChangeOuts;
  readonly online: boolean;
  readonly busy: boolean;
  readonly say: string;
  /** How far the host is with trying it, from 0 to 1. */
  readonly checked?: number | undefined;
  /** The one way on, if any. */
  readonly act?: { readonly label: string; readonly run: () => void } | undefined;
}) {
  const m = useMessages();
  const { act, checked, online } = props;
  const blocked = props.busy || !online;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2.5">
        <p role="status" className="text-sm text-muted-foreground">
          {online ? props.say : m(AVALON_ENGINE_PAGE_COPY.needsAConnection)}
        </p>
        {online && checked !== undefined ? <ShareBar share={checked} /> : null}
      </div>
      <EngineChangeBar
        act={act?.label ?? null}
        checking={checked !== undefined}
        outs={props.outs}
        blocked={blocked}
      >
        {act === undefined ? null : (
          <Button size="sm-multiline" disabled={blocked} onClick={act.run}>
            {act.label}
          </Button>
        )}
      </EngineChangeBar>
    </div>
  );
}

/** What an owner reads before the tap: what is new, what goes, who can do more, and the rest folded. */
export function EnginePublish(props: {
  readonly card: AvalonEnginePublishCard;
  readonly busy: boolean;
  readonly online: boolean;
  readonly mayPublish?: boolean;
  readonly problem: string | null;
  /** It is no longer the card they tapped. */
  readonly moved?: boolean;
  readonly outs?: EngineChangeOuts;
  readonly onConnect: () => void;
  readonly onPublish: (card: AvalonEnginePublishCard, why: string | undefined) => void;
}) {
  const { busy, card, online, outs = null } = props;
  const gt = useGT();
  const m = useMessages();
  const whyId = useId();
  const [why, setWhy] = useState<string | null>(null);
  const mayPublish = props.mayPublish ?? true;
  const { title, act, groups, more } = avalonChangeCard(m, card);
  const Surface = outs === null ? SpaceSurface : "div";

  return (
    <Surface
      className={outs === null ? "flex flex-col gap-4 px-4 py-4 sm:px-5" : "flex flex-col gap-4"}
      data-engine-publish
    >
      {outs === null ? (
        <SpaceHeading title={title} />
      ) : outs.by ? (
        <p className="text-sm text-muted-foreground">{outs.by}</p>
      ) : null}

      {props.moved === true ? (
        <p role="status" className="text-sm text-muted-foreground">
          {m(COPY.moved)}
        </p>
      ) : null}

      <ChangeCounts card={card} />
      <ChangeGroups groups={groups} />

      {card.connects.map((need) => (
        <NeedRow key={need.need} need={need} onConnect={props.onConnect} />
      ))}

      {more.length === 0 ? null : <AllChanges groups={more} />}

      {why === null ? null : (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={whyId} className="text-xs font-medium text-muted-foreground">
            {m(COPY.why)}
          </label>
          <Input
            id={whyId}
            size="sm"
            maxLength={200}
            autoFocus
            value={why}
            disabled={busy || !mayPublish}
            onChange={(event) => setWhy(event.target.value)}
          />
        </div>
      )}

      {props.problem === null ? null : (
        <Alert variant="error">
          <AlertDescription>{props.problem}</AlertDescription>
        </Alert>
      )}

      <div className="flex flex-col gap-1.5">
        {online && mayPublish ? null : (
          <p className="text-xs text-muted-foreground">
            {online
              ? gt`Use a device where you signed in as an owner to publish.`
              : m(AVALON_ENGINE_PAGE_COPY.needsAConnection)}
          </p>
        )}
        <EngineChangeBar
          ready
          act={`${card.checkId} ${act}`}
          outs={outs}
          blocked={busy || !online}
          onWhy={mayPublish && why === null ? () => setWhy("") : undefined}
        >
          <Button
            size="sm-multiline"
            disabled={busy || !online || !mayPublish}
            aria-busy={busy}
            onClick={() => props.onPublish(card, why?.trim() || undefined)}
          >
            <AvalonPendingLabel pending={busy}>{act}</AvalonPendingLabel>
          </Button>
        </EngineChangeBar>
      </div>
    </Surface>
  );
}
