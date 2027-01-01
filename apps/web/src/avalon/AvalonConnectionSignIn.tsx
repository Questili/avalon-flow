import {
  AVALON_CONNECTIONS_COPY as COPY,
  AVALON_OWNER_CLIENT_SETUP,
  type AvalonOwnerClientService,
} from "@t3tools/client-runtime/avalon/avalonConnections";
import { useMessages } from "gt-react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useEffect, useEffectEvent, useId, useState } from "react";

import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { namedClipboardTarget, useCopyToClipboard } from "../hooks/useCopyToClipboard";

/**
 * Opens the window the service's sign-in page loads in. It opens blank on the owner's click, so
 * the browser doesn't block it while the host prepares the address. Unnamed, so no other page can
 * find it by name.
 */
export function openSignInWindow(): Window | null {
  return window.open("about:blank", "", "popup,width=520,height=720");
}

const parseUrl = (text: string) => (URL.canParse(text) ? new URL(text) : null);

/** The address to copy, with a Copy button. */
function CopyAddress(props: { readonly address: string }) {
  const m = useMessages();
  const { copyToClipboard, isCopied: copied } = useCopyToClipboard({
    target: namedClipboardTarget(props.address),
  });
  return (
    <div className="flex items-center gap-2">
      <code className="min-w-0 flex-1 break-all rounded-md bg-muted/50 px-2 py-1.5 text-xs">
        {props.address}
      </code>
      <Button
        type="button"
        size="xs"
        variant="outline"
        onClick={() => copyToClipboard(props.address)}
      >
        {copied ? <CheckIcon /> : <CopyIcon />}
        {copied ? m(COPY.copied) : m(COPY.copy)}
      </Button>
    </div>
  );
}

/** The one-time setup at Google or Microsoft: numbered steps, the exact return address, fields. */
export function OwnerClientSetup(props: {
  readonly service: AvalonOwnerClientService;
  readonly signInAddress: string;
  readonly disabled: boolean;
  /** Whether closing now would lose what was typed here. */
  readonly onTyped: (typed: boolean) => void;
  readonly onSave: (clientId: string, clientSecret: string) => Promise<string | null>;
}) {
  const m = useMessages();
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const ids = { id: useId(), secret: useId() };
  const typed = clientId.trim() !== "" || clientSecret.trim() !== "";
  const reportTyped = useEffectEvent(props.onTyped);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- informs the enclosing dialog whether closing would lose these keys
  useEffect(() => {
    reportTyped(typed);
    return () => reportTyped(false);
  }, [typed]);
  const setup = AVALON_OWNER_CLIENT_SETUP[props.service];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h3 className="text-sm font-medium">{m(setup.title)}</h3>
        <p className="text-xs text-muted-foreground">{m(setup.detail)}</p>
      </div>
      <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm">
        {setup.steps.map((step) => (
          <li key={step.text}>
            {step.address ? (
              <div className="flex flex-col gap-1.5">
                <span>{m(step.text)}</span>
                <CopyAddress address={props.signInAddress} />
              </div>
            ) : (
              m(step.text)
            )}
          </li>
        ))}
      </ol>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={ids.id}>{m(setup.clientIdLabel)}</Label>
        <Input
          id={ids.id}
          value={clientId}
          placeholder={m(setup.clientIdPlaceholder)}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setClientId(event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={ids.secret}>{m(setup.secretLabel)}</Label>
        <Input
          id={ids.secret}
          type="password"
          value={clientSecret}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setClientSecret(event.target.value)}
        />
        <p className="text-xs text-muted-foreground">{m(COPY.keyHint)}</p>
      </div>
      {problem === null ? null : (
        <Alert variant="error">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      )}
      <Button
        type="button"
        className="self-start"
        disabled={props.disabled || busy}
        aria-busy={busy}
        onClick={() => {
          setBusy(true);
          setProblem(null);
          void props.onSave(clientId, clientSecret).then((failed) => {
            setBusy(false);
            setProblem(failed);
          });
        }}
      >
        {m(COPY.saveClient)}
      </Button>
    </div>
  );
}

/**
 * While the owner signs in at the service: the return page hands the result back to this
 * window, or the owner pastes the address it landed on.
 */
export function SignInWaiting(props: {
  readonly host: string;
  readonly authorizationUrl: string;
  readonly signInAddress: string;
  /** The `state` this sign-in was started with. */
  readonly signInId: string;
  readonly popup: Window | null;
  readonly onFinish: (response: string) => Promise<string | null>;
}) {
  const m = useMessages();
  const [pasted, setPasted] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const id = useId();
  const finish = (response: string) => {
    setBusy(true);
    setProblem(null);
    void props.onFinish(response).then((failed) => {
      setBusy(false);
      setProblem(failed);
    });
  };
  const received = useEffectEvent(finish);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for the sign-in window's message, outside React.
  useEffect(() => {
    const origin = parseUrl(props.signInAddress)?.origin;
    const popup = props.popup;
    const signInId = props.signInId;
    if (origin === undefined || popup === null) return;
    // Only this sign-in's own window, answering this sign-in: any page can post here.
    const receive = (event: MessageEvent) => {
      const data: unknown = event.data;
      if (event.origin !== origin || event.source !== popup) return;
      if (typeof data !== "object" || data === null) return;
      if (!("type" in data)) return;
      if (data.type !== "kin-sign-in") return;
      if (!("response" in data) || typeof data.response !== "string") return;
      if (parseUrl(data.response)?.searchParams.get("state") !== signInId) return;
      popup.close();
      received(data.response);
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [props.signInAddress, props.popup, props.signInId]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h3 className="text-sm font-medium">{m(COPY.waiting)}</h3>
        <p className="text-xs text-muted-foreground">{COPY.waitingDetail(props.host, m)}</p>
      </div>
      {props.popup !== null ? null : (
        <Button
          className="self-start"
          render={<a href={props.authorizationUrl} target="_blank" rel="noopener noreferrer" />}
        >
          {COPY.signInTo(props.host, m)}
        </Button>
      )}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={id}>{m(COPY.pasteLabel)}</Label>
        <div className="flex gap-2">
          <Input
            id={id}
            value={pasted}
            placeholder={m(COPY.pastePlaceholder)}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setPasted(event.target.value)}
          />
          <Button
            type="button"
            variant="outline"
            disabled={busy || pasted.trim() === ""}
            aria-busy={busy}
            onClick={() => finish(pasted)}
          >
            {m(COPY.finish)}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{m(COPY.pasteHint)}</p>
      </div>
      {problem === null ? null : (
        <Alert variant="error">
          <AlertDescription role="alert">{problem}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
