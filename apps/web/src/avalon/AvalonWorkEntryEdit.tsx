import { msg, useMessages } from "gt-react";
import { avalonWhenFormat } from "@t3tools/contracts";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_AMOUNT_SLIP,
  AVALON_LISTS,
  avalonAmountAsking,
  type AvalonAmountAsk,
} from "@t3tools/client-runtime/avalon/avalonLists";
import type { AvalonWorkFile } from "@t3tools/contracts";
import { ChevronDownIcon, FileIcon, ImageIcon, PencilIcon, XIcon } from "lucide-react";
import { useId, useState } from "react";

import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../components/ui/menu";
import { cn } from "../lib/utils";
import { AvalonWorkRowSkeletons } from "./AvalonWorkParts";
import { useAvalonWorkFiles } from "./useAvalonMoney";
import type { AvalonWorkTarget } from "./useAvalonWork";

/** One of an entry's details that is one of a few things: a category, a client, a choice, a person. */
export function AvalonEntryPick(props: {
  readonly label: string;
  readonly shown: string | null;
  readonly current: string | null;
  readonly choices: ReadonlyArray<{ readonly value: string; readonly label: string }>;
  readonly disabled: boolean;
  readonly onPick: (value: string | null) => void;
}) {
  const m = useMessages();
  const shown = props.shown ?? m(AVALON_LISTS.entry.none);
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="xs"
            variant="outline"
            className="max-w-full"
            disabled={props.disabled}
            aria-label={`${props.label}: ${shown}. Change`}
          />
        }
      >
        <span className={cn("truncate", props.shown === null && "text-muted-foreground")}>
          {shown}
        </span>
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuPopup align="start">
        {props.choices.map((choice) => (
          <MenuItem
            key={choice.value}
            disabled={choice.value === props.current}
            onClick={() => props.onPick(choice.value)}
          >
            {choice.label}
          </MenuItem>
        ))}
        {props.current === null ? null : (
          <>
            {props.choices.length === 0 ? null : <MenuSeparator />}
            <MenuItem onClick={() => props.onPick(null)}>{m(AVALON_LISTS.entry.none)}</MenuItem>
          </>
        )}
      </MenuPopup>
    </Menu>
  );
}

/**
 * A detail that is typed: shown as it reads until it is tapped, then a box with Save and Cancel
 * right where it was. `onSave` answers why it wasn't saved, or null once it was.
 */
export function AvalonEntryText(props: {
  readonly label: string;
  readonly shown: string | null;
  readonly draft: string;
  readonly placeholder?: string;
  readonly numeric?: boolean;
  /** The entry's headline amount reads large; everything else reads as a row. */
  readonly headline?: boolean;
  readonly disabled: boolean;
  readonly onSave: (text: string) => Promise<string | null>;
  /** An amount's question about a slip, shown as a line while the text is the one asked about. */
  readonly ask?: AvalonAmountAsk | null;
  /** Opens as the box, for a detail the person just asked to type. */
  readonly open?: boolean;
  readonly onCancel?: () => void;
}) {
  const m = useMessages();
  const [text, setText] = useState<string | null>(props.open === true ? props.draft : null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const id = useId();
  const ask = props.ask ?? null;
  const asking = text === null ? null : avalonAmountAsking(ask, text.trim());
  const failed = problem !== null && problem !== ask?.line ? problem : null;
  if (text === null)
    return (
      <button
        type="button"
        disabled={props.disabled}
        aria-label={`${props.label}: ${props.shown ?? m(AVALON_LISTS.entry.none)}. ${m(AVALON_LISTS.entry.edit)}`}
        onClick={() => {
          setProblem(null);
          setText(props.draft);
        }}
        className={cn(
          "group -mx-1.5 flex max-w-full items-center gap-2 rounded-md px-1.5 py-0.5 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset disabled:pointer-events-none",
          props.headline
            ? "text-2xl font-semibold tracking-tight text-foreground tabular-nums"
            : "text-sm text-foreground",
          props.shown === null && "text-muted-foreground",
        )}
      >
        <span className="min-w-0 whitespace-pre-wrap">
          {props.shown ?? (props.headline ? `Add ${props.label.toLowerCase()}` : "–")}
        </span>
        <PencilIcon
          aria-hidden
          className="size-3.5 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
        />
      </button>
    );
  return (
    <form
      className="flex w-full flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        setSaving(true);
        void props.onSave(text).then((failed) => {
          setSaving(false);
          setProblem(failed);
          if (failed === null) setText(null);
        });
      }}
    >
      <div className="flex items-center gap-2">
        <Input
          id={id}
          aria-label={props.label}
          autoFocus
          autoComplete="off"
          {...(props.numeric ? { inputMode: "decimal" as const } : {})}
          {...(props.placeholder === undefined ? {} : { placeholder: props.placeholder })}
          value={text}
          disabled={saving}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              setText(null);
              props.onCancel?.();
            }
          }}
        />
        <Button type="submit" size="sm" disabled={saving} aria-busy={saving}>
          {asking === null ? m(AVALON_LISTS.entry.save) : AVALON_AMOUNT_SLIP.save}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={saving}
          onClick={() => {
            setText(null);
            props.onCancel?.();
          }}
        >
          {m(msg("Cancel"))}
        </Button>
      </div>
      {asking === null ? null : (
        <p role="status" className="text-sm text-foreground">
          {asking.line}
        </p>
      )}
      {failed === null ? null : (
        <Alert variant="error">
          <AlertDescription>{failed}</AlertDescription>
        </Alert>
      )}
    </form>
  );
}

