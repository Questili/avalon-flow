import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import {
  KIN_VISUAL_HOSTS as COPY,
  KIN_VISUAL_SEAL as SEAL,
} from "@t3tools/client-runtime/kin/kinConnections";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, KinOrgId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Switch } from "../components/ui/switch";
import { useAtomCommand } from "../state/use-atom-command";
import { kinClient } from "./kinClient";
import { KinSettingsDialog } from "./settings/KinSettingsControls";
import { KinSettingsRow, KinSettingsSection } from "./settings/KinSettingsLayout";

/**
 * Charts: the switch that seals them, and once sealed, one row that opens the websites they may
 * still load from, to add to or take from.
 */
export function KinVisualHosts(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
}) {
  const { environmentId, orgId } = props;
  const m = useMessages();
  const hostsAtom = kinClient.visualHosts({ environmentId, input: { orgId } });
  const read = Option.getOrNull(AsyncResult.value(useAtomValue(hostsAtom)));
  const hosts = read?.hosts ?? null;
  const reload = useAtomRefresh(hostsAtom);
  const allow = useAtomCommand(kinClient.visualHostAllow, { reportFailure: false });
  const remove = useAtomCommand(kinClient.visualHostRemove, { reportFailure: false });
  const seal = useAtomCommand(kinClient.visualSeal, { reportFailure: false });
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [sealProblem, setSealProblem] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [open, setOpen] = useState(false);

  const setSealed = async (sealed: boolean) => {
    if (busy) return;
    setBusy(true);
    setSealProblem(null);
    const result = await seal({ environmentId, input: { orgId, sealed } });
    setBusy(false);
    reload();
    if (!AsyncResult.isSuccess(result))
      setSealProblem(
        kinFailureText(squashAtomCommandFailure(result), m(SEAL.failed), undefined, m),
      );
  };

  const change = async (host: string, on: boolean) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const result = await (on ? allow : remove)({ environmentId, input: { orgId, host } });
    setBusy(false);
    reload();
    if (AsyncResult.isSuccess(result)) {
      if (on) setDraft("");
      return;
    }
    setProblem(
      kinFailureText(
        squashAtomCommandFailure(result),
        on ? m(COPY.addFailed) : m(COPY.removeFailed),
        undefined,
        m,
      ),
    );
  };

  const Chevron = advancedOpen ? ChevronUpIcon : ChevronDownIcon;
  return (
    <>
      <KinSettingsSection problem={sealProblem}>
        <button
          type="button"
          aria-expanded={advancedOpen}
          onClick={() => setAdvancedOpen(!advancedOpen)}
          className="flex min-h-11 w-full items-center gap-2 px-4 py-2 text-start text-sm outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
        >
          <span className="text-foreground">
            {m(COPY.advanced)}
            {read?.sealed === true ? (
              <span className="text-muted-foreground">{` · ${COPY.count(read.hosts.length, m)}`}</span>
            ) : null}
          </span>
          <Chevron aria-hidden className="ms-auto size-4 shrink-0 text-muted-foreground" />
        </button>
        {advancedOpen ? (
          <>
            <KinSettingsRow
              title={m(SEAL.title)}
              wrap
              detail={read === null ? undefined : m(read.sealed ? SEAL.sealed : SEAL.open)}
              control={
                <Switch
                  checked={read?.sealed ?? false}
                  disabled={read === null || busy}
                  onCheckedChange={(checked) => void setSealed(Boolean(checked))}
                  aria-label={m(SEAL.title)}
                />
              }
            />
            {read?.sealed === true ? (
              <KinSettingsRow
                title={m(COPY.title)}
                wrap
                detail={COPY.summary(read.hosts, m)}
                onOpen={() => {
                  setProblem(null);
                  setOpen(true);
                }}
              />
            ) : null}
          </>
        ) : null}
      </KinSettingsSection>
      {!open ? null : (
        <KinSettingsDialog
          title={m(COPY.title)}
          description={m(COPY.detail)}
          busy={busy}
          problem={problem}
          onClose={() => setOpen(false)}
        >
          {hosts === null || hosts.length === 0 ? (
            <p className="text-sm text-muted-foreground">{m(COPY.none)}</p>
          ) : (
            <ul className="flex flex-col divide-y rounded-lg border">
              {hosts.map((host) => (
                <li key={host} className="flex min-h-10 items-center gap-2 px-3 py-1">
                  <span className="min-w-0 flex-1 truncate text-sm">{host}</span>
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    aria-label={`${m(COPY.remove)} ${host}`}
                    onClick={() => void change(host, false)}
                  >
                    {m(COPY.remove)}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <form
            className="flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (draft.trim() !== "") void change(draft, true);
            }}
          >
            <Input
              aria-label={m(COPY.inputLabel)}
              placeholder={COPY.placeholder}
              value={draft}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              onChange={(event) => setDraft(event.target.value)}
            />
            <Button type="submit" variant="outline" disabled={busy || draft.trim() === ""}>
              {m(COPY.add)}
            </Button>
          </form>
        </KinSettingsDialog>
      )}
    </>
  );
}
