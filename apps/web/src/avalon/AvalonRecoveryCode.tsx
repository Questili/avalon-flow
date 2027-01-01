import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_RECOVERY_COPY,
  avalonRecoveryCodeLine,
  avalonRecoverySignInLink,
  redeemAvalonRecoveryCode,
} from "@t3tools/client-runtime/avalon/avalonRecovery";
import { avalonRecoveryPairPage } from "@t3tools/client-runtime/avalon/avalonRecoveryAddress";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { executeAtomQuery, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonRecoveryCodeMade } from "@t3tools/contracts/avalonPeople";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg, useGT, useMessages } from "gt-react";
import { useState } from "react";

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
import {
  PrimaryEnvironmentPairingCredentialRejectedError,
  submitServerAuthCredential,
} from "../environments/primary";
import { namedClipboardTarget, useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonConfirm } from "./AvalonConfirm";
import { avalonClient } from "./avalonClient";
import { AvalonSettingsRow, AvalonSettingsSection } from "./settings/AvalonSettingsLayout";
import { useNowMinuteMs } from "./useAvalonClock";
import { useAvalonShownOnce } from "./useAvalonShownOnce";

interface Target {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}

const codeAtom = ({ environmentId, orgId }: Target) =>
  avalonClient.recoveryCode({ environmentId, input: { orgId } });
const isCredentialRejected = Schema.is(PrimaryEnvironmentPairingCredentialRejectedError);

/** An owner-level person's own recovery code in Your devices; nothing for anyone else. */
export function AvalonRecoveryCode(props: Target) {
  const may = useAtomValue(avalonClient.recoveryCodeMake.permissionAtom(props.environmentId));
  return may ? <AvalonRecoveryCodeSection {...props} /> : null;
}

