import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const alerts: Array<ReadonlyArray<unknown>> = [];

vi.mock("react-native", () => ({
  View: ({ children }: Props) => <div>{children}</div>,
  Pressable: ({ children, onPress }: Props) => (
    <div role="button" onClick={onPress as () => void}>
      {children}
    </div>
  ),
  Alert: { alert: (...said: ReadonlyArray<unknown>) => alerts.push(said) },
}));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: Props) => <i data-symbol={JSON.stringify(name)} />,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children, numberOfLines }: Props) => (
    <p data-lines={String(numberOfLines ?? "any")}>{children}</p>
  ),
  AppTextInput: () => <input />,
}));
vi.mock("../../components/ui/SecretTextInput", () => ({
  SecretTextInput: ({ accessibilityLabel }: Props) => (
    <input type="password" aria-label={String(accessibilityLabel)} />
  ),
}));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label }: Props) => <button type="button">{String(label)}</button>,
}));
vi.mock("../../components/ui/Chip", () => ({ Chip: () => null }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => null }));
vi.mock("../../state/server", () => ({
  serverEnvironment: { answerSecretRequest: {}, configValueAtom: () => ({}) },
}));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => false }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => async () => ({}) }));
vi.mock("../../lib/openExternalUrl", () => ({ tryOpenExternalUrl: () => {} }));

import { SecretRequestCard } from "./SecretRequestCard";

const ENV = "env-1" as EnvironmentId;
const asked = {
  type: "secret_request",
  id: "secret-1",
  threadId: "chief-thread",
  label: "GST portal password for the Juniper Cold Chain filing",
  reason: "To file this month's return.",
  delivery: "file",
} as const;

function draw(item: object) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  const root = createRoot(host);
  act(() =>
    root.render(
      <SecretRequestCard
        environmentId={ENV}
        projectedItem={{ item: item as never, visibility: "local" }}
        iconColor="#888"
      />,
    ),
  );
  return {
    /** What is read, without the marks that keep a label's direction to itself. */
    text: () => (host.textContent ?? "").replace(/[\u2066-\u2069]/g, ""),
    /** What tapping the card's short privacy line says. */
    note: () => {
      alerts.length = 0;
      act(() => host.querySelector<HTMLElement>("[role=button]")?.click());
      return alerts;
    },
    host,
    [Symbol.dispose]: () => act(() => root.unmount()),
  };
}

it("asks with Save, and says before the answer what the answered card will say", () => {
  using card = draw({ ...asked, secretStatus: "pending" });
  expect(card.host.querySelector("input[type=password]")).not.toBeNull();
  expect([...card.host.querySelectorAll("button")].map((one) => one.textContent)).toEqual([
    "Save",
    "Decline",
  ]);
  expect(card.text()).toContain("Agent access for 24h");
  expect(card.note()).toEqual([
    [asked.label, "Goes into a file the agent can read for 24 hours. Not shown in chat."],
  ]);
  expect(card.text()).not.toMatch(/secur|privat/i);
});

it.each([
  {
    what: "one file",
    item: { ...asked, secretStatus: "saved" },
    line: "In a file the agent can read for 24 hours. Not shown in chat.",
  },
  {
    what: "several files",
    item: {
      ...asked,
      fields: [
        { name: "user", label: "User ID" },
        { name: "password", label: "Password" },
      ],
      secretStatus: "saved",
    },
    line: "In files the agent can read for 24 hours. Not shown in chat.",
  },
  { what: "refused", item: { ...asked, secretStatus: "declined" }, line: "Declined" },
])("answered ($what), it says so in full, holds no input, and wraps", ({ item, line }) => {
  using card = draw(item);
  expect(card.text()).toContain(`${asked.label} · ${line}`);
  expect(card.host.querySelector("input")).toBeNull();
  // No line cap: at the largest text on a narrow phone, the line wraps instead of cutting off.
  const row = [...card.host.querySelectorAll("p")].find((one) => one.textContent?.includes(line));
  expect(row?.dataset.lines).toBe("any");
});

it("a connection's key card names its one use, before and after the answer", () => {
  const key = {
    ...asked,
    label: "ShipBob key",
    delivery: undefined,
    use: { kind: "connection_key", label: "ShipBob" },
  } as const;
  const words = "Used once to replace ShipBob's key. Not stored in chat.";
  using pending = draw({ ...key, secretStatus: "pending" });
  expect(pending.host.querySelector("input[type=password]")).not.toBeNull();
  expect(pending.text()).toContain("Hidden from agent");
  expect(pending.note()).toEqual([["ShipBob key", words]]);
  expect(pending.text()).not.toMatch(/24 hours|24h|the agent can read|secur|privat/i);
  using answered = draw({ ...key, secretStatus: "saved" });
  expect(answered.text()).toContain(`ShipBob key · ${words}`);
  expect(answered.host.querySelector("input")).toBeNull();
});

it("a company reply's file says it goes when the reply ends, or within 25 hours", () => {
  const file = { ...asked, lifetime: "reply" } as const;
  using pending = draw({ ...file, secretStatus: "pending" });
  expect(pending.text()).toContain("Agent access for this reply");
  expect(pending.text()).not.toMatch(/24h/);
  expect(pending.note()).toEqual([
    [
      asked.label,
      "Goes into a file on the company's computer for this reply, deleted when it ends or within 25 hours. Not shown in chat.",
    ],
  ]);
  using answered = draw({ ...file, secretStatus: "saved" });
  expect(answered.text()).toContain(
    `${asked.label} · Saved to a file on the company's computer for that reply, deleted when it ends or within 25 hours. Not shown in chat.`,
  );
});
