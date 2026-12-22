import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  AVALON_OFFLINE_PAGE,
  avalonFailure,
  avalonFailureText,
} from "@t3tools/client-runtime/avalon/avalonAnswers";
import { formatAvalonTime } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { executeAtomQuery, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonStatementPasswordsResult } from "@t3tools/contracts";
import { useMessages, useGT } from "gt-react";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useAtomCommand } from "../../state/use-atom-command";
import { AvalonConfirm } from "../AvalonConfirm";
import { avalonClient } from "../avalonClient";
import { AvalonGateFailed } from "../AvalonWorkParts";
import { useNowMinuteMs } from "../useAvalonClock";
import { useAvalonGate } from "../useAvalonHost";
import type { AvalonWorkTarget } from "../useAvalonWork";
import {
  AvalonSettingsEmpty,
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsRow,
  AvalonSettingsSection,
} from "./AvalonSettingsLayout";

type Account = AvalonStatementPasswordsResult["accounts"][number];

const IDLE = Atom.make(
  AsyncResult.initial<AvalonStatementPasswordsResult, unknown>(true) as AsyncResult.AsyncResult<
    AvalonStatementPasswordsResult,
    unknown
  >,
);

/** The owner's saved statement passwords as Connections lists them; null when not theirs to see. */
export function useAvalonStatementPasswords(target: AvalonWorkTarget) {
  const m = useMessages();
  const gt = useGT();
  const { environmentId, orgId } = target;
  const permission = useAtomValue(
    avalonClient.statementPasswordsList.permissionStateAtom(environmentId),
  );
  const gate = useAvalonGate(
    avalonClient.statementPasswordsList.permissionStateAtom(environmentId),
    environmentId,
  );
  const atom =
    gate === null ? avalonClient.statementPasswords({ environmentId, input: { orgId } }) : IDLE;
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const failure = AsyncResult.isFailure(result)
    ? avalonFailure(
        squashAtomCommandFailure(result),
        gt`Couldn't load saved passwords.`,
        undefined,
        m,
      )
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
export function AvalonStatementPasswordsSection(props: AvalonWorkTarget) {
  const m = useMessages();
  const gt = useGT();
  const { environmentId, orgId } = props;
  const read = useAvalonStatementPasswords(props);
  const forget = useAtomCommand(avalonClient.statementForgetAccount, { reportFailure: false });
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
        avalonFailureText(
          squashAtomCommandFailure(answer),
          gt`Couldn't forget that password.`,
          {
            refused: gt`Only an owner can forget a saved statement password.`,
          },
          m,
        ),
      );
    }
    await executeAtomQuery(
      appAtomRegistry,
      avalonClient.statementPasswords({ environmentId, input: { orgId } }),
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
      <AvalonSettingsEmpty>{m(AVALON_OFFLINE_PAGE.detail)}</AvalonSettingsEmpty>
    ) : read.gate === "failed" ? (
      <AvalonGateFailed className="px-4 py-3" />
    ) : read.accounts === null && read.failure !== null ? (
      <AvalonSettingsLoadFailed onRetry={read.refresh}>
        {read.failure.text}
      </AvalonSettingsLoadFailed>
    ) : read.accounts === null ? (
      <AvalonSettingsLoading rows={2} />
    ) : read.accounts.filter((account) => !forgetting.has(account.account)).length === 0 ? (
      <AvalonSettingsEmpty>
        {gt`No statement passwords are saved. When a locked statement arrives, you can choose to save its password.`}
      </AvalonSettingsEmpty>
    ) : (
      read.accounts
        .filter((account) => !forgetting.has(account.account))
        .map((account) => (
          <AvalonSettingsRow
            key={account.account}
            title={account.label}
            detail={gt`Saved ${{ when: formatAvalonTime(new Date(account.rememberedAt), now) }}`}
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
    <AvalonSettingsSection title={title} description={description} problem={problem}>
      {body}
      <AvalonConfirm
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
    </AvalonSettingsSection>
  );
}
