import {
  CatchBoundary,
  isNotFound,
  useLocation,
  useRouter,
  useRouterState,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { forgetIdleAvalonReads } from "@t3tools/client-runtime/avalon/avalonAccess";
import { AVALON_PAGE_FAILED, AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_HELP_COPY } from "@t3tools/client-runtime/avalon/avalonHelp";
import { T, useMessages } from "gt-react";
import type { ReactNode } from "react";

import { APP_DISPLAY_NAME, APP_VERSION } from "../branding";
import { Button } from "../components/ui/button";
import { Empty, EmptyContent } from "../components/ui/empty";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { isChunkLoadError } from "../lib/chunkReloadGuard";
import { reportClientError } from "../lib/clientErrorReporting";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { hasDesktopWindowChrome } from "./avalonDesktopWindow";

/** What the app's own error page answers: code an update replaced, and an address with no page. */
const isAppError = (error: unknown) => isChunkLoadError(error) || isNotFound(error);

/**
 * One Avalon page that breaks while drawing says so in its own place, and the sidebar, the chats
 * and every other page stay. Going anywhere else clears it, as it does the router's own boundary.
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
        if (!isAppError(error)) reportClientError("react.error_boundary", error);
      }}
    >
      {props.children}
    </CatchBoundary>
  );
}

function FailedPart({ error }: ErrorComponentProps) {
  const router = useRouter();
  if (isAppError(error)) throw error;
  const retry = () => {
    forgetIdleAvalonReads(appAtomRegistry);
    void router.invalidate();
  };
  return <AvalonScreenFailed error={error} onRetry={retry} />;
}

function FailedPage(props: ErrorComponentProps) {
  return (
    <>
      <WorkspacePageHeader electron={hasDesktopWindowChrome} />
      <FailedPart {...props} />
    </>
  );
}

export function AvalonScreenFailed(props: {
  readonly error: unknown;
  readonly onRetry: () => void;
}) {
  const m = useMessages();
  // Not `window.location`: the desktop app's path is always "/".
  const pathname = useLocation({ select: (location) => location.pathname });
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <Empty role="alert" size="compact">
      <p className="text-sm text-foreground">{m(AVALON_PAGE_FAILED)}</p>
      <EmptyContent>
        <div className="flex flex-wrap justify-center gap-2">
          <Button size="sm" onClick={props.onRetry}>
            {m(AVALON_RETRY)}
          </Button>
          <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
            <T>Reload app</T>
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => copyToClipboard(failureDetails(props.error, pathname))}
          >
            {m(isCopied ? AVALON_HELP_COPY.copied : AVALON_HELP_COPY.copy)}
          </Button>
        </div>
      </EmptyContent>
    </Empty>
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
