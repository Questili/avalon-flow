import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  createAvalonGitHubActions,
  createAvalonGitHubAppRepoActions,
  createAvalonGitHubAppSetupActions,
  createAvalonGitHubHookActions,
  createAvalonGitHubLookActions,
  AVALON_GITHUB_APP_SETUP_COPY as SETUP,
  avalonGitHubAppCreatePath,
  AVALON_GITHUB_AGENTS_COPY as AGENTS,
  AVALON_GITHUB_APP_REPOS_COPY as PICK,
  AVALON_GITHUB_COPY as COPY,
  AVALON_GITHUB_GUARD_COPY as GUARD,
  AVALON_GITHUB_INSTANT_COPY as INSTANT,
  AVALON_GITHUB_WATCH_COPY as WATCH,
  avalonGitHubAccountRepos,
  avalonGitHubAccountRows,
  avalonGitHubAccountsHint,
  avalonGitHubAgentsView,
  avalonGitHubGuardAction,
  avalonGitHubInstantRow,
  avalonGitHubRow,
  avalonGitHubRowDetail,
  avalonGitHubSheet,
  avalonGitHubWatchLine,
} from "@t3tools/client-runtime/avalon/avalonGitHub";
import {
  AVALON_GITHUB_VIEW_COPY as VIEW,
  avalonGitHubProtectAllAsk,
  avalonGitHubSteps,
} from "@t3tools/client-runtime/avalon/avalonGitHubView";
import type { AvalonConnectionTone } from "@t3tools/client-runtime/avalon/avalonConnections";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonGitHubAppCreateStart,
  AvalonGitHubStatus,
} from "@t3tools/contracts/avalonConnections";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react";
import { CircleCheckIcon, CircleDashedIcon, CircleXIcon, TriangleAlertIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";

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
import { Switch } from "../components/ui/switch";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonConfirm } from "./AvalonConfirm";
import { AvalonConnectionIcon } from "./AvalonConnectionIcon";
import { useAvalonFormDiscard } from "./AvalonFormDiscard";
import { avalonClient } from "./avalonClient";
import { AvalonGitHubConnectDialog, type AvalonGitHubCode } from "./AvalonGitHubConnectDialog";
import {
  AvalonGitHubGuardOutcomeNote,
  AvalonGitHubRepoList,
  AvalonGitHubTriggers,
  useAvalonGitHubGuard,
} from "./AvalonGitHubRepoList";
import {
  AvalonSettingsEmpty,
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsPage,
  AvalonSettingsRow,
  AvalonSettingsSection,
  AvalonSettingsShowAll,
  AvalonSettingsStatus,
} from "./settings/AvalonSettingsLayout";
import { useNowMinuteMs } from "./useAvalonClock";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";

/** A state said only when it isn't fine: problems are badges, quiet states plain text. */
function ToneStatus(props: { readonly tone: AvalonConnectionTone; readonly label: string }) {
  if (props.tone === "ok") return null;
  return (
    <AvalonSettingsStatus tone={props.tone === "muted" ? "quiet" : props.tone}>
      {props.label}
    </AvalonSettingsStatus>
  );
}

/** A row's name with its state beside it, so a narrow window keeps room for the text. */
function TitleWithStatus(props: {
  readonly title: string;
  readonly tone: AvalonConnectionTone;
  readonly label: string;
}) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      {props.title}
      <ToneStatus tone={props.tone} label={props.label} />
    </span>
  );
}

/** A row's line, then its buttons under it: several buttons don't fit beside text on a phone. */
function DetailWithActions(props: { readonly detail: ReactNode; readonly actions: ReactNode }) {
  return (
    <>
      {props.detail}
      {props.actions === null ? null : (
        <span className="mt-2 flex flex-wrap gap-2">{props.actions}</span>
      )}
    </>
  );
}

/**
 * Settings → Connections → GitHub, for the owner and co-owners only: one row, which opens
 * GitHub's own page (`onOpen`) once there is more to see than Connect.
 */
export function AvalonGitHubConnect(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly onOpen?: () => void;
}) {
  return useAvalonOwnerLevel(props.environmentId) ? <GitHubSection {...props} /> : null;
}

/**
 * GitHub's own page: your account, what Avalon watches, who agents work as, and Disconnect last.
 * `onOpenRepos` opens the repos of one account its App works on, or with null all it watches.
 */
