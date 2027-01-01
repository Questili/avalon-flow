import { forgetIdleAvalonReads } from "@t3tools/client-runtime/avalon/avalonAccess";
import { AVALON_CHECK_CONNECTION } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useMessages, T, useGT } from "gt-react";
import {
  Component,
  createElement,
  lazy,
  Suspense,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";

import { Button } from "../components/ui/button";
import { isChunkLoadError } from "../lib/chunkReloadGuard";
import { reportClientError } from "../lib/clientErrorReporting";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { AvalonPageLine } from "./AvalonPageLine";
import { AvalonScreenFailed } from "./AvalonScreenBoundary";

/** Parts whose code failed to arrive, each able to ask for it again. */
const failedParts = new Set<() => void>();

const askFailedPartsAgain = () => {
  for (const fresh of failedParts) fresh();
  failedParts.clear();
};

/** A part from `avalonLazy`; `load` fetches its code ahead of the first render. */
export type AvalonLazyPart<C> = C & { readonly load: () => Promise<unknown> };

/**
 * `React.lazy` that can ask for its code again: React keeps a failed lazy component failed, so a
 * part whose code didn't arrive (offline, say) gets a fresh one when its `AvalonLazy` retries. Once
 * the code is here it renders the part directly: React holds a suspended part back ~300 ms.
 */
export function avalonLazy<C extends ComponentType<never>>(
  load: () => Promise<{ default: C }>,
): AvalonLazyPart<C> {
  // React's own types take any component here; the part's props come back typed as `C`'s.
  const loadPart = load as unknown as () => Promise<{ default: ComponentType<object> }>;
  let loading: Promise<{ default: ComponentType<object> }> | null = null;
  const start = () =>
    (loading ??= loadPart().then(
      (module) => {
        part.loaded = module.default;
        return module;
      },
      (error: unknown) => {
        loading = null;
        failedParts.add(fresh);
        throw error;
      },
    ));
  const part: PartState = { loaded: null, current: lazy(start) };
  const fresh = () => {
    part.current = lazy(start);
  };
  const AvalonLazyPart = (props: object) => createElement(AvalonLazyMount, { part, props });
  AvalonLazyPart.load = () => start().catch(() => undefined);
  return AvalonLazyPart as unknown as AvalonLazyPart<C>;
}

interface PartState {
  loaded: ComponentType<object> | null;
  current: ComponentType<object>;
}

// Each mount keeps the type it started with: switching from the lazy to the loaded component on a
// later render would remount the part. A retry or a reopen mounts afresh (see `AvalonLazy`).
function AvalonLazyMount(props: { readonly part: PartState; readonly props: object }) {
  const [type] = useState(() => props.part.loaded ?? props.part.current);
  return createElement(type, props.props);
}

type Shape = "line" | "compact" | "block";

interface BoundaryProps {
  readonly children: ReactNode;
  readonly shape: Shape;
  readonly onRetry: () => void;
  readonly onDismiss: (() => void) | undefined;
  readonly Frame: ComponentType<{ readonly children: ReactNode }> | undefined;
}

/**
 * Catches code that failed to arrive. A part over the page (one with a Dismiss, or a modal's
 * `Frame`) also keeps its own render error, which would otherwise take the page under it; any
 * other part's goes on to the page's boundary.
 */
class AvalonLazyBoundary extends Component<BoundaryProps, { readonly error: unknown }> {
  override state: { readonly error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  private keeps(error: unknown) {
    const { onDismiss, Frame } = this.props;
    return isChunkLoadError(error) || onDismiss !== undefined || Frame !== undefined;
  }

  override componentDidCatch(error: unknown) {
    if (this.keeps(error) && !isChunkLoadError(error))
      reportClientError("react.error_boundary", error);
  }

  override render() {
    const { error } = this.state;
    if (error === null) return this.props.children;
    if (!this.keeps(error)) throw error;
    const broke = !isChunkLoadError(error);
    const { shape, onDismiss, Frame } = this.props;
    const onRetry = () => {
      if (broke) forgetIdleAvalonReads(appAtomRegistry);
      this.props.onRetry();
    };
    const dismiss = () => {
      onDismiss?.();
      askFailedPartsAgain();
      this.setState({ error: null });
    };
    const failure =
      shape === "compact" ? (
        <AvalonLazyFailedButton onRetry={onRetry} />
      ) : shape === "line" ? (
        <AvalonLazyFailedLine
          broke={broke}
          onRetry={onRetry}
          onDismiss={onDismiss ? dismiss : null}
        />
      ) : broke ? (
        <AvalonScreenFailed error={error} onRetry={onRetry} />
      ) : (
        <AvalonLazyFailedBlock onRetry={onRetry} />
      );
    return Frame === undefined ? failure : <Frame>{failure}</Frame>;
  }
}

/**
 * A part that loads on first open. If its code can't arrive it shows a local "didn't load" whose
 * Try again asks for that part alone, never a reload, so the page keeps working offline: `line`
 * for dialogs (Dismiss calls `onDismiss`), `compact` for a toolbar button, else in its place.
 */
export function AvalonLazy(props: {
  readonly children: ReactNode;
  readonly fallback: ReactNode;
  readonly line?: boolean;
  readonly compact?: boolean;
  readonly onDismiss?: () => void;
  readonly Frame?: ComponentType<{ readonly children: ReactNode }>;
}) {
  // A part that failed before is asked for again when it next shows (a dialog closed and
  // reopened once back online), not left showing the old failure.
  const [attempt, setAttempt] = useState(() => {
    askFailedPartsAgain();
    return 0;
  });
  return (
    <AvalonLazyBoundary
      key={attempt}
      shape={props.compact ? "compact" : props.line ? "line" : "block"}
      onRetry={() => {
        askFailedPartsAgain();
        setAttempt(attempt + 1);
      }}
      onDismiss={props.onDismiss}
      Frame={props.Frame}
    >
      <Suspense fallback={props.fallback}>{props.children}</Suspense>
    </AvalonLazyBoundary>
  );
}

function RetryLabel() {
  const gt = useGT();
  // oxlint-disable-next-line t3code/avalon-failure-words -- AVALON_RETRY translated; this part's code got no answer
  return gt`Try again`;
}

function AvalonLazyFailedButton(props: { readonly onRetry: () => void }) {
  const m = useMessages();
  return (
    <Button size="sm" variant="outline" onClick={props.onRetry} title={m(AVALON_CHECK_CONNECTION)}>
      <RetryLabel />
    </Button>
  );
}

function AvalonLazyFailedLine(props: {
  /** It arrived and then broke, so the connection is not what to check. */
  readonly broke: boolean;
  readonly onRetry: () => void;
  readonly onDismiss: (() => void) | null;
}) {
  const m = useMessages();
  return (
    <AvalonPageLine>
      {props.broke ? (
        <T>This couldn’t open.</T>
      ) : (
        <>
          <T>This didn't load.</T> {m(AVALON_CHECK_CONNECTION)}
        </>
      )}{" "}
      <Button size="xs" variant="outline" onClick={props.onRetry}>
        <RetryLabel />
      </Button>{" "}
      {props.onDismiss === null ? null : (
        <Button size="xs" variant="ghost" onClick={props.onDismiss}>
          <T>Dismiss</T>
        </Button>
      )}
    </AvalonPageLine>
  );
}

function AvalonLazyFailedBlock(props: { readonly onRetry: () => void }) {
  const m = useMessages();
  return (
    <div role="status" className="flex flex-col items-center gap-3 p-6 text-center text-sm">
      <p className="text-muted-foreground">
        <T>This didn't load.</T> {m(AVALON_CHECK_CONNECTION)}
      </p>
      <Button size="sm" variant="outline" onClick={props.onRetry}>
        <RetryLabel />
      </Button>
    </div>
  );
}
