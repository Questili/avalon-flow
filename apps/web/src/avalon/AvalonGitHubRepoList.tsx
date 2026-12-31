import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  createAvalonGitHubRepoActions,
  AVALON_GITHUB_APP_REPOS_COPY as PICK,
  AVALON_GITHUB_WATCH_COPY as WATCH,
  type AvalonGitHubGuardOutcome,
} from "@t3tools/client-runtime/avalon/avalonGitHub";
import {
  AVALON_GITHUB_SEARCH_FROM,
  AVALON_GITHUB_TRIGGERS,
  AVALON_GITHUB_VIEW_COPY as VIEW,
  avalonGitHubFindRepos,
  avalonGitHubGuardAsk,
  avalonGitHubRepoMarks,
  avalonGitHubRepoRoute,
  type AvalonGitHubRepoRoute,
  type AvalonGitHubTrigger,
} from "@t3tools/client-runtime/avalon/avalonGitHubView";
import { makeAvalonGitHubHooks } from "@t3tools/client-runtime/avalon/react/avalonGitHubHooks";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonGitHubRepo,
  AvalonGitHubRepoChoices,
} from "@t3tools/contracts/avalonConnections";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react";
import {
  AtSignIcon,
  CircleDotIcon,
  EyeIcon,
  EyeOffIcon,
  MessageSquareIcon,
  MessageSquareOffIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  ShieldQuestionIcon,
  SlidersHorizontalIcon,
  TagIcon,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";

import { PullRequestGlyph } from "../components/pullRequest/pullRequestIcons";
import { Alert, AlertDescription } from "../components/ui/alert";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "../components/ui/menu";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonConfirm } from "./AvalonConfirm";
import { avalonClient } from "./avalonClient";
import { avalonHookApp } from "./avalonHookApp";
import {
  AvalonSettingsEmpty,
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsPage,
  AvalonSettingsRow,
  AvalonSettingsSection,
} from "./settings/AvalonSettingsLayout";

type Target = { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId };

export const { useAvalonGitHubGuard } = makeAvalonGitHubHooks(avalonHookApp);

const TRIGGER_ICONS: Record<AvalonGitHubTrigger, LucideIcon> = {
  pull_request: PullRequestGlyph.pullRequest,
  call: AtSignIcon,
  label: TagIcon,
  issue: CircleDotIcon,
};

