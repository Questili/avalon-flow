import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useMessages } from "gt-react";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_BILL_SENDERS as BILLS } from "@t3tools/client-runtime/avalon/avalonBillSenders";
import {
  AVALON_ALL_SECRETS,
  AVALON_CONNECTIONS_COPY as COPY,
  AVALON_CONNECTIONS_LIST as LIST,
  AVALON_MAIL_COPY as MAIL,
  createAvalonConnectionActions,
  AVALON_OWNER_CLIENT_SETUP,
  avalonAddableServices,
  avalonCompanyMail,
  avalonRuleMailboxes,
  avalonConnectionDraft,
  avalonConnectionDraftLeft,
  avalonConnectionDraftReady,
  avalonConnectionKeyCleared,
  avalonConnectionDraftTyped,
  avalonConnectionProvider,
  avalonConnectionAttentionRank,
  avalonConnectionStatus,
  avalonHeldSince,
  avalonIsMailConnection,
  avalonIsOwnerClientService,
  avalonMailNeedingSignIn,
  avalonServiceOwnerLine,
  avalonServicesToAdd,
  avalonWaitingCount,
  type AvalonConnectionDraft,
  type AvalonConnectionSecrets,
  type AvalonConnectionStatus,
} from "@t3tools/client-runtime/avalon/avalonConnections";
import { AVALON_KEY_CLEARED } from "@t3tools/client-runtime/avalon/avalonKeyAddress";
import { AVALON_GITHUB_WATCH_COPY as GITHUB_REPOS } from "@t3tools/client-runtime/avalon/avalonGitHub";
import { AVALON_MAIL_RULES as RULES } from "@t3tools/client-runtime/avalon/avalonMailRules";
import { avalonFold } from "@t3tools/client-runtime/avalon/avalonFold";
import { formatAvalonTime } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { AVALON_SETTINGS_COPY } from "@t3tools/client-runtime/avalon/avalonSettingsSpread";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonConnection,
  AvalonConnectionId,
  AvalonConnectionService,
  AvalonConnectionsView,
} from "@t3tools/contracts/avalonConnections";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useLocation } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PlusIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { Alert, AlertAction, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonConnectionBrandKind } from "@t3tools/client-runtime/avalon/avalonConnectionBrand";
import {
  AVALON_CONNECTION_SEGMENTS,
  AVALON_CONNECTION_SEGMENTS_COPY as SEGMENTS,
  avalonBrokenSegments,
  avalonConnectionDot,
  avalonConnectionSegmentAt,
  type AvalonConnectionSegment,
} from "@t3tools/client-runtime/avalon/avalonConnectionSegments";
import { AvalonConnectionIcon, AvalonConnectionMark } from "./AvalonConnectionIcon";
import { AvalonServiceCombobox } from "./AvalonServiceCombobox";
import { AvalonConnectionPage } from "./AvalonConnectionPage";
import { OwnerClientSetup, openSignInWindow, SignInWaiting } from "./AvalonConnectionSignIn";
import {
  AvalonGitHubConnect,
  AvalonGitHubPage,
  AvalonGitHubReposPage,
} from "./AvalonGitHubConnect";
import { AvalonGuideLink } from "./AvalonGuideLink";
import { AvalonMyMailbox, AvalonPeopleMailboxes } from "./AvalonMyMailbox";
import { AvalonOwnConnections, AvalonTeammatesConnections } from "./AvalonOwnConnections";
import { useAvalonFormDiscard } from "./AvalonFormDiscard";
import { AvalonVisualHosts } from "./AvalonVisualHosts";
import { avalonClient } from "./avalonClient";
import {
  avalonConnectionsSubpageAddress,
  avalonConnectionsSubpageAt,
  type AvalonConnectionsSubpage,
} from "./avalonConnectionsSubpage";
import { avalonSettingsAtIn, useAvalonSettingsSubpage } from "./avalonSettingsAddress";
import { AvalonBillSendersSection } from "./settings/AvalonBillSendersSection";
import {
  AvalonMailRulePage,
  AvalonMailRulesBlock,
  useAvalonCompanyMailRules,
} from "./settings/AvalonMailRules";
import { AvalonMailRuleNew } from "./settings/AvalonMailRuleNew";
import { AvalonOwnSubpage } from "./settings/AvalonOwnSubpage";
import {
  AvalonSettingsAnchor,
  AvalonSettingsEmpty,
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsPage,
  AvalonSettingsRow,
  AvalonSettingsSection,
  AvalonSettingsShowAll,
  AvalonSettingsStatus,
} from "./settings/AvalonSettingsLayout";
import { AvalonSettingsSubpage } from "./settings/AvalonSettingsSubpage";
import { avalonHostKeptTarget, useAvalonHost, useAvalonHostAt } from "./useAvalonHost";
import { useAvalonBillSenders } from "./useAvalonCompany";
import { useAvalonMe } from "./useAvalonMe";
import { useAvalonConnectionSecrets } from "./useAvalonConnectionSecrets";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";

type Target = { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId };
type Adding = { readonly title: string; readonly offered: ReadonlyArray<AvalonConnectionService> };

const isMailService = (service: AvalonConnectionService) =>
  service.service === "google" || service.service === "microsoft";

