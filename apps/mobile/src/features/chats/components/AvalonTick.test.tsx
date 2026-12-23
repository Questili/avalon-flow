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