export function AvalonGitHubPage(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly onOpenRepos: (account: string | null) => void;
}) {
  return useAvalonOwnerLevel(props.environmentId) ? <GitHubSection {...props} page /> : null;
}

/** The repos Avalon watches; with `account`, the ones there its App works on. */
export function AvalonGitHubReposPage(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly account: string | null;
}) {
  const { account, ...target } = props;
  if (!useAvalonOwnerLevel(props.environmentId)) return null;
  return account === null ? (
    <AvalonGitHubRepoList {...target} />
  ) : (
    <AccountRepos {...target} account={account} />
  );
}

function GitHubSection(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly onOpen?: () => void;
  readonly onOpenRepos?: (account: string | null) => void;
  readonly page?: boolean;
}) {
  const { environmentId, orgId } = props;
  const statusAtom = avalonClient.github({ environmentId, input: { orgId } });
  const result = useAtomValue(statusAtom);
  const reload = useAtomRefresh(statusAtom);
  const status = Option.getOrNull(AsyncResult.value(result));
  const start = useAtomCommand(avalonClient.githubStart, { reportFailure: false });
  const cancel = useAtomCommand(avalonClient.githubCancel, { reportFailure: false });
  const disconnect = useAtomCommand(avalonClient.githubDisconnect, { reportFailure: false });
  const actions = createAvalonGitHubActions({
    orgId,
    start: (input) => start({ environmentId, input }),
    cancel: (input) => cancel({ environmentId, input }),
    disconnect: (input) => disconnect({ environmentId, input }),
    refresh: reload,
  });
  const [sheet, setSheet] = useState(false);
  const [code, setCode] = useState<AvalonGitHubCode>({ busy: false, problem: null });
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const row = status === null ? null : avalonGitHubRow(status);
  const more = status !== null && (status.account !== null || status.agents !== undefined);
  const connectLabel =
    row === null || row.action === "disconnect"
      ? null
      : row.action === "reconnect"
        ? COPY.reconnect
        : row.action === "waiting"
          ? COPY.enterCode
          : COPY.connect;

  // The code is on its way before the dialog is drawn, so it opens on it.
  const getCode = () => {
    if (code.busy) return;
    setCode({ busy: true, problem: null });
    void actions
      .getCode()
      .then((outcome) => setCode({ busy: false, problem: outcome.ok ? null : outcome.problem }));
  };

  const accountRow =
    status === null || row === null ? (
      AsyncResult.isFailure(result) ? (
        <AvalonSettingsLoadFailed onRetry={reload}>{COPY.loadFailed}</AvalonSettingsLoadFailed>
      ) : (
        <AvalonSettingsLoading rows={1} />
      )
    ) : (
      <AvalonSettingsRow
        leading={<AvalonConnectionIcon service="github" />}
        title={row.title}
        wrap
        detail={avalonGitHubRowDetail(status)}
        status={row.tone === "muted" ? null : <ToneStatus tone={row.tone} label={row.label} />}
        control={
          connectLabel === null ? null : (
            <Button
              size="xs"
              variant={row?.action === "connect" ? "default" : "outline"}
              onClick={() => {
                setProblem(null);
                setSheet(true);
                if (status !== null && avalonGitHubSheet(status).step === "start") getCode();
              }}
            >
              {connectLabel}
            </Button>
          )
        }
        {...(props.page !== true && props.onOpen !== undefined && more
          ? { onOpen: props.onOpen, openLabel: `${COPY.open}: ${COPY.title}` }
          : {})}
      />
    );

  return (
    <>
      {props.page === true ? (
        <AvalonSettingsPage>
          {status === null ? null : <Checklist status={status} />}
          <AvalonSettingsSection title={COPY.accountTitle} problem={problem}>
            {accountRow}
          </AvalonSettingsSection>
          {status?.account != null &&
          status.account.problem === null &&
          status.watch !== undefined ? (
            <AvalonSettingsSection title={WATCH.reposTitle}>
              <WatchedRepos
                environmentId={environmentId}
                orgId={orgId}
                watch={status.watch}
                onOpen={() => props.onOpenRepos?.(null)}
              />
            </AvalonSettingsSection>
          ) : null}
          {status?.agents === undefined ? null : (
            <AgentIdentity
              environmentId={environmentId}
              orgId={orgId}
              status={status}
              agents={status.agents}
              onOpenRepos={(account) => props.onOpenRepos?.(account)}
            />
          )}
          {status?.account == null ? null : (
            <AvalonSettingsSection title={COPY.disconnect}>
              <AvalonSettingsRow
                title={COPY.disconnectRow}
                wrap
                detail={COPY.disconnectRowDetail}
                control={
                  <Button
                    size="sm"
                    variant="destructive-outline"
                    onClick={() => setConfirming(true)}
                  >
                    {COPY.disconnect}
                  </Button>
                }
              />
            </AvalonSettingsSection>
          )}
        </AvalonSettingsPage>
      ) : (
        <AvalonSettingsSection title={COPY.title} searchId="avalon-github" problem={problem}>
          {accountRow}
        </AvalonSettingsSection>
      )}
      {sheet ? (
        <AvalonGitHubConnectDialog
          status={status}
          actions={actions}
          code={code}
          onGetCode={getCode}
          onClose={() => setSheet(false)}
        />
      ) : null}
      <AvalonConfirm
        ask={
          confirming && status?.account != null
            ? {
                title: COPY.disconnectTitle,
                detail: COPY.disconnectDetail(status.account.login),
                action: COPY.disconnect,
                destructive: true,
              }
            : null
        }
        onConfirm={() => {
          setConfirming(false);
          void actions.disconnect().then((outcome) => {
            if (!outcome.ok) setProblem(outcome.problem);
          });
        }}
        onClose={() => setConfirming(false)}
      />
    </>
  );
}

