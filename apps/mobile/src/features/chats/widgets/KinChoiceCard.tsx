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
  kinAskEndedLong,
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
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { Fragment, memo, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, AppState, Pressable, ScrollView, TextInput, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { cn } from "../../../lib/cn";
import { KinOutsideMediaPlaceContext } from "../components/kinOutsidePlace";
import { kinLines, useKinTextGrows } from "../components/kinTextGrows";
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
  createKinHeldPress,
  kinDeviceTimers,
  kinMailCancels,
  KIN_MAIL_CANCEL_COPY,
  KIN_MAIL_CANCEL_UNDO_MS,
  kinSendEditBound,
  kinSendEditControls,
  kinSendEditedLine,
  kinSendEditHeld,
  kinSendEditHeldKey,
  kinSendEditHold,
  kinSendEditLeaveSaves,
  kinSendEditOffered,
  kinSendEditShown,
  kinSendEditStart,
  kinSendEditUnsaved,
  kinSendEditWarned,
  kinSendCheckPending,
  kinSendTapOwner,
  kinSendTicked,
  KIN_SEND_CHECKED,
  KIN_SEND_COPY,
  KIN_SEND_CALL_COPY,
  KIN_SEND_EDIT_COPY,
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

/** A send card's labelled lines; `fromAction` sits at the end of its From line. */
function SendLines(props: {
  readonly lines: NonNullable<KinChoiceCardView["send"]>["lines"];
  readonly fromAction?: ReactNode;
}) {
  if (props.lines.length === 0) return null;
  return (
    <View className="gap-0.5">
      {props.lines.map((line) => (
        <View key={line.label} className="flex-row items-center gap-2">
          <Text textRole="footnote" className="flex-1 text-foreground">
            <Text textRole="footnote" className="text-foreground-muted">
              {line.label}{" "}
            </Text>
            {kinAddressPieces(line.value).join("​")}
          </Text>
          {line.label === "From" ? props.fromAction : null}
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
      {send.call === null ? (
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
        lines={send.lines}
        fromAction={
          pickFrom === null ? null : (
            <Button
              label={choosing ? "Done" : "Change"}
              accessibilityHint="Pick another address to send from"
              tone="text"
              size="compact"
              loading={pickFrom.busy}
              onPress={() => setChoosing(!choosing)}
            />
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
      {send.call?.args == null ? (
        send.folds ? null : (
          <SendMessage body={send.body} quoted={send.quoted} />
        )
      ) : send.call.args.length === 0 ? null : (
        <SendArgs call={send.call} />
      )}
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
  readonly send: NonNullable<KinChoiceCardView["send"]>;
  readonly draft: KinSendEditDraft;
  readonly busy: boolean;
  readonly problem: string | null;
  /** The card changed under the editor: who it goes from now is shown again beside Send. */
  readonly review: boolean;
  readonly controls: ReturnType<typeof kinSendEditControls>;
  readonly onChange: (draft: KinSendEditDraft) => void;
  readonly onSave: () => void;
  readonly onSend: () => void;
  readonly onDiscard: () => void;
}) {
  const gt = useGT();
  const { send, draft, busy, controls } = props;
  const addresses = gt`Separate addresses with commas.`;
  const to = gt({ context: "email recipient field" })`To`;
  const subject = gt({ context: "email subject field" })`Subject`;
  // Who it goes from, in the reader's language; the address itself is never changed.
  const from = send.from.map((one) =>
    one.label === "From"
      ? { ...one, label: gt({ context: "email sender field" })`From` }
      : one.label === "Account"
        ? { ...one, label: gt({ context: "the mail account it is sent through" })`Account` }
        : one,
  );
  const line = (name: "to" | "cc" | "subject", label: string, address: boolean) => (
    <View className="gap-1 rounded-xl bg-subtle px-3 py-2">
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
        className="min-h-8 font-sans text-base text-foreground"
      />
    </View>
  );
  return (
    <View className="gap-2">
      <Text textRole="footnote" className="text-foreground-muted">
        {send.heading}
      </Text>
      {from.length === 0 ? null : <SendLines lines={from} />}
      {line("to", to, true)}
      {line("cc", gt({ context: "email copy-to field" })`Cc`, true)}
      <Text textRole="caption" className="text-foreground-muted">
        {addresses}
      </Text>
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
          className="min-h-24 font-sans text-base text-foreground"
        />
      </View>
      {send.quoted === null ? null : (
        <View className="gap-0.5">
          <SendMessage body={null} quoted={send.quoted} />
          <Text textRole="caption" className="text-foreground-muted">
            {gt`The quoted message goes below yours as it is.`}
          </Text>
        </View>
      )}
      {send.attachments.length === 0 ? null : (
        <View className="gap-0.5">
          {send.attachments.map((file) => (
            <Text key={file.name} textRole="footnote" className="font-t3-medium text-foreground">
              {gt`Attached: ${{ name: file.name }}`}
            </Text>
          ))}
          <Text textRole="caption" className="text-foreground-muted">
            {gt`Attached files go as they are.`}
          </Text>
        </View>
      )}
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
      {/* Who it goes from and to, again beside Send: the fields above are out of view by now. */}
      <View className="rounded-xl border border-border px-3 py-2">
        <SendLines
          lines={[
            ...from,
            { label: to, value: draft.to.trim() },
            ...(draft.subject.trim() === "" ? [] : [{ label: subject, value: draft.subject }]),
          ]}
        />
      </View>
      {controls.notice === null ? null : (
        <Text
          accessibilityLiveRegion="polite"
          textRole="footnote"
          className="text-foreground-muted"
        >
          {controls.notice}
        </Text>
      )}
      <View className="gap-2 pt-1">
        <Button
          label={controls.save.label}
          tone="outline"
          size="compact"
          fullWidth
          loading={controls.save.label === KIN_SEND_EDIT_COPY.saving}
          disabled={controls.save.disabled}
          onPress={props.onSave}
        />
        <Button
          label={controls.send.label}
          tone="primary"
          size="compact"
          fullWidth
          loading={controls.send.label === KIN_SEND_EDIT_COPY.sending}
          disabled={controls.send.disabled}
          onPress={props.onSend}
        />
        <Button
          label={controls.discard.label}
          tone="outline"
          size="compact"
          fullWidth
          loading={controls.discard.label === KIN_SEND_EDIT_COPY.discarding}
          disabled={controls.discard.disabled}
          onPress={props.onDiscard}
        />
      </View>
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

type KinMembersRead = AsyncResult.AsyncResult<KinChatMembersResult, unknown> | null;
const noMembersAtom: Atom.Atom<KinMembersRead> = Atom.make<KinMembersRead>(null);

/** A lead's question with 2-4 answers. The owner's tap is their reply; it never approves anything. */
/** What a screen reader says when a card's settled line changes: the new line, never on first sight. */
export const kinChoiceSettledSay = (heard: string | null | undefined, line: string | null) =>
  heard === undefined || line === null || line === heard ? null : line;

export const KinChoiceCard = memo(function KinChoiceCard(props: {
  readonly choice: KinChoiceCardView;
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
  const [editing, setEditing] = useState<KinSendEditing | null>(() => kinSendEditHeld(heldKey));
  const [editBusy, setEditBusy] = useState<KinSendEditBusy>(null);
  // Kept with the editor closed: Edit before the card's update binds to what the host took.
  const [ack, setAck] = useState<KinSendEditAck | null>(null);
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
    sentOption?.label ??
    (status?.holding === true
      ? (blocks?.buttons.find((button) => button.id === lastStatus?.optionId)?.label ?? null)
      : null);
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
  const shownEdit = kinSendEditShown(editing, editable) ? editing : null;
  const editBound = shownEdit === null ? null : kinSendEditBound(shownEdit, choice);
  // The tick answers the press on screen: the editor's for the words typed, else the card's.
  const warnedView = kinSendEditWarned(choice, shownEdit, new Date(nowMs));
  const checked = kinSendTicked(warnedView, ticked) !== null;
  const undone = kinChoiceUndoneLine(choice, props.viewerPersonId, new Date(nowMs));

  const { tick, press, pickFrom, sendEdit, saveEdit, discardEdit, dismiss, undo } =
    kinChoiceCardActions({
      choice,
      environmentId,
      newId: uuidv4,
      taps,
      heldKey,
      state: { pending, switching, editing: shownEdit, editBusy, editable, ticked, nowMs },
      commands: { post, setSendFrom, sendEdited, saveEdited },
      set: {
        pending: setPending,
        lastStatus: setLastStatus,
        switching: setSwitching,
        switchProblem: setSwitchProblem,
        editBusy: setEditBusy,
        editing: setEditing,
        ack: setAck,
        ticked: setTicked,
      },
    });
  const leave = useEffectEvent(() => {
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
  const editorOpen = shownEdit !== null;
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
  // A mail's Cancel, once said yes to, waits a few seconds for Undo before it is sent.
  const [held, setHeld] = useState<string | null>(null);
  const sendHeld = useEffectEvent(() => {
    const optionId = held;
    setHeld(null);
    if (optionId !== null) void press(optionId);
  });
  const [heldPress] = useState(() =>
    createKinHeldPress({
      delayMs: KIN_MAIL_CANCEL_UNDO_MS,
      send: () => sendHeld(),
      timers: kinDeviceTimers,
    }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a held Cancel is sent when its card leaves the screen.
  useEffect(() => () => heldPress.flush(), [heldPress]);
  const choose = (optionId: string) => {
    if (!kinMailCancels(choice, optionId)) return void press(optionId);
    setHeld(optionId);
    heldPress.hold();
  };

  /** An ask's submit sends what its fields hold, files uploaded first; its other buttons are options. */
  const tapAsk = async (
    view: Extract<KinAskView, { kind: "blocks" }>,
    button: KinAskButtonView,
  ) => {
    if (button.does !== "submit") {
      await press(button.id);
      props.onTapped?.();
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
      ? { busy: switching, problem: switchProblem, pick: (id: string) => void pickFrom(id) }
      : null;

  const dismissible =
    sendTapOwner === null && canAct && kinChoiceDismissible(choice, phase, props.viewerPersonId);
  const dismissed = kinChoiceDismissedLine(choice, props.viewerPersonId);
  const grows = useKinTextGrows();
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

  const undoBlock = (
    <>
      {undoOffer === null ? null : (
        <View className="items-start gap-0.5 pt-1">
          <Button
            label={undoOffer.label}
            accessibilityHint={undoOffer.line}
            tone="outline"
            size="compact"
            loading={undoOffer.busy}
            disabled={undoOffer.disabled}
            onPress={() => void undo()}
          />
          <Text
            textRole="footnote"
            className="px-1 text-foreground-muted"
            importantForAccessibility="no"
            accessibilityElementsHidden
          >
            {undoOffer.line}
          </Text>
          {noticeLine(undoOffer.notice)}
        </View>
      )}
      {undone === null ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {undone}
        </Text>
      )}
    </>
  );
  // An ended ask is two quiet lines: what was asked, and what came of it.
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
  if (ended !== null)
    return (
      <View className="gap-1.5 rounded-[20px] border border-border bg-card-alt p-4">
        <KinAskEndedQuestion text={ended.question} />
        {notice}
        <KinAskEndedOutcome text={ended.outcome} grows={grows} />
        {props.ask?.told == null ? null : (
          <Text textRole="footnote" className="text-foreground-muted">
            {props.ask.told}
          </Text>
        )}
        {made === null ? null : (
          <View className="flex-row">
            <Button
              tone="text"
              size="compact"
              label={KIN_CHOICE_OPEN_LABEL}
              onPress={() => openMade(made)}
            />
          </View>
        )}
        {undoBlock}
      </View>
    );

  if (phase === "dismissed" && dismissed !== null)
    return (
      <View className="gap-1 px-1">
        <View className={cn("gap-3", grows ? "items-start" : "flex-row items-center")}>
          <Text
            textRole="footnote"
            numberOfLines={kinLines(2, grows)}
            accessibilityLabel={`${dismissed.text}. ${choice.question}`}
            className={cn("min-w-0 text-foreground-muted", !grows && "flex-1")}
          >
            <Text textRole="footnote" className="font-t3-medium text-foreground-secondary">
              {dismissed.text}
            </Text>
            {` · ${choice.question}`}
          </Text>
          {dismissed.undo && canAct ? (
            <Button
              label={KIN_CHOICE_DISMISS_COPY.undo}
              accessibilityLabel={KIN_CHOICE_DISMISS_COPY.undoName}
              tone="text"
              loading={dismissing}
              disabled={pending !== null}
              onPress={() => void dismiss(true)}
            />
          ) : null}
        </View>
        {notice}
      </View>
    );

  const grouped = fromPicker === null && shownEdit === null && choice.draft?.open == null;
  return (
    <View className="gap-2.5 rounded-[20px] border border-border bg-card-alt p-4">
      <View
        // Grouped for VoiceOver, except around Change, the editor or a draft's Open: a group hides them.
        accessible={grouped}
        accessibilityLabel={kinChoiceAccessibilityLabel(choice, answered?.text ?? null, edited, {
          message: true,
        })}
        className="gap-1.5"
      >
        {blocks === null ||
        !kinAskForShown(blocks.addressedTo, props.viewerPersonId, props.direct === true) ? null : (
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
          text={choice.question}
          textRole="headline"
          className="font-t3-bold text-foreground"
        />
        {blocks !== null ? (
          <KinAskShows show={blocks.show} fold={cardFold} />
        ) : choice.send !== null && shownEdit !== null ? (
          <SendEditor
            send={choice.send}
            draft={shownEdit.draft}
            busy={editBusy !== null}
            problem={shownEdit.problem}
            review={editBound?.review === true}
            controls={kinSendEditControls(
              shownEdit,
              choice,
              editBusy,
              editable,
              kinSendCheckPending(warnedView, ticked),
            )}
            onChange={(draft) => setEditing({ ...shownEdit, draft })}
            onSave={() => void saveEdit()}
            onSend={() => void sendEdit()}
            onDiscard={() => void discardEdit()}
          />
        ) : choice.send !== null ? (
          <SendDetail send={choice.send} edited={edited} pickFrom={fromPicker} />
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
      {answered !== null && pending === null ? notice : null}
      {answered !== null ? (
        answered.text === null ? null : (
          <View className="gap-1">
            <Text
              textRole="footnote"
              className="font-t3-medium text-foreground-secondary"
              importantForAccessibility="no"
              accessibilityElementsHidden
            >
              {answered.text}
            </Text>
            {made === null ? null : (
              <View className="flex-row">
                <Button
                  tone="text"
                  size="compact"
                  label={KIN_CHOICE_OPEN_LABEL}
                  onPress={() => openMade(made)}
                />
              </View>
            )}
          </View>
        )
      ) : phase === "expired" ? (
        <>
          {notice}
          <Text textRole="footnote" className="text-foreground-muted">
            {kinChoiceClosedLine(choice, props.viewerPersonId, new Date(nowMs))}
          </Text>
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
      ) : shownEdit !== null ? null : held !== null ? (
        <View className="flex-row items-center gap-3 pt-1">
          <Text
            accessibilityLiveRegion="polite"
            textRole="footnote"
            className="min-w-0 flex-1 font-t3-medium text-foreground-secondary"
          >
            {KIN_MAIL_CANCEL_COPY.held}
          </Text>
          <Button
            label={KIN_MAIL_CANCEL_COPY.undo}
            tone="outline"
            size="compact"
            onPress={() => {
              heldPress.undo();
              setHeld(null);
            }}
          />
        </View>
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
                {dismissible ? (
                  <Button
                    label={KIN_CHOICE_DISMISS_COPY.dismiss}
                    accessibilityLabel={KIN_CHOICE_DISMISS_COPY.dismissName}
                    tone="text"
                    size="compact"
                    fullWidth
                    loading={dismissing}
                    disabled={pending !== null && !dismissing}
                    onPress={() => void dismiss()}
                  />
                ) : null}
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
          <View className="gap-2 pt-1">
            {(status?.behind === true ? [] : stopOptions).map((option) => (
              <Button
                key={option.id}
                label={option.label}
                accessibilityHint={option.action ?? "Sends this as your reply"}
                // The yes of a yes/no pair, a send card's Confirm, is the card's one main action.
                tone={option.kind === "yes" ? "primary" : "outline"}
                size="compact"
                fullWidth
                loading={pending === option.id}
                disabled={
                  (pending !== null && pending !== option.id) ||
                  switching ||
                  kinSendCheckPending(choice, ticked, option.id)
                }
                onPress={() => {
                  if (option.kind === "yes") kinHaptics.confirm();
                  else kinHaptics.selection();
                  choose(option.id);
                }}
              />
            ))}
            {editable && status?.behind !== true ? (
              <Button
                label={KIN_SEND_EDIT_COPY.edit}
                accessibilityHint={KIN_SEND_EDIT_COPY.editHint}
                tone="outline"
                size="compact"
                fullWidth
                disabled={switching}
                onPress={() =>
                  setEditing(kinSendEditHeld(heldKey) ?? kinSendEditStart(choice, ack))
                }
              />
            ) : null}
            {dismissible ? (
              <Button
                label={KIN_CHOICE_DISMISS_COPY.dismiss}
                accessibilityLabel={KIN_CHOICE_DISMISS_COPY.dismissName}
                tone="text"
                size="compact"
                fullWidth
                loading={dismissing}
                disabled={(pending !== null && !dismissing) || switching}
                onPress={() => void dismiss()}
              />
            ) : null}
            {/* What each button does, under them all: between them it pushed the last off screen. */}
            {(status?.behind === true ? [] : stopOptions).flatMap((option) =>
              option.action === null
                ? []
                : [
                    <Text
                      key={option.id}
                      textRole="footnote"
                      className="px-1 text-foreground-muted"
                    >
                      <Text className="font-t3-medium text-foreground">{option.label}</Text>
                      {" · "}
                      <Text>{option.action}</Text>
                    </Text>,
                  ],
            )}
          </View>
        </>
      )}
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
      {undoBlock}
    </View>
  );
});

/**
 * A card's detail. A card still waiting for an answer shows all of it, so nothing a person must read
 * before Confirm sits behind Show more; a settled long one shows its opening.
 */
/** An ended ask's outcome; a long one shows two lines until pressed, as the question does. */
function KinAskEndedOutcome(props: { readonly text: string; readonly grows: boolean }) {
  const [whole, setWhole] = useState(false);
  const long = kinAskEndedLong(props.text) && !props.grows;
  const line = (
    <Text
      textRole="footnote"
      numberOfLines={long && !whole ? 2 : undefined}
      className="text-foreground-secondary"
    >
      {props.text}
    </Text>
  );
  if (!long) return line;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: whole }}
      onPress={() => setWhole((current) => !current)}
    >
      {line}
    </Pressable>
  );
}

/** An ended ask's question on one line; a press shows the whole of it. */
function KinAskEndedQuestion(props: { readonly text: string }) {
  const [whole, setWhole] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: whole }}
      onPress={() => setWhole((current) => !current)}
    >
      <Text
        textRole="body"
        numberOfLines={whole ? undefined : 1}
        className="font-t3-medium text-foreground"
      >
        {props.text}
      </Text>
    </Pressable>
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
