import { useMessages } from "gt-react";
import {
  AVALON_ATTENTION,
  avalonAsideOf,
  avalonAttention,
  avalonAttentionMenu,
  avalonGotItCall,
  avalonNotNowCall,
  avalonNotNowLabel,
  avalonPickDayCopy,
  avalonSetAsideDays,
  runAvalonAttentionCall,
  type AvalonAsideRow,
  type AvalonAttentionMore,
  type AvalonAttentionOpen,
  type AvalonAttentionRow,
  type AvalonAttentionScope,
} from "@t3tools/client-runtime/avalon/avalonAttention";
import type { AvalonWorkNames } from "@t3tools/client-runtime/avalon/avalonWork";
import type { AvalonDay, AvalonPulseRead, AvalonRecordKey } from "@t3tools/contracts";
import { CircleAlertIcon, ClockIcon, EllipsisIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../components/ui/menu";
import { cn } from "../lib/utils";
import { AvalonPendingLabel } from "./AvalonPendingLabel";
import { AvalonWorkSection } from "./AvalonWorkParts";
import { useNowMinuteMs } from "./useAvalonClock";
import {
  useAvalonAskAbout,
  useAvalonAttention,
  useAvalonAttentionHandle,
} from "./useAvalonAttention";
import { useAvalonWorkZone, type AvalonWorkTarget } from "./useAvalonWork";

/** Everyone Avalon can name, agents and people, for "has it until". */
export const avalonAttentionNames = (names: AvalonWorkNames) =>
  new Map([...names.agents, ...names.people]);

type Handler = ReturnType<typeof useAvalonAttentionHandle>;

/** "Pick a day": a day it comes back on, or until someone lifts it when the row has a record. */
function AvalonSetAsideDialog(props: {
  readonly title: string;
  readonly open: boolean;
  readonly allowUntilLifted: boolean;
  readonly zone: string | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSave: (until?: AvalonDay) => void;
}) {
  const days = avalonSetAsideDays(new Date(useNowMinuteMs()), props.zone);
  const copy = avalonPickDayCopy(props.allowUntilLifted, useMessages());
  const [day, setDay] = useState<string>(days.initial);
  const save = (until?: AvalonDay) => {
    props.onOpenChange(false);
    props.onSave(until);
  };
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{`${copy.title}: ${props.title}`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <Input
            type="date"
            aria-label={AVALON_ATTENTION.setAsideDay}
            min={days.min}
            value={day}
            onChange={(event) => setDay(event.target.value)}
          />
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={() => props.onOpenChange(false)}>
            {AVALON_ATTENTION.cancel}
          </Button>
          {copy.untilLifted === null ? null : (
            <Button variant="outline" onClick={() => save()}>
              {copy.untilLifted}
            </Button>
          )}
          <Button disabled={day < days.min} onClick={() => save(day)}>
            {copy.save}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** One row: what, why it matters, and the answers to it. Tapping it opens the thing itself. */
export function AvalonAttentionItem(
  props: AvalonWorkTarget & {
    readonly row: AvalonAttentionRow;
    readonly handler: Handler;
    readonly onOpen: (open: AvalonAttentionOpen) => void;
  },
) {
  const { row, handler } = props;
  const now = new Date(useNowMinuteMs());
  const asker = useAvalonAskAbout(props)(row.agentId);
  const busy = handler.busy === row.factKey;
  // Which control started what is saving, so that one says so.
  const [pressed, setPressed] = useState<"main" | "notNow" | "menu">("main");
  const run = (from: typeof pressed, call: Parameters<typeof runAvalonAttentionCall>[1]) => {
    setPressed(from);
    runAvalonAttentionCall(handler, call);
  };
  const opens = row.open.type !== "none";
  const [asideOpen, setAsideOpen] = useState(false);
  const { zone } = useAvalonWorkZone(props);
  const menu = avalonAttentionMenu(row, now, zone, useMessages());
  const pickDay = menu.later.choices.find((choice) => choice.id === "pick_day")!;
  const line = row.about === null ? row.detail : `${row.detail.replace(/\.$/, "")} · ${row.about}`;
  const body = (
    <>
      <CircleAlertIcon
        aria-hidden
        className={cn(
          "mt-0.5 size-4 shrink-0",
          row.urgent ? "text-destructive-foreground" : "text-muted-foreground",
        )}
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm text-foreground">{row.title}</span>
        <span
          className={cn(
            // A row that opens nothing has nowhere else to read the rest.
            opens && "line-clamp-2",
            "text-xs wrap-break-word",
            row.urgent ? "text-destructive-foreground" : "text-muted-foreground",
          )}
        >
          {line}
        </span>
      </span>
    </>
  );
  return (
    // The title keeps a readable width; on a phone or at large text the actions wrap under it.
    <li className="flex flex-wrap items-start gap-x-1 rounded-md hover:bg-accent/60">
      {opens ? (
        <button
          type="button"
          aria-label={`${row.title}, ${line}`}
          onClick={() => props.onOpen(row.open)}
          className="flex min-w-[min(100%,--spacing(48))] flex-1 items-start gap-3 rounded-md px-2 py-1.5 text-start outline-none ring-ring focus-visible:ring-2 focus-visible:ring-inset"
        >
          {body}
        </button>
      ) : (
        <div className="flex min-w-[min(100%,--spacing(48))] flex-1 items-start gap-3 px-2 py-1.5">
          {body}
        </div>
      )}
      <div className="ms-auto flex flex-wrap items-center justify-end gap-0.5 py-1 pe-1">
        {row.whatsNext === null ? (
          <Button
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={() => run("main", avalonGotItCall(row))}
          >
            <AvalonPendingLabel pending={busy && pressed === "main"}>
              {AVALON_ATTENTION.gotIt}
            </AvalonPendingLabel>
          </Button>
        ) : (
          <WhatsNext
            row={row}
            deal={row.whatsNext}
            zone={zone}
            busy={busy}
            pending={busy && pressed === "notNow"}
            onNotNow={(call) => run("notNow", call)}
            onOpen={props.onOpen}
          />
        )}
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={AVALON_ATTENTION.menu(row.title)}
                disabled={busy}
              />
            }
          >
            {busy && pressed === "menu" ? (
              <AvalonPendingLabel pending>{null}</AvalonPendingLabel>
            ) : (
              <EllipsisIcon />
            )}
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuSub>
              <MenuSubTrigger>{menu.later.label}</MenuSubTrigger>
              <MenuSubPopup>
                {menu.later.choices.map((choice) => (
                  <MenuItem
                    key={choice.id}
                    onClick={() => {
                      if (choice.id === "pick_day") setAsideOpen(true);
                      else run("menu", choice.call);
                    }}
                  >
                    {choice.label}
                  </MenuItem>
                ))}
              </MenuSubPopup>
            </MenuSub>
            <MenuItem onClick={() => run("menu", menu.notNeeded.call)}>
              {menu.notNeeded.label}
            </MenuItem>
            {asker === null ? null : (
              <>
                <MenuSeparator />
                <MenuItem onClick={() => asker.ask(row.askDraft)}>
                  {AVALON_ATTENTION.ask(asker.name)}
                </MenuItem>
              </>
            )}
          </MenuPopup>
        </Menu>
      </div>
      <AvalonSetAsideDialog
        title={row.title}
        open={asideOpen}
        allowUntilLifted={pickDay.allowUntilLifted}
        zone={zone}
        onOpenChange={setAsideOpen}
        onSave={(until) => run("menu", pickDay.callForDay(until))}
      />
    </li>
  );
}

/** A deal with no next step: open it to add one, or hold it for two weeks as the person's own. */
function WhatsNext(props: {
  readonly row: AvalonAttentionRow;
  readonly deal: AvalonRecordKey;
  readonly zone: string | null;
  readonly busy: boolean;
  /** Not now is saving. */
  readonly pending: boolean;
  readonly onNotNow: (call: ReturnType<typeof avalonNotNowCall>) => void;
  readonly onOpen: (open: AvalonAttentionOpen) => void;
}) {
  const now = new Date(useNowMinuteMs());
  return (
    <>
      <Button
        size="xs"
        variant="outline"
        disabled={props.busy}
        onClick={() => props.onOpen({ type: "record", key: props.deal })}
      >
        {AVALON_ATTENTION.whatsNext}
      </Button>
      <Button
        size="xs"
        variant="ghost"
        disabled={props.busy}
        onClick={() => props.onNotNow(avalonNotNowCall(props.row, now, props.zone))}
      >
        <AvalonPendingLabel pending={props.pending}>
          {avalonNotNowLabel(now, props.zone)}
        </AvalonPendingLabel>
      </Button>
    </>
  );
}

/** What someone already has in hand or set aside, folded away, each with its Undo. */
export function AvalonAttentionHandled(props: {
  readonly rows: ReadonlyArray<AvalonAttentionRow>;
  readonly asides?: ReadonlyArray<AvalonAsideRow> | undefined;
  readonly handler: Handler;
}) {
  const [open, setOpen] = useState(false);
  const asides = props.asides ?? [];
  const m = useMessages();
  const count = props.rows.length + asides.length;
  if (count === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <Button
        size="xs"
        variant="ghost"
        className="self-start"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <ClockIcon />
        {`${m(AVALON_ATTENTION.handled)} (${count})`}
      </Button>
      {open ? (
        <ul className="flex flex-col">
          {asides.map((row) => (
            <li key={row.id} className="flex items-center gap-2 px-2 py-1">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm text-muted-foreground">{row.title}</span>
                <span className="text-xs text-muted-foreground">{row.detail}</span>
              </span>
              {row.canResumeTeam ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={props.handler.busy === row.record}
                  onClick={() => void props.handler.aside(row.record, "resume_team")}
                >
                  {m(AVALON_ATTENTION.resumeTeam)}
                </Button>
              ) : row.liftable ? (
                <Button
                  size="xs"
                  variant="outline"
                  aria-label={AVALON_ATTENTION.undoFor(row.title)}
                  disabled={props.handler.busy === row.record}
                  onClick={() => void props.handler.aside(row.record, "lift")}
                >
                  <AvalonPendingLabel pending={props.handler.busy === row.record}>
                    {AVALON_ATTENTION.undo}
                  </AvalonPendingLabel>
                </Button>
              ) : null}
            </li>
          ))}
          {props.rows.map((row) => (
            <li key={row.id} className="flex items-center gap-2 px-2 py-1">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm text-muted-foreground">{row.title}</span>
                <span className="text-xs text-muted-foreground">{row.handled}</span>
              </span>
              <Button
                size="xs"
                variant="outline"
                aria-label={AVALON_ATTENTION.undoFor(row.title)}
                disabled={props.handler.busy === row.factKey}
                onClick={() =>
                  void props.handler.send(row.factKey, "undo", undefined, row.undoHandled)
                }
              >
                <AvalonPendingLabel pending={props.handler.busy === row.factKey}>
                  {AVALON_ATTENTION.undo}
                </AvalonPendingLabel>
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** "N more … not listed" at the foot of a group: nothing to answer; one about money opens Money. */
export function AvalonAttentionNotListed(props: {
  readonly lines: ReadonlyArray<AvalonAttentionMore>;
  readonly onOpen: (open: AvalonAttentionOpen) => void;
}) {
  if (props.lines.length === 0) return null;
  return (
    <ul className="flex flex-col">
      {props.lines.map((line) => (
        <li key={line.id}>
          {line.open.type === "none" ? (
            <p className="px-2 py-1.5 text-xs text-muted-foreground">{line.text}</p>
          ) : (
            <Button size="xs" variant="ghost-muted" onClick={() => props.onOpen(line.open)}>
              {line.text}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * "Needs attention" at the top of a project, a client or Money: only what is about it, and
 * nothing at all when nothing is open or set aside.
 */
export function AvalonAttentionSection(
  props: AvalonWorkTarget & {
    readonly scope: AvalonAttentionScope;
    readonly names: AvalonWorkNames;
    readonly onOpen: (open: AvalonAttentionOpen) => void;
    /** Already read by the screen; else this reads it. */
    readonly read?: AvalonPulseRead | null;
  },
) {
  const own = useAvalonAttention(props, props.read === undefined, false, props.scope);
  const read = props.read === undefined ? own : props.read;
  const handler = useAvalonAttentionHandle(props, props.scope);
  const now = new Date(useNowMinuteMs());
  const { open, handled, asides, more } = avalonAttention(read, {
    scope: props.scope,
    names: avalonAttentionNames(props.names),
    zone: props.names.zone,
    now,
  });
  if (open.length === 0 && asides.length === 0 && handled.length === 0) return null;
  return (
    <AvalonWorkSection title={AVALON_ATTENTION.title}>
      {open.length === 0 ? null : (
        <ul className="flex flex-col">
          {open.map((row) => (
            <AvalonAttentionItem
              key={row.id}
              {...props}
              row={row}
              handler={handler}
              onOpen={props.onOpen}
            />
          ))}
        </ul>
      )}
      <AvalonAttentionNotListed lines={more} onOpen={props.onOpen} />
      <AvalonAttentionHandled rows={handled} asides={asides} handler={handler} />
      {handler.problem === null ? null : (
        <p role="alert" className="px-2 text-xs text-destructive-foreground">
          {handler.problem}
        </p>
      )}
    </AvalonWorkSection>
  );
}

/**
 * One quiet line on a client's, project's, invoice's, quote's or deal's own page while it is set
 * aside, with Undo for whoever may lift it. Nothing when it isn't, or the host can't say.
 */
export function AvalonAsideNote(
  props: AvalonWorkTarget & { readonly record: AvalonRecordKey; readonly names: AvalonWorkNames },
) {
  const read = useAvalonAttention(props);
  const handler = useAvalonAttentionHandle(props);
  const now = new Date(useNowMinuteMs());
  const m = useMessages();
  const row = avalonAsideOf(read, props.record, {
    names: avalonAttentionNames(props.names),
    zone: props.names.zone,
    now,
  });
  if (row === null) return null;
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <ClockIcon aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0">{row.detail}</span>
      {row.canResumeTeam ? (
        <Button
          size="sm"
          variant="outline"
          disabled={handler.busy === row.record}
          onClick={() => void handler.aside(row.record, "resume_team")}
        >
          {m(AVALON_ATTENTION.resumeTeam)}
        </Button>
      ) : row.liftable ? (
        <Button
          size="xs"
          variant="ghost"
          disabled={handler.busy === row.record}
          onClick={() => void handler.aside(row.record, "lift")}
        >
          <AvalonPendingLabel pending={handler.busy === row.record}>
            {AVALON_ATTENTION.undo}
          </AvalonPendingLabel>
        </Button>
      ) : null}
      {handler.problem === null ? null : (
        <span role="alert" className="text-destructive-foreground">
          {handler.problem}
        </span>
      )}
    </p>
  );
}
