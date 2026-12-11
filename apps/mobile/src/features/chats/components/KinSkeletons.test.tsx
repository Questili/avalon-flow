import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

type MockProps = {
  readonly children?: ReactNode;
  readonly className?: string;
  readonly accessible?: boolean;
  readonly accessibilityRole?: string;
  readonly accessibilityLabel?: string;
  readonly importantForAccessibility?: string;
  readonly accessibilityElementsHidden?: boolean;
  readonly onPress?: () => void;
  readonly label?: string;
};

const buttons: Array<{ readonly label?: string; readonly onPress?: () => void }> = [];

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: ({
    children,
    className,
    accessible,
    accessibilityRole,
    accessibilityLabel,
    importantForAccessibility,
    accessibilityElementsHidden,
  }: MockProps) => (
    <div
      className={className}
      data-accessible={accessible ? "true" : undefined}
      data-role={accessibilityRole}
      data-label={accessibilityLabel}
      data-important-for-a11y={importantForAccessibility}
      data-a11y-hidden={accessibilityElementsHidden ? "true" : undefined}
    >
      {children}
    </div>
  ),
  Pressable: ({ children, accessibilityLabel }: MockProps) => (
    <button type="button" aria-label={accessibilityLabel}>
      {children}
    </button>
  ),
}));

vi.mock("../../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => <span data-testid="activity-indicator" />,
}));
vi.mock("../../../components/ui/AppBar", () => ({ AppBar: () => null }));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: MockProps) => <p>{children}</p>,
}));
vi.mock("../../../components/ui/Button", () => ({
  Button: ({ label, onPress }: MockProps) => {
    buttons.push({ label, onPress });
    return <button type="button">{label}</button>;
  },
}));
vi.mock("../../../components/ui/EmptyState", () => ({ EmptyState: () => null }));
vi.mock("../../../components/ui/ErrorBanner", () => ({ ErrorBanner: () => null }));
vi.mock("../../../components/ui/Notice", () => ({ Notice: () => null }));
vi.mock("../../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: MockProps) => <div>{children}</div>,
}));
vi.mock("./KinScrollView", () => ({
  KinScrollView: ({ children }: MockProps) => <div>{children}</div>,
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: vi.fn(), goBack: vi.fn() }),
}));
vi.mock("../../../state/presentation", () => ({
  environmentPresentations: { presentationsAtom: {} },
}));
vi.mock("../../../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("../state/kinChatOnly", () => ({
  useKinAppShell: () => "full",
  useKinSignedOut: () => false,
}));
vi.mock("../state/useKinHost", () => ({
  useKinHost: () => ({ _tag: "none" }),
  useKinHostChooser: () => () => {},
}));
vi.mock("../state/kinClient", () => ({ kinCachedOrgsAtom: () => ({}) }));
vi.mock("../state/useKinReconnect", () => ({
  useKinReconnect: () => ({ status: "idle", reconnect: null }),
}));

import {
  KIN_SLOW_LOAD_COPY,
  KIN_SLOW_LOAD_MS,
  kinLoadPhase,
} from "@t3tools/client-runtime/kin/kinScreenState";

import { KinLoading, KinLoadingView } from "./KinScreenState";
import {
  KinDetailSkeleton,
  KinMoneyHeroSkeleton,
  KinSkeletonBlock,
  KinWorkRowSkeletons,
} from "./KinSkeletons";

function countMatches(html: string, pattern: RegExp) {
  return (html.match(pattern) ?? []).length;
}

function assertSkeletonAccessibility(html: string, expectedLabel: string) {
  expect(countMatches(html, /data-role="progressbar"/g)).toBe(1);
  expect(html).toContain('data-accessible="true"');
  expect(html).toContain(`data-label="${expectedLabel}"`);
  expect(html).toContain('data-important-for-a11y="no-hide-descendants"');
  expect(html).toContain('data-a11y-hidden="true"');
  expect(countMatches(html, /bg-subtle-strong/g)).toBeGreaterThan(0);
}

