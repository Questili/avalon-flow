import { AVALON_DEVICE_COPY } from "@t3tools/client-runtime/avalon/avalonDevice";
import { avalonCardFold } from "@t3tools/client-runtime/avalon/avalonFold";
import { AvalonFoldText } from "../components/AvalonFold";
import { AvalonFeedReveal } from "../components/avalonFeedReveal";
import { AVALON_CARD_COPY } from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import { avalonBodyMarkdown } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import {
  avalonLinkHostsShown,
  avalonMessageOutsideMedia,
} from "@t3tools/client-runtime/avalon/avalonOutsideMedia";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import type {
  EnvironmentId,
  AvalonChatId,
  AvalonChatMembersResult,
  AvalonOrgId,
  AvalonPersonId,
  AvalonSendTry,
} from "@t3tools/contracts";
import { Image as ExpoImage } from "expo-image";
import {
  clearAvalonAsk,
  fillAvalonAsk,
  avalonAskAnswerAtom,
  avalonAskSend,
} from "@t3tools/client-runtime/avalon/avalonAskAnswer";
import {
  avalonAskEnded,
  avalonAskForShown,
  AVALON_ASK_SHARED_COPY,
  avalonAskSharedShown,
  avalonAskWordsOnTap,
  type AvalonAskButtonView,
  type AvalonAskView,
} from "@t3tools/client-runtime/avalon/avalonAskBlocks";
import { avalonCardStopOptions } from "@t3tools/client-runtime/avalon/avalonStopDialog";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import {
  Fragment,
  memo,
  use,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ComponentProps,
  type ComponentRef,
  type ReactNode,
} from "react";
import { AccessibilityInfo, AppState, Pressable, ScrollView, TextInput, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { cn } from "../../../lib/cn";
import { AvalonOutsideMediaPlaceContext } from "../components/avalonOutsidePlace";
import { appAtomRegistry } from "../../../state/atom-registry";
import { AvalonReviewStatusLine } from "../components/AvalonReviewStatusLine";
import { SelectableMarkdownText } from "../../../native/SelectableMarkdownText";
import { useMarkdownPreviewStyles } from "../../files/FileMarkdownPreview";
import { assetImageSource } from "../../../lib/assetImageSource";
import { useNowMinuteMs } from "../../../lib/clock";
import { uuidv4 } from "../../../lib/uuid";
import { useAssetUrl, useRefreshAssetUrl } from "../../../state/assets";
import { useAtomCommand } from "../../../state/use-atom-command";
import { AvalonAddressSentence } from "../components/AvalonSenderAddress";
import { avalonHaptics } from "../avalonHaptics";
import { avalonClient } from "../state/avalonClient";
import {
  avalonAddressPieces,
  avalonChoiceCardActions,
  avalonChoiceCardTaps,
  avalonChoiceAccessibilityLabel,
  avalonChoiceAnswered,
  avalonChoiceDecidedLine,
  avalonChoicePhase,
  avalonChoiceUndoneLine,
  avalonChoiceUndoOffer,
  AVALON_CHOICE_DISMISS_COPY,
  avalonChoiceDismissedLine,
  avalonChoiceClosedLine,
  avalonChoiceDismissible,
  avalonChoiceInlineView,
  avalonChoiceInlineDirty,
  AVALON_CHOICE_INLINE_COPY,
  avalonChoiceLessonLine,
  avalonSendEditControls,
  avalonSendEditedLine,
  avalonSendEditHeld,
  avalonSendEditHeldKey,
  avalonSendEditHold,
  avalonSendEditLeaveSaves,
  avalonSendEditOffered,
  avalonSendEditStart,
  avalonSendEditUnsaved,
  avalonSendEditWarned,
  avalonSendCheckPending,
  avalonSendTapOwner,
  avalonSendTicked,
  AVALON_SEND_CHECKED,
  AVALON_SEND_COPY,
  AVALON_SEND_CALL_COPY,
  AVALON_SEND_TAP_OWNER_COPY,
  AVALON_CHOICE_DRAFT_COPY,
  AVALON_CHOICE_OPEN_LABEL,
  type AvalonChoiceDraftView,
  type AvalonChoiceOpen,
  type AvalonSendEditBusy,
  type AvalonChoiceCardStatus,
  type AvalonChoiceCardView,
  type AvalonSendEditDraft,
  type AvalonSendEditAck,
  type AvalonSendEditing,
} from "@t3tools/client-runtime/avalon/avalonChoicePresentation";
import {
  type AvalonCardNotice,
  visibleAvalonCardStatus,
} from "@t3tools/client-runtime/avalon/avalonDeferralPresentation";
import {
  clearAvalonAskFiles,
  AvalonAskButtons,
  AvalonAskFor,
  AvalonAskInputs,
  AvalonAskShows,
  AvalonAskWordsBox,
  uploadAvalonAskFiles,
  AVALON_ASK_FILE_UPLOADING,
  useAvalonAskFiles,
} from "./AvalonAskBlocks";

// A mid grey: a white logo and a black one both stand out on it, in light and dark themes.
const IMAGE_GROUND = "#8c8c8c";

/** The From chip replaces the address only while it can be switched. */
function SendLines(props: {
  readonly lines: NonNullable<AvalonChoiceCardView["send"]>["lines"];
  readonly fromAction?: ReactNode;
}) {
  if (props.lines.length === 0) return null;
  return (
    <View className="gap-2 rounded-xl border border-border px-3.5 py-3">
      {props.lines.map((line, index) => (
        <View
          key={line.label}
          className={cn(
            "flex-row items-baseline gap-3",
            index > 0 && "border-t border-border-subtle pt-2",
          )}
        >
          {line.label === "From" && props.fromAction != null ? (
            props.fromAction
          ) : (
            <>
              <Text textRole="footnote" className="w-16 shrink-0 text-foreground-muted">
                {line.label}{" "}
              </Text>
              <Text textRole="footnote" className="min-w-0 flex-1 text-foreground">
                {avalonAddressPieces(line.value).join("​")}
              </Text>
            </>
          )}
        </View>
      ))}
    </View>
  );
}

type SendCallView = NonNullable<NonNullable<AvalonChoiceCardView["send"]>["call"]>;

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
            {m(AVALON_SEND_CALL_COPY.moreBelow)} ↓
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
    <View className="rounded-xl bg-subtle px-3.5 py-3">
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
  readonly send: NonNullable<AvalonChoiceCardView["send"]>;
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
                {send.from[0]?.label} {avalonAddressPieces(send.from[0]?.value ?? "").join("​")}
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
  readonly draft: AvalonChoiceDraftView;
  readonly choice: AvalonChoiceCardView;
  readonly environmentId: EnvironmentId;
  readonly onOpen: (open: NonNullable<AvalonChoiceDraftView["open"]>) => void;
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
        <AvalonOutsideMediaPlaceContext
          value={{
            place: avalonMessageOutsideMedia(props.choice),
            environmentId: props.environmentId,
          }}
        >
          <SelectableMarkdownText
            markdown={avalonBodyMarkdown(
              avalonLinkHostsShown(
                draft.folds && !open ? draft.preview : draft.markdown,
                avalonMessageOutsideMedia(props.choice),
              ),
            )}
            textStyle={styles.nativeTextStyle}
            selectable
          />
        </AvalonOutsideMediaPlaceContext>
        {draft.folds ? (
          <View className="flex-row">
            <Button
              tone="text"
              size="compact"
              label={open ? AVALON_CHOICE_DRAFT_COPY.showLess : AVALON_CHOICE_DRAFT_COPY.showAll}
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
            label={AVALON_CHOICE_OPEN_LABEL}
            onPress={() => draft.open !== null && props.onOpen(draft.open)}
          />
        </View>
      )}
    </View>
  );
}

