import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Cause from "effect/Cause";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

import { AvalonPeoplePickScreen } from "./AvalonPeoplePickScreen";

type Props = { readonly children?: ReactNode };
const { profiles, leads, mayInvite } = vi.hoisted(() => ({
  profiles: vi.fn(),
  leads: vi.fn(),
  mayInvite: vi.fn(() => false),
}));
vi.mock("react-native", () => ({
  ActivityIndicator: () => null,
  Text: ({ children }: Props) => <p>{children}</p>,
  TextInput: ({ placeholder }: { placeholder?: string }) => <input placeholder={placeholder} />,
  Pressable: ({ children }: Props) => <button type="button">{children}</button>,
  View: ({ children }: Props) => <div>{children}</div>,
  Keyboard: { dismiss: () => {} },
  Platform: { OS: "ios" },
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));
vi.mock("gt-react-native", () => ({
  useGT: () => (strings: TemplateStringsArray) => strings.join(""),
  useMessages: () => (value: unknown) => {
    if (typeof value === "string") return value;
    if (
      typeof value === "object" &&
      value !== null &&
      "tree" in value &&
      Array.isArray(value.tree)
    ) {
      const values =
        "values" in value && typeof value.values === "object" && value.values !== null
          ? (value.values as Record<string, unknown>)
          : {};
      return value.tree
        .map((part: unknown) =>
          Array.isArray(part) ? String(values[String(part[0])] ?? "") : String(part),
        )
        .join("");
    }
    return String(value);
  },
}));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({}) }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: (value: unknown) => value }));
vi.mock("./state/avalonClient", () => ({
  avalonClient: { leads, inviteCreate: { permissionAtom: mayInvite } },
}));
vi.mock("./components/AvalonIntro", () => ({ AvalonNeedsAiLine: () => null }));
vi.mock("./state/useAvalonProfiles", () => ({ useAvalonProfiles: profiles }));
vi.mock("./state/useAvalonHost", () => ({ useAvalonHostAt: () => ({ _tag: "none" }) }));
vi.mock("../../components/ui/ErrorBanner", () => ({ ErrorBanner: () => null }));
vi.mock("../../components/ui/AppBar", () => ({ AppBar: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/ListActionRow", () => ({
  ListActionRow: ({ label }: { label: string }) => <button type="button">{label}</button>,
}));
vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: Props) => children,
}));
vi.mock("./components/AvalonScrollView", () => ({
  AvalonScrollView: ({ children }: Props) => children,
}));
vi.mock("./components/AvalonAvatar", () => ({ AvalonAvatar: () => null }));
vi.mock("./components/AvalonSegmentedControl", () => ({
  AvalonSegmentedControl: ({
    options,
  }: {
    options: ReadonlyArray<{ readonly value: string; readonly label: string }>;
  }) => (
    <div role="tablist">
      {options.map((option) => (
        <button key={option.value} type="button">
          {option.label}
        </button>
      ))}
    </div>
  ),
}));
vi.mock("../../components/ui/SearchField", () => ({
  SearchField: ({ placeholder }: { placeholder: string }) => <input placeholder={placeholder} />,
}));

const agent = { agentId: "chief", name: "Chief of staff", intro: "", ownerName: "Rhea" };
function picker(people: string[], result: unknown) {
  profiles.mockReturnValue({
    held: { profiles: people.map((displayName) => ({ personId: displayName, displayName })) },
    failed: false,
  });
  leads.mockReturnValue(result);
  return renderToStaticMarkup(
    <AvalonPeoplePickScreen
      route={{ params: { environmentId: "env-1", orgId: "org-1" } } as never}
    />,
  ).replace(/<[^>]+>/g, "");
}

describe("New chat audiences", () => {
  it("shows segmented People/Agents tabs, pages long lists, and defaults to Agents when alone", () => {
    const team = AsyncResult.success({ leads: [], messageable: [agent] });
    const mixed = picker(
      [...Array.from({ length: 40 }, (_, index) => `Member ${index}`), "Zoya"],
      team,
    );
    expect(mixed).toMatch(/People.*Agents.*Only you and they.*Show more \(16\)/);
    const own = picker([], AsyncResult.success({ leads: [agent], messageable: [agent] }));
    expect(own).toContain("Chief of staff");
    expect(own).not.toMatch(/Only you and they|Rhea/);
    expect(picker([], team)).toMatch(/nobody else can open it.*Chief of staff/);
  });

  it("keeps teammates available without mistaking failed agent discovery for an empty team", () => {
    const unavailable = AsyncResult.failure(Cause.fail(new Error("offline")));
    expect(picker(["Zoya"], unavailable)).toContain("Zoya");
    const failed = picker([], unavailable);
    expect(failed).toContain("load your agents");
    expect(failed).not.toContain("Nobody else");
    const alone = AsyncResult.success({ leads: [] });
    expect(picker([], alone)).toMatch(/^(?!.*Add teammate).*Nobody else/);
    mayInvite.mockReturnValue(true);
    expect(picker([], alone)).toMatch(/Nobody else.*Add teammate/);
    mayInvite.mockReturnValue(false);
  });
});
