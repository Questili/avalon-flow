import { kinSpacePlaces } from "@t3tools/client-runtime/kin/engine/places";
import { useAtomValue } from "@effect/atom-react";
import { kinNewSpaceAsk } from "@t3tools/client-runtime/kin/engine/drafts";
import { kinChatListRows } from "@t3tools/client-runtime/kin/kinChatListRows";
import {
  type KinInboxState,
  KIN_WAITING_TITLE,
  selectKinInboxView,
} from "@t3tools/client-runtime/kin/kinInboxModel";
import type { KinPlaces } from "@t3tools/client-runtime/kin/kinPlaces";
import { kinSetUpChief } from "@t3tools/client-runtime/kin/kinSetUp";
import { kinDirectory } from "@t3tools/client-runtime/kin/kinScreenState";
import type { KinSynced } from "@t3tools/client-runtime/kin/kinStreams";
import type { EnvironmentId } from "@t3tools/contracts";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { useNavigate } from "@tanstack/react-router";
import { Option } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
import {
  BellIcon,
  CalendarClockIcon,
  FolderIcon,
  type LucideIcon,
  MessagesSquareIcon,
  PlusIcon,
} from "lucide-react";

import { type CommandPaletteActionItem, ITEM_ICON_CLASS } from "../components/CommandPalette.logic";
import { toastManager } from "../components/ui/toast";
import { engineIcon } from "./engine/engineIcon";
import { kinEngineShownAtom } from "./engine/kinEngineHooks";
import { KinAvatar } from "./KinAvatar";
import { kinClient } from "./kinClient";
import { orderEngineSpaces, useKinEngineNavPrefs } from "./kinEngineNavPrefs";
import { kinPlacesAtom } from "./kinPlacesAtom";
import { KinWorkStateIcon } from "./KinWorkStateIcon";
import { kinHostKeptTarget, useKinHost } from "./useKinHost";
import { useKinOpenAgentChat } from "./useKinOpenChat";
import { kinScheduled } from "./useKinScheduled";

const noPlacesAtom = Atom.make<KinPlaces | null>(null);
const noEngineAtom: ReturnType<typeof kinEngineShownAtom> = Atom.make({ spaces: [], drafts: [] });
const noLeadsAtom: ReturnType<typeof kinClient.leads> = Atom.make(AsyncResult.initial());
const MAX_DIGIT_SHORTCUT = 9;

/**
 * Built-in places (Chats, Files, Waiting on you), then the company's live Spaces in the person's
 * order (with shortcuts matching ⌘1..⌘9), drafts for owners, and Scheduled.
 */
export function useKinPlaceRows(): ReadonlyArray<CommandPaletteActionItem> {
  const navigate = useNavigate();
  const target = kinHostKeptTarget(useKinHost());
  const shown = useAtomValue(target === null ? noPlacesAtom : kinPlacesAtom(target));
  const canSchedule = useAtomValue(
    kinScheduled.listRead.permissionAtom(target?.environmentId ?? null),
  );
  const engine = useAtomValue(target === null ? noEngineAtom : kinEngineShownAtom(target));
  const navPrefs = useKinEngineNavPrefs(target);
  const gt = useGT();

  if (target === null) return [];
  const destinations = shown?.destinations ?? [];
  if (destinations.length === 0 && engine.spaces.length === 0 && engine.drafts.length === 0)
    return [];

  const mod = isMacPlatform(navigator.platform) ? "⌘" : "Ctrl+";
  const hasFiles = destinations.includes("files");
  const ordered = orderEngineSpaces(kinSpacePlaces(engine.spaces), navPrefs.prefs);

  const row = (
    value: string,
    title: string,
    Icon: LucideIcon,
    words: ReadonlyArray<string>,
    run: () => Promise<void>,
    extra?: { readonly description?: string | undefined },
  ): CommandPaletteActionItem => ({
    kind: "action",
    value: `action:kin-${value}`,
    searchTerms: ["kin", ...words],
    title,
    ...(extra?.description === undefined ? {} : { description: extra.description }),
    icon: <Icon className={ITEM_ICON_CLASS} />,
    run,
  });

  const shortcutFor = (position: number) =>
    position <= MAX_DIGIT_SHORTCUT ? `${mod}${position}` : undefined;

  let slot = 1;
  const items: CommandPaletteActionItem[] = [
    row(
      "chats",
      gt`Chats: your agents, rooms and people`,
      MessagesSquareIcon,
      ["go", "open", "chats", "conversations", "messages", "inbox", "agents", "rooms", "people"],
      async () => {
        await navigate({ to: "/kin/$environmentId/$orgId", params: target });
      },
      { description: shortcutFor(slot++) },
    ),
  ];

  if (hasFiles) {
    items.push(
      row(
        "files",
        gt`Files: every document and file, in its folder`,
        FolderIcon,
        [
          "go",
          "open",
          "files",
          "folders",
          "docs",
          "documents",
          "notes",
          "pdf",
          "upload",
          "playbooks",
        ],
        async () => {
          await navigate({ to: "/kin/$environmentId/$orgId/files", params: target });
        },
        { description: shortcutFor(slot++) },
      ),
    );
  }

  items.push(
    row(
      "waiting",
      KIN_WAITING_TITLE,
      BellIcon,
      ["go", "open", "waiting", "inbox", "pending", "questions", "approvals", "attention"],
      async () => {
        await navigate({ to: "/kin/$environmentId/$orgId/waiting", params: target });
      },
      { description: shortcutFor(slot++) },
    ),
  );

  for (const space of ordered.visible) {
    const shortcut = shortcutFor(slot++);
    const description =
      space.paused && shortcut !== undefined
        ? `${gt`Paused`} · ${shortcut}`
        : space.paused
          ? gt`Paused`
          : shortcut;
    items.push(
      row(
        `engine-${space.space}`,
        space.name,
        engineIcon(space.icon),
        [
          "go",
          "open",
          "space",
          space.name,
          ...(space.paused ? ["paused"] : []),
          ...space.spaces[0]!.kinds.flatMap((kind) => [kind.one, kind.many]),
        ],
        async () => {
          await navigate({
            to: "/kin/$environmentId/$orgId/engine/$space",
            params: { ...target, space: space.opens },
          });
        },
        description === undefined ? undefined : { description },
      ),
    );
  }

  // Hidden Spaces stay reachable by name from the palette without consuming a digit shortcut.
  for (const space of ordered.hidden) {
    const description = space.paused ? `${gt`Hidden`} · ${gt`Paused`}` : gt`Hidden`;
    items.push(
      row(
        `engine-${space.space}`,
        space.name,
        engineIcon(space.icon),
        [
          "go",
          "open",
          "space",
          "hidden",
          space.name,
          ...(space.paused ? ["paused"] : []),
          ...space.spaces[0]!.kinds.flatMap((kind) => [kind.one, kind.many]),
        ],
        async () => {
          await navigate({
            to: "/kin/$environmentId/$orgId/engine/$space",
            params: { ...target, space: space.opens },
          });
        },
        { description },
      ),
    );
  }

  // Each part by its own name, straight to its tab.
  for (const part of engine.spaces) {
    if (part.inside === undefined) continue;
    const { name: place } = part.inside;
    items.push(
      row(
        `engine-${part.space}`,
        part.name,
        engineIcon(part.icon),
        ["go", "open", "space", part.name, ...part.kinds.flatMap((kind) => [kind.one, kind.many])],
        async () => {
          await navigate({
            to: "/kin/$environmentId/$orgId/engine/$space",
            params: { ...target, space: part.space },
          });
        },
        { description: gt`In ${{ place }}` },
      ),
    );
  }

  for (const draft of engine.drafts) {
    items.push(
      row(
        `engine-draft-${draft.draftId}`,
        gt`${draft.name} (draft)`,
        engineIcon(draft.icon),
        ["draft", "space", draft.name],
        async () => {
          await navigate({
            to: "/kin/$environmentId/$orgId/engine/$space/draft",
            params: { ...target, space: draft.draftId },
          });
        },
      ),
    );
  }

  if (canSchedule) {
    items.push(
      row(
        "scheduled",
        gt`Scheduled: reminders and repeating agent runs`,
        CalendarClockIcon,
        ["scheduled", "reminders", "remind", "recurring", "repeat", "routine", "pause", "run now"],
        async () => {
          await navigate({ to: "/kin/$environmentId/$orgId/scheduled", params: target });
        },
      ),
    );
  }

  return items;
}

