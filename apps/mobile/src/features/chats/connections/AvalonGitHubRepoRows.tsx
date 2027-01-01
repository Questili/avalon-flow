import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  createAvalonGitHubRepoActions,
  AVALON_GITHUB_APP_REPOS_COPY as PICK,
  AVALON_GITHUB_WATCH_COPY as WATCH,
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
import type {
  AvalonGitHubRepo,
  AvalonGitHubRepoChoices,
} from "@t3tools/contracts/avalonConnections";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, type TextInputInstance, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { Notice } from "../../../components/ui/Notice";
import { SearchField } from "../../../components/ui/SearchField";
import { useAtomCommand } from "../../../state/use-atom-command";
import { AvalonBadge } from "../components/AvalonMarks";
import { Menu } from "../components/AvalonMenu";
import { PullRequestGlyph } from "../../pull-requests/pullRequestGlyphs";
import { avalonClient } from "../state/avalonClient";
import { avalonHookApp } from "../state/avalonHookApp";
import type { AvalonConnectionsTarget } from "./avalonConnectionTarget";

const { useAvalonGitHubGuard } = makeAvalonGitHubHooks(avalonHookApp);

/** Protecting main branches, with what the last run came to as a notice. */
export function useAvalonGuardActions(target: AvalonConnectionsTarget) {
  const { busy, outcome, run } = useAvalonGitHubGuard(target);
  const notice =
    outcome === null || (outcome.summary === null && outcome.problems.length === 0) ? null : (
      <Notice
        tone={outcome.problems.length === 0 ? "default" : "danger"}
        message={[outcome.summary, ...outcome.problems].filter(Boolean).join("\n")}
      />
    );
  return { busy, run, notice };
}

const TRIGGER_ICONS: Record<AvalonGitHubTrigger, AppSymbolName> = {
  pull_request: PullRequestGlyph.pullRequest,
  call: "at",
  label: "tag",
  issue: "git.issue",
};

/** What starts an agent on a watched repo, one chip each. */
export function AvalonGitHubTriggers() {
  const m = useMessages();
  return (
    <View className="gap-2 px-4 py-3">
      <Text textRole="footnote" className="text-foreground-muted">
        {m(VIEW.startsWhen)}
      </Text>
      <View className="flex-row flex-wrap gap-2">
        {AVALON_GITHUB_TRIGGERS.map(({ key, label }) => (
          <AvalonBadge key={key} icon={TRIGGER_ICONS[key]} label={m(label)} />
        ))}
      </View>
    </View>
  );
}

const GUARD_MARKS = {
  protected: { icon: "checkmark.shield", tint: "accent-adaptive-emerald-600-400" },
  open: { icon: "exclamationmark.shield.fill", tint: "accent-warning-foreground" },
  unknown: { icon: "exclamationmark.shield", tint: "accent-icon-muted" },
} as const;

const LEGEND = [
  ["text.bubble.fill", VIEW.legend.reply],
  ["checkmark.shield", VIEW.legend.guard],
  ["eye", VIEW.legend.watch],
] as const;

