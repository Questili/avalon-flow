import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  createAvalonGitHubActions,
  createAvalonGitHubRepoActions,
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
  type AvalonGitHubGuardOutcome,
  AVALON_GITHUB_WATCH_COPY as WATCH,
  avalonGitHubAccountRepos,
  avalonGitHubAccountRows,
  avalonGitHubAccountsHint,
  avalonGitHubAgentsView,
  avalonGitHubGuardAction,
  avalonGitHubGuardLine,
  avalonGitHubInstantRow,
  avalonGitHubRow,
  avalonGitHubRowDetail,
  avalonGitHubSheet,
  avalonGitHubTriageAction,
  avalonGitHubTriageLine,
  avalonGitHubWatchLine,
} from "@t3tools/client-runtime/avalon/avalonGitHub";
import type { AvalonConnectionTone } from "@t3tools/client-runtime/avalon/avalonConnections";
import type {
  EnvironmentId,
  AvalonGitHubAppCreateStart,
  AvalonGitHubRepo,
  AvalonGitHubStatus,
  AvalonOrgId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { Fragment, type ReactNode, useId, useState } from "react";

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
import { makeAvalonGitHubHooks } from "@t3tools/client-runtime/avalon/react/avalonGitHubHooks";
import { avalonHookApp } from "./avalonHookApp";
import { avalonClient } from "./avalonClient";
import { AvalonSettingsDialog } from "./settings/AvalonSettingsControls";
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

type Actions = ReturnType<typeof createAvalonGitHubActions>;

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
    <RepoList {...target} />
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
        <ConnectDialog status={status} actions={actions} onClose={() => setSheet(false)} />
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
            <Fragment key={row.key}>
              <AvalonSettingsRow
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
              />
              {row.pickable ? (
                <AvalonSettingsRow
                  title={PICK.choose(row.watched)}
                  openLabel={`${row.account}: ${PICK.choose(row.watched)}`}
                  onOpen={() => props.onOpenRepos(row.account)}
                />
              ) : null}
            </Fragment>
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
            {view.detail}
            {view.setUpLine === null ? null : <span className="mt-1 block">{view.setUpLine}</span>}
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
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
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
          <Button type="button" variant="outline" onClick={props.onClose}>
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
      <GuardOutcome outcome={guard.outcome} />
    </>
  );
}

/** The protection's answer: how many worked, then each repo that didn't and why. */
function GuardOutcome(props: { readonly outcome: AvalonGitHubGuardOutcome | null }) {
  const { outcome } = props;
  if (outcome === null || (outcome.summary === null && outcome.problems.length === 0)) return null;
  return (
    <div className="px-4 py-3">
      <Alert variant={outcome.problems.length === 0 ? "success" : "error"}>
        <AlertDescription>
          {outcome.summary === null ? null : <p>{outcome.summary}</p>}
          {outcome.problems.length === 0 ? null : (
            <ul className="flex flex-col gap-1">
              {outcome.problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          )}
        </AlertDescription>
      </Alert>
    </div>
  );
}

const { useAvalonGitHubGuard } = makeAvalonGitHubHooks(avalonHookApp);

/** "N watched repos have main branches that aren't closed to Avalon's App", what protecting does, and Protect all. */
function ProtectAll(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly open: number;
  readonly guard: ReturnType<typeof useAvalonGitHubGuard>;
}) {
  const { environmentId, orgId, guard } = props;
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
        <Button
          size="xs"
          variant="outline"
          disabled={guard.busy || open.length === 0}
          onClick={() =>
            guard.run(
              open.map((repo) => repo.repo),
              true,
              true,
            )
          }
        >
          {GUARD.protectAll}
        </Button>
      }
    />
  );
}

/**
 * Every repo with its watch switch. A repo with more to change, its main branch or replies to new
 * issues, opens that in its own dialog.
 */