/** What starts an agent on a watched repo, one chip each. */
export function AvalonGitHubTriggers() {
  const m = useMessages();
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-muted-foreground">{m(VIEW.startsWhen)}</p>
      <ul className="flex flex-wrap gap-1.5">
        {AVALON_GITHUB_TRIGGERS.map(({ key, label }) => {
          const Icon = TRIGGER_ICONS[key];
          return (
            <li key={key}>
              <Badge size="lg" variant="secondary">
                <Icon aria-hidden />
                {m(label)}
              </Badge>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The protection's answer: how many worked, then each repo that didn't and why. */
export function AvalonGitHubGuardOutcomeNote(props: {
  readonly outcome: AvalonGitHubGuardOutcome | null;
}) {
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

const GUARD_MARKS = {
  protected: { icon: ShieldCheckIcon, tone: "text-success-foreground" },
  open: { icon: ShieldAlertIcon, tone: "text-warning-foreground" },
  unknown: { icon: ShieldQuestionIcon, tone: "text-muted-foreground" },
} as const;

/** Every repo in one row each: whether it is watched, its main branch, and replies to new issues. */
export function AvalonGitHubRepoList(props: Target) {
  const { environmentId, orgId } = props;
  const m = useMessages();
  const [problem, onProblem] = useState<string | null>(null);
  const [query, setQuery] = useState("");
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
  const read = Option.getOrNull(AsyncResult.value(result));
  const repos = read?.repos ?? null;
  if (repos === null)
    return (
      <AvalonSettingsPage top={<AvalonGitHubTriggers />}>
        <AvalonSettingsSection>
          {AsyncResult.isFailure(result) ? (
            <AvalonSettingsLoadFailed onRetry={reload}>{WATCH.loadFailed}</AvalonSettingsLoadFailed>
          ) : (
            <AvalonSettingsLoading rows={4} />
          )}
        </AvalonSettingsSection>
      </AvalonSettingsPage>
    );
  const shown = avalonGitHubFindRepos(repos, query);
  return (
    <AvalonSettingsPage top={<AvalonGitHubTriggers />}>
      {repos.length < AVALON_GITHUB_SEARCH_FROM ? null : (
        <Input
          type="search"
          aria-label={PICK.search}
          placeholder={PICK.search}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      <AvalonSettingsSection
        problem={problem}
        description={
          <span className="flex flex-wrap gap-x-3 gap-y-1">
            {(
              [
                [MessageSquareIcon, VIEW.legend.reply],
                [ShieldCheckIcon, VIEW.legend.guard],
                [EyeIcon, VIEW.legend.watch],
              ] as const
            ).map(([Icon, label]) => (
              <span key={m(label)} className="flex items-center gap-1">
                <Icon aria-hidden className="size-3.5" />
                {m(label)}
              </span>
            ))}
          </span>
        }
        action={
          repos.some((repo) => !repo.watched) ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                onProblem(null);
                void actions
                  .everything()
                  .then((outcome) => onProblem(outcome.ok ? null : outcome.problem));
              }}
            >
              {WATCH.watchEverything}
            </Button>
          ) : undefined
        }
      >
        {repos.length === 0 ? (
          <AvalonSettingsEmpty>{WATCH.noRepos}</AvalonSettingsEmpty>
        ) : shown.length === 0 ? (
          <AvalonSettingsEmpty>{PICK.none}</AvalonSettingsEmpty>
        ) : null}
        {shown.map((repo) => (
          <RepoRow
            key={repo.repo}
            environmentId={environmentId}
            orgId={orgId}
            repo={repo}
            choices={read?.choices}
            canChange={canChange}
            actions={actions}
          />
        ))}
      </AvalonSettingsSection>
    </AvalonSettingsPage>
  );
}

/** One repo. What fails on it is said under it, never on another. */
function RepoRow(
  props: Target & {
    readonly repo: AvalonGitHubRepo;
    readonly choices: AvalonGitHubRepoChoices | undefined;
    readonly canChange: boolean;
    readonly actions: ReturnType<typeof createAvalonGitHubRepoActions>;
  },
) {
  const { environmentId, orgId, repo, actions } = props;
  const m = useMessages();
  const guard = useAvalonGitHubGuard({ environmentId, orgId });
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState<"watch" | "reply" | "route" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const marks = avalonGitHubRepoMarks(repo);
  const route = avalonGitHubRepoRoute(repo, props.choices, m);
  const change = async (
    what: "watch" | "reply" | "route",
    sent: ReturnType<typeof actions.watch>,
  ) => {
    setBusy(what);
    setProblem(null);
    const outcome = await sent;
    setBusy(null);
    setProblem(outcome.ok ? null : outcome.problem);
  };
  const note = [
    ...(route === null ? [] : [route.name, route.newsLine]),
    repo.agentsAs === undefined ? null : repo.agentsAs === "app" ? WATCH.asApp : WATCH.asYou,
    repo.fork ? WATCH.fork : null,
    repo.mentions ? WATCH.mentions : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");
  const action = marks.guard?.action ?? null;
  return (
    <div>
      <AvalonSettingsRow
        title={repo.repo}
        wrap
        detail={note === "" ? undefined : note}
        control={
          <span className="flex items-center gap-0.5">
            {route === null || !props.canChange ? null : (
              <RepoRouteMenu
                label={VIEW.change(repo.repo, m)}
                route={route}
                busy={busy !== null}
                onAgent={(id) => void change("route", actions.handler(repo, id))}
                onNews={(id) => void change("route", actions.news(repo, id))}
              />
            )}
            {marks.reply === null ? null : (
              <RepoMark
                icon={marks.reply.on ? MessageSquareIcon : MessageSquareOffIcon}
                tone={marks.reply.on ? "text-foreground" : "text-muted-foreground"}
                label={VIEW.reply(repo.repo, m)}
                tip={marks.reply.on ? m(VIEW.legend.reply) : WATCH.triageOff}
                pressed={marks.reply.on}
                busy={busy !== null || !props.canChange}
                onPress={() => void change("reply", actions.triage(repo, !marks.reply!.on))}
              />
            )}
            {marks.guard === null ? null : (
              <RepoMark
                icon={GUARD_MARKS[marks.guard.state].icon}
                tone={GUARD_MARKS[marks.guard.state].tone}
                label={`${repo.repo}: ${marks.guard.line}`}
                tip={marks.guard.line}
                busy={guard.busy}
                {...(action === null ? {} : { onPress: () => setAsking(true) })}
              />
            )}
            <RepoMark
              icon={repo.watched ? EyeIcon : EyeOffIcon}
              tone={repo.watched ? "text-foreground" : "text-muted-foreground"}
              label={VIEW.watch(repo.repo, m)}
              tip={m(VIEW.legend.watch)}
              pressed={repo.watched}
              busy={busy !== null || !props.canChange}
              onPress={() => void change("watch", actions.watch(repo, !repo.watched))}
            />
          </span>
        }
      />
      {problem === null ? null : (
        <p role="alert" className="px-4 pb-3 text-xs text-destructive-foreground">
          {problem}
        </p>
      )}
      <AvalonGitHubGuardOutcomeNote outcome={guard.outcome} />
      <AvalonConfirm
        ask={asking ? avalonGitHubGuardAsk(repo.repo, action, m) : null}
        onConfirm={() => {
          setAsking(false);
          guard.run([repo.repo], action === "protect");
        }}
        onClose={() => setAsking(false)}
      />
    </div>
  );
}

function RepoRouteMenu(props: {
  readonly label: string;
  readonly route: AvalonGitHubRepoRoute;
  readonly busy: boolean;
  readonly onAgent: (id: string) => void;
  readonly onNews: (id: string) => void;
}) {
  const m = useMessages();
  const { route } = props;
  const groups = [
    [VIEW.handledBy, route.agents, route.agent, props.onAgent],
    [VIEW.newsGoes, route.news, route.to, props.onNews],
  ] as const;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={props.label}
            aria-disabled={props.busy}
          />
        }
      >
        <SlidersHorizontalIcon aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end" side="bottom">
        {groups.map(([title, choices, current, pick]) => (
          <MenuGroup key={m(title)}>
            <MenuGroupLabel>{m(title)}</MenuGroupLabel>
            <MenuRadioGroup
              value={current}
              onValueChange={(value) => {
                if (!props.busy && value !== current) pick(String(value));
              }}
            >
              {choices.map((one) => (
                <MenuRadioItem key={one.id} value={one.id} closeOnClick>
                  {one.label}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuGroup>
        ))}
      </MenuPopup>
    </Menu>
  );
}

function RepoMark(props: {
  readonly icon: LucideIcon;
  readonly tone: string;
  readonly label: string;
  readonly tip: string;
  readonly pressed?: boolean;
  readonly busy: boolean;
  /** Absent on a mark that only says how things are. */
  readonly onPress?: () => void;
}) {
  const { icon: Icon, onPress } = props;
  return (
    <SharedTooltipTrigger
      label={props.tip}
      render={
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={props.label}
          aria-disabled={onPress === undefined || props.busy}
          {...(props.pressed === undefined ? {} : { "aria-pressed": props.pressed })}
          onClick={() => {
            if (!props.busy) onPress?.();
          }}
        />
      }
    >
      <Icon aria-hidden className={props.tone} />
    </SharedTooltipTrigger>
  );
}
