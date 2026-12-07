import { useAtomValue } from "@effect/atom-react";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import { formatKinTime } from "@t3tools/client-runtime/kin/kinScreenState";
import {
  kinTaskDiscussView,
  kinTaskDiscussWho,
  kinTaskPinView,
} from "@t3tools/client-runtime/kin/kinTaskDiscuss";
import { kinWorkAvatar, type KinWorkNames } from "@t3tools/client-runtime/kin/kinWork";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  KinOrgId,
  type EnvironmentId,
  type KinChatId,
  type KinChatTaskRef,
  type KinMessageId,
  type KinPersonId,
  type KinRecordDetail,
  type KinRecordKey,
  type KinTaskDiscussion,
} from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { select, useGT } from "gt-react";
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
import { Menu, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useAtomCommand } from "../state/use-atom-command";
import { KinAvatar } from "./KinAvatar";
import { kinClient } from "./kinClient";
import { KinPeoplePickerMenu } from "./KinPeoplePicker";
import { kinRecordPlace } from "./kinPlaces";
import { openKinSide, useKinChatOpen } from "./KinSidePanel";
import { KinWorkStateIcon } from "./KinWorkStateIcon";
import { useKinChatOpensIn } from "./useKinChatOpensIn";
import { useKinOpenAgentChat, useKinOpenChat } from "./useKinOpenChat";

type Here = { readonly environmentId: EnvironmentId; readonly orgId: string };

/** The reader's own row for a chat in their inbox, which its stream keeps current; null if none. */
function useKinChatRow(environmentId: EnvironmentId, chatId: KinChatId | null) {
  const inbox = useAtomValue(kinClient.inbox({ environmentId, input: {} }));
  if (chatId === null) return null;
  const held = Option.getOrNull(AsyncResult.value(inbox));
  return held?.value.chats.find((chat) => chat.chatId === chatId) ?? null;
}

/**
 * Opens a task's chat where the person keeps things they open: with the side panel, the task
 * stays beside its chat on a wide window; with the main view, the chat takes the place and its
 * pinned task brings the task back over it.
 */
function useKinOpenTaskChat(here: Here) {
  const navigate = useNavigate();
  const main = useKinChatOpensIn(here) === "main";
  const wide = useMediaQuery("lg");
  return (
    chatId: KinChatId,
    task: { readonly key: KinRecordKey; readonly title: string },
    message?: KinMessageId,
  ) => {
    if (!main && wide) openKinSide(here, { kind: "record", key: task.key, title: task.title });
    void navigate({
      to: "/kin/$environmentId/$orgId/$chatId",
      params: { environmentId: here.environmentId, orgId: here.orgId, chatId },
      search: message === undefined ? {} : { message },
    });
  };
}

/**
 * The task's one way into its conversation, under who has it: the newest message and how many are
 * new, opening an ordinary group chat for the task's people (made the first time). With only the
 * reader on it, their agent's chat or a teammate they pick. A dropped task's chat stays to read.
 */
