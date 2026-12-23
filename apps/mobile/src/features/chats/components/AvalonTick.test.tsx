import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

const pressed: Array<{
  readonly label: string;
  readonly style: { width: number; minHeight: number };
}> = [];

vi.mock("react-native", () => ({
  Pressable: (props: {
    readonly accessibilityLabel: string;
    readonly style: { width: number; minHeight: number };
    readonly children?: ReactNode;
  }) => {
    pressed.push({ label: props.accessibilityLabel, style: props.style });
    return <div>{props.children}</div>;
  },
}));

import { AvalonTick } from "./AvalonTick";

it("gives a task's tick a 48×48 touch target", () => {
  renderToStaticMarkup(
    <AvalonTick label="Mark done: Send the brief" disabled={false} onPress={() => {}}>
      {null}
    </AvalonTick>,
  );
  expect(pressed).toEqual([
    { label: "Mark done: Send the brief", style: { width: 48, minHeight: 48 } },
  ]);
});

it("is the only way a task row draws its tick", () => {
  // Size classes count rem 14 here, so a `w-12` tick drew 42 wide; rows go through AvalonTick.
  const rows = NodeFS.readFileSync(
    NodeURL.fileURLToPath(new URL("./AvalonWorkPieces.tsx", import.meta.url)),
    "utf8",
  );
  const ticks = rows.match(/TICK_LABEL\[tick\]\}: \$\{row\.title\}/g) ?? [];
  const viaAvalonTick = rows.match(/<AvalonTick\s+label=\{`\$\{TICK_LABEL\[tick\]\}/g) ?? [];
  expect(ticks.length).toBeGreaterThan(0);
  expect(viaAvalonTick).toHaveLength(ticks.length);
});
