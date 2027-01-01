import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_BUSY,
  AVALON_HOST_OFFLINE,
  AVALON_READ_COPY,
  AVALON_RETRY,
  avalonFailure,
} from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_SEARCH,
  AVALON_SEARCH_LIMIT,
  AVALON_SEARCH_MESSAGES,
  avalonSearchHit,
  avalonSearchMessageRow,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import { AVALON_GUIDE_COPY } from "@t3tools/client-runtime/avalon/avalonGuides";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { AVALON_MEMORY_ENTRY_SUMMARY } from "@t3tools/client-runtime/avalon/avalonMemoryScreen";
import { AvalonDocSectionId } from "@t3tools/contracts/avalonChat";
import { AvalonRecordKey } from "@t3tools/contracts/avalonWork";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { AVALON_SCREEN_COPY } from "@t3tools/client-runtime/avalon/avalonScreenCopy";
import { useAvalonSlowRefresh } from "@t3tools/client-runtime/avalon/react/useAvalonSlowRefresh";
import { useGT, useMessages } from "gt-react";
import {
  BookOpenIcon,
  BotIcon,
  BrainIcon,
  FileTextIcon,
  MessageSquareIcon,
  MessagesSquareIcon,
  ScrollTextIcon,
  SearchIcon,
  UserRoundPlusIcon,
  UsersIcon,
} from "lucide-react";

import {
  type CommandPaletteActionItem,
  type CommandPaletteGroup,
  type CommandPaletteSubmenuItem,
  ITEM_ICON_CLASS,
} from "../components/CommandPalette.logic";
import { useAvalonEnginePalette } from "./engine/useEnginePalette";
import { Spinner } from "../components/ui/spinner";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAvalonPaletteAgents, useOpenAvalonAgentPage } from "./avalonAgentPageLink";
import { avalonClient } from "./avalonClient";
import { isInAvalonDesktopWindow } from "./avalonDesktopWindow";
import { avalonListShownAt, avalonReturnHref } from "./avalonListSwitch";
import {
  avalonNewLeadTarget,
  noAvalonLeadPermissionAtom,
  openAvalonLeadForm,
} from "./AvalonNewLeadButton";
import { useAvalonChatRows, useAvalonCreateRows, useAvalonPlaceRows } from "./avalonPaletteRows";
import { AVALON_FILES_PATH } from "./avalonPlaceSearch";
import { openAvalonSettings } from "./avalonSettingsAddress";
import { avalonTeamAddRequestAtom } from "./avalonTeamForm";
import { useAvalonPaletteHits } from "./useAvalonDocs";
import { useAvalonHost } from "./useAvalonHost";
import { useAvalonListSwitch } from "./useAvalonListSwitch";
import { useAvalonSettingsReach } from "./useAvalonSettingsReach";
import { useAvalonSettingsRows } from "./useAvalonSettingsRows";

type PaletteItem = CommandPaletteActionItem | CommandPaletteSubmenuItem;
// The palette's own commands Avalon keeps; not its theme editor.
const LOOKS = new Set(["action:change-theme", "action:change-appearance"]);
const KEPT_OVER_AVALON = new Set(["action:settings", ...LOOKS]);

/** What Avalon is asked for: nothing for a command filter or a single letter. */
const avalonPaletteQuery = (query: string) => {
  const text = query.trim();
  return query.startsWith(">") || text.length < 2 ? "" : text;
};

