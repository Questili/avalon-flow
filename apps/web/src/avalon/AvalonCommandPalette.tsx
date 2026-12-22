import { T, useGT, useMessages } from "gt-react";
import { useRef, useState, type ReactNode } from "react";

import {
  dispatchCommandPalette,
  useCommandPaletteMount,
  useCommandPalettePopupMount,
  useCommandPaletteStore,
} from "../commandPaletteStore";
import { ComposerHandleContext } from "../composerHandleContext";
import type { ChatComposerHandle } from "../components/chat/ChatComposer";
import {
  getCommandPaletteInputPlaceholder,
  type CommandPaletteReturnContext,
} from "../components/CommandPalette.logic";
import { ThreadContextDragGhost } from "../components/chat/ThreadContextDragGhost";
import { Command, CommandDialog, CommandDialogPopup, CommandInput } from "../components/ui/command";
import { avalonLazy, AvalonLazy } from "./AvalonLazy";

const CommandPaletteDialog = avalonLazy(() =>
  import("../components/CommandPalette").then((module) => ({
    default: module.CommandPaletteDialog,
  })),
);

// These frames are the palette on screen too, for the shortcuts that ask whether it is open.
function PopupMounted() {
  useCommandPalettePopupMount();
  return null;
}

/**
 * The palette's search box while its code is still arriving, so the keys typed right after
 * Cmd+K land somewhere and carry into the palette when it draws.
 */
function CommandPaletteOpening(props: {
  readonly query: string;
  readonly onQuery: (query: string) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  return (
    <CommandDialogPopup aria-label={gt`Command palette`} data-command-palette="true">
      <PopupMounted />
      <Command items={[]} value={props.query} onValueChange={props.onQuery}>
        <CommandInput placeholder={getCommandPaletteInputPlaceholder("root", messages)} />
      </Command>
    </CommandDialogPopup>
  );
}

/**
 * The palette's frame for anything but typing a command (files, a search it was asked to open)
 * while its code arrives, or when that code didn't arrive: visible, so the page is never left
 * blocked behind nothing, and closed by Escape like the palette.
 */
function CommandPaletteFrame(props: { readonly children: ReactNode }) {
  const gt = useGT();
  return (
    <CommandDialogPopup aria-label={gt`Command palette`} data-command-palette="true">
      <PopupMounted />
      {props.children}
    </CommandDialogPopup>
  );
}

/**
 * T3's command palette around the app. Its shortcuts are live from the start; the palette's own
 * code loads the first time it opens and then stays, so later opens are instant.
 */
export function CommandPalette({ children }: { children: ReactNode }) {
  useCommandPaletteMount();
  const state = useCommandPaletteStore();
  const [opened, setOpened] = useState(state.open);
  if (state.open && !opened) setOpened(true);
  // Each open is a fresh try at the palette's code, so one that failed offline isn't shown again.
  const [shownOpen, setShownOpen] = useState(state.open);
  const [opens, setOpens] = useState(0);
  if (state.open !== shownOpen) {
    setShownOpen(state.open);
    if (state.open) setOpens(opens + 1);
  }
  // Typed into the opening frame; only the palette session it was typed in starts from it.
  const [early, setEarly] = useState<{ readonly session: number; readonly query: string }>({
    session: -1,
    query: "",
  });
  const typedEarly =
    early.session === state.session && early.query !== ""
      ? { query: early.query, linkedThreadSearch: null }
      : undefined;
  const setOpen = (open: boolean) => dispatchCommandPalette({ _tag: "SetOpen", open });
  const openChildSearch = (mode: "files" | "content", context: CommandPaletteReturnContext) =>
    dispatchCommandPalette({ _tag: "OpenChildSearch", mode, context });
  const composerHandleRef = useRef<ChatComposerHandle | null>(null);
  const submenuEscapeRef = useRef<(() => boolean) | null>(null);

  return (
    <ComposerHandleContext value={composerHandleRef}>
      <ThreadContextDragGhost />
      <CommandDialog
        open={state.open}
        onOpenChange={(open, eventDetails) => {
          // Held Escape emits repeat keydowns; only a fresh press should step back or close.
          if (!open && eventDetails.reason === "escape-key" && eventDetails.event.repeat) {
            eventDetails.cancel();
            return;
          }
          if (!open && eventDetails.reason === "escape-key" && state.mode !== "command") {
            eventDetails.cancel();
            dispatchCommandPalette({ _tag: "BackToCommand" });
            return;
          }
          if (
            !open &&
            eventDetails.reason === "escape-key" &&
            state.mode === "command" &&
            submenuEscapeRef.current?.()
          ) {
            eventDetails.cancel();
            return;
          }
          setOpen(open);
        }}
      >
        <div className="contents" inert={state.open}>
          {children}
        </div>
        {opened ? (
          <AvalonLazy
            key={opens}
            fallback={
              state.mode === "command" && state.openIntent === null ? (
                <CommandPaletteOpening
                  query={early.session === state.session ? early.query : ""}
                  onQuery={(query) => setEarly({ session: state.session, query })}
                />
              ) : (
                <CommandPaletteFrame>
                  <p role="status" className="p-6 text-center text-sm text-muted-foreground">
                    <T>Loading…</T>
                  </p>
                </CommandPaletteFrame>
              )
            }
            Frame={CommandPaletteFrame}
          >
            <CommandPaletteDialog
              mode={state.mode}
              session={state.session}
              openIntent={state.openIntent}
              setOpen={setOpen}
              openChildSearch={openChildSearch}
              initialContext={state.restoredSearch ?? typedEarly}
              submenuEscapeRef={submenuEscapeRef}
            />
          </AvalonLazy>
        ) : null}
      </CommandDialog>
    </ComposerHandleContext>
  );
}
