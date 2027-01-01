import { useAvalonOfflinePage } from "@t3tools/client-runtime/avalon/react/useAvalonConnectionWords";
import {
  AVALON_SETTINGS_PAGE_TITLES,
  AVALON_SETTINGS_SUBPAGE_TITLES,
} from "@t3tools/client-runtime/avalon/avalonNavigation";
import { AVALON_MODEL_COST } from "@t3tools/client-runtime/avalon/avalonModelCost";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { useLocation } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { T, useMessages, Var } from "gt-react";
import { useState, type ReactNode } from "react";

import {
  SettingsScopeProvider,
  useSettingsScope,
} from "../../components/settings/SettingsScopeContext";
import type { SettingsScopeSearch } from "../../components/settings/settingsScope";
import {
  SettingsLoadingNotice,
  SettingsPageContainer,
} from "../../components/settings/settingsLayout";
import { cn } from "../../lib/utils";
import { AVALON_DIAGNOSTICS_SUBPAGE, AVALON_LICENSES_SUBPAGE } from "../avalonAppSettings";
import { AvalonLazy, avalonLazy } from "../AvalonLazy";
import { AvalonPanelComputer, environmentIdIn } from "../AvalonPanelModal";
import { avalonSettingsFindIn, useAvalonSettingsSubpage } from "../avalonSettingsAddress";
import { AVALON_WEB_ONLY } from "../avalonWebOnly";
import {
  AvalonSettingsLoading,
  AvalonSettingsPage,
  AvalonSettingsSection,
} from "./AvalonSettingsLayout";
import { AvalonSettingsSubpage } from "./AvalonSettingsSubpage";
import type { AvalonSettingsTarget } from "./avalonSettingsTarget";

// The app's own panels, each fetched when first opened, so Settings opens as light as before.
const AvalonProvidersPage = avalonLazy(() =>
  import("./AvalonProvidersPage").then((module) => ({ default: module.AvalonProvidersPage })),
);
const ProviderSettingsPanel = avalonLazy(() =>
  import("../../components/settings/ProviderSettingsPanel").then((module) => ({
    default: module.ProviderSettingsPanel,
  })),
);
const ConnectionsSettings = avalonLazy(() =>
  import("../../components/settings/ConnectionsSettings").then((module) => ({
    default: module.ConnectionsSettings,
  })),
);
const MaintenanceSettingsPanel = avalonLazy(() =>
  import("../../components/settings/SettingsPanels").then((module) => ({
    default: module.MaintenanceSettingsPanel,
  })),
);
const AboutSettingsPanel = avalonLazy(() =>
  import("../../components/settings/SettingsPanels").then((module) => ({
    default: module.AboutSettingsPanel,
  })),
);
const DiagnosticsSettingsPanel = avalonLazy(() =>
  import("../../components/settings/DiagnosticsSettings").then((module) => ({
    default: module.DiagnosticsSettingsPanel,
  })),
);
const OpenSourceLicensesPanel = avalonLazy(() =>
  import("../../components/settings/OpenSourceLicenses").then((module) => ({
    default: module.OpenSourceLicensesPanel,
  })),
);
const UsagePage = avalonLazy(() =>
  import("../../components/usage/UsagePage").then((module) => ({ default: module.UsagePage })),
);

const decodeInstanceId = Schema.decodeUnknownOption(ProviderInstanceId);

const useFind = () =>
  useLocation({ select: (location) => avalonSettingsFindIn(location.searchStr) });

/**
 * One of the app's panels as a Settings page. The panel scrolls itself, so Settings' own scroller
 * stands still around it (`data-avalon-panel`). `wide` keeps the panel's own width.
 */
function AvalonPanel(props: {
  readonly computer: EnvironmentId;
  readonly wide?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <AvalonPanelComputer value={props.computer}>
      <div
        data-avalon-panel
        className={cn(
          "flex min-h-0 min-w-0 flex-1 flex-col",
          props.wide === true
            ? null
            : "[&_[data-settings-page-scroll]>div]:max-w-3xl [&_[data-settings-page-scroll]>div]:pt-4",
        )}
      >
        <AvalonLazy
          fallback={
            <AvalonSettingsPage>
              <AvalonSettingsSection>
                <AvalonSettingsLoading />
              </AvalonSettingsSection>
            </AvalonSettingsPage>
          }
        >
          {props.children}
        </AvalonLazy>
      </div>
    </AvalonPanelComputer>
  );
}

/** A panel whose settings belong to a computer or a project on it, starting on `computer`. */
function AvalonScopedPanel(props: {
  readonly computer: EnvironmentId;
  readonly singleEnvironment?: boolean;
  readonly wide?: boolean;
  readonly children: ReactNode;
}) {
  const [search, setSearch] = useState<SettingsScopeSearch>({ machine: props.computer });
  return (
    <SettingsScopeProvider
      search={search}
      onChange={setSearch}
      singleEnvironment={props.singleEnvironment === true}
    >
      <AvalonPanel computer={props.computer} wide={props.wide === true}>
        <AvalonScopeReady key={JSON.stringify(search)}>{props.children}</AvalonScopeReady>
      </AvalonPanel>
    </SettingsScopeProvider>
  );
}

