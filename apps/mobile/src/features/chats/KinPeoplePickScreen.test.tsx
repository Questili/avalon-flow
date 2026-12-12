import { AsyncResult } from "effect/reactivity";
import * as Cause from "effect/Cause";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

import { KinPeoplePickScreen } from "./KinPeoplePickScreen";

type Props = { readonly children?: ReactNode };
const { profiles, leads } = vi.hoisted(() => ({ profiles: vi.fn(), leads: vi.fn() }));
vi.mock("react-native", () => ({
  View: ({ children }: Props) => <div>{children}</div>,
  Platform: { OS: "ios" },
}));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({}) }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: (value: unknown) => value }));
vi.mock("./state/kinClient", () => ({ kinClient: { leads } }));
vi.mock("./state/useKinProfiles", () => ({ useKinProfiles: profiles }));
vi.mock("./state/useKinHost", () => ({ useKinHostAt: () => ({ _tag: "none" }) }));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: {} }));
vi.mock("../../components/ui/AppBar", () => ({ AppBar: () => null }));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <p>{children}</p>,
}));
vi.mock("../../components/ui/ListActionRow", () => ({
  ListActionRow: ({ label }: { label: string }) => <button type="button">{label}</button>,
}));
vi.mock("../../components/ui/EmptyState", () => ({
  EmptyState: ({ title }: { title: string }) => <p>{title}</p>,
}));
vi.mock("../../components/ui/ErrorBanner", () => ({ ErrorBanner: () => null }));
vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: Props) => children,
}));
vi.mock("./components/KinScrollView", () => ({ KinScrollView: ({ children }: Props) => children }));
vi.mock("./components/KinAvatar", () => ({ KinAvatar: () => null }));
vi.mock("./components/KinLoadFailed", () => ({
  KinLoadFailed: ({ title }: { title: string }) => <p>{title}</p>,
}));

const agent = { agentId: "chief", name: "Chief of staff", intro: "", ownerName: "Rhea" };
function picker(people: string[], result: unknown) {
  profiles.mockReturnValue({
    held: { profiles: people.map((displayName) => ({ personId: displayName, displayName })) },
    failed: false,
  });
  leads.mockReturnValue(result);
  return renderToStaticMarkup(
    <KinPeoplePickScreen route={{ params: { environmentId: "env-1", orgId: "org-1" } } as never} />,
  ).replace(/<[^>]+>/g, "");
}

describe("New chat audiences", () => {
  it("scopes the two-person promise to People and names the reader before the agent can be picked", () => {
    const team = AsyncResult.success({ leads: [], messageable: [agent] });
    const mixed = picker(
      [...Array.from({ length: 40 }, (_, index) => `Member ${index}`), "Zoya"],
      team,
    );
    expect(mixed).toMatch(
      /People.*Only you and they.*Zoya.*Agents.*Rhea.*can see chats.*Chief of staff/,
    );
    const own = picker([], AsyncResult.success({ leads: [agent], messageable: [agent] }));
    expect(own).toContain("Chief of staff");
    expect(own).not.toMatch(/Only you and they|Rhea/);
    expect(picker([], team)).toMatch(/Rhea.*can see chats.*Chief of staff/);
  });

  it("keeps teammates available without mistaking failed agent discovery for an empty team", () => {
    const unavailable = AsyncResult.failure(Cause.fail(new Error("offline")));
    expect(picker(["Zoya"], unavailable)).toContain("Zoya");
    const failed = picker([], unavailable);
    expect(failed).toContain("load your agents");
    expect(failed).not.toContain("Nobody else");
    expect(picker([], AsyncResult.success({ leads: [] }))).toContain("Nobody else");
  });
});
