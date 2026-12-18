import { kinFailure } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_DEVICE_COPY } from "@t3tools/client-runtime/kin/kinDevice";
import { kinCardFold } from "@t3tools/client-runtime/kin/kinFold";
import { KinFoldText } from "../components/KinFold";
import { KIN_CARD_COPY } from "@t3tools/client-runtime/kin/kinCardPresentation";
import { kinBodyMarkdown } from "@t3tools/client-runtime/kin/kinChatFeed";
import {
  kinLinkHostsShown,
  kinMessageOutsideMedia,
} from "@t3tools/client-runtime/kin/kinOutsideMedia";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { KIN_AGENT_INSTRUCTIONS_MAX } from "@t3tools/contracts";
import type {
  EnvironmentId,
  KinChatId,
  KinChatMembersResult,
  KinOrgId,
  KinPersonId,
  KinSendTry,
} from "@t3tools/contracts";
import { Image as ExpoImage } from "expo-image";
import {
  kinAskEnded,
  kinAskForShown,
  KIN_ASK_SHARED_COPY,
  kinAskSharedShown,
  kinAskTapInput,
  kinAskWordsOnTap,
  type KinAskButtonView,
  type KinAskFilled,
  type KinAskView,
} from "@t3tools/client-runtime/kin/kinAskBlocks";
import { kinCardStopOptions } from "@t3tools/client-runtime/kin/kinStopDialog";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import * as Option from "effect/Option";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { Fragment, memo, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, AppState, Pressable, ScrollView, TextInput, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { cn } from "../../../lib/cn";
import { KinOutsideMediaPlaceContext } from "../components/kinOutsidePlace";
import { appAtomRegistry } from "../../../state/atom-registry";
import { KinReviewStatusLine } from "../components/KinReviewStatusLine";
import { SelectableMarkdownText } from "../../../native/SelectableMarkdownText";
import { useMarkdownPreviewStyles } from "../../files/FileMarkdownPreview";
import { assetImageSource } from "../../../lib/assetImageSource";
import { useNowMinuteMs } from "../../../lib/clock";
import { uuidv4 } from "../../../lib/uuid";
import { useAssetUrl, useRefreshAssetUrl } from "../../../state/assets";
import { useAtomCommand } from "../../../state/use-atom-command";
import { KinAddressSentence } from "../components/KinSenderAddress";
import { kinHaptics } from "../kinHaptics";
import { kinClient } from "../state/kinClient";
import {
  kinAddressPieces,
  kinChoiceCardActions,
  kinChoiceCardTaps,
  kinChoiceAccessibilityLabel,
  kinChoiceAnswered,
  kinChoiceDecidedLine,
  kinChoicePhase,
  kinChoiceUndoneLine,
  kinChoiceUndoOffer,
  KIN_CHOICE_DISMISS_COPY,
  kinChoiceDismissedLine,
  kinChoiceClosedLine,
  kinChoiceDismissible,
  kinChoiceFailureNotice,
  kinChoiceInlineView,
  kinChoiceInlineDirty,
  KIN_CHOICE_INLINE_COPY,
  kinSendEditControls,
  kinSendEditedLine,
  kinSendEditHeld,
  kinSendEditHeldKey,
  kinSendEditHold,
  kinSendEditLeaveSaves,
  kinSendEditOffered,
  kinSendEditStart,
  kinSendEditUnsaved,
  kinSendEditWarned,
  kinSendCheckPending,
  kinSendTapOwner,
  kinSendTicked,
  KIN_SEND_CHECKED,
  KIN_SEND_COPY,
  KIN_SEND_CALL_COPY,
  KIN_SEND_TAP_OWNER_COPY,
  KIN_CHOICE_DRAFT_COPY,
  KIN_CHOICE_OPEN_LABEL,
  type KinChoiceDraftView,
  type KinChoiceOpen,
  type KinSendEditBusy,
  type KinChoiceCardStatus,
  type KinChoiceCardView,
  type KinSendEditDraft,
  type KinSendEditAck,
  type KinSendEditing,
} from "@t3tools/client-runtime/kin/kinChoicePresentation";
import {
  createKinCardActions,
  type KinCardNotice,
  visibleKinCardStatus,
} from "@t3tools/client-runtime/kin/kinDeferralPresentation";
import {
  clearKinAskFiles,
  KinAskButtons,
  KinAskFor,
  KinAskInputs,
  KinAskShows,
  KinAskWordsBox,
  uploadKinAskFiles,
  KIN_ASK_FILE_UPLOADING,
  useKinAskFiles,
} from "./KinAskBlocks";

// A mid grey: a white logo and a black one both stand out on it, in light and dark themes.
const IMAGE_GROUND = "#8c8c8c";

/** The From chip replaces the address only while it can be switched. */
function SendLines(props: {
  readonly lines: NonNullable<KinChoiceCardView["send"]>["lines"];
  readonly fromAction?: ReactNode;
}) {
  if (props.lines.length === 0) return null;
  return (
    <View className="gap-0.5">
      {props.lines.map((line) => (
        <View key={line.label} className="flex-row items-center gap-2">
          {line.label === "From" && props.fromAction != null ? (
            props.fromAction
          ) : (
            <Text textRole="footnote" className="flex-1 text-foreground">
              <Text textRole="footnote" className="text-foreground-muted">
                {line.label}{" "}
              </Text>
              {kinAddressPieces(line.value).join("​")}
            </Text>
          )}
        </View>
      ))}
    </View>
  );
}

type SendCallView = NonNullable<NonNullable<KinChoiceCardView["send"]>["call"]>;

// First strong isolate and pop: the phone's way to keep a text's direction to itself, as web's <bdi>.
const isolated = (text: string) => `\u2068${text}\u2069`;

/**
 * Where a call runs and the tool's own name, which always shows; then what the service says it
 * does. The claim is its own text, isolated, inside quotation marks the card draws.
 */
function SendCallHead(props: { readonly call: SendCallView }) {
  const { call } = props;
  return (
    <View className="gap-1">
      {call.askedBy === null ? null : (
        <Text textRole="footnote" className="text-foreground-secondary">
          {call.askedBy}
        </Text>
      )}
      <Text textRole="footnote" className="text-foreground-muted">
        {call.service} ·{" "}
        <Text textRole="footnote" className="font-mono text-foreground">
          {isolated(call.tool)}
        </Text>
      </Text>
      {call.says === null ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {call.says.label} “
          <Text textRole="footnote" className="text-foreground-muted">
            {isolated(call.says.claim)}
          </Text>
          ”
        </Text>
      )}
    </View>
  );
}

/**
 * A call's arguments under how many there are, each label above its value; a long value shows
 * two lines until pressed. A long list scrolls here with "More below" under it while there is
 * more, so the card's buttons stay in reach.
 */