/**
 * Settings → Connections, one page for everyone. Whoever holds Connections picks between the
 * company's (its mail, GitHub, other services and charts), their own and their teammates'; anyone
 * else sees only their own. A row opens its own page within it.
 */
export function AvalonConnectionsSettings() {
  const m = useMessages();
  const target = avalonHostKeptTarget(useAvalonHost());
  return target === null ? (
    <AvalonSettingsPage>
      <AvalonSettingsSection>
        <AvalonSettingsEmpty>{m(COPY.noAvalon)}</AvalonSettingsEmpty>
      </AvalonSettingsSection>
    </AvalonSettingsPage>
  ) : (
    <Connections key={target.orgId} environmentId={target.environmentId} orgId={target.orgId} />
  );
}

function Connections(props: Target) {
  // The owner level, or a teammate handed `connections`, as the host gates `avalon.connections.add`.
  const manages = useAtomValue(avalonClient.connectionAdd.permissionAtom(props.environmentId));
  const ownerLevel = useAvalonOwnerLevel(props.environmentId);
  return manages || ownerLevel ? <CompanyConnections {...props} /> : <OwnConnections {...props} />;
}

/** The reader's own mailboxes, any rules on them, and their own connections. */
function MineSections(props: {
  readonly target: Target;
  readonly onOpen: (subpage: AvalonConnectionsSubpage) => void;
  /** The rules on the reader's own mailboxes, where the company's have no list of their own. */
  readonly ownRules?: ReactNode;
}) {
  const m = useMessages();
  const { target, onOpen } = props;
  const openMine = (id: AvalonConnectionId) => onOpen({ kind: "mine", id });
  return (
    <>
      <AvalonSettingsAnchor searchId="avalon-own-mail">
        <AvalonMyMailbox {...target} title={m(LIST.ownMail)} onOpen={openMine} />
      </AvalonSettingsAnchor>
      {props.ownRules}
      <AvalonSettingsAnchor searchId="avalon-own-connections">
        <AvalonOwnConnections {...target} onOpen={openMine} />
      </AvalonSettingsAnchor>
    </>
  );
}

/** The chosen segment. A search result picks the one its setting is in, then lets go of it. */
function useConnectionSegment() {
  const at = useLocation({ select: (location) => avalonSettingsAtIn(location.searchStr) });
  const [seen, setSeen] = useState("");
  const [segment, setSegment] = useState<AvalonConnectionSegment>("company");
  if (at !== seen) {
    setSeen(at);
    const found = avalonConnectionSegmentAt(at);
    if (found !== null) setSegment(found);
  }
  return [segment, setSegment] as const;
}

function SegmentPicker(props: {
  readonly segment: AvalonConnectionSegment;
  readonly broken: ReadonlySet<AvalonConnectionSegment>;
  readonly onPick: (segment: AvalonConnectionSegment) => void;
}) {
  const m = useMessages();
  return (
    <ToggleGroup
      variant="segmented"
      aria-label={m(SEGMENTS.label)}
      value={[props.segment]}
      onValueChange={([next]) => {
        const picked = AVALON_CONNECTION_SEGMENTS.find((one) => one.segment === next);
        if (picked !== undefined) props.onPick(picked.segment);
      }}
    >
      {AVALON_CONNECTION_SEGMENTS.map(({ segment, label }) => {
        const broken = props.broken.has(segment);
        return (
          <Toggle
            key={segment}
            value={segment}
            aria-label={broken ? SEGMENTS.needsAttention(m(label), m) : m(label)}
          >
            {m(label)}
            {broken ? <span aria-hidden className="size-1.5 rounded-full bg-destructive" /> : null}
          </Toggle>
        );
      })}
    </ToggleGroup>
  );
}

/** A teammate's page: only their own mailboxes, the rules on them, and their key connections. */
function OwnConnections(props: Target) {
  const m = useMessages();
  const subpage = useAvalonSettingsSubpage();
  const open = avalonConnectionsSubpageAt(subpage.open);
  const enter = (next: AvalonConnectionsSubpage) =>
    subpage.enter(avalonConnectionsSubpageAddress(next));
  const back = () => subpage.leave();
  // The other subpages are the company's; a teammate's rules are on the page itself.
  if (open?.kind === "rule")
    return (
      <AvalonSettingsSubpage title={RULES.pageTitle} backTo={m(COPY.title)} onBack={back}>
        <AvalonMailRulePage
          {...props}
          connectionId={open.id}
          ruleId={open.ruleId}
          removed={open.removed}
          onGone={back}
        />
      </AvalonSettingsSubpage>
    );
  const list = (
    <AvalonSettingsPage purpose={<AvalonGuideLink context="connections" />}>
      <MineSections
        target={props}
        onOpen={enter}
        ownRules={
          <AvalonMailRulesBlock
            {...props}
            mine
            onOpen={(ruleId, removed, connectionId) =>
              enter({ kind: "rule", id: connectionId, ruleId, removed, fromAll: false })
            }
          />
        }
      />
    </AvalonSettingsPage>
  );
  return open?.kind === "mine" ? (
    <AvalonOwnSubpage target={props} id={open.id} onBack={back} otherwise={list} />
  ) : (
    list
  );
}