/** Starting a new Space from the command palette when the person has a Chief of staff. */
export function useKinCreateRows(_overKin: boolean): ReadonlyArray<CommandPaletteActionItem> {
  const host = useKinHost();
  const target = kinHostKeptTarget(host);
  const gt = useGT();
  const m = useMessages();
  const openAgentChat = useKinOpenAgentChat();
  const leadsRead = useAtomValue(
    target === null
      ? noLeadsAtom
      : kinClient.leads({ environmentId: target.environmentId, input: { orgId: target.orgId } }),
  );
  const chief = kinSetUpChief(Option.getOrNull(AsyncResult.value(leadsRead))?.leads ?? []);
  if (target === null || chief === null) return [];
  return [
    {
      kind: "action",
      value: "action:kin-new-space",
      searchTerms: ["kin", "new", "add", "create", "space", "build", "track"],
      title: gt`New Space`,
      icon: <PlusIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        const problem = await openAgentChat(
          target.environmentId,
          target.orgId,
          chief.agentId,
          kinNewSpaceAsk(m, ""),
        );
        if (problem !== null) toastManager.add({ type: "error", title: problem });
      },
    },
  ];
}

const noInboxAtom = Atom.make(AsyncResult.initial<KinSynced<KinInboxState>, unknown>()).pipe(
  Atom.withLabel("kin:palette-no-inbox"),
);

/** This person's own chats, by the names their Chats list shows, read only while they search. */
export function useKinChatRows(
  environmentId: EnvironmentId | null,
  searching: boolean,
): ReadonlyArray<CommandPaletteActionItem> {
  const navigate = useNavigate();
  const host = useKinHost();
  const gt = useGT();
  const recordChat = gt({ context: "command palette: a chat about a record" })`Record chat`;
  const inbox = useAtomValue(
    environmentId === null || !searching
      ? noInboxAtom
      : kinClient.inbox({ environmentId, input: {} }),
  );
  if (environmentId === null || inbox._tag !== "Success") return [];
  const rows = kinChatListRows(selectKinInboxView(inbox.value.value), kinDirectory(host));
  return rows.flatMap(({ chat, view }) =>
    view.title === null
      ? []
      : [
          {
            kind: "action" as const,
            value: `action:kin-chat:${chat.chatId}`,
            searchTerms: chat.task === undefined ? [view.title] : [view.title, chat.task.key],
            title: view.title,
            description: chat.task === undefined ? "Chat" : recordChat,
            icon:
              chat.task === undefined ? (
                <KinAvatar avatar={view.avatar} size="xs" />
              ) : (
                <KinWorkStateIcon state={chat.task.state} />
              ),
            run: async () => {
              await navigate({
                to: "/kin/$environmentId/$orgId/$chatId",
                params: {
                  environmentId,
                  orgId: chat.orgId,
                  chatId: chat.chatId,
                },
              });
            },
          },
        ],
  );
}
