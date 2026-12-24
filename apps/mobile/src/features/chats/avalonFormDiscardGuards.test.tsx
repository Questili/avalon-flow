import { avalonRevocationReset, avalonShellReset } from "./avalonFormNavigation";
import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";
import {
  avalonConnectionDraft,
  avalonConnectionDraftTyped,
} from "@t3tools/client-runtime/avalon/avalonConnections";
import {
  AVALON_FORM_DISCARD,
  avalonFormTyped,
} from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;
type AlertButton = { readonly text: string; readonly onPress?: () => void };

const env = vi.hoisted(() => ({
  preventEnabled: false,
  preventHandler: null as ((event: { readonly data: { readonly action: unknown } }) => void) | null,
  dispatched: [] as Array<unknown>,
  alerts: [] as Array<{
    readonly title: string;
    readonly buttons: ReadonlyArray<AlertButton>;
    readonly cancelable?: boolean | undefined;
  }>,
}));

vi.mock("react-native", () => ({
  Dimensions: { get: () => ({ width: 390, height: 844 }) },
  Keyboard: { isVisible: () => false, addListener: () => ({ remove: () => {} }) },
  Platform: { OS: "ios", select: (obj: Record<string, unknown>) => obj.ios },
  Pressable: ({ children }: Props) => children ?? null,
  Switch: () => null,
  TextInput: () => null,
  View: ({ children }: Props) => children ?? null,
}));

vi.mock("react-native-keyboard-controller", () => ({
  KeyboardStickyView: ({ children }: Props) => children ?? null,
}));

vi.mock("expo-haptics", () => ({}));

vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({
    goBack: () => {
      const action = { type: "GO_BACK" };
      if (env.preventEnabled && env.preventHandler !== null) {
        env.preventHandler({ data: { action } });
      } else {
        env.dispatched.push(action);
      }
    },
    dispatch: (action: unknown) => {
      env.dispatched.push(action);
    },
    navigate: () => {},
  }),
  usePreventRemove: (
    enabled: boolean,
    handler: (event: { readonly data: { readonly action: unknown } }) => void,
  ) => {
    env.preventEnabled = enabled;
    env.preventHandler = handler;
  },
}));

vi.mock("../../components/ui/Dialog", () => ({
  alert: (
    title: string,
    _message: unknown,
    buttons: ReadonlyArray<AlertButton>,
    options?: { readonly cancelable?: boolean },
  ) => {
    env.alerts.push({ title, buttons, cancelable: options?.cancelable });
  },
}));

vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/AppBar", () => ({ AppBar: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({ AppText: () => null }));
vi.mock("../../components/ui/Button", () => ({ Button: () => null }));
vi.mock("../../components/ui/EmptyState", () => ({ EmptyState: () => null }));
vi.mock("../../components/ui/ListRowLayout", () => ({ ListRowLayout: () => null }));
vi.mock("../../components/ui/ListSection", () => ({ ListSection: () => null }));
vi.mock("../../components/ui/Menu", () => ({ Menu: () => null }));
vi.mock("../../components/ui/Notice", () => ({ Notice: () => null }));
vi.mock("../../components/ui/RefreshControl", () => ({ RefreshControl: () => null }));
vi.mock("../../components/ui/RowPressable", () => ({ RowPressable: () => null }));
vi.mock("../../components/ui/ScreenContent", () => ({ ScreenContent: () => null }));
vi.mock("../../components/ui/useBarInset", () => ({ useBarOverlap: () => 0 }));
vi.mock("../../connection/catalog", () => ({ environmentCatalog: {} }));
vi.mock("../../state/session", () => ({ environmentSession: {} }));
vi.mock("./components/AvalonScrollView", () => ({ AvalonScrollView: () => null }));
vi.mock("./components/AvalonLoadFailed", () => ({ AvalonLoadFailed: () => null }));
vi.mock("./components/AvalonAvatar", () => ({ AvalonAvatar: () => null }));
vi.mock("./components/AvalonTab", () => ({ avalonTabActions: {}, useAvalonTab: () => ({}) }));
vi.mock("./components/AvalonTick", () => ({ AVALON_TICK_COLUMN: 0, AvalonTick: () => null }));
vi.mock("./components/AvalonWorkStateSymbol", () => ({ AvalonWorkStateSymbol: () => null }));
vi.mock("./components/avalonTextGrows", () => ({
  avalonLines: () => 1,
  useAvalonTextGrows: () => ({}),
  useAvalonTimeStacks: () => false,
}));
vi.mock("./state/avalonChatOnly", () => ({ avalonPlacesAtom: () => null }));
vi.mock("./state/avalonClient", () => ({ retryAvalonAccess: () => {} }));
vi.mock("./state/useAvalonHost", () => ({
  useAvalonHost: () => null,
  useAvalonHostAt: () => null,
}));
vi.mock("./state/useAvalonShell", () => ({ useAvalonShell: () => null }));