function SendFold(props: { readonly send: NonNullable<AvalonChoiceCardView["send"]> }) {
  const [open, setOpen] = useState(false);
  return (
    <View className="gap-2">
      <View className="flex-row">
        <Button
          tone="text"
          size="compact"
          label={open ? AVALON_SEND_COPY.hideAll : AVALON_SEND_COPY.readAll}
          onPress={() => setOpen(!open)}
        />
      </View>
      {open ? <SendMessage body={props.send.body} quoted={props.send.quoted} /> : null}
    </View>
  );
}

/** A labelled field on a mail card, kept above the chat's keyboard while it is typed in and grows. */
function SendField({
  label,
  className,
  ...input
}: ComponentProps<typeof TextInput> & { readonly label: string; readonly className: string }) {
  const reveal = use(AvalonFeedReveal);
  const box = useRef<ComponentRef<typeof View>>(null);
  const [typing, setTyping] = useState(false);
  const show = () => {
    if (box.current !== null) reveal(box.current);
  };
  return (
    <View ref={box} className={className} onLayout={typing ? show : undefined}>
      <Text textRole="caption" className="text-foreground-muted">
        {label}
      </Text>
      <TextInput
        {...input}
        onFocus={() => {
          setTyping(true);
          show();
        }}
        onBlur={() => setTyping(false)}
        className={
          input.multiline
            ? "max-h-44 min-h-16 font-sans text-base text-foreground"
            : "min-h-11 min-w-0 flex-1 font-sans text-base text-foreground"
        }
      />
    </View>
  );
}

