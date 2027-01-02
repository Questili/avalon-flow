import {
  CatchBoundary,
  isNotFound,
  useLocation,
  useRouter,
  useRouterState,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import {
  AVALON_PAGE_FAILED,
  AVALON_RETRY,
  AVALON_READ_COPY,
  AVALON_SERVICE_SLOW,
  avalonConnectionHelp,
} from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_HELP_COPY } from "@t3tools/client-runtime/avalon/avalonHelp";
import { useAvalonDeviceOffline } from "@t3tools/client-runtime/avalon/react/useAvalonConnectionWords";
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
import { Spinner } from "../components/ui/spinner";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { isChunkLoadError } from "../lib/chunkReloadGuard";
import { reportClientError } from "../lib/clientErrorReporting";
import { hasDesktopWindowChrome } from "./avalonDesktopWindow";
import { reloadWhenAppAnswers } from "./avalonFailedReload";
import { AVALON_MAIN_ID } from "./avalonFocus";
import { reloadPage } from "./avalonPageBuild";
import { avalonBusySince } from "./AvalonUpdatedLine";
import { useAvalonOwedReload } from "./useAvalonOwedReload";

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
  const loadedAt = useRouterState({ select: (state) => state.loadedAt });
  // An address with no page is the app's own to answer.
  if (isNotFound(error)) throw error;
  // Afresh for each click on a link: one broken page straight after another keeps this mounted.
  return <FailedLoad key={loadedAt} error={error} />;
}

function FailedLoad({ error }: { readonly error: unknown }) {
  const router = useRouter();
  if (useAvalonOwedReload(error)) return null;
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

/** What failed here is the app's own code, which Avalon Flow's computer may not be the one serving. */
export const useAvalonCodeHelp = () => {
  const offline = useAvalonDeviceOffline();
  return offline ? avalonConnectionHelp(true) : AVALON_SERVICE_SLOW;
};

function FailedActions(props: Failure & { readonly reload?: boolean }) {
  const m = useMessages();
  const help = useAvalonCodeHelp();
  // Not `window.location`: the desktop app's path is always "/".
  const pathname = useLocation({ select: (location) => location.pathname });
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const retryButton = useRef<HTMLButtonElement>(null);
  const [checking, setChecking] = useState<"retry" | "reload" | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  const { asking, tryAgain } = useAvalonTryAgain(props.onRetry);
  const retrying = asking || checking === "retry";
  const busy = retrying || checking === "reload";
  const reload = async (pressed: "retry" | "reload") => {
    if (busy) return;
    setChecking(pressed);
    setUnreachable(false);
    const wentOn = avalonBusySince();
    const answer = await reloadWhenAppAnswers(() => retryButton.current !== null && !wentOn());
    // On a slow line the page stays a while after the reload has begun.
    if (answer !== "reloading") setChecking(null);
    setUnreachable(answer === "unreachable");
  };
  return (
    <>
      {/* Browsers keep a failed import failed until the page reloads. */}
      <Button
        ref={retryButton}
        size="sm"
        aria-busy={retrying}
        aria-disabled={busy}
        onClick={() => {
          if (isChunkLoadError(props.error)) void reload("retry");
          else if (!busy) tryAgain();
        }}
      >
        {retrying ? <Spinner aria-hidden role="presentation" /> : null}
        {m(AVALON_RETRY)}
      </Button>
      {props.reload === true ? (
        <Button
          size="sm"
          variant="outline"
          aria-busy={checking === "reload"}
          aria-disabled={busy}
          // The small file can be out of reach where the app is not, so the person may insist.
          onClick={() => (unreachable && !busy ? reloadPage() : void reload("reload"))}
        >
          {checking === "reload" ? <Spinner aria-hidden role="presentation" /> : null}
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
      {busy ? (
        <span role="status" className="sr-only">
          {m(AVALON_READ_COPY.loading)}
        </span>
      ) : null}
      {unreachable ? (
        <p role="status" className="w-full text-xs text-muted-foreground">
          {m(help)}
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
