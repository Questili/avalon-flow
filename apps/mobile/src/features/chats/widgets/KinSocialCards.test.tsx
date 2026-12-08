import type { KinSocialWeekView } from "@t3tools/client-runtime/kin/kinSocial";
import { KinChatError } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const { host } = vi.hoisted(() => ({
  host: { posted: [] as unknown[], answer: (): unknown => null },
}));

vi.mock("react-native", () => ({
  View: ({ children }: Props) => <div>{children}</div>,
  Linking: {},
}));
vi.mock("expo-image", () => ({ Image: () => null }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => true }));
// The real social hook, run against a host that answers each tap as the test says.
vi.mock("../state/kinHookApp", () => ({
  kinHookApp: {
    newId: () => "tap-1",
    useAtomCommand: () => async (value: unknown) => {
      host.posted.push(value);
      return host.answer();
    },
    kinClient: { widgetAction: { permissionAtom: () => ({}) } },
  },
}));
vi.mock("../state/useKinShell", () => ({
  useKinShell: () => null,
  useKinSectionNamed: () => (text: string) => text,
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <p>{children}</p>,
}));
vi.mock("../../../components/ui/Button", () => ({
  Button: ({ label, tone, onPress, disabled }: Props) => (
    <button
      type="button"
      data-tone={String(tone)}
      disabled={disabled === true}
      onClick={onPress as () => void}
    >
      {String(label)}
    </button>
  ),
}));
vi.mock("../../../components/ui/Dialog", () => ({}));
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
  posts: [
    {
      postId: "post-1",
      when: "Tue 10:00",
      account: "@northdesk",
      platform: "Instagram",
      caption: "Paper swatches are in.",
      media: null,
      state: "Scheduled",
      tone: "waiting",
      url: null,
      reason: null,
      undoUntilMs: null,
      actions: ["remove"],
    },
  ],
  status: "Nothing is out yet.",
  confirm: { label: "Confirm the week", digest: "d-1" },
  clientReview: null,
  closed: false,
  accessibilityLabel: "This week's posts",
} as unknown as KinSocialWeekView;

it("after a refused Remove, the refusal shows and Confirm steps back from the lead", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host.answer = () =>
    AsyncResult.failure(
      Cause.fail(
        new KinChatError({
          reason: "not_allowed",
          message: "Only the owner can remove a scheduled post.",
        }),
      ),
    );
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () =>
    root.render(<KinSocialWeekCard week={week} environmentId={"env-1" as never} />),
  );
  const button = (label: string) =>
    [...container.querySelectorAll("button")].find((each) => each.textContent === label)!;
  expect(button("Confirm the week").dataset.tone).toBe("primary");
  await act(async () => button("Remove").click());
  expect(host.posted).toHaveLength(1);
  expect(container.textContent).toContain("Only the owner can remove a scheduled post.");
  expect(button("Confirm the week").dataset.tone).toBe("outline");
  await act(async () => root.unmount());
});

it("client week card renders preview and enabled Confirm with no client-OK switch", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const clientWeek = {
    ...week,
    group: { kind: "client", label: "Lumen Studio" },
    eyebrow: "Lumen Studio · client",
    clientReview: {
      previewLabel: "Make a preview to send the client",
      making: false,
      preview: null,
      canPreview: true,
    },
  } as unknown as KinSocialWeekView;
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () =>
    root.render(<KinSocialWeekCard week={clientWeek} environmentId={"env-1" as never} />),
  );
  const button = (label: string) =>
    [...container.querySelectorAll("button")].find((each) => each.textContent === label)!;
  expect(container.textContent).not.toContain("said OK");
  expect(button("Make a preview to send the client").disabled).toBe(false);
  expect(button("Confirm the week").disabled).toBe(false);
  await act(async () => root.unmount());
});
