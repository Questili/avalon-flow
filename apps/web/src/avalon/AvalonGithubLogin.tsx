import { useMessages } from "gt-react";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_GITHUB_LOGIN,
  avalonGithubLoginFailure,
  avalonGithubLoginInput,
} from "@t3tools/client-runtime/avalon/avalonProfiles";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonPersonProfile } from "@t3tools/contracts/avalonPeople";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { useAtomValue } from "@effect/atom-react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonConfirm } from "./AvalonConfirm";
import { avalonClient } from "./avalonClient";
import { useAvalonFormOpen } from "./avalonOverlayParts";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
import { AvalonSettingsField, AvalonSettingsFormDialog } from "./settings/AvalonSettingsControls";
import { AvalonSettingsRow, AvalonSettingsStatus } from "./settings/AvalonSettingsLayout";

/** A Team row's status, and under it the prompt to confirm their username when one waits. */
export function AvalonTeammateStatus(props: {
  readonly status: string | null;
  readonly githubToConfirm: boolean;
}) {
  const status =
    props.status === null ? null : (
      <AvalonSettingsStatus tone="quiet">{props.status}</AvalonSettingsStatus>
    );
  if (!props.githubToConfirm) return status;
  return (
    <span className="flex flex-col items-end gap-1">
      {status}
      <AvalonSettingsStatus tone="attention">{AVALON_GITHUB_LOGIN.toConfirm}</AvalonSettingsStatus>
    </span>
  );
}

/** Their GitHub username, where the host sends it: a profile row that opens its own form. */
export function AvalonGithubLoginRow(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly profile: AvalonPersonProfile;
  readonly mine: boolean;
  readonly editable: boolean;
  readonly confirmPending?: boolean;
  /** The settings search id that lands on this row. */
  readonly searchId?: string;
}) {
  const m = useMessages();
  const { profile } = props;
  const [editing, setEditing] = useAvalonFormOpen();
  const allowed = useAtomValue(
    avalonClient.personSetGithubLogin.permissionAtom(props.environmentId),
  );
  const setLogin = useAtomCommand(avalonClient.personSetGithubLogin, { reportFailure: false });
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (profile.githubLogin === undefined) return null;
  const login = profile.githubLogin;
  const pending = profile.githubLoginPending === true && login !== null;
  const confirm = async () => {
    if (login === null || confirming) return;
    setConfirming(true);
    setProblem(null);
    const outcome = await setLogin({
      environmentId: props.environmentId,
      input: { orgId: props.orgId, personId: profile.personId, githubLogin: login, confirm: true },
    });
    setConfirming(false);
    if (!AsyncResult.isSuccess(outcome))
      setProblem(
        avalonFailureText(
          squashAtomCommandFailure(outcome),
          AVALON_GITHUB_LOGIN.confirmFailed,
          undefined,
          m,
        ),
      );
  };
  return (
    <>
      <AvalonSettingsRow
        {...(props.searchId === undefined ? {} : { searchId: props.searchId })}
        title={AVALON_GITHUB_LOGIN.label}
        detail={
          pending ? (
            <>
              {login} ·{" "}
              {props.mine
                ? AVALON_GITHUB_LOGIN.waiting
                : AVALON_GITHUB_LOGIN.unconfirmed(profile.displayName)}
              {problem === null ? null : (
                <span role="alert" className="block">
                  {problem}
                </span>
              )}
            </>
          ) : (
            (login ?? AVALON_GITHUB_LOGIN.none)
          )
        }
        wrap={pending}
        control={
          pending && allowed && props.editable && props.confirmPending === true ? (
            <Button
              size="sm"
              variant="outline"
              disabled={confirming}
              aria-busy={confirming}
              onClick={() => void confirm()}
            >
              {AVALON_GITHUB_LOGIN.confirm}
            </Button>
          ) : undefined
        }
        openLabel={`${AVALON_GITHUB_LOGIN.label}: ${login ?? AVALON_GITHUB_LOGIN.none}`}
        {...(allowed && props.editable && !confirming ? { onOpen: () => setEditing(true) } : {})}
      />
      {allowed && props.editable && editing ? (
        <AvalonGithubLoginDialog {...props} login={login} onClose={() => setEditing(false)} />
      ) : null}
    </>
  );
}

function AvalonGithubLoginDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly profile: AvalonPersonProfile;
  readonly mine: boolean;
  readonly login: string | null;
  readonly onClose: () => void;
}) {
  const setLogin = useAtomCommand(avalonClient.personSetGithubLogin, { reportFailure: false });
  const ownerLevel = useAvalonOwnerLevel(props.environmentId);
  const [typed, setTyped] = useState(props.login ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const save = async (githubLogin: string | null) => {
    setBusy(true);
    setProblem(null);
    const outcome = await setLogin({
      environmentId: props.environmentId,
      input: { orgId: props.orgId, personId: props.profile.personId, githubLogin },
    });
    setBusy(false);
    if (AsyncResult.isSuccess(outcome)) props.onClose();
    else setProblem(avalonGithubLoginFailure(squashAtomCommandFailure(outcome)));
  };
  return (
    <>
      <AvalonSettingsFormDialog
        title={AVALON_GITHUB_LOGIN.label}
        description={
          !props.mine
            ? AVALON_GITHUB_LOGIN.theirHint
            : ownerLevel
              ? AVALON_GITHUB_LOGIN.mineHint
              : `${AVALON_GITHUB_LOGIN.mineHint} ${AVALON_GITHUB_LOGIN.confirmedBy}`
        }
        submitLabel={AVALON_GITHUB_LOGIN.saveUsername}
        busy={busy}
        problem={problem}
        typed={typed.trim() !== (props.login ?? "")}
        remove={
          props.login === null ? undefined : (
            <Button
              type="button"
              variant="ghost-destructive"
              disabled={busy}
              onClick={() => setAsking(true)}
            >
              {AVALON_GITHUB_LOGIN.remove}
            </Button>
          )
        }
        onSubmit={() => {
          const read = avalonGithubLoginInput(typed);
          if (read.ok) void save(read.login);
          else setProblem(read.problem);
        }}
        onClose={props.onClose}
      >
        <AvalonSettingsField label={AVALON_GITHUB_LOGIN.label}>
          {(ids) => (
            <Input
              id={ids.control}
              value={typed}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(event) => setTyped(event.currentTarget.value)}
            />
          )}
        </AvalonSettingsField>
      </AvalonSettingsFormDialog>
      <AvalonConfirm
        ask={
          asking
            ? {
                title: AVALON_GITHUB_LOGIN.removeTitle,
                detail: AVALON_GITHUB_LOGIN.removeDetail(props.mine),
                action: AVALON_GITHUB_LOGIN.remove,
                destructive: true,
              }
            : null
        }
        onConfirm={() => void save(null)}
        onClose={() => setAsking(false)}
      />
    </>
  );
}
