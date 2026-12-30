import type { AvalonEnginePeople, AvalonEngineVersion } from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineFeed } from "@t3tools/contracts/avalonEngineFeeds";
import type { AvalonEngineTrigger } from "@t3tools/contracts/avalonEngineTriggers";

/** Who can open a Space, once each, owners first; `everyone` when a role is the whole team's. */
export function avalonManagePeople(read: Pick<AvalonEnginePeople, "owners" | "roles">) {
  const people = new Map(read.owners.map((one) => [one.id, one.name] as const));
  for (const role of read.roles) for (const one of role.people) people.set(one.id, one.name);
  return {
    people: [...people].map(([id, name]) => ({ id, name })),
    everyone: read.roles.some((role) => role.everyone !== undefined),
  };
}

/** How many of a Space's automations are on, and whether one of those waits for a connection. */
export function avalonManageAutomations(triggers: ReadonlyArray<AvalonEngineTrigger>) {
  const on = triggers.filter((one) => one.state === "active");
  return { on: on.length, stuck: on.some((one) => one.needs.some((need) => !need.ready)) };
}

/** Mails of all a Space's senders that wait for a person. */
export const avalonManageHeld = (feeds: ReadonlyArray<Pick<AvalonEngineFeed, "held">>) =>
  feeds.reduce((all, feed) => all + feed.held, 0);

export const avalonManageVersion = (versions: ReadonlyArray<AvalonEngineVersion>) =>
  versions.find((one) => one.live)?.version ?? null;
