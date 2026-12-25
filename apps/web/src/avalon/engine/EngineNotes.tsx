import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_ENGINE_NOTES_COPY,
  avalonNoteBodyRuns,
  avalonNoteMentionNames,
  avalonNoteMentionTargets,
  avalonRecordNoteDraftKey,
  makeAvalonEngineNotesHooks,
} from "@t3tools/client-runtime/avalon/engine/notes";
import {
  avalonAskAgents,
  type AvalonAskAgent,
} from "@t3tools/client-runtime/avalon/avalonAskRecord";
import {
  avalonApplyMention,
  avalonMentionQuery,
  avalonMentionSharedText,
  type AvalonMentionTarget,
} from "@t3tools/client-runtime/avalon/avalonGroups";
import { avalonMentionUnclear } from "@t3tools/client-runtime/avalon/avalonMentions";
import {
  formatAvalonWhen,
  AVALON_ENGINE_NOTE_BODY_MAX,
  type AvalonEngineCard,
  type AvalonEngineRecordNote,
  type AvalonEngineRow,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useGT, useLocale, useMessages } from "gt-react";
import { MessageSquareIcon, SendHorizontalIcon, Trash2Icon } from "lucide-react";
import {
  useId,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import { flushSync } from "react-dom";

import { ExpandedImageDialogHost } from "../../components/chat/ExpandedImageDialog";
import {
  ComposerSurface,
  composerMainSurfaceClassName,
} from "../../components/chat/ComposerSurface";
import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Skeleton } from "../../components/ui/skeleton";
import { Textarea } from "../../components/ui/textarea";
import { cn } from "../../lib/utils";
import { AvalonAvatar } from "../AvalonAvatar";
import { avalonClient } from "../avalonClient";
import {
  AvalonAttachButton,
  AvalonComposerAttachmentStrip,
  avalonPreviewKey,
  useAvalonComposerAttachments,
} from "../AvalonComposerAttachments";
import { AvalonMentionUnclear } from "../AvalonComposerNotice";
import { AvalonConfirm } from "../AvalonConfirm";
import { avalonKeepFocus } from "../avalonFocus";
import { avalonHookApp } from "../avalonHookApp";
import { AvalonMessageAttachments } from "../AvalonMessageAttachments";
import { AvalonLoadFailed } from "../AvalonWorkParts";
import { SpaceHeading, SpaceSurface } from "../space/surfaces";
import { useAvalonOpenChat } from "../useAvalonOpenChat";
import type { EngineHost } from "./engineHost";

const { useAvalonEngineNotes } = makeAvalonEngineNotesHooks(avalonHookApp);

/** Send is off while a comment goes. */
const keepWritingFocus = avalonKeepFocus((form) => form.querySelector("textarea"));