const STEP_MARKS = {
  done: { icon: CircleCheckIcon, tone: "text-success-foreground" },
  attention: { icon: TriangleAlertIcon, tone: "text-warning-foreground" },
  failed: { icon: CircleXIcon, tone: "text-destructive-foreground" },
  off: { icon: CircleDashedIcon, tone: "text-muted-foreground" },
} as const;

/** What GitHub needs to work fully, and how far it is: Account, App, Installed, Instant events. */
function Checklist(props: { readonly status: AvalonGitHubStatus }) {
  const m = useMessages();
  return (
    <ul
      aria-label={m(VIEW.checklist)}
      className="grid grid-cols-[repeat(auto-fit,minmax(--spacing(32),1fr))] gap-2"
    >
      {avalonGitHubSteps(props.status, m).map((step) => {
        const { icon: Icon, tone } = STEP_MARKS[step.state];
        return (
          <li key={step.key} className="flex min-w-0 items-start gap-2 rounded-lg bg-muted/50 p-3">
            <Icon aria-hidden className={`mt-0.5 size-4 shrink-0 ${tone}`} />
            <span className="flex min-w-0 flex-col">
              <span className="text-sm font-medium text-foreground">{step.label}</span>
              <span className="truncate text-xs text-muted-foreground">{step.word}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** Who agents work as on GitHub, where the App is missing, and what they lately did as the owner. */
function AgentIdentity(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly status: AvalonGitHubStatus;
  readonly agents: NonNullable<AvalonGitHubStatus["agents"]>;
  readonly onOpenRepos: (account: string) => void;
}) {
  const now = useNowMinuteMs();
  const view = avalonGitHubAgentsView(props.agents, props.status.account?.login ?? null, now);
  const rows = avalonGitHubAccountRows(props.agents);
  const hint = avalonGitHubAccountsHint(rows);
  return (
    <>
      <AvalonSettingsSection title={AGENTS.title}>
        <AppSetUp
          environmentId={props.environmentId}
          orgId={props.orgId}
          view={view}
          install={
            view.installUrl === null ? null : (
              <Button
                size="xs"
                variant="outline"
                render={<a href={view.installUrl} target="_blank" rel="noreferrer noopener" />}
              >
                {AGENTS.install}
              </Button>
            )
          }
        />
        <AvalonGitHubInstantLine
          environmentId={props.environmentId}
          orgId={props.orgId}
          agents={props.agents}
          now={now}
        />
      </AvalonSettingsSection>
      {rows.length === 0 ? null : (
        <AvalonSettingsSection title={AGENTS.accountsTitle} description={hint ?? undefined}>
          {rows.map((row) => (
            <AvalonSettingsRow
              key={row.key}
              title={<TitleWithStatus title={row.account} tone={row.tone} label={row.label} />}
              wrap
              stack="wide"
              detail={
                row.checkAgain !== true || row.action === null ? (
                  row.detail
                ) : (
                  // The detail sends the owner there first; Check again is what they come back to.
                  <>
                    {row.detail}{" "}
                    <a
                      href={row.action.url}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="rounded-sm text-foreground underline underline-offset-2 outline-none ring-ring ring-inset focus-visible:ring-2"
                    >
                      {row.action.label}
                    </a>
                  </>
                )
              }
              control={
                row.checkAgain === true ? (
                  <CheckAgain environmentId={props.environmentId} orgId={props.orgId} />
                ) : row.action === null ? null : (
                  <Button
                    size="xs"
                    variant="outline"
                    render={<a href={row.action.url} target="_blank" rel="noreferrer noopener" />}
                  >
                    {row.action.label}
                  </Button>
                )
              }
              {...(row.pickable
                ? {
                    openLabel: `${row.account}: ${PICK.choose(row.watched)}`,
                    onOpen: () => props.onOpenRepos(row.account),
                  }
                : {})}
            />
          ))}
        </AvalonSettingsSection>
      )}
      {view.uses.length === 0 ? null : (
        <AvalonSettingsSection title={AGENTS.usesTitle}>
          {view.uses.map((use) => (
            <AvalonSettingsRow
              key={use.key}
              title={use.line}
              detail={<code className="font-mono">{use.command}</code>}
            />
          ))}
        </AvalonSettingsSection>
      )}
    </>
  );
}

export function AvalonGitHubInstantLine(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly agents: NonNullable<AvalonGitHubStatus["agents"]>;
  readonly now: number;
}) {
  const row = avalonGitHubInstantRow(props.agents, props.now);
  if (row === null) return null;
  return (
    <AvalonSettingsRow
      title={<TitleWithStatus title={row.title} tone={row.tone} label={row.label} />}
      wrap
      detail={
        <DetailWithActions
          detail={row.detail}
          actions={
            row.action === null && row.offer !== true ? null : (
              <>
                {row.action === null ? null : (
                  <Button
                    size="xs"
                    variant="outline"
                    render={<a href={row.action.url} target="_blank" rel="noreferrer noopener" />}
                  >
                    {row.action.label}
                  </Button>
                )}
                {row.offer === true ? (
                  <AllowHook environmentId={props.environmentId} orgId={props.orgId} />
                ) : null}
              </>
            )
          }
        />
      }
    />
  );
}

/** Asks Avalon to look at its App on GitHub now; every open screen redraws from what it sees. */
function CheckAgain(props: { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId }) {
  const { environmentId, orgId } = props;
  const allowed = useAtomValue(avalonClient.githubAppLook.permissionAtom(environmentId));
  const reload = useAtomRefresh(avalonClient.github({ environmentId, input: { orgId } }));
  const look = useAtomCommand(avalonClient.githubAppLook, { reportFailure: false });
  const actions = createAvalonGitHubLookActions({
    orgId,
    look: (input) => look({ environmentId, input }),
    refresh: reload,
  });
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  if (!allowed) return null;
  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        size="xs"
        variant="outline"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setSaid(null);
          void actions.look().then((line) => {
            setBusy(false);
            setSaid(line);
          });
        }}
      >
        {AGENTS.checkAgain}
      </Button>
      {said === null ? null : (
        <p role="status" className="text-end text-xs text-muted-foreground">
          {said}
        </p>
      )}
    </div>
  );
}

/** The owner's yes to Avalon setting the webhook of an App it didn't make; the row then redraws. */
function AllowHook(props: { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId }) {
  const { environmentId, orgId } = props;
  const allowed = useAtomValue(avalonClient.githubAppHookAllow.permissionAtom(environmentId));
  const reload = useAtomRefresh(avalonClient.github({ environmentId, input: { orgId } }));
  const allow = useAtomCommand(avalonClient.githubAppHookAllow, { reportFailure: false });
  const actions = createAvalonGitHubHookActions({
    orgId,
    allow: (input) => allow({ environmentId, input }),
    refresh: reload,
  });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (!allowed) return null;
  return (
    // Within the row's width, so a long failure wraps instead of pushing the page sideways.
    <div className="flex max-w-full min-w-0 flex-col items-start gap-2">
      <Button
        size="xs"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setProblem(null);
          void actions.allow().then((outcome) => {
            setBusy(false);
            if (!outcome.ok) setProblem(outcome.problem);
          });
        }}
      >
        {INSTANT.allow}
      </Button>
      {problem === null ? null : (
        <Alert variant="error">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}

/** Makes or forgets Avalon's own GitHub App: Create on GitHub, or Disconnect with a confirm. */
function AppSetUp(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly view: ReturnType<typeof avalonGitHubAgentsView>;
  /** Install on more repos, once there is an App to install. */
  readonly install: ReactNode;
}) {
  const { environmentId, orgId, view } = props;
  const m = useMessages();
  const reload = useAtomRefresh(avalonClient.github({ environmentId, input: { orgId } }));
  const create = useAtomCommand(avalonClient.githubAppCreate, { reportFailure: false });
  const disconnect = useAtomCommand(avalonClient.githubAppDisconnect, { reportFailure: false });
  const actions = createAvalonGitHubAppSetupActions({
    orgId,
    create: (input) => create({ environmentId, input }),
    disconnect: (input) => disconnect({ environmentId, input }),
    refresh: reload,
  });
  const [creating, setCreating] = useState<{
    readonly started: AvalonGitHubAppCreateStart | null;
    readonly problem: string | null;
  } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [left, setLeft] = useState<{ readonly name: string; readonly url: string | null } | null>(
    null,
  );
  const [problem, setProblem] = useState<string | null>(null);
  const forgetting = view.disconnect;
  return (
    <>
      <AvalonSettingsRow
        title={view.headline}
        wrap
        stack="wide"
        detail={
          <>
            {view.setUpLine === null ? null : <span className="block">{view.setUpLine}</span>}
            <details>
              <summary className="w-fit rounded-sm outline-none ring-ring ring-inset focus-visible:ring-2">
                {m(VIEW.moreAbout)}
              </summary>
              <span className="mt-1 block">{view.detail}</span>
            </details>
          </>
        }
        control={
          view.canCreate ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                setCreating({ started: null, problem: null });
                void actions
                  .start()
                  .then((outcome) =>
                    setCreating((open) =>
                      open === null
                        ? null
                        : outcome.ok
                          ? { started: outcome.value, problem: null }
                          : { started: null, problem: outcome.problem },
                    ),
                  );
              }}
            >
              {SETUP.create}
            </Button>
          ) : (
            props.install
          )
        }
      />
      {forgetting === null ? null : (
        <AvalonSettingsRow
          title={SETUP.disconnect}
          wrap
          detail={forgetting.name}
          control={
            <Button size="xs" variant="outline" onClick={() => setConfirming(true)}>
              {COPY.disconnect}
            </Button>
          }
        />
      )}
      {left === null ? null : (
        <AvalonSettingsRow
          title={SETUP.disconnected(left.name)}
          wrap
          control={
            left.url === null ? null : (
              <Button
                size="xs"
                variant="outline"
                render={<a href={left.url} target="_blank" rel="noreferrer noopener" />}
              >
                {SETUP.appOnGitHub}
              </Button>
            )
          }
        />
      )}
      {problem === null ? null : (
        <div className="px-4 pb-3">
          <Alert variant="error">
            <AlertDescription>{problem}</AlertDescription>
          </Alert>
        </div>
      )}
      {creating === null ? null : (
        <CreateAppDialog
          started={creating.started}
          problem={creating.problem}
          onClose={() => setCreating(null)}
        />
      )}
      <AvalonConfirm
        ask={
          confirming && forgetting !== null
            ? {
                title: SETUP.disconnectTitle,
                detail: SETUP.disconnectDetail(forgetting.name),
                action: SETUP.disconnect,
                destructive: true,
              }
            : null
        }
        onConfirm={() => {
          setConfirming(false);
          setProblem(null);
          const name = forgetting?.name ?? "";
          void actions.disconnect().then((outcome) => {
            if (outcome.ok) setLeft({ name, url: outcome.value.settingsUrl });
            else setProblem(outcome.problem);
          });
        }}
        onClose={() => setConfirming(false)}
      />
    </>
  );
}

