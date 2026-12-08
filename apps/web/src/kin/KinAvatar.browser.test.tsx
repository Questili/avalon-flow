import { kinAgentAvatar } from "@t3tools/client-runtime/kin/kinScreenState";
import { describe, expect, it } from "vite-plus/test";

import { render } from "../../test/render";
import { KinAvatar } from "./KinAvatar";

describe("KinAvatar", () => {
  it("marks an agent and a person apart, a person by initials, each named only by the row", async () => {
    await using screen = await render(
      <ul>
        <li aria-label="Finance">
          <KinAvatar avatar={kinAgentAvatar("finance")} size="sm" />
        </li>
        <li aria-label="Meera">
          <KinAvatar
            avatar={{ kind: "person", seed: "person:meera", name: "Meera Iyer" }}
            size="sm"
          />
        </li>
      </ul>,
    );
    const agent = screen.getByRole("listitem", { name: "Finance" });
    const person = screen.getByRole("listitem", { name: "Meera" });
    await expect.element(agent).toBeVisible();
    expect(
      agent.element().querySelector("[data-kin-avatar]")?.getAttribute("data-kin-avatar"),
    ).toBe("agent");
    expect(
      person.element().querySelector("[data-kin-avatar]")?.getAttribute("data-kin-avatar"),
    ).toBe("person");
    expect(screen.getByRole("img").elements()).toHaveLength(0);
    // A person is their initials, never a face.
    expect(person.element().querySelector("[data-kin-initials]")?.textContent).toBe("MI");
    expect(person.element().querySelector("img")).toBeNull();
  });

  it("draws a group as a few of its members, never one face", async () => {
    const meera = { kind: "person", seed: "person:meera", name: "Meera Iyer" } as const;
    const arjun = { kind: "person", seed: "person:arjun", name: "Arjun Rao" } as const;
    await using screen = await render(
      <ul>
        <li aria-label="Launch">
          <KinAvatar
            avatar={{
              kind: "group",
              seed: "chat:launch",
              members: { shown: [kinAgentAvatar("finance"), meera, arjun], count: 5 },
            }}
          />
        </li>
        <li aria-label="Pair">
          <KinAvatar
            avatar={{ kind: "group", seed: "chat:pair", members: { shown: [meera], count: 1 } }}
          />
        </li>
      </ul>,
    );
    const launch = screen.getByRole("listitem", { name: "Launch" }).element();
    const faces = [...launch.querySelectorAll("[data-kin-group-face]")].map((face) =>
      face.getAttribute("data-kin-group-face"),
    );
    expect(faces).toEqual(["agent", "person", "more"]);
    expect(launch.querySelector("[data-kin-initials]")?.textContent).toBe("MI");
    expect(launch.textContent).toContain("+3");
    // One member alone would read as that person: a group of one is the people symbol.
    const pair = screen.getByRole("listitem", { name: "Pair" }).element();
    expect(pair.querySelector("[data-kin-group-symbol]")).not.toBeNull();
    expect(pair.querySelector("[data-kin-initials]")).toBeNull();
  });
});
