import { useAtomValue } from "@effect/atom-react";
import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import { AVALON_ENGINE_FILES } from "@t3tools/client-runtime/avalon/engine/files";
import {
  AVALON_LOOK_COPY,
  AVALON_PRINT_COPY,
  avalonPrintBytes,
  avalonPrintLacks,
  avalonPrintMetaLine,
} from "@t3tools/client-runtime/avalon/engine/prints";
import {
  makeAvalonEnginePrintHooks,
  useAvalonPrinted,
} from "@t3tools/client-runtime/avalon/engine/printHooks";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonHostWhen } from "@t3tools/client-runtime/avalon/avalonHostCare";
import { avalonNowMs } from "@t3tools/client-runtime/avalon/avalonNow";
import type { AvalonListOutcome } from "@t3tools/client-runtime/avalon/avalonLists";
import type {
  AvalonEnginePrintMailResult,
  AvalonEnginePrintOption,
  AvalonEnginePrintResult,
} from "@t3tools/contracts/avalonEnginePrints";
import { useGT, useMessages } from "gt-react";
import { DownloadIcon, MailIcon, PrinterIcon, Share2Icon } from "lucide-react";
import { useState } from "react";

import { Alert, AlertAction, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Spinner } from "../../components/ui/spinner";
import { AvalonCompanyDetailsDialog } from "../AvalonCompanyProfile";
import { avalonClient } from "../avalonClient";
import { avalonHookApp } from "../avalonHookApp";
import { AvalonPdfFrame } from "../AvalonPdfFrame";
import { useAvalonOpenChat, useAvalonOpenHome } from "../useAvalonOpenChat";
import type { AvalonWorkTarget } from "../useAvalonWork";

const { useAvalonOpenMail, useAvalonSendPage, printPage, mailPage } = makeAvalonEnginePrintHooks(
  avalonHookApp,
  { useAvalonOpenChat, useAvalonOpenHome },
);
export { useAvalonSendPage };

interface PdfFile {
  readonly url: string;
  readonly bytes: Uint8Array;
}
const PDF_FILES = {
  make: ({ pdfBase64, mimeType }: AvalonEnginePrintResult): PdfFile => {
    const bytes = avalonPrintBytes(pdfBase64);
    const url = URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: mimeType }));
    return { url, bytes };
  },
  drop: ({ url }: PdfFile) => URL.revokeObjectURL(url),
};