/** Names the App, then hands the owner's browser to GitHub through Avalon's own page. */
function CreateAppDialog(props: {
  readonly started: AvalonGitHubAppCreateStart | null;
  readonly problem: string | null;
  readonly onClose: () => void;
}) {
  const { started, problem } = props;
  const [name, setName] = useState<string | null>(null);
  const nameId = useId();
  const shown = name ?? started?.name ?? "";
  const discard = useAvalonFormDiscard(name !== null && name !== started?.name, props.onClose);
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : discard.close())}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{SETUP.create}</DialogTitle>
          <DialogDescription>{SETUP.createDetail}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-2">
            {problem !== null ? (
              <Alert variant="error">
                <AlertDescription>{problem}</AlertDescription>
              </Alert>
            ) : started === null ? (
              <p className="text-sm text-muted-foreground">{SETUP.preparing}</p>
            ) : (
              <>
                <Label htmlFor={nameId}>{SETUP.nameLabel}</Label>
                <Input
                  id={nameId}
                  value={shown}
                  maxLength={34}
                  onChange={(event) => setName(event.target.value)}
                />
                <p className="text-xs text-muted-foreground">{SETUP.nameHint}</p>
              </>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={discard.close}>
            {COPY.cancel}
          </Button>
          {started === null ? null : (
            <Button
              render={
                <a
                  href={avalonGitHubAppCreatePath(started, shown)}
                  target="_blank"
                  rel="noreferrer noopener"
                  onClick={props.onClose}
                />
              }
            >
              {SETUP.continue}
            </Button>
          )}
        </DialogFooter>
        {discard.ask}
      </DialogPopup>
    </Dialog>
  );
}

