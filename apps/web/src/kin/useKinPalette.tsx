import { useAtomValue } from "@effect/atom-react";
import {
  KIN_SEARCH,
  KIN_SEARCH_LIMIT,
  KIN_SEARCH_MESSAGES,
  kinSearchHit,
  kinSearchMessageRow,
} from "@t3tools/client-runtime/kin/kinDocs";
import { KIN_GUIDE_COPY } from "@t3tools/client-runtime/kin/kinGuides";
import {
  KIN_SETTINGS_PAGE_TITLES,
  kinSettingsGroups,
} from "@t3tools/client-runtime/kin/kinNavigation";
import { kinSeesClients } from "@t3tools/client-runtime/kin/kinWorkClients";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import {
  BookOpenIcon,
  BotIcon,
  BrainIcon,
  FileTextIcon,
  ListChecksIcon,
  MessageSquareIcon,
  MessagesSquareIcon,
  ScrollTextIcon,
  UserRoundPlusIcon,
  UsersIcon,
} from "lucide-react";

import {
  type CommandPaletteActionItem,
  type CommandPaletteGroup,
  type CommandPaletteSubmenuItem,
  ITEM_ICON_CLASS,
} from "../components/CommandPalette.logic";
import { useKinEnginePalette } from "./engine/useEnginePalette";
import { useOpenKinAgentPage, useKinPaletteAgents } from "./kinAgentPageLink";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { kinClient } from "./kinClient";
import { isInKinDesktopWindow } from "./kinDesktopWindow";
import { kinListShownAt, kinReturnHref } from "./kinListSwitch";
import { kinSearchHitPlace } from "./kinPlaces";
import { kinNewLeadTarget, noKinLeadPermissionAtom, openKinLeadForm } from "./KinNewLeadButton";
import { useKinChatRows, useKinCreateRows, useKinPlaceRows } from "./kinPaletteRows";
import { kinOwnerLevelHereAtom } from "./kinPlacesAtom";
import { openKinSettings } from "./kinSettingsAddress";
import { kinSettingFound } from "./kinSettingsSearch";
import { kinTeamAddRequestAtom } from "./kinTeamForm";
import { useKinPaletteHits } from "./useKinDocs";
import { useKinHost } from "./useKinHost";
import { useKinListSwitch } from "./useKinListSwitch";
import { useKinAccessMeAt } from "./useKinOwnerLevel";
import { useKinSectionOn, useKinShell } from "./useKinShell";

type PaletteItem = CommandPaletteActionItem | CommandPaletteSubmenuItem;
// The palette's own commands Kin keeps; not its theme editor.
const LOOKS = new Set(["action:change-theme", "action:change-appearance"]);
const KEPT_OVER_KIN = new Set(["action:settings", ...LOOKS]);

// How `useCommandPaletteSettingsItems` names a setting's row: this, then its settings-search id.
const SETTING_VALUE = "setting:";

/** What Kin is asked for: nothing for a command filter or a single letter. */
const kinPaletteQuery = (query: string) => {
  const text = query.trim();
  return query.startsWith(">") || text.length < 2 ? "" : text;
};

/**
 * Kin's part of the command palette: its commands and search hits, and over Kin's own pages
 * the palette narrowed to them, since Kin doesn't offer T3's coding threads, projects or app
 * settings.
 */
