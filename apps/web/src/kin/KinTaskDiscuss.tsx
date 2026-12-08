import { useAtomValue } from "@effect/atom-react";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import {
  kinTaskDiscussCard,
  kinTaskRowDiscussion,
} from "@t3tools/client-runtime/kin/kinTaskDiscuss";
import { kinWorkName, type KinWorkNames } from "@t3tools/client-runtime/kin/kinWork";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  KinOrgId,
  type EnvironmentId,
  type KinChatId,
  type KinMessageId,
  type KinPersonId,
  type KinRecordDetail,
  type KinRecordKey,
  type KinTaskDiscussion,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { part, plural, useGT } from "gt-react";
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
import { useAtomCommand } from "../state/use-atom-command";
import { KinAvatar } from "./KinAvatar";
import { kinClient } from "./kinClient";
import { KinPeoplePickerMenu } from "./KinPeoplePicker";
import { kinSideRoomNow, openKinSide } from "./kinSideStore";
import { kinTaskChatLive } from "./kinTaskChatLive";
import { useKinChatOpensIn } from "./useKinChatOpensIn";
import { useKinOpenAgentChat, useKinOpenChat } from "./useKinOpenChat";

type Here = { readonly environmentId: EnvironmentId; readonly orgId: string };

type TaskOf = { readonly key: KinRecordKey; readonly title: string };

/**
 * Opens a task's chat where the person keeps things they open: with the side panel, the task
 * stays beside its chat on a wide window; with the main view, the chat takes the place and its
 * pinned task brings the task back over it. A list makes it once for all its rows.
 */
export function useKinOpenTaskChat(here: Here) {
  const navigate = useNavigate();
  const main = useKinChatOpensIn(here) === "main";
  return (chatId: KinChatId, task: TaskOf, message?: KinMessageId) => {
    if (!main && kinSideRoomNow())
      openKinSide(here, { kind: "record", key: task.key, title: task.title });
    void navigate({
      to: "/kin/$environmentId/$orgId/$chatId",
      params: { environmentId: here.environmentId, orgId: here.orgId, chatId },
      search: message === undefined ? {} : { message },
    });
  };
}

/** "Priya", "Priya and Daniel", "Priya and 2 others": who else is in a task's chat. */
function useKinNamesLine() {
  const gt = useGT();
  return (names: ReadonlyArray<string>, withYou: boolean): string | null => {
    const [first, second] = names;
    if (first === undefined) return null;
    if (second === undefined) return withYou ? gt`You and ${{ first }}` : first;
    if (names.length === 2)
      return withYou ? gt`You, ${{ first }} and ${{ second }}` : gt`${{ first }} and ${{ second }}`;
    const count = names.length - 1;
    return withYou
      ? gt`${plural(
          { count },
          {
            one: part`You, ${{ first }} and ${{ count }} other`,
            other: part`You, ${{ first }} and ${{ count }} others`,
          },
        )}`
      : gt`${plural(
          { count },
          {
            one: part`${{ first }} and ${{ count }} other`,
            other: part`${{ first }} and ${{ count }} others`,
          },
        )}`;
  };
}

/** "Start a chat with Priya and Daniel": who a task's chat would hold besides the reader. */
function useKinStartLine() {
  const gt = useGT();
  return (names: ReadonlyArray<string>): string => {
    const [first, second] = names;
    if (first === undefined)
      return gt({ context: "row: start a task's chat, before anyone is named" })`Start a chat`;
    if (second === undefined) return gt`Start a chat with ${{ first }}`;
    if (names.length === 2) return gt`Start a chat with ${{ first }} and ${{ second }}`;
    const count = names.length - 1;
    return gt`${plural(
      { count },
      {
        one: part`Start a chat with ${{ first }} and ${{ count }} other`,
        other: part`Start a chat with ${{ first }} and ${{ count }} others`,
      },
    )}`;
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
  const namesLine = useKinNamesLine();
  const startLine = useKinStartLine();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const live = useAtomValue(kinTaskChatLive(environmentId, item.discussion?.chatId ?? null));
  const you = gt`You`;
  const card = kinTaskDiscussCard({
    discussion: item.discussion,
    state: item.state,
    me: names.me,
    canDiscuss,
    now: props.now,
    live,
    nameOf: (who) => (who._tag === "system" ? "Avalon Flow" : kinWorkName(who, names, you)),
  });
  if (card === null) return null;
  const task = { key: item.key, title: item.title };
  const failed = gt`The chat didn't open.`;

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
        <p className="text-sm text-muted-foreground">
          {gt`Only you are on this task. Pick who to talk it over with.`}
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
                  searchLabel={gt`Search people`}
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

  const { last } = card;
  const members = card.chatId === null ? null : namesLine(card.others, card.kind === "chat");
  const footnote =
    card.note === "dropped"
      ? gt`This task was dropped, so its chat is read only.`
      : card.note === "join"
        ? gt`You're not in this chat yet. Opening it adds you.`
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
          <span className="text-sm text-muted-foreground">{startLine(card.others)}</span>
        ) : last === null ? (
          <span className="text-sm text-muted-foreground">{gt`No messages yet.`}</span>
        ) : (
          <span className="flex min-w-0 gap-2.5">
            <span className="pt-0.5">
              {last.avatar === null ? (
                <MessageSquareIcon aria-hidden className="size-4 text-muted-foreground" />
              ) : (
                <KinAvatar avatar={last.avatar} size="xs" />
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
export function KinTaskRowChat(props: {
  readonly environmentId: EnvironmentId;
  readonly task: TaskOf;
  readonly discussion: KinTaskDiscussion;
  readonly onOpen: (chatId: KinChatId, task: TaskOf) => void;
}) {
  const gt = useGT();
  const live = useAtomValue(kinTaskChatLive(props.environmentId, props.discussion.chatId));
  const talk = kinTaskRowDiscussion(props.discussion, live?.unread, live);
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