/**
 * A mail card's To, Cc, Subject and Body, editable in place; its files go as drawn. Sending sends
 * the mail as it stands here; the host checks every field and says what it refused.
 */
function SendEditor(props: {
  readonly draft: AvalonSendEditDraft;
  readonly busy: boolean;
  readonly problem: string | null;
  readonly onChange: (draft: AvalonSendEditDraft) => void;
}) {
  const gt = useGT();
  const { draft, busy } = props;
  const addresses = gt`Separate addresses with commas.`;
  const to = gt({ context: "email recipient field" })`To`;
  const subject = gt({ context: "email subject field" })`Subject`;
  const line = (name: "to" | "cc" | "subject", label: string, address: boolean) => (
    <SendField
      label={label}
      className="flex-row items-center gap-2 rounded-xl bg-subtle px-3"
      accessibilityLabel={label}
      accessibilityHint={address ? addresses : undefined}
      value={draft[name]}
      editable={!busy}
      autoCapitalize={address ? "none" : "sentences"}
      autoCorrect={!address}
      keyboardType={address ? "email-address" : "default"}
      onChangeText={(value) => props.onChange({ ...draft, [name]: value })}
    />
  );
  return (
    <View className="gap-2">
      {line("to", to, true)}
      {line("cc", gt({ context: "email copy-to field" })`Cc`, true)}
      {line("subject", subject, false)}
      <SendField
        label={gt({ context: "email body field" })`Message`}
        className="gap-1 rounded-xl bg-subtle px-3 py-2"
        accessibilityLabel={gt`Mail message`}
        value={draft.body}
        editable={!busy}
        multiline
        textAlignVertical="top"
        onChangeText={(body) => props.onChange({ ...draft, body })}
      />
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
        accessibilityLabel={AVALON_SEND_CHECKED}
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
          {AVALON_SEND_CHECKED}
        </Text>
      </Pressable>
    </View>
  );
}

/** The card's picture, such as a logo to confirm, at a bounded size. */
function ChoiceImage(props: {
  readonly environmentId: EnvironmentId;
  readonly image: NonNullable<AvalonChoiceCardView["image"]>;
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
          {AVALON_CARD_COPY.pictureFailed}
        </Text>
      ) : uri === null ? (
        <AppActivityIndicator />
      ) : (
        <ExpoImage
          source={assetImageSource(props.environmentId, resource, uri)}
          contentFit="contain"
          accessibilityLabel={AVALON_CARD_COPY.choicePicture}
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
    editing: AvalonSendEditing | null;
    busy: AvalonSendEditBusy;
    ack: AvalonSendEditAck | null;
    lesson: string | null;
    why: string | null;
    feedback: string;
    sentRevision: number | null;
  }>({
    editing: avalonSendEditHeld(key),
    busy: null,
    ack: null,
    lesson: null,
    why: null,
    feedback: "",
    sentRevision: null,
  }),
);

type AvalonMembersRead = AsyncResult.AsyncResult<AvalonChatMembersResult, unknown> | null;
const noMembersAtom: Atom.Atom<AvalonMembersRead> = Atom.make<AvalonMembersRead>(null);

/** What a screen reader says when a card's settled line changes: the new line, never on first sight. */
export const avalonChoiceSettledSay = (heard: string | null | undefined, line: string | null) =>
  heard === undefined || line === null || line === heard ? null : line;

