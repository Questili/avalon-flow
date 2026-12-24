import { useAtomValue } from "@effect/atom-react";
import type { AvalonFold } from "@t3tools/client-runtime/avalon/avalonFold";
import { AvalonFoldText } from "./AvalonFold";
import {
  AVALON_ASK_FOR_COPY,
  AVALON_ASK_WORDS_COPY,
  type AvalonAskAddressee,
  type AvalonAskButtonView,
  type AvalonAskFilled,
  type AvalonAskInputView,
  type AvalonAskShowView,
  type AvalonAskViewer,
  avalonAskWordsTooLong,
} from "@t3tools/client-runtime/avalon/avalonAskBlocks";
import type { EnvironmentId, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import * as Option from "effect/Option";
import { FileTextIcon, PaperclipIcon } from "lucide-react";
import { Fragment, type ReactNode, useId, useRef, useState } from "react";

import { useAssetUrls } from "../assets/assetUrls";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Textarea } from "../components/ui/textarea";
import { startAttachmentUpload, useAttachmentUploadStore } from "../lib/attachmentUploadQueue";
import { randomUUID } from "../lib/utils";
import { avalonClient } from "./avalonClient";
import { useAvalonOwnerLevelKnown } from "./useAvalonOwnerLevel";

const AVALON_ASK_WEB_COPY = {
  ...AVALON_ASK_FOR_COPY,
  addFile: "Add a file",
  changeFile: "Change file",
  uploading: (name: string) => `Uploading ${name}…`,
  uploadFailed: (name: string) => `${name} didn't upload. Add it again.`,
} as const;

/**
 * Who looks at an ask card. Only owner level matters to the view model; a host's owner session is
 * always owner level, and a chat-only one reads it from the host (`useAvalonOwnerLevelKnown`).
 */
export function useAvalonAskViewer(
  environmentId: EnvironmentId,
  personId: AvalonPersonId | null,
): AvalonAskViewer {
  const ownerLevel = useAvalonOwnerLevelKnown(environmentId);
  return {
    personId,
    access: ownerLevel === undefined ? null : ownerLevel ? "owner" : "member",
  };
}

/** "For Rhea Kapoor" or "For owner or co-owner": whom the card asks, at its top. */
export function AvalonAskFor(props: {
  readonly addressedTo: AvalonAskAddressee;
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly viewerPersonId: AvalonPersonId | null;
}) {
  const { addressedTo } = props;
  const personId = addressedTo.kind === "person" ? (addressedTo.personIds[0] ?? null) : null;
  if (addressedTo.kind === "owner_level")
    return <p className="text-xs text-muted-foreground">{AVALON_ASK_WEB_COPY.forOwners}</p>;
  if (personId === null) return null;
  return (
    <AvalonAskForPerson
      personId={personId}
      environmentId={props.environmentId}
      orgId={props.orgId}
      viewerPersonId={props.viewerPersonId}
    />
  );
}

function AvalonAskForPerson(props: {
  readonly personId: AvalonPersonId;
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly viewerPersonId: AvalonPersonId | null;
}) {
  const people = useAtomValue(
    avalonClient.people({ environmentId: props.environmentId, input: { orgId: props.orgId } }),
  );
  const name = Option.getOrNull(AsyncResult.value(people))?.people.find(
    (person) => person.personId === props.personId,
  )?.displayName;
  const text =
    name !== undefined
      ? AVALON_ASK_WEB_COPY.forPerson(name)
      : props.personId === props.viewerPersonId
        ? AVALON_ASK_WEB_COPY.forYou
        : null;
  return text === null ? null : <p className="text-xs text-muted-foreground">{text}</p>;
}

// Blocks carry no ids; what each says is stable for one revision of the card.
const showKey = (block: AvalonAskShowView) => {
  switch (block.kind) {
    case "text":
    case "fallback":
      return `${block.kind}:${block.text}`;
    case "figure":
      return `figure:${block.name}`;
    case "table":
      return `table:${block.rows.map((row) => row.label).join("|")}`;
    case "file":
      return `file:${block.attachmentId}`;
  }
};

