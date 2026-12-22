import { useAtomValue } from "@effect/atom-react";
import type { AvalonFold } from "@t3tools/client-runtime/avalon/avalonFold";
import { AvalonFoldText } from "../components/AvalonFold";
import {
  AVALON_ASK_FOR_COPY,
  AVALON_ASK_WORDS_COPY,
  type AvalonAskAddressee,
  type AvalonAskButtonView,
  type AvalonAskFilled,
  type AvalonAskInputView,
  type AvalonAskShowView,
  avalonAskWordsTooLong,
} from "@t3tools/client-runtime/avalon/avalonAskBlocks";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWidgetId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Atom, AsyncResult } from "effect/reactivity";
import { getMessages, msg } from "gt-react-native";
import { use, useRef, type ComponentRef, type ReactNode } from "react";
import { TextInput, View, type KeyboardTypeOptions } from "react-native";

import { ComposerAttachmentStrip } from "../../../components/ComposerAttachmentStrip";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { cn } from "../../../lib/cn";
import { useAvalonTextGrows } from "../components/avalonTextGrows";
import { Button } from "../../../components/ui/Button";
import { prepareTurnAttachments } from "../../../lib/attachmentUpload";
import {
  composerAttachmentUploadsAtom,
  uploadComposerAttachmentShared,
} from "../../../state/composer-attachment-uploads";
import { useServerConfigs } from "../../../state/entities";
import { useComposerAttachmentActions } from "../../../state/use-composer-attachment-actions";
import { AvalonFeedReveal } from "../components/avalonFeedReveal";
import {
  composerDraftsAtom,
  clearComposerDraftContent,
  getComposerDraftSnapshot,
  removeComposerDraftAttachment,
  scheduleUnusedComposerAttachmentCleanup,
  useComposerDraft,
} from "../../../state/use-composer-drafts";
import { ComposerAttachmentButton } from "../../threads/ComposerAttachmentButton";
import { avalonAttachmentFailure } from "../state/avalonAttachmentFailure";
import { avalonClient } from "../state/avalonClient";
import { appAtomRegistry } from "../../../state/atom-registry";
import {
  composerAttachmentUploadKey,
  type ComposerAttachmentUploadState,
} from "../../../lib/composerAttachmentUploadQueue";
import type { DraftComposerAttachment } from "../../../lib/composerImages";

/** An answer held while its file is still uploading. */
export const AVALON_ASK_FILE_UPLOADING = msg("Uploading the file. You can answer once it's done.");
import { avalonDraftKey } from "../state/avalonDraftKey";

