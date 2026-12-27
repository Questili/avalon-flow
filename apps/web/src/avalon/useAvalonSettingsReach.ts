import { useAtomValue } from "@effect/atom-react";
import type { AvalonPermission } from "@t3tools/client-runtime/avalon/avalonAccess";
import { AVALON_OTHER_PROVIDER_AGENTS } from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import { avalonLimitsOn } from "@t3tools/client-runtime/avalon/avalonLimitsOff";
import {
  avalonSettingsGroups,
  type AvalonSettingsGroup,
} from "@t3tools/client-runtime/avalon/avalonNavigation";
import { sessionDeniesScope } from "@t3tools/client-runtime/state/session";
import {
  AuthAccessWriteScope,
  AuthOrchestrationReadScope,
  type EnvironmentId,
  sessionGrantsScope,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

import { isHostedStaticApp } from "../hostedPairing";
import { usePrimaryEnvironmentId } from "../state/environments";
import {
  environmentSession,
  useEnvironmentScope,
  useEnvironmentSessionState,
} from "../state/session";
import { avalonClient } from "./avalonClient";
import { hasDesktopWindowChrome } from "./avalonDesktopWindow";
import { useAvalonProfiles } from "./avalonPictures";
import { avalonOwnerLevelHereAtom, isEnvironmentChatOnly } from "./avalonPlacesAtom";
import type { AvalonSettingsReach } from "./avalonSettingsSearch";
import { avalonHostKeptTarget, useAvalonHost } from "./useAvalonHost";

const notHereAtom = Atom.make(false).pipe(Atom.withLabel("avalon:settings:no-host"));
const unknownAtom = Atom.make<AvalonPermission>("unknown").pipe(
  Atom.withLabel("avalon:settings:no-host-permission"),
);
const notReadAtom = Atom.make(AsyncResult.initial<never, never>()).pipe(
  Atom.withLabel("avalon:settings:not-read"),
);

/**
 * Whether this session holds the app on the computer, not Avalon's chats alone: "unknown" until the
 * host has said, and its last answer while offline. A teammate's own browser learns it only here.
 */
const thisComputerPermissionAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): AvalonPermission => {
    const session = get(environmentSession.sessionStateAtom(environmentId));
    if (sessionDeniesScope(session, AuthOrchestrationReadScope)) return "refused";
    // A read that failed on the network keeps the answer before it, whichever that was.
    const known = Option.getOrNull(AsyncResult.value(session));
    if (known === null) return session._tag === "Failure" ? "failed" : "unknown";
    return sessionGrantsScope(known, AuthOrchestrationReadScope) ? "granted" : "refused";
  }).pipe(Atom.withLabel(`avalon:settings:this-computer:${environmentId}`)),
);
export const AVALON_THIS_COMPUTER_GRANT = { permissionStateAtom: thisComputerPermissionAtom };

/**
 * What the host must grant to open each page not everyone holds. The menu lists a page and the page
 * itself opens by this same grant.
 */
export const AVALON_SETTINGS_PAGE_GRANT = {
  company: avalonClient.companyRead,
  team: avalonClient.inviteCreate,
  agents: avalonClient.leadCreate,
  rules: avalonClient.memorySaveRules,
  // The owner level's alone, which is what the menu asks for it.
  memory: avalonClient.memorySetVisibility,
  host: avalonClient.companyRead,
  providers: AVALON_THIS_COMPUTER_GRANT,
  access: AVALON_THIS_COMPUTER_GRANT,
  maintenance: AVALON_THIS_COMPUTER_GRANT,
  about: AVALON_THIS_COMPUTER_GRANT,
  usage: AVALON_THIS_COMPUTER_GRANT,
} as const;

const held = <A>(result: AsyncResult.AsyncResult<A, unknown>) =>
  Option.getOrNull(AsyncResult.value(result));

/**
 * What Settings holds for this person here: the pages its menu lists, and for a search the settings
 * those pages leave out, each by the same condition the page draws it on.
 */
