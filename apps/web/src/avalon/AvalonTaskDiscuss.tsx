import { useAtomValue } from "@effect/atom-react";
import { AVALON_APP_COPY } from "@t3tools/client-runtime/avalon/avalonAppCopy";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_TASK_DISCUSS_COPY,
  avalonTaskDiscussCard,
  avalonTaskDiscussInput,
  avalonTaskDiscussMembersText,
  avalonTaskDiscussStartText,
  avalonTaskRowDiscussion,
} from "@t3tools/client-runtime/avalon/avalonTaskDiscuss";
import { avalonWorkName, type AvalonWorkNames } from "@t3tools/client-runtime/avalon/avalonWork";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AvalonOrgId,
  type EnvironmentId,
  type AvalonChatId,
  type AvalonMessageId,
  type AvalonPersonId,
  type AvalonRecordDetail,
  type AvalonRecordKey,
  type AvalonTaskDiscussion,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  MessageSquareIcon,
  PaperclipIcon,
  BotIcon,
} from "lucide-react";
import { useState } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonAvatar } from "./AvalonAvatar";
import { avalonClient } from "./avalonClient";
import { AvalonPeoplePickerButton } from "./AvalonPeoplePicker";
import { avalonSideRoomNow, openAvalonSide } from "./avalonSideStore";
import { avalonTaskChatIdOf, avalonTaskChatLive } from "./avalonTaskChatLive";
import { useAvalonChatOpensIn } from "./useAvalonChatOpensIn";
import { useAvalonOpenAgentChat, useAvalonOpenChat } from "./useAvalonOpenChat";

type Here = { readonly environmentId: EnvironmentId; readonly orgId: string };

type TaskOf = { readonly key: AvalonRecordKey; readonly title: string };

/**
 * Opens a task's chat where the person keeps things they open: with the side panel, the task
 * stays beside its chat on a wide window; with the main view, the chat takes the place and its
 * pinned task brings the task back over it. A list makes it once for all its rows.
 */
export function useAvalonOpenTaskChat(here: Here) {
  const navigate = useNavigate();
  const main = useAvalonChatOpensIn(here) === "main";
  return (chatId: AvalonChatId, task: TaskOf, message?: AvalonMessageId) => {
    if (!main && avalonSideRoomNow())
      openAvalonSide(here, { kind: "record", key: task.key, title: task.title });
    void navigate({
      to: "/avalon/$environmentId/$orgId/$chatId",
      params: { environmentId: here.environmentId, orgId: here.orgId, chatId },
      search: message === undefined ? {} : { message },
    });
  };
}

/**
 * The task's one way into its conversation, under who has it: the newest message and how many are
 * new. Pairs use their direct chat; groups and earlier task history stay in the task's chat.
 * With only the reader on it, they pick someone. A dropped task's chat stays to read.
 */
