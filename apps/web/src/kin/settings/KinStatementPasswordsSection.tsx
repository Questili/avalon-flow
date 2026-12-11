import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  KIN_OFFLINE_PAGE,
  kinFailure,
  kinFailureText,
} from "@t3tools/client-runtime/kin/kinAnswers";
import { formatKinTime } from "@t3tools/client-runtime/kin/kinScreenState";
import { executeAtomQuery, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { KinStatementPasswordsResult } from "@t3tools/contracts";
import { useMessages, useGT } from "gt-react";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useAtomCommand } from "../../state/use-atom-command";
import { KinConfirm } from "../KinConfirm";
import { kinClient } from "../kinClient";
import { KinGateFailed } from "../KinWorkParts";
import { useNowMinuteMs } from "../useKinClock";
import { useKinGate } from "../useKinHost";
import type { KinWorkTarget } from "../useKinWork";
import {
  KinSettingsEmpty,
  KinSettingsLoadFailed,
  KinSettingsLoading,
  KinSettingsRow,
  KinSettingsSection,
} from "./KinSettingsLayout";

type Account = KinStatementPasswordsResult["accounts"][number];

const IDLE = Atom.make(
  AsyncResult.initial<KinStatementPasswordsResult, unknown>(true) as AsyncResult.AsyncResult<
    KinStatementPasswordsResult,
    unknown
  >,
);

/** The owner's saved statement passwords as Connections lists them; null when not theirs to see. */
export function useKinStatementPasswords(target: KinWorkTarget) {
  const m = useMessages();
  const gt = useGT();
  const { environmentId, orgId } = target;
  const permission = useAtomValue(
    kinClient.statementPasswordsList.permissionStateAtom(environmentId),
  );
  const gate = useKinGate(
    kinClient.statementPasswordsList.permissionStateAtom(environmentId),
    environmentId,
  );
  const atom =
    gate === null ? kinClient.statementPasswords({ environmentId, input: { orgId } }) : IDLE;
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const failure = AsyncResult.isFailure(result)
    ? kinFailure(squashAtomCommandFailure(result), gt`Couldn't load saved passwords.`, undefined, m)
    : null;
  return {
    hidden: permission === "refused" || failure?.kind === "refused",
    gate,
    accounts: Option.getOrNull(AsyncResult.value(result))?.accounts ?? null,
    failure,
    refresh,
  };
}

/**
 * Settings → Connections → Statement passwords, for the owner: the bank accounts whose statement
 * password Avalon Flow keeps (never the password), each with Forget.
 */
export function KinStatementPasswordsSection(props: KinWorkTarget) {
  const m = useMessages();
  const gt = useGT();
  const { environmentId, orgId } = props;
  const read = useKinStatementPasswords(props);
  const forget = useAtomCommand(kinClient.statementForgetAccount, { reportFailure: false });
  const [asked, setAsked] = useState<Account | null>(null);
  const [forgetting, setForgetting] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState<string | null>(null);
  const now = new Date(useNowMinuteMs());

  const title = gt`Statement passwords`;
  const description = gt`Passwords for locked bank statements that Avalon Flow keeps so it can read the next one. The password itself is never shown.`;

  const forgetAccount = async (account: Account) => {
    setProblem(null);
    setForgetting((held) => new Set(held).add(account.account));
    const answer = await forget({ environmentId, input: { orgId, account: account.account } });
    if (!AsyncResult.isSuccess(answer)) {
      setProblem(
        kinFailureText(
          squashAtomCommandFailure(answer),
          gt`Couldn't forget that password.`,
          {
            refused: gt`Only the owner or a co-owner can forget a saved statement password.`,
          },
          m,
        ),
      );
    }
    await executeAtomQuery(
      appAtomRegistry,
      kinClient.statementPasswords({ environmentId, input: { orgId } }),
      { refresh: true, reportFailure: false },
    );
    setForgetting((held) => {
      const next = new Set(held);
      next.delete(account.account);
      return next;
    });
  };

  if (read.hidden) return null;

  const body =
    read.gate === "offline" ? (
      <KinSettingsEmpty>{m(KIN_OFFLINE_PAGE.detail)}</KinSettingsEmpty>
    ) : read.gate === "failed" ? (
      <KinGateFailed className="px-4 py-3" />
    ) : read.accounts === null && read.failure !== null ? (
      <KinSettingsLoadFailed onRetry={read.refresh}>{read.failure.text}</KinSettingsLoadFailed>
    ) : read.accounts === null ? (
      <KinSettingsLoading rows={2} />
    ) : read.accounts.filter((account) => !forgetting.has(account.account)).length === 0 ? (
      <KinSettingsEmpty>
        {gt`No statement passwords are saved. When a locked statement arrives, you can choose to save its password.`}
      </KinSettingsEmpty>
    ) : (
      read.accounts
        .filter((account) => !forgetting.has(account.account))
        .map((account) => (
          <KinSettingsRow
            key={account.account}
            title={account.label}
            detail={gt`Saved ${{ when: formatKinTime(new Date(account.rememberedAt), now) }}`}
            control={
              <Button
                size="xs"
                variant="ghost"
                aria-label={gt`Forget the password for ${{ account: account.label }}`}
                onClick={() => setAsked(account)}
              >
                {gt`Forget`}
              </Button>
            }
          />
        ))
    );

  return (
    <KinSettingsSection title={title} description={description} problem={problem}>
      {body}
      <KinConfirm
        ask={
          asked === null
            ? null
            : {
                title: gt`Forget the password for ${{ account: asked.label }}?`,
                detail: gt`You'll be asked for the password the next time a statement from this account arrives.`,
                action: gt`Forget`,
                destructive: true,
              }
        }
        onConfirm={() => {
          if (asked !== null) void forgetAccount(asked);
        }}
        onClose={() => setAsked(null)}
      />
    </KinSettingsSection>
  );
}