/** One account's watched repos, each with a switch that puts the App on it or takes it off. */
function AccountRepos(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly account: string;
}) {
  const { environmentId, orgId, account } = props;
  const reposAtom = avalonClient.githubRepos({ environmentId, input: { orgId } });
  const result = useAtomValue(reposAtom);
  const reload = useAtomRefresh(reposAtom);
  const statusAtom = avalonClient.github({ environmentId, input: { orgId } });
  const status = Option.getOrNull(AsyncResult.value(useAtomValue(statusAtom)));
  const reloadStatus = useAtomRefresh(statusAtom);
  const set = useAtomCommand(avalonClient.githubAppReposSet, { reportFailure: false });
  const change = createAvalonGitHubAppRepoActions({
    orgId,
    set: (input) => set({ environmentId, input }),
    refresh: () => {
      reload();
      reloadStatus();
    },
  });
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const all = Option.getOrNull(AsyncResult.value(result))?.repos ?? null;
  if (all === null)
    return (
      <AvalonSettingsPage purpose={PICK.hint}>
        <AvalonSettingsSection>
          {AsyncResult.isFailure(result) ? (
            <AvalonSettingsLoadFailed onRetry={reload}>{WATCH.loadFailed}</AvalonSettingsLoadFailed>
          ) : (
            <AvalonSettingsLoading rows={3} />
          )}
        </AvalonSettingsSection>
      </AvalonSettingsPage>
    );
  const settingsUrl =
    status?.agents === undefined
      ? null
      : (avalonGitHubAccountRows(status.agents).find((row) => row.key === account.toLowerCase())
          ?.settingsUrl ?? null);
  const mine = avalonGitHubAccountRepos(all, account, "");
  const shown = avalonGitHubAccountRepos(all, account, query);
  const on = mine.filter((repo) => repo.agentsAs === "app").map((repo) => repo.repo);
  const off = mine.filter((repo) => repo.agentsAs !== "app").map((repo) => repo.repo);
  const run = (repos: ReadonlyArray<string>, putOn: boolean) => {
    if (busy || repos.length === 0) return;
    setBusy(true);
    setProblem(null);
    void change(account, repos, putOn).then((outcome) => {
      setBusy(false);
      setProblem(outcome.problem);
    });
  };
  return (
    <AvalonSettingsPage
      purpose={PICK.hint}
      action={
        <Button
          size="sm"
          variant="outline"
          disabled={busy || off.length === 0}
          onClick={() => run(off, true)}
        >
          {PICK.addAll}
        </Button>
      }
    >
      {problem === null ? null : (
        <Alert variant="error">
          <AlertDescription>{problem}</AlertDescription>
          {settingsUrl === null ? null : (
            <AlertAction>
              <Button
                size="sm"
                variant="outline"
                render={<a href={settingsUrl} target="_blank" rel="noreferrer noopener" />}
              >
                {PICK.openOnGitHub}
              </Button>
            </AlertAction>
          )}
        </Alert>
      )}
      {mine.length > 8 ? (
        <Input
          type="search"
          aria-label={PICK.search}
          placeholder={PICK.search}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      ) : null}
      <AvalonSettingsSection>
        {shown.length === 0 ? (
          <AvalonSettingsEmpty>{PICK.none}</AvalonSettingsEmpty>
        ) : (
          shown.map((repo) => (
            <AvalonSettingsRow
              key={repo.repo}
              title={repo.repo}
              detail={repo.agentsAs === "app" ? WATCH.asApp : WATCH.asYou}
              control={
                <Switch
                  checked={repo.agentsAs === "app"}
                  disabled={busy}
                  aria-label={PICK.appOn(repo.repo)}
                  onCheckedChange={(checked) => run([repo.repo], checked)}
                />
              }
            />
          ))
        )}
        {on.length === 0 ? null : (
          <AvalonSettingsShowAll
            label={PICK.removeAll}
            disabled={busy}
            onShow={() => run(on, false)}
          />
        )}
      </AvalonSettingsSection>
    </AvalonSettingsPage>
  );
}