export function AvalonTaskDiscussCard(
  props: Here & {
    readonly item: Pick<AvalonRecordDetail, "key" | "title" | "state" | "discussion" | "owner">;
    readonly names: AvalonWorkNames;
    readonly now: Date;
    /** Teammates the reader could talk it over with, for a task only they are on. */
    readonly teammates: Parameters<typeof AvalonPeoplePickerButton>[0]["choices"];
  },
) {
  const { environmentId, item, names } = props;
  const gt = useGT();
  const orgId = AvalonOrgId.make(props.orgId);
  const canDiscuss = useAtomValue(avalonClient.workDiscuss.permissionAtom(environmentId));
  const discuss = useAtomCommand(avalonClient.workDiscuss, { reportFailure: false });
  const openTaskChat = useAvalonOpenTaskChat(props);
  const openChat = useAvalonOpenChat();
  const openAgentChat = useAvalonOpenAgentChat();
  const messages = useMessages();
  const namesLine = (names: ReadonlyArray<string>, withYou: boolean) =>
    avalonTaskDiscussMembersText(names, withYou, messages);
  const startLine = (names: ReadonlyArray<string>) => avalonTaskDiscussStartText(names, messages);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const live = useAtomValue(avalonTaskChatLive(environmentId, item.discussion?.chatId ?? null));
  const you = gt`You`;
  const card = avalonTaskDiscussCard({
    discussion: item.discussion,
    owner: item.owner,
    state: item.state,
    me: names.me,
    canDiscuss,
    now: props.now,
    live,
    nameOf: (who) => (who._tag === "system" ? "Avalon Flow" : avalonWorkName(who, names, you)),
  });
  if (card === null) return null;
  const task = { key: item.key, title: item.title };
  const failed = messages(AVALON_TASK_DISCUSS_COPY.notOpened);

  const run = async (withPersonId?: AvalonPersonId) => {
    setBusy(true);
    setProblem(null);
    const outcome = await discuss({
      environmentId,
      input: avalonTaskDiscussInput(orgId, item.key, withPersonId),
    });
    setBusy(false);
    if (AsyncResult.isFailure(outcome))
      return setProblem(
        avalonFailureText(squashAtomCommandFailure(outcome), failed, undefined, messages),
      );
    const opened = outcome.value;
    if (opened._tag === "direct") return openChat(environmentId, orgId, opened.chatId, opened.task);
    if (withPersonId !== undefined) return setProblem(AVALON_APP_COPY.hostOlder);
    if (opened._tag === "chat") return openTaskChat(opened.chat.chatId, task);
    // Only the reader is on it: their chat with their agent, the task named in its box.
    const holder = opened.task.holder;
    const agentId = holder?._tag === "agent" ? holder.agentId : opened.agentId;
    if (opened.agentChatId !== null && agentId === opened.agentId)
      return openChat(environmentId, orgId, opened.agentChatId, task);
    if (agentId === null) return setProblem(gt`Pick a teammate to talk it over with.`);
    const agentProblem = await openAgentChat(environmentId, orgId, agentId, task);
    if (agentProblem !== null) setProblem(agentProblem);
  };
  const open = () => {
    if (card.kind === "chat" && card.chatId !== null) return openTaskChat(card.chatId, task);
    void run();
  };

  const title = gt({ context: "heading: talk a task over with its people" })`Discuss`;
  const header = (
    <span className="flex min-w-0 items-center gap-2">
      <MessageSquareIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="text-sm font-medium text-foreground">{title}</span>
      {card.unread === 0 ? null : <Badge size="sm">{gt`${{ count: card.unread }} new`}</Badge>}
    </span>
  );
  const problemLine =
    problem === null ? null : (
      <p role="alert" className="text-xs text-destructive-foreground">
        {problem}
      </p>
    );

  if (card.kind === "solo") {
    const people = props.teammates.people.filter(
      (one) => one.principal._tag === "person" && one.principal.personId !== names.me,
    );
    return (
      <section
        aria-label={title}
        className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
      >
        {header}
        <p className="text-sm text-muted-foreground">{messages(AVALON_TASK_DISCUSS_COPY.solo)}</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            aria-busy={busy}
            onClick={() => void run()}
          >
            <BotIcon />
            {gt`Your agent`}
          </Button>
          {people.length === 0 ? null : (
            <AvalonPeoplePickerButton
              choices={{ leads: [], people }}
              me={names.me}
              agentLine={null}
              searchLabel={gt`Search people`}
              onPick={(to) => {
                if (to.principal._tag === "person") void run(to.principal.personId);
              }}
              trigger={
                <Button size="sm" variant="outline" disabled={busy} aria-label={gt`Teammate`}>
                  {gt`Teammate`}
                  <ChevronDownIcon />
                </Button>
              }
            />
          )}
        </div>
        {problemLine}
      </section>
    );
  }

  const { last } = card;
  const members = card.chatId === null ? null : namesLine(card.others, card.kind === "chat");
  const footnote =
    card.note === "dropped"
      ? messages(AVALON_TASK_DISCUSS_COPY.dropped)
      : card.note === "join"
        ? messages(AVALON_TASK_DISCUSS_COPY.join)
        : null;
  const label =
    card.chatId === null
      ? startLine(card.others)
      : card.unread > 0
        ? gt`Discuss: ${{ count: card.unread }} new. Open the chat`
        : gt`Discuss: open the chat`;
  return (
    <section aria-label={title} className="flex flex-col gap-1">
      <button
        type="button"
        aria-label={label}
        aria-busy={busy}
        disabled={busy}
        onClick={open}
        className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-start outline-none ring-ring hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset disabled:opacity-64"
      >
        <span className="flex w-full items-center justify-between gap-2">
          {header}
          <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        </span>
        {card.chatId === null ? (
          <span className="flex items-center gap-2 text-sm text-muted-foreground">
            <MessageSquareIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <span>{startLine(card.others)}</span>
          </span>
        ) : last === null ? (
          <span className="text-sm text-muted-foreground">
            {messages(AVALON_TASK_DISCUSS_COPY.noMessages)}
          </span>
        ) : (
          <span className="flex min-w-0 gap-2.5">
            <span className="pt-0.5">
              {last.avatar === null ? (
                <MessageSquareIcon aria-hidden className="size-4 text-muted-foreground" />
              ) : (
                <AvalonAvatar avatar={last.avatar} size="xs" />
              )}
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">{last.author}</span>
                {` · ${last.when}`}
              </span>
              {last.body === "" ? null : (
                <span className="line-clamp-2 text-sm wrap-break-word text-foreground">
                  {last.body}
                </span>
              )}
              {last.attachment === null ? null : (
                <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                  <PaperclipIcon aria-hidden className="size-3.5 shrink-0" />
                  <span className="truncate">{last.attachment}</span>
                </span>
              )}
            </span>
          </span>
        )}
        {members === null ? null : (
          <span className="border-t border-border pt-2 text-xs text-muted-foreground">
            {members}
          </span>
        )}
        {footnote === null ? null : (
          <span className="text-xs text-muted-foreground">{footnote}</span>
        )}
      </button>
      {problemLine}
    </section>
  );
}