function CompanyConnections(props: Target) {
  const { environmentId, orgId } = props;
  const result = useAtomValue(avalonClient.connections({ environmentId, input: { orgId } }));
  // A failed re-read keeps the last list; its time says how old it is.
  const view = Option.getOrNull(AsyncResult.value(result));
  const host = useAvalonHostAt(environmentId);
  // Stale only when the host is known and not answering: a host this page can't place says nothing.
  const answering = !(host._tag === "host" && !host.connected) && !AsyncResult.isFailure(result);
  const heldAt = avalonHeldSince(result);
  return (
    <ConnectionsBody
      {...props}
      view={view}
      failed={AsyncResult.isFailure(result)}
      staleSince={view === null || answering || heldAt === null ? null : heldAt}
    />
  );
}

/** A row's state, said only when it isn't fine: problems are badges, Paused is quiet. */
function rowStatus(status: AvalonConnectionStatus) {
  if (status.tone === "ok") return null;
  return (
    <AvalonSettingsStatus tone={status.tone === "muted" ? "quiet" : status.tone}>
      {status.label}
    </AvalonSettingsStatus>
  );
}

function ConnectionsBody(
  props: Target & {
    readonly view: AvalonConnectionsView | null;
    readonly failed: boolean;
    /** When Avalon's computer last answered, while it isn't answering now. */
    readonly staleSince: number | null;
  },
) {
  const { environmentId, orgId, view } = props;
  const stale = props.staleSince !== null;
  const reload = useAtomRefresh(avalonClient.connections({ environmentId, input: { orgId } }));
  const subpage = useAvalonSettingsSubpage();
  const open = avalonConnectionsSubpageAt(subpage.open);
  const setOpen = (next: AvalonConnectionsSubpage) =>
    subpage.enter(avalonConnectionsSubpageAddress(next));
  // The account whose sign-in starts as its page opens, from the Needs attention notice.
  const [signIn, setSignIn] = useState<string | null>(null);
  const [adding, setAdding] = useState<Adding | null>(null);
  const [allMail, setAllMail] = useState(false);
  const add = useAtomCommand(avalonClient.connectionAdd, { reportFailure: false });
  const remove = useAtomCommand(avalonClient.connectionRemove, { reportFailure: false });
  const signInStart = useAtomCommand(avalonClient.connectionSignInStart, { reportFailure: false });
  const signInFinish = useAtomCommand(avalonClient.connectionSignInFinish, {
    reportFailure: false,
  });
  const m = useMessages();
  const setSignInClient = useAtomCommand(avalonClient.connectionSetSignInClient, {
    reportFailure: false,
  });
  const actions = createAvalonConnectionActions({
    orgId,
    add: (input) => add({ environmentId, input }),
    remove: (input) => remove({ environmentId, input }),
    signInStart: (input) => signInStart({ environmentId, input }),
    signInFinish: (input) => signInFinish({ environmentId, input }),
    setSignInClient: (input) => setSignInClient({ environmentId, input }),
    refresh: reload,
    resolve: m,
  });
  const may = useAvalonConnectionSecrets(environmentId);
  const connections = view?.connections ?? [];
  const accounts = avalonCompanyMail(connections);
  // Accounts needing a sign-in sort first, so a fold never hides one.
  const mailFold = avalonFold(accounts, LIST.companyMailShown, allMail, {
    more: (count) => LIST.moreMail(count, m),
    fewer: m(LIST.fewerMail),
  });
  const stopped = avalonMailNeedingSignIn(accounts);
  const others = connections.filter((connection) => !avalonIsMailConnection(connection));
  const services = [...(view?.services ?? []), ...(view?.moreServices ?? [])];
  const mailServices = avalonAddableServices(services.filter(isMailService));
  const servicesToAdd = avalonServicesToAdd(view?.services ?? [], connections, view?.moreServices);

  const opened =
    open?.kind === "connection" || open?.kind === "rule"
      ? (connections.find((connection) => connection.connectionId === open.id) ?? null)
      : null;
  const ownerLevel = useAvalonOwnerLevel(environmentId);
  const mailWork = useMailWork(props);
  const [segment, setSegment] = useConnectionSegment();
  const me = useAvalonMe(environmentId, orgId);
  const mine = Option.getOrNull(
    AsyncResult.value(useAtomValue(avalonClient.myMailbox({ environmentId, input: { orgId } }))),
  );
  const back = () => subpage.leave();
  // A disconnected mailbox keeps its paused rules, so a rule opens without its connection too.
  if (open?.kind === "rule") {
    const mailbox = opened === null ? undefined : (opened.accountLabel ?? opened.label);
    const parent = open.fromAll ? RULES.allTitle : mailbox;
    const up = () =>
      open.fromAll
        ? subpage.leave(avalonConnectionsSubpageAddress({ kind: "mailRules" }))
        : opened === null
          ? back()
          : subpage.leave(
              avalonConnectionsSubpageAddress({ kind: "connection", id: opened.connectionId }),
            );
    return (
      <AvalonSettingsSubpage
        title={RULES.pageTitle}
        {...(parent === undefined ? {} : { within: parent })}
        backTo={parent ?? m(COPY.title)}
        onBack={up}
      >
        <AvalonMailRulePage
          environmentId={environmentId}
          orgId={orgId}
          connectionId={open.id}
          ruleId={open.ruleId}
          removed={open.removed}
          {...(mailbox === undefined ? {} : { mailbox })}
          onGone={up}
        />
      </AvalonSettingsSubpage>
    );
  }
  if (opened !== null) {
    const address = opened.accountLabel ?? opened.label;
    return (
      <AvalonSettingsSubpage title={address} backTo={m(COPY.title)} onBack={back}>
        <AvalonConnectionPage
          key={opened.connectionId}
          environmentId={environmentId}
          orgId={orgId}
          connection={opened}
          actions={actions}
          signInAddress={view?.signInAddress ?? ""}
          askSignIn={signIn === opened.connectionId}
          onSignInAsked={() => setSignIn(null)}
          onRemoved={back}
          onOpenRule={(ruleId, removed) =>
            setOpen({ kind: "rule", id: opened.connectionId, ruleId, removed, fromAll: false })
          }
        />
      </AvalonSettingsSubpage>
    );
  }
  // A subpage this person may not open, or that no longer is, shows the list instead.
  if (open?.kind === "github" && ownerLevel)
    return (
      <AvalonSettingsSubpage title={m(COPY.github)} backTo={m(COPY.title)} onBack={back}>
        <AvalonGitHubPage
          environmentId={environmentId}
          orgId={orgId}
          onOpenRepos={(account) => setOpen({ kind: "githubRepos", account })}
        />
      </AvalonSettingsSubpage>
    );
  if (open?.kind === "githubRepos" && ownerLevel)
    return (
      <AvalonSettingsSubpage
        title={open.account ?? GITHUB_REPOS.reposTitle}
        within={m(COPY.github)}
        backTo={m(COPY.github)}
        onBack={() => subpage.leave(avalonConnectionsSubpageAddress({ kind: "github" }))}
      >
        <AvalonGitHubReposPage
          key={open.account}
          environmentId={environmentId}
          orgId={orgId}
          account={open.account}
        />
      </AvalonSettingsSubpage>
    );
  const ruleMailboxes = avalonRuleMailboxes(accounts);
  if (open?.kind === "mailRules" && mailWork.rules !== null)
    return (
      <AvalonSettingsSubpage title={RULES.allTitle} backTo={m(COPY.title)} onBack={back}>
        <AvalonSettingsPage
          purpose={RULES.allDescription}
          action={
            <AvalonMailRuleNew
              environmentId={environmentId}
              orgId={orgId}
              size="sm"
              mailboxes={ruleMailboxes}
            />
          }
        >
          <AvalonMailRulesBlock
            environmentId={environmentId}
            orgId={orgId}
            mailboxes={ruleMailboxes}
            connections={connections}
            onOpen={(ruleId, removed, connectionId) =>
              setOpen({ kind: "rule", id: connectionId, ruleId, removed, fromAll: true })
            }
          />
        </AvalonSettingsPage>
      </AvalonSettingsSubpage>
    );
  if (open?.kind === "bills" && mailWork.bills !== null)
    return (
      <AvalonSettingsSubpage title={BILLS.title} backTo={m(COPY.title)} onBack={back}>
        <AvalonSettingsPage>
          <AvalonBillSendersSection environmentId={environmentId} orgId={orgId} />
        </AvalonSettingsPage>
      </AvalonSettingsSubpage>
    );

  const openRow = (connection: AvalonConnection, title: string, detail: string | undefined) => {
    return (
      <AvalonSettingsRow
        key={connection.connectionId}
        leading={
          <AvalonConnectionMark
            service={connection.preset}
            label={title}
            dot={avalonConnectionDot(connection)}
          />
        }
        title={title}
        detail={detail}
        status={rowStatus(avalonConnectionStatus(connection, m))}
        openLabel={`${m(MAIL.open)}: ${title}`}
        onOpen={() => setOpen({ kind: "connection", id: connection.connectionId })}
      />
    );
  };
  const firstStopped = stopped[0];

  const company = (
    <>
      {props.staleSince === null ? null : (
        <Alert>
          <AlertTitle>{LIST.stale(formatAvalonTime(new Date(props.staleSince)), m)}</AlertTitle>
          <AlertDescription>{m(LIST.staleDetail)}</AlertDescription>
          <AlertAction>
            <Button size="sm" variant="outline" onClick={reload}>
              {m(AVALON_RETRY)}
            </Button>
          </AlertAction>
        </Alert>
      )}
      {firstStopped === undefined ? null : (
        <section aria-label={m(LIST.attention)}>
          <Alert variant="error">
            <AlertTitle>
              {stopped.length === 1
                ? LIST.stopped(firstStopped.accountLabel ?? firstStopped.label, m)
                : LIST.stoppedSeveral(stopped.length, m)}
            </AlertTitle>
            <AlertDescription>
              {stopped.length === 1 ? m(LIST.stoppedDetail) : m(LIST.stoppedSeveralDetail)}
            </AlertDescription>
            {stopped.length === 1 ? (
              <AlertAction>
                <Button
                  size="sm"
                  disabled={stale}
                  onClick={() => {
                    setSignIn(firstStopped.connectionId);
                    setOpen({ kind: "connection", id: firstStopped.connectionId });
                  }}
                >
                  {m(COPY.signInAgain)}
                </Button>
              </AlertAction>
            ) : null}
          </Alert>
        </section>
      )}
      <AvalonSettingsSection
        title={m(LIST.companyMail)}
        description={accounts.length === 0 ? undefined : m(LIST.companyMailDetail)}
        searchId="avalon-company-mail"
        action={
          mailServices.length === 0 ? undefined : (
            <Menu>
              <MenuTrigger render={<Button size="xs" variant="outline" disabled={stale} />}>
                <PlusIcon />
                {m(LIST.addCompanyMail)}
              </MenuTrigger>
              <MenuPopup align="end">
                {mailServices.map((service) => {
                  const brand = avalonConnectionBrandKind(service.service);
                  const ownerLine = avalonServiceOwnerLine(service, may);
                  const note = service.available ? ownerLine : COPY.soon;
                  return (
                    <MenuItem
                      key={service.service}
                      disabled={note !== null}
                      onClick={() =>
                        setAdding({
                          title: MAIL.addTitle(service.label, m),
                          offered: [service],
                        })
                      }
                    >
                      {brand === null ? null : <AvalonConnectionIcon service={brand} />}
                      <span>{note === null ? service.label : `${service.label} · ${m(note)}`}</span>
                    </MenuItem>
                  );
                })}
              </MenuPopup>
            </Menu>
          )
        }
      >
        {view === null ? (
          props.failed ? (
            <AvalonSettingsLoadFailed onRetry={reload}>
              {m(MAIL.loadFailed)}
            </AvalonSettingsLoadFailed>
          ) : (
            <AvalonSettingsLoading rows={3} />
          )
        ) : accounts.length === 0 ? (
          <AvalonSettingsEmpty>{m(MAIL.empty)}</AvalonSettingsEmpty>
        ) : (
          mailFold.rows.map((account) => {
            const address = account.accountLabel ?? account.label;
            const label =
              account.label === address || account.label === avalonConnectionProvider(account)
                ? null
                : account.label;
            return (
              <AvalonSettingsRow
                key={account.connectionId}
                leading={
                  <AvalonConnectionMark
                    service={account.preset}
                    label={address}
                    dot={avalonConnectionDot(account)}
                  />
                }
                title={address}
                detail={[label, avalonConnectionProvider(account)]
                  .filter((part) => part !== null)
                  .join(" · ")}
                status={rowStatus(avalonConnectionStatus(account, m))}
                openLabel={`${m(MAIL.open)}: ${address}`}
                onOpen={() => setOpen({ kind: "connection", id: account.connectionId })}
              />
            );
          })
        )}
        {view === null || mailFold.toggle === null ? null : (
          <AvalonSettingsShowAll label={mailFold.toggle} onShow={() => setAllMail(!allMail)} />
        )}
      </AvalonSettingsSection>
      <MailWorkSection {...mailWork} onOpen={(kind) => setOpen({ kind })} />
      <AvalonGitHubConnect
        environmentId={environmentId}
        orgId={orgId}
        onOpen={() => setOpen({ kind: "github" })}
      />
      {view === null ? null : (
        <AvalonSettingsSection
          title={m(MAIL.otherServices)}
          searchId="avalon-other-services"
          action={
            servicesToAdd.length === 0 ? undefined : (
              <Button
                size="xs"
                variant="outline"
                disabled={stale}
                onClick={() =>
                  setAdding({ title: m(MAIL.addServiceTitle), offered: servicesToAdd })
                }
              >
                <PlusIcon />
                {m(MAIL.addService)}
              </Button>
            )
          }
        >
          {others.length === 0 ? (
            <AvalonSettingsEmpty>{m(MAIL.otherServicesEmpty)}</AvalonSettingsEmpty>
          ) : (
            others
              .toSorted(
                (a, b) =>
                  avalonConnectionAttentionRank(a) - avalonConnectionAttentionRank(b) ||
                  a.label.localeCompare(b.label),
              )
              .map((connection) =>
                openRow(connection, connection.label, avalonConnectionProvider(connection)),
              )
          )}
        </AvalonSettingsSection>
      )}
    </>
  );
  const mailboxes = view?.mailboxes ?? [];
  const theirs = view?.theirs ?? [];
  const teamEmpty = ![...mailboxes, ...theirs].some((one) => one.personId !== me);
  const list = (
    <AvalonSettingsPage
      purpose={<AvalonGuideLink context="connections" />}
      top={
        <SegmentPicker
          segment={segment}
          broken={avalonBrokenSegments(view, mine, me)}
          onPick={setSegment}
        />
      }
    >
      {segment === "company" ? (
        <>
          {company}
          <AvalonVisualHosts environmentId={environmentId} orgId={orgId} />
        </>
      ) : segment === "mine" ? (
        <MineSections target={{ environmentId, orgId }} onOpen={setOpen} />
      ) : view === null ? (
        <AvalonSettingsSection>
          {props.failed ? (
            <AvalonSettingsLoadFailed onRetry={reload}>
              {m(COPY.loadFailed)}
            </AvalonSettingsLoadFailed>
          ) : (
            <AvalonSettingsLoading rows={3} />
          )}
        </AvalonSettingsSection>
      ) : teamEmpty ? (
        <AvalonSettingsSection>
          <AvalonSettingsEmpty>{m(SEGMENTS.teamEmpty)}</AvalonSettingsEmpty>
        </AvalonSettingsSection>
      ) : (
        <>
          <AvalonPeopleMailboxes
            environmentId={environmentId}
            orgId={orgId}
            mailboxes={mailboxes}
          />
          <AvalonTeammatesConnections
            environmentId={environmentId}
            orgId={orgId}
            connections={theirs}
          />
        </>
      )}
      {adding !== null && view !== null ? (
        <AddDialog
          title={adding.title}
          offered={adding.offered}
          services={services}
          signInAddress={view.signInAddress}
          actions={actions}
          may={may}
          onClose={() => setAdding(null)}
          onAdded={(id) => {
            setAdding(null);
            setOpen({ kind: "connection", id });
          }}
        />
      ) : null}
    </AvalonSettingsPage>
  );
  return open?.kind === "mine" ? (
    <AvalonOwnSubpage
      target={{ environmentId, orgId }}
      id={open.id}
      onBack={() => {
        setSegment("mine");
        back();
      }}
      otherwise={list}
    />
  ) : (
    list
  );
}