/**
 * Avalon Flow's part of the command palette: built-in places, live Spaces, chats, agents, files
 * and messages, and over Avalon Flow's own pages the palette narrowed to them.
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
  const avalonHost = useAvalonHost();
  const avalonNewLead = avalonNewLeadTarget(avalonHost);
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
  const canManageAvalonTeam = useAtomValue(
    avalonNewLead === null
      ? noAvalonLeadPermissionAtom
      : avalonClient.inviteCreate.permissionAtom(avalonNewLead.environmentId),
  );
  const settingsRows = useAvalonSettingsRows(useAvalonSettingsReach());
  const avalonAgents = useAvalonPaletteAgents(avalonNewLead, canCreateAvalonLead);
  const avalonChatRows = useAvalonChatRows(
    avalonNewLead?.environmentId ?? null,
    !input.isActionsOnly && input.query.trim() !== "",
  );
  const openAvalonAgentPage = useOpenAvalonAgentPage();
  const avalonWords = avalonPaletteQuery(input.query);
  const avalonSearch = useAvalonPaletteHits(avalonNewLead, avalonWords);
  const { hits: avalonHits, messages: avalonMessages, memoryMissed, moreMessages } = avalonSearch;
  const avalonEnginePalette = useAvalonEnginePalette({
    target: avalonNewLead,
    pathname: input.pathname,
    query: avalonWords,
    enabled: avalonNewLead !== null,
  });

  const actionItems: PaletteItem[] = [...avalonPlaceRows];

  // Only the way back into Avalon Flow: it doesn't offer the coding threads.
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
        await navigate({ href: avalonReturnHref() });
        openAvalonLeadForm(avalonNewLead);
      },
    });
  }

  actionItems.push(...avalonCreateRows, ...avalonEnginePalette.addItems, ...avalonChatRows);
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
      title: AVALON_MEMORY_ENTRY_SUMMARY,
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
  // Records come from their Spaces, in `avalonEnginePalette`.
  const avalonItems = (inView: boolean): CommandPaletteActionItem[] =>
    avalonNewLead === null || inView
      ? []
      : avalonHits.flatMap((raw) => {
          const hit = avalonSearchHit(raw);
          const Icon = hit.kind === "docs" ? FileTextIcon : BrainIcon;
          return [
            {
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
                if (hit.kind === "memory")
                  openAvalonSettings(router.history, "memory", { find: hit.title });
                else
                  await navigate({
                    to: AVALON_FILES_PATH,
                    params: {
                      environmentId: avalonNewLead.environmentId,
                      orgId: avalonNewLead.orgId,
                    },
                    search: {
                      doc: AvalonRecordKey.make(hit.key),
                      ...(hit.section === null
                        ? {}
                        : { section: AvalonDocSectionId.make(hit.section.id) }),
                    },
                  });
              },
            },
          ];
        });

  // Its page has a search of its own, so the row leads there.
  const memoryItems = (inView: boolean): CommandPaletteActionItem[] =>
    inView || !memoryMissed
      ? []
      : [
          {
            kind: "action",
            value: "avalon-hit:memory-missed",
            searchTerms: [input.query],
            title: m(AVALON_SEARCH.memoryMissed),
            icon: <BrainIcon className={ITEM_ICON_CLASS} />,
            run: async () => {
              openAvalonSettings(router.history, "memory", {
                find: avalonPaletteQuery(input.query),
              });
            },
          },
        ];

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

  const searches = [avalonSearch, avalonEnginePalette];
  const link = avalonHostLink(avalonHost);
  const probe = avalonHost._tag === "host" ? avalonHost.probe._tag : null;
  // No company to ask yet: still connecting, or an Avalon that hasn't said who is here.
  const arriving =
    avalonNewLead === null &&
    inAvalon &&
    (link === "connecting" || (link === "connected" && probe === "pending"));
  const looking =
    avalonWords !== "" && (arriving || searches.some(({ stands }) => stands._tag === "looking"));
  // Tries to connect can come most of a minute apart, and nobody should read "Searching…" that long.
  const slow = useAvalonSlowRefresh(looking);

  // The palette calls an empty list a search that matched nothing, so one that is still looking or
  // couldn't look says so as a row of its own.
  const standingItem = (): CommandPaletteActionItem | null => {
    const row = (title: string, more: Partial<CommandPaletteActionItem> = {}) => ({
      kind: "action" as const,
      value: "avalon-hit:standing",
      searchTerms: [input.query],
      title,
      icon: <SearchIcon className={ITEM_ICON_CLASS} />,
      disabled: true,
      run: async () => {},
      ...more,
    });
    if (avalonWords === "") return null;
    if (looking && !(slow && arriving))
      return row(m(slow ? AVALON_READ_COPY.slow : AVALON_SEARCH.looking), {
        icon: <Spinner size="sm" tone="muted" />,
      });
    if (avalonNewLead === null) {
      if (!inAvalon) return null;
      if (arriving || probe === "error")
        return row(m(AVALON_SEARCH.failed), { description: m(AVALON_BUSY) });
      const unreachable = avalonHost._tag === "none" && avalonHost.unreachable === true;
      return link === "offline" && (probe !== null || unreachable)
        ? row(m(AVALON_SEARCH.failed), { description: m(AVALON_HOST_OFFLINE) })
        : null;
    }
    const failed = searches.flatMap(({ stands, retry }) =>
      stands._tag === "failed"
        ? [{ why: avalonFailure(stands.cause, "", undefined, m), retry }]
        : [],
    );
    const again = failed.filter(({ why }) => why.retry);
    const said = again[0] ?? failed[0];
    if (said === undefined) return null;
    const missed =
      failed.length === searches.length
        ? AVALON_SEARCH.failed
        : avalonSearch.stands._tag === "failed"
          ? AVALON_SEARCH.filesFailed
          : AVALON_SEARCH.spacesFailed;
    return row(m(missed), {
      description: said.why.text.trim(),
      descriptionBelow: true,
      ...(again.length === 0
        ? {}
        : {
            disabled: false,
            keepOpen: true,
            titleTrailingContent: (
              <span className="shrink-0 text-xs font-medium">{m(AVALON_RETRY)}</span>
            ),
            run: async () => {
              for (const { retry } of again) retry();
            },
          }),
    });
  };
  const standing = standingItem();

  const avalonGroups = (inView: boolean): CommandPaletteGroup[] =>
    [
      ...(inView || avalonEnginePalette.searchGroup === null
        ? []
        : [avalonEnginePalette.searchGroup]),
      {
        value: "avalon-search",
        label: avalonNarrow ? gt`Files and memory · ${{ avalonNarrow }}` : gt`Files and memory`,
        items: [...avalonItems(inView), ...memoryItems(inView)],
      },
      {
        value: "avalon-search-messages",
        label: m(AVALON_SEARCH_MESSAGES),
        items: [
          ...avalonMessageItems(inView),
          ...(inView || moreMessages === undefined
            ? []
            : [
                {
                  kind: "action" as const,
                  value: "avalon-hit:more-messages",
                  title: m(AVALON_SCREEN_COPY.showOlderMessages),
                  searchTerms: [input.query],
                  keepOpen: true,
                  icon: <MessageSquareIcon className={ITEM_ICON_CLASS} />,
                  run: moreMessages,
                },
              ]),
        ],
      },
      {
        value: "avalon-search-standing",
        label: "",
        items: inView || standing === null ? [] : [standing],
      },
    ].filter((group) => group.items.length > 0);

  return {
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
        .toSorted((left, right) => Number(LOOKS.has(left.value)) - Number(LOOKS.has(right.value)));
      items.splice(0, items.length, ...kept);
      recentThreads.length = 0;
    },
    searchInput: (inView: boolean) =>
      inAvalon
        ? {
            projectSearchItems: [],
            settingsSearchItems: settingsRows.map((row) => ({
              ...row,
              description: gt`Settings · ${{ section: row.description }}`,
            })),
            threadSearchItems: [],
            threadMessageItems: [],
            extraGroups: avalonGroups(inView),
          }
        : { extraGroups: avalonGroups(inView) },
  };
}
