import { KIN_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/kin/engine/pageCopy";
import { KIN_ENGINE_FILES } from "@t3tools/client-runtime/kin/engine/files";
import {
  kinParseAddresses,
  kinPrintBytes,
  kinPrintMetaLine,
  makeKinEnginePrintClient,
} from "@t3tools/client-runtime/kin/engine/prints";
import { KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinListSend } from "@t3tools/client-runtime/kin/kinLists";
import { runKinCommand } from "@t3tools/client-runtime/kin/kinRunCommand";
import type {
  KinEnginePrintMailResult,
  KinEnginePrintOption,
  KinEnginePrintResult,
} from "@t3tools/contracts";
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
import { KinWorkTextField } from "../components/KinWorkPieces";
import { kinHookApp } from "../state/kinHookApp";
import type { KinWorkTarget } from "../state/useKinWork";

const printClient = makeKinEnginePrintClient(kinHookApp.runtime);
const SHEET_CONTENT = { paddingHorizontal: 16, paddingTop: 16, gap: 20 } as const;

type ReadyFile = {
  readonly result: KinEnginePrintResult;
  readonly file: AttachmentPreviewFile;
};

type SheetState =
  | { readonly _tag: "loading" }
  | { readonly _tag: "failed"; readonly message: string }
  | { readonly _tag: "ready"; readonly ready: ReadyFile };

async function writePrintFile(
  result: KinEnginePrintResult,
): Promise<AttachmentPreviewFile | string> {
  try {
    return await writeGeneratedAttachmentFile({
      bytes: kinPrintBytes(result.pdfBase64),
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

/** Preview, share, save, or attach a Space record's A4 PDF to a mail send card on phone. */
export function EnginePrintSheet(props: {
  readonly target: KinWorkTarget;
  readonly space: string;
  readonly recordId: string;
  readonly option: KinEnginePrintOption;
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
  readonly target: KinWorkTarget;
  readonly space: string;
  readonly recordId: string;
  readonly option: KinEnginePrintOption;
  readonly onRetry: () => void;
  readonly onClose: () => void;
}) {
  const { target, space, recordId, option, onRetry, onClose } = props;
  const gt = useGT();
  const m = useMessages();
  const [state, setState] = useState<SheetState>({ _tag: "loading" });
  const [viewing, setViewing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [shareProblem, setShareProblem] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  const [toText, setToText] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [mailing, setMailing] = useState(false);
  const [mailProblem, setMailProblem] = useState<string | null>(null);
  const [mailSent, setMailSent] = useState<KinEnginePrintMailResult | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches the PDF from the host and writes a local preview file when this sheet mounts
  useEffect(() => {
    let active = true;
    void kinListSend({
      online: () => kinHookApp.kinHostConnected(target.environmentId),
      send: () =>
        runKinCommand(kinHookApp.registry, printClient.enginePrint, {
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
          message: answer.problem || m(KIN_ENGINE_PAGE_COPY.pdfFailed),
        });
        return;
      }
      const written = await writePrintFile(answer.value);
      if (!active) return;
      if (typeof written === "string") {
        setState({ _tag: "failed", message: written });
        return;
      }
      setToText(answer.value.mail?.to ?? "");
      setSubject(answer.value.mail?.subject ?? answer.value.title);
      setBody(answer.value.mail?.body ?? "");
      setState({ _tag: "ready", ready: { result: answer.value, file: written } });
    });

    return () => {
      active = false;
    };
  }, [option.id, recordId, space, target.environmentId, target.orgId, m]);

  const handleShare = async () => {
    if (state._tag !== "ready" || sharing) return;
    setSharing(true);
    setShareProblem(null);
    setShareProblem(await sharePrintFile(state.ready.file));
    setSharing(false);
  };

  const handleSendCard = async () => {
    if (state._tag !== "ready" || mailing) return;
    const to = kinParseAddresses(toText);
    if (to.length === 0) {
      setMailProblem(m(KIN_ENGINE_PAGE_COPY.needsAddress));
      return;
    }
    if (subject.trim() === "") {
      setMailProblem(m(KIN_ENGINE_PAGE_COPY.needsSubject));
      return;
    }
    setMailing(true);
    setMailProblem(null);
    const answer = await kinListSend({
      online: () => kinHookApp.kinHostConnected(target.environmentId),
      send: () =>
        runKinCommand(kinHookApp.registry, printClient.enginePrintMail, {
          environmentId: target.environmentId,
          input: {
            orgId: target.orgId,
            space,
            record: recordId,
            variant: option.id,
            to,
            subject: subject.trim(),
            body,
          },
        }),
    });
    setMailing(false);
    if (!answer.ok) {
      setMailProblem(answer.problem || m(KIN_ENGINE_PAGE_COPY.sendCardFailed));
      return;
    }
    setMailSent(answer.value);
    setComposing(false);
  };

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
            <Text textRole="body" className="text-foreground-muted">
              {gt`Preparing PDF…`}
            </Text>
          </View>
        ) : state._tag === "failed" ? (
          <View className="gap-4">
            <Notice tone="danger" message={state.message} />
            <Button fullWidth tone="secondary" label={m(KIN_RETRY)} onPress={onRetry} />
          </View>
        ) : (
          <View className="gap-4">
            {mailSent === null ? null : (
              <Notice message={m(KIN_ENGINE_PAGE_COPY.sendCardReady(mailSent.fileName))} />
            )}
            {state.ready.result.saved === undefined ? null : (
              <Text textRole="footnote" className="px-2 text-foreground-muted">
                {m(state.ready.result.saved ? KIN_ENGINE_FILES.saved : KIN_ENGINE_FILES.notSaved)}
              </Text>
            )}
            {shareProblem === null ? null : <Notice tone="danger" message={shareProblem} />}
            <ListSection>
              <ListRow
                icon="doc.text"
                label={state.ready.result.name}
                description={kinPrintMetaLine(state.ready.result)}
                onPress={() => setViewing(true)}
              />
              <ListActionRow
                icon="doc.text"
                label={gt`Preview PDF`}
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
                  label={composing ? gt`Hide email form` : m(KIN_ENGINE_PAGE_COPY.attachToEmail)}
                  onPress={() => {
                    setComposing((open) => !open);
                    setMailProblem(null);
                  }}
                />
              ) : null}
            </ListSection>
            {composing ? (
              <View className="gap-3">
                <ListSection title={gt`Outgoing email`}>
                  <KinWorkTextField
                    label={gt`To`}
                    value={toText}
                    placeholder="name@company.com"
                    keyboard="email"
                    disabled={mailing}
                    onChangeText={(next) => {
                      setToText(next);
                      setMailProblem(null);
                    }}
                  />
                  <KinWorkTextField
                    label={gt`Subject`}
                    value={subject}
                    disabled={mailing}
                    onChangeText={(next) => {
                      setSubject(next);
                      setMailProblem(null);
                    }}
                  />
                  <KinWorkTextField
                    label={gt`Message`}
                    value={body}
                    multiline
                    disabled={mailing}
                    onChangeText={setBody}
                  />
                </ListSection>
                {mailProblem === null ? null : <Notice tone="danger" message={mailProblem} />}
                <Button
                  fullWidth
                  tone="primary"
                  label={m(KIN_ENGINE_PAGE_COPY.createSendCard)}
                  loading={mailing}
                  disabled={mailing}
                  onPress={() => void handleSendCard()}
                />
              </View>
            ) : null}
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