export const AVALON_ASK_PHONE_COPY = {
  ...AVALON_ASK_FOR_COPY,
  sheetTitle: "Asked of you",
  openHint: "Opens it here to answer",
  loadFailed: "Couldn't load this card",
  notYours: "This is no longer waiting on you.",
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
        return (
          <View
            key={key}
            className="flex-row items-center gap-2 rounded-xl border border-border px-3 py-2"
          >
            <SymbolView
              name="doc"
              size={16}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
            <Text textRole="footnote" numberOfLines={1} className="min-w-0 flex-1 text-foreground">
              {block.name}
            </Text>
          </View>
        );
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

/** The native keyboard for each value's format; a date is typed as the host suggests it. */
const KEYBOARD: Record<
  Extract<AvalonAskInputView, { kind: "value" }>["format"],
  { readonly keyboardType: KeyboardTypeOptions; readonly address?: true }
> = {
  text: { keyboardType: "default" },
  amount: { keyboardType: "decimal-pad" },
  number: { keyboardType: "number-pad" },
  date: { keyboardType: "numbers-and-punctuation" },
  email: { keyboardType: "email-address", address: true },
};

/** Where an ask's attach input keeps its file until submit uploads it, like a chat's draft. */
const attachKey = (
  environmentId: EnvironmentId,
  orgId: AvalonOrgId,
  widgetId: AvalonWidgetId,
  inputId: string,
) => avalonDraftKey(environmentId, orgId, `ask-${widgetId}-${inputId}`);

/** What the card asks for: values with the host's suggestion, words, a file. */
export function AvalonAskInputs(props: {
  readonly ask: ReadonlyArray<AvalonAskInputView>;
  readonly filled: AvalonAskFilled;
  readonly onFill: (id: string, value: string) => void;
  readonly disabled: boolean;
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly widgetId: AvalonWidgetId;
}) {
  const { filled } = props;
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
        if (input.kind === "attach")
          return (
            <AvalonAskAttach
              key={input.id}
              label={input.label}
              draftKey={attachKey(props.environmentId, props.orgId, props.widgetId, input.id)}
              environmentId={props.environmentId}
              disabled={props.disabled}
            />
          );
        const format = input.kind === "value" ? KEYBOARD[input.format] : null;
        return (
          <View key={input.id} className="gap-1 rounded-xl bg-subtle px-3 py-2">
            <Text textRole="caption" className="text-foreground-muted">
              {input.label}
            </Text>
            <TextInput
              accessibilityLabel={input.label}
              value={filled[input.id] ?? (input.kind === "value" ? (input.suggestion ?? "") : "")}
              editable={!props.disabled}
              multiline={input.kind === "words"}
              textAlignVertical={input.kind === "words" ? "top" : undefined}
              keyboardType={format?.keyboardType ?? "default"}
              autoCapitalize={format?.address === true ? "none" : "sentences"}
              autoCorrect={format === null || format.keyboardType === "default"}
              onChangeText={(value) => props.onFill(input.id, value)}
              className={
                input.kind === "words"
                  ? "min-h-24 font-sans text-base text-foreground"
                  : "min-h-8 font-sans text-base text-foreground"
              }
            />
            {input.kind === "words" && avalonAskWordsTooLong(filled[input.id] ?? "") !== null ? (
              <Text
                accessibilityRole="alert"
                textRole="footnote"
                className="text-danger-foreground"
              >
                {avalonAskWordsTooLong(filled[input.id] ?? "")}
              </Text>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

/**
 * Where an ask's picked files stand. Only a file uploading right now holds the answer back; a
 * failed one says why, and answering uploads it again. A file never queued ahead (no connection,
 * or this session can't upload ahead) uploads when the answer goes, so it never reads as uploading.
 */
export type AvalonAskFiles = "uploading" | { readonly failed: string } | null;

export function avalonAskFiles(input: {
  readonly environmentId: EnvironmentId;
  readonly attachments: ReadonlyArray<DraftComposerAttachment>;
  readonly states: Readonly<Record<string, ComposerAttachmentUploadState>>;
}): AvalonAskFiles {
  let failed: string | null = null;
  for (const attachment of input.attachments) {
    const state = input.states[composerAttachmentUploadKey(input.environmentId, attachment.id)];
    if (state?.status === "uploading") return "uploading";
    if (state?.status === "failed") failed ??= state.reason;
  }
  return failed === null ? null : { failed };
}

const askDraftKeys = (props: {
  readonly ask: ReadonlyArray<AvalonAskInputView>;
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly widgetId: AvalonWidgetId;
}) =>
  props.ask.flatMap((input) =>
    input.kind === "attach"
      ? [attachKey(props.environmentId, props.orgId, props.widgetId, input.id)]
      : [],
  );

// One ask's files, said as a string so a card re-renders only when where they stand changes, not
// on every keystroke or progress tick elsewhere in the composer.
const avalonAskFilesAtom = Atom.family((key: string) =>
  Atom.make((get): string => {
    const [environmentId, ...draftKeys] = JSON.parse(key) as [EnvironmentId, ...Array<string>];
    const drafts = get(composerDraftsAtom);
    const files = avalonAskFiles({
      environmentId,
      attachments: draftKeys.flatMap((draftKey) => drafts[draftKey]?.attachments ?? []),
      states: get(composerAttachmentUploadsAtom),
    });
    return files === null ? "" : files === "uploading" ? files : `failed:${files.failed}`;
  }),
);

/** Where this ask's picked files stand now (`avalonAskFiles`). */
export function useAvalonAskFiles(props: {
  readonly ask: ReadonlyArray<AvalonAskInputView>;
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly widgetId: AvalonWidgetId;
}): AvalonAskFiles {
  const said = useAtomValue(
    avalonAskFilesAtom(JSON.stringify([props.environmentId, ...askDraftKeys(props)])),
  );
  return said === "" ? null : said === "uploading" ? said : { failed: said.slice(7) };
}

/** One file for the card, picked as a chat's files are; submit uploads it and sends its id. */
function AvalonAskAttach(props: {
  readonly label: string;
  readonly draftKey: string;
  readonly environmentId: EnvironmentId;
  readonly disabled: boolean;
}) {
  const draft = useComposerDraft(props.draftKey);
  const serverConfig = useServerConfigs().get(props.environmentId) ?? null;
  const attach = useComposerAttachmentActions({
    draftKey: props.draftKey,
    serverConfig,
    locked: props.disabled,
    inlineReferences: false,
  });
  return (
    <View className="gap-1 rounded-xl bg-subtle px-3 py-2">
      <Text textRole="caption" className="text-foreground-muted">
        {props.label}
      </Text>
      <View className="flex-row items-center gap-2">
        {serverConfig === null ? null : (
          <ComposerAttachmentButton
            disabled={props.disabled || draft.attachments.length > 0}
            supportsFiles
            onPickMedia={attach.onPickDraftMedia}
            onPickFiles={attach.onPickDraftFiles}
          />
        )}
        <View className="min-w-0 flex-1">
          <ComposerAttachmentStrip
            environmentId={props.environmentId}
            attachments={draft.attachments}
            onRemove={(id) => {
              if (!props.disabled) removeComposerDraftAttachment(props.draftKey, id);
            }}
          />
        </View>
      </View>
    </View>
  );
}

/**
 * Uploads each attach input's picked file and returns their ids by input id; on failure, the
 * words to show. The drafts are cleared only after the host takes the answer (`clearAvalonAskFiles`).
 */
export async function uploadAvalonAskFiles(input: {
  readonly ask: ReadonlyArray<AvalonAskInputView>;
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly widgetId: AvalonWidgetId;
}): Promise<
  | { readonly ok: true; readonly filled: AvalonAskFilled }
  | { readonly ok: false; readonly text: string }
> {
  const filled: Record<string, string> = {};
  // Checked again where the answer goes, on the drafts as they are now: a file still uploading
  // holds it, whatever the card drew a moment ago.
  const now = avalonAskFiles({
    environmentId: input.environmentId,
    attachments: askDraftKeys(input).flatMap((key) => getComposerDraftSnapshot(key).attachments),
    states: appAtomRegistry.get(composerAttachmentUploadsAtom),
  });
  if (now === "uploading")
    return { ok: false, text: (await getMessages())(AVALON_ASK_FILE_UPLOADING) };
  for (const one of input.ask) {
    if (one.kind !== "attach") continue;
    const key = attachKey(input.environmentId, input.orgId, input.widgetId, one.id);
    const attachments = getComposerDraftSnapshot(key).attachments.slice(0, 1);
    if (attachments.length === 0) continue;
    const prepared = await settlePromise(() =>
      Effect.runPromise(
        prepareTurnAttachments({
          environmentId: input.environmentId,
          attachments,
          supportsImageUploads: true,
          uploadAttachment: (attachment) =>
            uploadComposerAttachmentShared(input.environmentId, attachment),
        }),
      ),
    );
    if (AsyncResult.isFailure(prepared))
      return {
        ok: false,
        text: avalonAttachmentFailure(
          squashAtomCommandFailure(prepared),
          attachments.map((attachment) => attachment.type),
        ).message,
      };
    const uploaded = prepared.value.status === "ready" ? prepared.value.attachments[0] : undefined;
    if (uploaded === undefined || "dataUrl" in uploaded) continue;
    filled[one.id] = uploaded.id;
  }
  return { ok: true, filled };
}

/** After the host took the answer: the picked files leave their drafts; the host keeps its copies. */
export function clearAvalonAskFiles(input: {
  readonly ask: ReadonlyArray<AvalonAskInputView>;
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly widgetId: AvalonWidgetId;
}) {
  for (const one of input.ask) {
    if (one.kind !== "attach") continue;
    const key = attachKey(input.environmentId, input.orgId, input.widgetId, one.id);
    const { attachments } = getComposerDraftSnapshot(key);
    if (attachments.length === 0) continue;
    clearComposerDraftContent(key, { deferAttachmentCleanup: true });
    scheduleUnusedComposerAttachmentCleanup(
      attachments.map(
        ({ uploadedAttachmentId: _id, uploadEnvironmentId: _environment, ...local }) => local,
      ),
    );
  }
}

/**
 * The card's buttons, stacked full width: the main one first as the primary button, the rest
 * quiet. A button's facts line sits right above it, so the button is the last thing read.
 */
export function AvalonAskButtons(props: {
  readonly buttons: ReadonlyArray<AvalonAskButtonView>;
  readonly pending: string | null;
  readonly disabled: boolean;
  readonly onTap: (button: AvalonAskButtonView) => void;
  /** The button that opens the words box (`avalonAskWordsOnTap`). */
  readonly opens?: { readonly buttonId: string } | null;
  /** What follows the buttons in the same stack: the words box, then Dismiss. */
  readonly children?: ReactNode;
}) {
  const opens = props.opens ?? null;
  return (
    <View className="gap-2 pt-1">
      {props.buttons.map((button) => (
        <View key={button.id} className="gap-1">
          {button.line === null ? null : (
            <Text
              textRole="footnote"
              className="px-1 text-foreground-muted"
              importantForAccessibility="no"
              accessibilityElementsHidden
            >
              {button.line}
            </Text>
          )}
          <Button
            label={button.label}
            {...(button.line !== null
              ? { accessibilityHint: button.line }
              : opens?.buttonId === button.id
                ? { accessibilityHint: AVALON_ASK_WORDS_COPY.openHint }
                : {})}
            tone={button.main ? "primary" : "outline"}
            size="compact"
            fullWidth
            // Words go with the box's own Send, which shows that one write; this button only opens it.
            loading={props.pending === button.id && opens?.buttonId !== button.id}
            disabled={props.disabled || props.pending !== null || !button.mayTap}
            onPress={() => props.onTap(button)}
          />
        </View>
      ))}
      {props.children}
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
