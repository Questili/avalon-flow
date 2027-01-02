import { AvalonChatError, AvalonMessageId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonComputerNotice, AvalonHostStatusRow } from "@t3tools/contracts/avalonHostCare";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const { state, box, ownerPermission, agentsPermission } = vi.hoisted(() => ({
  state: { result: null as unknown, connected: true, owner: true },
  ownerPermission: {},
  agentsPermission: {},
  box: ({ children }: Props) => <div>{children}</div>,
}));

vi.mock("react-native", () => ({
  useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
  AccessibilityInfo: {},
  Platform: { OS: "ios", select: (choice: Record<string, unknown>) => choice.ios },
  StyleSheet: { hairlineWidth: 1 },
  View: ({ children, accessibilityLabel }: Props) => (
    <div aria-label={accessibilityLabel as string | undefined}>{children}</div>
  ),
}));
vi.mock("gt-react-native", async () => {
  const gt = await vi.importActual<typeof import("gt-react-native")>("gt-react-native");
  return { ...gt, useMessages: () => gt.mSource };
});
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: () => {} }) }));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: unknown) =>
    atom === ownerPermission || atom === agentsPermission ? state.owner : state.result,
}));
vi.mock("./state/avalonClient", () => ({
  avalonClient: {
    hostStatusList: () => ({}),
    hostRestartHandled: { permissionAtom: () => ownerPermission },
    leadCreate: { permissionAtom: () => agentsPermission },
  },
  refreshAvalonHost: () => {},
}));
vi.mock("./state/useAvalonHost", () => ({
  useAvalonHostAt: () => ({ _tag: "host", connected: state.connected }),
}));
vi.mock("../../lib/clock", () => ({ useNowMinuteMs: () => Date.parse("2026-12-06T10:00:00Z") }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => async () => null }));
vi.mock("../../components/ui/AppText", () => ({ AppText: box }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/ListActionRow", () => ({
  ListActionRow: ({ label }: Props) => <button type="button">{String(label)}</button>,
}));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label }: Props) => <button type="button">{String(label)}</button>,
}));

import { AvalonHostStatus } from "./AvalonHostStatus";

const fine = (area: AvalonHostStatusRow["area"]): AvalonHostStatusRow => ({
  area,
  state: "ok",
  since: "2026-12-06T08:00:00.000Z",
  checkedAt: "2026-12-06T09:30:00.000Z",
  sentence: `All good: ${area}.`,
  action: null,
});
const AREAS = ["memory_online", "backup", "disk_space", "last_restart", "agents"] as const;

const draw = (
  result: unknown,
  connected = true,
  can = true,
  owner = true,
  notices?: ReadonlyArray<AvalonComputerNotice>,
) => {
  state.result = result;
  state.connected = connected;
  state.owner = owner;
  const tap = { busy: false, line: null, failed: false, go: () => {} };
  return renderToStaticMarkup(
    <AvalonHostStatus
      target={{ environmentId: EnvironmentId.make("env-1"), orgId: AvalonOrgId.make("org-1") }}
      {...(notices === undefined ? {} : { notices })}
      can={can ? { canFreeSpace: true, canBackUp: true, canRetry: true } : null}
      taps={can ? { free_space: tap, back_up: tap, retry: tap } : null}
    />,
  );
};
const everyLabel = (html: string) =>
  [...html.matchAll(/<div aria-label="([^"]+)"/g)].map((match) => match[1]!);
const labels = (html: string) =>
  everyLabel(html).flatMap((label) => (label.includes(". ") ? [label.split(". ")[0]] : []));
const tiles = (html: string) => everyLabel(html).filter((label) => !label.includes(". "));
const buttons = (html: string) =>
  [...html.matchAll(/<button type="button">([^<]*)<\/button>/g)].map((match) => match[1]);

