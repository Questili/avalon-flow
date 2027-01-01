import { useAtomValue } from "@effect/atom-react";
import type { AvalonFold } from "@t3tools/client-runtime/avalon/avalonFold";
import { AvalonFoldText } from "./AvalonFold";
import {
  AVALON_ASK_FOR_COPY,
  AVALON_ASK_NEEDS_COPY,
  AVALON_ASK_WORDS_COPY,
  type AvalonAskAddressee,
  type AvalonAskFilled,
  type AvalonAskInputView,
  type AvalonAskShowView,
  type AvalonAskViewer,
  avalonAskWordsTooLong,
} from "@t3tools/client-runtime/avalon/avalonAskBlocks";
import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Option from "effect/Option";
import { useMessages } from "gt-react";
import { Fragment, useEffect, useId, useRef } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Textarea } from "../components/ui/textarea";
import { avalonClient } from "./avalonClient";
import { useAvalonOwnerLevelKnown } from "./useAvalonOwnerLevel";

const AVALON_ASK_WEB_COPY = {
  ...AVALON_ASK_FOR_COPY,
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
    case "table":
      return `table:${block.rows.map((row) => row.label).join("|")}`;
  }
};

/** What the card shows, in the host's order: words and tables with what changed. */
export function AvalonAskShows(props: {
  readonly show: ReadonlyArray<AvalonAskShowView>;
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
      case "table":
        return <AvalonAskFacts key={key} rows={block.rows} />;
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

/** What the card asks for: values with the host's suggestion and words. */
export function AvalonAskInputs(props: {
  readonly ask: ReadonlyArray<AvalonAskInputView>;
  readonly filled: AvalonAskFilled;
  /** The box a press found empty: it takes the cursor, and says so until it is filled. */
  readonly needed: { readonly box: string } | null;
  readonly onFill: (id: string, value: string) => void;
  readonly disabled: boolean;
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
        ) : (
          <AvalonAskField
            key={input.id}
            input={input}
            value={filled[input.id] ?? (input.kind === "value" ? (input.suggestion ?? "") : "")}
            needed={props.needed?.box === input.id ? props.needed : null}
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
  readonly needed: { readonly box: string } | null;
  readonly disabled: boolean;
  readonly onChange: (value: string) => void;
  readonly onEnter: (() => void) | undefined;
}) {
  const { input, needed } = props;
  const m = useMessages();
  const id = useId();
  const box = useRef<HTMLInputElement>(null);
  const empty = needed !== null && props.value.trim() === "";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- puts the keyboard in the box the answer's press found empty, each time
  useEffect(() => {
    if (needed !== null) box.current?.focus();
  }, [needed]);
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
        <>
          <Input
            ref={box}
            id={id}
            {...INPUT_FORMAT[input.format]}
            value={props.value}
            disabled={props.disabled}
            aria-invalid={empty}
            aria-describedby={empty ? `${id}-needed` : undefined}
            onChange={(event) => props.onChange(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              props.onEnter?.();
            }}
          />
          {empty ? (
            <p id={`${id}-needed`} role="alert" className="text-xs text-destructive-foreground">
              {m(AVALON_ASK_NEEDS_COPY)}
            </p>
          ) : null}
        </>
      )}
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