function SendArgs(props: { readonly call: SendCallView }) {
  const m = useMessages();
  const [box, setBox] = useState({ shown: 0, content: 0, at: 0 });
  const overflows = box.shown < box.content - 1;
  const more = box.at + box.shown < box.content - 1;
  return (
    <View className="gap-1">
      <Text textRole="caption" className="text-foreground-muted">
        {props.call.count}
      </Text>
      <ScrollView
        className="max-h-80 rounded-xl bg-subtle"
        nestedScrollEnabled
        scrollEventThrottle={100}
        onLayout={(event) => {
          const shown = event.nativeEvent.layout.height;
          setBox((current) => ({ ...current, shown }));
        }}
        onContentSizeChange={(_, content) => setBox((current) => ({ ...current, content }))}
        onScroll={(event) => {
          const at = event.nativeEvent.contentOffset.y;
          setBox((current) => ({ ...current, at }));
        }}
      >
        <View className="gap-2 px-3 py-2">
          {(props.call.args ?? []).map((arg) => (
            <View key={arg.key} className="gap-0.5">
              <Text textRole="caption" className="text-foreground-muted">
                {isolated(arg.label)}
                {arg.inside === null ? null : ` · ${arg.inside}`}
              </Text>
              {arg.long ? (
                <SendArgValue parts={arg.parts} />
              ) : (
                <Text textRole="footnote" className="text-foreground" selectable>
                  <ShownParts parts={arg.parts} />
                </Text>
              )}
            </View>
          ))}
        </View>
      </ScrollView>
      {/* Its room stays when a scrolled list reaches its end, so Confirm below never moves. */}
      {overflows ? (
        <View className={more ? undefined : "opacity-0"} accessibilityElementsHidden={!more}>
          <Text textRole="caption" className="text-center text-foreground-muted">
            {m(KIN_SEND_CALL_COPY.moreBelow)} ↓
          </Text>
        </View>
      ) : null}
    </View>
  );
}

type SendArgParts = NonNullable<SendCallView["args"]>[number]["parts"];

/** A value as it goes, isolated from the text around it, each invisible character in it named. */
function ShownParts(props: { readonly parts: SendArgParts }) {
  return (
    <>
      {"\u2068"}
      {props.parts.map((part, index) =>
        part.mark ? (
          // oxlint-disable-next-line react/no-array-index-key -- parts are positional and never reorder
          <Text key={index} textRole="footnote" className="font-mono text-warning-foreground">
            ⟨{part.text}⟩
          </Text>
        ) : (
          // oxlint-disable-next-line react/no-array-index-key -- parts are positional and never reorder
          <Fragment key={index}>{part.text}</Fragment>
        ),
      )}
      {"\u2069"}
    </>
  );
}

function SendArgValue(props: { readonly parts: SendArgParts }) {
  const [whole, setWhole] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: whole }}
      onPress={() => setWhole(!whole)}
    >
      <Text textRole="footnote" className="text-foreground" numberOfLines={whole ? undefined : 2}>
        <ShownParts parts={props.parts} />
      </Text>
    </Pressable>
  );
}

/** The mail's words as they go, with the earlier message quoted below them. */
function SendMessage(props: { readonly body: string | null; readonly quoted: string | null }) {
  return (
    <View className="rounded-xl bg-subtle px-3 py-2">
      {props.body === null ? null : (
        <Text textRole="body" className="text-foreground" selectable>
          {props.body}
        </Text>
      )}
      {props.quoted === null ? null : (
        <Text
          textRole="footnote"
          className={cn("text-foreground-muted", props.body !== null && "mt-3")}
          selectable
        >
          {props.quoted}
        </Text>
      )}
    </View>
  );
}

/** Exactly what a send card sends: who, the subject, each file and, unless it folds, the body. */
function SendDetail(props: {
  readonly send: NonNullable<KinChoiceCardView["send"]>;
  /** "Edited by you" while the words shown are a person's saved edit. */
  readonly edited: string | null;
  readonly editor: ReactNode;
  /** Set while the owner may still switch From. */
  readonly pickFrom: {
    readonly busy: boolean;
    readonly problem: string | null;
    readonly pick: (id: string) => void;
  } | null;
}) {
  const { send, pickFrom } = props;
  const [choosing, setChoosing] = useState(false);
  const accounts = [...new Set(send.fromChoices.map((one) => one.account))];
  return (
    <View className="gap-2">
      {props.editor !== null && send.from.length > 0 ? null : send.call === null ? (
        <Text textRole="footnote" className="text-foreground-muted">
          {send.heading}
        </Text>
      ) : (
        <SendCallHead call={send.call} />
      )}
      {send.thread === null ? null : (
        <View className="gap-0.5 rounded-xl border border-border px-3 py-2">
          <Text textRole="footnote" className="font-t3-medium text-foreground">
            {send.thread.subject}
          </Text>
          <Text textRole="caption" className="text-foreground-muted">
            Replying to {send.thread.replyingTo}
            {send.thread.date === null ? "" : `, ${send.thread.date}`}
          </Text>
          {send.thread.lines === "" ? null : (
            <Text textRole="footnote" className="text-foreground" numberOfLines={2}>
              {send.thread.lines}
            </Text>
          )}
        </View>
      )}
      <SendLines
        lines={props.editor === null ? send.lines : send.from}
        fromAction={
          pickFrom === null ? null : (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: choosing, disabled: pickFrom.busy }}
              accessibilityHint="Pick another address to send from"
              disabled={pickFrom.busy}
              onPress={() => setChoosing(!choosing)}
              className="min-h-11 min-w-0 shrink flex-row items-center gap-2 rounded-2xl bg-subtle px-3 py-1"
            >
              <Text textRole="footnote" className="shrink text-foreground">
                {send.from[0]?.label} {kinAddressPieces(send.from[0]?.value ?? "").join("​")}
              </Text>
              <Text textRole="footnote" className="font-t3-medium text-foreground-secondary">
                {choosing ? "Done" : "Change"}
              </Text>
              <SymbolView
                name={choosing ? "chevron.up" : "chevron.down"}
                size={12}
                tintColorClassName="accent-icon-muted"
              />
            </Pressable>
          )
        }
      />
      {pickFrom !== null && choosing ? (
        <View accessibilityRole="radiogroup" className="gap-1 rounded-xl bg-subtle p-2">
          {accounts.map((account) => (
            <View key={account} className="gap-0.5">
              {accounts.length > 1 ? (
                <Text textRole="caption" className="px-2 pt-1 text-foreground-muted">
                  {account}
                </Text>
              ) : null}
              {send.fromChoices
                .filter((one) => one.account === account)
                .map((one) => (
                  <Pressable
                    key={one.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: one.current, disabled: pickFrom.busy }}
                    disabled={pickFrom.busy}
                    className="min-h-11 justify-center rounded-lg px-2"
                    onPress={() => {
                      if (!one.current) pickFrom.pick(one.id);
                      setChoosing(false);
                    }}
                  >
                    <Text
                      textRole="footnote"
                      className={one.current ? "font-t3-bold text-foreground" : "text-foreground"}
                    >
                      {one.label}
                      {one.current ? (
                        <Text textRole="footnote" className="text-foreground-muted">
                          {" "}
                          · in use
                        </Text>
                      ) : null}
                    </Text>
                  </Pressable>
                ))}
            </View>
          ))}
        </View>
      ) : null}
      {pickFrom?.problem == null ? null : (
        <Text accessibilityRole="alert" textRole="footnote" className="text-danger-foreground">
          {pickFrom.problem}
        </Text>
      )}
      {props.editor ??
        (send.call?.args == null ? (
          send.folds ? null : (
            <SendMessage body={send.body} quoted={send.quoted} />
          )
        ) : send.call.args.length === 0 ? null : (
          <SendArgs call={send.call} />
        ))}
      {props.editor !== null && send.quoted !== null ? (
        <SendMessage body={null} quoted={send.quoted} />
      ) : null}
      {send.attachments.map((file) => (
        <View key={file.name} className="gap-0.5">
          <Text textRole="footnote" className="font-t3-medium text-foreground">
            Attached: {file.name}
          </Text>
          {file.detail === "" ? null : (
            <Text textRole="caption" className="text-foreground-muted">
              {file.detail}
            </Text>
          )}
        </View>
      ))}
      {send.noBank === null ? null : (
        <Text textRole="footnote" className="text-warning-foreground">
          {send.noBank}
        </Text>
      )}
      {props.edited === null ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {props.edited}
        </Text>
      )}
      {send.outcome === null ? null : (
        <Text
          accessibilityRole="text"
          textRole="footnote"
          className={cn(
            "font-t3-medium",
            send.outcome.tone === "error" ? "text-danger-foreground" : "text-foreground",
          )}
        >
          {send.outcome.text}
        </Text>
      )}
      {send.answer === null ? null : (
        <Text
          textRole="footnote"
          className={send.answer.warn ? "text-warning-foreground" : "text-foreground-muted"}
        >
          {send.answer.text}
        </Text>
      )}
    </View>
  );
}

