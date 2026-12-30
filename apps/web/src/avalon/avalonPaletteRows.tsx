import { avalonSpaceOrigin } from "@t3tools/client-runtime/avalon/engine/changeCopy";
import { avalonSpacePlaces } from "@t3tools/client-runtime/avalon/engine/places";
import { useAtomValue } from "@effect/atom-react";
import { AVALON_READY_MADE_COPY } from "@t3tools/client-runtime/avalon/engine/readyMade";
import { avalonChatListRows } from "@t3tools/client-runtime/avalon/avalonChatListRows";
import { AVALON_HOME } from "@t3tools/client-runtime/avalon/avalonHome";
import {
  type AvalonInboxState,
  selectAvalonInboxView,
} from "@t3tools/client-runtime/avalon/avalonInboxModel";
import { avalonSetUpChief } from "@t3tools/client-runtime/avalon/avalonSetUp";
import { avalonDirectory } from "@t3tools/client-runtime/avalon/avalonScreenState";
import type { AvalonSynced } from "@t3tools/client-runtime/avalon/avalonStreams";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useGT, useMessages } from "gt-react";
import { BellIcon, CalendarClockIcon, FolderIcon, type LucideIcon, PlusIcon } from "lucide-react";

import { type CommandPaletteActionItem, ITEM_ICON_CLASS } from "../components/CommandPalette.logic";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { engineIcon } from "./engine/engineIcon";
import { avalonEngineShownAtom } from "./engine/avalonEngineHooks";
import { AvalonAvatar } from "./AvalonAvatar";
import { avalonClient } from "./avalonClient";
import { orderEngineSpaces, useAvalonEngineNavPrefs } from "./avalonEngineNavPrefs";
import { avalonNewSpaceAtom } from "./avalonNavSpaces";
import { avalonOwnerLevelHereAtom } from "./avalonPlacesAtom";
import { AvalonWorkStateIcon } from "./AvalonWorkStateIcon";
import { avalonHostKeptTarget, useAvalonHost } from "./useAvalonHost";
import { avalonScheduled } from "./useAvalonScheduled";

const noEngineAtom: ReturnType<typeof avalonEngineShownAtom> = Atom.make({
  spaces: [],
  drafts: [],
});
const noLeadsAtom: ReturnType<typeof avalonClient.leads> = Atom.make(AsyncResult.initial());
const MAX_DIGIT_SHORTCUT = 9;

/**
 * Built-in places (Notifications, Files), then the company's live Spaces in the person's
 * order (with shortcuts matching ⌘1..⌘9), drafts for owners, and Scheduled.
 */
