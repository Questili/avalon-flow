import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useGT, useMessages } from "gt-react";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_BANK_SENDERS as BANK } from "@t3tools/client-runtime/avalon/avalonBankSenders";
import { AVALON_BILL_SENDERS as BILLS } from "@t3tools/client-runtime/avalon/avalonBillSenders";
import {
  AVALON_CONNECTIONS_COPY as COPY,
  AVALON_CONNECTIONS_LIST as LIST,
  AVALON_MAIL_COPY as MAIL,
  createAvalonConnectionActions,
  AVALON_OWNER_CLIENT_SETUP,
  avalonAddableServices,
  avalonCompanyMail,
  avalonRuleMailboxes,
  avalonConnectionDraft,
  avalonConnectionDraftTyped,
  avalonConnectionProvider,
  avalonConnectionAttentionRank,
  avalonConnectionStatus,
  avalonHeldSince,
  avalonIsMailConnection,
  avalonIsOwnerClientService,
  avalonMailNeedingSignIn,
  avalonServiceNote,
  avalonServicesToAdd,
  avalonWaitingCount,
  type AvalonConnectionDraft,
  type AvalonConnectionStatus,
} from "@t3tools/client-runtime/avalon/avalonConnections";
import {
  AVALON_MAIL_RULES as RULES,
  AVALON_MAIL_RULES_IDLE,
  avalonMailRulesRead,
} from "@t3tools/client-runtime/avalon/avalonMailRules";
import { avalonFold } from "@t3tools/client-runtime/avalon/avalonFold";
import { formatAvalonTime } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { AVALON_SETTINGS_COPY } from "@t3tools/client-runtime/avalon/avalonSettingsSpread";
import type {
  EnvironmentId,
  AvalonConnection,
  AvalonConnectionId,
  AvalonConnectionService,
  AvalonConnectionsView,
  AvalonOrgId,
} from "@t3tools/contracts";
import { useLocation } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { PlusIcon } from "lucide-react";
import { useId, useState } from "react";

import { useSearchableSetting } from "../components/settings/settingsSearch";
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
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonConnectionBrandKind } from "@t3tools/client-runtime/avalon/avalonConnectionBrand";
import { AvalonConnectionIcon } from "./AvalonConnectionIcon";
import { AvalonConnectionPage } from "./AvalonConnectionPage";
import { OwnerClientSetup, openSignInWindow, SignInWaiting } from "./AvalonConnectionSignIn";
import { AvalonGitHubConnect, AvalonGitHubPage } from "./AvalonGitHubConnect";
import { AvalonGuideLink } from "./AvalonGuideLink";
import { AvalonMyMailbox, AvalonPeopleMailboxes } from "./AvalonMyMailbox";
import { AvalonOwnConnections, AvalonTeammatesConnections } from "./AvalonOwnConnections";
import { avalonNewLeadTarget } from "./AvalonNewLeadButton";
import { useAvalonFormDiscard } from "./AvalonFormDiscard";
import { AvalonVisualHosts } from "./AvalonVisualHosts";
import { avalonClient } from "./avalonClient";
import { avalonSettingsAtIn, avalonSettingsFindIn } from "./avalonSettingsAddress";
import { AvalonBankSendersSection } from "./settings/AvalonBankSendersSection";
import { AvalonBillSendersSection } from "./settings/AvalonBillSendersSection";
import {
  AvalonStatementPasswordsSection,
  useAvalonStatementPasswords,
} from "./settings/AvalonStatementPasswordsSection";
import { AvalonMailRulePage, AvalonMailRulesBlock } from "./settings/AvalonMailRules";
import { AvalonMailRuleNew } from "./settings/AvalonMailRuleNew";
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
import { AvalonSettingsSubpage } from "./settings/AvalonSettingsSubpage";
import { useAvalonHost, useAvalonHostAt } from "./useAvalonHost";
import { useAvalonBankSenders, useAvalonBillSenders } from "./useAvalonMoney";