/** A mail's whole body, folded under its card's first screen so Confirm is in reach. */
/** A teammate's sent-up draft, rendered as a doc is; a long one opens under Show all. */
function ChoiceDraft(props: {
  readonly draft: KinChoiceDraftView;
  readonly choice: KinChoiceCardView;
  readonly environmentId: EnvironmentId;
  readonly onOpen: (open: NonNullable<KinChoiceDraftView["open"]>) => void;
}) {
  const { draft } = props;
  const [open, setOpen] = useState(false);
  const styles = useMarkdownPreviewStyles();
  const line = (text: string | null) =>
    text === null ? null : (
      <Text textRole="footnote" className="text-foreground-secondary">
        {text}
      </Text>
    );
  return (
    <View className="gap-2">
      {line(draft.before)}
      <View className="rounded-lg border border-border-subtle px-3 py-2">
        <KinOutsideMediaPlaceContext
          value={{
            place: kinMessageOutsideMedia(props.choice),
            environmentId: props.environmentId,
          }}
        >
          <SelectableMarkdownText
            markdown={kinBodyMarkdown(
              kinLinkHostsShown(
                draft.folds && !open ? draft.preview : draft.markdown,
                kinMessageOutsideMedia(props.choice),
              ),
            )}
            textStyle={styles.nativeTextStyle}
            selectable
          />
        </KinOutsideMediaPlaceContext>
        {draft.folds ? (
          <View className="flex-row">
            <Button
              tone="text"
              size="compact"
              label={open ? KIN_CHOICE_DRAFT_COPY.showLess : KIN_CHOICE_DRAFT_COPY.showAll}
              onPress={() => setOpen(!open)}
            />
          </View>
        ) : null}
      </View>
      {line(draft.after)}
      {draft.open === null ? null : (
        <View className="flex-row">
          <Button
            tone="text"
            size="compact"
            label={KIN_CHOICE_OPEN_LABEL}
            onPress={() => draft.open !== null && props.onOpen(draft.open)}
          />
        </View>
      )}
    </View>
  );
}

function SendFold(props: { readonly send: NonNullable<KinChoiceCardView["send"]> }) {
  const [open, setOpen] = useState(false);
  return (
    <View className="gap-2">
      <View className="flex-row">
        <Button
          tone="text"
          size="compact"
          label={open ? KIN_SEND_COPY.hideAll : KIN_SEND_COPY.readAll}
          onPress={() => setOpen(!open)}
        />
      </View>
      {open ? <SendMessage body={props.send.body} quoted={props.send.quoted} /> : null}
    </View>
  );
}

/**
 * A mail card's To, Cc, Subject and Body, editable in place; its files go as drawn. Sending sends
 * the mail as it stands here; the host checks every field and says what it refused.
 */
function SendEditor(props: {
  readonly draft: KinSendEditDraft;
  readonly busy: boolean;
  readonly problem: string | null;
  readonly onChange: (draft: KinSendEditDraft) => void;
}) {
  const gt = useGT();
  const { draft, busy } = props;
  const addresses = gt`Separate addresses with commas.`;
  const to = gt({ context: "email recipient field" })`To`;
  const subject = gt({ context: "email subject field" })`Subject`;
  const line = (name: "to" | "cc" | "subject", label: string, address: boolean) => (
    <View className="flex-row items-center gap-2 rounded-xl bg-subtle px-3">
      <Text textRole="caption" className="text-foreground-muted">
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        accessibilityHint={address ? addresses : undefined}
        value={draft[name]}
        editable={!busy}
        autoCapitalize={address ? "none" : "sentences"}
        autoCorrect={!address}
        keyboardType={address ? "email-address" : "default"}
        onChangeText={(value) => props.onChange({ ...draft, [name]: value })}
        className="min-h-11 min-w-0 flex-1 font-sans text-base text-foreground"
      />
    </View>
  );
  return (
    <View className="gap-2">
      {line("to", to, true)}
      {line("cc", gt({ context: "email copy-to field" })`Cc`, true)}
      {line("subject", subject, false)}
      <View className="gap-1 rounded-xl bg-subtle px-3 py-2">
        <Text textRole="caption" className="text-foreground-muted">
          {gt({ context: "email body field" })`Message`}
        </Text>
        <TextInput
          accessibilityLabel={gt`Mail message`}
          value={draft.body}
          editable={!busy}
          multiline
          textAlignVertical="top"
          onChangeText={(body) => props.onChange({ ...draft, body })}
          className="max-h-44 min-h-16 font-sans text-base text-foreground"
        />
      </View>
      {props.problem === null ? null : (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          textRole="footnote"
          className="font-t3-medium text-danger-foreground"
        >
          {props.problem}
        </Text>
      )}
    </View>
  );
}

