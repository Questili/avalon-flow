import { makeAvalonEnginePrintHooks } from "@t3tools/client-runtime/avalon/engine/printHooks";
import { useAtomValue } from "@effect/atom-react";
import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import { AVALON_ENGINE_FILES } from "@t3tools/client-runtime/avalon/engine/files";
import {
  avalonParseAddresses,
  avalonPrintBytes,
  avalonPrintLacks,
  AVALON_LOOK_COPY,
  AVALON_PRINT_COPY,
  avalonPrintMetaLine,
  makeAvalonEnginePrintClient,
} from "@t3tools/client-runtime/avalon/engine/prints";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonListSend } from "@t3tools/client-runtime/avalon/avalonLists";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";
import type {
  AvalonEnginePrintOption,
  AvalonEnginePrintResult,
} from "@t3tools/contracts/avalonEnginePrints";
import { useNavigation } from "@react-navigation/native";
import { getMessages, useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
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
import { avalonClient } from "../state/avalonClient";
import { avalonHookApp } from "../state/avalonHookApp";
import { useAvalonOpenChat, useAvalonOpenHome } from "../state/useAvalonOpenChat";
import type { AvalonWorkTarget } from "../state/useAvalonWork";

const printClient = makeAvalonEnginePrintClient(avalonHookApp.runtime);
const { useAvalonOpenMail, useAvalonSendPage } = makeAvalonEnginePrintHooks(avalonHookApp, {
  useAvalonOpenChat,
  useAvalonOpenHome,
});
export { useAvalonSendPage };
const SHEET_CONTENT = { paddingHorizontal: 16, paddingTop: 16, gap: 20 } as const;

type ReadyFile = {
  readonly result: AvalonEnginePrintResult;
  readonly file: AttachmentPreviewFile;
};

type SheetState =
  | { readonly _tag: "loading" }
  | { readonly _tag: "failed"; readonly message: string }
  | { readonly _tag: "ready"; readonly ready: ReadyFile };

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

/** Preview, share, save or email a Space record's PDF: the email opens as its card in the chat. */
export function EnginePrintSheet(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly recordId: string;
  readonly option: AvalonEnginePrintOption;
  readonly onClose: () => void;
}) {
  const [attempt, setAttempt] = useState(0);
  return (
    <PrintSheetBody
      key={`${props.recordId}:${props.option.id}:${attempt}`}
      {...props}
      onRetry={() => setAttempt((n) => n + 1)}
    />
  );
}