/** What Avalon watches with the login: one line, why a look failed, what is unprotected, and the repos. */
function WatchedRepos(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly watch: NonNullable<AvalonGitHubStatus["watch"]>;
  readonly onOpen: () => void;
}) {
  const now = useNowMinuteMs();
  const { environmentId, orgId, watch } = props;
  const guard = useAvalonGitHubGuard({ environmentId, orgId });
  return (
    <>
      <AvalonSettingsRow
        title={WATCH.showRepos(watch.repos)}
        wrap
        detail={avalonGitHubWatchLine(watch, now)}
        openLabel={WATCH.showRepos(watch.repos)}
        onOpen={props.onOpen}
      />
      <div className="px-4 py-3">
        <AvalonGitHubTriggers />
      </div>
      {watch.problem === null ? null : (
        <div className="px-4 py-3">
          <Alert variant="warning">
            <AlertDescription>{watch.problem}</AlertDescription>
          </Alert>
        </div>
      )}
      {(watch.open ?? 0) > 0 ? (
        <ProtectAll
          environmentId={environmentId}
          orgId={orgId}
          open={watch.open ?? 0}
          guard={guard}
        />
      ) : null}
      <AvalonGitHubGuardOutcomeNote outcome={guard.outcome} />
    </>
  );
}