/**
 * A task row's chat, while it has something new for the reader: the count and its newest line,
 * which jump straight to the chat while the row opens the task. Rows without a chat render none,
 * and each reads only its own chat's row in the inbox.
 */
export function AvalonTaskRowChat(props: {
  readonly environmentId: EnvironmentId;
  readonly task: TaskOf;
  /** Absent where the list doesn't carry it: the inbox's chat for the task's key stands in. */
  readonly discussion?: AvalonTaskDiscussion | undefined;
  readonly onOpen: (chatId: AvalonChatId, task: TaskOf) => void;
}) {
  const gt = useGT();
  const known = props.discussion?.chatId == null ? undefined : props.discussion;
  const found = useAtomValue(
    avalonTaskChatIdOf(props.environmentId, known === undefined ? props.task.key : null),
  );
  const chatId = known?.chatId ?? found;
  const live = useAtomValue(avalonTaskChatLive(props.environmentId, chatId));
  const discussion =
    known ??
    (chatId === null || live === null
      ? undefined
      : { chatId, unread: live.unread, lastMessage: null });
  const talk = avalonTaskRowDiscussion(discussion, live?.unread, live);
  if (talk === null) return null;
  return (
    <button
      type="button"
      aria-label={gt`${{ count: talk.unread }} new in the chat about ${{ title: props.task.title }}`}
      onClick={() => props.onOpen(talk.chatId, props.task)}
      className="flex min-w-0 items-center gap-1.5 rounded-md px-2 py-0.5 text-start text-xs text-muted-foreground outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
    >
      <span className="flex shrink-0">
        <Badge size="sm">
          <MessageSquareIcon aria-hidden />
          {talk.unread}
        </Badge>
      </span>
      {talk.preview === null ? null : <span className="min-w-0 truncate">{talk.preview}</span>}
    </button>
  );
}