function RepoList(props: { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId }) {
  const { environmentId, orgId } = props;
  const [problem, onProblem] = useState<string | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const reposAtom = avalonClient.githubRepos({ environmentId, input: { orgId } });
  const result = useAtomValue(reposAtom);
  const reload = useAtomRefresh(reposAtom);
  const set = useAtomCommand(avalonClient.githubReposSet, { reportFailure: false });
  const actions = createAvalonGitHubRepoActions({
    orgId,
    set: (input) => set({ environmentId, input }),
    refresh: reload,
  });
  const canChange = useAtomValue(avalonClient.githubReposSet.permissionAtom(environmentId));
  const repos = Option.getOrNull(AsyncResult.value(result))?.repos ?? null;
  const settle = (outcome: Awaited<ReturnType<typeof actions.everything>>) =>
    onProblem(outcome.ok ? null : outcome.problem);
  if (repos === null)
    return (
      <AvalonSettingsPage purpose={WATCH.reposHint}>
        <AvalonSettingsSection>
          {AsyncResult.isFailure(result) ? (
            <AvalonSettingsLoadFailed onRetry={reload}>{WATCH.loadFailed}</AvalonSettingsLoadFailed>
          ) : (
            <AvalonSettingsLoading rows={4} />
          )}
        </AvalonSettingsSection>
      </AvalonSettingsPage>
    );
  const rows = repos.map((repo) => ({
    repo,
    guardAction: avalonGitHubGuardAction(repo.guard),
    triageAction: avalonGitHubTriageAction(repo, canChange),
  }));
  const shown = rows.find((row) => row.repo.repo === opened) ?? null;
  return (
    <AvalonSettingsPage
      purpose={WATCH.reposHint}
      action={
        repos.some((repo) => !repo.watched) ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              onProblem(null);
              void actions.everything().then(settle);
            }}
          >
            {WATCH.watchEverything}
          </Button>
        ) : undefined
      }
    >
      <AvalonSettingsSection problem={problem}>
        {repos.length === 0 ? <AvalonSettingsEmpty>{WATCH.noRepos}</AvalonSettingsEmpty> : null}
        {rows.map(({ repo, guardAction, triageAction }) => {
          const note = [
            repo.agentsAs === undefined
              ? null
              : repo.agentsAs === "app"
                ? WATCH.asApp
                : WATCH.asYou,
            repo.mentions ? WATCH.mentions : null,
            avalonGitHubTriageLine(repo),
            avalonGitHubGuardLine(repo),
          ]
            .filter(Boolean)
            .join(". ");
          return (
            <AvalonSettingsRow
              key={repo.repo}
              title={repo.repo}
              wrap
              detail={note === "" ? undefined : note}
              status={
                repo.fork ? (
                  <AvalonSettingsStatus tone="quiet">{WATCH.fork}</AvalonSettingsStatus>
                ) : null
              }
              control={
                <Switch
                  checked={repo.watched}
                  aria-label={`Watch ${repo.repo}`}
                  onCheckedChange={(checked) => void actions.watch(repo, checked).then(settle)}
                />
              }
              {...(guardAction === null && triageAction === null
                ? {}
                : {
                    openLabel: `${COPY.open}: ${repo.repo}`,
                    onOpen: () => setOpened(repo.repo),
                  })}
            />
          );
        })}
      </AvalonSettingsSection>
      {shown === null ? null : (
        <RepoDialog
          key={shown.repo.repo}
          environmentId={environmentId}
          orgId={orgId}
          {...shown}
          onTriage={(on) => actions.triage(shown.repo, on)}
          onClose={() => setOpened(null)}
        />
      )}
    </AvalonSettingsPage>
  );
}