/** Mail rules and billing senders for whoever each shows to: null where its own list draws nothing. */
function useMailWork({ environmentId, orgId }: Target) {
  const billPermission = useAtomValue(
    avalonClient.billSendersList.permissionStateAtom(environmentId),
  );
  const rules = useAvalonCompanyMailRules({ environmentId, orgId });
  const bills = useAvalonBillSenders({ environmentId, orgId }, billPermission === "granted").state;
  return { rules, bills: billPermission === "refused" || bills._tag === "refused" ? null : bills };
}

/**
 * Mail rules and billing senders, one row each with what it means and how
 * many wait for an answer. Each opens its list.
 */
function MailWorkSection({
  rules,
  bills,
  onOpen,
}: ReturnType<typeof useMailWork> & {
  readonly onOpen: (kind: "mailRules" | "bills") => void;
}) {
  const m = useMessages();
  const rows = [
    ...(rules === null
      ? []
      : [
          {
            kind: "mailRules" as const,
            title: RULES.allTitle,
            detail: m(LIST.mailRulesDetail),
            waiting: avalonWaitingCount(
              rules._tag === "ready" ? rules.rules : rules._tag === "empty" ? [] : null,
              (rule) => rule.state === "proposed",
            ),
          },
        ]),
    ...(bills === null
      ? []
      : [
          {
            kind: "bills" as const,
            title: BILLS.title,
            detail: m(LIST.billsDetail),
            waiting: avalonWaitingCount(
              bills._tag === "ready" ? bills.value.rows : null,
              (row) => row.state === "waiting",
            ),
          },
        ]),
  ];
  if (rows.length === 0) return null;
  return (
    <AvalonSettingsSection title={m(LIST.mailWork)}>
      {rows.map((row) => (
        <AvalonSettingsRow
          key={row.kind}
          title={row.title}
          detail={row.detail}
          status={
            row.waiting === null || row.waiting === 0 ? null : (
              <AvalonSettingsStatus tone="attention">
                {LIST.waiting(row.waiting, m)}
              </AvalonSettingsStatus>
            )
          }
          openLabel={`${m(MAIL.open)}: ${row.title}`}
          onOpen={() => onOpen(row.kind)}
        />
      ))}
    </AvalonSettingsSection>
  );
}