function PrintSheetBody(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly recordId: string;
  readonly option: AvalonEnginePrintOption;
  readonly onRetry: () => void;
  readonly onClose: () => void;
}) {
  const { target, space, recordId, option, onRetry, onClose } = props;
  const gt = useGT();
  const m = useMessages();
  const [state, setState] = useState<SheetState>({ _tag: "loading" });
  const [viewing, setViewing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [mailing, setMailing] = useState(false);
  const navigation = useNavigation();
  const openMail = useAvalonOpenMail(target);
  const mayAdd = useAtomValue(avalonClient.companyProfileSet.permissionAtom(target.environmentId));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches the PDF from the host and writes a local preview file when this sheet mounts
  useEffect(() => {
    let active = true;
    void avalonListSend({
      online: () => avalonHookApp.avalonHostConnected(target.environmentId),
      send: () =>
        runAvalonCommand(avalonHookApp.registry, printClient.enginePrint, {
          environmentId: target.environmentId,
          input: {
            orgId: target.orgId,
            space,
            record: recordId,
            variant: option.id,
          },
        }),
    }).then(async (answer) => {
      if (!active) return;
      if (!answer.ok) {
        setState({
          _tag: "failed",
          message: answer.problem || m(AVALON_ENGINE_PAGE_COPY.pdfFailed),
        });
        return;
      }
      const written = await writePrintFile(answer.value);
      if (!active) return;
      if (typeof written === "string") {
        setState({ _tag: "failed", message: written });
        return;
      }
      setState({ _tag: "ready", ready: { result: answer.value, file: written } });
    });

    return () => {
      active = false;
    };
  }, [option.id, recordId, space, target.environmentId, target.orgId, m]);

  const handleShare = async () => {
    if (state._tag !== "ready" || sharing) return;
    setSharing(true);
    setProblem(null);
    setProblem(await sharePrintFile(state.ready.file));
    setSharing(false);
  };

  const handleEmail = async () => {
    if (state._tag !== "ready" || mailing) return;
    const { result } = state.ready;
    setMailing(true);
    setProblem(null);
    const answer = await avalonListSend({
      online: () => avalonHookApp.avalonHostConnected(target.environmentId),
      send: () =>
        runAvalonCommand(avalonHookApp.registry, printClient.enginePrintMail, {
          environmentId: target.environmentId,
          input: {
            orgId: target.orgId,
            space,
            record: recordId,
            variant: option.id,
            to: avalonParseAddresses(result.mail?.to ?? ""),
            subject: result.mail?.subject ?? result.title,
            body: result.mail?.body ?? "",
          },
        }),
    });
    setMailing(false);
    if (!answer.ok) {
      setProblem(answer.problem || m(AVALON_ENGINE_PAGE_COPY.emailFailed));
      return;
    }
    onClose();
    openMail(answer.value);
  };

  const lacks = state._tag === "ready" ? avalonPrintLacks(state.ready.result, m) : null;
  return (
    <Sheet title={option.label} onClose={onClose} dismissDisabled={mailing}>
      <SheetScrollView
        keyboardShouldPersistTaps="always"
        keyboardDismissMode="on-drag"
        contentContainerStyle={SHEET_CONTENT}
      >
        {state._tag === "loading" ? (
          <View className="flex-row items-center gap-3 py-4">
            <AppActivityIndicator />
            <Text textRole="body" className="min-w-0 shrink text-foreground-muted">
              {gt`Preparing PDF…`}
            </Text>
          </View>
        ) : state._tag === "failed" ? (
          <View className="gap-4">
            <Notice tone="danger" message={state.message} />
            <Button fullWidth tone="secondary" label={m(AVALON_RETRY)} onPress={onRetry} />
          </View>
        ) : (
          <View className="gap-4">
            {state.ready.result.plain === true ? (
              <Text textRole="footnote" className="px-2 text-foreground-muted">
                {m(AVALON_LOOK_COPY.plain)}
              </Text>
            ) : null}
            {state.ready.result.saved === false ? (
              <Text textRole="footnote" className="px-2 text-foreground-muted">
                {m(AVALON_ENGINE_FILES.notSaved)}
              </Text>
            ) : null}
            {state.ready.result.keepsOld === true ? (
              <Text textRole="footnote" className="px-2 text-foreground-muted">
                {m(AVALON_PRINT_COPY.keepsOld)}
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
                label={state.ready.result.name}
                description={avalonPrintMetaLine(state.ready.result)}
                onPress={() => setViewing(true)}
              />
              <ListActionRow
                icon="square.and.arrow.up"
                label={gt`Share or save`}
                loading={sharing}
                disabled={sharing}
                onPress={() => void handleShare()}
              />
              {state.ready.result.mail?.canSend ? (
                <ListActionRow
                  icon="envelope"
                  label={m(AVALON_ENGINE_PAGE_COPY.email)}
                  loading={mailing}
                  disabled={mailing}
                  onPress={() => void handleEmail()}
                />
              ) : null}
            </ListSection>
          </View>
        )}
      </SheetScrollView>
      <FilePreviewModal
        source={
          state._tag !== "ready" || !viewing
            ? null
            : {
                kind: "pdf",
                uri: state.ready.file.uri,
                name: state.ready.result.name,
                mimeType: state.ready.result.mimeType,
              }
        }
        onRequestClose={() => setViewing(false)}
      />
    </Sheet>
  );
}