/** What the app says in a panel's place while its computer or project can't be changed. */
function AvalonScopeReady(props: { readonly children: ReactNode }) {
  const m = useMessages();
  const offlinePage = useAvalonOfflinePage();
  const { scope, connectedEnvironments, configPending } = useSettingsScope();
  const waiting =
    scope.kind === "unavailable" ? (
      <p className="text-sm text-muted-foreground">{scope.message}</p>
    ) : scope.kind === "environment" && configPending ? (
      <SettingsLoadingNotice />
    ) : scope.kind === "environment" && connectedEnvironments.length === 0 ? (
      <p className="text-sm text-muted-foreground">
        <T>
          Can't reach <Var>{scope.label}</Var>, so its settings can't be changed now.
        </T>{" "}
        {m(offlinePage.detail)}
      </p>
    ) : null;
  return waiting === null ? (
    props.children
  ) : (
    <SettingsPageContainer>{waiting}</SettingsPageContainer>
  );
}

/** Settings › AI accounts, at the account the address names. */
export function AvalonAiAccountsPanel({ environmentId }: AvalonSettingsTarget) {
  const find = useFind();
  return (
    <AvalonScopedPanel computer={environmentId} singleEnvironment>
      <AvalonAiAccounts key={find} find={find} />
    </AvalonScopedPanel>
  );
}

function AvalonAiAccounts({ find }: { readonly find: ReturnType<typeof useFind> }) {
  const m = useMessages();
  const { environment, scope } = useSettingsScope();
  const [instanceId, openInstance] = useState(() => Option.getOrNull(decodeInstanceId(find)));
  if (!environment) return null;
  if (AVALON_WEB_ONLY) return <AvalonProvidersPage environment={environment} />;
  return (
    <>
      <p className="mx-auto w-full max-w-3xl shrink-0 px-5 pt-4 text-xs text-muted-foreground sm:px-6">
        {m(AVALON_MODEL_COST.signIns)}
      </p>
      <ProviderSettingsPanel
        environmentId={environment.environmentId}
        instanceId={instanceId ?? undefined}
        onOpenInstance={openInstance}
        projectIds={
          scope.kind === "project" || scope.kind === "checkout"
            ? scope.members
                .filter((member) => member.environmentId === environment.environmentId)
                .map((member) => member.id)
            : []
        }
      />
    </>
  );
}

/** The computer the address names, or the company's own. */
const useNamedComputer = ({ environmentId }: AvalonSettingsTarget) =>
  environmentIdIn(useFind()) ?? environmentId;

/** Settings › Sharing & access. */
export function AvalonAccessPanel(props: AvalonSettingsTarget) {
  const computer = useNamedComputer(props);
  return (
    <SettingsScopeProvider key={computer} search={{ machine: computer }} onChange={() => {}}>
      <AvalonPanel computer={computer}>
        <ConnectionsSettings view="access" />
      </AvalonPanel>
    </SettingsScopeProvider>
  );
}

/** Settings › Maintenance, and Diagnostics inside it. */
export function AvalonMaintenancePanel(props: AvalonSettingsTarget) {
  const m = useMessages();
  const computer = useNamedComputer(props);
  const subpage = useAvalonSettingsSubpage();
  if (subpage.open === AVALON_DIAGNOSTICS_SUBPAGE)
    return (
      <AvalonSettingsSubpage
        title={m(AVALON_SETTINGS_SUBPAGE_TITLES.diagnostics)}
        backTo={m(AVALON_SETTINGS_PAGE_TITLES.maintenance)}
        onBack={() => subpage.leave()}
      >
        <AvalonScopedPanel key={computer} computer={computer} wide>
          <DiagnosticsSettingsPanel />
        </AvalonScopedPanel>
      </AvalonSettingsSubpage>
    );
  return (
    <AvalonScopedPanel key={computer} computer={computer}>
      <MaintenanceSettingsPanel />
    </AvalonScopedPanel>
  );
}

/** Settings › About, and the open source licenses inside it. */
export function AvalonAboutPanel({ environmentId }: AvalonSettingsTarget) {
  const m = useMessages();
  const subpage = useAvalonSettingsSubpage();
  if (subpage.open === AVALON_LICENSES_SUBPAGE)
    return (
      <AvalonSettingsSubpage
        title={m(AVALON_SETTINGS_SUBPAGE_TITLES.licenses)}
        backTo={m(AVALON_SETTINGS_PAGE_TITLES.about)}
        onBack={() => subpage.leave()}
      >
        <AvalonPanel computer={environmentId}>
          <OpenSourceLicensesPanel />
        </AvalonPanel>
      </AvalonSettingsSubpage>
    );
  return (
    <AvalonPanel computer={environmentId}>
      <AboutSettingsPanel />
    </AvalonPanel>
  );
}

/** Settings › Usage. */
export function AvalonUsagePanel(props: AvalonSettingsTarget) {
  const computer = useNamedComputer(props);
  return (
    <AvalonPanel computer={computer} wide>
      <UsagePage />
    </AvalonPanel>
  );
}
