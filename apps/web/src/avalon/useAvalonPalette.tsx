import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_SEARCH,
  AVALON_SEARCH_LIMIT,
  AVALON_SEARCH_MESSAGES,
  avalonSearchHit,
  avalonSearchMessageRow,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import { AVALON_GUIDE_COPY } from "@t3tools/client-runtime/avalon/avalonGuides";
import {
  AVALON_SETTINGS_PAGE_TITLES,
  avalonSettingsGroups,
} from "@t3tools/client-runtime/avalon/avalonNavigation";
import { avalonSeesClients } from "@t3tools/client-runtime/avalon/avalonWorkClients";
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
import { useOpenAvalonAgentPage, useAvalonPaletteAgents } from "./avalonAgentPageLink";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { avalonClient } from "./avalonClient";
import { isInAvalonDesktopWindow } from "./avalonDesktopWindow";
import { avalonListShownAt, avalonReturnHref } from "./avalonListSwitch";
import { avalonSearchHitPlace } from "./avalonPlaces";
import {
  avalonNewLeadTarget,
  noAvalonLeadPermissionAtom,
  openAvalonLeadForm,
} from "./AvalonNewLeadButton";
import { useAvalonChatRows, useAvalonCreateRows, useAvalonPlaceRows } from "./avalonPaletteRows";
import { avalonOwnerLevelHereAtom } from "./avalonPlacesAtom";
import { openAvalonSettings } from "./avalonSettingsAddress";
import { avalonSettingFound } from "./avalonSettingsSearch";
import { avalonTeamAddRequestAtom } from "./avalonTeamForm";
import { useAvalonPaletteHits } from "./useAvalonDocs";
import { useAvalonHost } from "./useAvalonHost";
import { useAvalonListSwitch } from "./useAvalonListSwitch";
import { useAvalonAccessMeAt } from "./useAvalonOwnerLevel";
import { useAvalonSectionOn, useAvalonShell } from "./useAvalonShell";

type PaletteItem = CommandPaletteActionItem | CommandPaletteSubmenuItem;
// The palette's own commands Avalon keeps; not its theme editor.
const LOOKS = new Set(["action:change-theme", "action:change-appearance"]);
const KEPT_OVER_AVALON = new Set(["action:settings", ...LOOKS]);

// How `useCommandPaletteSettingsItems` names a setting's row: this, then its settings-search id.
const SETTING_VALUE = "setting:";

/** What Avalon is asked for: nothing for a command filter or a single letter. */
const avalonPaletteQuery = (query: string) => {
  const text = query.trim();
  return query.startsWith(">") || text.length < 2 ? "" : text;
};

/**
 * Avalon's part of the command palette: its commands and search hits, and over Avalon's own pages
 * the palette narrowed to them, since Avalon doesn't offer T3's coding threads, projects or app
 * settings.
 */
