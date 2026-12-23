// The long bank case's company on an `up --seed empty` instance, through the real entry points:
// owner RPCs, invite links, each person's own mailbox sign-in. Then two years of mail from mail.mjs.
//   node .agents/skills/verify-avalon/scripts/long-case/seed.mjs <instance> <fixture dir> <provider instance>:<model>
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { acceptInvite, ownerToken, originOf } from "../../../../../scripts/avalon-verify/actors.ts";
import {
  instanceOf,
  ORG,
  OWNER_PERSON,
  readSeed,
  ROOT,
  writeSeed,
  writeSession,
} from "../../../../../scripts/avalon-verify/instance.ts";
import { RpcConnection } from "../../../../../scripts/avalon-verify/rpc.ts";

const [name, fixture, modelArg] = process.argv.slice(2);
if (name === undefined || fixture === undefined || modelArg === undefined) {
  console.error("Usage: seed.mjs <instance> <fixture dir> <provider instance>:<model>");
  process.exit(2);
}
const [instanceId, model] = modelArg.split(":");
const instance = instanceOf(name);
const mailboxPath = NodePath.join(instance.userdata, "avalon-fake-mail.json");
const ZONE = "Asia/Kolkata";
const ALL_DAY = { days: [0, 1, 2, 3, 4, 5, 6], start: "00:00", end: "23:59" };

const TEAM = [
  { key: "kabir", name: "Kabir Anand", tags: ["sales"], mailbox: "kabir@kestrelloom.example" },
  {
    key: "nalini",
    name: "Nalini Desai",
    tags: ["accounts"],
    mailbox: "nalini@kestrelloom.example",
    places: { money: true },
  },
];
const AGENTS = [
  {
    key: "chief",
    name: "Chief of staff",
    domain: "chief",
    charter: "Runs the company's day with the owner: people, clients, the bank and follow-ups.",
  },
  {
    key: "finance",
    name: "Finance",
    domain: "finance",
    charter: "Keeps the books: invoices, payments, bank and receipts.",
  },
];

/** Merges the generated mail into the instance's fake mailbox, keeping what the server wrote. */
function loadMail() {
  const generated = JSON.parse(NodeFS.readFileSync(NodePath.join(fixture, "mailbox.json"), "utf8"));
  const state = NodeFS.existsSync(mailboxPath)
    ? JSON.parse(NodeFS.readFileSync(mailboxPath, "utf8"))
    : {
        accounts: [],
        messages: [],
        events: [],
        calendar: [],
        codes: {},
        granted: {},
        drafts: {},
        failing: {},
        seq: 0,
      };
  for (const account of generated.accounts)
    if (!state.accounts.some((one) => one.address === account.address))
      state.accounts.push(account);
  const have = new Set(state.messages.map((one) => one.id));
  state.messages.push(...generated.messages.filter((one) => !have.has(one.id)));
  NodeFS.writeFileSync(mailboxPath, `${JSON.stringify(state)}\n`);
  return generated.messages.length;
}

/** A person signs in to their own mailbox (Settings › Connections › Your mailboxes). */
async function connectOwn(rpc, address) {
  const started = await rpc.call("avalon.connections.mineSignInStart", {
    orgId: ORG,
    service: "google",
    returnTo: "web",
  });
  const response = NodeChildProcess.execFileSync(
    process.execPath,
    ["scripts/avalon-fake-mail.ts", mailboxPath, "approve", started.authorizationUrl, address],
    { cwd: NodePath.join(ROOT, "apps", "server"), encoding: "utf8" },
  ).trim();
  await rpc.call("avalon.connections.mineSignInFinish", { orgId: ORG, response });
}

const origin = originOf(instance);
const owner = await RpcConnection.open(origin, await ownerToken(instance));
const before = readSeed(instance);
const people = {
  owner: { personId: OWNER_PERSON, displayName: "Aditya Varma" },
};
const agents = {};
try {
  await owner.call("avalon.people.setOwnerName", { orgId: ORG, displayName: "Aditya Varma" });
  await owner.call("avalon.triggers.setTimeZone", { orgId: ORG, timeZone: ZONE, chosen: true });
  const profile = await owner.call("avalon.work.companyProfile", { orgId: ORG });
  await owner.call("avalon.work.setCompanyProfile", {
    orgId: ORG,
    rev: profile.rev,
    legalName: "Kestrel Loom Supplies Pvt Ltd",
    tradeName: "Kestrel Loom",
    address: "12 Example Industrial Estate, Tiruppur 641604",
    placeOfSupply: "Tamil Nadu",
    country: "IN",
    homeCurrency: "INR",
  });
  for (const agent of AGENTS) {
    const created = await owner.call("avalon.lead.create", {
      orgId: ORG,
      name: agent.name,
      domain: agent.domain,
      charter: agent.charter,
      model: { instanceId, model },
    });
    agents[agent.key] = {
      agentId: created.agentId,
      name: agent.name,
      ownerChatId: created.ownerChatId,
    };
  }
  await owner.call("avalon.org.setTeamAgent", { orgId: ORG, agentId: agents.chief.agentId });
  for (const person of TEAM) {
    const invite = await owner.call("avalon.people.createInvite", {
      orgId: ORG,
      displayName: person.name,
    });
    const accepted = await acceptInvite(instance, invite.secret, `avalon-verify ${person.key}`);
    writeSession(instance, person.key, accepted.accessToken);
    people[person.key] = { personId: accepted.person.personId, displayName: person.name };
    if ("places" in person)
      await owner.call("avalon.people.setPlaces", {
        orgId: ORG,
        personId: accepted.person.personId,
        ...person.places,
      });
  }
  for (const [key, person] of Object.entries(people))
    await owner.call("avalon.people.updateProfile", {
      orgId: ORG,
      personId: person.personId,
      timeZone: ZONE,
      workHours: ALL_DAY,
      ...(key === "owner" ? {} : { roleTags: TEAM.find((one) => one.key === key).tags }),
    });
  writeSeed(instance, {
    ...before,
    seededAt: new Date().toISOString(),
    people,
    agents,
  });
  const loaded = loadMail();
  await connectOwn(owner, "aditya.varma@inboxly.example");
  for (const person of TEAM) {
    const rpc = await RpcConnection.open(
      origin,
      JSON.parse(
        NodeFS.readFileSync(NodePath.join(instance.meta, "sessions", `${person.key}.json`), "utf8"),
      ).accessToken,
    );
    try {
      await connectOwn(rpc, person.mailbox);
    } finally {
      rpc.close();
    }
  }
  console.log(
    `ok long-case seed: owner Aditya Varma, kabir, nalini; agents chief, finance on ${instanceId}:${model}; ${loaded} mails; own mailboxes connected for owner, kabir, nalini`,
  );
} finally {
  owner.close();
}