type Target = { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId };
/** The drill-in that replaces the list: one connection's page, or GitHub's. */
type Open =
  | {
      readonly kind: "connection";
      readonly id: string;
      /** Opened from the Needs attention notice: its sign-in confirmation opens with the page. */
      readonly signIn?: boolean;
    }
  | { readonly kind: "github" }
  | { readonly kind: "mailRules" }
  | { readonly kind: "bank" }
  | { readonly kind: "bills" }
  | { readonly kind: "statements" }
  | {
      readonly kind: "rule";
      readonly id: string;
      readonly ruleId: string;
      /** Opened from the mailbox's Removed group. */
      readonly removed: boolean;
      /** Opened from every mailbox's rules, so Back returns there. */
      readonly fromAll: boolean;
    }
  /** Back on the list, so a search that landed on one mailbox's rules doesn't open it again. */
  | { readonly kind: "list" };
type Adding = { readonly title: string; readonly offered: ReadonlyArray<AvalonConnectionService> };
type ConnectionsTab = "company" | "personal";

const isMailService = (service: AvalonConnectionService) =>
  service.service === "google" || service.service === "microsoft";

/** Settings → Connections: mail and calendar, GitHub, social, pictures, other services, then charts. */
export function AvalonConnectionsSettings() {
  const m = useMessages();
  const target = avalonNewLeadTarget(useAvalonHost());
  return target === null ? (
    <AvalonSettingsPage>
      <AvalonSettingsSection>
        <AvalonSettingsEmpty>{m(COPY.noAvalon)}</AvalonSettingsEmpty>
      </AvalonSettingsSection>
    </AvalonSettingsPage>
  ) : (
    <Connections environmentId={target.environmentId} orgId={target.orgId} />
  );
}

