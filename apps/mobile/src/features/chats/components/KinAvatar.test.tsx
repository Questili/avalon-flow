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
vi.mock("@blobatar/react-native", () => ({ Blobatar: () => null }));
vi.mock("./KinAgentFace", () => ({ KinAgentFace: () => null, KinFittedBlobatar: () => null }));
vi.mock("../../../components/ui/AppText", () => ({ AppText: () => null }));
vi.mock("../../../state/assets", () => ({ useAssetUrl: () => "https://host/picture" }));
vi.mock("../state/useKinProfiles", () => ({
  useKinHostProfiles: () => ({
    environmentId: "env-1",
    profiles: [{ personId: "rhea", displayName: "Rhea Kapoor", pictureId: "att-1" }],
  }),
}));

const { kinPersonSeed } = await import("@t3tools/client-runtime/kin/kinProfiles");
const { KinAvatar } = await import("./KinAvatar");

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
        <KinAvatar avatar={{ kind: "person", seed: kinPersonSeed("rhea" as never) }} size={size} />,
      ),
    );
    const frame = container.querySelector<HTMLElement>('[data-testid="kin-avatar-picture"]');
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
