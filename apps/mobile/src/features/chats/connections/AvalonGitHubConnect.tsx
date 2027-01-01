import { useGT, useMessages } from "gt-react-native";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  createAvalonGitHubAppRepoActions,
  createAvalonGitHubAppSetupActions,
  createAvalonGitHubLookActions,
  AVALON_GITHUB_APP_SETUP_COPY as SETUP,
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
  avalonGitHubWatchLine,
} from "@t3tools/client-runtime/avalon/avalonGitHub";
import {
  AVALON_GITHUB_VIEW_COPY as VIEW,
  avalonGitHubProtectAllAsk,
  avalonGitHubSteps,
} from "@t3tools/client-runtime/avalon/avalonGitHubView";
import { AVALON_SET_UP_ON_COMPUTER } from "@t3tools/client-runtime/avalon/avalonNavigation";
import type {
  AvalonGitHubAgents,
  AvalonGitHubStatus,
  AvalonGitHubWatch,
} from "@t3tools/contracts/avalonConnections";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ReactNode, useRef, useState } from "react";
import { Linking, type TextInputInstance, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { ErrorBanner } from "../../../components/ui/ErrorBanner";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { SearchField } from "../../../components/ui/SearchField";
import { useNowMinuteMs } from "../../../lib/clock";
import { useAtomCommand } from "../../../state/use-atom-command";
import { avalonClient } from "../state/avalonClient";
import {
  decodeConnectionsTarget,
  AvalonConnectionsMissing,
  type AvalonConnectionsParams,
  type AvalonConnectionsTarget,
} from "./avalonConnectionTarget";
import { AvalonFoldRow, AvalonWorkToggleRow } from "../components/AvalonWorkPieces";
import { AvalonGitHubConnectSheet, useAvalonGitHub } from "./AvalonGitHubConnectSheet";
import {
  AvalonGitHubRepoRows,
  AvalonGitHubTriggers,
  useAvalonGuardActions,
} from "./AvalonGitHubRepoRows";
import { cn } from "../../../lib/cn";
import {
  avalonLines,
  useAvalonTextGrows,
  useAvalonTextStacks,
} from "../components/avalonTextGrows";

/** The GitHub section of Settings → Connections; only owners and co-owners reach that screen. */
export function AvalonGitHubSection(props: {
  readonly params: AvalonConnectionsParams;
  readonly target: AvalonConnectionsTarget;
}) {
  const m = useMessages();
  const navigation = useNavigation();
  const { result, reload, status, actions } = useAvalonGitHub(
    props.target.environmentId,
    props.target.orgId,
  );
  const [problem, setProblem] = useState<string | null>(null);
  if (status === null)
    return AsyncResult.isFailure(result) ? (
      <Notice
        tone="danger"
        message={COPY.loadFailed}
        action={{ label: m(AVALON_RETRY), onPress: reload }}
      />
    ) : null;
  const row = avalonGitHubRow(status);
  const login = status.account?.login ?? null;
  const confirmDisconnect = () => {
    if (login === null) return;
    Dialog.alert(
      COPY.disconnectTitle,
      COPY.disconnectDetail(login),
      [
        { text: COPY.cancel, style: "cancel" },
        {
          text: COPY.disconnect,
          style: "destructive",
          onPress: () =>
            void actions.disconnect().then((outcome) => {
              setProblem(outcome.ok ? null : outcome.problem);
            }),
        },
      ],
      { cancelable: true },
    );
  };
  return (
    <View className="gap-2">
      {problem === null ? null : <ErrorBanner message={problem} />}
      <Checklist status={status} />
      <ListSection {...(row.action === "connect" ? { footer: row.detail } : {})}>
        {row.action === "connect" ? (
          <ListActionRow
            tone="accent"
            icon="link"
            label={COPY.sheetTitle}
            onPress={() => navigation.navigate("AvalonGitHubConnect", props.params)}
          />
        ) : (
          <View accessible>
            <ListRowLayout
              icon={
                row.tone === "error"
                  ? "exclamationmark.triangle"
                  : row.tone === "ok"
                    ? "checkmark.circle"
                    : "link"
              }
              label={row.title}
              description={row.detail}
              detail={row.label}
            />
          </View>
        )}
        {row.action === "reconnect" || row.action === "waiting" ? (
          <View className="border-t border-border-subtle">
            <ListActionRow
              tone="accent"
              label={row.action === "reconnect" ? COPY.reconnect : COPY.enterCode}
              onPress={() => navigation.navigate("AvalonGitHubConnect", props.params)}
            />
          </View>
        ) : null}
        {login === null ? null : (
          <View className="border-t border-border-subtle">
            <ListActionRow label={COPY.disconnect} tone="danger" onPress={confirmDisconnect} />
          </View>
        )}
      </ListSection>
      {status.account?.problem === null && status.watch !== undefined ? (
        <WatchedRepos target={props.target} watch={status.watch} />
      ) : null}
      {status.agents === undefined ? null : (
        <AgentIdentity agents={status.agents} login={login} target={props.target} />
      )}
    </View>
  );
}

const STEP_MARKS = {
  done: { icon: "checkmark.circle", tint: "accent-adaptive-emerald-600-400" },
  attention: { icon: "exclamationmark.triangle", tint: "accent-warning-foreground" },
  failed: { icon: "xmark.circle", tint: "accent-danger-foreground" },
  off: { icon: "circle.dashed", tint: "accent-icon-subtle" },
} as const;

/** What GitHub needs to work fully, and how far it is: Account, App, Installed, Instant events. */
function Checklist(props: { readonly status: AvalonGitHubStatus }) {
  const grows = useAvalonTextGrows();
  const stacks = useAvalonTextStacks();
  const m = useMessages();
  return (
    <View className="flex-row flex-wrap gap-2 pb-2">
      {avalonGitHubSteps(props.status, m).map((step) => (
        <View
          key={step.key}
          accessible
          accessibilityLabel={`${step.label}, ${step.word}`}
          className={cn(
            "flex-row items-center gap-2.5 rounded-2xl bg-grouped-card px-3 py-2.5",
            stacks ? "w-full" : "min-w-[130px] flex-1 basis-[45%]",
          )}
        >
          <SymbolView
            name={STEP_MARKS[step.state].icon}
            size={20}
            tintColorClassName={STEP_MARKS[step.state].tint}
            type="monochrome"
          />
          <View className="min-w-0 flex-1">
            <Text textRole="footnote" className="font-t3-medium text-foreground">
              {step.label}
            </Text>
            <Text
              numberOfLines={avalonLines(1, grows)}
              textRole="caption"
              className="text-foreground-muted"
            >
              {step.word}
            </Text>
          </View>
        </View>
      ))}
    </View>
  );
}

/** Who agents work as on GitHub, where the App is missing, and what they lately did as the owner. */
function AgentIdentity(props: {
  readonly agents: AvalonGitHubAgents;
  readonly login: string | null;
  readonly target: AvalonConnectionsTarget;
}) {
  const now = useNowMinuteMs();
  const view = avalonGitHubAgentsView(props.agents, props.login, now);
  const installUrl = view.installUrl;
  const rows = avalonGitHubAccountRows(props.agents);
  const instant = avalonGitHubInstantRow(props.agents, now);
  const instantAction = instant?.action ?? null;
  const hint = avalonGitHubAccountsHint(rows);
  const [picking, setPicking] = useState<string | null>(null);
  return (
    <>
      <AppSetUp target={props.target} view={view}>
        {installUrl === null ? null : (
          <ListActionRow
            tone="accent"
            label={AGENTS.install}
            onPress={() => void Linking.openURL(installUrl)}
          />
        )}
      </AppSetUp>
      {rows.length === 0 ? null : (
        <ListSection title={AGENTS.accountsTitle} {...(hint === null ? {} : { footer: hint })}>
          {rows.map((row, index) => {
            const action = row.action;
            return (
              <View
                key={row.key}
                className={index === 0 ? undefined : "border-t border-border-subtle"}
              >
                <ListRowLayout label={row.account} detail={row.label} description={row.detail} />
                {row.pickable ? (
                  <ListActionRow
                    tone="accent"
                    label={picking === row.key ? PICK.hide : PICK.choose(row.watched)}
                    onPress={() => setPicking(picking === row.key ? null : row.key)}
                  />
                ) : null}
                {action === null ? null : (
                  <ListActionRow
                    tone="accent"
                    label={action.label}
                    onPress={() => void Linking.openURL(action.url)}
                  />
                )}
                {row.checkAgain === true ? <CheckAgain target={props.target} /> : null}
                {picking === row.key ? (
                  <AccountRepos
                    target={props.target}
                    account={row.account}
                    settingsUrl={row.settingsUrl}
                  />
                ) : null}
              </View>
            );
          })}
        </ListSection>
      )}
      {instant === null ? null : (
        <ListSection {...(instant.offer === true ? { footer: INSTANT.onComputer } : {})}>
          <ListRowLayout
            label={instant.title}
            detail={instant.label}
            description={instant.detail}
          />
          {instantAction === null ? null : (
            <ListActionRow
              tone="accent"
              label={instantAction.label}
              onPress={() => void Linking.openURL(instantAction.url)}
            />
          )}
        </ListSection>
      )}
      {view.uses.length === 0 ? null : (
        <ListSection title={AGENTS.usesTitle}>
          {view.uses.map((use, index) => (
            <View
              key={use.key}
              className={index === 0 ? undefined : "border-t border-border-subtle"}
            >
              <ListRowLayout label={use.command} description={use.line} />
            </View>
          ))}
        </ListSection>
      )}
    </>
  );
}

/** Asks Avalon to look at its App on GitHub now; every open screen redraws from what it sees. */
function CheckAgain(props: { readonly target: AvalonConnectionsTarget }) {
  const { environmentId, orgId } = props.target;
  const allowed = useAtomValue(avalonClient.githubAppLook.permissionAtom(environmentId));
  const reload = useAtomRefresh(avalonClient.github({ environmentId, input: { orgId } }));
  const look = useAtomCommand(avalonClient.githubAppLook, { reportFailure: false });
  const actions = createAvalonGitHubLookActions({
    orgId,
    look: (input) => look({ environmentId, input }),
    refresh: reload,
  });
  const [said, setSaid] = useState<string | null>(null);
  if (!allowed) return null;
  return (
    <>
      <ListActionRow
        tone="accent"
        label={AGENTS.checkAgain}
        onPress={() => {
          setSaid(null);
          void actions.look().then(setSaid);
        }}
      />
      {said === null ? null : <Notice message={said} />}
    </>
  );
}

/** Who agents work as, with the rest of what that means folded away. */
function AppSetUp(props: {
  readonly target: AvalonConnectionsTarget;
  readonly view: ReturnType<typeof avalonGitHubAgentsView>;
  readonly children: ReactNode;
}) {
  const m = useMessages();
  const { environmentId, orgId } = props.target;
  const { view } = props;
  const reload = useAtomRefresh(avalonClient.github({ environmentId, input: { orgId } }));
  const create = useAtomCommand(avalonClient.githubAppCreate, { reportFailure: false });
  const disconnect = useAtomCommand(avalonClient.githubAppDisconnect, { reportFailure: false });
  const [problem, setProblem] = useState<string | null>(null);
  const actions = createAvalonGitHubAppSetupActions({
    orgId,
    create: (input) => create({ environmentId, input }),
    disconnect: (input) => disconnect({ environmentId, input }),
    refresh: reload,
  });
  const forgetting = view.disconnect;
  const confirmDisconnect = (name: string) =>
    Dialog.confirm({
      title: SETUP.disconnectTitle,
      message: SETUP.disconnectDetail(name),
      confirmText: SETUP.disconnect,
      destructive: true,
      onConfirm: () =>
        void actions.disconnect().then((outcome) => {
          if (!outcome.ok) return setProblem(outcome.problem);
          const url = outcome.value.settingsUrl;
          Dialog.alert(SETUP.disconnect, SETUP.disconnected(name), [
            { text: COPY.done, style: "cancel" },
            ...(url === null
              ? []
              : [{ text: SETUP.appOnGitHub, onPress: () => void Linking.openURL(url) }]),
          ]);
        }),
    });
  return (
    <ListSection
      title={AGENTS.title}
      {...(view.canCreate ? { footer: AVALON_SET_UP_ON_COMPUTER.githubApp } : {})}
    >
      {problem === null ? null : (
        <View className="px-3 py-2">
          <ErrorBanner message={problem} />
        </View>
      )}
      <ListRowLayout
        label={view.headline}
        {...(view.setUpLine === null ? {} : { description: view.setUpLine })}
      />
      <AvalonFoldRow title={m(VIEW.moreAbout)} summary={null}>
        <Text textRole="footnote" className="px-4 pb-3 text-foreground-muted">
          {view.detail}
        </Text>
      </AvalonFoldRow>
      {props.children}
      {forgetting === null ? null : (
        <View className="border-t border-border-subtle">
          <ListActionRow
            label={SETUP.disconnect}
            tone="danger"
            onPress={() => confirmDisconnect(forgetting.name)}
          />
        </View>
      )}
    </ListSection>
  );
}

/** What Avalon watches with the login, what starts an agent there, and every repo in a row. */
function WatchedRepos(props: {
  readonly target: AvalonConnectionsTarget;
  readonly watch: AvalonGitHubWatch;
}) {
  const { target, watch } = props;
  const [open, setOpen] = useState(false);
  const guard = useAvalonGuardActions(target);
  return (
    <>
      {watch.problem === null ? null : <Notice tone="danger" message={watch.problem} />}
      {guard.notice}
      {(watch.open ?? 0) > 0 ? (
        <ProtectAll target={target} open={watch.open ?? 0} guard={guard} />
      ) : null}
      <ListSection title={WATCH.reposTitle} footer={avalonGitHubWatchLine(watch, useNowMinuteMs())}>
        <AvalonGitHubTriggers />
        <View className="border-t border-border-subtle">
          <ListActionRow
            tone="accent"
            label={open ? WATCH.hideRepos : WATCH.showRepos(watch.repos)}
            onPress={() => setOpen(!open)}
          />
        </View>
        {open ? <AvalonGitHubRepoRows target={target} /> : null}
      </ListSection>
    </>
  );
}

/** One account's watched repos, each with a switch that puts the App on it or takes it off. */
function AccountRepos(props: {
  readonly target: AvalonConnectionsTarget;
  readonly account: string;
  readonly settingsUrl: string | null;
}) {
  const m = useMessages();
  const gt = useGT();
  const { environmentId, orgId } = props.target;
  const reposAtom = avalonClient.githubRepos({ environmentId, input: { orgId } });
  const result = useAtomValue(reposAtom);
  const reload = useAtomRefresh(reposAtom);
  const reloadStatus = useAtomRefresh(avalonClient.github({ environmentId, input: { orgId } }));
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
  const searchRef = useRef<TextInputInstance | null>(null);
  const all = Option.getOrNull(AsyncResult.value(result))?.repos ?? null;
  if (all === null)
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
  const mine = avalonGitHubAccountRepos(all, props.account, "");
  const shown = avalonGitHubAccountRepos(all, props.account, query);
  const on = mine.filter((repo) => repo.agentsAs === "app").map((repo) => repo.repo);
  const off = mine.filter((repo) => repo.agentsAs !== "app").map((repo) => repo.repo);
  const run = (repos: ReadonlyArray<string>, putOn: boolean) => {
    if (busy || repos.length === 0) return;
    setBusy(true);
    setProblem(null);
    void change(props.account, repos, putOn).then((outcome) => {
      setBusy(false);
      setProblem(outcome.problem);
    });
  };
  const settingsUrl = props.settingsUrl;
  return (
    <View className="border-t border-border-subtle">
      <View className="px-4 py-3">
        <Text className="text-sm text-foreground-muted">{PICK.hint}</Text>
      </View>
      {mine.length > 8 ? (
        <View className="px-4 pb-3">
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
      ) : null}
      {off.length === 0 ? null : (
        <ListActionRow tone="accent" label={PICK.addAll} onPress={() => run(off, true)} />
      )}
      {on.length === 0 ? null : (
        <ListActionRow label={PICK.removeAll} tone="danger" onPress={() => run(on, false)} />
      )}
      {shown.length === 0 ? (
        <View className="px-4 py-3">
          <Text className="text-foreground-muted">{PICK.none}</Text>
        </View>
      ) : (
        shown.map((repo) => (
          <AvalonWorkToggleRow
            key={repo.repo}
            label={repo.repo}
            description={repo.agentsAs === "app" ? WATCH.asApp : WATCH.asYou}
            disabled={busy}
            value={repo.agentsAs === "app"}
            onValueChange={(value) => run([repo.repo], value)}
          />
        ))
      )}
      {problem === null ? null : <ErrorBanner message={problem} />}
      {problem === null || settingsUrl === null ? null : (
        <ListActionRow
          tone="accent"
          label={PICK.openOnGitHub}
          onPress={() => void Linking.openURL(settingsUrl)}
        />
      )}
    </View>
  );
}

/** "N watched repos have main branches that aren't closed to Avalon's App", and Protect all. */
function ProtectAll(props: {
  readonly target: AvalonConnectionsTarget;
  readonly open: number;
  readonly guard: ReturnType<typeof useAvalonGuardActions>;
}) {
  const { environmentId, orgId } = props.target;
  const { guard } = props;
  const m = useMessages();
  const repos =
    Option.getOrNull(
      AsyncResult.value(
        useAtomValue(avalonClient.githubRepos({ environmentId, input: { orgId } })),
      ),
    )?.repos ?? [];
  const open = repos.filter((repo) => avalonGitHubGuardAction(repo.guard) === "protect");
  return (
    <ListSection>
      <ListActionRow
        tone="accent"
        icon="exclamationmark.shield.fill"
        label={GUARD.protectAll}
        description={GUARD.open(props.open)}
        loading={guard.busy}
        disabled={open.length === 0}
        onPress={() => {
          const ask = avalonGitHubProtectAllAsk(open.length, m);
          void Dialog.confirm({
            title: ask.title,
            message: ask.detail,
            confirmText: ask.action,
            onConfirm: () =>
              guard.run(
                open.map((repo) => repo.repo),
                true,
                true,
              ),
          });
        }}
      />
    </ListSection>
  );
}

/** The Connect sheet, on a route of its own. */
export function AvalonGitHubConnectScreen({ route }: StaticScreenProps<AvalonConnectionsParams>) {
  const target = decodeConnectionsTarget(route.params);
  return target === null ? (
    <AvalonConnectionsMissing title={COPY.sheetTitle} sheet />
  ) : (
    <AvalonGitHubConnectSheet target={target} />
  );
}