type Waiting = {
  readonly host: string;
  readonly url: string;
  readonly signInId: string;
  readonly popup: Window | null;
};

/** Adds a company connection, or with `own` one of the viewer's own (`mineAdd`). */
export function AddDialog(props: {
  readonly title: string;
  /** The services offered: one (Google) skips the choice; the full list for Other services. */
  readonly offered: ReadonlyArray<AvalonConnectionService>;
  readonly services: ReadonlyArray<AvalonConnectionService>;
  readonly signInAddress: string;
  readonly actions: ReturnType<typeof createAvalonConnectionActions> | null;
  /** What the viewer may give a company connection. Everyone gives their own its key. */
  readonly may?: AvalonConnectionSecrets;
  /** One's own connection: `add` answers with the problem, if any. */
  readonly own?: {
    readonly add: (draft: AvalonConnectionDraft) => Promise<string | null>;
  };
  readonly onClose: () => void;
  readonly onAdded: (id: AvalonConnectionId) => void;
}) {
  const m = useMessages();
  const may = props.may ?? AVALON_ALL_SECRETS;
  const services = avalonAddableServices(props.offered);
  const first = services.find((entry) => entry.available)?.service ?? "custom";
  const [draft, setDraft] = useState<AvalonConnectionDraft>(() => avalonConnectionDraft(first));
  // With a list to pick from, nothing is picked for the person.
  const [chosen, setChosen] = useState(services.length === 1);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The host inside the owner's own network the host asked about, until Allow or Cancel.
  const [inside, setInside] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [changingClient, setChangingClient] = useState(false);
  const [ownClient, setOwnClient] = useState(false);
  const discard = useAvalonFormDiscard(avalonConnectionDraftTyped(draft), props.onClose);
  const ids = {
    clientId: useId(),
    clientSecret: useId(),
    service: useId(),
    name: useId(),
    url: useId(),
    key: useId(),
    header: useId(),
    org: useId(),
    secretUrl: useId(),
  };
  const service = chosen ? services.find((entry) => entry.service === draft.service) : undefined;
  const custom = draft.service === "custom";
  const signIn = service?.connect === "sign_in";
  const ownerClient =
    service !== undefined && avalonIsOwnerClientService(service.service) ? service.service : null;
  const setup = signIn && !ownClient && (service?.needsSetup === true || changingClient);
  const accountClient =
    signIn && ownerClient !== null ? AVALON_OWNER_CLIENT_SETUP[ownerClient].accountClient : null;

  const gone = avalonConnectionKeyCleared(draft, may);
  const said = problem ?? (gone === null ? null : m(gone));

  const submit = async (allowInside?: string) => {
    if (busy || setup) return;
    setInside(null);
    const ready = avalonConnectionDraftReady(draft, may);
    setDraft(ready.draft);
    if (ready.stopped) return setProblem(m(AVALON_KEY_CLEARED));
    if (props.own !== undefined) {
      setBusy(true);
      setProblem(null);
      const failed = await props.own.add(ready.draft);
      setBusy(false);
      if (failed === null) props.onClose();
      else setProblem(failed);
      return;
    }
    if (props.actions === null) return;
    const actions = props.actions;
    setBusy(true);
    setProblem(null);
    if (signIn) {
      const popup = openSignInWindow();
      const started = await actions.signInNew(ready.draft, props.services, "web");
      setBusy(false);
      if (!started.ok) {
        popup?.close();
        return setProblem(started.problem);
      }
      if (popup !== null) popup.location.href = started.value.authorizationUrl;
      setWaiting({
        host: started.value.host,
        url: started.value.authorizationUrl,
        signInId: started.value.signInId,
        popup,
      });
      return;
    }
    const outcome = await actions.add(ready.draft, props.services, allowInside, may);
    setBusy(false);
    if (outcome.ok) props.onAdded(outcome.value);
    else if ("insideHost" in outcome) setInside(outcome.insideHost);
    else setProblem(outcome.problem);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) discard.close();
      }}
    >
      <DialogPopup className="max-w-lg">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{props.title}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                {services.length === 1 ? null : (
                  <>
                    <Label htmlFor={ids.service}>{m(COPY.serviceLabel)}</Label>
                    <AvalonServiceCombobox
                      id={ids.service}
                      services={services}
                      value={service ?? null}
                      disabled={busy}
                      may={may}
                      onPick={(picked) => {
                        setWaiting(null);
                        if (picked.service === service?.service) return;
                        setChosen(true);
                        setProblem(null);
                        setChangingClient(false);
                        setOwnClient(false);
                        setInside(null);
                        setDraft(avalonConnectionDraft(picked.service));
                      }}
                    />
                  </>
                )}
                {service?.setup == null ? null : (
                  <p className="text-xs text-muted-foreground">{service.setup}</p>
                )}
                {signIn && !setup && waiting === null && service !== undefined ? (
                  <p className="text-xs text-muted-foreground">
                    {COPY.signInOpens(
                      ownerClient === null
                        ? service.label
                        : AVALON_OWNER_CLIENT_SETUP[ownerClient].host,
                      m,
                    )}
                  </p>
                ) : null}
              </div>
              {!chosen ? null : custom ? (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={ids.url}>{m(COPY.urlLabel)}</Label>
                  <Input
                    id={ids.url}
                    value={draft.url}
                    placeholder={m(COPY.urlPlaceholder)}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    onChange={(event) => {
                      setInside(null);
                      setDraft({ ...draft, url: event.target.value });
                    }}
                    onBlur={() => {
                      setDraft(avalonConnectionDraftLeft);
                      if (avalonConnectionKeyCleared(avalonConnectionDraftLeft(draft)))
                        setProblem(null);
                    }}
                  />
                </div>
              ) : null}
              {/* A named service's name only repeated it; a server of your own needs one. */}
              {chosen && custom ? (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={ids.name}>{m(COPY.nameLabel)}</Label>
                  <Input
                    id={ids.name}
                    value={draft.label}
                    placeholder={m(COPY.namePlaceholder)}
                    autoComplete="off"
                    onChange={(event) => setDraft({ ...draft, label: event.target.value })}
                  />
                </div>
              ) : null}
              {!chosen || signIn ? null : !may.key ? (
                <p className="text-xs text-muted-foreground">
                  {m(custom ? COPY.ownerAddsServerKey : COPY.ownerAdds)}
                </p>
              ) : (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={ids.key}>{m(COPY.keyLabel)}</Label>
                  <Input
                    id={ids.key}
                    type="password"
                    value={draft.key}
                    placeholder={m(COPY.keyPlaceholder)}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => setDraft({ ...draft, key: event.target.value })}
                  />
                  <p className="text-xs text-muted-foreground">
                    {custom ? `${m(COPY.keyOptional)} ${m(COPY.keyHint)}` : m(COPY.keyHint)}
                  </p>
                </div>
              )}
              {chosen && custom && may.key ? (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={ids.header}>{m(COPY.headerLabel)}</Label>
                  <Input
                    id={ids.header}
                    value={draft.header}
                    placeholder={m(COPY.headerPlaceholder)}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    onChange={(event) => setDraft({ ...draft, header: event.target.value })}
                  />
                  <p className="text-xs text-muted-foreground">{m(COPY.headerHint)}</p>
                </div>
              ) : null}
              {service?.fields.includes("org") === true ? (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={ids.org}>{m(COPY.orgLabel)}</Label>
                  <Input
                    id={ids.org}
                    value={draft.org}
                    placeholder={m(COPY.orgPlaceholder)}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    onChange={(event) => setDraft({ ...draft, org: event.target.value })}
                  />
                </div>
              ) : null}
              {service?.fields.includes("secretUrl") === true ? (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={ids.secretUrl}>{m(COPY.secretUrlLabel)}</Label>
                  <Input
                    id={ids.secretUrl}
                    type="password"
                    value={draft.secretUrl}
                    placeholder={m(COPY.secretUrlPlaceholder)}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => setDraft({ ...draft, secretUrl: event.target.value })}
                  />
                  <p className="text-xs text-muted-foreground">{m(COPY.secretUrlHint)}</p>
                </div>
              ) : null}
              {setup && ownerClient !== null ? (
                <OwnerClientSetup
                  key={ownerClient}
                  service={ownerClient}
                  signInAddress={props.signInAddress}
                  disabled={busy}
                  onSave={async (clientId, clientSecret) => {
                    if (props.actions === null) return null;
                    const saved = await props.actions.setOwnerClient(
                      ownerClient,
                      clientId,
                      clientSecret,
                    );
                    if (!saved.ok) return saved.problem;
                    setChangingClient(false);
                    return null;
                  }}
                />
              ) : signIn && ownerClient !== null && !ownClient ? (
                <div className="flex flex-wrap gap-1">
                  {may.signInApp ? (
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      onClick={() => setChangingClient(true)}
                    >
                      {m(AVALON_OWNER_CLIENT_SETUP[ownerClient].changeClient)}
                    </Button>
                  ) : null}
                  {accountClient === null ? null : (
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      onClick={() => setOwnClient(true)}
                    >
                      {m(accountClient.label)}
                    </Button>
                  )}
                </div>
              ) : null}
              {accountClient !== null && ownerClient !== null && ownClient ? (
                <fieldset className="flex flex-col gap-3 rounded-md border border-border p-3">
                  <legend className="px-1 text-xs font-medium text-foreground">
                    {m(accountClient.label)}
                  </legend>
                  <p className="text-xs text-muted-foreground">{m(accountClient.detail)}</p>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={ids.clientId}>
                      {m(AVALON_OWNER_CLIENT_SETUP[ownerClient].clientIdLabel)}
                    </Label>
                    <Input
                      id={ids.clientId}
                      value={draft.clientId}
                      placeholder={m(AVALON_OWNER_CLIENT_SETUP[ownerClient].clientIdPlaceholder)}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(event) => setDraft({ ...draft, clientId: event.target.value })}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={ids.clientSecret}>
                      {m(AVALON_OWNER_CLIENT_SETUP[ownerClient].secretLabel)}
                    </Label>
                    <Input
                      id={ids.clientSecret}
                      type="password"
                      value={draft.clientSecret}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(event) => setDraft({ ...draft, clientSecret: event.target.value })}
                    />
                  </div>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    className="self-start"
                    onClick={() => {
                      setOwnClient(false);
                      setDraft({ ...draft, clientId: "", clientSecret: "" });
                    }}
                  >
                    {m(COPY.usualClient)}
                  </Button>
                </fieldset>
              ) : null}
              {waiting === null ? null : (
                <SignInWaiting
                  host={waiting.host}
                  authorizationUrl={waiting.url}
                  signInAddress={props.signInAddress}
                  signInId={waiting.signInId}
                  popup={waiting.popup}
                  onFinish={async (response) => {
                    if (props.actions === null) return null;
                    const done = await props.actions.signInFinish(response);
                    if (!done.ok) return done.problem;
                    props.onAdded(done.value);
                    return null;
                  }}
                />
              )}
              {inside === null ? null : (
                <Alert variant="warning">
                  <AlertDescription>{COPY.insideAsk(inside, m)}</AlertDescription>
                  <AlertAction>
                    <Button type="button" size="xs" variant="ghost" onClick={() => setInside(null)}>
                      {AVALON_SETTINGS_COPY.cancel}
                    </Button>
                    <Button type="button" size="xs" onClick={() => void submit(inside)}>
                      {m(COPY.insideAllow)}
                    </Button>
                  </AlertAction>
                </Alert>
              )}
              {said === null ? null : (
                <Alert variant="error">
                  <AlertDescription>{said}</AlertDescription>
                </Alert>
              )}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={discard.close}>
              {AVALON_SETTINGS_COPY.cancel}
            </Button>
            {setup || waiting !== null ? null : (
              <Button
                type="submit"
                disabled={busy || !chosen || (!signIn && !custom && draft.key.trim() === "")}
                aria-busy={busy}
              >
                {busy ? m(COPY.connecting) : signIn ? m(COPY.signIn) : m(COPY.connect)}
              </Button>
            )}
          </DialogFooter>
        </form>
        {discard.ask}
      </DialogPopup>
    </Dialog>
  );
}