/** Every repo in one row each: whether it is watched, its main branch, and replies to new issues. */
export function AvalonGitHubRepoRows(props: { readonly target: AvalonConnectionsTarget }) {
  const m = useMessages();
  const gt = useGT();
  const { environmentId, orgId } = props.target;
  const reposAtom = avalonClient.githubRepos({ environmentId, input: { orgId } });
  const result = useAtomValue(reposAtom);
  const reload = useAtomRefresh(reposAtom);
  const set = useAtomCommand(avalonClient.githubReposSet, { reportFailure: false });
  const canChange = useAtomValue(avalonClient.githubReposSet.permissionAtom(environmentId));
  const actions = createAvalonGitHubRepoActions({
    orgId,
    set: (input) => set({ environmentId, input }),
    refresh: reload,
  });
  const [query, setQuery] = useState("");
  const [everything, setEverything] = useState<{ busy: boolean; problem: string | null }>({
    busy: false,
    problem: null,
  });
  const searchRef = useRef<TextInputInstance | null>(null);
  const read = Option.getOrNull(AsyncResult.value(result));
  const repos = read?.repos ?? null;
  if (repos === null)
    return AsyncResult.isFailure(result) ? (
      <ListActionRow
        tone="accent"
        label={m(AVALON_RETRY)}
        description={WATCH.loadFailed}
        onPress={reload}
      />
    ) : (
      <View className="items-center py-3">
        <AppActivityIndicator />
      </View>
    );
  const shown = avalonGitHubFindRepos(repos, query);
  const watchEverything = () => {
    setEverything({ busy: true, problem: null });
    void actions
      .everything()
      .then((outcome) =>
        setEverything({ busy: false, problem: outcome.ok ? null : outcome.problem }),
      );
  };
  return (
    <>
      {repos.length < AVALON_GITHUB_SEARCH_FROM ? null : (
        <View className="px-4 pt-3">
          <SearchField
            autoFocus={false}
            inputRef={searchRef}
            accessibilityLabel={PICK.search}
            clearAccessibilityLabel={gt`Clear`}
            placeholder={PICK.search}
            value={query}
            onChangeText={setQuery}
          />
        </View>
      )}
      {repos.length === 0 ? null : (
        <View className="flex-row flex-wrap gap-x-4 gap-y-1 px-4 pb-1 pt-3">
          {LEGEND.map(([icon, label]) => (
            <View key={icon} className="flex-row items-center gap-1.5">
              <SymbolView
                name={icon}
                size={14}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
              <Text textRole="caption" className="shrink text-foreground-muted">
                {m(label)}
              </Text>
            </View>
          ))}
        </View>
      )}
      {shown.length > 0 ? null : (
        <View className="px-4 py-3">
          <Text className="text-foreground-muted">
            {repos.length === 0 ? WATCH.noRepos : PICK.none}
          </Text>
        </View>
      )}
      {shown.map((repo) => (
        <RepoRow
          key={repo.repo}
          target={props.target}
          repo={repo}
          choices={read?.choices}
          canChange={canChange}
          actions={actions}
        />
      ))}
      {canChange && repos.some((repo) => !repo.watched) ? (
        <ListActionRow
          tone="accent"
          label={WATCH.watchEverything}
          loading={everything.busy}
          onPress={watchEverything}
        />
      ) : null}
      {everything.problem === null ? null : <RowProblem text={everything.problem} />}
    </>
  );
}

function RowProblem(props: { readonly text: string }) {
  return (
    <View accessibilityLiveRegion="polite" className="px-4 pb-3">
      <Text textRole="footnote" className="text-danger-foreground">
        {props.text}
      </Text>
    </View>
  );
}

