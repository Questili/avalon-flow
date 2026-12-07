import { lazy, Suspense, useRef, useState, type ReactNode } from "react";

import {
  dispatchCommandPalette,
  useCommandPaletteMount,
  useCommandPaletteStore,
} from "../commandPaletteStore";
import { ComposerHandleContext } from "../composerHandleContext";
import type { ChatComposerHandle } from "../components/chat/ChatComposer";
import type { CommandPaletteReturnContext } from "../components/CommandPalette.logic";
import { ThreadContextDragGhost } from "../components/chat/ThreadContextDragGhost";
import { CommandDialog } from "../components/ui/command";

const CommandPaletteDialog = lazy(() =>
  import("../components/CommandPalette").then((module) => ({
    default: module.CommandPaletteDialog,
  })),
);

/**
 * T3's command palette around the app. Its shortcuts are live from the start; the palette's own
 * code loads the first time it opens and then stays, so later opens are instant.
 */
export function CommandPalette({ children }: { children: ReactNode }) {
  useCommandPaletteMount();
  const state = useCommandPaletteStore();
  const [opened, setOpened] = useState(state.open);
  if (state.open && !opened) setOpened(true);
  const setOpen = (open: boolean) => dispatchCommandPalette({ _tag: "SetOpen", open });
  const openChildSearch = (mode: "files" | "content", context: CommandPaletteReturnContext) =>
    dispatchCommandPalette({ _tag: "OpenChildSearch", mode, context });
  const composerHandleRef = useRef<ChatComposerHandle | null>(null);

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
          setOpen(open);
        }}
      >
        <div className="contents" inert={state.open}>
          {children}
        </div>
        {opened ? (
          <Suspense fallback={null}>
            <CommandPaletteDialog
              mode={state.mode}
              session={state.session}
              openIntent={state.openIntent}
              setOpen={setOpen}
              openChildSearch={openChildSearch}
              initialContext={state.restoredSearch}
            />
          </Suspense>
        ) : null}
      </CommandDialog>
    </ComposerHandleContext>
  );
}
