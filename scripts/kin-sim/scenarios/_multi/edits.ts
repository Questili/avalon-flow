// oxlint-disable effecttsgo/node-builtin-import -- fresh request IDs for isolated fixture records.
import * as NodeCrypto from "node:crypto";
import type { Host } from "../../capture/host.ts";
import { targetOf, webAction } from "../../capture/web-actions.ts";
import type { MultiScenario, Recipe, Session, View, Walk, Witness } from "../../multi/types.ts";
import { readBrief, docWeb } from "../docs-files/doc-fixtures.ts";

const win = "The morning shift has the final plan";
const lose = "The evening shift proposed another plan";
// Witness the wording shipped on this screen, independently of the code that selects it.
const KIN_CHANGED =
  "This changed while you were looking at it. Here is the latest, so check it and try again.";
const KIN_WORK_EDIT_CHANGED =
  "This changed while you were looking at it. The latest is shown and your edit is still here. Save again to keep it.";
const KIN_WORK_FORM_CHANGED =
  "This changed while you were editing. What you typed is still here. Check what's new, then save again.";
const changedDoc =
  "This section changed since you opened it, so your change wasn't saved. Copy what you wrote, then open the doc again.";
const tap = (target: string) => ({ do: "tap", target }) as const;

interface Edit {
  readonly route: string;
  readonly method: string;
  readonly opening: string;
  readonly open: Walk;
  readonly field: string;
  readonly conflict?: string;
  readonly committed: () => Promise<boolean>;
  readonly cleanup?: () => Promise<void>;
}

function editRace(id: string, setup: (host: Host) => Promise<Edit>): MultiScenario {
  return {
    id: `edit-${id}`,
    title: `Two devices edit the same ${id}`,
    async prepare(host): Promise<Recipe> {
      const edit = await setup(host);
      const conflict = { target: `text:${edit.conflict ?? KIN_CHANGED}`, scroll: true };
      const draft = (value: string): Witness => ({ target: edit.field, value, scroll: true });
      let bCursor: number;
      let aBase: string | number | undefined;
      const submit =
        (label: string): Walk =>
        async ({ page, wire }, session) => {
          const cursor = wire.cursor();
          await webAction(page, session.sim(), tap("role:button:Save"));
          const request = await wire.request(edit.method, cursor, { exit: label === "a" });
          if (label === "a" && request.exit?.ok !== true)
            throw new Error("First save was not accepted");
          if (label === "b") bCursor = cursor;
          else aBase = baseOf(request.payload);
          session.note(`${label}-base`, baseOf(request.payload));
        };
      return {
        actors: {
          a: { person: "owner", route: edit.route },
          b: { person: "owner", route: edit.route, gate: true },
        },
        ...(edit.cleanup ? { cleanup: edit.cleanup } : {}),
        phases: [
          {
            name: "same-record",
            witness: {
              a: [{ target: edit.opening, scroll: true }],
              b: [{ target: edit.opening, scroll: true }],
            },
          },
          {
            name: "two-drafts",
            a: async (view, s) => {
              await walk(edit.open, view, s);
              await webAction(view.page, s.sim(), { do: "type", target: edit.field, value: win });
            },
            b: async (view, s) => {
              await walk(edit.open, view, s);
              await webAction(view.page, s.sim(), { do: "type", target: edit.field, value: lose });
            },
            witness: { a: [draft(win)], b: [draft(lose)] },
          },
          {
            name: "second-save-in-flight",
            b: async (view, session) => {
              view.wire.arm(edit.method);
              await walk(submit("b"), view, session);
            },
            witness: { a: [draft(win)], b: [draft(lose)] },
          },
          {
            name: "first-save-wins",
            different: { actor: "b", anchor: conflict },
            a: submit("a"),
            after: async (session) => {
              if (!(await edit.committed())) throw new Error("First value is not durable");
              const sent = await session.b.wire.request(edit.method, bCursor);
              session.b.wire.release();
              const lost = await session.b.wire.request(edit.method, bCursor, { exit: true });
              session.note("second-save-exit", lost.exit);
              if (
                lost.exit?.ok !== false ||
                lost.exit.reason !== "conflict" ||
                aBase === undefined ||
                baseOf(sent.payload) !== aBase ||
                !(await edit.committed())
              )
                throw new Error(
                  "Second save did not conflict on the original base and preserve the first value",
                );
            },
            witness: {
              a: [{ target: `text:${win}`, scroll: true }],
              b: [conflict, { target: "button:Try again", hidden: true }],
            },
          },
        ],
      };
    },
  };
}

