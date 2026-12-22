import { EnvironmentId, AvalonChatId, AvalonOrgId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../test/render";
import { appAtomRegistry, AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonAskRecord } from "./AvalonAskRecord";
import { avalonDraftAtom, avalonDraftKey } from "./avalonDraft";

const made = vi.hoisted(() => ({ agents: [] as Array<string> }));

// Arjun may message Chief of staff, whom he has a chat with, and Finance, whom he has never messaged.
vi.mock("./avalonClient", async () => {
  const { commandRun } = await import("../../test/commandRun");
  const { Atom: A, AsyncResult: R } = await import("effect/reactivity");
  const agent = (agentId: string, name: string) => ({
    orgId: "ambermill",
    agentId,
    name,
    intro: "",
    ownerName: "Rhea",
  });
  const leads = A.make(
    R.success({
      leads: [],
      contacts: [{ ...agent("chief", "Chief of staff"), chatId: "arjun-chief" }],
      messageable: [agent("chief", "Chief of staff"), agent("finance", "Finance")],
    }),
  ).pipe(A.keepAlive);
  return {
    avalonClient: {
      leads: () => leads,
      chatWithAgent: {
        run: commandRun(
          async (_registry: unknown, { input }: { readonly input: { agentId: string } }) => {
            made.agents.push(input.agentId);
            return R.success({ chatId: `arjun-${input.agentId}` });
          },
        ),
      },
    },
  };
});

const environmentId = EnvironmentId.make("env-1");
const orgId = AvalonOrgId.make("ambermill");
const taskPath = "/avalon/env-1/ambermill/tasks?task=W-5";

describe("Ask an agent about a task", () => {
  it("makes the chat with an agent never messaged, lands in it with the draft, and Back returns to the task", async () => {
    made.agents = [];
    await using screen = await render(
      <AppAtomRegistryProvider>
        <AvalonAskRecord
          environmentId={environmentId}
          orgId={orgId}
          record={{ key: "W-5", title: "SMS reminder integration" }}
        />
      </AppAtomRegistryProvider>,
      { router: "/avalon/env-1/ambermill/tasks" },
    );
    const history = screen.router!.history;
    // The task was opened from the list, as Tasks does.
    history.push(taskPath);

    await userEvent.click(page.getByRole("button", { name: "Ask an agent" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Finance" }));

    await vi.waitFor(() =>
      expect(history.location.pathname).toBe("/avalon/env-1/ambermill/arjun-finance"),
    );
    expect(made.agents).toEqual(["finance"]);
    expect(
      appAtomRegistry.get(
        avalonDraftAtom(avalonDraftKey(environmentId, orgId, AvalonChatId.make("arjun-finance"))),
      ),
    ).toBe("About W-5 (SMS reminder integration): ");

    history.back();
    await vi.waitFor(() =>
      expect(`${history.location.pathname}${history.location.search}`).toBe(taskPath),
    );
  });
});
