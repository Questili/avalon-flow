import {
  makeAvalonEnginePrintHooks,
  useAvalonPrinted,
} from "@t3tools/client-runtime/avalon/engine/printHooks";
import { useAtomValue } from "@effect/atom-react";
import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import { AVALON_ENGINE_FILES } from "@t3tools/client-runtime/avalon/engine/files";
import {
  avalonPrintBytes,
  avalonPrintLacks,
  AVALON_LOOK_COPY,
  AVALON_PRINT_COPY,
  avalonPrintMetaLine,
} from "@t3tools/client-runtime/avalon/engine/prints";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import type { AvalonLink } from "@t3tools/client-runtime/avalon/avalonHost";
import type {
  AvalonEnginePrintOption,
  AvalonEnginePrintResult,
} from "@t3tools/contracts/avalonEnginePrints";
import { useNavigation } from "@react-navigation/native";
import { getMessages, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { FilePreviewModal } from "../../../components/ui/FilePreviewModal";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { Sheet } from "../../../components/ui/Sheet";
import { SheetScrollView } from "../../../components/ui/SheetScrollView";
import {
  nativeViewerErrorMessage,
  writeGeneratedAttachmentFile,
  type AttachmentPreviewFile,
} from "../../../lib/attachmentDownload";
import { AvalonWorkStaleNotice } from "../components/AvalonWorkPieces";
import { avalonClient } from "../state/avalonClient";
import { avalonHookApp } from "../state/avalonHookApp";
import { useAvalonOpenChat, useAvalonOpenHome } from "../state/useAvalonOpenChat";
import type { AvalonWorkTarget } from "../state/useAvalonWork";

const { useAvalonOpenMail, useAvalonSendPage, printPage, mailPage } = makeAvalonEnginePrintHooks(
  avalonHookApp,
  { useAvalonOpenChat, useAvalonOpenHome },
);
export { useAvalonSendPage };
const SHEET_CONTENT = { paddingHorizontal: 16, paddingTop: 16, gap: 20 } as const;

async function writePrintFile(
  result: AvalonEnginePrintResult,
): Promise<AttachmentPreviewFile | string> {
  try {
    return await writeGeneratedAttachmentFile({
      bytes: avalonPrintBytes(result.pdfBase64),
      attachment: { name: result.name, mimeType: result.mimeType },
    });
  } catch (cause) {
    return nativeViewerErrorMessage(cause, await getMessages());
  }
}

async function sharePrintFile(file: AttachmentPreviewFile): Promise<string | null> {
  try {
    await file.share(new AbortController().signal);
    return null;
  } catch (cause) {
    return nativeViewerErrorMessage(cause, await getMessages());
  }
}

// Not dropped here: another app it was opened in may still be reading it. The cache clears old ones.
const PRINT_FILES = { make: writePrintFile };

/** Preview, share, save or email a Space record's PDF: the email opens as its card in the chat. */
export function EnginePrintSheet(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly recordId: string;
  readonly option: AvalonEnginePrintOption;
  /** When the host last answered for this record: the page here follows it. */
  readonly readAt: number;
  readonly link: AvalonLink;
  /** The host is reached but didn't answer for the record. */
  readonly stale: boolean;
  readonly onRefresh: () => void;
  readonly onClose: () => void;
}) {
  const { target, space, recordId, option, readAt, link, stale, onClose } = props;
  const online = link === "connected" && !stale;
  const isDated = link === "offline" || stale;
  const gt = useGT();
  const m = useMessages();
  /** Full screen, and whether it was opened knowing that the page may be old. */
  const [viewing, setViewing] = useState<"now" | "dated" | null>(null);
  const [sharing, setSharing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [mailing, setMailing] = useState(false);
  const navigation = useNavigation();
  const openMail = useAvalonOpenMail(target);
  const mayAdd = useAtomValue(avalonClient.companyProfileSet.permissionAtom(target.environmentId));

  const page = { space, record: recordId, variant: option.id };
  const printed = useAvalonPrinted(
    { print: () => printPage(target, page), online, readAt },
    PRINT_FILES,
  );
  const { isCurrent } = printed;
  const shown = printed.problem === null ? printed.page : null;
  // Full screen has no room to say that a page may be old, so it goes back to where that is said.
  if (viewing === "now" && isDated) setViewing(null);

  const handleShare = async () => {
    if (shown === null || !isCurrent || sharing) return;
    setSharing(true);
    setProblem(null);
    setProblem(await sharePrintFile(shown.file));
    setSharing(false);
  };

  const handleEmail = async () => {
    if (mailing) return;
    setMailing(true);
    setProblem(null);
    const answer = await mailPage(target, page);
    setMailing(false);
    if (!answer.ok) {
      setProblem(answer.problem || m(AVALON_ENGINE_PAGE_COPY.emailFailed));
      return;
    }
    onClose();
    openMail(answer.value);
  };

  const lacks = shown === null ? null : avalonPrintLacks(shown.result, m);
  return (
    <Sheet title={option.label} onClose={onClose} dismissDisabled={mailing}>
      <SheetScrollView
        keyboardShouldPersistTaps="always"
        keyboardDismissMode="on-drag"
        contentContainerStyle={SHEET_CONTENT}
      >
        {printed.problem !== null ? (
          <View className="gap-4">
            <Notice
              tone="danger"
              message={printed.problem || m(AVALON_ENGINE_PAGE_COPY.pdfFailed)}
            />
            <Button
              fullWidth
              tone="secondary"
              label={m(AVALON_RETRY)}
              onPress={() => {
                if (stale) props.onRefresh();
                printed.again();
              }}
            />
          </View>
        ) : shown === null ? (
          <View className="flex-row items-center gap-3 py-4">
            <AppActivityIndicator />
            <Text textRole="body" className="text-foreground-muted">
              {gt`Preparing PDF…`}
            </Text>
          </View>
        ) : (
          <View className="gap-4">
            {isDated ? (
              <AvalonWorkStaleNotice
                environmentId={target.environmentId}
                readAt={shown.at}
                onRetry={props.onRefresh}
              />
            ) : null}
            {shown.result.plain === true ? (
              <Text textRole="footnote" className="px-2 text-foreground-muted">
                {m(AVALON_LOOK_COPY.plain)}
              </Text>
            ) : null}
            {shown.result.saved === false ? (
              <Text textRole="footnote" className="px-2 text-foreground-muted">
                {m(AVALON_ENGINE_FILES.notSaved)}
              </Text>
            ) : null}
            {lacks === null ? null : (
              <Notice
                message={lacks}
                {...(mayAdd
                  ? {
                      action: {
                        label: m(AVALON_PRINT_COPY.add),
                        onPress: () => {
                          onClose();
                          navigation.navigate("AvalonCompanyForm", { ...target });
                        },
                      },
                    }
                  : {})}
              />
            )}
            {problem === null ? null : <Notice tone="danger" message={problem} />}
            <ListSection>
              <ListRow
                icon="doc.text"
                label={shown.result.name}
                description={
                  isCurrent || isDated ? avalonPrintMetaLine(shown.result) : gt`Preparing PDF…`
                }
                onPress={() => setViewing(isDated ? "dated" : "now")}
              />
              <ListActionRow
                icon="square.and.arrow.up"
                label={gt`Share or save`}
                loading={sharing}
                disabled={sharing || !isCurrent}
                onPress={() => void handleShare()}
              />
              {shown.result.mail?.canSend ? (
                <ListActionRow
                  icon="envelope"
                  label={m(AVALON_ENGINE_PAGE_COPY.email)}
                  loading={mailing}
                  disabled={mailing || !online}
                  onPress={() => void handleEmail()}
                />
              ) : null}
            </ListSection>
          </View>
        )}
      </SheetScrollView>
      <FilePreviewModal
        source={
          shown === null || viewing === null
            ? null
            : {
                kind: "pdf",
                uri: shown.file.uri,
                name: shown.result.name,
                mimeType: shown.result.mimeType,
              }
        }
        onRequestClose={() => setViewing(null)}
      />
    </Sheet>
  );
}