export function useAvalonSettingsReach(): AvalonSettingsReach & {
  readonly groups: ReadonlyArray<AvalonSettingsGroup>;
} {
  const host = useAvalonHost();
  const target = avalonHostKeptTarget(host);
  const environmentId = target?.environmentId ?? null;
  const ownerLevel = useAtomValue(
    environmentId === null ? notHereAtom : avalonOwnerLevelHereAtom(environmentId),
  );
  const grant = AVALON_SETTINGS_PAGE_GRANT;
  const company = useAtomValue(grant.company.permissionAtom(environmentId));
  const agents = useAtomValue(grant.agents.permissionAtom(environmentId));
  const rules = useAtomValue(grant.rules.permissionAtom(environmentId));
  const team = useAtomValue(grant.team.permissionAtom(environmentId));
  const session = useEnvironmentSessionState(environmentId).data;
  const chatOnly = isEnvironmentChatOnly(session);
  const thisComputer = useAtomValue(
    environmentId === null ? unknownAtom : thisComputerPermissionAtom(environmentId),
  );
  const groups = avalonSettingsGroups({
    ownerLevel,
    company,
    agents,
    rules,
    team,
    computer: !chatOnly && thisComputer === "granted",
  });

  const zone = useAtomValue(avalonClient.timeZoneSet.permissionAtom(environmentId));
  const limit = useAtomValue(avalonClient.budgetSet.permissionAtom(environmentId));
  const exports = useAtomValue(avalonClient.exportLink.permissionAtom(environmentId));
  const stop = useAtomValue(avalonClient.orgPause.permissionAtom(environmentId));
  const model = useAtomValue(avalonClient.agentDefaultsSet.permissionAtom(environmentId));
  const teamAgent = useAtomValue(avalonClient.teamAgentSet.permissionAtom(environmentId));
  const companyChat = useAtomValue(avalonClient.groupSetCompany.permissionAtom(environmentId));
  const reach = useAtomValue(avalonClient.reachSet.permissionAtom(environmentId));
  const manages = useAtomValue(avalonClient.connectionAdd.permissionAtom(environmentId));
  const bills = useAtomValue(avalonClient.billSendersList.permissionAtom(environmentId));
  // Anyone lists their own rules; search offers them to whoever holds a mailbox to make one in.
  const mailRules = useAtomValue(avalonClient.mailRuleResume.permissionAtom(environmentId));
  const recovery = useAtomValue(avalonClient.recoveryCodeMake.permissionAtom(environmentId));
  const checkIns = useAtomValue(avalonClient.briefSave.permissionAtom(environmentId));
  const managesAccess = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const canSignOutHere =
    !hasDesktopWindowChrome && (primaryEnvironmentId === environmentId || isHostedStaticApp());

  // Some rows depend on what the host holds, not on a grant: offered only once it says they show.
  const query =
    target === null
      ? null
      : { environmentId: target.environmentId, input: { orgId: target.orgId } };
  const profiles = held(useAvalonProfiles(environmentId, target?.orgId ?? null));
  // The person `avalonHostKeptTarget` takes the company from.
  const me =
    host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs.me[0]?.personId : null;
  const login = profiles?.profiles.find((one) => one.personId === me)?.githubLogin;
  const budget = held(
    useAtomValue(query === null || !limit ? notReadAtom : avalonClient.budget(query)),
  );
  const computer = held(
    useAtomValue(query === null || !company ? notReadAtom : avalonClient.hostStatus(query)),
  );
  const briefs = held(
    useAtomValue(query === null || !checkIns ? notReadAtom : avalonClient.briefs(query)),
  );
  // Only who manages Connections may read the company's GitHub.
  const github = held(
    useAtomValue(
      query === null || !manages || login !== null ? notReadAtom : avalonClient.github(query),
    ),
  );

  return {
    groups,
    pages: new Set(groups.flatMap((group) => group.pages)),
    absent: {
      "avalon-time-zone": !zone,
      "avalon-daily-limit": budget === null || !avalonLimitsOn(budget),
      "avalon-export": !exports,
      "avalon-templates": !ownerLevel,
      "avalon-stop": !stop,
      "avalon-agent-model": !model,
      "avalon-talk-to": !teamAgent && !companyChat,
      "avalon-other-agents": !ownerLevel || !AVALON_OTHER_PROVIDER_AGENTS.available,
      "avalon-who-can-message": !reach,
      "avalon-company-mail": !manages && !ownerLevel,
      "avalon-other-services": !manages && !ownerLevel,
      "avalon-visual-hosts": !manages && !ownerLevel,
      "avalon-github": !ownerLevel,
      "avalon-bill-senders": !bills || (!manages && !ownerLevel),
      "avalon-mail-rules": !mailRules,
      "avalon-my-check-ins": briefs === null || briefs.briefs.length === 0,
      "avalon-github-username": !login && github?.account == null,
      "avalon-recovery": !recovery,
      "avalon-sign-out": chatOnly || !canSignOutHere || !managesAccess,
      "avalon-leave-team": !chatOnly || !canSignOutHere,
      "avalon-backups": computer === null || computer.backup === null,
    },
  };
}
