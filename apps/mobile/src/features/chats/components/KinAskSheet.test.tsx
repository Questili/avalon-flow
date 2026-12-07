import { KinChatError } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const { phone } = vi.hoisted(() => ({
  phone: { grows: false, result: null as unknown },
}));

vi.mock("react-native", () => ({
  View: ({ children }: Props) => <div>{children}</div>,
  ScrollView: ({ children }: Props) => <section data-sticky="null">{children}</section>,
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => phone.result }));
vi.mock("../state/kinClient", () => ({ kinClient: { askCard: () => ({}) } }));
vi.mock("../../../state/atom-registry", () => ({ appAtomRegistry: { refresh: () => {} } }));
vi.mock("../../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => null,
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <p>{children}</p>,
}));
vi.mock("../../../components/ui/Button", () => ({
  Button: ({ label }: Props) => <button type="button">{String(label)}</button>,
}));
vi.mock("../../../components/ui/EmptyState", () => ({ EmptyState: () => null }));
vi.mock("../../../components/ui/ListActionRow", () => ({ ListActionRow: () => null }));
vi.mock("../../../components/ui/Sheet", () => ({
  Sheet: ({ children }: Props) => <main>{children}</main>,
}));
vi.mock("../../../components/ui/ScreenScrollView", () => ({
  ScreenScrollView: ({ children, stickyHeaderIndices }: Props) => (
    <section data-sticky={JSON.stringify(stickyHeaderIndices ?? null)}>{children}</section>
  ),
}));
vi.mock("../widgets/KinAskBlocks", () => ({
  KIN_ASK_PHONE_COPY: {
    sheetTitle: "Asked of you",
    notYours: "Not yours",
    loadFailed: "Couldn't load this ask",
  },
}));
vi.mock("../widgets/KinWidgetView", () => ({
  KinWidgetView: () => <article>the card, its answers and Dismiss</article>,
}));
vi.mock("./kinTextGrows", () => ({ useKinTextGrows: () => phone.grows }));

import { KinAskSheet } from "./KinAskSheet";

// An ask with plain options and no blocks: the older card shape.
const ask = {
  orgId: "org-1",
  chatId: "finance-rhea",
  widgetId: "choice:a1",
  messageId: "a1",
  widgetClass: "native",
  type: "choice",
  revision: 1,
  state: {
    question: "Correct the Juniper Cold Chain payment?",
    detail: "The bank shows a smaller amount arrived.",
    options: [
      { optionId: "record", label: "Record correction" },
      { optionId: "leave", label: "Leave it as recorded" },
    ],
    askId: "ask-1",
    addressedTo: { kind: "owner_level" },
    answer: null,
  },
  source: null,
  feed: null,
  awaiting: [],
  pinnedAt: null,
  closedAt: null,
  updatedAt: "2026-11-30T08:00:00.000Z",
};

const sheet = () =>
  renderToStaticMarkup(
    <KinAskSheet
      askId={"ask-1" as never}
      environmentId={"env-1" as never}
      viewerPersonId={null}
      onOpenLink={() => {}}
      onClose={() => {}}
    />,
  );

it("set larger, pins the ask's question over its answers and Dismiss as they scroll", () => {
  phone.result = AsyncResult.success({ kind: "card", ask: { widget: ask } });
  phone.grows = false;
  expect(sheet()).toContain('data-sticky="null"');
  expect(sheet()).not.toContain("Correct the Juniper Cold Chain payment?");
  phone.grows = true;
  const html = sheet();
  expect(html).toContain('data-sticky="[0]"');
  const pinned = html.indexOf("Correct the Juniper Cold Chain payment?");
  expect(pinned).toBeGreaterThan(-1);
  expect(pinned).toBeLessThan(html.indexOf("the card, its answers and Dismiss"));
});

it("a read that got no answer puts Try again right under its heading, before the reason", () => {
  phone.grows = true;
  phone.result = AsyncResult.failure(Cause.fail(new Error("socket closed")));
  const html = sheet();
  const retry = html.indexOf(">Try again<");
  expect(retry).toBeGreaterThan(html.indexOf("Couldn&#x27;t load this ask"));
  expect(retry).toBeLessThan(html.indexOf("Check your connection"));
});

it("a refused read gives its reason and no Try again", () => {
  phone.result = AsyncResult.failure(
    Cause.fail(new KinChatError({ reason: "not_allowed", message: "This ask isn't yours." })),
  );
  const html = sheet();
  expect(html).toContain("This ask isn&#x27;t yours.");
  expect(html).not.toContain("Try again");
});
