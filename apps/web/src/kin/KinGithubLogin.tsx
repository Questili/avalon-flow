import { useMessages } from "gt-react";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import {
  KIN_GITHUB_LOGIN,
  kinGithubLoginFailure,
  kinGithubLoginInput,
} from "@t3tools/client-runtime/kin/kinProfiles";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, KinOrgId, KinPersonProfile } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { useAtomValue } from "@effect/atom-react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { useAtomCommand } from "../state/use-atom-command";
import { KinConfirm } from "./KinConfirm";
import { kinClient } from "./kinClient";
import { useKinFormOpen } from "./kinOverlayParts";
import { useKinOwnerLevel } from "./useKinOwnerLevel";
import { KinSettingsField, KinSettingsFormDialog } from "./settings/KinSettingsControls";
import { KinSettingsRow, KinSettingsStatus } from "./settings/KinSettingsLayout";

/** A Team row's status, and under it the prompt to confirm their username when one waits. */
export function KinTeammateStatus(props: {
  readonly status: string | null;
  readonly githubToConfirm: boolean;
}) {
  const status =
    props.status === null ? null : (
      <KinSettingsStatus tone="quiet">{props.status}</KinSettingsStatus>
    );
  if (!props.githubToConfirm) return status;
  return (
    <span className="flex flex-col items-end gap-1">
      {status}
      <KinSettingsStatus tone="attention">{KIN_GITHUB_LOGIN.toConfirm}</KinSettingsStatus>
    </span>
  );
}

/** Their GitHub username, where the host sends it: a profile row that opens its own form. */
export function KinGithubLoginRow(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly profile: KinPersonProfile;
  readonly mine: boolean;
  readonly editable: boolean;
  readonly confirmPending?: boolean;
  /** The settings search id that lands on this row. */
  readonly searchId?: string;
}) {
  const m = useMessages();
  const { profile } = props;
  const [editing, setEditing] = useKinFormOpen();
  const allowed = useAtomValue(kinClient.personSetGithubLogin.permissionAtom(props.environmentId));
  const setLogin = useAtomCommand(kinClient.personSetGithubLogin, { reportFailure: false });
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
        kinFailureText(
          squashAtomCommandFailure(outcome),
          KIN_GITHUB_LOGIN.confirmFailed,
          undefined,
          m,
        ),
      );
  };
  return (
    <>
      <KinSettingsRow
        {...(props.searchId === undefined ? {} : { searchId: props.searchId })}
        title={KIN_GITHUB_LOGIN.label}
        detail={
          pending ? (
            <>
              {login} ·{" "}
              {props.mine
                ? KIN_GITHUB_LOGIN.waiting
                : KIN_GITHUB_LOGIN.unconfirmed(profile.displayName)}
              {problem === null ? null : (
                <span role="alert" className="block">
                  {problem}
                </span>
              )}
            </>
          ) : (
            (login ?? KIN_GITHUB_LOGIN.none)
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
              {KIN_GITHUB_LOGIN.confirm}
            </Button>
          ) : undefined
        }
        openLabel={`${KIN_GITHUB_LOGIN.label}: ${login ?? KIN_GITHUB_LOGIN.none}`}
        {...(allowed && props.editable && !confirming ? { onOpen: () => setEditing(true) } : {})}
      />
      {allowed && props.editable && editing ? (
        <KinGithubLoginDialog {...props} login={login} onClose={() => setEditing(false)} />
      ) : null}
    </>
  );
}

function KinGithubLoginDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly profile: KinPersonProfile;
  readonly mine: boolean;
  readonly login: string | null;
  readonly onClose: () => void;
}) {
  const setLogin = useAtomCommand(kinClient.personSetGithubLogin, { reportFailure: false });
  const ownerLevel = useKinOwnerLevel(props.environmentId);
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
    else setProblem(kinGithubLoginFailure(squashAtomCommandFailure(outcome)));
  };
  return (
    <>
      <KinSettingsFormDialog
        title={KIN_GITHUB_LOGIN.label}
        description={
          !props.mine
            ? KIN_GITHUB_LOGIN.theirHint
            : ownerLevel
              ? KIN_GITHUB_LOGIN.mineHint
              : `${KIN_GITHUB_LOGIN.mineHint} ${KIN_GITHUB_LOGIN.confirmedBy}`
        }
        submitLabel={KIN_GITHUB_LOGIN.saveUsername}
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
              {KIN_GITHUB_LOGIN.remove}
            </Button>
          )
        }
        onSubmit={() => {
          const read = kinGithubLoginInput(typed);
          if (read.ok) void save(read.login);
          else setProblem(read.problem);
        }}
        onClose={props.onClose}
      >
        <KinSettingsField label={KIN_GITHUB_LOGIN.label}>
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
        </KinSettingsField>
      </KinSettingsFormDialog>
      <KinConfirm
        ask={
          asking
            ? {
                title: KIN_GITHUB_LOGIN.removeTitle,
                detail: KIN_GITHUB_LOGIN.removeDetail(props.mine),
                action: KIN_GITHUB_LOGIN.remove,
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
