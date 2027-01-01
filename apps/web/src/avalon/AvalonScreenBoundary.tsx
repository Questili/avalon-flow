import {
  CatchBoundary,
  isNotFound,
  useLocation,
  useRouter,
  useRouterState,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import {
  AVALON_CHECK_CONNECTION,
  AVALON_PAGE_FAILED,
  AVALON_RETRY,
} from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_HELP_COPY } from "@t3tools/client-runtime/avalon/avalonHelp";
import { useAvalonTryAgain } from "@t3tools/client-runtime/avalon/react/useAvalonTryAgain";
import { T, useMessages } from "gt-react";
import { useRef, useState, type ReactNode } from "react";

import { APP_DISPLAY_NAME, APP_VERSION } from "../branding";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Empty, EmptyContent } from "../components/ui/empty";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { isChunkLoadError } from "../lib/chunkReloadGuard";
import { appOriginReachable } from "../lib/chunkReloadGuard.avalon";
import { reportClientError } from "../lib/clientErrorReporting";
import { hasDesktopWindowChrome } from "./avalonDesktopWindow";
import { AVALON_MAIN_ID } from "./avalonFocus";
import { reloadPage } from "./avalonPageBuild";

/**
 * One Avalon page that breaks while drawing, or whose code didn't arrive, says so in its own
 * place, and the sidebar, the chats and every other page stay. Going anywhere else clears it, as
 * it does the router's own boundary.
 */
export function AvalonScreenBoundary(props: {
  /** The whole page beside the sidebar, whose bar also moves the desktop app's window. */
  readonly page?: boolean;
  readonly children: ReactNode;
}) {
  const loadedAt = useRouterState({ select: (state) => state.loadedAt });
  return (
    <CatchBoundary
      getResetKey={() => loadedAt}
      errorComponent={props.page === true ? FailedPage : FailedPart}
      onCatch={(error) => {
        if (!isNotFound(error) && !isChunkLoadError(error))
          reportClientError("react.error_boundary", error);
      }}
    >
      {props.children}
    </CatchBoundary>
  );
}

function FailedPart({ error }: ErrorComponentProps) {
  const router = useRouter();
  // An address with no page is the app's own to answer.
  if (isNotFound(error)) throw error;
  return <AvalonScreenFailed error={error} onRetry={() => void router.invalidate()} />;
}

function FailedPage(props: ErrorComponentProps) {
  return (
    <>
      <WorkspacePageHeader electron={hasDesktopWindowChrome} />
      <FailedPart {...props} />
    </>
  );
}

interface Failure {
  readonly error: unknown;
  readonly onRetry: () => void;
}

export function AvalonScreenFailed(props: Failure) {
  const m = useMessages();
  const place = useRef<HTMLDivElement>(null);
  // The button goes with the message, so the keyboard waits at the start of what replaces them.
  const retry = () => {
    const from = place.current;
    if (from?.contains(document.activeElement) === true)
      (
        from.closest<HTMLElement>('[role="dialog"]') ?? document.getElementById(AVALON_MAIN_ID)
      )?.focus();
    props.onRetry();
  };
  return (
    <Empty ref={place} role="alert" size="compact">
      <h2 className="text-sm text-foreground">{m(AVALON_PAGE_FAILED)}</h2>
      <EmptyContent>
        <div className="flex flex-wrap justify-center gap-2">
          <FailedActions error={props.error} onRetry={retry} reload />
        </div>
      </EmptyContent>
    </Empty>
  );
}

/** A dialog that broke says so where it would have been, over the page it was opened from. */
export function AvalonDialogFailed(props: Failure & { readonly onDismiss: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onDismiss())}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <T>This couldn’t open.</T>
          </DialogTitle>
        </DialogHeader>
        <DialogFooter>
          <FailedActions error={props.error} onRetry={props.onRetry} />
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function FailedActions(props: Failure & { readonly reload?: boolean }) {
  const m = useMessages();
  // Not `window.location`: the desktop app's path is always "/".
  const pathname = useLocation({ select: (location) => location.pathname });
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const [unreachable, setUnreachable] = useState(false);
  const { asking, tryAgain } = useAvalonTryAgain(props.onRetry);
  const reload = async () => {
    const reachable = await appOriginReachable();
    setUnreachable(!reachable);
    if (reachable) reloadPage();
  };
  return (
    <>
      {/* Browsers keep a failed import failed until the page reloads. */}
      <Button
        size="sm"
        aria-busy={asking}
        aria-disabled={asking}
        onClick={isChunkLoadError(props.error) ? () => void reload() : tryAgain}
      >
        {m(AVALON_RETRY)}
      </Button>
      {props.reload === true ? (
        <Button size="sm" variant="outline" onClick={() => void reload()}>
          <T>Reload app</T>
        </Button>
      ) : null}
      <Button
        size="sm"
        variant="outline"
        onClick={() => copyToClipboard(failureDetails(props.error, pathname))}
      >
        {m(isCopied ? AVALON_HELP_COPY.copied : AVALON_HELP_COPY.copy)}
      </Button>
      {unreachable ? (
        <p role="status" className="w-full text-xs text-muted-foreground">
          {m(AVALON_CHECK_CONNECTION)}
        </p>
      ) : null}
    </>
  );
}

/** English, for whoever helps. The path alone, so nothing in the address's query is copied. */
function failureDetails(error: unknown, pathname: string): string {
  const lines = [`${APP_DISPLAY_NAME} ${APP_VERSION}`, `Path: ${pathname}`, ""];
  const seen = new Set<unknown>();
  for (let at = error; at !== undefined && !seen.has(at);) {
    seen.add(at);
    lines.push(at instanceof Error ? (at.stack ?? at.message) : String(at));
    at = at instanceof Error ? at.cause : undefined;
  }
  return lines.join("\n");
}
