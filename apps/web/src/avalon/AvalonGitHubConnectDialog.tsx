import {
  AVALON_GITHUB_COPY as COPY,
  avalonGitHubSheet,
  type createAvalonGitHubActions,
} from "@t3tools/client-runtime/avalon/avalonGitHub";
import { AVALON_GITHUB_VIEW_COPY as VIEW } from "@t3tools/client-runtime/avalon/avalonGitHubView";
import type { AvalonGitHubStatus } from "@t3tools/contracts/avalonConnections";
import { useMessages } from "gt-react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useId, useState } from "react";

import { Alert, AlertAction, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Skeleton } from "../components/ui/skeleton";
import { writeTextToClipboard } from "../hooks/useCopyToClipboard";
import { useAvalonFormDiscard } from "./AvalonFormDiscard";

/** Getting a sign-in code: on its way, or why it didn't come. */
export interface AvalonGitHubCode {
  readonly busy: boolean;
  readonly problem: string | null;
}

/** Connects GitHub with a code it opens on, which one button copies and takes to GitHub. */
export function AvalonGitHubConnectDialog(props: {
  readonly status: AvalonGitHubStatus | null;
  readonly actions: ReturnType<typeof createAvalonGitHubActions>;
  readonly code: AvalonGitHubCode;
  readonly onGetCode: () => void;
  readonly onClose: () => void;
}) {
  const { actions, code } = props;
  const m = useMessages();
  const step = avalonGitHubSheet(props.status);
  const [others, setOthers] = useState(false);
  const [sending, setSending] = useState(false);
  const [tokenProblem, setTokenProblem] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [copied, setCopied] = useState<boolean | null>(null);
  const tokenId = useId();
  const busy = sending || code.busy;
  const problem =
    tokenProblem ?? code.problem ?? (step.step === "start" && !code.busy ? step.failed : null);

  const connectWithToken = async () => {
    if (busy) return;
    setSending(true);
    setTokenProblem(null);
    const outcome = await actions.connectWithToken(token);
    setSending(false);
    if (outcome.ok) setToken("");
    else setTokenProblem(outcome.problem);
  };
  const discard = useAvalonFormDiscard(
    step.step !== "done" && token.trim() !== "",
    () => {
      if (step.step === "code") void actions.cancel();
      props.onClose();
    },
    { saving: sending },
  );
  const openGitHub = (url: string) => window.open(url, "_blank", "noopener,noreferrer");
  const openOnly = (url: string) => (
    <Button
      type="button"
      size="xs"
      variant="outline"
      className="self-start"
      onClick={() => openGitHub(url)}
    >
      {m(VIEW.openOnly)}
    </Button>
  );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !sending) discard.close();
      }}
    >
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{COPY.sheetTitle}</DialogTitle>
          <DialogDescription>{COPY.intro}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {step.step === "done" ? (
            <p className="flex items-center gap-2 text-sm text-foreground" aria-live="polite">
              <CheckIcon aria-hidden className="size-4 shrink-0 text-success-foreground" />
              {step.detail}
            </p>
          ) : (
            <div className="flex flex-col gap-4">
              <Alert variant="info" size="compact" role="note">
                <AlertDescription>{m(VIEW.connectNotice)}</AlertDescription>
              </Alert>
              <div className="flex flex-col items-center gap-3 py-2 text-center">
                {step.step === "code" ? (
                  <>
                    <p
                      className="font-mono text-3xl font-semibold tracking-widest text-foreground"
                      aria-label={VIEW.codeLabel(step.code, m)}
                    >
                      {step.code}
                    </p>
                    <Button
                      type="button"
                      size="lg"
                      onClick={() => {
                        // Copied first: once GitHub's tab has the focus, this one may not write.
                        void writeTextToClipboard(step.code)
                          .catch(() => false)
                          .then((ok) => {
                            setCopied(ok);
                            // Leaving without the code would only send them back for it.
                            if (ok) openGitHub(step.url);
                          });
                      }}
                    >
                      {copied === true ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
                      {m(VIEW.copyAndOpen)}
                    </Button>
                    {copied === false ? (
                      <Alert variant="warning" className="text-start">
                        <AlertDescription>{m(VIEW.copyFailed)}</AlertDescription>
                        <AlertAction>{openOnly(step.url)}</AlertAction>
                      </Alert>
                    ) : null}
                    <p className="text-pretty text-xs text-muted-foreground">{m(VIEW.codeSteps)}</p>
                    <p className="text-sm text-muted-foreground" aria-live="polite">
                      {COPY.waiting}
                    </p>
                  </>
                ) : code.busy ? (
                  <div role="status" aria-label={COPY.gettingCode}>
                    <Skeleton className="h-9 w-52" />
                  </div>
                ) : (
                  <Button type="button" disabled={busy} onClick={props.onGetCode}>
                    {m(VIEW.newCode)}
                  </Button>
                )}
              </div>
              {problem === null ? null : (
                <Alert variant="error">
                  <AlertDescription>{problem}</AlertDescription>
                </Alert>
              )}
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="self-start"
                aria-expanded={others}
                onClick={() => setOthers(!others)}
              >
                {m(VIEW.otherWays)}
              </Button>
              {others ? (
                <form
                  className="flex flex-col gap-3 rounded-lg bg-muted/50 p-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void connectWithToken();
                  }}
                >
                  {step.step === "code" && copied !== false ? openOnly(step.url) : null}
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={tokenId}>{COPY.tokenLabel}</Label>
                    <Input
                      id={tokenId}
                      type="password"
                      value={token}
                      placeholder={COPY.tokenPlaceholder}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(event) => setToken(event.target.value)}
                    />
                    <p className="text-xs text-muted-foreground">{COPY.tokenHint}</p>
                  </div>
                  <Button
                    type="submit"
                    size="sm"
                    variant="outline"
                    className="self-start"
                    disabled={busy || token.trim() === ""}
                    aria-busy={sending}
                  >
                    {sending ? COPY.connecting : COPY.tokenConnect}
                  </Button>
                </form>
              ) : null}
            </div>
          )}
        </DialogPanel>
        <DialogFooter>
          {step.step === "done" ? (
            <Button type="button" onClick={props.onClose}>
              {COPY.done}
            </Button>
          ) : (
            <Button type="button" variant="outline" disabled={sending} onClick={discard.close}>
              {COPY.cancel}
            </Button>
          )}
        </DialogFooter>
        {discard.ask}
      </DialogPopup>
    </Dialog>
  );
}
