import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";

import { systemWho } from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import type { Cmd } from "../spaceEngine/types.ts";

/** A small invented company's Space: clients and their people, papers sent by mail, tasks, bills. */
const STUDIO = `
space: studio
name: Studio
kinds:
  clients:
    title: name
    words: {one: Client, many: Clients}
    fields:
      name: {type: text, need: true}
    values:
      billed: "sum(invoices.total where stage != 'void')"
  contacts:
    title: name
    words: {one: Contact, many: Contacts}
    fields:
      name: {type: text, need: true}
      client: {type: link, to: clients}
      emails: {type: text, many: true, as: email}
    stages: {active: {}, left: {}}
    moves:
      leave: {from: [active], to: left}
    done: "stage = 'left'"
    takes: {received_mail: {from: emails, about: client}}
  invoices:
    title: what
    words: {one: Invoice, many: Invoices}
    currency: own
    fields:
      number: {type: serial, pattern: "INV/26-27/{000}", at: issue}
      what: {type: text, need: true}
      client: {type: link, to: clients}
      total: {type: money}
    stages: {draft: {}, issued: {}, sent: {}, void: {locks: true}}
    moves:
      issue: {from: [draft], to: issued}
      send: {from: [draft, issued], to: sent, on: sent}
      redraft: {from: [sent], to: draft}
      void: {from: [draft, issued, sent], to: void}
    done: "stage = 'void'"
  tasks:
    title: what
    words: {one: Task, many: Tasks}
    fields:
      what: {type: text, need: true}
      holder: {type: person}
      client: {type: link, to: clients}
    stages: {open: {}, done: {}}
    moves:
      finish: {from: [open], to: done}
    done: "stage = 'done'"
  touches:
    posted: true
    title: note
    words: {one: Touch, many: Touches}
    fields:
      client: {type: link, to: clients, need: true}
      contact: {type: link, to: contacts}
      how: {type: choice, of: [call, email], need: true}
      at: {type: date, time: true, need: true}
      note: {type: text}
      by: {type: person, auto: true, start: "me"}
    takes:
      sent_mail: {about: client, contact: contact, how: how, how_is: email, at: at, what: note}
  expenses:
    title: what
    words: {one: Expense, many: Expenses}
    currency: own
    fields:
      what: {type: text, need: true}
      vendor: {type: text}
      amount: {type: money, need: true}
      tax: {type: money}
      bought: {type: date}
      category: {type: choice, of: [software, other]}
      funded_by: {type: person}
      payback: {type: choice, of: [owed, not reimbursable]}
      looks_after: {type: person, start: "me"}
      receipt: {type: file}
      notes: {type: text, long: true}
    stages: {open: {}, void: {}}
    moves:
      void: {from: [open], to: void}
    done: "stage = 'void'"
    takes:
      bills:
        title: what
        amount: amount
        day: bought
        from: vendor
        file: receipt
        tax: tax
        category: category
        payer: funded_by
        payback: payback
        notes: notes
        owner: looks_after
        void_move: void
roles:
  team:
    clients: {see: "1 = 1", show: all}
    contacts: {see: "1 = 1", show: all}
    tasks: {see: "holder = me", show: all, do: [edit, finish]}
    touches: {see: "1 = 1", show: all, do: [add]}
`;

let acts = 0;
/** Writes as the owner does in the app; a refusal fails the test with the store's own words. */
export const inStudio = Effect.fn("studio.act")(function* (
  orgId: AvalonOrgId,
  by: AvalonPersonId,
  ...commands: ReadonlyArray<Cmd>
) {
  const done = yield* (yield* spaceStore()).act(orgId, systemWho(by), {
    requestId: `studio-${++acts}`,
    via: "app",
    commands: [...commands],
  });
  if (!("ok" in done))
    return yield* Effect.die(new Error("no" in done ? done.no : "It asks something first."));
  return done;
});

export const openStudio = Effect.fn("studio.open")(function* (
  orgId: AvalonOrgId,
  by: AvalonPersonId,
) {
  const store = yield* spaceStore();
  const published = yield* store.publish(orgId, {
    sources: [{ space: "studio", version: 1, body: STUDIO }],
    over: (yield* store.company(orgId)).definition,
    checkId: "studio",
    by,
  });
  if (!published.ok) return yield* Effect.die(new Error(published.say));
});

export const joinStudio = Effect.fn("studio.join")(function* (
  orgId: AvalonOrgId,
  by: AvalonPersonId,
  person: AvalonPersonId,
) {
  yield* (yield* spaceStore()).setRoles(orgId, { space: "studio", person, roles: ["team"], by });
});

/** A studio record as the owner sees it. */
export const studioRecord = Effect.fn("studio.record")(function* (orgId: AvalonOrgId, id: string) {
  return yield* (yield* spaceStore()).record(orgId, systemWho(), id);
});
export const studioRows = Effect.fn("studio.rows")(function* (orgId: AvalonOrgId, kind: string) {
  return (yield* (yield* spaceStore()).list(orgId, systemWho(), { kind, size: 200 }))?.rows ?? [];
});