function canSharePdf(name: string, bytes: Uint8Array): boolean {
  if (typeof navigator === "undefined" || typeof navigator.share !== "function") return false;
  if (typeof navigator.canShare !== "function") return false;
  try {
    const file = new File([bytes.buffer as ArrayBuffer], name, { type: "application/pdf" });
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

/** Preview, download, share or email any Space record's PDF: the email opens as its card in the chat. */
export function EnginePrintDialog(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly recordId: string;
  readonly option: AvalonEnginePrintOption | null;
  readonly online: boolean;
  /** When the host last answered for this record: the preview follows it. */
  readonly readAt: number | null;
  readonly onClose: () => void;
}) {
  const { target, option, onClose } = props;
  const openMail = useAvalonOpenMail(target);
  const page = { space: props.space, record: props.recordId, variant: option?.id ?? "" };

  return (
    <Dialog
      open={option !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogPopup className="max-w-3xl">
        {option === null ? null : (
          <EnginePrintBody
            key={`${props.recordId}:${option.id}`}
            target={target}
            option={option}
            online={props.online}
            readAt={props.readAt}
            print={() => printPage(target, page)}
            mail={() => mailPage(target, page)}
            onMailed={openMail}
            onClose={onClose}
          />
        )}
      </DialogPopup>
    </Dialog>
  );
}

export function EnginePrintBody(props: {
  readonly target: AvalonWorkTarget;
  readonly option: AvalonEnginePrintOption;
  readonly online: boolean;
  readonly readAt: number | null;
  readonly print: () => Promise<AvalonListOutcome<AvalonEnginePrintResult>>;
  readonly mail: () => Promise<AvalonListOutcome<AvalonEnginePrintMailResult>>;
  readonly onMailed: (card: AvalonEnginePrintMailResult) => void;
  readonly onClose: () => void;
}) {
  const { target, option, online, readAt, print, onClose } = props;
  const gt = useGT();
  const m = useMessages();
  const [mailing, setMailing] = useState(false);
  const [adding, setAdding] = useState(false);
  const mayAdd = useAtomValue(avalonClient.companyProfileSet.permissionAtom(target.environmentId));
  const [mailError, setMailError] = useState<string | null>(null);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const printed = useAvalonPrinted({ print, online, readAt }, PDF_FILES);
  const { isCurrent, problem } = printed;
  const shown = problem === null ? printed.page : null;
  const time = shown === null ? "" : avalonHostWhen(avalonNowMs())(shown.at);

  const handleShare = async () => {
    if (shown === null || !isCurrent) return;
    setShareNote(null);
    try {
      const { result, file } = shown;
      const sharing = new File([file.bytes.buffer as ArrayBuffer], result.name, {
        type: result.mimeType,
      });
      await navigator.share({ files: [sharing], title: result.title });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setShareNote(gt`Sharing isn't available here. Download the PDF instead.`);
    }
  };

  const handleEmail = async () => {
    if (mailing) return;
    setMailing(true);
    setMailError(null);
    const answer = await props.mail();
    setMailing(false);
    if (!answer.ok) {
      setMailError(answer.problem || m(AVALON_ENGINE_PAGE_COPY.emailFailed));
      return;
    }
    onClose();
    props.onMailed(answer.value);
  };

  const lacks = shown === null ? null : avalonPrintLacks(shown.result, m);
  const shareable = shown !== null && canSharePdf(shown.result.name, shown.file.bytes);
  const preparing = (
    <>
      <Spinner />
      {gt`Preparing PDF…`}
    </>
  );

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <span className="flex items-center gap-2">
            <PrinterIcon className="size-4 shrink-0 text-muted-foreground" />
            {option.label}
          </span>
        </DialogTitle>
        {shown === null ? null : (
          <DialogDescription>
            {isCurrent || !online ? (
              `${shown.result.name} · ${avalonPrintMetaLine(shown.result)}`
            ) : (
              <span role="status" className="flex items-center gap-2">
                {preparing}
              </span>
            )}
          </DialogDescription>
        )}
      </DialogHeader>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 pb-4">
        {problem !== null ? (
          <div className="flex flex-col items-start gap-3">
            <Alert variant="error">
              <AlertDescription>{problem || m(AVALON_ENGINE_PAGE_COPY.pdfFailed)}</AlertDescription>
            </Alert>
            <Button size="sm" variant="outline" onClick={printed.again}>
              {m(AVALON_RETRY)}
            </Button>
          </div>
        ) : shown === null ? (
          <p role="status" className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
            {preparing}
          </p>
        ) : (
          <>
            {online ? null : (
              <Alert variant="info">
                <AlertDescription>
                  {gt`You're offline. This is how it was at ${time}.`}
                </AlertDescription>
              </Alert>
            )}
            {shown.result.plain === true ? (
              <p role="status" className="text-xs text-muted-foreground">
                {m(AVALON_LOOK_COPY.plain)}
              </p>
            ) : null}
            {shown.result.saved === false ? (
              <p role="status" className="text-xs text-muted-foreground">
                {m(AVALON_ENGINE_FILES.notSaved)}
              </p>
            ) : null}
            {lacks === null ? null : (
              <Alert variant="warning">
                <AlertDescription>{lacks}</AlertDescription>
                {mayAdd ? (
                  <AlertAction>
                    <Button size="xs" variant="outline" onClick={() => setAdding(true)}>
                      {m(AVALON_PRINT_COPY.add)}
                    </Button>
                  </AlertAction>
                ) : null}
              </Alert>
            )}
            {mailError === null ? null : (
              <Alert variant="error">
                <AlertDescription>{mailError}</AlertDescription>
              </Alert>
            )}
            {shareNote === null ? null : (
              <Alert variant="info">
                <AlertDescription>{shareNote}</AlertDescription>
              </Alert>
            )}
            <div className="flex h-[52vh] min-h-72 w-full shrink-0 flex-col overflow-hidden rounded-md border border-border sm:h-[60vh]">
              <AvalonPdfFrame
                src={shown.file.url}
                title={shown.result.name}
                documentId={option.id}
              />
            </div>
          </>
        )}
      </div>

      <DialogFooter>
        {shown === null ? null : (
          <>
            <Button
              size="sm"
              variant="outline"
              {...(isCurrent
                ? { render: <a href={shown.file.url} download={shown.result.name} /> }
                : { disabled: true })}
            >
              <DownloadIcon />
              {gt`Download`}
            </Button>
            {shareable ? (
              <Button
                size="sm"
                variant="outline"
                disabled={!isCurrent}
                onClick={() => void handleShare()}
              >
                <Share2Icon />
                {gt`Share`}
              </Button>
            ) : null}
            {shown.result.mail?.canSend ? (
              <Button
                size="sm"
                variant="outline"
                disabled={mailing || !online}
                onClick={() => void handleEmail()}
              >
                {mailing ? <Spinner /> : <MailIcon />}
                {m(AVALON_ENGINE_PAGE_COPY.email)}
              </Button>
            ) : null}
          </>
        )}
        <Button size="sm" variant="ghost" onClick={onClose}>
          {gt`Close`}
        </Button>
      </DialogFooter>
      {adding ? (
        <AvalonCompanyDetailsDialog
          {...target}
          onClose={(saved) => {
            setAdding(false);
            if (saved) printed.again();
          }}
        />
      ) : null}
    </>
  );
}