/** Comments with `@mentions`, attached files, and "Talk it through" on any Space record. */
export function EngineNotes(props: {
  readonly host: EngineHost;
  readonly record: AvalonEngineRow;
  readonly space: AvalonEngineCard;
}) {
  const { host, record, space } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const notes = useAvalonEngineNotes(host.target, record.id);
  const leadsResult = useAtomValue(
    avalonClient.leads({
      environmentId: host.target.environmentId,
      input: { orgId: host.target.orgId },
    }),
  );
  const agents = avalonAskAgents(Option.getOrNull(AsyncResult.value(leadsResult)));

  const draftKey = avalonRecordNoteDraftKey(host.target.orgId, record.id);
  const previewKey = avalonPreviewKey(draftKey);
  const attachments = useAvalonComposerAttachments({
    environmentId: host.target.environmentId,
    draftKey,
  });

  const [body, setBody] = useState("");
  const [caret, setCaret] = useState(0);
  const [dismissedMention, setDismissedMention] = useState<string | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [removingNote, setRemovingNote] = useState<AvalonEngineRecordNote | null>(null);
  const [talkOpen, setTalkOpen] = useState(false);
  const [attachmentProblem, setAttachmentProblem] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const mentionListId = useId();

  const targets = avalonNoteMentionTargets(notes.mentionable, host.me || null);
  const mention = dismissedMention === body ? null : avalonMentionQuery(body, caret, targets);
  const unclear =
    mention === null
      ? avalonMentionUnclear(body, avalonNoteMentionNames(notes.mentionable), host.me || null, m)
      : null;
  const activeMention =
    mention === null || mention.matches.length === 0
      ? 0
      : Math.min(mentionIndex, mention.matches.length - 1);

  const pickMention = (target: AvalonMentionTarget) => {
    if (mention === null) return;
    const next = avalonApplyMention(body, mention.start, caret, target.insert);
    // Written before the caret moves: a letter typed in between would land in the wrong place.
    flushSync(() => {
      setBody(next.text);
      setCaret(next.cursor);
      setDismissedMention(null);
      setMentionIndex(0);
    });
    textareaRef.current?.focus();
    textareaRef.current?.setSelectionRange(next.cursor, next.cursor);
  };

  const canCompose = host.online && notes.canPost && !space.paused;
  const hasContent = body.trim() !== "" || attachments.count > 0;
  /** What is added now would be cleared with the comment on its way. */
  const busy = notes.posting || uploading;
  const canSend = canCompose && !busy && hasContent && attachments.blockReason === null;

  const submit = async () => {
    if (!canSend) return;
    setAttachmentProblem(null);
    setUploading(true);
    const settled = await attachments.settle();
    setUploading(false);
    if (settled._tag === "blocked") {
      setAttachmentProblem(settled.reason);
      return;
    }
    const saved = await notes.add(body, settled.attachments);
    if (saved !== null) {
      setBody("");
      setCaret(0);
      setDismissedMention(null);
      attachments.clear();
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mention !== null && mention.matches.length > 0) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setMentionIndex((index) => (index + 1) % mention.matches.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setMentionIndex((index) => (index - 1 + mention.matches.length) % mention.matches.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        const picked = mention.matches[activeMention];
        if (picked !== undefined) {
          event.preventDefault();
          pickMention(picked);
          return;
        }
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setDismissedMention(body);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submit();
    }
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (!attachments.canAttach) return;
    const files = [...event.clipboardData.files];
    if (files.length === 0) return;
    event.preventDefault();
    if (!busy) void attachments.add(files);
  };

  const onDragOver = (event: DragEvent<HTMLFormElement>) => {
    if (!attachments.canAttach || !event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    setDragOver(true);
  };

  const onDrop = (event: DragEvent<HTMLFormElement>) => {
    setDragOver(false);
    if (!attachments.canAttach) return;
    const files = [...event.dataTransfer.files];
    if (files.length === 0) return;
    event.preventDefault();
    if (!busy) void attachments.add(files);
  };

  const canTalk = notes.canTalk && agents.length > 0 && host.online;
  const errorLine = attachmentProblem ?? attachments.refusal ?? notes.problem;

  return (
    <section aria-label={m(AVALON_ENGINE_NOTES_COPY.heading)} className="flex flex-col gap-3">
      <SpaceHeading
        title={m(AVALON_ENGINE_NOTES_COPY.heading)}
        count={notes.count > 0 ? notes.count : undefined}
        aside={
          canTalk ? (
            <Button size="sm" variant="outline" onClick={() => setTalkOpen(true)}>
              <MessageSquareIcon />
              {m(AVALON_ENGINE_NOTES_COPY.talk)}
            </Button>
          ) : null
        }
      />

      {notes.state._tag === "loading" ? (
        <div className="flex flex-col gap-2" aria-busy>
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-4/5" />
        </div>
      ) : notes.state._tag === "failed" ? (
        <AvalonLoadFailed
          what={m(AVALON_ENGINE_NOTES_COPY.loadFailed)}
          cause={notes.state.cause}
          onRetry={notes.refresh}
        />
      ) : notes.state._tag === "gone" || notes.state._tag === "refused" ? null : (
        <div className="flex flex-col gap-3">
          {notes.hasEarlier ? (
            <div>
              <Button
                size="sm"
                variant="outline"
                disabled={notes.loadingEarlier}
                aria-busy={notes.loadingEarlier}
                onClick={() => void notes.loadEarlier()}
              >
                {m(AVALON_ENGINE_NOTES_COPY.loadEarlier)}
              </Button>
            </div>
          ) : null}

          {notes.notes.length === 0 ? null : (
            <SpaceSurface
              ref={listRef}
              tabIndex={-1}
              className="divide-y divide-border/70 outline-none"
            >
              {notes.notes.map((note) => (
                <NoteRow
                  key={note.noteId}
                  note={note}
                  environmentId={host.target.environmentId}
                  orgId={host.target.orgId}
                  previewKey={previewKey}
                  locale={locale}
                  canRemove={
                    note.canRemove &&
                    notes.canRemove &&
                    host.online &&
                    !space.paused &&
                    notes.removingId === null
                  }
                  onRemove={() => setRemovingNote(note)}
                />
              ))}
            </SpaceSurface>
          )}

          {errorLine === null ? null : (
            <Alert variant="error">
              <AlertDescription>{errorLine}</AlertDescription>
            </Alert>
          )}

          {space.paused ? (
            <p className="text-xs text-muted-foreground">{m(AVALON_ENGINE_NOTES_COPY.paused)}</p>
          ) : !host.online ? (
            <p className="text-xs text-muted-foreground">{m(AVALON_ENGINE_NOTES_COPY.offline)}</p>
          ) : notes.canPost ? (
            <div className="flex flex-col gap-1.5">
              {mention === null || mention.matches.length === 0 ? null : (
                <div
                  id={mentionListId}
                  role="listbox"
                  aria-label={gt`People you can name`}
                  className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto px-1 py-0.5"
                >
                  {mention.matches.map((target, index) => (
                    <Button
                      key={target.key}
                      id={`${mentionListId}-${index}`}
                      role="option"
                      tabIndex={-1}
                      aria-selected={index === activeMention}
                      size="xs"
                      variant={index === activeMention ? "outline" : "ghost"}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => pickMention(target)}
                    >
                      <AvalonAvatar avatar={target.avatar} size="xs" />
                      {target.name}
                      {target.handle !== null ? (
                        <span className="text-muted-foreground">@{target.handle}</span>
                      ) : target.names > 1 ? (
                        <span className="text-muted-foreground">
                          {avalonMentionSharedText(target.names, m)}
                        </span>
                      ) : null}
                    </Button>
                  ))}
                </div>
              )}

              <AvalonMentionUnclear text={unclear} />
              <ComposerSurface.Shell>
                <ComposerSurface.Host>
                  <div
                    className={composerMainSurfaceClassName(
                      "ring-ring/64 dark:ring-ring/80 has-[textarea:focus-visible]:ring-[3px] has-[textarea:focus-visible]:ring-inset has-[textarea:focus-visible]:after:border-ring",
                    )}
                  >
                    <form
                      ref={keepWritingFocus}
                      className={cn(
                        dragOver &&
                          "rounded-[inherit] bg-accent/45 ring-1 ring-inset ring-primary/70",
                      )}
                      onSubmit={(event) => {
                        event.preventDefault();
                        void submit();
                      }}
                      onDragOver={onDragOver}
                      onDragLeave={() => setDragOver(false)}
                      onDrop={onDrop}
                    >
                      <AvalonComposerAttachmentStrip
                        environmentId={host.target.environmentId}
                        draftKey={draftKey}
                        state={attachments}
                      />
                      <div className="px-3 pt-2.5">
                        <Textarea
                          unstyled
                          ref={textareaRef}
                          rows={2}
                          maxLength={AVALON_ENGINE_NOTE_BODY_MAX}
                          value={body}
                          // Turned off, it would lose the keyboard.
                          readOnly={busy}
                          aria-label={m(AVALON_ENGINE_NOTES_COPY.placeholder)}
                          {...(mention === null || mention.matches.length === 0
                            ? {}
                            : {
                                "aria-controls": mentionListId,
                                "aria-activedescendant": `${mentionListId}-${activeMention}`,
                                "aria-autocomplete": "list" as const,
                              })}
                          placeholder={
                            targets.length > 0
                              ? m(AVALON_ENGINE_NOTES_COPY.placeholderMentions)
                              : m(AVALON_ENGINE_NOTES_COPY.placeholder)
                          }
                          onChange={(event) => {
                            setBody(event.target.value);
                            setCaret(event.target.selectionStart ?? event.target.value.length);
                            setDismissedMention(null);
                            setMentionIndex(0);
                          }}
                          onClick={(event) =>
                            setCaret(event.currentTarget.selectionStart ?? body.length)
                          }
                          onKeyUp={(event) =>
                            setCaret(event.currentTarget.selectionStart ?? body.length)
                          }
                          onKeyDown={onKeyDown}
                          onPaste={onPaste}
                        />
                      </div>
                      <div className="flex items-center justify-between gap-2 px-3 py-2">
                        <div className="flex items-center gap-1">
                          {attachments.canAttach ? (
                            <AvalonAttachButton
                              addComposerAttachments={async (files) =>
                                !busy && attachments.add(files)
                              }
                              focusComposer={() => textareaRef.current?.focus()}
                            />
                          ) : null}
                        </div>
                        <Button
                          type="submit"
                          size="sm"
                          disabled={!canSend}
                          aria-busy={busy}
                          // A tap keeps the box focused: on a phone the bottom bar would come back
                          // mid-tap and move this button out from under the finger.
                          onPointerDown={(event) => event.preventDefault()}
                        >
                          <SendHorizontalIcon />
                          {busy
                            ? m(AVALON_ENGINE_NOTES_COPY.sending)
                            : m(AVALON_ENGINE_NOTES_COPY.send)}
                        </Button>
                      </div>
                    </form>
                  </div>
                </ComposerSurface.Host>
              </ComposerSurface.Shell>
            </div>
          ) : null}
        </div>
      )}

      <ExpandedImageDialogHost threadKey={previewKey} />

      <AvalonConfirm
        ask={
          removingNote === null
            ? null
            : {
                title: m(AVALON_ENGINE_NOTES_COPY.removeTitle),
                detail: m(AVALON_ENGINE_NOTES_COPY.removeDetail),
                action: m(AVALON_ENGINE_NOTES_COPY.remove),
                destructive: true,
              }
        }
        notReady={notes.removingId !== null}
        after={listRef}
        onClose={() => setRemovingNote(null)}
        onConfirm={() => {
          if (removingNote === null) return;
          void notes.remove(removingNote.noteId);
        }}
      />

      {talkOpen ? (
        <TalkThroughDialog
          open={talkOpen}
          onClose={() => setTalkOpen(false)}
          host={host}
          record={record}
          space={space}
          agents={agents}
          talking={notes.talking}
          problem={notes.problem}
          onTalk={notes.talk}
        />
      ) : null}
    </section>
  );
}

function NoteRow(props: {
  readonly note: AvalonEngineRecordNote;
  readonly environmentId: EngineHost["target"]["environmentId"];
  readonly orgId: EngineHost["target"]["orgId"];
  readonly previewKey: string;
  readonly locale: string;
  readonly canRemove: boolean;
  readonly onRemove: () => void;
}) {
  const { note } = props;
  const m = useMessages();
  const when = formatAvalonWhen(note.createdAt, "dateTime", {
    locale: props.locale,
  });

  if (note.removed) {
    return (
      <div className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs text-muted-foreground">
        <span>{m(AVALON_ENGINE_NOTES_COPY.removed)}</span>
        <span className="shrink-0">{when}</span>
      </div>
    );
  }

  const runs = avalonNoteBodyRuns(note);

  return (
    <article className="flex gap-3 px-4 py-3">
      <div className="pt-0.5">
        <AvalonAvatar
          avatar={{
            kind: note.author.kind,
            seed: `${note.author.kind}:${note.author.id}`,
            name: note.author.name,
          }}
          size="xs"
        />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-baseline gap-2">
            <span className="truncate text-sm font-medium text-foreground">{note.author.name}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{when}</span>
          </div>
          {props.canRemove ? (
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={m(AVALON_ENGINE_NOTES_COPY.remove)}
              onClick={props.onRemove}
            >
              <Trash2Icon />
            </Button>
          ) : null}
        </div>
        {note.body === "" ? null : (
          <p className="max-w-prose whitespace-pre-wrap wrap-anywhere text-sm leading-relaxed text-foreground">
            {runs.map((run) =>
              run.mention ? (
                <span key={run.offset} className="font-medium text-primary">
                  {run.text}
                </span>
              ) : (
                <span key={run.offset}>{run.text}</span>
              ),
            )}
          </p>
        )}
        {note.files.length === 0 ? null : (
          <AvalonMessageAttachments
            environmentId={props.environmentId}
            orgId={props.orgId}
            attachments={note.files}
            previewKey={props.previewKey}
          />
        )}
      </div>
    </article>
  );
}

function TalkThroughDialog(props: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly host: EngineHost;
  readonly record: AvalonEngineRow;
  readonly space: AvalonEngineCard;
  readonly agents: ReadonlyArray<AvalonAskAgent>;
  readonly talking: boolean;
  readonly problem: string | null;
  readonly onTalk: (
    agentId: AvalonAskAgent["agentId"],
    message?: string,
  ) => Promise<{ readonly chatId: Parameters<ReturnType<typeof useAvalonOpenChat>>[2] } | null>;
}) {
  const gt = useGT();
  const m = useMessages();
  const openChat = useAvalonOpenChat();
  const [picked, setPicked] = useState<AvalonAskAgent["agentId"] | null>(
    props.agents[0]?.agentId ?? null,
  );
  const [message, setMessage] = useState("");
  const selected =
    props.agents.find((agent) => agent.agentId === picked) ?? props.agents[0] ?? null;

  const start = async () => {
    if (selected === null || props.talking) return;
    const result = await props.onTalk(selected.agentId, message);
    if (result === null) return;
    props.onClose();
    openChat(props.host.target.environmentId, props.host.target.orgId, result.chatId);
  };

  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{m(AVALON_ENGINE_NOTES_COPY.talk)}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">
              {props.space.name} · {props.record.title}
            </p>
            <Textarea
              rows={3}
              autoFocus
              maxLength={AVALON_ENGINE_NOTE_BODY_MAX}
              disabled={props.talking}
              aria-label={m(AVALON_ENGINE_NOTES_COPY.talkPlaceholder)}
              placeholder={m(AVALON_ENGINE_NOTES_COPY.talkPlaceholder)}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
            />
            {props.agents.length > 1 ? (
              <div className="flex flex-col gap-2">
                <p className="text-sm text-foreground">{m(AVALON_ENGINE_NOTES_COPY.talkWho)}</p>
                <div className="flex flex-wrap gap-2">
                  {props.agents.map((agent) => (
                    <Button
                      key={agent.agentId}
                      type="button"
                      size="sm"
                      variant={selected?.agentId === agent.agentId ? "default" : "outline"}
                      disabled={props.talking}
                      aria-pressed={selected?.agentId === agent.agentId}
                      onClick={() => setPicked(agent.agentId)}
                    >
                      <span className="max-w-52 truncate">{agent.name}</span>
                    </Button>
                  ))}
                </div>
              </div>
            ) : null}
            {props.problem === null ? null : (
              <Alert variant="error">
                <AlertDescription>{props.problem}</AlertDescription>
              </Alert>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={props.talking} onClick={props.onClose}>
            {gt`Cancel`}
          </Button>
          <Button
            type="button"
            disabled={selected === null || props.talking}
            aria-busy={props.talking}
            onClick={() => void start()}
          >
            <MessageSquareIcon />
            {m(AVALON_ENGINE_NOTES_COPY.talkSend)}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
