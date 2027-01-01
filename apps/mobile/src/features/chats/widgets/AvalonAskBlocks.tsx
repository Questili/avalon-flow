import { useAtomValue } from "@effect/atom-react";
import type { AvalonFold } from "@t3tools/client-runtime/avalon/avalonFold";
import { AvalonFoldText } from "../components/AvalonFold";
import {
  AVALON_ASK_FOR_COPY,
  AVALON_ASK_NEEDS_COPY,
  AVALON_ASK_WORDS_COPY,
  type AvalonAskAddressee,
  type AvalonAskFilled,
  type AvalonAskInputView,
  type AvalonAskShowView,
  avalonAskWordsTooLong,
} from "@t3tools/client-runtime/avalon/avalonAskBlocks";
import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { use, useEffect, useRef, type ComponentRef } from "react";
import { Platform, TextInput, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { cn } from "../../../lib/cn";
import { useAvalonTextGrows } from "../components/avalonTextGrows";
import { Button } from "../../../components/ui/Button";
import { AvalonFeedReveal } from "../components/avalonFeedReveal";
import { avalonAskKeyboard } from "../components/avalonKeyboardTypes";
import { avalonClient } from "../state/avalonClient";
import { AvalonCardField } from "./AvalonCardField";

export const AVALON_ASK_PHONE_COPY = {
  ...AVALON_ASK_FOR_COPY,
  sheetTitle: "Asked of you",
  openHint: "Opens it here to answer",
} as const;

/** "For Rhea Kapoor" or "For owner or co-owner": whom the card asks, at its top. */
export function AvalonAskFor(props: {
  readonly addressedTo: AvalonAskAddressee;
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly viewerPersonId: AvalonPersonId | null;
}) {
  const { addressedTo } = props;
  if (addressedTo.kind === "owner_level")
    return <AvalonAskForLine text={AVALON_ASK_PHONE_COPY.forOwners} />;
  const personId = addressedTo.personIds[0];
  return personId === undefined ? null : <AvalonAskForPerson {...props} personId={personId} />;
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
      ? AVALON_ASK_PHONE_COPY.forPerson(name)
      : props.personId === props.viewerPersonId
        ? AVALON_ASK_PHONE_COPY.forYou
        : null;
  return text === null ? null : <AvalonAskForLine text={text} />;
}

function AvalonAskForLine(props: { readonly text: string }) {
  return (
    <Text textRole="footnote" className="text-foreground-secondary">
      {props.text}
    </Text>
  );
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
          <Text
            key={key}
            textRole="footnote"
            accessibilityRole="header"
            className="pt-1 font-t3-medium text-foreground"
          >
            {block.text}
          </Text>
        ) : (
          <AvalonFoldText key={key} text={block.text} fold={props.fold}>
            {(shown) => (
              <Text textRole="footnote" className="text-foreground-secondary">
                {shown}
              </Text>
            )}
          </AvalonFoldText>
        );
      case "table":
        return <AvalonAskFacts key={key} rows={block.rows} />;
      case "fallback":
        return (
          <Text key={key} textRole="footnote" className="text-foreground-secondary">
            {block.text}
          </Text>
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
  const grows = useAvalonTextGrows();
  return (
    <View className="gap-2 rounded-xl border border-border px-3.5 py-3">
      {props.rows.map((row, index) => {
        // A change takes two values, so its label gets a line of its own rather than a sliver.
        const stacked = grows || row.was !== null;
        return (
          <View
            key={row.label}
            accessible
            accessibilityLabel={
              row.was === null
                ? `${row.label}: ${row.value}`
                : `${row.label}: ${row.value}, was ${row.was}`
            }
            className={cn(
              stacked ? "gap-1" : "flex-row items-baseline gap-3",
              index > 0 && "border-t border-border-subtle pt-2",
            )}
          >
            <Text
              textRole="footnote"
              className={cn("min-w-0 text-foreground-muted", !stacked && "flex-1")}
            >
              {row.label}
            </Text>
            <Text
              textRole="footnote"
              className={cn(
                "font-t3-medium text-foreground",
                stacked ? "text-left" : "shrink text-right",
              )}
              style={TABULAR}
            >
              {row.was === null ? null : (
                <Text
                  textRole="footnote"
                  className="font-t3-regular text-foreground-muted line-through"
                >
                  {row.was}{" "}
                </Text>
              )}
              {row.value}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

const TABULAR = { fontVariant: ["tabular-nums" as const] };

/** What the card asks for: values with the host's suggestion and words. */
export function AvalonAskInputs(props: {
  readonly ask: ReadonlyArray<AvalonAskInputView>;
  readonly filled: AvalonAskFilled;
  /** The box a press found empty: it takes the cursor, and says so until it is filled. */
  readonly needed: { readonly box: string } | null;
  readonly onFill: (id: string, value: string) => void;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { filled, needed } = props;
  const box = useRef<ComponentRef<typeof TextInput>>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- puts the keyboard in the box the answer's press found empty, each time
  useEffect(() => {
    if (needed !== null) box.current?.focus();
  }, [needed]);
  if (props.ask.length === 0) return null;
  return (
    <View className="gap-2">
      {props.ask.map((input) => {
        if (input.kind === "fallback")
          return (
            <Text
              key={`fallback:${input.text}`}
              textRole="footnote"
              className="text-foreground-muted"
            >
              {input.text}
            </Text>
          );
        const format = input.kind === "value" ? avalonAskKeyboard(input, Platform.OS) : null;
        const dateFormat = format?.yearFirst === true ? gt`Year first (YYYY-MM-DD)` : null;
        const value = filled[input.id] ?? (input.kind === "value" ? (input.suggestion ?? "") : "");
        const pointed = needed?.box === input.id;
        const tooLong =
          input.kind === "words" ? avalonAskWordsTooLong(filled[input.id] ?? "") : null;
        return (
          <AvalonCardField
            key={input.id}
            ref={pointed ? box : undefined}
            label={input.label}
            className="gap-1 rounded-xl bg-subtle px-3 py-2"
            inputClassName={
              input.kind === "words"
                ? "min-h-24 font-sans text-base text-foreground"
                : "min-h-8 font-sans text-base text-foreground"
            }
            accessibilityHint={dateFormat ?? undefined}
            value={value}
            editable={!props.disabled}
            multiline={input.kind === "words"}
            textAlignVertical={input.kind === "words" ? "top" : undefined}
            keyboardType={format?.keyboardType ?? "default"}
            autoCapitalize={format?.address === true ? "none" : "sentences"}
            autoCorrect={format === null || format.keyboardType === "default"}
            onChangeText={(value) => props.onFill(input.id, value)}
          >
            {dateFormat === null ? null : (
              <Text textRole="caption" className="text-foreground-muted">
                {dateFormat}
              </Text>
            )}
            {pointed && value.trim() === "" ? (
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                textRole="footnote"
                className="font-t3-medium text-danger-foreground"
              >
                {m(AVALON_ASK_NEEDS_COPY)}
              </Text>
            ) : null}
            {tooLong === null ? null : (
              <Text
                accessibilityRole="alert"
                textRole="footnote"
                className="text-danger-foreground"
              >
                {tooLong}
              </Text>
            )}
          </AvalonCardField>
        );
      })}
    </View>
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
  const reveal = use(AvalonFeedReveal);
  const box = useRef<ComponentRef<typeof View>>(null);
  const tooLong = avalonAskWordsTooLong(props.value);
  return (
    <View ref={box} className="gap-2 rounded-xl bg-subtle px-3 py-2">
      <TextInput
        accessibilityLabel={props.label}
        onFocus={() => {
          if (box.current !== null) reveal(box.current);
        }}
        placeholder={AVALON_ASK_WORDS_COPY.placeholder}
        value={props.value}
        editable={!props.sending}
        multiline
        autoFocus
        textAlignVertical="top"
        onChangeText={props.onChange}
        className="max-h-32 min-h-10 font-sans text-base text-foreground"
      />
      {tooLong === null ? null : (
        <Text accessibilityRole="alert" textRole="footnote" className="text-danger-foreground">
          {tooLong}
        </Text>
      )}
      <View className="flex-row items-center justify-end gap-2">
        <Button
          label={AVALON_ASK_WORDS_COPY.cancel}
          tone="text"
          size="compact"
          disabled={props.sending}
          onPress={props.onCancel}
        />
        <Button
          label={AVALON_ASK_WORDS_COPY.send}
          tone="primary"
          size="compact"
          loading={props.sending}
          disabled={props.value.trim() === "" || tooLong !== null}
          onPress={props.onSend}
        />
      </View>
    </View>
  );
}
