import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode; readonly style?: object; readonly testID?: string };

vi.mock("react-native", () => ({
  View: ({ children, style, testID }: Props) => (
    <div data-testid={testID} data-style={JSON.stringify(style ?? {})}>
      {children}
    </div>
  ),
}));
vi.mock("expo-image", () => ({
  Image: ({ style }: Props) => <img alt="" data-style={JSON.stringify(style ?? {})} />,
}));
vi.mock("../../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light" }),
}));
vi.mock("./AvalonAgentFace", () => ({
  AvalonAgentFace: () => null,
  AvalonFittedBlobatar: () => null,
  AvalonStillBlobatar: () => null,
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <span>{children}</span>,
}));
vi.mock("../../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { readonly name: string }) => <i data-symbol={name} />,
}));
vi.mock("../../../state/assets", () => ({ useAssetUrl: () => "https://host/picture" }));
vi.mock("../state/useAvalonProfiles", () => ({
  useAvalonHostProfiles: () => ({
    environmentId: "env-1",
    profiles: [{ personId: "rhea", displayName: "Rhea Kapoor", pictureId: "att-1" }],
  }),
}));

const { avalonPersonSeed } = await import("@t3tools/client-runtime/avalon/avalonProfiles");
const { AvalonAvatar } = await import("./AvalonAvatar");

it("a person's picture is clipped by its round frame at every size", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  for (const [size, px] of [
    ["profile", 88],
    ["bar", 44],
    ["mini", 18],
  ] as const) {
    await act(async () =>
      root.render(
        <AvalonAvatar
          avatar={{ kind: "person", seed: avalonPersonSeed("rhea" as never) }}
          size={size}
        />,
      ),
    );
    const frame = container.querySelector<HTMLElement>('[data-testid="avalon-avatar-picture"]');
    expect(JSON.parse(frame?.dataset.style ?? "{}")).toEqual({
      width: px,
      height: px,
      borderRadius: px / 2,
      overflow: "hidden",
    });
    // Rounded itself too: on Android a parent's clip alone may not clip the image layer.
    expect(JSON.parse(frame?.querySelector("img")?.dataset.style ?? "{}")).toEqual({
      width: px,
      height: px,
      borderRadius: px / 2,
    });
  }
  await act(async () => root.unmount());
});

it("a group shows a few of its members inside one clipped circle, else the people symbol", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const member = (id: string) => ({ kind: "person" as const, seed: avalonPersonSeed(id as never) });
  const group = (shown: ReadonlyArray<string>, count: number) => ({
    kind: "group" as const,
    seed: "group-1",
    members: { shown: shown.map(member), count },
  });

  // Every member has a picture here (the asset mock), so two faces and the rest as +3.
  await act(async () => root.render(<AvalonAvatar avatar={group(["rhea", "omar", "lin"], 5)} />));
  expect(container.querySelectorAll('[data-testid="avalon-avatar-picture"]')).toHaveLength(2);
  expect(container.textContent).toContain("+3");
  expect(container.querySelector("[data-symbol]")).toBeNull();

  await act(async () => root.render(<AvalonAvatar avatar={group(["rhea"], 1)} />));
  expect(container.querySelector("[data-symbol]")?.getAttribute("data-symbol")).toBe("person.2");
  expect(container.querySelector('[data-testid="avalon-avatar-picture"]')).toBeNull();
  await act(async () => root.unmount());
});
