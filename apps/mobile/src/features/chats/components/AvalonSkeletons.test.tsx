import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

type MockProps = {
  readonly children?: ReactNode;
  readonly className?: string;
  readonly accessibilityRole?: string;
  readonly accessibilityLabel?: string;
  readonly importantForAccessibility?: string;
  readonly onPress?: () => void;
  readonly label?: string;
};

const buttons: Array<{ readonly label?: string; readonly onPress?: () => void }> = [];

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: ({
    children,
    className,
    accessibilityRole,
    accessibilityLabel,
    importantForAccessibility,
  }: MockProps) => (
    <div
      className={className}
      data-role={accessibilityRole}
      data-label={accessibilityLabel}
      data-important-for-a11y={importantForAccessibility}
    >
      {children}
    </div>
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
vi.mock("./AvalonScrollView", () => ({
  AvalonScrollView: ({ children }: MockProps) => <div>{children}</div>,
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: vi.fn(), goBack: vi.fn() }),
}));
vi.mock("../../../state/presentation", () => ({
  environmentPresentations: { presentationsAtom: {} },
}));
vi.mock("../../../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("../state/avalonChatOnly", () => ({
  useAvalonAppShell: () => "full",
  useAvalonSignedOut: () => false,
}));
vi.mock("../state/useAvalonHost", () => ({
  useAvalonHost: () => ({ _tag: "none" }),
  useAvalonHostChooser: () => () => {},
}));
vi.mock("../state/avalonClient", () => ({ avalonCachedOrgsAtom: () => ({}) }));
vi.mock("../state/useAvalonReconnect", () => ({
  useAvalonReconnect: () => ({ status: "idle", reconnect: null }),
}));

import { AVALON_SLOW_LOAD_COPY } from "@t3tools/client-runtime/avalon/avalonScreenState";

import { AvalonLoadingView } from "./AvalonScreenState";
import {
  AvalonDetailSkeleton,
  AvalonMoneyHeroSkeleton,
  AvalonWorkRowSkeletons,
} from "./AvalonSkeletons";

const count = (html: string, pattern: RegExp) => (html.match(pattern) ?? []).length;

describe("an Avalon skeleton while a screen loads", () => {
  it("is announced once, with the loading screen's own label, whichever shape it draws", () => {
    for (const skeleton of [
      <AvalonWorkRowSkeletons key="rows" />,
      <AvalonMoneyHeroSkeleton key="money" />,
      <AvalonDetailSkeleton key="detail" />,
    ]) {
      const html = renderToStaticMarkup(
        <AvalonLoadingView
          phase="loading"
          label="Loading deals"
          onRetry={() => {}}
          skeleton={skeleton}
        />,
      );
      expect(count(html, /data-role="progressbar"/g)).toBe(1);
      expect(count(html, /data-label=/g)).toBe(1);
      expect(html).toContain('data-label="Loading deals"');
      expect(html).toContain('data-important-for-a11y="no-hide-descendants"');
      expect(html).not.toContain("activity-indicator");
    }
  });

  it("gives way to the slow line and a Retry once the load is slow", () => {
    buttons.length = 0;
    const onRetry = vi.fn();
    const html = renderToStaticMarkup(
      <AvalonLoadingView
        phase="slow"
        label="Loading deals"
        onRetry={onRetry}
        skeleton={<AvalonWorkRowSkeletons />}
      />,
    );
    expect(html).toContain(AVALON_SLOW_LOAD_COPY.line);
    expect(html).not.toContain("bg-subtle-strong");
    expect(buttons).toHaveLength(1);
    buttons[0]!.onPress?.();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