/** One repo's branch protection and new-issue replies; what fails here is said here only. */
function RepoDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly repo: AvalonGitHubRepo;
  readonly guardAction: ReturnType<typeof avalonGitHubGuardAction>;
  readonly triageAction: ReturnType<typeof avalonGitHubTriageAction>;
  readonly onTriage: (
    on: boolean,
  ) => ReturnType<ReturnType<typeof createAvalonGitHubRepoActions>["triage"]>;
  readonly onClose: () => void;
}) {
  const { environmentId, orgId, repo, guardAction, triageAction } = props;
  const guard = useAvalonGitHubGuard({ environmentId, orgId });
  const [triageBusy, setTriageBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const runTriage = async (on: boolean) => {
    if (triageBusy) return;
    setProblem(null);
    setTriageBusy(true);
    const outcome = await props.onTriage(on);
    setTriageBusy(false);
    setProblem(outcome.ok ? null : outcome.problem);
  };
  return (
    <AvalonSettingsDialog
      title={repo.repo}
      busy={guard.busy || triageBusy}
      problem={problem}
      onClose={props.onClose}
    >
      <AvalonSettingsSection>
        {guardAction === null ? null : (
          <AvalonSettingsRow
            title={avalonGitHubGuardLine(repo) ?? GUARD.truth}
            wrap
            control={
              <Button
                size="xs"
                variant="outline"
                disabled={guard.busy}
                onClick={() => guard.run([repo.repo], guardAction === "protect")}
              >
                {guardAction === "protect" ? GUARD.protect : GUARD.remove}
              </Button>
            }
          />
        )}
        {triageAction === null ? null : (
          <AvalonSettingsRow
            title={WATCH.startTriage}
            wrap
            control={
              <Switch
                checked={triageAction === "stop"}
                disabled={triageBusy}
                aria-label={WATCH.startTriage}
                onCheckedChange={(on) => void runTriage(on)}
              />
            }
          />
        )}
      </AvalonSettingsSection>
      <GuardOutcome outcome={guard.outcome} />
    </AvalonSettingsDialog>
  );
}

function ConnectDialog(props: {
  readonly status: AvalonGitHubStatus | null;
  readonly actions: Actions;
  readonly onClose: () => void;
}) {
  const { actions } = props;
  const step = avalonGitHubSheet(props.status);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [withToken, setWithToken] = useState(false);
  const [token, setToken] = useState("");
  const [copied, setCopied] = useState(false);
  const tokenId = useId();

  const run = async (sent: () => ReturnType<Actions["getCode"]>) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const outcome = await sent();
    setBusy(false);
    if (!outcome.ok) setProblem(outcome.problem);
    else setToken("");
  };
  const close = () => {
    if (step.step === "code") void actions.cancel();
    props.onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogPopup className="max-w-lg">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (step.step !== "start") return;
            void run(withToken ? () => actions.connectWithToken(token) : actions.getCode);
          }}
        >
          <DialogHeader>
            <DialogTitle>{COPY.sheetTitle}</DialogTitle>
            <DialogDescription>{COPY.intro}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              {step.step === "code" ? (
                <div className="flex flex-col items-center gap-3 py-2 text-center">
                  <p className="text-sm text-muted-foreground">{COPY.enterCode}</p>
                  <p
                    className="font-mono text-3xl font-semibold tracking-widest text-foreground"
                    aria-label={`Code ${step.code.split("").join(" ")}`}
                  >
                    {step.code}
                  </p>
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        void navigator.clipboard.writeText(step.code).then(() => setCopied(true))
                      }
                    >
                      {copied ? COPY.copied : COPY.copy}
                    </Button>
                    <Button
                      type="button"
                      onClick={() => window.open(step.url, "_blank", "noopener,noreferrer")}
                    >
                      {COPY.openGitHub}
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">{COPY.codeHint}</p>
                  <p className="text-sm text-muted-foreground" aria-live="polite">
                    {COPY.waiting}
                  </p>
                </div>
              ) : step.step === "done" ? (
                <p className="text-sm text-foreground" aria-live="polite">
                  {step.detail}
                </p>
              ) : withToken ? (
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
              ) : null}
              {step.step === "start" && step.failed !== null && problem === null ? (
                <Alert variant="error">
                  <AlertDescription>{step.failed}</AlertDescription>
                </Alert>
              ) : null}
              {problem === null ? null : (
                <Alert variant="error">
                  <AlertDescription>{problem}</AlertDescription>
                </Alert>
              )}
              {step.step === "start" ? (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  className="self-start"
                  disabled={busy}
                  onClick={() => {
                    setProblem(null);
                    setWithToken(!withToken);
                  }}
                >
                  {withToken ? COPY.codeInstead : COPY.tokenInstead}
                </Button>
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            {step.step === "done" ? (
              <Button type="button" onClick={props.onClose}>
                {COPY.done}
              </Button>
            ) : (
              <>
                <Button type="button" variant="outline" disabled={busy} onClick={close}>
                  {COPY.cancel}
                </Button>
                {step.step === "start" ? (
                  <Button type="submit" disabled={busy} aria-busy={busy}>
                    {busy
                      ? withToken
                        ? COPY.connecting
                        : COPY.gettingCode
                      : withToken
                        ? COPY.tokenConnect
                        : COPY.getCode}
                  </Button>
                ) : null}
              </>
            )}
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