export function useAvalonPlaceRows(): ReadonlyArray<CommandPaletteActionItem> {
  const navigate = useNavigate();
  const target = avalonHostKeptTarget(useAvalonHost());
  const canSchedule = useAtomValue(
    avalonScheduled.listRead.permissionAtom(target?.environmentId ?? null),
  );
  const engine = useAtomValue(target === null ? noEngineAtom : avalonEngineShownAtom(target));
  const navPrefs = useAvalonEngineNavPrefs(target);
  const gt = useGT();
  const m = useMessages();

  if (target === null) return [];

  const mod = isMacPlatform(navigator.platform) ? "⌘" : "Ctrl+";
  const ordered = orderEngineSpaces(avalonSpacePlaces(engine.spaces), navPrefs.prefs);

  const row = (
    value: string,
    title: string,
    Icon: LucideIcon,
    words: ReadonlyArray<string>,
    run: () => Promise<void>,
    extra?: { readonly description?: string | undefined },
  ): CommandPaletteActionItem => ({
    kind: "action",
    value: `action:avalon-${value}`,
    searchTerms: ["avalon", ...words],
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
      "home",
      m(AVALON_HOME.title),
      BellIcon,
      [
        "go",
        "open",
        "home",
        "waiting",
        "inbox",
        "pending",
        "questions",
        "approvals",
        "attention",
        "updates",
        "notifications",
      ],
      async () => {
        await navigate({ to: "/avalon/$environmentId/$orgId", params: target });
      },
      { description: shortcutFor(slot++) },
    ),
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
        await navigate({ to: "/avalon/$environmentId/$orgId/files", params: target });
      },
      { description: shortcutFor(slot++) },
    ),
  ];

  for (const space of ordered.visible) {
    const shortcut = shortcutFor(slot++);
    const origin = avalonSpaceOrigin(
      m,
      space.spaces.find((one) => one.space === space.space)?.readyMade,
    );
    const description =
      [space.paused ? gt`Paused` : origin, shortcut].filter(Boolean).join(" · ") || undefined;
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
            to: "/avalon/$environmentId/$orgId/engine/$space",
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
            to: "/avalon/$environmentId/$orgId/engine/$space",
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
            to: "/avalon/$environmentId/$orgId/engine/$space",
            params: { ...target, space: part.space },
          });
        },
        { description: gt`In ${{ place }}` },
      ),
    );
  }

  for (const draft of engine.drafts) {
    if (draft.changes) continue;
    items.push(
      row(
        `engine-draft-${draft.draftId}`,
        gt`${draft.name} (not live yet)`,
        engineIcon(draft.icon),
        ["draft", "space", draft.name],
        async () => {
          await navigate({
            to: "/avalon/$environmentId/$orgId/engine/$space/draft",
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
          await navigate({ to: "/avalon/$environmentId/$orgId/scheduled", params: target });
        },
      ),
    );
  }

  return items;
}

const notOwnerAtom = Atom.make(false).pipe(Atom.withLabel("avalon:palette-not-owner"));

/** New Space, from the command palette. */
export function useAvalonCreateRows(_overAvalon: boolean): ReadonlyArray<CommandPaletteActionItem> {
  const target = avalonHostKeptTarget(useAvalonHost());
  const m = useMessages();
  const owner = useAtomValue(
    target === null ? notOwnerAtom : avalonOwnerLevelHereAtom(target.environmentId),
  );
  const leadsRead = useAtomValue(
    target === null
      ? noLeadsAtom
      : avalonClient.leads({ environmentId: target.environmentId, input: { orgId: target.orgId } }),
  );
  const chief = avalonSetUpChief(Option.getOrNull(AsyncResult.value(leadsRead))?.leads ?? []);
  if (target === null || (!owner && chief === null)) return [];
  return [
    {
      kind: "action",
      value: "action:avalon-new-space",
      searchTerms: ["avalon", "new", "add", "create", "space", "build", "track"],
      title: m(AVALON_READY_MADE_COPY.newSpace),
      icon: <PlusIcon className={ITEM_ICON_CLASS} />,
      run: async () => appAtomRegistry.set(avalonNewSpaceAtom, target),
    },
  ];
}

const noInboxAtom = Atom.make(AsyncResult.initial<AvalonSynced<AvalonInboxState>, unknown>()).pipe(
  Atom.withLabel("avalon:palette-no-inbox"),
);

/** This person's own chats, by the names their Chats list shows, read only while they search. */
export function useAvalonChatRows(
  environmentId: EnvironmentId | null,
  searching: boolean,
): ReadonlyArray<CommandPaletteActionItem> {
  const navigate = useNavigate();
  const host = useAvalonHost();
  const gt = useGT();
  const recordChat = gt({ context: "command palette: a chat about a record" })`Record chat`;
  const inbox = useAtomValue(
    environmentId === null || !searching
      ? noInboxAtom
      : avalonClient.inbox({ environmentId, input: {} }),
  );
  if (environmentId === null || inbox._tag !== "Success") return [];
  const rows = avalonChatListRows(selectAvalonInboxView(inbox.value.value), avalonDirectory(host));
  return rows.flatMap(({ chat, view }) =>
    view.title === null
      ? []
      : [
          {
            kind: "action" as const,
            value: `action:avalon-chat:${chat.chatId}`,
            searchTerms: chat.task === undefined ? [view.title] : [view.title, chat.task.key],
            title: view.title,
            description: chat.task === undefined ? "Chat" : recordChat,
            icon:
              chat.task === undefined ? (
                <AvalonAvatar avatar={view.avatar} size="xs" />
              ) : (
                <AvalonWorkStateIcon state={chat.task.state} />
              ),
            run: async () => {
              await navigate({
                to: "/avalon/$environmentId/$orgId/$chatId",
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