/** What the card shows, in the host's order: words, figures, tables with what changed, files. */
export function AvalonAskShows(props: {
  readonly show: ReadonlyArray<AvalonAskShowView>;
  readonly environmentId: EnvironmentId;
  /** `avalonCardFold`: null while the card waits for an answer, so nothing in it folds. */
  readonly fold: AvalonFold | null;
}) {
  return props.show.map((block) => {
    const key = showKey(block);
    switch (block.kind) {
      case "text":
        return block.heading ? (
          <p key={key} className="pt-1 text-xs font-medium text-muted-foreground">
            {block.text}
          </p>
        ) : (
          <AvalonFoldText key={key} text={block.text} fold={props.fold}>
            {(shown) => (
              <p className="whitespace-pre-line text-xs text-muted-foreground">{shown}</p>
            )}
          </AvalonFoldText>
        );
      case "figure":
        return (
          <AvalonAskFacts
            key={key}
            rows={[{ label: block.label, value: block.value, was: null }]}
          />
        );
      case "table":
        return <AvalonAskFacts key={key} rows={block.rows} />;
      case "file":
        return <AvalonAskFile key={key} file={block} environmentId={props.environmentId} />;
      case "fallback":
        return (
          <p key={key} className="whitespace-pre-line text-xs text-muted-foreground">
            {block.text}
          </p>
        );
    }
  });
}

function AvalonAskFacts(props: {
  readonly rows: ReadonlyArray<{
    readonly label: string;
    readonly value: string;
    readonly was: string | null;
  }>;
}) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-lg border border-border px-3.5 py-3 text-xs">
      {props.rows.map((row) => (
        <Fragment key={row.label}>
          <dt className="text-muted-foreground">{row.label}</dt>
          <dd className="text-end font-medium text-foreground tabular-nums">
            {row.was === null ? null : (
              <>
                <del className="font-normal text-muted-foreground">{row.was}</del>{" "}
              </>
            )}
            <span>{row.value}</span>
          </dd>
        </Fragment>
      ))}
    </dl>
  );
}

function AvalonAskFile(props: {
  readonly file: Extract<AvalonAskShowView, { kind: "file" }>;
  readonly environmentId: EnvironmentId;
}) {
  const { file } = props;
  const [href] = useAssetUrls(props.environmentId, [
    {
      _tag: "attachment",
      attachmentId: file.attachmentId,
      fileName: file.name,
      mimeType: file.mimeType,
    },
  ]);
  const body = (
    <>
      <FileTextIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate">{file.name}</span>
    </>
  );
  const box = "flex items-center gap-2 rounded-md border border-border px-3 py-2 text-xs";
  return href == null ? (
    <p className={box}>{body}</p>
  ) : (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      className={`${box} text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring`}
    >
      {body}
    </a>
  );
}

/** What the card asks for: values with the host's suggestion, words, a file. */
export function AvalonAskInputs(props: {
  readonly ask: ReadonlyArray<AvalonAskInputView>;
  readonly filled: AvalonAskFilled;
  readonly onFill: (id: string, value: string) => void;
  /** An added file's id once it uploads, or none while another takes its place. */
  readonly onAttach: (id: string, attachmentId: string | undefined) => void;
  /** An added file still uploading, so submit waits. */
  readonly onUploading: (id: string, uploading: boolean) => void;
  readonly disabled: boolean;
  readonly environmentId: EnvironmentId;
  readonly onEnter: () => void;
}) {
  const { ask, filled } = props;
  if (ask.length === 0) return null;
  // Enter answers a card that asks one thing; one with a suggested value is approved by its button.
  const only = ask.length === 1 && ask[0]!.kind === "value" && ask[0]!.suggestion === null;
  return (
    <div className="flex flex-col gap-2 pt-1">
      {ask.map((input) =>
        input.kind === "fallback" ? (
          <p key={`fallback:${input.text}`} className="text-xs text-muted-foreground">
            {input.text}
          </p>
        ) : input.kind === "attach" ? (
          <AvalonAskAttach
            key={input.id}
            input={input}
            disabled={props.disabled}
            environmentId={props.environmentId}
            onFill={(value) => props.onAttach(input.id, value)}
            onUploading={(uploading) => props.onUploading(input.id, uploading)}
          />
        ) : (
          <AvalonAskField
            key={input.id}
            input={input}
            value={filled[input.id] ?? (input.kind === "value" ? (input.suggestion ?? "") : "")}
            disabled={props.disabled}
            onChange={(value) => props.onFill(input.id, value)}
            onEnter={only ? props.onEnter : undefined}
          />
        ),
      )}
    </div>
  );
}

