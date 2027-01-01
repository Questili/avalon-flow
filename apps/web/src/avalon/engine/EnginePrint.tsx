import { useAtomValue } from "@effect/atom-react";
import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import { AVALON_ENGINE_FILES } from "@t3tools/client-runtime/avalon/engine/files";
import {
  AVALON_LOOK_COPY,
  AVALON_PRINT_COPY,
  avalonParseAddresses,
  avalonPrintBytes,
  avalonPrintLacks,
  avalonPrintMetaLine,
  makeAvalonEnginePrintClient,
} from "@t3tools/client-runtime/avalon/engine/prints";
import { makeAvalonEnginePrintHooks } from "@t3tools/client-runtime/avalon/engine/printHooks";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonListSend } from "@t3tools/client-runtime/avalon/avalonLists";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";
import type {
  AvalonEnginePrintOption,
  AvalonEnginePrintResult,
} from "@t3tools/contracts/avalonEnginePrints";
import { useGT, useMessages } from "gt-react";
import { DownloadIcon, MailIcon, PrinterIcon, Share2Icon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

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
import { avalonLazy, AvalonLazy } from "../AvalonLazy";
import { useAvalonOpenChat, useAvalonOpenHome } from "../useAvalonOpenChat";
import type { AvalonWorkTarget } from "../useAvalonWork";

const printClient = makeAvalonEnginePrintClient(avalonHookApp.runtime);
const { useAvalonOpenMail, useAvalonSendPage } = makeAvalonEnginePrintHooks(avalonHookApp, {
  useAvalonOpenChat,
  useAvalonOpenHome,
});
export { useAvalonSendPage };

// The viewer Files uses: many phone browsers can't draw a PDF in a plain frame, and show an empty box.
const PdfFrame = avalonLazy(() =>
  import("../../components/files/BrowserDocumentFrame").then((module) => ({
    default: module.BrowserDocumentFrame,
  })),
);

type PrintState =
  | { readonly _tag: "loading" }
  | { readonly _tag: "failed"; readonly message: string }
  | {
      readonly _tag: "ready";
      readonly result: AvalonEnginePrintResult;
      readonly url: string;
      readonly bytes: Uint8Array;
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
  readonly onClose: () => void;
}) {
  const { option, onClose } = props;
  const [attempt, setAttempt] = useState(0);

  return (
    <Dialog
      open={option !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogPopup className="max-w-3xl">
        {option === null ? null : (
          <PrintDialogBody
            key={`${props.recordId}:${option.id}:${attempt}`}
            target={props.target}
            space={props.space}
            recordId={props.recordId}
            option={option}
            online={props.online}
            onRetry={() => setAttempt((n) => n + 1)}
            onClose={onClose}
          />
        )}
      </DialogPopup>
    </Dialog>
  );
}

function PrintDialogBody(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly recordId: string;
  readonly option: AvalonEnginePrintOption;
  readonly online: boolean;
  readonly onRetry: () => void;
  readonly onClose: () => void;
}) {
  const { target, space, recordId, option, online, onRetry, onClose } = props;
  const gt = useGT();
  const m = useMessages();
  const [state, setState] = useState<PrintState>({ _tag: "loading" });
  const [mailing, setMailing] = useState(false);
  const [adding, setAdding] = useState(false);
  const mayAdd = useAtomValue(avalonClient.companyProfileSet.permissionAtom(target.environmentId));
  const [mailError, setMailError] = useState<string | null>(null);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const openMail = useAvalonOpenMail(target);

  const isOnline = useEffectEvent(() => online);
  const failedText = useEffectEvent(() => m(AVALON_ENGINE_PAGE_COPY.pdfFailed));
  // Each print is filed on the record, so one opening prints once: a connection that drops and comes
  // back neither takes the page away nor prints it again.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the PDF from the host when this print view mounts, and revokes its blob URL on unmount
  useEffect(() => {
    let active = true;
    let madeUrl: string | null = null;
    void avalonListSend({
      online: () => isOnline(),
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
    }).then((answer) => {
      if (!active) return;
      if (!answer.ok) {
        setState({
          _tag: "failed",
          message: answer.problem || failedText(),
        });
        return;
      }
      const bytes = avalonPrintBytes(answer.value.pdfBase64);
      madeUrl = URL.createObjectURL(
        new Blob([bytes.buffer as ArrayBuffer], { type: answer.value.mimeType }),
      );
      setState({ _tag: "ready", result: answer.value, url: madeUrl, bytes });
    });

    return () => {
      active = false;
      if (madeUrl !== null) URL.revokeObjectURL(madeUrl);
    };
  }, [option.id, recordId, space, target.environmentId, target.orgId]);

  const handleShare = async () => {
    if (state._tag !== "ready") return;
    setShareNote(null);
    try {
      const file = new File([state.bytes.buffer as ArrayBuffer], state.result.name, {
        type: state.result.mimeType,
      });
      await navigator.share({ files: [file], title: state.result.title });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setShareNote(gt`Sharing isn't available here. Download the PDF instead.`);
    }
  };

  const handleEmail = async () => {
    if (state._tag !== "ready" || mailing) return;
    const { result } = state;
    setMailing(true);
    setMailError(null);
    const answer = await avalonListSend({
      online: () => online,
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
      setMailError(answer.problem || m(AVALON_ENGINE_PAGE_COPY.emailFailed));
      return;
    }
    onClose();
    openMail(answer.value);
  };

  const lacks = state._tag === "ready" ? avalonPrintLacks(state.result, m) : null;
  const shareable = state._tag === "ready" && canSharePdf(state.result.name, state.bytes);

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <span className="flex items-center gap-2">
            <PrinterIcon className="size-4 shrink-0 text-muted-foreground" />
            {option.label}
          </span>
        </DialogTitle>
        {state._tag === "ready" ? (
          <DialogDescription>
            {state.result.name} · {avalonPrintMetaLine(state.result)}
          </DialogDescription>
        ) : null}
      </DialogHeader>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 pb-4">
        {state._tag === "loading" ? (
          <p role="status" className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
            <Spinner />
            {gt`Preparing PDF…`}
          </p>
        ) : state._tag === "failed" ? (
          <div className="flex flex-col items-start gap-3">
            <Alert variant="error">
              <AlertDescription>{state.message}</AlertDescription>
            </Alert>
            <Button size="sm" variant="outline" onClick={onRetry}>
              {m(AVALON_RETRY)}
            </Button>
          </div>
        ) : (
          <>
            {state.result.plain === true ? (
              <p role="status" className="text-xs text-muted-foreground">
                {m(AVALON_LOOK_COPY.plain)}
              </p>
            ) : null}
            {state.result.saved === false ? (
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
              <AvalonLazy fallback={<Spinner className="m-auto size-4" />}>
                <PdfFrame pdf src={state.url} title={state.result.name} />
              </AvalonLazy>
            </div>
          </>
        )}
      </div>

      <DialogFooter>
        {state._tag === "ready" ? (
          <>
            <Button
              size="sm"
              variant="outline"
              render={<a href={state.url} download={state.result.name} />}
            >
              <DownloadIcon />
              {gt`Download`}
            </Button>
            {shareable ? (
              <Button size="sm" variant="outline" onClick={() => void handleShare()}>
                <Share2Icon />
                {gt`Share`}
              </Button>
            ) : null}
            {state.result.mail?.canSend ? (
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
        ) : null}
        <Button size="sm" variant="ghost" onClick={onClose}>
          {gt`Close`}
        </Button>
      </DialogFooter>
      {adding ? (
        <AvalonCompanyDetailsDialog
          {...target}
          onClose={(saved) => (saved ? onRetry() : setAdding(false))}
        />
      ) : null}
    </>
  );
}