/** An earlier try at this mail may have gone: the closed card's warning, and the tick Confirm needs. */
function SendMayHaveGone(props: {
  readonly line: string;
  /** The card's spoken label says the line; ungrouped (editing, picking From), the line speaks. */
  readonly grouped: boolean;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  return (
    <View className="gap-1.5">
      <Text
        textRole="footnote"
        className="font-t3-medium text-danger-foreground"
        importantForAccessibility={props.grouped ? "no" : "auto"}
        accessibilityElementsHidden={props.grouped}
      >
        {props.line}
      </Text>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: props.checked, disabled: props.disabled }}
        accessibilityLabel={KIN_SEND_CHECKED}
        disabled={props.disabled}
        onPress={() => props.onChange(!props.checked)}
        className="min-h-11 flex-row items-center gap-3 active:opacity-70"
      >
        <SymbolView
          name={props.checked ? "checkmark.circle.fill" : "circle"}
          size={20}
          tintColorClassName={props.checked ? "accent-primary" : "accent-icon-muted"}
          type="monochrome"
        />
        <Text textRole="footnote" className="min-w-0 flex-1 text-foreground">
          {KIN_SEND_CHECKED}
        </Text>
      </Pressable>
    </View>
  );
}

/** The card's picture, such as a logo to confirm, at a bounded size. */
function ChoiceImage(props: {
  readonly environmentId: EnvironmentId;
  readonly image: NonNullable<KinChoiceCardView["image"]>;
}) {
  const { image } = props;
  const resource = {
    _tag: "attachment" as const,
    attachmentId: image.attachmentId,
    fileName: `image.${image.mimeType.split("/")[1]?.replace("svg+xml", "svg") ?? "png"}`,
    mimeType: image.mimeType,
  };
  const uri = useAssetUrl(props.environmentId, resource);
  const refresh = useRefreshAssetUrl(props.environmentId, resource);
  const retried = useRef(false);
  const [failed, setFailed] = useState(false);
  return (
    <View
      className="h-28 items-center justify-center overflow-hidden rounded-xl border border-border p-3"
      style={{ backgroundColor: IMAGE_GROUND }}
    >
      {failed ? (
        <Text textRole="footnote" className="text-center text-white">
          {KIN_CARD_COPY.pictureFailed}
        </Text>
      ) : uri === null ? (
        <AppActivityIndicator />
      ) : (
        <ExpoImage
          source={assetImageSource(props.environmentId, resource, uri)}
          contentFit="contain"
          accessibilityLabel={KIN_CARD_COPY.choicePicture}
          style={{ width: "100%", height: "100%" }}
          onError={() => {
            if (retried.current) return setFailed(true);
            retried.current = true;
            void refresh();
          }}
        />
      )}
    </View>
  );
}

// The feed and dock can both show this card. They must never show different mail drafts.
const reviewState = Atom.family((key: string) =>
  Atom.make<{
    editing: KinSendEditing | null;
    busy: KinSendEditBusy;
    ack: KinSendEditAck | null;
    lesson: string | null;
    why: string | null;
    feedback: string;
    sentRevision: number | null;
  }>({
    editing: kinSendEditHeld(key),
    busy: null,
    ack: null,
    lesson: null,
    why: null,
    feedback: "",
    sentRevision: null,
  }),
);

type KinMembersRead = AsyncResult.AsyncResult<KinChatMembersResult, unknown> | null;
const noMembersAtom: Atom.Atom<KinMembersRead> = Atom.make<KinMembersRead>(null);

/** What a screen reader says when a card's settled line changes: the new line, never on first sight. */
export const kinChoiceSettledSay = (heard: string | null | undefined, line: string | null) =>
  heard === undefined || line === null || line === heard ? null : line;