const INPUT_FORMAT = {
  text: { type: "text", inputMode: "text" },
  amount: { type: "text", inputMode: "decimal" },
  number: { type: "text", inputMode: "numeric" },
  date: { type: "text", inputMode: "text" },
  email: { type: "email", inputMode: "email" },
} as const;

function AvalonAskField(props: {
  readonly input: Extract<AvalonAskInputView, { kind: "value" | "words" }>;
  readonly value: string;
  readonly disabled: boolean;
  readonly onChange: (value: string) => void;
  readonly onEnter: (() => void) | undefined;
}) {
  const { input } = props;
  const id = useId();
  const tooLong = input.kind === "words" ? avalonAskWordsTooLong(props.value) : null;
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{input.label}</Label>
      {input.kind === "words" ? (
        <>
          <Textarea
            id={id}
            value={props.value}
            disabled={props.disabled}
            onChange={(event) => props.onChange(event.currentTarget.value)}
          />
          {tooLong === null ? null : (
            <p role="alert" className="text-xs text-destructive-foreground">
              {tooLong}
            </p>
          )}
        </>
      ) : (
        <Input
          id={id}
          {...INPUT_FORMAT[input.format]}
          value={props.value}
          disabled={props.disabled}
          onChange={(event) => props.onChange(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            if (props.value.trim() !== "") props.onEnter?.();
          }}
        />
      )}
    </div>
  );
}