function AvalonRecoveryCodeSection(props: Target) {
  const gt = useGT();
  const m = useMessages();
  const result = useAtomValue(codeAtom(props));
  const held = Option.getOrNull(AsyncResult.value(result));
  const now = new Date(useNowMinuteMs());
  const make = useAtomCommand(avalonClient.recoveryCodeMake, { reportFailure: false });
  const remove = useAtomCommand(avalonClient.recoveryCodeRemove, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [made, setMade] = useState<AvalonRecoveryCodeMade | null>(null);
  const [asked, setAsked] = useState<"remake" | "remove" | null>(null);
  const refresh = () =>
    executeAtomQuery(appAtomRegistry, codeAtom(props), { refresh: true, reportFailure: false });
  const run = async (action: "make" | "remove") => {
    setBusy(true);
    setProblem(null);
    const input = { environmentId: props.environmentId, input: { orgId: props.orgId } };
    if (action === "make") {
      const answer = await make({ ...input, input: { ...input.input, untilSeen: true } });
      if (AsyncResult.isSuccess(answer)) setMade(answer.value);
      else
        setProblem(
          avalonFailureText(
            squashAtomCommandFailure(answer),
            m(AVALON_RECOVERY_COPY.makeFailed),
            undefined,
            m,
          ),
        );
    } else {
      const answer = await remove(input);
      if (!AsyncResult.isSuccess(answer))
        setProblem(
          avalonFailureText(
            squashAtomCommandFailure(answer),
            m(AVALON_RECOVERY_COPY.removeFailed),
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
      ? avalonFailureText(
          squashAtomCommandFailure(result),
          m(AVALON_RECOVERY_COPY.makeFailed),
          undefined,
          m,
        )
      : null;
  return (
    <AvalonSettingsSection searchId="avalon-recovery" problem={problem ?? loadProblem}>
      {held === null ? null : (
        <AvalonSettingsRow
          wrap
          stack
          title={m(AVALON_RECOVERY_COPY.title)}
          detail={
            code === null ? m(AVALON_RECOVERY_COPY.none) : avalonRecoveryCodeLine(code, now, m)
          }
          control={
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
              {m(code === null ? AVALON_RECOVERY_COPY.make : AVALON_RECOVERY_COPY.remake)}
            </Button>
          }
        />
      )}
      {code === null ? null : (
        <AvalonSettingsRow
          wrap
          title={gt`Remove this code`}
          detail={m(AVALON_RECOVERY_COPY.removeDetail)}
          control={
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => setAsked("remove")}>
              {m(AVALON_RECOVERY_COPY.remove)}
            </Button>
          }
        />
      )}
      <AvalonConfirm
        ask={
          asked === "remove"
            ? {
                title: m(AVALON_RECOVERY_COPY.removeTitle),
                detail: m(AVALON_RECOVERY_COPY.removeDetail),
                action: m(AVALON_RECOVERY_COPY.remove),
                destructive: true,
              }
            : asked === "remake"
              ? {
                  title: m(AVALON_RECOVERY_COPY.remake),
                  detail: m(AVALON_RECOVERY_COPY.replaces),
                  action: m(AVALON_RECOVERY_COPY.remake),
                }
              : null
        }
        onConfirm={() => {
          if (asked !== null) void run(asked === "remove" ? "remove" : "make");
        }}
        onClose={() => setAsked(null)}
      />
      {made === null ? null : (
        <AvalonRecoveryCodeDialog
          {...props}
          made={made}
          onClose={() => {
            setMade(null);
            void refresh();
          }}
        />
      )}
    </AvalonSettingsSection>
  );
}

/** The code, once: copied or saved off this device, then gone from the screen. */
function AvalonRecoveryCodeDialog(
  props: Target & {
    readonly made: AvalonRecoveryCodeMade;
    readonly onClose: () => void;
  },
) {
  const m = useMessages();
  const { madeAt, unseenUntil } = props.made;
  const once = useAvalonShownOnce({
    what: "recoveryCode",
    id: madeAt,
    receipt:
      unseenUntil === undefined
        ? null
        : {
            environmentId: props.environmentId,
            input: { orgId: props.orgId, what: { _tag: "recoveryCode", madeAt } },
            until: unseenUntil,
          },
    onClose: props.onClose,
  });
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: namedClipboardTarget("recovery code"),
    onCopy: once.take,
  });
  const save = () => {
    const url = URL.createObjectURL(new Blob([`${props.made.code}\n`], { type: "text/plain" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "avalon-flow-recovery-code.txt";
    anchor.click();
    URL.revokeObjectURL(url);
    once.take();
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) once.close();
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{m(AVALON_RECOVERY_COPY.shownTitle)}</DialogTitle>
          <DialogDescription>{m(AVALON_RECOVERY_COPY.shownDetail)}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {once.notice === null ? null : <div className="mb-3">{once.notice}</div>}
          <p
            className="rounded-lg border bg-muted/40 px-3 py-3 text-center font-mono text-base tracking-wider select-all"
            onCopy={once.take}
          >
            {props.made.code}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => copyToClipboard(props.made.code)}>
              {m(isCopied ? AVALON_RECOVERY_COPY.copied : AVALON_RECOVERY_COPY.copy)}
            </Button>
            <Button size="sm" variant="outline" onClick={save}>
              {m(AVALON_RECOVERY_COPY.save)}
            </Button>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button onClick={once.close}>{m(AVALON_RECOVERY_COPY.done)}</Button>
        </DialogFooter>
        {once.ask}
      </DialogPopup>
    </Dialog>
  );
}

export { AvalonRecoveryEntry } from "./AvalonRecoveryEntry";

export function AvalonRecoveryRedeem(props: { readonly onBack: () => void }) {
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
    const answer = await redeemAvalonRecoveryCode(window.location.origin, code);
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
        : async () => window.location.assign(avalonRecoverySignInLink("", result)),
    );
  };
  return (
    <StandalonePage>
      <StandalonePageHeader
        title={m(AVALON_RECOVERY_COPY.entry)}
        description={m(AVALON_RECOVERY_COPY.entryDetail)}
      />
      {next !== null ? (
        <div className="mt-6 space-y-4">
          <Alert variant="success">
            <AlertDescription>{m(AVALON_RECOVERY_COPY.spent)}</AlertDescription>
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
              next().catch((error) => {
                setBusy(false);
                if (isCredentialRejected(error)) {
                  setNext(null);
                  setProblem(m(AVALON_RECOVERY_COPY.pairExpired));
                  return;
                }
                setProblem(m(AVALON_RECOVERY_COPY.unreachable));
              });
            }}
          >
            {m(AVALON_RECOVERY_COPY.continue)}
          </Button>
        </div>
      ) : (
        <form className="mt-6 space-y-4" onSubmit={(event) => void submit(event)}>
          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="avalon-recovery-code">
              {m(AVALON_RECOVERY_COPY.field)}
            </label>
            <Input
              id="avalon-recovery-code"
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
              {m(AVALON_RECOVERY_COPY.signIn)}
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={props.onBack}>
              {m(AVALON_RECOVERY_COPY.back)}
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
  ownersOnly: msg("Recovery codes are for owners. Teammates: ask an owner for a new invite link."),
} as const;

/**
 * Where a signed-out person on the hosted app starts a recovery: it asks only for their team's
 * address and opens that host's own sign-in page, so the code is never typed or sent from here.
 */
export function AvalonRecoveryAddressEntry(props: {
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
        {m(AVALON_RECOVERY_COPY.entry)}
      </Button>
    );
  const submit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const page = avalonRecoveryPairPage(address);
    if (page._tag !== "Page")
      return setProblem(
        m(page._tag === "Insecure" ? AVALON_RECOVERY_COPY.insecure : ADDRESS_COPY.notAnAddress),
      );
    (props.go ?? ((url) => window.location.assign(url)))(page.url);
  };
  return (
    <form className="mt-6 w-full max-w-sm space-y-3 text-left text-pretty" onSubmit={submit}>
      <div className="space-y-1">
        <p className="text-sm font-medium">{m(AVALON_RECOVERY_COPY.entry)}</p>
        <p id="avalon-recovery-address-detail" className="text-sm text-muted-foreground">
          {m(ADDRESS_COPY.detail)}
        </p>
        <p className="text-sm text-muted-foreground">{m(ADDRESS_COPY.ownersOnly)}</p>
      </div>
      <div className="space-y-2">
        <label className="text-sm font-medium" htmlFor="avalon-recovery-address">
          {m(AVALON_RECOVERY_COPY.address)}
        </label>
        <Input
          id="avalon-recovery-address"
          autoCapitalize="none"
          autoComplete="url"
          autoCorrect="off"
          aria-describedby="avalon-recovery-address-detail"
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
          {m(AVALON_RECOVERY_COPY.continue)}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setOpen(false)}>
          {m(AVALON_RECOVERY_COPY.back)}
        </Button>
      </div>
    </form>
  );
}