export function useAvalonPalette(input: {
  readonly pathname: string;
  readonly query: string;
  readonly isActionsOnly: boolean;
}) {
  const navigate = useNavigate();
  const router = useRouter();
  const inAvalon = avalonListShownAt(input.pathname) === "avalon";
  const avalonListSwitch = useAvalonListSwitch();
  const avalonPlaceRows = useAvalonPlaceRows();
  const avalonCreateRows = useAvalonCreateRows(inAvalon);
  const gt = useGT();
  const m = useMessages();
  const avalonNewLead = avalonNewLeadTarget(useAvalonHost());
  const canCreateAvalonLead = useAtomValue(
    avalonNewLead === null
      ? noAvalonLeadPermissionAtom
      : avalonClient.leadCreate.permissionAtom(avalonNewLead.environmentId),
  );
  const canOpenAvalonMemory = useAtomValue(
    avalonNewLead === null
      ? noAvalonLeadPermissionAtom
      : avalonClient.memorySetVisibility.permissionAtom(avalonNewLead.environmentId),
  );
  // The owner alone, as Settings lists the page.
  const canEditAvalonRules = useAtomValue(
    avalonNewLead === null
      ? noAvalonLeadPermissionAtom
      : avalonClient.memorySaveRules.permissionAtom(avalonNewLead.environmentId),
  );
  const canOpenAvalonWork = useAtomValue(
    avalonNewLead === null
      ? noAvalonLeadPermissionAtom
      : avalonClient.workRead.permissionAtom(avalonNewLead.environmentId),
  );
  const canManageAvalonTeam = useAtomValue(
    avalonNewLead === null
      ? noAvalonLeadPermissionAtom
      : avalonClient.inviteCreate.permissionAtom(avalonNewLead.environmentId),
  );
  const ownerLevel = useAtomValue(
    avalonNewLead === null
      ? noAvalonLeadPermissionAtom
      : avalonOwnerLevelHereAtom(avalonNewLead.environmentId),
  );
  const company = useAtomValue(
    avalonClient.companyRead.permissionAtom(avalonNewLead?.environmentId ?? null),
  );
  // A teammate's Deals page goes with Clients, as Settings lists it (`useAvalonSettingsGroups`).
  const seesAvalonClients =
    avalonSeesClients(useAvalonAccessMeAt(avalonNewLead?.environmentId ?? null)) || ownerLevel;
  const avalonDealsOn = useAvalonSectionOn(avalonNewLead?.environmentId ?? null, "deals");
  // The pages Avalon's Settings lists for this person; a found setting on any other isn't offered.
  const settingsPages = new Set(
    avalonSettingsGroups({
      ownerLevel,
      company,
      computer: false,
      notifications: true,
      deals: seesAvalonClients && avalonDealsOn,
      agents: canCreateAvalonLead,
      rules: canEditAvalonRules,
      team: canManageAvalonTeam,
    }).flatMap((group) => group.pages),
  );
  const avalonAgents = useAvalonPaletteAgents(avalonNewLead, canCreateAvalonLead);
  const avalonShell = useAvalonShell(avalonNewLead?.environmentId ?? null);
  const avalonChatRows = useAvalonChatRows(
    avalonNewLead?.environmentId ?? null,
    !input.isActionsOnly && input.query.trim() !== "",
  );
  const openAvalonAgentPage = useOpenAvalonAgentPage();
  const { hits: avalonHits, messages: avalonMessages } = useAvalonPaletteHits(
    canOpenAvalonWork ? avalonNewLead : null,
    avalonPaletteQuery(input.query),
  );

  const actionItems: PaletteItem[] = [...avalonPlaceRows];

  // Only the way back into Avalon: Avalon itself doesn't offer the coding threads.
  if (avalonListSwitch !== null && avalonListSwitch.current === "threads") {
    actionItems.push({
      kind: "action",
      value: "action:avalon-switch-list",
      searchTerms: ["avalon", "chats", "agents", "leads", "coding", "threads", "switch", "list"],
      title: avalonListSwitch.title,
      icon: <MessagesSquareIcon className={ITEM_ICON_CLASS} />,
      shortcutCommand: "avalon.switchList",
      run: async () => {
        avalonListSwitch.switchList();
      },
    });
  }

  if (avalonNewLead !== null && canCreateAvalonLead) {
    actionItems.push({
      kind: "action",
      value: "action:avalon-new-lead",
      searchTerms: ["avalon", "agent", "lead", "new", "create", "add", "teammate"],
      title: "New agent",
      icon: <UserRoundPlusIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        // The form lives on Avalon's page, so it opens there.
        await navigate({ href: avalonReturnHref() });
        openAvalonLeadForm(avalonNewLead);
      },
    });
  }

  actionItems.push(...avalonCreateRows, ...avalonChatRows);
  if (avalonNewLead !== null) {
    for (const agent of avalonAgents) {
      actionItems.push({
        kind: "action",
        value: `action:avalon-agent:${agent.agentId}`,
        searchTerms: ["avalon", "agent", "model", "character", "pause", agent.name, agent.domain],
        title: `${agent.name}: model, character and settings`,
        icon: <BotIcon className={ITEM_ICON_CLASS} />,
        run: async () => {
          await openAvalonAgentPage({
            ...avalonNewLead,
            agentId: agent.agentId,
            chatId: agent.ownerChatId,
          });
        },
      });
    }
  }

  if (avalonNewLead !== null && canOpenAvalonMemory) {
    actionItems.push({
      kind: "action",
      value: "action:avalon-memory",
      searchTerms: ["avalon", "memory", "remember", "agents", "leads", "team", "share"],
      title: "What your agents remember",
      icon: <BrainIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        openAvalonSettings(router.history, "memory");
      },
    });
  }

  if (avalonNewLead !== null && canEditAvalonRules) {
    actionItems.push({
      kind: "action",
      value: "action:avalon-rules",
      searchTerms: [
        "avalon",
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
        openAvalonSettings(router.history, "rules");
      },
    });
  }

  if (avalonNewLead !== null && canManageAvalonTeam) {
    actionItems.push({
      kind: "action",
      value: "action:avalon-team",
      searchTerms: ["avalon", "team", "people", "teammate", "invite", "add", "person", "link"],
      title: "Team: add or invite a teammate",
      icon: <UsersIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        // As the list's Add teammate: the Team page opens with its form up.
        appAtomRegistry.set(avalonTeamAddRequestAtom, true);
        openAvalonSettings(router.history, "team");
      },
    });
  }

  if (avalonNewLead !== null) {
    actionItems.push({
      kind: "action",
      value: "action:avalon-guides",
      searchTerms: [
        "avalon",
        "guides",
        "help",
        "how",
        "onboarding",
        "setup",
        "checklist",
        "support",
      ],
      title: m(AVALON_GUIDE_COPY.helpAndGuides),
      icon: <BookOpenIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        openAvalonSettings(router.history, "guides");
      },
    });
  }

  const avalonNarrow =
    avalonHits.length >= AVALON_SEARCH_LIMIT ? AVALON_SEARCH.narrow(AVALON_SEARCH_LIMIT) : null;
  const avalonItems = (inView: boolean): CommandPaletteActionItem[] =>
    avalonNewLead === null || inView
      ? []
      : avalonHits.map((raw) => {
          const hit = avalonSearchHit(raw, avalonShell);
          const Icon = hit.kind === "docs" ? FileTextIcon : ListChecksIcon;
          return {
            kind: "action" as const,
            value: `avalon-hit:${hit.id}`,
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
              const place = avalonSearchHitPlace(hit);
              if (place === null) openAvalonSettings(router.history, "memory", hit.title);
              else
                await navigate({
                  to: place.to,
                  params: {
                    environmentId: avalonNewLead.environmentId,
                    orgId: avalonNewLead.orgId,
                  },
                  search: place.search,
                });
            },
          };
        });

  const avalonMessageItems = (inView: boolean): CommandPaletteActionItem[] =>
    avalonNewLead === null || inView
      ? []
      : avalonMessages.map((hit) => {
          const row = avalonSearchMessageRow(hit, m);
          return {
            kind: "action" as const,
            value: `avalon-hit:${row.id}`,
            searchTerms: [row.excerpt],
            title: row.excerpt,
            description: row.meta,
            descriptionBelow: true,
            icon: <MessageSquareIcon className={ITEM_ICON_CLASS} />,
            run: async () => {
              await navigate({
                to: "/avalon/$environmentId/$orgId/$chatId",
                params: {
                  environmentId: avalonNewLead.environmentId,
                  orgId: avalonNewLead.orgId,
                  chatId: row.chatId,
                },
                search: { message: row.messageId },
              });
            },
          };
        });

  // Avalon's hits come ranked by the server, so they sit in their own groups after the palette's.
  const avalonGroups = (inView: boolean): CommandPaletteGroup[] =>
    [
      {
        value: "avalon-search",
        label: avalonNarrow ? gt`Work and docs · ${{ avalonNarrow }}` : gt`Work and docs`,
        items: avalonItems(inView),
      },
      {
        value: "avalon-search-messages",
        label: m(AVALON_SEARCH_MESSAGES),
        items: avalonMessageItems(inView),
      },
    ].filter((group) => group.items.length > 0);

  return {
    /** Adds Avalon's commands before workspace focus; over Avalon, narrows both lists in place. */
    addTo: (items: PaletteItem[], recentThreads: unknown[]) => {
      const focus = items.findIndex((item) => item.value.startsWith("action:workspace-focus:"));
      items.splice(focus === -1 ? items.length : focus, 0, ...actionItems);
      if (!inAvalon) return;
      const kept = items
        .filter(
          (item) =>
            (item.value.startsWith("action:avalon-") &&
              item.value !== "action:avalon-switch-list") ||
            (!isInAvalonDesktopWindow() && item.value.startsWith("action:workspace-focus:")) ||
            KEPT_OVER_AVALON.has(item.value),
        )
        .map((item) =>
          item.kind === "action" && item.value === "action:settings"
            ? { ...item, run: async () => openAvalonSettings(router.history) }
            : item,
        )
        // How the app looks comes after everything there is to go to or start.
        .toSorted((left, right) => Number(LOOKS.has(left.value)) - Number(LOOKS.has(right.value)));
      items.splice(0, items.length, ...kept);
      recentThreads.length = 0;
    },
    /**
     * Avalon's search hits; over Avalon no coding threads, projects or app settings in search, and
     * Avalon's own settings open in Avalon's Settings, on the page that holds them and at their row.
     */
    searchInput: (inView: boolean, settingsItems: ReadonlyArray<CommandPaletteActionItem>) =>
      inAvalon
        ? {
            projectSearchItems: [],
            settingsSearchItems: settingsItems.flatMap((item) => {
              const found = avalonSettingFound(item.value.slice(SETTING_VALUE.length));
              if (found === null) return [];
              if (found.target === "avalon-stop" && !ownerLevel && !company) return [];
              const page =
                found.target === "avalon-stop" && !settingsPages.has("agents")
                  ? "company"
                  : found.page;
              if (!settingsPages.has(page)) return [];
              return [
                {
                  ...item,
                  description: gt`Settings · ${{ section: m(AVALON_SETTINGS_PAGE_TITLES[page]) }}`,
                  run: async () =>
                    openAvalonSettings(router.history, page, undefined, found.target),
                },
              ];
            }),
            threadSearchItems: [],
            threadMessageItems: [],
            extraGroups: avalonGroups(inView),
          }
        : { extraGroups: avalonGroups(inView) },
  };
}