const sentFormat = avalonWhenFormat("date");

/** The files already in the owner's chats, newest first, to keep one on an entry. */
export function AvalonEntryFilePicker(
  props: AvalonWorkTarget & {
    readonly label: string;
    /** Already on the entry, so not offered again. */
    readonly held: ReadonlyArray<string>;
    readonly onPick: (file: AvalonWorkFile) => void;
    readonly onClose: () => void;
  },
) {
  const m = useMessages();
  const [text, setText] = useState("");
  const { state, retry } = useAvalonWorkFiles(props, text);
  const files =
    state._tag === "ready"
      ? state.files.filter((file) => !props.held.includes(file.attachmentId))
      : [];
  // Inside the entry's own sheet rather than a dialog over it: nothing stacks on a sheet.
  return (
    <section
      aria-label={AVALON_LISTS.entry.filesTitle}
      className="flex w-full flex-col gap-3 rounded-lg border border-border p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-foreground">{AVALON_LISTS.entry.filesTitle}</h3>
        <Button size="icon-xs" variant="ghost" aria-label={m(msg("Close"))} onClick={props.onClose}>
          <XIcon />
        </Button>
      </div>
      <div className="flex flex-col gap-3">
        <Input
          type="search"
          autoFocus
          aria-label={AVALON_LISTS.entry.filesSearch}
          placeholder={AVALON_LISTS.entry.filesSearch}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        {state._tag === "loading" ? (
          <div role="status" aria-label="Loading files">
            <AvalonWorkRowSkeletons />
          </div>
        ) : state._tag === "failed" ? (
          <div className="flex flex-col items-start gap-3">
            <Alert variant="error">
              <AlertDescription>{AVALON_LISTS.entry.filesFailed}</AlertDescription>
            </Alert>
            <Button size="sm" variant="outline" onClick={retry}>
              {m(AVALON_RETRY)}
            </Button>
          </div>
        ) : files.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">
            {text.trim() === "" ? AVALON_LISTS.entry.filesNone : AVALON_LISTS.entry.filesNoMatch}
          </p>
        ) : (
          <ul aria-label={props.label} className="-mx-2 flex max-h-80 flex-col overflow-y-auto">
            {files.map((file) => {
              const Icon = file.mimeType.startsWith("image/") ? ImageIcon : FileIcon;
              return (
                <li key={file.attachmentId}>
                  <button
                    type="button"
                    onClick={() => props.onPick(file)}
                    className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
                  >
                    <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate text-sm text-foreground">
                      {file.name}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {sentFormat.format(new Date(file.sentAt))}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
