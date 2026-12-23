import {
  avalonChatListRows,
  type AvalonChatListRow,
} from "@t3tools/client-runtime/avalon/avalonChatListRows";
import { selectAvalonInboxView } from "@t3tools/client-runtime/avalon/avalonInboxModel";
import { avalonDirectory } from "@t3tools/client-runtime/avalon/avalonScreenState";
import type { AvalonScreenTarget } from "@t3tools/client-runtime/avalon/avalonScreenReads";
import { Link } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { ChevronRightIcon } from "lucide-react";

import { Badge } from "../components/ui/badge";
import { useRelativeTimeState } from "../hooks/useRelativeTimeState";
import { cn } from "../lib/utils";
import { AvalonAvatar } from "./AvalonAvatar";
import { avalonChatRowWords } from "./avalonChatRowTime";
import { SPACE_HAIRLINE, SPACE_RAISED, SPACE_ROW_STATES, SpaceHeading } from "./space/surfaces";
import { useAvalonHost, useAvalonInbox } from "./useAvalonHost";
import { useAvalonPausedAgents } from "./useAvalonStop";

const RECENT_CHATS_LIMIT = 6;

/** Recent active chats for `/avalon` on wide screens; narrow screens show the full chat list below. */
export function AvalonRecentChats(props: AvalonScreenTarget) {
  const gt = useGT();
  const host = useAvalonHost();
  const { state } = useAvalonInbox();
  const paused = useAvalonPausedAgents(props);

  if (state._tag !== "ready") return null;
  const view = selectAvalonInboxView(state.inbox.value);
  const rows = avalonChatListRows(view, avalonDirectory(host), paused)
    .filter((row) => row.chat.orgId === props.orgId && !row.retired && row.view.title !== null)
    .slice(0, RECENT_CHATS_LIMIT);
  if (rows.length === 0) return null;

  return (
    <section
      aria-label={gt`Recent chats`}
      data-avalon-recent-chats=""
      className="hidden flex-col gap-2 md:flex"
    >
      <SpaceHeading className="px-1" title={gt`Recent chats`} count={rows.length} />
      <ul className={cn("divide-y overflow-hidden rounded-xl", SPACE_RAISED, SPACE_HAIRLINE)}>
        {rows.map((row) => (
          <AvalonRecentChatRow key={row.chat.chatId} target={props} row={row} />
        ))}
      </ul>
    </section>
  );
}

function AvalonRecentChatRow(props: {
  readonly target: AvalonScreenTarget;
  readonly row: AvalonChatListRow;
}) {
  const { target, row } = props;
  const gt = useGT();
  const messages = useMessages();
  const relative = useRelativeTimeState(row.view.sentAt);
  const when =
    row.view.sentAt === null || relative.status !== "relative"
      ? null
      : avalonChatRowWords(relative, messages);
  const title = row.view.title ?? "";
  const unread = row.chat.unread > 0;
  const preview = row.author === null ? row.preview : `${row.author}: ${row.preview}`;
  return (
    <li>
      <Link
        to="/avalon/$environmentId/$orgId/$chatId"
        params={{
          environmentId: target.environmentId,
          orgId: target.orgId,
          chatId: row.chat.chatId,
        }}
        className={cn("flex items-center gap-3 px-4 py-3", SPACE_ROW_STATES)}
      >
        <AvalonAvatar avatar={row.view.avatar} size="sm" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <span
              className={cn(
                "min-w-0 truncate text-sm text-foreground",
                unread || row.needsYou ? "font-semibold" : "font-medium",
              )}
            >
              {title}
            </span>
            {row.paused ? (
              <Badge size="sm" variant="outline">
                {gt`Paused`}
              </Badge>
            ) : null}
            {when === null ? null : (
              <span className="ms-auto shrink-0 text-xs text-muted-foreground tabular-nums">
                {when}
              </span>
            )}
          </div>
          <p className="truncate text-xs text-muted-foreground">{preview}</p>
        </div>
        {unread ? (
          <Badge size="sm" variant="default" aria-label={gt`${{ count: row.chat.unread }} unread`}>
            {row.chat.unread > 99 ? "99+" : String(row.chat.unread)}
          </Badge>
        ) : null}
        <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </Link>
    </li>
  );
}

/** Whether `/avalon` will show a Recent chats section on wide screens. */
export function useAvalonHasRecentChats(props: AvalonScreenTarget): boolean {
  const host = useAvalonHost();
  const { state } = useAvalonInbox();
  const paused = useAvalonPausedAgents(props);
  if (state._tag !== "ready") return false;
  const view = selectAvalonInboxView(state.inbox.value);
  return avalonChatListRows(view, avalonDirectory(host), paused).some(
    (row) => row.chat.orgId === props.orgId && !row.retired && row.view.title !== null,
  );
}
