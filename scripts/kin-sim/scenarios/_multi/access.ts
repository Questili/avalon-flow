// oxlint-disable effecttsgo/node-builtin-import -- fresh fixture request IDs.
import * as NodeCrypto from "node:crypto";
import {
  KinChat,
  KinChatMembersResult,
  KinProjectDetail,
  KinProjectPeopleResult,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { observe } from "../../multi/browser.ts";
import { targetOf } from "../../capture/web-actions.ts";
import { personIdOf } from "../../../kin-verify/actors.ts";
import type { Host } from "../../capture/host.ts";
import type { Actor, MultiScenario, Witness } from "../../multi/types.ts";
import { BRIEF, BRIEF_TITLE, docWeb, readBrief } from "../docs-files/doc-fixtures.ts";

export const text = (text: string): Witness & { hidden?: false } => ({
  target: `text:${text}`,
  scroll: true,
});
export const actor = (person: Actor["person"], route: string, gate = false): Actor => ({
  person,
  route,
  gate,
});
const chat = Schema.decodeUnknownSync(KinChat);
const members = Schema.decodeUnknownSync(KinChatMembersResult);
const project = Schema.decodeUnknownSync(KinProjectDetail);
const projectPeople = Schema.decodeUnknownSync(KinProjectPeopleResult);

export async function group(host: Host, title: string, agentIds: readonly string[] = []) {
  return chat(
    await host.sim.rpc("owner", "kin.groups.create", {
      title,
      personIds: [personIdOf(host.instance, "zoya")],
      agentIds,
    }),
  );
}

export const access: readonly MultiScenario[] = [
  {
    id: "delete-open-doc",
    title: "A doc is deleted while both devices have it open",
    async prepare({ sim }) {
      const deleted = {
        target: "contains:This doc is deleted. Restore brings it back as it was.",
        scroll: true,
      };
      return {
        actors: { a: actor("owner", docWeb), b: actor("owner", docWeb) },
        cleanup: async () => {
          await sim.rpc("owner", "kin.docs.delete", { key: BRIEF, deleted: false });
        },
        phases: [
          { name: "both-reading", witness: { a: [text(BRIEF_TITLE)], b: [text(BRIEF_TITLE)] } },
          {
            name: "deleted-by-first-device",
            different: { actor: "b", anchor: deleted },
            a: async () => {
              await sim.rpc("owner", "kin.docs.delete", { key: BRIEF, deleted: true });
              if (!(await readBrief(sim)).archived) throw new Error("The deletion did not commit");
            },
            witness: { a: [deleted], b: [deleted] },
          },
        ],
      };
    },
  },
  {
    id: "remove-from-chat",
    title: "The owner removes a teammate while they are reading the group",
    async prepare(host) {
      const title = "North desk press handoff";
      const { chatId } = await group(host, title);
      const { members: people } = members(
        await host.sim.rpc("owner", "kin.chat.members", { chatId }),
      );
      const person = personIdOf(host.instance, "zoya");
      const member = people.find(
        ({ principal }) => principal._tag === "person" && principal.personId === person,
      );
      if (!member) throw new Error("Fixture group is missing Zoya");
      const denied = text("You were removed from this chat");
      return {
        actors: { a: actor("owner", chatId), b: actor("zoya", chatId) },
        phases: [
          { name: "both-reading", witness: { a: [text(title)], b: [text(title)] } },
          {
            name: "teammate-removed",
            different: { actor: "b", anchor: denied },
            a: async () => {
              await host.sim.rpc("owner", "kin.groups.removeMember", {
                chatId,
                memberId: member.memberId,
              });
            },
            witness: { a: [text(title)], b: [denied] },
          },
        ],
      };
    },
  },
  {
    id: "remove-from-project",
    title: "The owner removes a teammate while they are reading a project",
    async prepare(host) {
      const who = { _tag: "person", personId: personIdOf(host.instance, "arjun") };
      const name = `Print desk migration ${NodeCrypto.randomUUID().slice(0, 6)}`;
      const { key } = project(
        await host.sim.rpc("owner", "kin.work.createProject", {
          name,
          members: [who],
          clientRequestId: NodeCrypto.randomUUID(),
        }),
      );
      const route = `clients?project=${key}`;
      const title = text(name);
      const denied = text("This project isn't here any more");
      return {
        actors: { a: actor("owner", route), b: actor("arjun", route) },
        phases: [
          { name: "both-reading", witness: { a: [title], b: [title] } },
          {
            name: "teammate-removed-while-open",
            different: { actor: "b", anchor: denied, verifiedAt: "reopened-after-removal" },
            a: async (_view, session) => {
              const changed = projectPeople(
                await host.sim.rpc("owner", "kin.work.projectPeople", { key, remove: [who] }),
              );
              if (
                changed.members.some(
                  (person) => person._tag === "person" && person.personId === who.personId,
                )
              )
                throw new Error("Project membership removal did not commit");
              session.note("project-membership-removed", true);
            },
            after: async ({ b, note }) => {
              note("old-project-title-still-visible", await observe(b.page, title));
            },
            witness: { a: [title] },
          },
          {
            name: "reopened-after-removal",
            b: async (view) => {
              await view.go(route);
            },
            witness: { a: [title], b: [denied] },
          },
        ],
      };
    },
  },
  {
    id: "remove-from-company",
    title: "The owner ends access while a teammate is signed in",
    async prepare(host) {
      const people = personIdOf(host.instance, "arjun");
      const denied = text("Your access to Avalon Flow has ended");
      return {
        actors: { a: actor("owner", "tasks"), b: actor("arjun", "tasks") },
        phases: [
          { name: "both-signed-in", witness: { a: [text("Tasks")], b: [text("Tasks")] } },
          {
            name: "access-removed-while-open",
            different: { actor: "b", anchor: denied, verifiedAt: "reopened-after-removal" },
            a: async (_view, { b, note }) => {
              const closed = b.wire.closed();
              await host.sim.rpc("owner", "kin.people.removeAccess", { personId: people });
              await b.wire.waitClose(closed);
              const response = await b.page
                .context()
                .request.get(new URL("/api/auth/session", host.sim.web).href);
              if (
                !response.ok() ||
                ((await response.json()) as { authenticated?: boolean }).authenticated !== false
              )
                throw new Error("The revoked browser still has a valid session");
              note("old-session-authenticated", false);
              await targetOf(b.page, "prefix:Offline. Last updated").first().waitFor();
            },
            witness: {
              a: [text("Tasks")],
              b: [{ target: "prefix:Offline. Last updated", scroll: true }],
            },
          },
          {
            name: "reopened-after-removal",
            b: async (view) => {
              await view.go("tasks");
            },
            witness: { a: [text("Tasks")], b: [denied] },
          },
        ],
      };
    },
  },
  {
    id: "role-changed-signed-in",
    title: "A co-owner is demoted while reading Money",
    async prepare(host) {
      const personId = personIdOf(host.instance, "meera");
      const denied = text("Money isn't open to you");
      return {
        actors: { a: actor("owner", "money"), b: actor("meera", "money") },
        cleanup: async () => {
          await host.sim.rpc("owner", "kin.people.setAccess", { personId, access: "co_owner" });
        },
        phases: [
          {
            name: "both-reading-money",
            witness: { a: [text("Clients owe you")], b: [text("Clients owe you")] },
          },
          {
            name: "role-demoted",
            different: { actor: "b", anchor: denied },
            a: async () => {
              await host.sim.rpc("owner", "kin.people.setAccess", { personId, access: "member" });
            },
            witness: { a: [text("Money")], b: [denied] },
          },
        ],
      };
    },
  },
];
