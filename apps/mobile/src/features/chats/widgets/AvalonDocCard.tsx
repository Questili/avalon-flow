import { useNavigation } from "@react-navigation/native";
import {
  AVALON_DOCS,
  avalonDocCardDraft,
  avalonDocCardLine,
  avalonDocSendUpProblem,
  avalonDocWholeCopy,
  type AvalonDocCardDraftView,
  type AvalonDocCardView,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import { type EnvironmentId, AvalonRecordKey } from "@t3tools/contracts";
import { memo, use, useState } from "react";
import { Pressable, View } from "react-native";
import Animated, { useAnimatedStyle, type SharedValue } from "react-native-reanimated";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Chip } from "../../../components/ui/Chip";
import { useNowMinuteMs } from "../../../lib/clock";
import { tryCopyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { useAtomCommand } from "../../../state/use-atom-command";
import { AvalonDocArrival } from "../components/AvalonDocHandoff";
import { avalonClient } from "../state/avalonClient";
import { useAvalonWorkLink } from "../state/avalonWorkLink";
import { avalonHostConnected } from "../state/useAvalonHost";

const NO_NAMES: ReadonlyMap<string, string> = new Map();

/**
 * A doc an agent wrote or changed: what it is, what changed, and the way to read either; a tap
 * opens it. A draft also copies its text and, for the teammate it's for, goes up to the owner.
 */
export const AvalonDocCard = memo(function AvalonDocCard(props: {
  readonly doc: AvalonDocCardView;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  /** The owner or a co-owner: nothing to send up, so Copy text only. */
  readonly ownerLevel: boolean;
  /** The viewer may only read this chat: no Send to. */
  readonly readOnly: boolean;
  readonly agentNames?: ReadonlyMap<string, string>;
  /** The message's own long press: the card takes presses across its face, so it passes this on. */
  readonly onLongPress?: () => void;
}) {
  const { doc } = props;
  const arrival = use(AvalonDocArrival);
  const navigation = useNavigation();
  const openRecord = useAvalonWorkLink();
  const line = avalonDocCardLine(doc, props.agentNames ?? NO_NAMES, new Date(useNowMinuteMs()));
  const where = { environmentId: props.environmentId, orgId: props.orgId, doc: doc.key };
  const { previousVersion } = doc;
  const draft = avalonDocCardDraft(doc, props.ownerLevel, props.readOnly);
  // A long draft opens at the version its card holds, which the card lets its reader read.
  const open = () =>
    openRecord(
      "AvalonDoc",
      draft?.long === undefined
        ? where
        : { ...where, v: String(draft.long.version), card: doc.widgetId },
    );
  const sendUp = useAtomCommand(avalonClient.docSendUp, { reportFailure: false });
  const readVersion = useAtomCommand(avalonClient.docVersion, { reportFailure: false });
  const [sending, setSending] = useState(false);
  const [copying, setCopying] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const copy = async (text: string) => {
    if (await tryCopyTextWithHaptic(text, { target: "text" })) setSaid(AVALON_DOCS.textCopied);
  };
  // A long draft's card holds its opening: Copy text takes the whole of that version.
  const copyDraft = async (shown: AvalonDocCardDraftView) => {
    if (shown.long === undefined) return copy(shown.copyText);
    if (copying) return;
    setCopying(true);
    setSaid(null);
    const got = avalonDocWholeCopy(
      await readVersion({
        environmentId: props.environmentId,
        input: {
          orgId: doc.orgId,
          key: AvalonRecordKey.make(doc.key),
          version: shown.long.version,
          card: doc.widgetId,
        },
      }),
    );
    setCopying(false);
    if ("problem" in got) return setSaid(got.problem);
    await copy(got.text);
  };
  const send = async () => {
    if (sending) return;
    if (!avalonHostConnected(props.environmentId)) return setSaid(AVALON_DOCS.sendOffline);
    setSending(true);
    setSaid(null);
    const result = await sendUp({
      environmentId: props.environmentId,
      input: { orgId: doc.orgId, chatId: doc.chatId, widgetId: doc.widgetId },
    });
    setSending(false);
    setSaid(avalonDocSendUpProblem(result));
  };
  const eyebrow = draft === null ? "Doc" : AVALON_DOCS.draft;
  const changes =
    previousVersion === null
      ? null
      : () =>
          navigation.navigate("AvalonDocChanges", {
            ...where,
            to: String(doc.version),
            from: String(previousVersion),
          });
  return (
    <Pressable
      accessible
      accessibilityRole="button"
      accessibilityLabel={`${eyebrow}: ${doc.title}. ${line.text}`}
      accessibilityHint="Opens the doc."
      accessibilityActions={[
        { name: "activate", label: "Open" },
        ...(changes === null ? [] : [{ name: "changes", label: AVALON_DOCS.changes }]),
      ]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === "changes") changes?.();
        else open();
      }}
      onPress={open}
      {...(props.onLongPress === undefined ? {} : { onLongPress: props.onLongPress })}
      className="gap-2 rounded-[20px] border border-border bg-card-alt p-4 active:opacity-70"
    >
      {arrival?.widgetId === doc.widgetId ? (
        <UnfoldingCorner unfold={arrival.unfold} />
      ) : (
        <View pointerEvents="none" className={CORNER} />
      )}
      <View className="flex-row items-center gap-3">
        <View className="min-w-0 flex-1 gap-2">
          <Text textRole="caption" className="font-t3-medium text-foreground-muted">
            {eyebrow}
          </Text>
          <Text textRole="body" className="font-t3-bold text-foreground">
            {doc.title}
          </Text>
          <Text textRole="footnote" className="text-foreground-muted">
            {line.text}
          </Text>
        </View>
        {/* The card opens the doc: the chevron says so, as on the app's other tappable cards. */}
        <SymbolView
          name="chevron.right"
          size={13}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </View>
      {draft?.noAccount == null ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {draft.noAccount}
        </Text>
      )}
      {draft?.long === undefined ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {draft.long.line}
        </Text>
      )}
      {draft?.sent == null ? null : (
        <Text textRole="footnote" className="text-foreground">
          {draft.sent}
        </Text>
      )}
      {said === null ? null : (
        <Text
          textRole="footnote"
          className="text-foreground-muted"
          accessibilityLiveRegion="polite"
        >
          {said}
        </Text>
      )}
      {/* The card itself opens the doc; its chips are the other things to do with it. */}
      {draft === null && changes === null ? null : (
        <View className="flex-row flex-wrap gap-x-2 gap-y-5.5 pt-1">
          {draft === null ? null : (
            <Chip
              size="small"
              label={copying ? AVALON_DOCS.copying : AVALON_DOCS.copyText}
              disabled={copying}
              onPress={() => void copyDraft(draft)}
            />
          )}
          {draft?.sendTo == null ? null : (
            <Chip
              size="small"
              label={sending ? AVALON_DOCS.sending : draft.sendTo}
              disabled={sending}
              onPress={() => void send()}
            />
          )}
          {changes === null ? null : (
            <Chip size="small" label={AVALON_DOCS.changes} onPress={changes} />
          )}
        </View>
      )}
    </Pressable>
  );
});

const CORNER =
  "absolute right-2.5 top-2.5 size-0 rounded-bl-[4px] border-b-[14px] border-r-[14px] border-b-primary/40 border-r-transparent";

function UnfoldingCorner({ unfold }: { readonly unfold: SharedValue<number> }) {
  const style = useAnimatedStyle(() => {
    const folded = 1 - unfold.get();
    return {
      transform: [
        { translateX: -4 * folded },
        { translateY: 4 * folded },
        { scale: 1 + 0.6 * folded },
      ],
    };
  });
  return <Animated.View pointerEvents="none" className={CORNER} style={style} />;
}