export function KinTaskDiscussCard(
  props: Here & {
    readonly item: Pick<KinRecordDetail, "key" | "title" | "state" | "discussion">;
    readonly names: KinWorkNames;
    readonly now: Date;
    /** Teammates the reader could talk it over with, for a task only they are on. */
    readonly teammates: Parameters<typeof KinPeoplePickerMenu>[0]["choices"];
  },
) {
  const { environmentId, item, names } = props;
  const gt = useGT();
  const orgId = KinOrgId.make(props.orgId);
  const canDiscuss = useAtomValue(kinClient.workDiscuss.permissionAtom(environmentId));
  const discuss = useAtomCommand(kinClient.workDiscuss, { reportFailure: false });
  const openTaskChat = useKinOpenTaskChat(props);
  const openChat = useKinOpenChat();
  const openAgentChat = useKinOpenAgentChat();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const live = useKinChatRow(environmentId, item.discussion?.chatId ?? null);
  const view = kinTaskDiscussView({ discussion: item.discussion, live, names });
  const dropped = item.state === "dropped";
  const task = { key: item.key, title: item.title };
  const failed = gt`Couldn't open the chat.`;

  // Nothing to read and nothing anyone may start: a dropped task without a chat, or no right to.
  if (view.chatId === null && (dropped || !canDiscuss)) return null;

  const run = async (withPersonId?: KinPersonId) => {
    setBusy(true);
    setProblem(null);
    const outcome = await discuss({
      environmentId,
      input: { orgId, key: item.key, ...(withPersonId === undefined ? {} : { withPersonId }) },
    });
    setBusy(false);
    if (AsyncResult.isFailure(outcome))
      return setProblem(kinFailureText(squashAtomCommandFailure(outcome), failed));
    const opened = outcome.value;
    if (opened._tag === "chat") return openTaskChat(opened.chat.chatId, task);
    // Only the reader is on it: their chat with their agent, the task named in its box.
    if (opened.agentChatId !== null)
      return openChat(environmentId, orgId, opened.agentChatId, `${item.key} `);
    if (opened.agentId === null) return setProblem(gt`Pick a teammate to talk it over with.`);
    const agentProblem = await openAgentChat(environmentId, orgId, opened.agentId, `${item.key} `);
    if (agentProblem !== null) setProblem(agentProblem);
  };
  const open = () => {
    if (view.chatId !== null && view.joined) return openTaskChat(view.chatId, task);
    void run();
  };

  const title = gt`Discuss`;
  const header = (
    <span className="flex min-w-0 items-center gap-2">
      <MessageSquareIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="text-sm font-medium text-foreground">{title}</span>
      {view.unread === 0 ? null : <Badge size="sm">{gt`${{ count: view.unread }} new`}</Badge>}
    </span>
  );
  const problemLine =
    problem === null ? null : (
      <p role="alert" className="text-xs text-destructive-foreground">
        {problem}
      </p>
    );

  if (view.solo) {
    const people = props.teammates.people.filter(
      (one) => one.principal._tag === "person" && one.principal.personId !== names.me,
    );
    return (
      <section
        aria-label={title}
        className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
      >
        {header}
        <p className="text-sm text-muted-foreground">
          {gt`No teammate is on this task yet. Talk it over with your agent or pick someone.`}
        </p>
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
            <Menu>
              <MenuTrigger render={<Button size="sm" variant="outline" disabled={busy} />}>
                {gt`A teammate`}
                <ChevronDownIcon />
              </MenuTrigger>
              <MenuPopup align="start">
                <KinPeoplePickerMenu
                  choices={{ leads: [], people }}
                  me={names.me}
                  agentLine={null}
                  onPick={(to) => {
                    if (to.principal._tag === "person") void run(to.principal.personId);
                  }}
                />
              </MenuPopup>
            </Menu>
          )}
        </div>
        {problemLine}
      </section>
    );
  }

  const last = view.last;
  const who = last === null ? null : kinTaskDiscussWho(last.who, names);
  const others =
    view.others.length === 0
      ? null
      : view.others.length <= 2
        ? view.others.join(gt({ context: "joins two names" })` and `)
        : gt`${{ first: view.others[0]! }} and ${{ count: view.others.length - 1 }} more`;
  const footnote = dropped
    ? gt`This task was dropped. Its chat stays to read.`
    : !view.joined
      ? gt`You're not in this chat yet. Opening it adds you.`
      : null;
  const label =
    view.chatId === null
      ? others === null
        ? title
        : gt`Discuss with ${{ others }}`
      : view.unread > 0
        ? gt`Discuss: ${{ count: view.unread }} new. Open the chat`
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
        {view.chatId === null ? (
          <span className="text-sm text-muted-foreground">
            {others === null
              ? gt`Start a chat about this task.`
              : gt`Start a chat with ${{ others }}.`}
          </span>
        ) : last === null || who === null ? (
          <span className="text-sm text-muted-foreground">{gt`No messages yet.`}</span>
        ) : (
          <span className="flex min-w-0 gap-2.5">
            <span className="pt-0.5">
              {last.who._tag === "system" ? (
                <MessageSquareIcon aria-hidden className="size-4 text-muted-foreground" />
              ) : (
                <KinAvatar avatar={kinWorkAvatar(last.who)} size="xs" />
              )}
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">{who}</span>
                {` · ${formatKinTime(new Date(last.at), props.now)}`}
              </span>
              {last.text === "" ? null : (
                <span className="line-clamp-2 text-sm wrap-break-word text-foreground">
                  {last.text}
                </span>
              )}
              {last.file === null ? null : (
                <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                  <PaperclipIcon aria-hidden className="size-3.5 shrink-0" />
                  <span className="truncate">{last.file}</span>
                </span>
              )}
            </span>
          </span>
        )}
        {view.chatId === null || others === null ? null : (
          <span className="border-t border-border pt-2 text-xs text-muted-foreground">
            {view.joined ? gt`You, ${{ others }}` : others}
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
 * A task row's unread pill: it jumps straight to the task's chat, while the row opens the task.
 * Nothing shows while the chat has nothing new for this reader.
 */
export function KinTaskRowChat(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly taskKey: KinRecordKey;
  readonly title: string;
  readonly discussion: KinTaskDiscussion | undefined;
  readonly names: KinWorkNames;
}) {
  const gt = useGT();
  const chatId = props.discussion?.chatId ?? null;
  const live = useKinChatRow(props.environmentId, chatId);
  const openTaskChat = useKinOpenTaskChat(props);
  const view = kinTaskDiscussView({ discussion: props.discussion, live, names: props.names });
  if (view.chatId === null || view.unread === 0) return null;
  const chat = view.chatId;
  const last = view.last;
  const preview =
    last === null
      ? null
      : `${kinTaskDiscussWho(last.who, props.names)}: ${last.text || last.file || ""}`;
  return (
    <span className="flex shrink-0 pt-2.5 pe-1">
      <Badge
        size="sm"
        title={preview ?? undefined}
        aria-label={gt`${{ count: view.unread }} new in the chat about ${{ title: props.title }}`}
        render={
          <button
            type="button"
            onClick={() => openTaskChat(chat, { key: props.taskKey, title: props.title })}
          />
        }
      >
        <MessageSquareIcon aria-hidden />
        {view.unread}
      </Badge>
    </span>
  );
}

/**
 * The task a task's chat is about, on top of it and kept current by the chat's stream: where it
 * stands, when it is due and its steps. It opens the task where the person keeps what a chat opens.
 */
export function KinChatTaskPin(
  props: Here & {
    readonly task: KinChatTaskRef;
    readonly names: Pick<KinWorkNames, "zone" | "readerZone">;
    readonly now: Date;
  },
) {
  const { task } = props;
  const gt = useGT();
  const open = useKinChatOpen(props);
  const view = kinTaskPinView(task, props.names, props.now);
  const place = kinRecordPlace({ kind: "task", key: task.key as KinRecordKey });
  const state = gt`${select(
    { state: view.state },
    {
      open: "Not started",
      doing: "In progress",
      waiting: "Waiting",
      done: "Done",
      other: "Dropped",
    },
  )}`;
  const due =
    view.due === null
      ? null
      : view.late
        ? gt`Late, due ${{ day: view.due }}`
        : gt`Due ${{ day: view.due }}`;
  const steps =
    view.steps === null
      ? null
      : gt`${{ done: view.steps.done }} of ${{ total: view.steps.total }} steps`;
  return (
    <div
      role="region"
      aria-label={gt`The task this chat is about`}
      className="flex min-w-0 border-b border-border px-4 py-1.5"
    >
      <Link
        to={place.to}
        params={{ environmentId: props.environmentId, orgId: props.orgId }}
        search={place.search}
        onClick={(event) => open({ kind: "task", key: task.key }, task.title, event)}
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-1.5 py-1 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
      >
        <KinWorkStateIcon state={task.state} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium text-foreground">{view.title}</span>
          <span className="truncate text-xs text-muted-foreground tabular-nums">
            {state}
            {due === null ? null : (
              <>
                {" · "}
                <span className={view.late ? "text-destructive-foreground" : undefined}>{due}</span>
              </>
            )}
            {steps === null ? null : ` · ${steps}`}
          </span>
        </span>
        <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </Link>
    </div>
  );
}
