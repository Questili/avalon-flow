import { useAtomValue } from "@effect/atom-react";
import type {
  AvalonMessage,
  AvalonMessageId,
  AvalonMessageRef,
  AvalonPresence,
} from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useRef, useState } from "react";
import { mSource } from "gt-i18n";

import { avalonPlainText, type AvalonFeedRow } from "../avalonChatFeed.ts";
import {
  avalonApplyMention,
  avalonMentionQuery,
  type AvalonMentionTarget,
} from "../avalonGroups.ts";
import {
  avalonComposerAction,
  avalonComposerStopTargets,
  type AvalonStopState,
} from "../avalonLive.ts";
import {
  AVALON_COMPOSER_COPY,
  AVALON_MESSAGE_MAX_LENGTH,
  type AvalonOutbox,
} from "../avalonOutbox.ts";
import { avalonPendingRefAtom, type AvalonPendingRef } from "../avalonPendingRef.ts";
import {
  AVALON_WAITING_COPY,
  AVALON_WAITING_DEFAULT,
  AVALON_WAITING_EDIT_CONFLICT,
  avalonRestorePlan,
  avalonWaitingQueue,
  avalonWaitingRefusal,
  type AvalonSendChoice,
  type AvalonWaitingItem,
  type AvalonWaitingQueueRow,
} from "../avalonWaiting.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";
import { useAvalonSendHoldNow } from "./avalonSendHold.ts";
import type { AvalonWaitingControls } from "./avalonWaitingHooks.ts";

/** The message a reply answers, as the composer's context line shows it. */
export interface AvalonReplyTarget {
  readonly messageId: AvalonMessageId;
  readonly author: string;
  /** Its first words, plain. */
  readonly line: string;
}

const REPLY_LINE_MAX = 80;
const lengthFormat = new Intl.NumberFormat();

/** A message as the reply line quotes it: who wrote it and its first words. */
export function avalonReplyTarget(
  message: Pick<AvalonMessage, "messageId" | "body">,
  author: string,
): AvalonReplyTarget {
  const plain = avalonPlainText(message.body).replace(/\s+/gu, " ").trim();
  return {
    messageId: message.messageId,
    author,
    line:
      plain.length <= REPLY_LINE_MAX ? plain : `${plain.slice(0, REPLY_LINE_MAX - 1).trimEnd()}…`,
  };
}

/** A person's words an agent passed on, quoted as their "Sent by" card shows them. */
export const avalonRelayReplyTarget = (
  row: Extract<AvalonFeedRow, { readonly type: "relay" }>,
): AvalonReplyTarget =>
  avalonReplyTarget(
    { messageId: row.message.messageId, body: row.text ?? row.message.body },
    row.personLabel ?? row.agentLabel,
  );

/**
 * What sits over the box, inline: the message being answered, the doc section pointed at, and
 * the messages queued to go after the reply, first to go first. No modal: each has its own way out.
 */
export interface AvalonComposerContext {
  readonly replyTo: AvalonReplyTarget | null;
  readonly pendingRef: AvalonPendingRef | null;
  readonly queued: ReadonlyArray<AvalonWaitingQueueRow>;
  /** "2 waiting" or "2 held"; null with none. */
  readonly queuedCount: string | null;
  readonly empty: boolean;
}

function avalonComposerContext(input: {
  readonly replyTo: AvalonReplyTarget | null;
  readonly pendingRef: AvalonPendingRef | null;
  readonly waiting: Pick<AvalonWaitingControls, "rows" | "count"> | null;
}): AvalonComposerContext {
  const queued = input.waiting === null ? [] : avalonWaitingQueue(input.waiting.rows);
  return {
    replyTo: input.replyTo,
    pendingRef: input.pendingRef,
    queued,
    queuedCount: input.waiting?.count ?? null,
    empty: input.replyTo === null && input.pendingRef === null && queued.length === 0,
  };
}

/** The box's words as the app keeps them (web's draft store, the phone's draft atom). */
export interface AvalonComposerDraft {
  readonly text: string;
  /** The words now, read outside render, so a send never takes stale text. */
  readonly read: () => string;
  readonly write: (text: string) => void;
  /** Clears text and any draft attachments when replacing a conflicting draft. */
  readonly clear?: () => void;
}

/** What the box's attachments say, from the app's own uploader; null where none can be added. */
export interface AvalonComposerFiles {
  readonly count: number;
  /** Live attachment count read outside render, for async conflict checks. */
  readonly readCount?: () => number;
  readonly blockReason: string | null;
  readonly refusal: string | null;
}