/** "N watched repos have main branches that aren't closed to Avalon's App", what protecting does, and Protect all. */
function ProtectAll(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly open: number;
  readonly guard: ReturnType<typeof useAvalonGitHubGuard>;
}) {
  const { environmentId, orgId, guard } = props;
  const m = useMessages();
  // The repos as asked about: a list read again meanwhile never adds one nobody saw.
  const [asking, setAsking] = useState<ReadonlyArray<string> | null>(null);
  const reposAtom = avalonClient.githubRepos({ environmentId, input: { orgId } });
  const repos = Option.getOrNull(AsyncResult.value(useAtomValue(reposAtom)))?.repos ?? null;
  const open = (repos ?? []).filter((repo) => avalonGitHubGuardAction(repo.guard) === "protect");
  return (
    <AvalonSettingsRow
      title={GUARD.open(props.open)}
      wrap
      stack="wide"
      detail={GUARD.truth}
      control={
        <>
          <Button
            size="xs"
            variant="outline"
            disabled={guard.busy || open.length === 0}
            onClick={() => setAsking(open.map((repo) => repo.repo))}
          >
            {GUARD.protectAll}
          </Button>
          <AvalonConfirm
            ask={asking === null ? null : avalonGitHubProtectAllAsk(asking.length, m)}
            onConfirm={() => {
              if (asking !== null) guard.run(asking, true, true);
            }}
            onClose={() => setAsking(null)}
          >
            <ul className="flex flex-col gap-1 text-sm text-foreground">
              {(asking ?? []).map((repo) => (
                <li key={repo}>{repo}</li>
              ))}
            </ul>
          </AvalonConfirm>
        </>
      }
    />
  );
}