describe("the phone's host Status", () => {
  it("says one quiet line when every area is fine", () => {
    const html = draw(AsyncResult.success(AREAS.map(fine)));
    expect(html).toMatch(/Everything is working\. Checked /);
    expect(labels(html)).toEqual([]);
    expect(tiles(html)).toEqual(["Space, Fine", "Backups, Fine", "Agents, Fine"]);
  });

  it("puts what needs a person first, with the page's own taps and Mark as handled", () => {
    const rows = AREAS.map((area): AvalonHostStatusRow => {
      if (area === "disk_space") return { ...fine(area), state: "failing", action: "Free it." };
      if (area === "last_restart")
        return {
          ...fine(area),
          state: "needs_attention",
          sentence:
            "Avalon Flow restarted and skipped some work that arrived while it was offline.",
          action: "Open the affected chat or scheduled task to try the work again.",
          episode: "1796540000000",
        };
      return fine(area);
    });
    const html = draw(AsyncResult.success(rows));
    expect(labels(html)).toEqual(["Space", "Last restart"]);
    expect(tiles(html)[0]).toBe("Space, Failing");
    expect(buttons(html)).toEqual(["Free up space now", "Mark as handled"]);
    expect(html).toContain("Mark this once you&#x27;ve dealt with the skipped work.");
    expect(buttons(draw(AsyncResult.success(rows), true, false))).toEqual(["Mark as handled"]);
    // A teammate handed the company reads the rows; the taps and Mark as handled stay with owners.
    const reader = draw(AsyncResult.success(rows), true, false, false);
    expect(labels(reader)).toEqual(["Space", "Last restart"]);
    expect(buttons(reader)).toEqual([]);
    expect(reader).not.toContain("Mark this once you&#x27;ve dealt with the skipped work.");
  });

  it("offers Open Connections only to the owner level, who has a Connections page on the phone", () => {
    const rows = AREAS.map((area) => fine(area)).concat({
      ...fine("connections"),
      state: "failing",
      sentence: "A connection stopped answering.",
    });
    expect(buttons(draw(AsyncResult.success(rows)))).toEqual(["Open Connections"]);
    expect(buttons(draw(AsyncResult.success(rows), true, false, false))).toEqual([]);
  });

  it("says a refusal without a retry, and a failure with one", () => {
    const refused = draw(
      AsyncResult.failure(
        Cause.fail(new AvalonChatError({ reason: "not_allowed", message: "No." })),
      ),
    );
    expect(refused).toContain("Only an owner can see this status.");
    expect(buttons(refused)).toEqual([]);
    const failed = draw(
      AsyncResult.failure(
        Cause.fail(new AvalonChatError({ reason: "unavailable", message: "Down." })),
      ),
    );
    expect(failed).toContain("Couldn&#x27;t read the status of Avalon Flow&#x27;s computer.");
    expect(buttons(failed)).toEqual(["Try again"]);
  });

  it("shows loading, empty, and reconnecting over the last rows", () => {
    expect(draw(AsyncResult.initial(true))).toContain("Reading how each part is doing…");
    expect(draw(AsyncResult.success([]))).toContain(
      "Avalon Flow hasn&#x27;t reported any status yet.",
    );
    const stale = draw(
      AsyncResult.success([{ ...fine("backup"), state: "failing" as const }]),
      false,
    );
    expect(stale).toContain("Reconnecting. These are from before the connection dropped.");
    expect(labels(stale)).toEqual(["Backups"]);
  });

  it("renders Recent notices once without repeating the section heading above the collapsible row", () => {
    const html = draw(AsyncResult.success(AREAS.map(fine)), true, true, true, [
      {
        messageId: AvalonMessageId.make("m-1"),
        createdAt: "2026-12-06T09:00:00.000Z",
        body: "Backup failed because disk was full.",
        waiting: false,
      },
    ]);
    expect(html.match(/Recent notices/g)).toHaveLength(1);
    expect(buttons(html)).toEqual(["Recent notices"]);
  });
});
