import { recordServerClock } from "@t3tools/client-runtime/clock";
import type { KinWorkingItem } from "@t3tools/client-runtime/kin/kinChatWorking";
import type { EnvironmentId } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { KinWorkingSheet } from "./KinWorkingSheet";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const STARTED_AT = "2026-12-02T10:00:00.000Z";
const STARTED_AT_MS = Date.parse(STARTED_AT);

const screen = vi.hoisted(() => ({ fontScale: 1 }));

vi.mock("../../../components/ui/useBarInset", () => ({ useUnadjustedBottomInset: () => 0 }));
vi.mock("react-native", () => {
  const box = ({ children }: Props) => <div>{children}</div>;
  return {
    View: box,
    Pressable: box,
    ScrollView: box,
    useWindowDimensions: () => ({ fontScale: screen.fontScale }),
  };
});
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children, numberOfLines }: Props) => (
    <span data-lines={numberOfLines === undefined ? "any" : String(numberOfLines)}>{children}</span>
  ),
}));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../../components/ui/IconButton", () => ({ IconButton: () => null }));
vi.mock("../../../components/ui/Dialog", () => ({ alert: () => {}, confirm: () => {} }));
vi.mock("../../../components/ui/Sheet", () => ({
  Sheet: ({ children }: Props) => <section>{children}</section>,
}));
vi.mock("../../../state/use-atom-command", () => ({ useAtomCommand: () => async () => null }));
vi.mock("../state/kinClient", () => ({ kinClient: { leadInterrupt: {} } }));
vi.mock("./KinAvatar", () => ({ KinAvatar: () => null }));
// This phone reads three minutes and five seconds after the run started.
vi.mock("../../threads/use-visible-second-clock", () => ({
  useVisibleSecondClock: () => STARTED_AT_MS + 185_000,
}));

const item: KinWorkingItem = {
  key: "agent:asha",
  kind: "agent",
  agentId: null,
  name: "Asha",
  doing: null,
  state: "Working",
  held: false,
  since: STARTED_AT,
  wakeupId: null,
  open: null,
};

it("counts a row's time by the host's clock when this phone's is two minutes fast", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const environmentId = "env-fast" as EnvironmentId;
  recordServerClock(environmentId, {
    serverTimeMs: STARTED_AT_MS + 60_000,
    requestedAtMs: STARTED_AT_MS + 180_000,
    receivedAtMs: STARTED_AT_MS + 180_000,
  });
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <KinWorkingSheet
        environmentId={environmentId}
        items={[item]}
        canInterrupt={false}
        stop={{ stopping: null, failed: null, confirmStop: () => {} }}
        onOpen={() => {}}
        onClose={() => {}}
      />,
    ),
  );
  const texts = [...container.querySelectorAll("span")].map((span) => span.textContent);
  act(() => root.unmount());
  expect(texts).toContain("1m 5s");
});

it("lets the name, state and what it's doing wrap whole at the largest sizes, Stop or not", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const lines = (fontScale: number) => {
    screen.fontScale = fontScale;
    const container = document.createElement("div");
    const root = createRoot(container);
    act(() =>
      root.render(
        <KinWorkingSheet
          environmentId={"env-large" as EnvironmentId}
          items={[
            {
              ...item,
              name: "Inspection lead",
              doing: "Reading the north site photos against last week's punch list",
            },
          ]}
          canInterrupt
          stop={{ stopping: null, failed: null, confirmStop: () => {} }}
          onOpen={() => {}}
          onClose={() => {}}
        />,
      ),
    );
    const found = Object.fromEntries(
      [...container.querySelectorAll("span")].map((span) => [
        span.textContent,
        span.getAttribute("data-lines"),
      ]),
    );
    act(() => root.unmount());
    return [
      found["Inspection lead"],
      found["Working"],
      found["Reading the north site photos against last week's punch list"],
    ];
  };
  expect(lines(1)).toEqual(["1", "1", "2"]);
  expect(lines(3.1)).toEqual(["any", "any", "any"]);
  screen.fontScale = 1;
});