/** One repo. What fails on it is said under it, never on another. */
function RepoRow(props: {
  readonly target: AvalonConnectionsTarget;
  readonly repo: AvalonGitHubRepo;
  readonly choices: AvalonGitHubRepoChoices | undefined;
  readonly canChange: boolean;
  readonly actions: ReturnType<typeof createAvalonGitHubRepoActions>;
}) {
  const { repo, actions, canChange } = props;
  const m = useMessages();
  const guard = useAvalonGuardActions(props.target);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const marks = avalonGitHubRepoMarks(repo);
  const { reply } = marks;
  const route = avalonGitHubRepoRoute(repo, props.choices, m);
  const change = async (sent: ReturnType<typeof actions.watch>) => {
    setBusy(true);
    setProblem(null);
    const outcome = await sent;
    setBusy(false);
    setProblem(outcome.ok ? null : outcome.problem);
  };
  const note = [
    repo.agentsAs === undefined ? null : repo.agentsAs === "app" ? WATCH.asApp : WATCH.asYou,
    repo.fork ? WATCH.fork : null,
    repo.mentions ? WATCH.mentions : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");
  const pressGuard = (mark: NonNullable<typeof marks.guard>) => {
    const ask = avalonGitHubGuardAsk(repo.repo, mark.action, m);
    if (ask === null) return Dialog.alert(repo.repo, mark.line);
    Dialog.confirm({
      title: ask.title,
      message: `${mark.line}\n\n${ask.detail}`,
      confirmText: ask.action,
      destructive: ask.destructive,
      onConfirm: () => guard.run([repo.repo], mark.action === "protect"),
    });
  };
  return (
    <View className="border-t border-border-subtle">
      <ListRowLayout
        label={repo.repo}
        {...(note === "" ? {} : { description: note })}
        {...(route === null
          ? {}
          : {
              meta: (
                <RepoRouteLine
                  repo={repo.repo}
                  route={route}
                  disabled={busy || !canChange}
                  onAgent={(id) => void change(actions.handler(repo, id))}
                  onNews={(id) => void change(actions.news(repo, id))}
                />
              ),
            })}
        accessory={
          <View className="-mr-2 flex-row">
            {reply === null ? null : (
              <RepoMark
                icon={reply.on ? "text.bubble.fill" : "text.bubble"}
                tint={reply.on ? "accent-foreground" : "accent-icon-subtle"}
                label={VIEW.reply(repo.repo, m)}
                checked={reply.on}
                disabled={busy || !canChange}
                onPress={() => void change(actions.triage(repo, !reply.on))}
              />
            )}
            {marks.guard === null ? null : (
              <RepoMark
                icon={GUARD_MARKS[marks.guard.state].icon}
                tint={GUARD_MARKS[marks.guard.state].tint}
                label={`${repo.repo}: ${marks.guard.line}`}
                disabled={guard.busy}
                onPress={() => marks.guard !== null && pressGuard(marks.guard)}
              />
            )}
            <RepoMark
              icon={repo.watched ? "eye" : "eye.slash"}
              tint={repo.watched ? "accent-foreground" : "accent-icon-subtle"}
              label={VIEW.watch(repo.repo, m)}
              checked={repo.watched}
              disabled={busy || !canChange}
              onPress={() => void change(actions.watch(repo, !repo.watched))}
            />
          </View>
        }
      />
      {problem === null ? null : <RowProblem text={problem} />}
      {guard.notice === null ? null : <View className="px-3 pb-3">{guard.notice}</View>}
    </View>
  );
}

/** Who handles a repo, then where its news goes: each opens its own choices. */
function RepoRouteLine(props: {
  readonly repo: string;
  readonly route: AvalonGitHubRepoRoute;
  readonly disabled: boolean;
  readonly onAgent: (id: string) => void;
  readonly onNews: (id: string) => void;
}) {
  const m = useMessages();
  const { repo, route, disabled } = props;
  return (
    <View className="flex-row flex-wrap items-center gap-x-1.5">
      <RouteChoice
        words={route.name}
        label={VIEW.changeHandler(repo, route.name, m)}
        choices={route.agents}
        current={route.agent}
        disabled={disabled}
        onPick={props.onAgent}
      />
      <Text textRole="footnote" className="text-foreground-muted">
        ·
      </Text>
      <RouteChoice
        words={route.newsLine}
        label={VIEW.changeNews(repo, route.newsLine, m)}
        choices={route.news}
        current={route.to}
        disabled={disabled}
        onPick={props.onNews}
      />
    </View>
  );
}

function RouteChoice(props: {
  readonly words: string;
  readonly label: string;
  readonly choices: AvalonGitHubRepoRoute["news"];
  readonly current: string;
  readonly disabled: boolean;
  readonly onPick: (id: string) => void;
}) {
  if (props.disabled)
    return (
      <Text textRole="footnote" className="text-foreground-muted">
        {props.words}
      </Text>
    );
  return (
    <Menu
      accessible
      accessibilityRole="button"
      accessibilityLabel={props.label}
      actions={props.choices.map((one) => ({
        id: one.id,
        title: one.label,
        state: one.id === props.current ? ("on" as const) : ("off" as const),
      }))}
      onPressAction={({ nativeEvent: { event } }) => {
        if (event !== props.current) props.onPick(event);
      }}
    >
      <View className="min-h-11 justify-center android:min-h-12">
        <Text textRole="footnote" className="text-primary-text">
          {props.words}
        </Text>
      </View>
    </Menu>
  );
}

/** One of a repo's marks. With `checked` it is a switch drawn as an icon. */
function RepoMark(props: {
  readonly icon: AppSymbolName;
  readonly tint: string;
  readonly label: string;
  readonly checked?: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={props.checked === undefined ? "button" : "switch"}
      accessibilityLabel={props.label}
      accessibilityState={{
        disabled: props.disabled,
        ...(props.checked === undefined ? {} : { checked: props.checked }),
      }}
      disabled={props.disabled}
      onPress={props.onPress}
      className="h-11 w-10 items-center justify-center active:opacity-60 disabled:opacity-45 android:h-12"
    >
      <SymbolView name={props.icon} size={20} tintColorClassName={props.tint} type="monochrome" />
    </Pressable>
  );
}