export function useKinPalette(input: {
  readonly pathname: string;
  readonly query: string;
  readonly isActionsOnly: boolean;
}) {
  const navigate = useNavigate();
  const router = useRouter();
  const inKin = kinListShownAt(input.pathname) === "kin";
  const kinListSwitch = useKinListSwitch();
  const kinPlaceRows = useKinPlaceRows();
  const kinCreateRows = useKinCreateRows(inKin);
  const gt = useGT();
  const m = useMessages();
  const kinNewLead = kinNewLeadTarget(useKinHost());
  const canCreateKinLead = useAtomValue(
    kinNewLead === null
      ? noKinLeadPermissionAtom
      : kinClient.leadCreate.permissionAtom(kinNewLead.environmentId),
  );
  const canOpenKinMemory = useAtomValue(
    kinNewLead === null
      ? noKinLeadPermissionAtom
      : kinClient.memorySetVisibility.permissionAtom(kinNewLead.environmentId),
  );
  // The owner alone, as Settings lists the page.
  const canEditKinRules = useAtomValue(
    kinNewLead === null
      ? noKinLeadPermissionAtom
      : kinClient.memorySaveRules.permissionAtom(kinNewLead.environmentId),
  );
  const canOpenKinWork = useAtomValue(
    kinNewLead === null
      ? noKinLeadPermissionAtom
      : kinClient.workRead.permissionAtom(kinNewLead.environmentId),
  );
  const canManageKinTeam = useAtomValue(
    kinNewLead === null
      ? noKinLeadPermissionAtom
      : kinClient.inviteCreate.permissionAtom(kinNewLead.environmentId),
  );
  const ownerLevel = useAtomValue(
    kinNewLead === null ? noKinLeadPermissionAtom : kinOwnerLevelHereAtom(kinNewLead.environmentId),
  );
  const company = useAtomValue(
    kinClient.companyRead.permissionAtom(kinNewLead?.environmentId ?? null),
  );
  // A teammate's Deals page goes with Clients, as Settings lists it (`useKinSettingsGroups`).
  const seesKinClients =
    kinSeesClients(useKinAccessMeAt(kinNewLead?.environmentId ?? null)) || ownerLevel;
  const kinDealsOn = useKinSectionOn(kinNewLead?.environmentId ?? null, "deals");
  // The pages Kin's Settings lists for this person; a found setting on any other isn't offered.
  const settingsPages = new Set(
    kinSettingsGroups({
      ownerLevel,
      company,
      computer: false,
      notifications: true,
      deals: seesKinClients && kinDealsOn,
      agents: canCreateKinLead,
      rules: canEditKinRules,
      team: canManageKinTeam,
    }).flatMap((group) => group.pages),
  );
  const kinAgents = useKinPaletteAgents(kinNewLead, canCreateKinLead);
  const kinShell = useKinShell(kinNewLead?.environmentId ?? null);
  const kinChatRows = useKinChatRows(
    kinNewLead?.environmentId ?? null,
    !input.isActionsOnly && input.query.trim() !== "",
  );
  const openKinAgentPage = useOpenKinAgentPage();
  const { hits: kinHits, messages: kinMessages } = useKinPaletteHits(
    canOpenKinWork ? kinNewLead : null,
    kinPaletteQuery(input.query),
  );
  const kinEnginePalette = useKinEnginePalette({
    target: canOpenKinWork ? kinNewLead : null,
    pathname: input.pathname,
    query: kinPaletteQuery(input.query),
    enabled: kinNewLead !== null,
  });

  const actionItems: PaletteItem[] = [...kinPlaceRows];

  // Only the way back into Kin: Kin itself doesn't offer the coding threads.
  if (kinListSwitch !== null && kinListSwitch.current === "threads") {
    actionItems.push({
      kind: "action",
      value: "action:kin-switch-list",
      searchTerms: ["kin", "chats", "agents", "leads", "coding", "threads", "switch", "list"],
      title: kinListSwitch.title,
      icon: <MessagesSquareIcon className={ITEM_ICON_CLASS} />,
      shortcutCommand: "kin.switchList",
      run: async () => {
        kinListSwitch.switchList();
      },
    });
  }

  if (kinNewLead !== null && canCreateKinLead) {
    actionItems.push({
      kind: "action",
      value: "action:kin-new-lead",
      searchTerms: ["kin", "agent", "lead", "new", "create", "add", "teammate"],
      title: "New agent",
      icon: <UserRoundPlusIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        // The form lives on Kin's page, so it opens there.
        await navigate({ href: kinReturnHref() });
        openKinLeadForm(kinNewLead);
      },
    });
  }

  actionItems.push(...kinCreateRows, ...kinEnginePalette.addItems, ...kinChatRows);
  if (kinNewLead !== null) {
    for (const agent of kinAgents) {
      actionItems.push({
        kind: "action",
        value: `action:kin-agent:${agent.agentId}`,
        searchTerms: ["kin", "agent", "model", "character", "pause", agent.name, agent.domain],
        title: `${agent.name}: model, character and settings`,
        icon: <BotIcon className={ITEM_ICON_CLASS} />,
        run: async () => {
          await openKinAgentPage({
            ...kinNewLead,
            agentId: agent.agentId,
            chatId: agent.ownerChatId,
          });
        },
      });
    }
  }

  if (kinNewLead !== null && canOpenKinMemory) {
    actionItems.push({
      kind: "action",
      value: "action:kin-memory",
      searchTerms: ["kin", "memory", "remember", "agents", "leads", "team", "share"],
      title: "What your agents remember",
      icon: <BrainIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        openKinSettings(router.history, "memory");
      },
    });
  }

  if (kinNewLead !== null && canEditKinRules) {
    actionItems.push({
      kind: "action",
      value: "action:kin-rules",
      searchTerms: [
        "kin",
        "standing",
        "rules",
        "rulebook",
        "agents",
        "instructions",
        "policy",
        "always",
        "never",
      ],
      title: "Standing rules your agents follow",
      icon: <ScrollTextIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        openKinSettings(router.history, "rules");
      },
    });
  }

  if (kinNewLead !== null && canManageKinTeam) {
    actionItems.push({
      kind: "action",
      value: "action:kin-team",
      searchTerms: ["kin", "team", "people", "teammate", "invite", "add", "person", "link"],
      title: "Team: add or invite a teammate",
      icon: <UsersIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        // As the list's Add teammate: the Team page opens with its form up.
        appAtomRegistry.set(kinTeamAddRequestAtom, true);
        openKinSettings(router.history, "team");
      },
    });
  }

  if (kinNewLead !== null) {
    actionItems.push({
      kind: "action",
      value: "action:kin-guides",
      searchTerms: ["kin", "guides", "help", "how", "onboarding", "setup", "checklist", "support"],
      title: m(KIN_GUIDE_COPY.helpAndGuides),
      icon: <BookOpenIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        openKinSettings(router.history, "guides");
      },
    });
  }

  const kinNarrow = kinHits.length >= KIN_SEARCH_LIMIT ? KIN_SEARCH.narrow(KIN_SEARCH_LIMIT) : null;
  const kinItems = (inView: boolean): CommandPaletteActionItem[] =>
    kinNewLead === null || inView
      ? []
      : kinHits.map((raw) => {
          const hit = kinSearchHit(raw, kinShell);
          const Icon = hit.kind === "docs" ? FileTextIcon : ListChecksIcon;
          return {
            kind: "action" as const,
            value: `kin-hit:${hit.id}`,
            searchTerms: [hit.title],
            title: hit.title,
            description: [
              hit.kindLabel,
              hit.identifier,
              hit.section?.title,
              hit.snippet,
              hit.closed,
            ]
              .filter((part) => part !== null && part !== undefined)
              .join(" · "),
            icon: <Icon className={ITEM_ICON_CLASS} />,
            run: async () => {
              const place = kinSearchHitPlace(hit);
              if (place === null) openKinSettings(router.history, "memory", hit.title);
              else
                await navigate({
                  to: place.to,
                  params: { environmentId: kinNewLead.environmentId, orgId: kinNewLead.orgId },
                  search: place.search,
                });
            },
          };
        });

  const kinMessageItems = (inView: boolean): CommandPaletteActionItem[] =>
    kinNewLead === null || inView
      ? []
      : kinMessages.map((hit) => {
          const row = kinSearchMessageRow(hit, m);
          return {
            kind: "action" as const,
            value: `kin-hit:${row.id}`,
            searchTerms: [row.excerpt],
            title: row.excerpt,
            description: row.meta,
            descriptionBelow: true,
            icon: <MessageSquareIcon className={ITEM_ICON_CLASS} />,
            run: async () => {
              await navigate({
                to: "/kin/$environmentId/$orgId/$chatId",
                params: {
                  environmentId: kinNewLead.environmentId,
                  orgId: kinNewLead.orgId,
                  chatId: row.chatId,
                },
                search: { message: row.messageId },
              });
            },
          };
        });

  // Kin's hits come ranked by the server, so they sit in their own groups after the palette's.
  const kinGroups = (inView: boolean): CommandPaletteGroup[] =>
    [
      ...(inView || kinEnginePalette.searchGroup === null ? [] : [kinEnginePalette.searchGroup]),
      {
        value: "kin-search",
        label: kinNarrow ? gt`Work and docs · ${{ kinNarrow }}` : gt`Work and docs`,
        items: kinItems(inView),
      },
      {
        value: "kin-search-messages",
        label: m(KIN_SEARCH_MESSAGES),
        items: kinMessageItems(inView),
      },
    ].filter((group) => group.items.length > 0);

  return {
    /** Adds Kin's commands before workspace focus; over Kin, narrows both lists in place. */
    addTo: (items: PaletteItem[], recentThreads: unknown[]) => {
      const focus = items.findIndex((item) => item.value.startsWith("action:workspace-focus:"));
      items.splice(focus === -1 ? items.length : focus, 0, ...actionItems);
      if (!inKin) return;
      const kept = items
        .filter(
          (item) =>
            (item.value.startsWith("action:kin-") && item.value !== "action:kin-switch-list") ||
            (!isInKinDesktopWindow() && item.value.startsWith("action:workspace-focus:")) ||
            KEPT_OVER_KIN.has(item.value),
        )
        .map((item) =>
          item.kind === "action" && item.value === "action:settings"
            ? { ...item, run: async () => openKinSettings(router.history) }
            : item,
        )
        // How the app looks comes after everything there is to go to or start.
        .toSorted((left, right) => Number(LOOKS.has(left.value)) - Number(LOOKS.has(right.value)));
      items.splice(0, items.length, ...kept);
      recentThreads.length = 0;
    },
    /**
     * Kin's search hits; over Kin no coding threads, projects or app settings in search, and
     * Kin's own settings open in Kin's Settings, on the page that holds them and at their row.
     */
    searchInput: (inView: boolean, settingsItems: ReadonlyArray<CommandPaletteActionItem>) =>
      inKin
        ? {
            projectSearchItems: [],
            settingsSearchItems: settingsItems.flatMap((item) => {
              const found = kinSettingFound(item.value.slice(SETTING_VALUE.length));
              if (found === null) return [];
              if (found.target === "kin-stop" && !ownerLevel && !company) return [];
              const page =
                found.target === "kin-stop" && !settingsPages.has("agents")
                  ? "company"
                  : found.page;
              if (!settingsPages.has(page)) return [];
              return [
                {
                  ...item,
                  description: gt`Settings · ${{ section: m(KIN_SETTINGS_PAGE_TITLES[page]) }}`,
                  run: async () => openKinSettings(router.history, page, undefined, found.target),
                },
              ];
            }),
            threadSearchItems: [],
            threadMessageItems: [],
            extraGroups: kinGroups(inView),
          }
        : { extraGroups: kinGroups(inView) },
  };
}
