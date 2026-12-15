import { useAtomValue } from "@effect/atom-react";
import {
  KIN_RECOVERY_COPY,
  kinRecoveryCodeLine,
  kinRecoverySignInLink,
  redeemKinRecoveryCode,
} from "@t3tools/client-runtime/kin/kinRecovery";
import { kinRecoveryPairPage } from "@t3tools/client-runtime/kin/kinRecoveryAddress";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import { executeAtomQuery, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, KinOrgId, KinRecoveryCodeMade } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { msg, useMessages } from "gt-react";
import { type ReactNode, useState } from "react";

import { Alert, AlertDescription } from "../components/ui/alert";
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
import { StandalonePage, StandalonePageHeader } from "../components/ui/standalone-page";
import { submitServerAuthCredential } from "../environments/primary";
import { namedClipboardTarget, useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { KinConfirm } from "./KinConfirm";
import { kinClient } from "./kinClient";
import { KinSettingsRow, KinSettingsSection } from "./settings/KinSettingsLayout";
import { useNowMinuteMs } from "./useKinClock";

interface Target {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
}

const codeAtom = ({ environmentId, orgId }: Target) =>
  kinClient.recoveryCode({ environmentId, input: { orgId } });

/** An owner-level person's own recovery code in Your devices; nothing for anyone else. */
export function KinRecoveryCode(props: Target) {
  const may = useAtomValue(kinClient.recoveryCodeMake.permissionAtom(props.environmentId));
  return may ? <KinRecoveryCodeSection {...props} /> : null;
}

function KinRecoveryCodeSection(props: Target) {
  const m = useMessages();
  const result = useAtomValue(codeAtom(props));
  const held = Option.getOrNull(AsyncResult.value(result));
  const now = new Date(useNowMinuteMs());
  const make = useAtomCommand(kinClient.recoveryCodeMake, { reportFailure: false });
  const remove = useAtomCommand(kinClient.recoveryCodeRemove, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [made, setMade] = useState<KinRecoveryCodeMade | null>(null);
  const [asked, setAsked] = useState<"remake" | "remove" | null>(null);
  const refresh = () =>
    executeAtomQuery(appAtomRegistry, codeAtom(props), { refresh: true, reportFailure: false });
  const run = async (action: "make" | "remove") => {
    setBusy(true);
    setProblem(null);
    const input = { environmentId: props.environmentId, input: { orgId: props.orgId } };
    if (action === "make") {
      const answer = await make(input);
      if (AsyncResult.isSuccess(answer)) setMade(answer.value);
      else
        setProblem(
          kinFailureText(
            squashAtomCommandFailure(answer),
            m(KIN_RECOVERY_COPY.makeFailed),
            undefined,
            m,
          ),
        );
    } else {
      const answer = await remove(input);
      if (!AsyncResult.isSuccess(answer))
        setProblem(
          kinFailureText(
            squashAtomCommandFailure(answer),
            m(KIN_RECOVERY_COPY.removeFailed),
            undefined,
            m,
          ),
        );
    }
    setBusy(false);
    await refresh();
  };
  const code = held?.code ?? null;
  const loadProblem =
    held === null && AsyncResult.isFailure(result)
      ? kinFailureText(
          squashAtomCommandFailure(result),
          m(KIN_RECOVERY_COPY.makeFailed),
          undefined,
          m,
        )
      : null;
  return (
    <KinSettingsSection title={m(KIN_RECOVERY_COPY.title)} problem={problem ?? loadProblem}>
      {held === null ? null : (
        <KinSettingsRow
          wrap
          title={m(KIN_RECOVERY_COPY.shownTitle)}
          detail={code === null ? m(KIN_RECOVERY_COPY.none) : kinRecoveryCodeLine(code, now, m)}
          control={
            <div className="flex flex-wrap justify-end gap-2">
              {code === null ? null : (
                <Button
                  size="xs-multiline"
                  className="max-w-full"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setAsked("remove")}
                >
                  {m(KIN_RECOVERY_COPY.remove)}
                </Button>
              )}
              <Button
                size="xs-multiline"
                className="max-w-full"
                variant="outline"
                disabled={busy}
                aria-busy={busy}
                onClick={() =>
                  code !== null && code.usedAt === null ? setAsked("remake") : void run("make")
                }
              >
                {m(code === null ? KIN_RECOVERY_COPY.make : KIN_RECOVERY_COPY.remake)}
              </Button>
            </div>
          }
        />
      )}
      <KinConfirm
        ask={
          asked === "remove"
            ? {
                title: m(KIN_RECOVERY_COPY.removeTitle),
                detail: m(KIN_RECOVERY_COPY.removeDetail),
                action: m(KIN_RECOVERY_COPY.remove),
                destructive: true,
              }
            : asked === "remake"
              ? {
                  title: m(KIN_RECOVERY_COPY.remake),
                  detail: m(KIN_RECOVERY_COPY.replaces),
                  action: m(KIN_RECOVERY_COPY.remake),
                }
              : null
        }
        onConfirm={() => {
          if (asked !== null) void run(asked === "remove" ? "remove" : "make");
        }}
        onClose={() => setAsked(null)}
      />
      {made === null ? null : <KinRecoveryCodeDialog made={made} onClose={() => setMade(null)} />}
    </KinSettingsSection>
  );
}

/** The code, once: copied or saved off this device, then gone from the screen. */
function KinRecoveryCodeDialog(props: {
  readonly made: KinRecoveryCodeMade;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: namedClipboardTarget("recovery code"),
  });
  const save = () => {
    const url = URL.createObjectURL(new Blob([`${props.made.code}\n`], { type: "text/plain" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "avalon-flow-recovery-code.txt";
    anchor.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{m(KIN_RECOVERY_COPY.shownTitle)}</DialogTitle>
          <DialogDescription>{m(KIN_RECOVERY_COPY.shownDetail)}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <p className="rounded-lg border bg-muted/40 px-3 py-3 text-center font-mono text-base tracking-wider select-all">
            {props.made.code}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => copyToClipboard(props.made.code)}>
              {m(isCopied ? KIN_RECOVERY_COPY.copied : KIN_RECOVERY_COPY.copy)}
            </Button>
            <Button size="sm" variant="outline" onClick={save}>
              {m(KIN_RECOVERY_COPY.save)}
            </Button>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button onClick={props.onClose}>{m(KIN_RECOVERY_COPY.done)}</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** The pairing page with a way in by recovery code under it. */
export function KinRecoveryEntry(props: { readonly children: ReactNode }) {
  const m = useMessages();
  const [using, setUsing] = useState(false);
  if (using) return <KinRecoveryRedeem onBack={() => setUsing(false)} />;
  return (
    <>
      {props.children}
      <div className="fixed inset-x-0 bottom-4 flex justify-center">
        <Button size="sm" variant="ghost" onClick={() => setUsing(true)}>
          {m(KIN_RECOVERY_COPY.entry)}
        </Button>
      </div>
    </>
  );
}

function KinRecoveryRedeem(props: { readonly onBack: () => void }) {
  const m = useMessages();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [next, setNext] = useState<(() => Promise<void>) | null>(null);
  const submit = async (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || code.trim() === "") return;
    setBusy(true);
    setProblem(null);
    const answer = await redeemKinRecoveryCode(window.location.origin, code);
    setBusy(false);
    if (!answer.ok) return setProblem(m(answer.problem));
    const { result } = answer;
    // Spent the usual way: the owner's pairing exchange, or a teammate's join page.
    setNext(() =>
      result.signIn === "pair"
        ? async () => {
            await submitServerAuthCredential(result.credential);
            window.location.replace("/");
          }
        : async () => window.location.assign(kinRecoverySignInLink("", result)),
    );
  };
  return (
    <StandalonePage>
      <StandalonePageHeader
        title={m(KIN_RECOVERY_COPY.entry)}
        description={m(KIN_RECOVERY_COPY.entryDetail)}
      />
      {next !== null ? (
        <div className="mt-6 space-y-4">
          <Alert variant="success">
            <AlertDescription>{m(KIN_RECOVERY_COPY.spent)}</AlertDescription>
          </Alert>
          {problem === null ? null : (
            <Alert variant="error">
              <AlertDescription>{problem}</AlertDescription>
            </Alert>
          )}
          <Button
            size="sm"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              next().catch(() => {
                setBusy(false);
                setProblem(m(KIN_RECOVERY_COPY.unreachable));
              });
            }}
          >
            {m(KIN_RECOVERY_COPY.continue)}
          </Button>
        </div>
      ) : (
        <form className="mt-6 space-y-4" onSubmit={(event) => void submit(event)}>
          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="kin-recovery-code">
              {m(KIN_RECOVERY_COPY.field)}
            </label>
            <Input
              id="kin-recovery-code"
              autoCapitalize="characters"
              autoComplete="off"
              autoCorrect="off"
              disabled={busy}
              nativeInput
              onChange={(event) => {
                setCode(event.currentTarget.value);
                setProblem(null);
              }}
              spellCheck={false}
              value={code}
            />
          </div>
          {problem === null ? null : (
            <Alert variant="error">
              <AlertDescription>{problem}</AlertDescription>
            </Alert>
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" type="submit" disabled={busy || code.trim() === ""} aria-busy={busy}>
              {m(KIN_RECOVERY_COPY.signIn)}
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={props.onBack}>
              {m(KIN_RECOVERY_COPY.back)}
            </Button>
          </div>
        </form>
      )}
    </StandalonePage>
  );
}

const ADDRESS_COPY = {
  detail: msg("Enter your team's address. You'll type the code on the next page."),
  notAnAddress: msg("That isn't an address. Check it for typos."),
  ownersOnly: msg(
    "Recovery codes are for the owner and co-owners. Teammates: ask the owner for a new invite link.",
  ),
} as const;

/**
 * Where a signed-out person on the hosted app starts a recovery: it asks only for their team's
 * address and opens that host's own sign-in page, so the code is never typed or sent from here.
 */
export function KinRecoveryAddressEntry(props: {
  readonly go?: (url: string) => void;
  /** The address the form opens with, such as the team whose session ended here. */
  readonly address?: string;
}) {
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState(props.address ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  if (!open)
    return (
      <Button size="sm" variant="link" className="mt-6" onClick={() => setOpen(true)}>
        {m(KIN_RECOVERY_COPY.entry)}
      </Button>
    );
  const submit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const page = kinRecoveryPairPage(address);
    if (page._tag !== "Page")
      return setProblem(
        m(page._tag === "Insecure" ? KIN_RECOVERY_COPY.insecure : ADDRESS_COPY.notAnAddress),
      );
    (props.go ?? ((url) => window.location.assign(url)))(page.url);
  };
  return (
    <form className="mt-6 w-full max-w-sm space-y-3 text-left text-pretty" onSubmit={submit}>
      <div className="space-y-1">
        <p className="text-sm font-medium">{m(KIN_RECOVERY_COPY.entry)}</p>
        <p id="kin-recovery-address-detail" className="text-sm text-muted-foreground">
          {m(ADDRESS_COPY.detail)}
        </p>
        <p className="text-sm text-muted-foreground">{m(ADDRESS_COPY.ownersOnly)}</p>
      </div>
      <div className="space-y-2">
        <label className="text-sm font-medium" htmlFor="kin-recovery-address">
          {m(KIN_RECOVERY_COPY.address)}
        </label>
        <Input
          id="kin-recovery-address"
          autoCapitalize="none"
          autoComplete="url"
          autoCorrect="off"
          aria-describedby="kin-recovery-address-detail"
          aria-invalid={problem !== null}
          inputMode="url"
          nativeInput
          onChange={(event) => {
            setAddress(event.currentTarget.value);
            setProblem(null);
          }}
          placeholder="https://"
          spellCheck={false}
          value={address}
        />
      </div>
      {problem === null ? null : (
        <Alert variant="error">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" type="submit" disabled={address.trim() === ""}>
          {m(KIN_RECOVERY_COPY.continue)}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setOpen(false)}>
          {m(KIN_RECOVERY_COPY.back)}
        </Button>
      </div>
    </form>
  );
}