function baseOf(input: unknown) {
  const held = input as { rev?: number; hash?: string };
  return held.rev ?? held.hash;
}

async function walk(walk: Walk, view: View, session: Session) {
  if (typeof walk === "function") return walk(view, session);
  for (const action of walk) {
    try {
      await webAction(view.page, session.sim(), action);
    } catch (cause) {
      throw new Error(
        `Edit action did not reach ${"target" in action ? action.target : action.do}`,
        { cause },
      );
    }
  }
}

export const edits = [
  editRace("task", async ({ sim }) => {
    const { key } = (await sim.rpc("owner", "kin.work.create", {
      title: "Review the morning shift plan",
      notes: "Make sure the print desk can use it.",
      clientRequestId: NodeCrypto.randomUUID(),
    })) as { key: string };
    return {
      route: `tasks?task=${key}`,
      method: "kin.work.update",
      opening: "text:Review the morning shift plan",
      open: [tap("button:Edit the brief")],
      field: "role:textbox:Title",
      conflict: KIN_WORK_EDIT_CHANGED,
      committed: async () =>
        ((await sim.rpc("owner", "kin.work.get", { key })) as { title: string }).title === win,
    };
  }),
  editRace("client", async ({ sim }) => {
    const nonce = NodeCrypto.randomUUID();
    const name = `Harborlight Press ${nonce.slice(0, 6)}`;
    const { key } = (await sim.rpc("owner", "kin.work.createParty", {
      name,
      clientRequestId: nonce,
    })) as { key: string };
    return {
      route: `clients?client=${key}`,
      method: "kin.work.updateParty",
      opening: `text:${name}`,
      open: [tap("button:Edit")],
      field: "role:textbox:Client name",
      conflict: KIN_WORK_FORM_CHANGED,
      committed: async () =>
        ((await sim.rpc("owner", "kin.work.party", { key })) as { party: { name: string } }).party
          .name === win,
      cleanup: async () => {
        const { party } = (await sim.rpc("owner", "kin.work.party", { key })) as {
          party: { name: string; rev: number };
        };
        if (party.name === win)
          await sim.rpc("owner", "kin.work.updateParty", { key, rev: party.rev, name });
      },
    };
  }),
  editRace("doc", async ({ sim }) => {
    const original = "Patients book, move and cancel clinic appointments from their phone.";
    const latest = async () => {
      const doc = await readBrief(sim);
      const goal = doc.outline.find(({ id }) => id === "goal");
      if (!goal) throw new Error("The seeded brief has no Goal section");
      return { doc, goal };
    };
    return {
      route: docWeb,
      method: "kin.docs.editSection",
      opening: "text:Goal",
      open: async ({ page }) => {
        const section = page
          .locator("section")
          .filter({ has: page.getByRole("heading", { name: "Goal", exact: true }) })
          .last();
        const actions = targetOf(section, "button:Section actions");
        if (await actions.count()) await actions.click();
        else
          await page.getByRole("button", { name: "Section actions", exact: true }).first().click();
        await page.getByRole("menuitem", { name: "Change this", exact: true }).click();
      },
      field: "role:textbox:Changing Goal",
      conflict: changedDoc,
      committed: async () => (await readBrief(sim)).body.includes(win),
      cleanup: async () => {
        const { doc, goal } = await latest();
        if (doc.body.includes(win))
          await sim.rpc("owner", "kin.docs.editSection", {
            key: doc.key,
            section: goal.id,
            hash: goal.hash,
            text: original,
            clientRequestId: NodeCrypto.randomUUID(),
          });
      },
    };
  }),
  editRace("deal", async ({ sim }) => {
    const title = `Harborlight printer retainer ${NodeCrypto.randomUUID().slice(0, 6)}`;
    const {
      deal: { key },
    } = (await sim.rpc("owner", "kin.work.createDeal", {
      party: "C-1",
      title,
      clientRequestId: NodeCrypto.randomUUID(),
    })) as { deal: { key: string } };
    return {
      route: `clients?tab=deals&task=${key}`,
      method: "kin.work.updateDeal",
      opening: `text:${title}`,
      open: [tap("button:Edit")],
      field: "role:textbox:What",
      committed: async () =>
        ((await sim.rpc("owner", "kin.work.deal", { key })) as { deal: { title: string } }).deal
          .title === win,
      cleanup: async () => {
        const { deal } = (await sim.rpc("owner", "kin.work.deal", { key })) as {
          deal: { title: string; rev: number };
        };
        if (deal.title === win)
          await sim.rpc("owner", "kin.work.updateDeal", { key, rev: deal.rev, title });
      },
    };
  }),
] as const;
