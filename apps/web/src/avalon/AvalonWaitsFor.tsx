import {
  AVALON_THREAD_GROUP_COPY,
  avalonWaitsForStalledReason,
  formatAvalonStalledReason,
  type AvalonWaitsForGroup,
} from "@t3tools/client-runtime/avalon/avalonInboxModel";
import {
  AVALON_WAITS_FOR_COPY,
  type AvalonDirectory,
  avalonWaitingRowView,
  avalonWaitsForDetail,
} from "@t3tools/client-runtime/avalon/avalonScreenState";
import type { AvalonChatSummary } from "@t3tools/contracts/avalonChat";
import { useMessages } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";

/**
 * What waits on someone else that the viewer may see, one fold per person, closed at first. Its
 * rows are to look at only: a click opens what each asks, and none has an answer button.
 */
export function AvalonWaitsForFolds(props: {
  readonly groups: ReadonlyArray<AvalonWaitsForGroup>;
  readonly chats: ReadonlyArray<AvalonChatSummary>;
  readonly directory: AvalonDirectory;
  readonly nowMs: number;
}) {
  return props.groups.map((group) => (
    <AvalonWaitsForFold key={group.personId} {...props} group={group} />
  ));
}

function AvalonWaitsForFold(props: {
  readonly group: AvalonWaitsForGroup;
  readonly chats: ReadonlyArray<AvalonChatSummary>;
  readonly directory: AvalonDirectory;
  readonly nowMs: number;
}) {
  const { group, nowMs } = props;
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const stalled = avalonWaitsForStalledReason(group, nowMs);
  const stalledReason = stalled === null ? null : formatAvalonStalledReason(stalled, nowMs, m);
  const foldLabel = AVALON_WAITS_FOR_COPY.foldLabel(group.items.length, group.name);
  return (
    <div className="flex flex-col">
      <Button
        variant="ghost"
        size="sm-multiline"
        aria-expanded={open}
        aria-label={
          stalledReason === null
            ? foldLabel
            : `${foldLabel}. ${AVALON_THREAD_GROUP_COPY.stalled}: ${stalledReason}.`
        }
        className="justify-start"
        onClick={() => setOpen((current) => !current)}
      >
        {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
        <span className="flex min-w-0 flex-1 flex-col text-start">
          <span className="font-medium">
            {AVALON_WAITS_FOR_COPY.fold(group.name, group.items.length)}
          </span>
          {stalledReason === null ? null : (
            <span className="text-xs font-normal text-warning-foreground">{stalledReason}</span>
          )}
        </span>
        <Badge size="sm" variant="outline">
          {group.items.length}
        </Badge>
      </Button>
      {open ? (
        <ul className="flex flex-col p-1">
          {group.items.map((item) => {
            const row = avalonWaitingRowView(item, props.chats, props.directory.agentNames);
            return (
              <AvalonWaitsForRow
                key={item.waitingId}
                row={row}
                detail={avalonWaitsForDetail(item, row.asking !== null)}
              />
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

function AvalonWaitsForRow(props: {
  readonly row: ReturnType<typeof avalonWaitingRowView>;
  readonly detail: ReadonlyArray<string>;
}) {
  const { row } = props;
  const [open, setOpen] = useState(false);
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full flex-col gap-0.5 rounded-md px-2 py-1.5 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="line-clamp-2 text-xs font-medium text-foreground">{row.title}</span>
        <span className="text-xs text-muted-foreground">{row.about}</span>
        {row.asking === null ? null : (
          <span className="text-xs text-muted-foreground">{row.asking}</span>
        )}
        <span className="text-xs text-muted-foreground">{row.waitsFor}</span>
        {open
          ? props.detail.map((line) => (
              <span key={line} className="whitespace-pre-line text-xs text-foreground">
                {line}
              </span>
            ))
          : null}
      </button>
    </li>
  );
}
