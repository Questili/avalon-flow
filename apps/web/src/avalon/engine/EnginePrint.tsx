import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import { AVALON_ENGINE_FILES } from "@t3tools/client-runtime/avalon/engine/files";
import {
  avalonParseAddresses,
  avalonPrintBytes,
  avalonPrintMetaLine,
  makeAvalonEnginePrintClient,
} from "@t3tools/client-runtime/avalon/engine/prints";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonListSend } from "@t3tools/client-runtime/avalon/avalonLists";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";
import type {
  AvalonEnginePrintMailResult,
  AvalonEnginePrintOption,
  AvalonEnginePrintResult,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { DownloadIcon, MailIcon, PrinterIcon, Share2Icon } from "lucide-react";
import { useEffect, useId, useState } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Spinner } from "../../components/ui/spinner";
import { Textarea } from "../../components/ui/textarea";
import { avalonHookApp } from "../avalonHookApp";
import type { AvalonWorkTarget } from "../useAvalonWork";

const printClient = makeAvalonEnginePrintClient(avalonHookApp.runtime);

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

/** Preview, download, share, or attach any Space record's A4 PDF to a mail send card. */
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
  const [composing, setComposing] = useState(false);
  const [toText, setToText] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [mailing, setMailing] = useState(false);
  const [mailError, setMailError] = useState<string | null>(null);
  const [mailSent, setMailSent] = useState<AvalonEnginePrintMailResult | null>(null);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const toId = useId();
  const subjectId = useId();
  const bodyId = useId();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the PDF from the host when this print view mounts, and revokes its blob URL on unmount
  useEffect(() => {
    let active = true;
    let madeUrl: string | null = null;
    void avalonListSend({
      online: () => online,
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
          message: answer.problem || m(AVALON_ENGINE_PAGE_COPY.pdfFailed),
        });
        return;
      }
      const bytes = avalonPrintBytes(answer.value.pdfBase64);
      madeUrl = URL.createObjectURL(
        new Blob([bytes.buffer as ArrayBuffer], { type: answer.value.mimeType }),
      );
      setToText(answer.value.mail?.to ?? "");
      setSubject(answer.value.mail?.subject ?? answer.value.title);
      setBody(answer.value.mail?.body ?? "");
      setState({ _tag: "ready", result: answer.value, url: madeUrl, bytes });
    });

    return () => {
      active = false;
      if (madeUrl !== null) URL.revokeObjectURL(madeUrl);
    };
  }, [option.id, recordId, space, target.environmentId, target.orgId, online, m]);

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

  const handleSendCard = async () => {
    if (state._tag !== "ready" || mailing) return;
    const to = avalonParseAddresses(toText);
    if (to.length === 0) {
      setMailError(m(AVALON_ENGINE_PAGE_COPY.needsAddress));
      return;
    }
    if (subject.trim() === "") {
      setMailError(m(AVALON_ENGINE_PAGE_COPY.needsSubject));
      return;
    }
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
            to,
            subject: subject.trim(),
            body,
          },
        }),
    });
    setMailing(false);
    if (!answer.ok) {
      setMailError(answer.problem || m(AVALON_ENGINE_PAGE_COPY.sendCardFailed));
      return;
    }
    setMailSent(answer.value);
    setComposing(false);
  };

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
            {mailSent === null ? null : (
              <Alert variant="info">
                <AlertDescription>
                  {m(AVALON_ENGINE_PAGE_COPY.sendCardReadyReview(mailSent.fileName))}
                </AlertDescription>
              </Alert>
            )}
            {state.result.saved === undefined ? null : (
              <p role="status" className="text-xs text-muted-foreground">
                {m(state.result.saved ? AVALON_ENGINE_FILES.saved : AVALON_ENGINE_FILES.notSaved)}
              </p>
            )}
            {shareNote === null ? null : (
              <Alert variant="info">
                <AlertDescription>{shareNote}</AlertDescription>
              </Alert>
            )}
            {composing ? (
              <div className="flex flex-col gap-3 rounded-lg border border-border p-4">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={toId}>{gt`To`}</Label>
                  <Input
                    id={toId}
                    type="email"
                    value={toText}
                    placeholder="name@company.com"
                    disabled={mailing}
                    onChange={(event) => {
                      setToText(event.target.value);
                      setMailError(null);
                    }}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={subjectId}>{gt`Subject`}</Label>
                  <Input
                    id={subjectId}
                    value={subject}
                    disabled={mailing}
                    onChange={(event) => {
                      setSubject(event.target.value);
                      setMailError(null);
                    }}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={bodyId}>{gt`Message`}</Label>
                  <Textarea
                    id={bodyId}
                    rows={4}
                    value={body}
                    disabled={mailing}
                    onChange={(event) => setBody(event.target.value)}
                  />
                </div>
                {mailError === null ? null : (
                  <Alert variant="error">
                    <AlertDescription>{mailError}</AlertDescription>
                  </Alert>
                )}
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={mailing}
                    onClick={() => {
                      setComposing(false);
                      setMailError(null);
                    }}
                  >
                    {gt`Cancel`}
                  </Button>
                  <Button
                    size="sm"
                    disabled={mailing || !online}
                    onClick={() => void handleSendCard()}
                  >
                    {mailing ? <Spinner /> : <MailIcon />}
                    {m(AVALON_ENGINE_PAGE_COPY.createSendCard)}
                  </Button>
                </div>
              </div>
            ) : (
              // oxlint-disable-next-line react/iframe-missing-sandbox -- browsers will not render a PDF in a sandboxed frame; src is a local blob made here
              <iframe
                title={state.result.name}
                src={state.url}
                className="h-[52vh] min-h-72 w-full rounded-md border border-border bg-white sm:h-[60vh]"
              />
            )}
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
                variant={composing ? "secondary" : "outline"}
                disabled={!online}
                onClick={() => {
                  setComposing((open) => !open);
                  setMailError(null);
                }}
              >
                <MailIcon />
                {composing ? gt`Back to preview` : m(AVALON_ENGINE_PAGE_COPY.attachToEmail)}
              </Button>
            ) : null}
          </>
        ) : null}
        <Button size="sm" variant="ghost" onClick={onClose}>
          {gt`Close`}
        </Button>
      </DialogFooter>
    </>
  );
}