export const KinChoiceCard = memo(function KinChoiceCard(props: {
  readonly choice: KinChoiceCardView;
  readonly docked?: boolean | undefined;
  /** The card as an ask; its blocks are drawn when this build knows them, and never for a mail. */
  readonly ask?: KinAskView | null;
  readonly environmentId: EnvironmentId;
  readonly viewerPersonId: KinPersonId | null;
  /** Whether the viewer is owner-level, for a settled card's Undo; undefined until known. */
  readonly ownerLevel: boolean | undefined;
  /** After a tap here: a card read by id gets no newer card on a chat's stream. */
  readonly onTapped?: () => void;
  /** In a direct chat, a card for the reader alone doesn't say whom it is for. */
  readonly direct?: boolean | undefined;
  /** The card's chat, whose answer says whether this viewer may take an option that stops an agent. */
  readonly chatId?: KinChatId | null | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { choice, environmentId } = props;
  // A Stop on a card follows the one stopping rule: the group's answer says whether to offer it.
  const membersAtom: Atom.Atom<KinMembersRead> =
    props.chatId != null &&
    props.direct !== true &&
    choice.options.some((option) => option.stopsAgent)
      ? kinClient.chatMembers({ environmentId, input: { chatId: props.chatId } })
      : noMembersAtom;
  const members = useAtomValue(membersAtom);
  const stopOptions = kinCardStopOptions(
    choice.options,
    members === null ? undefined : Option.getOrNull(AsyncResult.value(members))?.canStopAgents,
  );
  const blocks = props.ask?.kind === "blocks" && choice.send === null ? props.ask : null;
  const [filled, setFilled] = useState<KinAskFilled>({});
  const wordsOnTap = blocks === null ? null : kinAskWordsOnTap(blocks);
  const [wordsOpen, setWordsOpen] = useState(false);
  // The shared minute tick: enough to retire an expired card, never a repaint loop.
  const nowMs = useNowMinuteMs();
  const canAct = useAtomValue(kinClient.widgetAction.permissionAtom(environmentId));
  const post = useAtomCommand(kinClient.widgetAction, { reportFailure: false });
  const [taps] = useState(kinChoiceCardTaps);
  const [pending, setPending] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const [switchProblem, setSwitchProblem] = useState<string | null>(null);
  const setSendFrom = useAtomCommand(kinClient.connectionSetSendFrom, { reportFailure: false });
  const canEdit = useAtomValue(kinClient.connectionSendEdited.permissionAtom(environmentId));
  const sendEdited = useAtomCommand(kinClient.connectionSendEdited, { reportFailure: false });
  const saveEdited = useAtomCommand(kinClient.connectionSaveEdited, { reportFailure: false });
  const heldKey = kinSendEditHeldKey(environmentId, props.viewerPersonId, choice.widgetId);
  const atom = reviewState(heldKey);
  const { editing, busy: editBusy, ack, lesson, why, feedback, sentRevision } = useAtomValue(atom);
  const updateReview = (changes: Partial<Atom.Type<typeof atom>>) =>
    appAtomRegistry.set(atom, { ...appAtomRegistry.get(atom), ...changes });
  const setEditing = (next: KinSendEditing | null) => updateReview({ editing: next });
  const setWhy = (text: string | null) => updateReview({ why: text });
  const setFeedback = (text: string) => updateReview({ feedback: text });
  const [sendingFeedback, setSendingFeedback] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const reply = useAtomCommand(kinClient.send, { reportFailure: false });
  const saveInstructions = useAtomCommand(kinClient.instructionsSet, { reportFailure: false });
  const inline = kinChoiceInlineView(choice);
  const decline = inline.actions.decline;
  const sendFeedback = async () => {
    const body = feedback.trim();
    if (busy || !body) return;
    if (!appAtomRegistry.get(kinClient.send.permissionAtom(environmentId)))
      return setFeedbackError(gt`This device can’t send feedback.`);
    setSendingFeedback(true);
    const result = await reply({
      environmentId,
      input: {
        chatId: choice.chatId,
        replyTo: choice.messageId,
        clientMessageId: uuidv4(),
        body,
      },
    });
    setSendingFeedback(false);
    setFeedbackError(
      AsyncResult.isFailure(result)
        ? kinFailure(
            squashAtomCommandFailure(result),
            gt`Couldn’t send feedback.`,
            undefined,
            messages,
          ).text
        : null,
    );
    if (AsyncResult.isSuccess(result)) setFeedback("");
  };
  const saveLesson = async (reason: string) => {
    const failed = gt`Lesson not saved`;
    const chat = appAtomRegistry.get(
      kinClient.chat({ environmentId, input: { chatId: choice.chatId } }),
    );
    const author = Option.getOrNull(AsyncResult.value(chat))?.value.messages.find(
      (message) => message.messageId === choice.messageId,
    )?.author;
    if (
      author?._tag !== "agent" ||
      !appAtomRegistry.get(kinClient.instructionsSet.permissionAtom(environmentId))
    )
      return updateReview({ lesson: failed });
    const input = { orgId: choice.orgId, agentId: author.agentId };
    const instructions = kinClient.instructions({ environmentId, input });
    updateReview({ lesson: gt`Saving lesson…` });
    appAtomRegistry.refresh(instructions);
    const latest = await Effect.runPromiseExit(
      AtomRegistry.getResult(appAtomRegistry, instructions, { suspendOnWaiting: true }).pipe(
        Effect.timeout("10 seconds"),
      ),
    );
    if (Exit.isFailure(latest)) return updateReview({ lesson: failed });
    const note = `- ${reason.replace(/\s+/gu, " ")}`;
    const prior = latest.value.body;
    const body = prior.split("\n").includes(note)
      ? prior
      : [prior.trimEnd(), note].filter(Boolean).join("\n");
    if (body.length > KIN_AGENT_INSTRUCTIONS_MAX) return updateReview({ lesson: failed });
    const result = await saveInstructions({ environmentId, input: { ...input, body } });
    updateReview({
      lesson:
        AsyncResult.isSuccess(result) && result.value.body === body ? gt`Lesson saved` : failed,
    });
  };
  const [lastStatus, setLastStatus] = useState<KinChoiceCardStatus>(null);
  // The try the person ticked they checked the sent mail for; the press reads it when it posts.
  // It counts only while the card's warning names that try (`kinSendTicked`).
  const [ticked, setTicked] = useState<KinSendTry | null>(null);
  const status = visibleKinCardStatus(lastStatus, choice.revision);
  const phase = kinChoicePhase(choice, nowMs);
  // Until the answered card arrives, the tapped option already reads as chosen.
  const sentOption =
    status?.holding === true
      ? choice.options.find((option) => option.id === lastStatus?.optionId)
      : undefined;

  const sentLabel =
    sentRevision === choice.revision
      ? (inline.actions.confirm?.label ?? null)
      : (sentOption?.label ??
        (status?.holding === true
          ? (blocks?.buttons.find((button) => button.id === lastStatus?.optionId)?.label ?? null)
          : null));
  const answered = kinChoiceAnswered(choice, props.viewerPersonId, sentLabel);
  const sendOutcome = choice.send?.outcome;
  const settledLine =
    answered?.text ??
    (sendOutcome == null || sendOutcome.tone === "pending" ? null : sendOutcome.text);
  const heardSettled = useRef<string | null | undefined>(undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the platform screen reader after the change commits
  useEffect(() => {
    const say = kinChoiceSettledSay(heardSettled.current, settledLine);
    heardSettled.current = settledLine;
    if (say !== null) AccessibilityInfo.announceForAccessibility(say);
  }, [settledLine]);
  const cardFold = kinCardFold(answered === null && phase === "open");
  const sendTapOwner = kinSendTapOwner(choice, props.viewerPersonId);
  const editable =
    sendTapOwner === null &&
    answered === null &&
    pending === null &&
    kinSendEditOffered(choice, phase, canAct && canEdit);
  const shownEdit = editable
    ? (editing ?? kinSendEditHeld(heldKey) ?? kinSendEditStart(choice, ack))
    : null;
  const dirty = kinChoiceInlineDirty(inline.content.editable, shownEdit?.draft ?? null);
  // The tick answers the press on screen: the editor's for the words typed, else the card's.
  const warnedView = kinSendEditWarned(choice, shownEdit, new Date(nowMs));
  const checked = kinSendTicked(warnedView, ticked) !== null;
  const controls =
    shownEdit === null
      ? null
      : kinSendEditControls(
          shownEdit,
          choice,
          editBusy,
          editable,
          kinSendCheckPending(warnedView, ticked),
        );
  const busy = switching || pending !== null || editBusy !== null || sendingFeedback;
  const choose = (id: string) => {
    if (busy) return;
    if (id === decline?.id && choice.send !== null && why === null) return setWhy("");
    if (id === inline.actions.confirm?.id && dirty) return void sendEdit();
    void press(id);
  };
  const undone = kinChoiceUndoneLine(choice, props.viewerPersonId, new Date(nowMs));

  const { tick, press, pickFrom, sendEdit, saveEdit, discardEdit, dismiss, undo } =
    kinChoiceCardActions({
      choice,
      environmentId,
      newId: uuidv4,
      taps,
      heldKey,
      state: { pending, switching, editing: shownEdit, editBusy, editable, ticked, nowMs },
      commands: {
        post,
        setSendFrom,
        saveEdited,
        sendEdited: async (args) => {
          const result = await sendEdited(args);
          if (AsyncResult.isSuccess(result)) {
            updateReview({ sentRevision: choice.revision });
            props.onTapped?.();
          }
          return result;
        },
      },
      set: {
        pending: setPending,
        lastStatus: (next) => {
          setLastStatus(next);
          if (next?.behind) props.onTapped?.();
          if (!next?.holding) return;
          if (next.optionId === decline?.id && why?.trim()) void saveLesson(why.trim());
          if (choice.send !== null) {
            kinSendEditHold(heldKey, null);
            updateReview({ why: null, editing: null, feedback: "" });
          }
          props.onTapped?.();
        },
        switching: setSwitching,
        switchProblem: setSwitchProblem,
        editBusy: (value) => updateReview({ busy: value }),
        editing: setEditing,
        ack: (value) => updateReview({ ack: value }),
        ticked: setTicked,
      },
    });
  const leave = useEffectEvent(() => {
    if (appAtomRegistry.get(atom).busy !== null) return;
    if (kinSendEditLeaveSaves(shownEdit, editBusy, editable)) void saveEdit(true);
    else if (shownEdit !== null && kinSendEditUnsaved(shownEdit))
      kinSendEditHold(heldKey, shownEdit);
  });
  const navigation = useNavigation();
  const openMade = (open: KinChoiceOpen) => {
    const target = { environmentId: String(environmentId), orgId: String(choice.orgId) };
    if (open.subscriptions === true) navigation.navigate("KinSubscriptions", target);
    else navigation.navigate("KinList", { ...target, list: open.list });
  };
  const made = choice.outcome?.open ?? null;
  const editorOpen = editing !== null && editable;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- unsaved words are kept when the app goes to the background, the chat loses focus or is left.
  useEffect(() => {
    if (!editorOpen) return;
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "background") leave();
    });
    // Opening another chat or a task from this one keeps this screen mounted, out of focus.
    const blurred = navigation.addListener("blur", () => leave());
    return () => {
      subscription.remove();
      blurred();
      leave();
    };
  }, [editorOpen, navigation]);
  const edited = kinSendEditedLine(choice, props.viewerPersonId);
  const decided = kinChoiceDecidedLine(choice, props.viewerPersonId);
  /** An ask's submit sends what its fields hold, files uploaded first; its other buttons are options. */
  const tapAsk = async (
    view: Extract<KinAskView, { kind: "blocks" }>,
    button: KinAskButtonView,
  ) => {
    if (button.does !== "submit") {
      await press(button.id);
      return;
    }
    if (pending !== null) return;
    const revision = choice.revision;
    const where = { ask: view.ask, environmentId, orgId: choice.orgId, widgetId: choice.widgetId };
    setPending(button.id);
    setLastStatus(null);
    const files = await uploadKinAskFiles(where);
    if (!files.ok) {
      setPending(null);
      setLastStatus({
        revision,
        optionId: button.id,
        notice: { kind: "error", text: files.text },
        holding: false,
      });
      return;
    }
    const outcome = await createKinCardActions<KinChoiceCardView, string>({
      newId: uuidv4,
      toInput: (card, buttonId, id) =>
        kinAskTapInput(
          card,
          view,
          view.buttons.find((one) => one.id === buttonId) ?? button,
          { ...filled, ...files.filled },
          id,
        ),
      failureNotice: kinChoiceFailureNotice,
      post: async (input) => {
        const result = await post({ environmentId, input });
        return AsyncResult.isFailure(result)
          ? { ok: false, cause: squashAtomCommandFailure(result) }
          : { ok: true };
      },
    })(choice, button.id);
    setPending(null);
    if (outcome.status === "ignored") return;
    setLastStatus(
      outcome.status === "failed"
        ? {
            revision,
            optionId: button.id,
            notice: outcome.notice,
            holding: false,
            ...(outcome.behind === true ? { behind: true } : {}),
          }
        : { revision, optionId: button.id, notice: null, holding: true },
    );
    if (outcome.status !== "failed") clearKinAskFiles(where);
    props.onTapped?.();
  };

  const fromPicker =
    sendTapOwner === null &&
    choice.send !== null &&
    phase === "open" &&
    canAct &&
    answered === null &&
    choice.send.fromChoices.length > 1
      ? { busy, problem: switchProblem, pick: (id: string) => void pickFrom(id) }
      : null;

  const dismissible =
    sendTapOwner === null && canAct && kinChoiceDismissible(choice, phase, props.viewerPersonId);
  const dismissed = kinChoiceDismissedLine(choice, props.viewerPersonId);

  const dismissing = pending !== null && choice.options.every((option) => option.id !== pending);
  const files = useKinAskFiles({
    ask: blocks?.ask ?? [],
    environmentId,
    orgId: choice.orgId,
    widgetId: choice.widgetId,
  });
  const noticeLine = (said: KinCardNotice | null | undefined) =>
    said == null ? null : (
      <Text
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        textRole="footnote"
        className={cn(
          "font-t3-medium",
          said.kind === "stale" ? "text-warning-foreground" : "text-danger-foreground",
        )}
      >
        {said.text}
      </Text>
    );
  const notice = noticeLine(status?.notice);
  // An open ask's status sits under its buttons; a settled one's after what became of it.
  const openAsk = blocks !== null && answered === null && phase !== "expired" && canAct;
  const undoOffer = kinChoiceUndoOffer(
    choice,
    { ownerLevel: props.ownerLevel, canAct },
    { pending, status },
  );

  const undoButton =
    dismissed?.undo && canAct ? (
      <Button
        label={KIN_CHOICE_DISMISS_COPY.undo}
        accessibilityLabel={KIN_CHOICE_DISMISS_COPY.undoName}
        tone="text"
        size="compact"
        loading={dismissing}
        disabled={pending !== null}
        onPress={() => void dismiss(true)}
      />
    ) : undoOffer === null ? null : (
      <Button
        label={undoOffer.label}
        accessibilityHint={undoOffer.line}
        tone="text"
        size="compact"
        loading={undoOffer.busy}
        disabled={undoOffer.disabled}
        onPress={() => void undo()}
      />
    );

  const ended =
    blocks !== null && phase !== "dismissed" && (answered !== null || phase === "expired")
      ? kinAskEnded(
          blocks,
          props.viewerPersonId,
          {
            answer:
              choice.answer !== null
                ? { label: choice.answer.label, personId: choice.answer.personId }
                : sentLabel !== null && props.viewerPersonId !== null
                  ? { label: sentLabel, personId: props.viewerPersonId }
                  : null,
            outcome:
              choice.outcome === null
                ? null
                : { text: choice.outcome.text, refused: choice.outcome.refused },
            closedLine: kinChoiceClosedLine(choice, props.viewerPersonId, new Date(nowMs)),
          },
          messages,
        )
      : null;
  const question = blocks?.question ?? choice.question;
  const openForViewer =
    phase === "open" &&
    answered === null &&
    canAct &&
    sendTapOwner === null &&
    status?.behind !== true;
  const canReply =
    props.viewerPersonId !== null &&
    choice.awaiting.includes(props.viewerPersonId) &&
    blocks?.mayTap !== false;
  const declining = why !== null && decline !== null;
  const prompt = declining ? messages(KIN_CHOICE_INLINE_COPY.why) : gt`Reply in chat`;
  const submit = () => (declining ? choose(decline.id) : void sendFeedback());
  const grouped = fromPicker === null && shownEdit === null && choice.draft?.open == null;
  return (
    <KinReviewStatusLine
      choice={choice}
      viewerPersonId={props.viewerPersonId}
      now={new Date(nowMs)}
      question={question}
      outcome={undone ?? ended?.outcome ?? null}
      undo={undoButton}
      lesson={lesson}
      notice={phase === "open" ? null : noticeLine(undoOffer?.notice ?? status?.notice)}
    >
      <View
        className={
          props.docked
            ? "gap-2 px-3 pb-2"
            : "gap-2 rounded-[20px] border border-border bg-card-alt p-3"
        }
      >
        <ReviewBody docked={props.docked === true}>
          <View
            // Grouped for VoiceOver, except around Change, the editor or a draft's Open: a group hides them.
            accessible={grouped}
            accessibilityLabel={kinChoiceAccessibilityLabel(
              choice,
              answered?.text ?? null,
              edited,
              {
                message: true,
              },
            )}
            className="gap-1.5"
          >
            {blocks === null ||
            !kinAskForShown(
              blocks.addressedTo,
              props.viewerPersonId,
              props.direct === true,
            ) ? null : (
              <KinAskFor
                addressedTo={blocks.addressedTo}
                environmentId={environmentId}
                orgId={choice.orgId}
                viewerPersonId={props.viewerPersonId}
              />
            )}
            {choice.askedBy === null ? null : (
              <Text textRole="footnote" className="text-foreground-secondary">
                {choice.askedBy}
              </Text>
            )}
            <KinAddressSentence
              text={question}
              textRole="headline"
              className="font-t3-bold text-foreground"
            />
            {blocks !== null ? (
              <KinAskShows show={blocks.show} fold={cardFold} />
            ) : choice.send !== null ? (
              <SendDetail
                send={choice.send}
                edited={edited}
                pickFrom={fromPicker}
                editor={
                  shownEdit === null ? null : (
                    <SendEditor
                      draft={shownEdit.draft}
                      busy={busy}
                      problem={shownEdit.problem}
                      onChange={(draft) => setEditing({ ...shownEdit, draft })}
                    />
                  )
                }
              />
            ) : choice.draft !== null ? (
              <ChoiceDraft
                draft={choice.draft}
                choice={choice}
                environmentId={environmentId}
                onOpen={(open) =>
                  navigation.navigate("KinDoc", {
                    environmentId: String(environmentId),
                    orgId: String(choice.orgId),
                    doc: open.key,
                    v: String(open.version),
                  })
                }
              />
            ) : choice.detail === null ? null : (
              <KinFoldText text={choice.detail} fold={cardFold}>
                {(shown) => (
                  <Text textRole="footnote" className="text-foreground-secondary">
                    {shown}
                  </Text>
                )}
              </KinFoldText>
            )}
          </View>
          {choice.send !== null && shownEdit === null && choice.send.folds ? (
            <SendFold send={choice.send} />
          ) : null}
          {choice.image === null ? null : (
            <ChoiceImage environmentId={environmentId} image={choice.image} />
          )}
        </ReviewBody>
        {sendTapOwner !== null ||
        warnedView.send?.mayHaveGone == null ||
        answered !== null ||
        phase !== "open" ? null : (
          <SendMayHaveGone
            line={warnedView.send.mayHaveGone.line}
            grouped={grouped}
            checked={checked}
            disabled={!canAct || pending !== null || editBusy !== null}
            onChange={tick}
          />
        )}
        {ended !== null || answered !== null || phase !== "open" ? (
          <>
            {phase === "open" ? notice : null}
            <Text textRole="footnote" className="font-t3-medium text-foreground-secondary">
              {ended?.outcome ??
                answered?.text ??
                dismissed?.text ??
                (phase === "expired"
                  ? kinChoiceClosedLine(choice, props.viewerPersonId, new Date(nowMs))
                  : null)}
            </Text>
            {made === null ? null : (
              <Button
                tone="text"
                size="compact"
                label={KIN_CHOICE_OPEN_LABEL}
                onPress={() => openMade(made)}
              />
            )}
            {phase === "open" ? null : <AuditTime choice={choice} environmentId={environmentId} />}
          </>
        ) : sendTapOwner !== null ? (
          <SendTapOwnerLine
            personId={sendTapOwner}
            environmentId={environmentId}
            orgId={choice.orgId}
          />
        ) : !canAct ? (
          <Text textRole="footnote" className="text-foreground-muted">
            {KIN_DEVICE_COPY.cantAct("phone", "answer")}
          </Text>
        ) : blocks !== null ? (
          <>
            {notice}
            {status?.behind === true ? null : (
              <>
                <KinAskInputs
                  ask={wordsOnTap === null ? blocks.ask : []}
                  filled={filled}
                  disabled={pending !== null || !blocks.mayTap}
                  environmentId={environmentId}
                  orgId={choice.orgId}
                  widgetId={choice.widgetId}
                  onFill={(id, value) => setFilled((current) => ({ ...current, [id]: value }))}
                />
                {files === null ? null : (
                  <Text
                    textRole="footnote"
                    accessibilityLiveRegion="polite"
                    className={cn(
                      "px-1",
                      files === "uploading" ? "text-foreground-muted" : "text-danger-foreground",
                    )}
                  >
                    {files === "uploading"
                      ? messages(KIN_ASK_FILE_UPLOADING)
                      : gt`The file didn't upload: ${{ reason: files.failed }} Answering tries it again.`}
                  </Text>
                )}
                {!kinAskSharedShown(props.direct, blocks.mayTap) ? null : (
                  <Text textRole="footnote" className="px-1 text-foreground-muted">
                    {messages(KIN_ASK_SHARED_COPY)}
                  </Text>
                )}
                <KinAskButtons
                  buttons={blocks.buttons}
                  pending={pending}
                  disabled={files === "uploading"}
                  opens={wordsOnTap === null ? null : { buttonId: wordsOnTap.button.id }}
                  onTap={(button) => {
                    if (button.id === wordsOnTap?.button.id) return setWordsOpen((open) => !open);
                    if (button.main) kinHaptics.confirm();
                    else kinHaptics.selection();
                    void tapAsk(blocks, button);
                  }}
                >
                  {wordsOnTap === null || !wordsOpen ? null : (
                    <KinAskWordsBox
                      label={wordsOnTap.input.label}
                      value={filled[wordsOnTap.input.id] ?? ""}
                      sending={pending === wordsOnTap.button.id}
                      onChange={(value) =>
                        setFilled((current) => ({ ...current, [wordsOnTap.input.id]: value }))
                      }
                      onCancel={() => setWordsOpen(false)}
                      onSend={() => {
                        kinHaptics.confirm();
                        void tapAsk(blocks, wordsOnTap.button);
                      }}
                    />
                  )}
                </KinAskButtons>
              </>
            )}
            {blocks.status === null ? null : (
              <Text textRole="footnote" className="text-foreground-muted">
                {blocks.status}
              </Text>
            )}
          </>
        ) : (
          <>
            {notice}
            {status?.behind ? null : (
              <View className="flex-row flex-wrap items-center gap-2">
                {stopOptions.map((option) => {
                  const confirm = option.id === inline.actions.confirm?.id;
                  const negative = choice.send !== null && option.id === decline?.id;
                  if (declining && negative) return null;
                  return (
                    <Button
                      key={option.id}
                      tone={confirm ? "primary" : "outline"}
                      size="compact"
                      label={
                        confirm && dirty
                          ? messages(KIN_CHOICE_INLINE_COPY.confirmEdits)
                          : negative
                            ? gt`Decline`
                            : option.label
                      }
                      accessibilityHint={option.action ?? "Sends this as your reply"}
                      loading={pending === option.id || (confirm && editBusy === "sending")}
                      disabled={
                        busy ||
                        declining ||
                        (confirm && dirty
                          ? controls?.send.disabled
                          : kinSendCheckPending(choice, ticked, option.id))
                      }
                      onPress={() => {
                        if (confirm) kinHaptics.confirm();
                        else kinHaptics.selection();
                        choose(option.id);
                      }}
                    />
                  );
                })}
                {dirty && controls !== null && !declining ? (
                  <>
                    <Button
                      label={controls.save.label}
                      tone="text"
                      size="compact"
                      disabled={busy || controls.save.disabled}
                      onPress={() => void saveEdit(true)}
                    />
                    <Button
                      label={controls.discard.label}
                      tone="text"
                      size="compact"
                      disabled={busy}
                      onPress={() => void discardEdit()}
                    />
                  </>
                ) : null}
              </View>
            )}
          </>
        )}
        {openForViewer && (declining || (canReply && !wordsOpen)) ? (
          <>
            <View className="flex-row flex-wrap items-center gap-2">
              <View className="flex-row items-center gap-1">
                {declining ? null : <View className="h-px w-3 bg-border" />}
                <Text textRole="footnote" className="text-foreground-muted">
                  {declining ? prompt : gt`Or`}
                </Text>
                {declining ? null : <View className="h-px w-3 bg-border" />}
              </View>
              <TextInput
                accessibilityLabel={prompt}
                value={why ?? feedback}
                editable={!busy}
                placeholder={declining ? messages(KIN_CHOICE_INLINE_COPY.whyHint) : prompt}
                className="min-h-11 min-w-24 flex-1 rounded-xl bg-subtle px-3 font-sans text-base text-foreground"
                onChangeText={declining ? setWhy : setFeedback}
                onSubmitEditing={submit}
                returnKeyType="send"
                maxLength={declining ? 240 : 1000}
              />
              <Button
                label={declining ? gt`Decline` : gt`Send`}
                tone="outline"
                size="compact"
                loading={sendingFeedback || (declining && pending === decline.id)}
                disabled={busy || (!declining && !feedback.trim())}
                onPress={submit}
              />
              {declining ? (
                <Button
                  label={gt`Back`}
                  tone="text"
                  size="compact"
                  disabled={busy}
                  onPress={() => setWhy(null)}
                />
              ) : null}
            </View>
            {feedbackError && !declining ? (
              <Text
                accessibilityRole="alert"
                textRole="footnote"
                className="text-danger-foreground"
              >
                {feedbackError}
              </Text>
            ) : null}
          </>
        ) : null}
        {openForViewer && dismissible ? (
          <Button
            label={KIN_CHOICE_DISMISS_COPY.dismiss}
            accessibilityLabel={KIN_CHOICE_DISMISS_COPY.dismissName}
            tone="text"
            size="compact"
            loading={dismissing}
            disabled={busy}
            onPress={() => void dismiss()}
          />
        ) : null}
        {decided === null ? null : (
          <Text textRole="footnote" className="text-foreground-muted">
            {decided}
          </Text>
        )}
        {props.ask?.told == null ? null : (
          <Text textRole="footnote" className="text-foreground-muted">
            {props.ask.told}
          </Text>
        )}
        {blocks?.status == null || openAsk ? null : (
          <Text textRole="footnote" className="text-foreground-muted">
            {blocks.status}
          </Text>
        )}
        {undone === null && undoOffer === null ? null : (
          <Text textRole="footnote" className="text-foreground-muted">
            {undone ?? undoOffer?.line}
          </Text>
        )}
      </View>
    </KinReviewStatusLine>
  );
});

