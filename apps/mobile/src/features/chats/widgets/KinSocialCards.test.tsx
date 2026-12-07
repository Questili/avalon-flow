import type { KinSocialWeekView } from "@t3tools/client-runtime/kin/kinSocial";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const { taps } = vi.hoisted(() => ({
  taps: {
    notice: null as { readonly kind: "sent" | "stale" | "error"; readonly text: string } | null,
  },
}));

vi.mock("react-native", () => ({
  View: ({ children }: Props) => <div>{children}</div>,
  Linking: {},
}));
vi.mock("expo-image", () => ({ Image: () => null }));
vi.mock("@t3tools/client-runtime/kin/react/kinSocialHooks", () => ({
  makeKinSocialHooks: () => ({
    useKinSocialTaps: () => ({
      canAct: true,
      pending: null,
      notice: taps.notice,
      press: async () => {},
    }),
  }),
}));
vi.mock("../state/kinHookApp", () => ({ kinHookApp: {} }));
vi.mock("../state/useKinShell", () => ({
  useKinShell: () => null,
  useKinSectionNamed: () => (text: string) => text,
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <p>{children}</p>,
}));
vi.mock("../../../components/ui/Button", () => ({
  Button: ({ label, tone }: Props) => (
    <button type="button" data-tone={String(tone)}>
      {String(label)}
    </button>
  ),
}));
vi.mock("../../../components/ui/Dialog", () => ({}));
vi.mock("../../../components/ui/ThemedSwitch", () => ({ ThemedSwitch: () => null }));
vi.mock("../../../lib/assetImageSource", () => ({ assetImageSource: () => null }));
vi.mock("../../../lib/attachmentDownload", () => ({ downloadAndShareAttachment: async () => {} }));
vi.mock("../../../lib/clock", () => ({ useNowMinuteMs: () => 0 }));
vi.mock("../../../lib/copyTextWithHaptic", () => ({ tryCopyTextWithHaptic: async () => true }));
vi.mock("../../../state/assets", () => ({ useAssetUrl: () => null }));

import { KinSocialWeekCard } from "./KinSocialCards";

const week = {
  widgetId: "w-1",
  revision: 1,
  group: { kind: "own" },
  eyebrow: "Our own accounts",
  title: "This week's posts",
  posts: [],
  status: "Nothing is out yet.",
  confirm: { label: "Confirm the week", digest: "d-1", ready: true },
  clientReview: null,
  closed: false,
  accessibilityLabel: "This week's posts",
} as unknown as KinSocialWeekView;

const confirmTone = () =>
  /data-tone="(\w+)">Confirm the week/.exec(
    renderToStaticMarkup(<KinSocialWeekCard week={week} environmentId={"env-1" as never} />),
  )?.[1];

it("leads with Confirm until a tap is refused, then the refusal leads and Confirm steps back", () => {
  taps.notice = null;
  expect(confirmTone()).toBe("primary");
  taps.notice = { kind: "error", text: "Only the owner can remove this post." };
  expect(confirmTone()).toBe("outline");
});