describe("KinSkeletons", () => {
  it("KinSkeletonBlock renders a static bg-subtle-strong block hidden from screen readers", () => {
    const html = renderToStaticMarkup(<KinSkeletonBlock className="h-4 w-24" />);
    expect(html).toContain("bg-subtle-strong");
    expect(html).toContain("h-4 w-24");
    expect(html).toContain('data-important-for-a11y="no"');
    expect(html).toContain('data-a11y-hidden="true"');
  });

  it("KinWorkRowSkeletons renders grouped placeholder rows with progressbar accessibility", () => {
    const html = renderToStaticMarkup(<KinWorkRowSkeletons label="Loading tasks" rows={4} />);
    assertSkeletonAccessibility(html, "Loading tasks");
    // 4 rows * 3 blocks (leading dot + title + detail)
    expect(countMatches(html, /bg-subtle-strong/g)).toBe(12);
  });

  it("KinMoneyHeroSkeleton renders hero figure and grouped card rows, or hero-only with rows={0}", () => {
    const full = renderToStaticMarkup(<KinMoneyHeroSkeleton label="Loading bank" />);
    assertSkeletonAccessibility(full, "Loading bank");
    // 3 hero blocks + 3 rows * 3 blocks (title + detail + amount)
    expect(countMatches(full, /bg-subtle-strong/g)).toBe(12);

    const heroOnly = renderToStaticMarkup(<KinMoneyHeroSkeleton label="Loading bank" rows={0} />);
    assertSkeletonAccessibility(heroOnly, "Loading bank");
    expect(countMatches(heroOnly, /bg-subtle-strong/g)).toBe(3);
  });

  it("KinDetailSkeleton renders title block, metadata strip, and stacked section rows", () => {
    const html = renderToStaticMarkup(<KinDetailSkeleton label="Loading deal" />);
    assertSkeletonAccessibility(html, "Loading deal");
    // 4 header blocks (pill + title + 2 metadata) + 5 section rows * 2 blocks
    expect(countMatches(html, /bg-subtle-strong/g)).toBe(14);
  });
});

describe("KinLoading with skeleton", () => {
  it("renders the custom skeleton during loading phase without an ActivityIndicator", () => {
    const html = renderToStaticMarkup(
      <KinLoading
        label="Loading deals"
        onRetry={() => {}}
        skeleton={<KinWorkRowSkeletons rows={3} />}
      />,
    );
    expect(html).not.toContain("activity-indicator");
    expect(html).toContain('data-accessible="true"');
    expect(html).toContain('data-role="progressbar"');
    expect(html).toContain('data-label="Loading deals"');
    expect(html).toContain('data-important-for-a11y="no-hide-descendants"');
    expect(html).toContain('data-a11y-hidden="true"');
    expect(countMatches(html, /bg-subtle-strong/g)).toBe(9);
  });

  it("switches to KIN_SLOW_LOAD_COPY with a Retry button once KIN_SLOW_LOAD_MS elapses", () => {
    const startedAt = 1_000;
    expect(kinLoadPhase(startedAt, startedAt + KIN_SLOW_LOAD_MS - 1)).toBe("loading");
    const slowPhase = kinLoadPhase(startedAt, startedAt + KIN_SLOW_LOAD_MS);
    expect(slowPhase).toBe("slow");

    buttons.length = 0;
    const onRetry = vi.fn();
    const html = renderToStaticMarkup(
      <KinLoadingView
        phase={slowPhase}
        label="Loading deals"
        onRetry={onRetry}
        skeleton={<KinWorkRowSkeletons rows={3} />}
      />,
    );
    expect(html).toContain(KIN_SLOW_LOAD_COPY.line);
    expect(html).toContain(KIN_SLOW_LOAD_COPY.retry);
    expect(html).not.toContain("bg-subtle-strong");
    expect(buttons).toHaveLength(1);
    buttons[0]!.onPress?.();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("keeps the default AppActivityIndicator when no skeleton is provided", () => {
    const html = renderToStaticMarkup(
      <KinLoading label="Loading Avalon Flow" onRetry={() => {}} />,
    );
    expect(html).toContain("activity-indicator");
    expect(html).toContain('data-role="progressbar"');
    expect(html).toContain('data-label="Loading Avalon Flow"');
  });
});