function ReviewBody(props: { readonly docked: boolean; readonly children: ReactNode }) {
  return props.docked ? (
    <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" className="max-h-44">
      {props.children}
    </ScrollView>
  ) : (
    props.children
  );
}

function AuditTime({
  choice,
  environmentId,
}: {
  readonly choice: KinChoiceCardView;
  readonly environmentId: EnvironmentId;
}) {
  const chat = useAtomValue(kinClient.chat({ environmentId, input: { chatId: choice.chatId } }));
  const widget = Option.getOrNull(AsyncResult.value(chat))?.value.widgets.find(
    (one) => one.widgetId === choice.widgetId,
  );
  const at =
    widget?.closedAt ??
    choice.dismissed?.atMs ??
    choice.lapsed?.atMs ??
    (choice.answer !== null || choice.closed ? widget?.updatedAt : choice.expiresAtMs);
  return at == null || at === Number.POSITIVE_INFINITY ? null : (
    <Text textRole="footnote" className="text-foreground-muted">
      {new Date(at).toLocaleString()}
    </Text>
  );
}

/** Plain line shown to an owner reading a teammate's open email-approval card in a shared chat. */
function SendTapOwnerLine(props: {
  readonly personId: KinPersonId;
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
}) {
  const messages = useMessages();
  const people = useAtomValue(
    kinClient.people({ environmentId: props.environmentId, input: { orgId: props.orgId } }),
  );
  const name = Option.getOrNull(AsyncResult.value(people))?.people.find(
    (person) => person.personId === props.personId,
  )?.displayName;
  return (
    <Text textRole="footnote" className="font-t3-medium text-foreground-secondary">
      {messages(
        name !== undefined
          ? KIN_SEND_TAP_OWNER_COPY.onlyPerson(name)
          : KIN_SEND_TAP_OWNER_COPY.onlyMailboxOwner,
      )}
    </Text>
  );
}
