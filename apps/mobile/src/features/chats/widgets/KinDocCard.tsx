import { useNavigation } from "@react-navigation/native";
import {
  KIN_DOCS,
  kinDocCardDraft,
  kinDocCardLine,
  kinDocSendUpProblem,
  kinDocWholeCopy,
  type KinDocCardDraftView,
  type KinDocCardView,
} from "@t3tools/client-runtime/kin/kinDocs";
import { type EnvironmentId, KinRecordKey } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { memo, use, useState } from "react";
import { Pressable, View } from "react-native";
import Animated, { useAnimatedStyle, type SharedValue } from "react-native-reanimated";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Chip } from "../../../components/ui/Chip";
import { FilePreviewModal, type FilePreviewSource } from "../../../components/ui/FilePreviewModal";
import { nativeViewerErrorMessage } from "../../../lib/attachmentDownload";
import { useNowMinuteMs } from "../../../lib/clock";
import { tryCopyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { useAtomCommand } from "../../../state/use-atom-command";
import { KinDocArrival } from "../components/KinDocHandoff";
import { kinDocFilePreview } from "../kinDocFileLook";
import { kinClient } from "../state/kinClient";
import { useKinWorkLink } from "../state/kinWorkLink";
import { kinHostConnected } from "../state/useKinHost";

const NO_NAMES: ReadonlyMap<string, string> = new Map();

/**
 * A doc an agent wrote or changed: what it is, what changed, and the way to read either; a tap
 * opens it. A draft also copies its text and, for the teammate it's for, goes up to the owner.
 * A file (an invoice's PDF) opens the very file this card holds, so an older draft's card never
 * shows the issued one; Details opens the doc at that version, with Share and its other versions.
 */
export const KinDocCard = memo(function KinDocCard(props: {
  readonly doc: KinDocCardView;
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
  const gt = useGT();
  const m = useMessages();
  const arrival = use(KinDocArrival);
  const navigation = useNavigation();
  const openRecord = useKinWorkLink();
  const line = kinDocCardLine(doc, props.agentNames ?? NO_NAMES, new Date(useNowMinuteMs()));
  const where = { environmentId: props.environmentId, orgId: props.orgId, doc: doc.key };
  const { previousVersion, file } = doc;
  const draft = kinDocCardDraft(doc, props.ownerLevel, props.readOnly);
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const details = () => openRecord("KinDoc", { ...where, v: String(doc.version) });
  // A long draft opens at the version its card holds, which the card lets its reader read.
  const open = () =>
    file !== null
      ? setPreview(kinDocFilePreview(props.environmentId, file))
      : openRecord(
          "KinDoc",
          draft?.long === undefined
            ? where
            : { ...where, v: String(draft.long.version), card: doc.widgetId },
        );
  const sendUp = useAtomCommand(kinClient.docSendUp, { reportFailure: false });
  const readVersion = useAtomCommand(kinClient.docVersion, { reportFailure: false });
  const [sending, setSending] = useState(false);
  const [copying, setCopying] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const copy = async (text: string) => {
    if (await tryCopyTextWithHaptic(text, { target: "text" })) setSaid(KIN_DOCS.textCopied);
  };
  // A long draft's card holds its opening: Copy text takes the whole of that version.
  const copyDraft = async (shown: KinDocCardDraftView) => {
    if (shown.long === undefined) return copy(shown.copyText);
    if (copying) return;
    setCopying(true);
    setSaid(null);
    const got = kinDocWholeCopy(
      await readVersion({
        environmentId: props.environmentId,
        input: {
          orgId: doc.orgId,
          key: KinRecordKey.make(doc.key),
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
    if (!kinHostConnected(props.environmentId)) return setSaid(KIN_DOCS.sendOffline);
    setSending(true);
    setSaid(null);
    const result = await sendUp({
      environmentId: props.environmentId,
      input: { orgId: doc.orgId, chatId: doc.chatId, widgetId: doc.widgetId },
    });
    setSending(false);
    setSaid(kinDocSendUpProblem(result));
  };
  const eyebrow =
    file !== null
      ? file.mimeType === "application/pdf"
        ? gt`PDF`
        : gt({ context: "noun, an attached file" })`File`
      : draft === null
        ? "Doc"
        : KIN_DOCS.draft;
  // A file's versions are bytes, not words: there is nothing to show as changes.
  const changes =
    previousVersion === null || file !== null
      ? null
      : () =>
          navigation.navigate("KinDocChanges", {
            ...where,
            to: String(doc.version),
            from: String(previousVersion),
          });
  return (
    <>
      <Pressable
        accessible
        accessibilityRole="button"
        accessibilityLabel={`${eyebrow}: ${doc.title}. ${line.text}`}
        accessibilityHint={file === null ? "Opens the doc." : gt`Opens this version of the file.`}
        accessibilityActions={[
          { name: "activate", label: "Open" },
          ...(changes === null ? [] : [{ name: "changes", label: KIN_DOCS.changes }]),
          ...(file === null ? [] : [{ name: "details", label: gt`Details` }]),
        ]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "changes") changes?.();
          else if (event.nativeEvent.actionName === "details") details();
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
        {draft === null && changes === null && file === null ? null : (
          <View className="flex-row flex-wrap gap-x-2 gap-y-5.5 pt-1">
            {draft === null ? null : (
              <Chip
                size="small"
                label={copying ? KIN_DOCS.copying : KIN_DOCS.copyText}
                disabled={copying}
                onPress={() => void copyDraft(draft)}
              />
            )}
            {draft?.sendTo == null ? null : (
              <Chip
                size="small"
                label={sending ? KIN_DOCS.sending : draft.sendTo}
                disabled={sending}
                onPress={() => void send()}
              />
            )}
            {changes === null ? null : (
              <Chip size="small" label={KIN_DOCS.changes} onPress={changes} />
            )}
            {file === null ? null : (
              <Chip size="small" icon="info.circle" label={gt`Details`} onPress={details} />
            )}
          </View>
        )}
      </Pressable>
      {file === null ? null : (
        <FilePreviewModal
          source={preview}
          onRequestClose={() => setPreview(null)}
          onOpenError={(cause) => setSaid(nativeViewerErrorMessage(cause, m))}
        />
      )}
    </>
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