/** One file for the card, uploaded as a chat's files are; the card sends only its id. */
function AvalonAskAttach(props: {
  readonly input: Extract<AvalonAskInputView, { kind: "attach" }>;
  readonly disabled: boolean;
  readonly environmentId: EnvironmentId;
  readonly onFill: (attachmentId: string | undefined) => void;
  readonly onUploading: (uploading: boolean) => void;
}) {
  const id = useId();
  const picker = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ readonly id: string; readonly name: string } | null>(null);
  const upload = useAttachmentUploadStore((store) =>
    file === null ? undefined : store.uploadsByImageId[file.id],
  );
  const status =
    file === null
      ? null
      : upload === undefined || upload.status === "uploading"
        ? AVALON_ASK_WEB_COPY.uploading(file.name)
        : upload.status === "failed"
          ? AVALON_ASK_WEB_COPY.uploadFailed(file.name)
          : file.name;
  const pick = (chosen: File) => {
    const next = { id: randomUUID(), name: chosen.name || "file" };
    setFile(next);
    props.onFill(undefined);
    props.onUploading(true);
    startAttachmentUpload({
      environmentId: props.environmentId,
      image: {
        type: "file",
        id: next.id,
        name: next.name,
        mimeType: chosen.type || "application/octet-stream",
        sizeBytes: chosen.size,
        file: chosen,
      },
    });
    const settled = useAttachmentUploadStore.subscribe((store) => {
      const state = store.uploadsByImageId[next.id];
      if (state === undefined || state.status === "uploading") return;
      settled();
      props.onUploading(false);
      if (state.status === "ready") props.onFill(state.attachmentId);
    });
  };
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{props.input.label}</Label>
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={picker}
          id={id}
          type="file"
          hidden
          onChange={(event) => {
            const chosen = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (chosen !== undefined) pick(chosen);
          }}
        />
        <Button
          variant="outline"
          size="sm"
          disabled={props.disabled}
          onClick={() => picker.current?.click()}
        >
          <PaperclipIcon />
          {file === null ? AVALON_ASK_WEB_COPY.addFile : AVALON_ASK_WEB_COPY.changeFile}
        </Button>
        {status === null ? null : (
          <p
            role={upload?.status === "failed" ? "alert" : undefined}
            className="min-w-0 truncate text-xs text-muted-foreground"
          >
            {status}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * The card's buttons: the main one as the product's primary button and first, the rest quiet.
 * Each one's facts line sits above the buttons, so a button is the last thing read. On a wide
 * screen they sit in one row at the card's end; on a narrow one they stack.
 */
export function AvalonAskButtons(props: {
  readonly buttons: ReadonlyArray<AvalonAskButtonView>;
  readonly pending: string | null;
  /** Nothing may be tapped right now, such as while a file uploads or the card is being re-read. */
  readonly disabled: boolean;
  readonly onTap: (button: AvalonAskButtonView) => void;
  /** The button that opens the words box (`avalonAskWordsOnTap`), and whether it is open. */
  readonly opens?: { readonly buttonId: string; readonly open: boolean } | null;
  /** Dismiss: at the row's start on a wide screen, last when the buttons stack. */
  readonly dismiss?: ReactNode;
  /** What follows the buttons: the words box. */
  readonly children?: ReactNode;
}) {
  const prefix = useId();
  const opens = props.opens ?? null;
  const lineId = (button: AvalonAskButtonView) => `${prefix}-${button.id}`;
  return (
    <div className="flex flex-col gap-1.5 pt-1">
      {props.buttons.map((button) =>
        button.line === null ? null : (
          <p key={button.id} id={lineId(button)} className="px-1 text-xs text-muted-foreground">
            {button.line}
          </p>
        ),
      )}
      <div className="flex flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:justify-end">
        {props.dismiss === undefined || props.dismiss === null ? null : (
          <div className="order-last flex justify-center sm:order-first sm:mr-auto">
            {props.dismiss}
          </div>
        )}
        {props.buttons.map((button) => (
          <Button
            key={button.id}
            variant={button.main ? "default" : "outline"}
            size="sm-multiline"
            aria-busy={props.pending === button.id}
            aria-expanded={opens?.buttonId === button.id ? opens.open : undefined}
            aria-describedby={button.line === null ? undefined : lineId(button)}
            disabled={props.disabled || props.pending !== null || !button.mayTap}
            onClick={() => props.onTap(button)}
          >
            {button.label}
          </Button>
        ))}
      </div>
      {props.children}
    </div>
  );
}

/** The "Something else" box, opened under the buttons: the words, then Cancel and Send. */
export function AvalonAskWordsBox(props: {
  readonly label: string;
  readonly value: string;
  readonly sending: boolean;
  readonly onChange: (value: string) => void;
  readonly onCancel: () => void;
  readonly onSend: () => void;
}) {
  const tooLong = avalonAskWordsTooLong(props.value);
  return (
    <div className="flex flex-col gap-1.5 pt-1">
      <Textarea
        aria-label={props.label}
        placeholder={AVALON_ASK_WORDS_COPY.placeholder}
        value={props.value}
        disabled={props.sending}
        autoFocus
        onChange={(event) => props.onChange(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") props.onCancel();
        }}
      />
      {tooLong === null ? null : (
        <p role="alert" className="text-xs text-destructive-foreground">
          {tooLong}
        </p>
      )}
      <div className="flex justify-end gap-1.5">
        <Button variant="ghost" size="sm" disabled={props.sending} onClick={props.onCancel}>
          {AVALON_ASK_WORDS_COPY.cancel}
        </Button>
        <Button
          size="sm"
          aria-busy={props.sending}
          disabled={props.sending || props.value.trim() === "" || tooLong !== null}
          onClick={props.onSend}
        >
          {AVALON_ASK_WORDS_COPY.send}
        </Button>
      </div>
    </div>
  );
}