import { useAvalonAskBeforeDiscard } from "./components/AvalonWorkPieces";

const connectionFormsSource = NodeFS.readFileSync(
  NodeURL.fileURLToPath(new URL("./connections/AvalonConnectionFormScreens.tsx", import.meta.url)),
  "utf8",
);
const source = (path: string) =>
  NodeFS.readFileSync(NodeURL.fileURLToPath(new URL(path, import.meta.url)), "utf8");
const briefsSource = NodeFS.readFileSync(
  NodeURL.fileURLToPath(new URL("./AvalonBriefs.tsx", import.meta.url)),
  "utf8",
);

function resetEnv() {
  env.preventEnabled = false;
  env.preventHandler = null;
  env.dispatched = [];
  env.alerts = [];
}

describe("Mobile form discard guards", () => {
  it("useAvalonAskBeforeDiscard guards dirty removal, supports Keep/Discard, and releases on clean save", () => {
    const held: { leave: (() => void) | null } = { leave: null };
    function Harness({ typed }: { readonly typed: boolean }) {
      held.leave = useAvalonAskBeforeDiscard(typed);
      return null;
    }

    // Untouched form does not block navigation removal.
    resetEnv();
    renderToStaticMarkup(<Harness typed={false} />);
    expect(env.preventEnabled).toBe(false);

    // Dirty form blocks removal and opens AVALON_FORM_DISCARD alert.
    resetEnv();
    renderToStaticMarkup(<Harness typed={true} />);
    expect(env.preventEnabled).toBe(true);
    const backAction = { type: "GO_BACK" };
    env.preventHandler?.({ data: { action: backAction } });
    expect(env.alerts).toHaveLength(1);
    // Android's Back on the question keeps editing.
    expect(env.alerts[0]!.cancelable).toBe(true);
    expect(env.alerts[0]?.title).toBe(AVALON_FORM_DISCARD.title);
    expect(env.dispatched).toHaveLength(0);

    // Keep editing leaves the form open without dispatching removal.
    const keepButton = env.alerts[0]?.buttons.find(
      (button) => button.text === AVALON_FORM_DISCARD.keep,
    );
    keepButton?.onPress?.();
    expect(env.dispatched).toHaveLength(0);

    // Discard dispatches the blocked navigation action.
    const discardButton = env.alerts[0]?.buttons.find(
      (button) => button.text === AVALON_FORM_DISCARD.discard,
    );
    discardButton?.onPress?.();
    expect(env.dispatched).toEqual([backAction]);

    // Calling leave() before navigation.goBack() after a save skips the alert and dispatches immediately.
    resetEnv();
    renderToStaticMarkup(<Harness typed={true} />);
    held.leave?.();
    env.preventHandler?.({ data: { action: backAction } });
    expect(env.alerts).toHaveLength(0);
    expect(env.dispatched).toEqual([backAction]);
  });

  it("removes a revoked company's dirty form even over another Home, but still guards ordinary resets", () => {
    function Harness() {
      useAvalonAskBeforeDiscard(true);
      return null;
    }
    const home = { name: "Home", key: "home" };
    const other = { name: "AvalonWorkNew", key: "other", params: { environmentId: "a" } };
    const current = [
      home,
      other,
      { name: "AvalonWorkHandBack", key: "dirty", params: { environmentId: "b" } },
      { name: "ThreadAttachment", key: "preview", params: { environmentId: "b" } },
    ];
    const join = { name: "AvalonJoin", key: "join" };
    const spaced = { name: "AvalonRules", key: "rules", params: { environmentId: " b " } };
    expect(avalonRevocationReset([home, spaced, join], ["b"], true)?.payload.routes).toEqual([
      home,
      join,
    ]);
    expect(avalonRevocationReset(current, ["c"], false)).toBeUndefined();
    const reset = avalonRevocationReset(current, ["b"], false)!;
    expect(reset.payload).toEqual({ index: 1, routes: [home, other] });
    resetEnv();
    renderToStaticMarkup(<Harness />);
    env.preventHandler?.({ data: { action: { type: "RESET", payload: reset.payload } } });
    expect(env.alerts).toHaveLength(1);
    expect(env.dispatched).toEqual([]);
    const action = { ...reset };
    env.preventHandler?.({ data: { action } });
    expect(env.alerts).toHaveLength(1);
    expect(env.dispatched[0]).toBe(action);
  });

  it("starts Home afresh, keeping only a join link that waits for a sign-out", () => {
    const home = { name: "Home", key: "home" };
    const join = { name: "AvalonJoin", key: "join", params: { link: "t3code://pair#x" } };
    const work = { name: "AvalonWorkNew", key: "work" };
    expect(avalonShellReset([home, work, join], true)).toEqual({
      index: 1,
      routes: [{ name: "Home" }, { name: "AvalonJoin", params: join.params }],
    });
    const fresh = { index: 0, routes: [{ name: "Home" }] };
    expect(avalonShellReset([home, work, join], false)).toEqual(fresh);
    expect(avalonShellReset([home, join, work], true)).toEqual(fresh);
  });

  it("tracks dirty state accurately for mobile connection and brief forms and releases before goBack on save", () => {
    const cleanConnection = avalonConnectionDraft("custom");
    expect(avalonConnectionDraftTyped(cleanConnection)).toBe(false);
    expect(avalonConnectionDraftTyped({ ...cleanConnection, label: "   " })).toBe(false);
    expect(avalonConnectionDraftTyped({ ...cleanConnection, label: "Acme Billing" })).toBe(true);

    expect(avalonFormTyped({ note: "Billing inbox" }, { note: "Billing inbox" })).toBe(false);
    expect(avalonFormTyped({ note: "Billing inbox" }, { note: "Updated inbox" })).toBe(true);

    const openedBrief = {
      kind: "morning" as const,
      at: "08:00",
      days: [1, 2, 3, 4, 5],
      around: false,
      on: true,
      page: true,
    };
    expect(avalonFormTyped(openedBrief, { ...openedBrief })).toBe(false);
    expect(avalonFormTyped(openedBrief, { ...openedBrief, at: "07:30" })).toBe(true);
    expect(avalonFormTyped(openedBrief, { ...openedBrief, days: [1, 2, 3, 4] })).toBe(true);

    // All three mobile connection forms (AddForm, NoteForm, EditForm) wire useAvalonAskBeforeDiscard and release before goBack().
    expect(connectionFormsSource.match(/useAvalonAskBeforeDiscard\(/g)).toHaveLength(3);
    expect(connectionFormsSource.match(/leave\(\);\s*navigation\.goBack\(\);/g)).toHaveLength(3);

    // Your own connections: adding one and replacing its key.
    const own = source("./connections/AvalonOwnConnections.tsx");
    expect(own).toMatch(/useAvalonAskBeforeDiscard\(avalonConnectionDraftTyped\(shown\)\)/);
    expect(own).toMatch(/useAvalonAskBeforeDiscard\(value\.trim\(\) !== ""\)/);
    expect(own.match(/leave\(\);\s*navigation\.goBack\(\);/g)).toHaveLength(2);
    // Text edited in place on a page that is itself no form.
    expect(source("./AvalonAgentInstructions.tsx")).toMatch(
      /useAvalonAskBeforeDiscard\(draft !== null && /,
    );

    // Mobile BriefForm wires useAvalonAskBeforeDiscard(avalonFormTyped(opened, draft)) and releases before goBack().
    expect(briefsSource).toMatch(/useAvalonAskBeforeDiscard\(avalonFormTyped\(opened, draft\)\)/);
    expect(briefsSource).toMatch(/leave\(\);\s*navigation\.goBack\(\);/);
  });
});