function Connections(props: Target) {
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
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const { environmentId, orgId, view } = props;
  const stale = props.staleSince !== null;
  const reload = useAtomRefresh(avalonClient.connections({ environmentId, input: { orgId } }));
  // A link into Settings can name the connection to open at, as a done suggestion does.
  const named = useLocation({ select: (location) => avalonSettingsFindIn(location.searchStr) });
  // A settings search for mail rules or a sender list opens that list. As the address said on
  // arrival: the landing takes `at` away at the first scroll or click.
  const searched = useLocation({ select: (location) => avalonSettingsAtIn(location.searchStr) });
  const [open, setOpen] = useState<Open | null>(() =>
    named !== ""
      ? { kind: "connection", id: named }
      : searched === "avalon-mail-rules"
        ? { kind: "mailRules" }
        : searched === "avalon-bank-senders"
          ? { kind: "bank" }
          : searched === "avalon-bill-senders"
            ? { kind: "bills" }
            : null,
  );
  const isCompanySearch =
    searched === "avalon-mail-rules" ||
    searched === "avalon-bank-senders" ||
    searched === "avalon-bill-senders" ||
    searched === "avalon-connections";
  const [tab, setTab] = useState<ConnectionsTab>("company");
  const activeTab: ConnectionsTab = isCompanySearch ? "company" : tab;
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
  const connections = view?.connections ?? [];
  const accounts = avalonCompanyMail(connections);
  // Accounts needing a sign-in sort first, so a fold never hides one.
  const mailFold = avalonFold(accounts, LIST.companyMailShown, allMail, {
    more: (count) => LIST.moreMail(count, m),
    fewer: m(LIST.fewerMail),
  });
  const stopped = avalonMailNeedingSignIn(accounts);
  const others = connections.filter((connection) => !avalonIsMailConnection(connection));
  const services = view?.services ?? [];
  const mailServices = avalonAddableServices(services.filter(isMailService));
  const servicesToAdd = avalonServicesToAdd(services, connections);

  const opened =
    open?.kind === "connection" || open?.kind === "rule"
      ? (connections.find((connection) => connection.connectionId === open.id) ?? null)
      : null;
  const back = () => setOpen({ kind: "list" });
  if (opened !== null && open?.kind === "rule") {
    const address = opened.accountLabel ?? opened.label;
    return (
      <AvalonSettingsSubpage
        title={RULES.pageTitle}
        backTo={open.fromAll ? RULES.allTitle : address}
        onBack={() =>
          setOpen(
            open.fromAll ? { kind: "mailRules" } : { kind: "connection", id: opened.connectionId },
          )
        }
      >
        <AvalonMailRulePage
          environmentId={environmentId}
          orgId={orgId}
          connectionId={opened.connectionId}
          ruleId={open.ruleId}
          removed={open.removed}
          mailbox={address}
          onGone={() =>
            setOpen(
              open.fromAll
                ? { kind: "mailRules" }
                : { kind: "connection", id: opened.connectionId },
            )
          }
        />
      </AvalonSettingsSubpage>
    );
  }
  if (opened !== null) {
    const address = opened.accountLabel ?? opened.label;
    return (
      <AvalonSettingsSubpage title={address} backTo={m(COPY.title)} onBack={back}>
        <AvalonConnectionPage
          environmentId={environmentId}
          orgId={orgId}
          connection={opened}
          actions={actions}
          signInAddress={view?.signInAddress ?? ""}
          askSignIn={open?.kind === "connection" && open.signIn === true}
          onRemoved={back}
          onOpenRule={(ruleId, removed) =>
            setOpen({ kind: "rule", id: opened.connectionId, ruleId, removed, fromAll: false })
          }
        />
      </AvalonSettingsSubpage>
    );
  }
  if (open?.kind === "github")
    return (
      <AvalonSettingsSubpage title={m(COPY.github)} backTo={m(COPY.title)} onBack={back}>
        <AvalonGitHubPage environmentId={environmentId} orgId={orgId} />
      </AvalonSettingsSubpage>
    );
  const ruleMailboxes = avalonRuleMailboxes(accounts);
  if (open?.kind === "mailRules")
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
  if (open?.kind === "bank")
    return (
      <AvalonSettingsSubpage title={BANK.title} backTo={m(COPY.title)} onBack={back}>
        <AvalonSettingsPage>
          <AvalonBankSendersSection environmentId={environmentId} orgId={orgId} />
        </AvalonSettingsPage>
      </AvalonSettingsSubpage>
    );
  if (open?.kind === "statements")
    return (
      <AvalonSettingsSubpage title={gt`Statement passwords`} backTo={m(COPY.title)} onBack={back}>
        <AvalonSettingsPage>
          <AvalonStatementPasswordsSection environmentId={environmentId} orgId={orgId} />
        </AvalonSettingsPage>
      </AvalonSettingsSubpage>
    );
  if (open?.kind === "bills")
    return (
      <AvalonSettingsSubpage title={BILLS.title} backTo={m(COPY.title)} onBack={back}>
        <AvalonSettingsPage>
          <AvalonBillSendersSection environmentId={environmentId} orgId={orgId} />
        </AvalonSettingsPage>
      </AvalonSettingsSubpage>
    );

  const openRow = (connection: AvalonConnection, title: string, detail: string | undefined) => {
    const brand = avalonConnectionBrandKind(connection.preset);
    return (
      <AvalonSettingsRow
        key={connection.connectionId}
        leading={brand === null ? undefined : <AvalonConnectionIcon service={brand} />}
        title={title}
        detail={detail}
        status={rowStatus(avalonConnectionStatus(connection, m))}
        openLabel={`${m(MAIL.open)}: ${title}`}
        onOpen={() => setOpen({ kind: "connection", id: connection.connectionId })}
      />
    );
  };
  const firstStopped = stopped[0];

  return (
    <>
      <div className="sticky top-0 z-10 shrink-0 bg-background">
        <div className="mx-auto w-full max-w-3xl overflow-x-auto px-4 pt-4 pb-2 sm:px-6">
          <ToggleGroup
            aria-label={m(COPY.title)}
            value={[activeTab]}
            onValueChange={(value) => {
              const next = value[0];
              if (next === "company" || next === "personal") setTab(next);
            }}
          >
            <Toggle value="company">{gt`Company`}</Toggle>
            <Toggle value="personal">{gt`Personal`}</Toggle>
          </ToggleGroup>
        </div>
      </div>
      <AvalonSettingsPage
        purpose={
          <>
            {m(COPY.purpose)} <AvalonGuideLink context="connections" />
          </>
        }
      >
        {activeTab === "company" ? (
          <>
            {props.staleSince === null ? null : (
              <Alert>
                <AlertTitle>
                  {LIST.stale(formatAvalonTime(new Date(props.staleSince)), m)}
                </AlertTitle>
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
                        onClick={() =>
                          setOpen({
                            kind: "connection",
                            id: firstStopped.connectionId,
                            signIn: true,
                          })
                        }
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
              searchId={searchableSetting("avalon-connections").id}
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
                        return (
                          <MenuItem
                            key={service.service}
                            disabled={!service.available}
                            onClick={() =>
                              setAdding({
                                title: MAIL.addTitle(service.label, m),
                                offered: [service],
                              })
                            }
                          >
                            {brand === null ? null : <AvalonConnectionIcon service={brand} />}
                            <span>
                              {service.available
                                ? service.label
                                : `${service.label} · ${m(COPY.soon)}`}
                            </span>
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
                  const brand = avalonConnectionBrandKind(account.preset);
                  return (
                    <AvalonSettingsRow
                      key={account.connectionId}
                      leading={
                        brand === null ? undefined : <AvalonConnectionIcon service={brand} />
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
                <AvalonSettingsShowAll
                  label={mailFold.toggle}
                  onShow={() => setAllMail(!allMail)}
                />
              )}
            </AvalonSettingsSection>
            <MailWorkSection
              environmentId={environmentId}
              orgId={orgId}
              onOpen={(kind) => setOpen({ kind })}
            />
            <AvalonGitHubConnect
              environmentId={environmentId}
              orgId={orgId}
              onOpen={() => setOpen({ kind: "github" })}
            />
            {view === null ? null : (
              <AvalonSettingsSection
                title={m(MAIL.otherServices)}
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
            <AvalonVisualHosts environmentId={environmentId} orgId={orgId} />
            <AvalonPeopleMailboxes
              environmentId={environmentId}
              orgId={orgId}
              mailboxes={view?.mailboxes ?? []}
            />
            <AvalonTeammatesConnections
              environmentId={environmentId}
              orgId={orgId}
              connections={view?.theirs ?? []}
            />
          </>
        ) : (
          <>
            <AvalonMyMailbox environmentId={environmentId} orgId={orgId} title={m(LIST.ownMail)} />
            <AvalonOwnConnections environmentId={environmentId} orgId={orgId} />
          </>
        )}
        {adding !== null && view !== null ? (
          <AddDialog
            title={adding.title}
            offered={adding.offered}
            services={view.services}
            signInAddress={view.signInAddress}
            actions={actions}
            onClose={() => setAdding(null)}
            onAdded={(id) => {
              setAdding(null);
              setOpen({ kind: "connection", id });
            }}
          />
        ) : null}
      </AvalonSettingsPage>
    </>
  );
}

/**
 * Mail rules, bank alert addresses and billing senders, one row each with what it means and how
 * many wait for an answer. Each shows to whoever its own list shows to, and opens that list.
 */
function MailWorkSection(
  props: Target & {
    readonly onOpen: (kind: "mailRules" | "bank" | "bills" | "statements") => void;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, orgId } = props;
  const statements = useAvalonStatementPasswords(props);
  const rulesPermission = useAtomValue(
    avalonClient.mailRulesList.permissionStateAtom(environmentId),
  );
  const bankPermission = useAtomValue(
    avalonClient.bankSendersList.permissionStateAtom(environmentId),
  );
  const billPermission = useAtomValue(
    avalonClient.billSendersList.permissionStateAtom(environmentId),
  );
  const rules = avalonMailRulesRead(
    rulesPermission,
    useAtomValue(
      rulesPermission === "granted"
        ? avalonClient.mailRules({ environmentId, input: { orgId } })
        : AVALON_MAIL_RULES_IDLE,
    ),
  );
  const bank = useAvalonBankSenders(props, bankPermission === "granted").state;
  const bills = useAvalonBillSenders(props, billPermission === "granted").state;
  const rows = [
    {
      kind: "mailRules" as const,
      shown: rules._tag !== "absent",
      title: RULES.allTitle,
      detail: m(LIST.mailRulesDetail),
      waiting: avalonWaitingCount(
        rules._tag === "ready" ? rules.rules : rules._tag === "empty" ? [] : null,
        (rule) => rule.state === "proposed",
      ),
    },
    {
      kind: "bank" as const,
      shown: bankPermission !== "refused" && bank._tag !== "refused",
      title: BANK.title,
      detail: m(LIST.bankDetail),
      waiting: avalonWaitingCount(
        bank._tag === "ready" ? bank.value.rows : null,
        (row) => row.state === "waiting",
      ),
    },
    {
      kind: "bills" as const,
      shown: billPermission !== "refused" && bills._tag !== "refused",
      title: BILLS.title,
      detail: m(LIST.billsDetail),
      waiting: avalonWaitingCount(
        bills._tag === "ready" ? bills.value.rows : null,
        (row) => row.state === "waiting",
      ),
    },
    {
      kind: "statements" as const,
      shown: !statements.hidden,
      title: gt`Statement passwords`,
      detail: gt`Saved for locked bank statements`,
      waiting: null,
    },
  ].filter((row) => row.shown);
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
          onOpen={() => props.onOpen(row.kind)}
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
  /** One's own connection: `add` answers with the problem, if any. */
  readonly own?: {
    readonly add: (draft: AvalonConnectionDraft) => Promise<string | null>;
  };
  readonly onClose: () => void;
  readonly onAdded: (id: AvalonConnectionId) => void;
}) {
  const m = useMessages();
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
    org: useId(),
    secretUrl: useId(),
  };
  const service = services.find((entry) => entry.service === draft.service);
  const custom = draft.service === "custom";
  const signIn = service?.connect === "sign_in";
  const ownerClient =
    service !== undefined && avalonIsOwnerClientService(service.service) ? service.service : null;
  const setup = signIn && !ownClient && (service?.needsSetup === true || changingClient);
  const accountClient =
    signIn && ownerClient !== null ? AVALON_OWNER_CLIENT_SETUP[ownerClient].accountClient : null;

  const submit = async (allowInside?: string) => {
    if (busy || setup) return;
    setInside(null);
    if (props.own !== undefined) {
      setBusy(true);
      setProblem(null);
      const failed = await props.own.add(draft);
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
      const started = await actions.signInNew(draft, props.services, "web");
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
    const outcome = await actions.add(draft, props.services, allowInside);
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
                    <Select
                      items={services.map((entry) => ({
                        value: entry.service,
                        label: entry.label,
                      }))}
                      value={chosen ? draft.service : null}
                      onValueChange={(value) => {
                        const picked = services.find((entry) => entry.service === value);
                        if (picked === undefined || !picked.available) return;
                        setChosen(true);
                        setProblem(null);
                        setWaiting(null);
                        setChangingClient(false);
                        setOwnClient(false);
                        setDraft({ ...avalonConnectionDraft(picked.service), key: draft.key });
                      }}
                    >
                      <SelectTrigger id={ids.service} aria-label={m(COPY.serviceLabel)}>
                        <SelectValue placeholder={m(COPY.chooseService)} />
                      </SelectTrigger>
                      <SelectPopup>
                        {services.map((entry) => {
                          const note = avalonServiceNote(entry);
                          const brand = avalonConnectionBrandKind(entry.service);
                          return (
                            <SelectItem
                              key={entry.service}
                              value={entry.service}
                              disabled={!entry.available}
                            >
                              <span className="flex items-center gap-2">
                                {brand === null ? null : <AvalonConnectionIcon service={brand} />}
                                <span>
                                  {note === undefined ? entry.label : `${entry.label} · ${m(note)}`}
                                </span>
                              </span>
                            </SelectItem>
                          );
                        })}
                      </SelectPopup>
                    </Select>
                  </>
                )}
                {!chosen || service?.setup == null ? null : (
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
              {!chosen || signIn ? null : (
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
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => setChangingClient(true)}
                  >
                    {m(AVALON_OWNER_CLIENT_SETUP[ownerClient].changeClient)}
                  </Button>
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
              {problem === null ? null : (
                <Alert variant="error">
                  <AlertDescription>{problem}</AlertDescription>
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