export type AvalonComposerSendResult = "sent" | "waiting" | "kept" | "refused" | "blocked";

/**
 * One chat's composer, shared by web and phone: the words, what is attached over them (the
 * reply, a doc section, the queue), `@` suggestions, what blocks a send, and the two ways a send
 * goes while an agent works: Steer (now, the agent reads it while it works) or Queue (after its
 * reply, first in first out). Stop's targets are read whatever is typed, so Stop stays in sight.
 */
export function makeAvalonComposerHooks<R, ER>(
  app: AvalonHookApp<R, ER>,
  outbox: Pick<AvalonOutbox, "fullAtom">,
) {
  const { registry } = app;

  function useAvalonComposerState(input: {
    readonly environmentId: EnvironmentId;
    readonly draft: AvalonComposerDraft;
    readonly pendingRefKey: string;
    readonly mentionable: ReadonlyArray<AvalonMentionTarget>;
    readonly files: AvalonComposerFiles | null;
    /** While a direct chat's agent works: a message can queue behind its reply. */
    readonly waiting: AvalonWaitingControls | null;
    readonly stop: {
      readonly presence: ReadonlyArray<AvalonPresence>;
      readonly mayStop: (agentId: string, presence?: AvalonPresence) => boolean;
      readonly stops: ReadonlyMap<string, AvalonStopState>;
    } | null;
    /** When this person last sent here, from any send path; null before any. */
    readonly sentAt: number | null;
    /** Sends now; false when the outbox didn't keep it, and the words go back in the box. */
    readonly onSend: (message: {
      readonly body: string;
      readonly refs: ReadonlyArray<AvalonMessageRef>;
      readonly replyTo: AvalonMessageId | null;
    }) => Promise<boolean>;
  }) {
    const { draft, waiting } = input;
    const text = draft.text;
    const pendingAtom = avalonPendingRefAtom(input.pendingRefKey);
    const pendingRef = useAtomValue(pendingAtom);
    const full = useAtomValue(outbox.fullAtom(input.environmentId));
    const [replyTo, setReplyState] = useState<AvalonReplyTarget | null>(null);
    const replyRef = useRef<AvalonReplyTarget | null>(null);
    const [sending, setSending] = useState(false);
    // The draft + reply a queue or edit was refused for, and why: cleared when either changes.
    const [refused, setRefused] = useState<{
      readonly text: string;
      readonly replyId: AvalonMessageId | null;
      readonly why: string;
    } | null>(null);
    const setReplyTo = (next: AvalonReplyTarget | null) => {
      replyRef.current = next;
      setReplyState(next);
      setRefused(null);
    };
    const clearReplyToIf = (target: AvalonReplyTarget | null) => {
      if (replyRef.current === target) replyRef.current = null;
      setReplyState((current) => (current === target ? null : current));
      setRefused(null);
    };

    const length = text.trim().length;
    const tooLong = length > AVALON_MESSAGE_MAX_LENGTH;
    const fileCount = input.files?.count ?? 0;
    const hasContent = length > 0 || fileCount > 0;
    const blockReason = input.files?.blockReason ?? null;
    const canSend = hasContent && !tooLong && !full && blockReason === null && !sending;
    const hint = tooLong
      ? AVALON_COMPOSER_COPY.tooLong(
          lengthFormat.format(length),
          lengthFormat.format(AVALON_MESSAGE_MAX_LENGTH),
        )
      : full
        ? AVALON_COMPOSER_COPY.tooMany
        : blockReason;
    const notice =
      hint ??
      input.files?.refusal ??
      (refused !== null && refused.text === text && refused.replyId === (replyTo?.messageId ?? null)
        ? refused.why
        : null);

    // Stop sits beside Send while anything here can be stopped, typed words or not; the older
    // swap (Stop in Send's place with an empty box) is `action`, kept for screens not moved yet.
    const now = useAvalonSendHoldNow(input.sentAt);
    const stop = input.stop === null ? null : avalonComposerStopTargets(input.stop);
    const action =
      input.stop === null || sending
        ? ({ kind: "send" } as const)
        : avalonComposerAction({ ...input.stop, hasContent, sentAt: input.sentAt, now });

    // `@` suggestions: where the caret is, and the text they were last dismissed for.
    const [caret, setCaret] = useState(0);
    const [dismissed, setDismissed] = useState<string | null>(null);
    const mention = dismissed === text ? null : avalonMentionQuery(text, caret, input.mentionable);
    const mentionKey = mention === null ? "" : text.slice(mention.start, caret);
    const [moved, setMoved] = useState({ key: "", index: 0 });
    const activeMention =
      mention === null || moved.key !== mentionKey
        ? 0
        : Math.min(moved.index, mention.matches.length - 1);

    const send = async (
      choice: AvalonSendChoice = AVALON_WAITING_DEFAULT,
    ): Promise<AvalonComposerSendResult> => {
      const drafted = draft.read();
      const body = drafted.trim();
      const reply = replyRef.current;
      if (body.length > AVALON_MESSAGE_MAX_LENGTH) return "blocked";
      if (choice === "wait" && waiting !== null && waiting.offered) {
        const onlyText = avalonWaitingRefusal(fileCount, registry.get(pendingAtom) !== null);
        if (onlyText !== null) {
          setRefused({ text: drafted, replyId: reply?.messageId ?? null, why: onlyText });
          return "refused";
        }
        if (body.length === 0) return "blocked";
        setSending(true);
        const added = await waiting.add(body, reply).finally(() => setSending(false));
        if (added === "notSaved") {
          setRefused({
            text: drafted,
            replyId: reply?.messageId ?? null,
            why: AVALON_WAITING_COPY.notKept,
          });
          return "refused";
        }
        if (added === "added") {
          // Only once it is kept; anything typed or a newer reply selected meanwhile stays.
          const typed = draft.read();
          draft.write(typed.startsWith(drafted) ? typed.slice(drafted.length) : typed);
          clearReplyToIf(reply);
          return "waiting";
        }
      }
      if (body.length === 0 && fileCount === 0) return "blocked";
      setSending(true);
      const held = registry.get(pendingAtom);
      // The words leave the box as their Sending bubble appears; anything typed meanwhile stays.
      const typed = draft.read();
      const took = typed.startsWith(drafted);
      if (took) draft.write(typed.slice(drafted.length));
      const kept = await input
        .onSend({
          body,
          refs: held === null ? [] : [held.ref],
          replyTo: reply?.messageId ?? null,
        })
        .catch(() => false);
      setSending(false);
      if (!kept) {
        if (took) draft.write(drafted + draft.read());
        return "kept";
      }
      if (registry.get(pendingAtom) === held) registry.set(pendingAtom, null);
      clearReplyToIf(reply);
      return "sent";
    };

    const currentDraftState = () => ({
      text: draft.read(),
      attachmentCount: input.files?.readCount ? input.files.readCount() : fileCount,
      replyTo: replyRef.current?.messageId ?? null,
      pendingRef: registry.get(pendingAtom)?.ref ?? null,
    });

    const editPlan = (id: string): "replace" | "merge" | "conflict" | "missing" => {
      const row = waiting?.rows.find((one) => one.id === id);
      if (row === undefined || row.elsewhere) return "missing";
      if (row.replyTo !== undefined && row.replyQuote === undefined) return "missing";
      return avalonRestorePlan(currentDraftState(), {
        replyTo: row.replyTo ?? null,
        pendingRef: null,
      });
    };

    const editWithOutcome = async (
      id: string,
      options?: { readonly replace?: boolean },
    ): Promise<"edited" | "conflict" | "missing"> => {
      if (waiting === null) return "missing";
      const initialPlan = editPlan(id);
      if (initialPlan === "missing") return "missing";
      if (initialPlan === "conflict" && options?.replace !== true) {
        setRefused({
          text: draft.read(),
          replyId: replyRef.current?.messageId ?? null,
          why: mSource(AVALON_WAITING_EDIT_CONFLICT),
        });
        return "conflict";
      }
      let appliedInAccept = false;
      let conflicted = false;
      const applyTaken = (
        item: AvalonWaitingItem,
        live: ReturnType<typeof currentDraftState>,
        finalPlan: "replace" | "merge",
      ) => {
        if (finalPlan === "merge") {
          draft.write(live.text === "" ? item.body : `${item.body}\n\n${live.text}`);
          setRefused(null);
          return;
        }
        const target: AvalonReplyTarget | null =
          item.replyTo !== undefined && item.replyQuote !== undefined
            ? {
                messageId: item.replyTo,
                author: item.replyQuote.author,
                line: item.replyQuote.line,
              }
            : null;
        draft.clear?.();
        registry.set(pendingAtom, null);
        setReplyTo(target);
        draft.write(item.body);
      };
      const canAccept = (item: AvalonWaitingItem): boolean => {
        const live = currentDraftState();
        const finalPlan = avalonRestorePlan(live, {
          replyTo: item.replyTo ?? null,
          pendingRef: null,
        });
        if (finalPlan === "conflict" && options?.replace !== true) {
          conflicted = true;
          return false;
        }
        // Commit synchronously inside accept so no await sits between check, draft write, and queue removal.
        applyTaken(item, live, finalPlan === "conflict" ? "replace" : finalPlan);
        appliedInAccept = true;
        return true;
      };
      const taken: AvalonWaitingItem | null =
        waiting.takeItem !== undefined
          ? await waiting.takeItem(id, canAccept)
          : await waiting.take(id).then((body): AvalonWaitingItem | null =>
              body === null
                ? null
                : {
                    id,
                    body,
                    createdAt: "",
                    session: "",
                    held: null,
                    error: null,
                  },
            );
      if (taken === null) {
        if (conflicted) {
          setRefused({
            text: draft.read(),
            replyId: replyRef.current?.messageId ?? null,
            why: mSource(AVALON_WAITING_EDIT_CONFLICT),
          });
          return "conflict";
        }
        return "missing";
      }
      if (appliedInAccept) return "edited";
      const live = currentDraftState();
      const finalPlan = avalonRestorePlan(live, {
        replyTo: taken.replyTo ?? null,
        pendingRef: null,
      });
      if (finalPlan === "conflict" && options?.replace !== true) {
        // Fallback only when a custom waiting implementation omitted or ignored accept: keep text safely.
        const merged = live.text === "" ? taken.body : `${taken.body}\n\n${live.text}`;
        draft.write(merged);
        setRefused({
          text: merged,
          replyId: replyRef.current?.messageId ?? null,
          why: mSource(AVALON_WAITING_EDIT_CONFLICT),
        });
        return "conflict";
      }
      applyTaken(taken, live, finalPlan === "conflict" ? "replace" : finalPlan);
      return "edited";
    };

    return {
      text,
      setText: (next: string, cursor?: number) => {
        draft.write(next);
        if (cursor !== undefined) setCaret(cursor);
      },
      length,
      tooLong,
      full,
      hasContent,
      canSend,
      sending,
      hint,
      notice,
      context: avalonComposerContext({ replyTo, pendingRef, waiting }),
      replyTo,
      /** Live reply target read outside render, so async handlers never check stale state. */
      readReplyTo: () => replyRef.current,
      setReplyTo,
      clearReplyTo: () => setReplyTo(null),
      /** Clears only the reply target that a send or queue accepted, leaving any newer selection. */
      clearReplyToIf,
      setPendingRef: (next: AvalonPendingRef | null) => {
        registry.set(pendingAtom, next);
        setRefused(null);
      },
      clearPendingRef: () => {
        registry.set(pendingAtom, null);
        setRefused(null);
      },
      /** Always-visible Stop: what it can end now, or null when nothing here can be stopped. */
      stop,
      action,
      /** Queue sends after the reply; Steer (`now`) sends while the agent works. */
      canQueue: waiting !== null && waiting.offered,
      send,
      queue: {
        sendNow: (id: string) => waiting?.sendNow(id) ?? Promise.resolve(),
        remove: (id: string) => waiting?.remove(id) ?? Promise.resolve(),
        /** Checks whether editing a queued message can merge, replace, or conflicts with the draft. */
        editPlan,
        /** Same as `edit`, distinguishing pre-take or mid-take conflicts from missing items. */
        editWithOutcome,
        /** Puts the message back in the box to change and send again without clobbering context. */
        edit: async (id: string, options?: { readonly replace?: boolean }) =>
          (await editWithOutcome(id, options)) === "edited",
        sendAll: () => waiting?.sendAll() ?? Promise.resolve(),
      },
      mention: {
        query: mention,
        active: activeMention,
        setCaret,
        dismiss: () => setDismissed(text),
        move: (by: 1 | -1) => {
          if (mention === null) return;
          const count = mention.matches.length;
          setMoved({ key: mentionKey, index: (activeMention + by + count) % count });
        },
        /** Puts the name in; returns where the caret goes, for the app to place it. */
        pick: (target: AvalonMentionTarget) => {
          if (mention === null) return null;
          const next = avalonApplyMention(text, mention.start, caret, target.insert);
          draft.write(next.text);
          setCaret(next.cursor);
          return next.cursor;
        },
      },
    };
  }

  return { useAvalonComposerState };
}
