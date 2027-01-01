import {
  AVALON_ENGINE_NOTES_COPY,
  avalonNoteBodyRuns,
  avalonNoteMentionNames,
  avalonNoteMentionTargets,
} from "@t3tools/client-runtime/avalon/engine/notes";
import { type AvalonAskAgent } from "@t3tools/client-runtime/avalon/avalonAskRecord";
import {
  avalonApplyMention,
  avalonMentionQuery,
  avalonMentionSharedText,
  type AvalonMentionTarget,
} from "@t3tools/client-runtime/avalon/avalonGroups";
import { avalonMentionUnclear } from "@t3tools/client-runtime/avalon/avalonMentions";
import type { AvalonEngineCard, AvalonEngineRow } from "@t3tools/contracts/avalonEngine";
import {
  AVALON_ENGINE_NOTE_BODY_MAX,
  type AvalonEngineRecordNote,
} from "@t3tools/contracts/avalonEngineNotes";
import { useGT, useMessages } from "gt-react";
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
import { Textarea } from "../../components/ui/textarea";
import { cn } from "../../lib/utils";
import { AvalonAvatar } from "../AvalonAvatar";
import {
  AvalonAttachButton,
  AvalonComposerAttachmentStrip,
  useAvalonComposerAttachments,
} from "../AvalonComposerAttachments";
import { AvalonMentionUnclear } from "../AvalonComposerNotice";
import { avalonKeepFocus } from "../avalonFocus";
import { useAvalonFormDiscard } from "../AvalonFormDiscard";
import { AvalonMessageAttachments } from "../AvalonMessageAttachments";
import { useAvalonOpenChat } from "../useAvalonOpenChat";
import type { AvalonRecordStream } from "@t3tools/client-runtime/avalon/engine/stream";
import type { EngineHost } from "./engineHost";

/** Send is off while a comment goes. */
const keepWritingFocus = avalonKeepFocus((form) => form.querySelector("textarea"));

/** The box a comment is written in, with `@mentions` and attached files. */
export function EngineNoteBox(props: {
  readonly host: EngineHost;
  readonly draftKey: string;
  readonly space: AvalonEngineCard;
  readonly notes: AvalonRecordStream["notes"];
}) {
  const { host, notes, draftKey, space } = props;
  const gt = useGT();
  const m = useMessages();

  const attachments = useAvalonComposerAttachments({
    environmentId: host.target.environmentId,
    draftKey,
  });

  const [body, setBody] = useState("");
  const [caret, setCaret] = useState(0);
  const [dismissedMention, setDismissedMention] = useState<string | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [attachmentProblem, setAttachmentProblem] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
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
    if (!canSend || !notes.ownsDraft()) return;
    setAttachmentProblem(null);
    setUploading(true);
    const settled = await attachments.settle();
    setUploading(false);
    if (settled._tag === "blocked") {
      setAttachmentProblem(settled.reason);
      return;
    }
    const saved = await notes.add(body, settled.attachments);
    if (saved !== null && notes.ownsDraft()) {
      setBody("");
      setCaret(0);
      setDismissedMention(null);
      attachments.clear(settled.taken);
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

  const errorLine = attachmentProblem ?? attachments.refusal ?? notes.problem;

  return (
    <div className="flex flex-col gap-3">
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
                    "group/note",
                    dragOver && "rounded-[inherit] bg-accent/45 ring-1 ring-inset ring-primary/70",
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
                  <div className="px-3 py-2.5">
                    <Textarea
                      unstyled
                      ref={textareaRef}
                      rows={1}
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
                  <div
                    className={cn(
                      "flex items-center justify-between gap-2 px-3 py-2",
                      !hasContent && !busy && "hidden group-focus-within/note:flex",
                    )}
                  >
                    <div className="flex items-center gap-1">
                      {attachments.canAttach ? (
                        <AvalonAttachButton
                          addComposerAttachments={async (files) => !busy && attachments.add(files)}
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
  );
}

/** One comment, with the way to take it away for who may. */
export function EngineNoteRow(props: {
  readonly note: AvalonEngineRecordNote;
  readonly environmentId: EngineHost["target"]["environmentId"];
  readonly orgId: EngineHost["target"]["orgId"];
  readonly previewKey: string;
  readonly when: string;
  readonly canRemove: boolean;
  readonly onRemove: () => void;
}) {
  const { note, when } = props;
  const m = useMessages();

  if (note.removed) {
    return (
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>{m(AVALON_ENGINE_NOTES_COPY.removed)}</span>
        <span className="shrink-0">{when}</span>
      </div>
    );
  }

  const runs = avalonNoteBodyRuns(note);

  return (
    <article className="flex gap-2.5">
      <div className="flex w-5 shrink-0 justify-center pt-0.5">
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

/** Starts a chat about the record with an agent. */
export function EngineTalkDialog(props: {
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

  const discard = useAvalonFormDiscard(
    props.open && message.trim() !== "",
    () => {
      setMessage("");
      props.onClose();
    },
    { saving: props.talking },
  );

  const start = async () => {
    if (selected === null || props.talking) return;
    const result = await props.onTalk(selected.agentId, message);
    if (result === null) return;
    setMessage("");
    props.onClose();
    openChat(props.host.target.environmentId, props.host.target.orgId, result.chatId);
  };

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => !open && (props.talking ? props.onClose() : discard.close())}
    >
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
          <Button type="button" variant="outline" disabled={props.talking} onClick={discard.close}>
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