export const AvalonChoiceCard = memo(function AvalonChoiceCard(props: {
  readonly choice: AvalonChoiceCardView;
  /** The card as an ask; its blocks are drawn when this build knows them, and never for a mail. */
  readonly ask?: AvalonAskView | null;
  readonly environmentId: EnvironmentId;
  readonly viewerPersonId: AvalonPersonId | null;
  /** Whether the viewer is owner-level, for a settled card's Undo; undefined until known. */
  readonly ownerLevel: boolean | undefined;
  /** After a tap here: a card read by id gets no newer card on a chat's stream. */
  readonly onTapped?: () => void;
  /** In a direct chat, a card for the reader alone doesn't say whom it is for. */
  readonly direct?: boolean | undefined;
  /** The card's chat, whose answer says whether this viewer may take an option that stops an agent. */
  readonly chatId?: AvalonChatId | null | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { choice, environmentId } = props;
  // A Stop on a card follows the one stopping rule: the group's answer says whether to offer it.
  const membersAtom: Atom.Atom<AvalonMembersRead> =
    props.chatId != null &&
    props.direct !== true &&
    choice.options.some((option) => option.stopsAgent)
      ? avalonClient.chatMembers({ environmentId, input: { chatId: props.chatId } })
      : noMembersAtom;
  const members = useAtomValue(membersAtom);
  const stopOptions = avalonCardStopOptions(
    choice.options,
    members === null ? undefined : Option.getOrNull(AsyncResult.value(members))?.canStopAgents,
  );
  const blocks = props.ask?.kind === "blocks" && choice.send === null ? props.ask : null;
  const heldKey = avalonSendEditHeldKey(environmentId, props.viewerPersonId, choice.widgetId);
  const { filled } = useAtomValue(avalonAskAnswerAtom(heldKey));
  const fill = (id: string, value: string) => fillAvalonAsk(appAtomRegistry, heldKey, id, value);
  const wordsOnTap = blocks === null ? null : avalonAskWordsOnTap(blocks);
  const [wordsOpen, setWordsOpen] = useState(
    () => wordsOnTap !== null && (filled[wordsOnTap.input.id] ?? "").trim() !== "",
  );
  // The shared minute tick: enough to retire an expired card, never a repaint loop.
  const nowMs = useNowMinuteMs();
  const canAct = useAtomValue(avalonClient.widgetAction.permissionAtom(environmentId));
  const post = useAtomCommand(avalonClient.widgetAction, { reportFailure: false });
  const [taps] = useState(avalonChoiceCardTaps);
  const [pending, setPending] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const [switchProblem, setSwitchProblem] = useState<string | null>(null);
  const setSendFrom = useAtomCommand(avalonClient.connectionSetSendFrom, { reportFailure: false });
  const canEdit = useAtomValue(avalonClient.connectionSendEdited.permissionAtom(environmentId));
  const sendEdited = useAtomCommand(avalonClient.connectionSendEdited, { reportFailure: false });
  const saveEdited = useAtomCommand(avalonClient.connectionSaveEdited, { reportFailure: false });
  const atom = reviewState(heldKey);
  const { editing, busy: editBusy, ack, lesson, why, sentRevision } = useAtomValue(atom);
  const updateReview = (changes: Partial<Atom.Type<typeof atom>>) =>
    appAtomRegistry.set(atom, { ...appAtomRegistry.get(atom), ...changes });
  const setEditing = (next: AvalonSendEditing | null) => updateReview({ editing: next });
  const setWhy = (text: string | null) => updateReview({ why: text });
  const saveInstructions = useAtomCommand(avalonClient.instructionsAppendLine, {
    reportFailure: false,
  });
  const inline = avalonChoiceInlineView(choice);
  const decline = inline.actions.decline;
  const saveLesson = async (reason: string) => {
    const failed = messages(AVALON_CHOICE_INLINE_COPY.lessonFailed);
    const chat = appAtomRegistry.get(
      avalonClient.chat({ environmentId, input: { chatId: choice.chatId } }),
    );
    const author = Option.getOrNull(AsyncResult.value(chat))?.value.messages.find(
      (message) => message.messageId === choice.messageId,
    )?.author;
    if (
      author?._tag !== "agent" ||
      !appAtomRegistry.get(avalonClient.instructionsAppendLine.permissionAtom(environmentId))
    )
      return updateReview({ lesson: failed });
    const input = { orgId: choice.orgId, agentId: author.agentId };
    const note = avalonChoiceLessonLine(reason);
    if (note === null) return updateReview({ lesson: failed });
    updateReview({ lesson: messages(AVALON_CHOICE_INLINE_COPY.lessonSaving) });
    const result = await saveInstructions({
      environmentId,
      input: { ...input, line: note },
    });
    updateReview({
      lesson:
        AsyncResult.isSuccess(result) && result.value.body.split("\n").includes(note)
          ? messages(AVALON_CHOICE_INLINE_COPY.lessonSaved)
          : failed,
    });
  };
  const [lastStatus, setLastStatus] = useState<AvalonChoiceCardStatus>(null);
  // The try the person ticked they checked the sent mail for; the press reads it when it posts.
  // It counts only while the card's warning names that try (`avalonSendTicked`).
  const [ticked, setTicked] = useState<AvalonSendTry | null>(null);
  const status = visibleAvalonCardStatus(lastStatus, choice.revision);
  const phase = avalonChoicePhase(choice, nowMs);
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
  const answered = avalonChoiceAnswered(choice, props.viewerPersonId, sentLabel);
  const sendOutcome = choice.send?.outcome;
  const settledLine =
    answered?.text ??
    (sendOutcome == null || sendOutcome.tone === "pending" ? null : sendOutcome.text);
  const heardSettled = useRef<string | null | undefined>(undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the platform screen reader after the change commits
  useEffect(() => {
    const say = avalonChoiceSettledSay(heardSettled.current, settledLine);
    heardSettled.current = settledLine;
    if (say !== null) AccessibilityInfo.announceForAccessibility(say);
  }, [settledLine]);
  const cardFold = avalonCardFold(answered === null && phase === "open");
  const sendTapOwner = avalonSendTapOwner(choice, props.viewerPersonId);
  const editable =
    sendTapOwner === null &&
    answered === null &&
    pending === null &&
    avalonSendEditOffered(choice, phase, canAct && canEdit);
  const shownEdit = editable
    ? (editing ?? avalonSendEditHeld(heldKey) ?? avalonSendEditStart(choice, ack))
    : null;
  const dirty = avalonChoiceInlineDirty(inline.content.editable, shownEdit?.draft ?? null);
  // The tick answers the press on screen: the editor's for the words typed, else the card's.
  const warnedView = avalonSendEditWarned(choice, shownEdit, new Date(nowMs));
  const checked = avalonSendTicked(warnedView, ticked) !== null;
  const controls =
    shownEdit === null
      ? null
      : avalonSendEditControls(
          shownEdit,
          choice,
          editBusy,
          editable,
          avalonSendCheckPending(warnedView, ticked),
        );
  const busy = switching || pending !== null || editBusy !== null;
  const choose = (id: string) => {
    if (busy) return;
    if (id === decline?.id && choice.send !== null && why === null) return setWhy("");
    if (id === inline.actions.confirm?.id && dirty) return void sendEdit();
    void press(id);
  };
  const undone = avalonChoiceUndoneLine(choice, props.viewerPersonId, new Date(nowMs));

  const { tick, press, pickFrom, sendEdit, saveEdit, discardEdit, dismiss, undo } =
    avalonChoiceCardActions({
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
            avalonSendEditHold(heldKey, null);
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
    if (avalonSendEditLeaveSaves(shownEdit, editBusy, editable)) void saveEdit(true);
    else if (shownEdit !== null && avalonSendEditUnsaved(shownEdit))
      avalonSendEditHold(heldKey, shownEdit);
  });
  const navigation = useNavigation();
  const openMade = (open: AvalonChoiceOpen) => {
    const target = { environmentId: String(environmentId), orgId: String(choice.orgId) };
    if (open.subscriptions === true) navigation.navigate("AvalonSubscriptions", target);
    else navigation.navigate("AvalonList", { ...target, list: open.list });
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
  const edited = avalonSendEditedLine(choice, props.viewerPersonId);
  const decided = avalonChoiceDecidedLine(choice, props.viewerPersonId);
  /** An ask's submit sends what its fields hold, files uploaded first; its other buttons are options. */
  const tapAsk = async (
    view: Extract<AvalonAskView, { kind: "blocks" }>,
    button: AvalonAskButtonView,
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
    const files = await uploadAvalonAskFiles(where);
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
    const send = avalonAskSend(
      appAtomRegistry,
      heldKey,
      { ...filled, ...files.filled },
      {
        newId: uuidv4,
        post: async (input) => {
          const result = await post({ environmentId, input });
          return AsyncResult.isFailure(result)
            ? { ok: false, cause: squashAtomCommandFailure(result) }
            : { ok: true };
        },
      },
    );
    const { widgetId } = choice;
    const outcome = await send({ widgetId, revision, view, button }, button.id);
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
    if (outcome.status !== "failed") {
      clearAvalonAskFiles(where);
      clearAvalonAsk(appAtomRegistry, heldKey);
    }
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
    sendTapOwner === null &&
    canAct &&
    avalonChoiceDismissible(choice, phase, props.viewerPersonId, blocks?.buttons);
  const dismissed = avalonChoiceDismissedLine(choice, props.viewerPersonId);

  const dismissing = pending !== null && choice.options.every((option) => option.id !== pending);
  const files = useAvalonAskFiles({
    ask: blocks?.ask ?? [],
    environmentId,
    orgId: choice.orgId,
    widgetId: choice.widgetId,
  });
  const noticeLine = (said: AvalonCardNotice | null | undefined) =>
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
  const undoOffer = avalonChoiceUndoOffer(
    choice,
    { ownerLevel: props.ownerLevel, canAct },
    { pending, status },
  );

  const undoButton =
    dismissed?.undo && canAct ? (
      <Button
        label={AVALON_CHOICE_DISMISS_COPY.undo}
        accessibilityLabel={AVALON_CHOICE_DISMISS_COPY.undoName}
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
      ? avalonAskEnded(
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
            closedLine: avalonChoiceClosedLine(choice, props.viewerPersonId, new Date(nowMs)),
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
  const declining = why !== null && decline !== null;
  const prompt = messages(AVALON_CHOICE_INLINE_COPY.why);
  const submit = () => {
    if (declining) choose(decline.id);
  };
  const grouped = fromPicker === null && shownEdit === null && choice.draft?.open == null;
  return (
    <AvalonReviewStatusLine
      choice={choice}
      viewerPersonId={props.viewerPersonId}
      now={new Date(nowMs)}
      question={question}
      outcome={undone ?? ended?.outcome ?? null}
      undo={undoButton}
      lesson={lesson}
      notice={phase === "open" ? null : noticeLine(undoOffer?.notice ?? status?.notice)}
    >
      <View className="w-full gap-3 rounded-[20px] bg-card-alt p-4">
        <View
          // Grouped for VoiceOver, except around Change, the editor or a draft's Open: a group hides them.
          accessible={grouped}
          accessibilityLabel={avalonChoiceAccessibilityLabel(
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
          !avalonAskForShown(
            blocks.addressedTo,
            props.viewerPersonId,
            props.direct === true,
          ) ? null : (
            <AvalonAskFor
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
          <AvalonAddressSentence
            text={question}
            textRole="headline"
            className="font-t3-bold text-foreground"
          />
          {blocks !== null ? (
            <AvalonAskShows show={blocks.show} fold={cardFold} />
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
                navigation.navigate("AvalonDoc", {
                  environmentId: String(environmentId),
                  orgId: String(choice.orgId),
                  doc: open.key,
                  v: String(open.version),
                })
              }
            />
          ) : choice.detail === null ? null : (
            <AvalonFoldText text={choice.detail} fold={cardFold}>
              {(shown) => (
                <Text textRole="footnote" className="text-foreground-secondary">
                  {shown}
                </Text>
              )}
            </AvalonFoldText>
          )}
        </View>
        {choice.send !== null && shownEdit === null && choice.send.folds ? (
          <SendFold send={choice.send} />
        ) : null}
        {choice.spaceDraft === null || phase !== "open" ? null : (
          <View className="flex-row">
            <Button
              tone="text"
              size="compact"
              label={gt`Look at it first`}
              onPress={() =>
                navigation.navigate("AvalonEngine", {
                  environmentId: String(environmentId),
                  orgId: String(choice.orgId),
                  space: choice.spaceDraft!,
                  draft: choice.spaceDraft!,
                })
              }
            />
          </View>
        )}
        {choice.image === null ? null : (
          <ChoiceImage environmentId={environmentId} image={choice.image} />
        )}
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
                  ? avalonChoiceClosedLine(choice, props.viewerPersonId, new Date(nowMs))
                  : null)}
            </Text>
            {made === null ? null : (
              <Button
                tone="text"
                size="compact"
                label={AVALON_CHOICE_OPEN_LABEL}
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
            {AVALON_DEVICE_COPY.cantAct("phone", "answer")}
          </Text>
        ) : blocks !== null ? (
          <>
            {notice}
            {status?.behind === true ? null : (
              <>
                <AvalonAskInputs
                  ask={wordsOnTap === null ? blocks.ask : []}
                  filled={filled}
                  disabled={pending !== null || !blocks.mayTap}
                  environmentId={environmentId}
                  orgId={choice.orgId}
                  widgetId={choice.widgetId}
                  onFill={fill}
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
                      ? messages(AVALON_ASK_FILE_UPLOADING)
                      : gt`The file didn't upload: ${{ reason: files.failed }} Answering tries it again.`}
                  </Text>
                )}
                {!avalonAskSharedShown(props.direct, blocks.mayTap) ? null : (
                  <Text textRole="footnote" className="px-1 text-foreground-muted">
                    {messages(AVALON_ASK_SHARED_COPY)}
                  </Text>
                )}
                <AvalonAskButtons
                  buttons={blocks.buttons}
                  pending={pending}
                  disabled={files === "uploading"}
                  opens={wordsOnTap === null ? null : { buttonId: wordsOnTap.button.id }}
                  onTap={(button) => {
                    if (button.id === wordsOnTap?.button.id) return setWordsOpen((open) => !open);
                    if (button.main) avalonHaptics.confirm();
                    else avalonHaptics.selection();
                    void tapAsk(blocks, button);
                  }}
                >
                  {wordsOnTap === null || !wordsOpen ? null : (
                    <AvalonAskWordsBox
                      label={wordsOnTap.input.label}
                      value={filled[wordsOnTap.input.id] ?? ""}
                      sending={pending === wordsOnTap.button.id}
                      onChange={(value) => fill(wordsOnTap.input.id, value)}
                      onCancel={() => setWordsOpen(false)}
                      onSend={() => {
                        avalonHaptics.confirm();
                        void tapAsk(blocks, wordsOnTap.button);
                      }}
                    />
                  )}
                </AvalonAskButtons>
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
                          ? messages(AVALON_CHOICE_INLINE_COPY.sendEdits)
                          : option.label
                      }
                      accessibilityHint={option.action ?? "Sends this as your reply"}
                      loading={pending === option.id || (confirm && editBusy === "sending")}
                      disabled={
                        busy ||
                        declining ||
                        (confirm && dirty
                          ? controls?.send.disabled
                          : avalonSendCheckPending(choice, ticked, option.id))
                      }
                      onPress={() => {
                        if (confirm) avalonHaptics.confirm();
                        else avalonHaptics.selection();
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
        {openForViewer && declining ? (
          <View className="flex-row flex-wrap items-center gap-2">
            <SendField
              label={prompt}
              className="w-full flex-row items-center gap-2 rounded-xl bg-subtle px-3"
              accessibilityLabel={prompt}
              value={why ?? ""}
              editable={!busy}
              placeholder={messages(AVALON_CHOICE_INLINE_COPY.whyHint)}
              onChangeText={setWhy}
              onSubmitEditing={submit}
              returnKeyType="send"
              maxLength={240}
            />
            <Button
              label={decline.label}
              tone="outline"
              size="compact"
              loading={pending === decline.id}
              disabled={busy}
              onPress={submit}
            />
            <Button
              label={gt`Back`}
              tone="text"
              size="compact"
              disabled={busy}
              onPress={() => setWhy(null)}
            />
          </View>
        ) : null}
        {openForViewer && dismissible ? (
          <Button
            label={AVALON_CHOICE_DISMISS_COPY.dismiss}
            accessibilityLabel={AVALON_CHOICE_DISMISS_COPY.dismissName}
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
    </AvalonReviewStatusLine>
  );
});

function AuditTime({
  choice,
  environmentId,
}: {
  readonly choice: AvalonChoiceCardView;
  readonly environmentId: EnvironmentId;
}) {
  const chat = useAtomValue(avalonClient.chat({ environmentId, input: { chatId: choice.chatId } }));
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
  readonly personId: AvalonPersonId;
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}) {
  const messages = useMessages();
  const people = useAtomValue(
    avalonClient.people({ environmentId: props.environmentId, input: { orgId: props.orgId } }),
  );
  const name = Option.getOrNull(AsyncResult.value(people))?.people.find(
    (person) => person.personId === props.personId,
  )?.displayName;
  return (
    <Text textRole="footnote" className="font-t3-medium text-foreground-secondary">
      {messages(
        name !== undefined
          ? AVALON_SEND_TAP_OWNER_COPY.onlyPerson(name)
          : AVALON_SEND_TAP_OWNER_COPY.onlyMailboxOwner,
      )}
    </Text>
  );
}
