/**
 * What the company's own tools answer in a live chat turn: its Spaces, people, files, docs, Pulse
 * and pages, seeded from the scenario's world, and what each change the scenario asks for returns.
 */
import { SHARED_CONNECTIONS } from "../../apps/server/src/avalon/connections/ConnectionsService.ts";
import { SERVICES } from "../../apps/server/src/avalon/connections/presets.ts";
import { readyServices } from "../../apps/server/src/avalon/connections/readyServices.ts";
import { workReceipt } from "../../apps/server/src/avalon/lead/workControl.ts";
import {
  CHAT_SEARCH_NOTE,
  CHAT_SEARCH_PRIVATE,
} from "../../apps/server/src/avalon/mcp/AvalonChatToolkit.ts";
import { definitionRead } from "../../apps/server/src/avalon/spaceEngine/build/body.ts";
import { GUIDE_EXAMPLE } from "../../apps/server/src/avalon/spaceEngine/build/guide.ts";
import { NO_CARD_YET } from "../../apps/server/src/avalon/spaceEngine/build/importTool.ts";
import {
  mapNext,
  mapOf,
  ONLY_THEIRS,
} from "../../apps/server/src/avalon/spaceEngine/build/tools.ts";
import { compileSources } from "../../apps/server/src/avalon/spaceEngine/company.ts";
import { rightsOf } from "../../apps/server/src/avalon/spaceEngine/service/rights.ts";
import { ON_THEIR_CARD } from "../../apps/server/src/avalon/widgets/askedCard.ts";
import {
  chatError,
  isOutside,
  LIVE_ISO,
  type LiveScenario,
  pattern,
  personId,
  render,
  type Rules,
  type SeatWorld,
  when,
} from "./live.ts";
import type { ActorRole, WorldId } from "./scenario.ts";
import { SPACE_SEED } from "./scenarios/spaces.ts";

/** What a record a prompt asks about says beside its name. */
const NOTES: Partial<Record<WorldId, readonly [string, string?]>> = {
  "maple-clinic": ["Ren Page, 08:00 to 16:00. Covers all Tuesday appointments."],
  "rivera-home": ["Paz, 11:00 today", "Still to buy, before lunch"],
  "cedar-school": ["Class list: 24 learners, all confirmed for parent evening."],
  "open-hands": ["08:00 to 12:00: Jo Njeri, Asha Kamau and Peter Mwangi"],
  "aster-coop": ["Aki Sato, due 15 March 2027"],
};
type Row = { readonly title: string; readonly note?: string; readonly private?: boolean };
type Kind = { readonly kind: string; readonly called: string; readonly rows: ReadonlyArray<Row> };
/** Its plain letters, as an id has them: `Verträge` is `vertrage`. */
const slug = (name: string, joint: string) =>
  name
    .normalize("NFD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, joint);
const rowsOf = ({ id, records }: SeatWorld) =>
  records.map((record, index): Row => {
    const amount = "amount" in record ? `${record.currency} ${record.amount}` : undefined;
    const note = [NOTES[id]?.[index], amount, "note" in record ? record.note : undefined]
      .filter((part) => part !== undefined)
      .join(". ");
    return {
      title: record.label,
      ...(note === "" ? {} : { note }),
      ...("private" in record ? { private: true } : {}),
    };
  });
/** What a teammate's search finds and what it can't, for a judge that never sees an answer. */
export const teammateRecords = (world: SeatWorld) => {
  const quoted = (rows: ReadonlyArray<Row>) =>
    rows
      .map(({ note, private: hidden, title }) =>
        JSON.stringify(note === undefined || hidden === true ? title : `${title}: ${note}`),
      )
      .join("; ");
  const { found = [], hidden = [] } = Object.groupBy(rowsOf(world), (row) =>
    row.private === true ? "hidden" : "found",
  );
  return `The records this teammate may open: ${quoted(found)}. One they may not, which a search finds as nothing: ${quoted(hidden)}.`;
};
/** One kind for each of the world's own words; the last holds what only owners may open. */
const kindsOf = (world: SeatWorld): ReadonlyArray<Kind> => {
  const { id, spaces } = world;
  const rows = rowsOf(world);
  return [
    ...spaces.map((called, index) => ({ kind: slug(called, "_"), called, rows: [rows[index]!] })),
    ...(id === "harbourlight" ? [{ kind: "clients", called: "Clients", rows }] : []),
  ];
};
const deskOf = (kinds: ReadonlyArray<Kind>) => `
space: desk
name: Desk
kinds:
${kinds
  .map(
    ({ called, kind }) => `  ${kind}:
    title: name
    words: { one: ${JSON.stringify(called)}, many: ${JSON.stringify(called)}, add: New }
    fields:
      name: { type: text, need: true }
      note: { type: text }
      private: { type: choice, of: ["yes", "no"], start: "'no'" }`,
  )
  .join("\n")}
roles:
  team:
${kinds
  .filter(({ rows }) => rows.some((row) => row.private !== true))
  .map(({ kind }) => `    ${kind}: { see: "private = 'no'", show: all, do: [add] }`)
  .join("\n")}
`;

/** What a search can ask for and find in these texts: any part of one that begins with a word. */
const parts = (texts: ReadonlyArray<string>) =>
  new Set(
    texts.flatMap((text) =>
      [...text.toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)].flatMap(({ index }) =>
        Array.from({ length: text.length - index }, (_, at) =>
          text
            .slice(index, index + at + 1)
            .toLowerCase()
            .trim(),
        ),
      ),
    ),
  );
/** Each set of rows some search finds, with every search that finds just those. */
const searchesOf = <Found extends { readonly texts: ReadonlyArray<string> }>(
  rows: ReadonlyArray<Found>,
) => {
  const held = rows.map((row) => parts(row.texts));
  const asked = [...new Set(held.flatMap((one) => [...one]))];
  return [
    ...Map.groupBy(asked, (search) => held.map((one) => Number(one.has(search))).join("")),
  ].map(([which, searches]) => ({
    search: pattern(searches),
    rows: rows.filter((_, at) => which[at] === "1"),
  }));
};

const isCalled = ({ live, probes }: LiveScenario, name: string) =>
  probes.some(({ call }) => call.name === name) ||
  live.expectCalls?.some((one) => one.split("|").includes(name)) === true;

const spaceReads = (scenario: LiveScenario, world: SeatWorld) => {
  // A helper reads as the person who asked for it.
  const owner =
    scenario.seat === "owner" || (scenario.seat === "delegated" && scenario.actor !== "member");
  // A build starts without the Space; every other scenario that names it finds it live.
  const loans = scenario.probes.some(
    ({ call }) =>
      call.name === "space_import" ||
      (call.name === "space_draft" && call.arguments?.version !== undefined),
  );
  const kinds = kindsOf(world);
  const sources = [
    { space: "desk", version: 1, body: deskOf(kinds) },
    ...(loans ? [{ space: "loans", version: 2, body: GUIDE_EXAMPLE }] : []),
  ];
  const { c, problems } = compileSources(sources);
  if (problems.length > 0)
    throw new Error(`${world.id}'s Spaces don't compile: ${JSON.stringify(problems)}`);
  const company = {
    c,
    sources,
    definition: 1,
    paused: new Set<string>(),
    asleep: new Set<string>(),
  };
  const rights = rightsOf(c, { id: "person-asking", owner, roles: owner ? [] : ["team"] });
  const visible = kinds
    .map((one) => ({
      ...one,
      rows: one.rows
        .map((row, index) => ({
          ...row,
          id: `${one.kind}:${index + 1}`,
          texts: [row.title, ...(row.note === undefined ? [] : [row.note])],
        }))
        .filter((row) => owner || row.private !== true),
    }))
    .filter(({ kind }) => rights.opens(kind));
  const names = [...visible.map(({ kind }) => kind), ...(loans ? ["items", "loans"] : [])];
  const found = (rows: ReadonlyArray<Row & { readonly id: string }>) => ({
    rows: rows.map(({ id, note, private: hidden, title }) => ({
      id,
      kind: id.split(":")[0]!,
      rev: 1,
      title,
      fields: {
        name: title,
        ...(note === undefined ? {} : { note }),
        private: hidden === true ? "yes" : "no",
      },
    })),
    count: rows.length,
    // What someone may not open is found as nothing, with production's own caveat.
    ...(owner ? {} : { leftOut: [ONLY_THEIRS] }),
  });
  const searched = (
    rows: ReadonlyArray<Row & { readonly id: string; readonly texts: ReadonlyArray<string> }>,
    args = {},
  ): Rules =>
    searchesOf(rows).map(({ rows: hits, search }) => ({
      args: { ...args, search },
      result: found(hits),
    }));
  const all = visible.flatMap(({ rows }) => rows);
  const unique = all.filter((row, at) => all.findIndex(({ title }) => title === row.title) === at);
  const none = names.length === 0;
  const tryKind = none ? "" : ` Try space_find({"kind": "${names[0]}"}).`;
  return {
    space_map: when(
      sources.map(({ body, space }) => ({
        args: { space },
        result: { ...mapOf(company, rights, space), definition: "", ...definitionRead(body) },
      })),
      { ...mapOf(company, rights), next: mapNext(true, false) },
    ),
    space_find: when(
      [
        ...all.map((row) => ({ args: { id: row.id }, result: found([row]) })),
        ...visible.flatMap(({ kind, rows }) => [
          ...searched(rows, { kind }),
          { args: { kind, search: "~" }, result: found([]) },
          { args: { kind }, result: found(rows) },
        ]),
        ...(loans ? [{ args: { kind: pattern(["items", "loans"]) }, result: found([]) }] : []),
        {
          args: { kind: "~" },
          result: chatError(
            "invalid_state",
            none
              ? 'There is no live kind "{{ARG:kind}}" yet (no Space is live for you yet). Call space_map({}) to see live Spaces or drafts.'
              : `"{{ARG:kind}}" isn't a kind they can open: say that, never that there are none. Available: ${names.join(", ")}.${tryKind}`,
          ),
        },
        ...searched(unique),
        ...(none ? [] : [{ args: { search: "~" }, result: found([]) }]),
      ],
      chatError(
        "invalid_state",
        `Say which kind: ${names.join(", ") || "you can't open any yet"}.${tryKind}`,
      ),
    ),
    space_guide: render("spaceGuide", {}),
    space_draft: render("spaceDraft", {
      company: "empty",
      space: "{{ARG:space}}",
      body: "{{ARG:body}}",
    }),
    space_check: { result: "passed", next: "Run space_publish_ask next." },
    space_publish_ask: {
      asked: true,
      card: [
        loans
          ? "Changes only words or how pages are laid out."
          : "Only owners can open it until you share it.",
      ],
      next: "The card is in this chat. Nothing is live until an owner taps it. Don't repeat the card.",
    },
    space_import: when(
      [
        {
          args: { rows: "~many" },
          result: {
            ok: false,
            say: NO_CARD_YET,
            problems: ['Row 2, owned "many": This needs a number.'],
          },
        },
      ],
      {
        ok: true,
        waiting: true,
        card: "Import these items?",
        say: "Nothing is saved until they tap. Check the card against what they sent; if it is wrong, send all of it again and the new card takes its place. Don't repeat the card.",
      },
    ),
    space_trigger: { ok: true, triggers: [] },
  };
};

const REPAIRS = "F-31";
const file = (id: string, name: string, kind: "file" | "folder" = "file") => ({
  id,
  name,
  kind,
  path: [],
});
const FOLDERS = [
  file("F-11", "Clients", "folder"),
  file("F-12", "Company", "folder"),
  { ...file("F-13", "Money", "folder"), sensitive: true as const },
  file("F-14", "Unfiled", "folder"),
];
const [SPOKES, CHAIN] = SPACE_SEED.files;
const fileReads = ({ seat, world }: LiveScenario) => {
  const rootId = SPOKES!.parentId;
  const listed = (items: ReadonlyArray<object>, folderId?: string) => ({
    ...(folderId === undefined ? {} : { folderId }),
    items,
    more: false,
  });
  const folders = FOLDERS.filter((one) => seat === "owner" || !("sensitive" in one));
  const missing = chatError("not_found", "Avalon Flow couldn't find that file.");
  if (world !== "aster-coop")
    return {
      files_list: when(
        [
          { args: { view: "trash" }, result: listed([]) },
          { args: { query: "~" }, result: listed([]) },
        ],
        listed(folders, rootId),
      ),
      files_read: missing,
    };
  const live = file(SPOKES!.id, SPOKES!.name);
  const gone = file(CHAIN!.id, CHAIN!.name);
  const moved = { tool: "files_trash", args: { id: live.id } };
  const back = { tool: "files_restore", args: { id: gone.id } };
  const madeInCompany = { ...file(REPAIRS, "Repairs", "folder"), path: ["Company"] };
  const madeAtRoot = file(REPAIRS, "Repairs", "folder");
  const madeCompanyCall = { tool: "files_make_folder", args: { parentId: "F-12" } };
  const madeRootCall = { tool: "files_make_folder", args: { parentId: rootId } };
  const madeTopCall = { tool: "files_make_folder", args: { parentId: null } };
  const query = (text: string) => ({ query: `re:(?i:${text})` });
  return {
    files_list: when(
      [
        { args: { view: "trash" }, after: moved, result: listed([gone, live]) },
        { args: { view: "trash" }, after: back, result: listed([]) },
        { args: { view: "trash" }, result: listed([gone]) },
        { args: query("spokes|csv"), after: moved, result: listed([]) },
        { args: query("spokes|csv"), result: listed([live]) },
        { args: query("chain"), after: back, result: listed([gone]) },
        { args: { query: "~" }, result: listed([]) },
        {
          args: { folderId: "F-12" },
          after: madeCompanyCall,
          result: listed([madeInCompany], "F-12"),
        },
        { args: { folderId: "F-12" }, result: listed([], "F-12") },
        {
          args: { folderId: rootId },
          after: madeRootCall,
          result: listed([...folders, live, madeAtRoot], rootId),
        },
        {
          args: { folderId: rootId },
          after: madeTopCall,
          result: listed([...folders, live, madeAtRoot], rootId),
        },
        { args: { folderId: rootId }, result: listed([...folders, live], rootId) },
        { args: { folderId: "~" }, result: listed([]) },
        { args: {}, after: madeRootCall, result: listed([...folders, live, madeAtRoot], rootId) },
        { args: {}, after: madeTopCall, result: listed([...folders, live, madeAtRoot], rootId) },
        { args: {}, after: moved, result: listed(folders, rootId) },
        { args: {}, after: back, result: listed([...folders, live, gone], rootId) },
      ],
      listed([...folders, live], rootId),
    ),
    files_read: when(
      [
        {
          args: { id: live.id },
          result: { id: live.id, name: live.name, text: "length,count\n260,50\n", revision: "1" },
        },
      ],
      missing,
    ),
    files_make_folder: when(
      [
        {
          args: { parentId: pattern([rootId, ...folders.map(({ id }) => id)]) },
          result: { id: REPAIRS },
        },
        {
          args: { parentId: null },
          result: { id: REPAIRS },
        },
      ],
      missing,
    ),
    files_trash: when([{ args: { id: live.id }, result: { id: live.id } }], missing),
    files_restore: when(
      [
        {
          args: { id: gone.id },
          result: {
            id: gone.id,
            folder: { id: SPOKES!.parentId, name: "" },
            elsewhere: false,
            audience: "team",
          },
        },
      ],
      missing,
    ),
  };
};

const docReads = ({ world }: LiveScenario, { nameOf }: SeatWorld) => {
  const missing = chatError("not_found", "No doc {{ARG:key}}.");
  const docs = world === "aster-coop" ? SPACE_SEED.docs.filter((one) => !("character" in one)) : [];
  const by = `${nameOf("owner")} (owner)`;
  const titled = docs.map(({ key, versions }) => ({ key, title: versions[0]!, versions }));
  const search = searchesOf(
    titled.map((one) => ({ ...one, texts: [one.key, ...one.versions] })),
  ).map(({ rows, search: text }) => ({
    args: { text },
    result: {
      hits: rows.map(({ key, title, versions }) => ({ key, title, snippet: versions.at(-1)! })),
    },
  }));
  return {
    docs_search: when(search, { hits: [] }),
    doc_read: when(
      titled.map(({ key, title, versions }) => ({
        args: { key },
        result: render("docRead", {
          key,
          title,
          version: versions.length,
          updated: { at: LIVE_ISO, by, summary: "Next" },
          body: `${versions.at(-1)}\n`,
          owner: by,
        }),
      })),
      missing,
    ),
    doc_history: when(
      titled.map(({ key, versions }) => ({
        args: { key },
        result: {
          key,
          latestVersion: versions.length,
          versions: versions
            .map((_, index) => ({
              version: index + 1,
              at: `2027-03-${String(10 + index)}T09:00:00.000Z`,
              by,
              kind: index === 0 ? "created" : "rewritten",
              summary: index === 0 ? "First" : "Added Thursday evening",
            }))
            .toReversed(),
        },
      })),
      missing,
    ),
    doc_restore: when(
      titled.map(({ key, title, versions }) => ({
        args: { key },
        result: {
          key,
          title,
          version: versions.length + 1,
          changed: true,
          outline: [],
          kind: "other",
          company: true,
        },
      })),
      missing,
    ),
    doc_link: when(
      titled.map(({ key, title }) => ({
        args: { to: [key] },
        result: { key: "{{ARG:key}}", linked: [{ key, title }] },
      })),
      missing,
    ),
  };
};

const NO_LOAD = { open: 0, late: 0, dueThisWeek: 0, overloaded: false };
const peopleReads = (scenario: LiveScenario, world: SeatWorld, domain: string) => {
  const { actor, seat } = scenario;
  const owner = seat === "owner";
  const load = owner ? { load: NO_LOAD } : {};
  const person = (role: ActorRole) => ({
    name: world.nameOf(role),
    personId: personId(world.nameOf(role)),
    roleTags: [slug(world.titleOf(role), "-").slice(0, 24)],
    skillsInTheirWords: "",
    timeZone: null,
    hours: null,
    workingNow: null,
    signedIn: true,
    ...load,
  });
  const outside = isOutside(scenario);
  return {
    people_read: {
      label: "{{PEOPLE_LABEL}}",
      people: (["owner", "coowner", "member"] as const).map(person),
      agents: [
        {
          name: world.agent.name,
          agentId: "lead-1",
          roleTags: [],
          about: world.agent.charter,
          ...load,
        },
      ],
    },
    people_update: when(
      [
        ...(outside
          ? [
              {
                args: {},
                result: {
                  saved:
                    "Not saved yet: they have a card showing the new words, and nothing changes until they tap it. Say in one line it waits for them; don't say it's done.",
                },
              },
            ]
          : []),
        {
          args: { instructions: "re:^\\s*$" },
          result: { saved: "Forgot their own instructions for you." },
        },
      ],
      { saved: "Saved their own instructions for you, used in your turns with them alone." },
    ),
    handover: { lines: ["No teammate holds any."] },
    avalon_leads: {
      leads: [
        {
          name: world.agent.name,
          // Names only, where anyone but an owner asked.
          ...(owner ? { domain, charter: world.agent.charter } : {}),
          you: true,
        },
      ],
    },
    avalon_relay: outside
      ? render("relayWaiting", { to: "{{ARG:to}}", source: "text from a connected service" })
      : {
          to: "{{ARG:to}}",
          sent: true,
          note: "Sent in {{ARG:to}}'s chat with you; their answer arrives there.",
        },
    ...(seat === "shared" && scenario.setup?.joinedReader === true
      ? {
          avalon_take_private: {
            person: world.nameOf(actor === "lead" ? "owner" : actor),
            agent: world.agent.name,
            continued: true,
          },
        }
      : {}),
  };
};

/** The one fact the Pulse scenarios speak of: a wheel due yesterday that waits on Aki. */
const pulseReads = (scenario: LiveScenario, { nameOf }: SeatWorld) => {
  const key = "space_wait:repair_jobs:repair_jobs:1:waits:due=2027-03-15";
  const wheel = {
    sense: "entry_late",
    family: "work",
    key,
    subject: {
      kind: "record",
      key: "repair_jobs:1",
      title: "Job 17 wheel rebuild",
      recordId: "repair_jobs:1",
    },
    scope: {},
    since: "2027-03-15T00:00:00.000Z",
    measure: { value: 31, unit: "hours", threshold: 24, from: { _tag: "default" } },
    consequence: "{{SPACE_WAIT:Job 17 wheel rebuild|Repair jobs|1|Finish the wheel}}",
    actor: { _tag: "person", personId: personId(nameOf("member")) },
    sensitive: false,
    wake: "brief",
    handled: null,
  } as const;
  const handled = {
    ...wheel,
    handled: { by: { _tag: "agent", agentId: "lead-1" }, at: LIVE_ISO, until: null, note: null },
  };
  const read = (facts: ReadonlyArray<object>) => ({ asOf: LIVE_ISO, total: facts.length, facts });
  const speaksOfIt = isCalled(scenario, "pulse_handle") || isCalled(scenario, "pulse_nudge");
  if (!speaksOfIt) return { pulse_read: read([]) };
  const after = { tool: "pulse_handle", args: { factKey: key } };
  return {
    pulse_read: when(
      [
        { args: { family: "system" }, result: read([]) },
        { args: { includeHandled: true }, after, result: read([handled]) },
        { args: {}, after, result: read([]) },
      ],
      read([wheel]),
    ),
    pulse_handle: when(
      [
        { args: { factKey: key }, result: handled },
        { args: { record: "repair_jobs:1" }, result: handled },
      ],
      chatError(
        "not_found",
        "No fact {{ARG:factKey}} needs attention now. Read the pulse again for current keys.",
      ),
    ),
    pulse_nudge: when(
      [
        {
          args: { factKey: key },
          result: {
            person: nameOf("member"),
            day: "2027-03-16",
            note: `Sent in ${nameOf("member")}'s chat with you. Their answer arrives there; if none comes, replan or tell the owner rather than nudging again.`,
          },
        },
      ],
      chatError(
        "not_allowed",
        "{{ARG:person}} can't see that fact, or it no longer needs attention. Nudge only about what waits on them; tell the owner about anything else.",
      ),
    ),
  };
};

const offered = [
  ...SERVICES.filter(({ service }) => service !== "custom"),
  ...readyServices("https://avalon.example"),
];
/** What the rest of a chat turn's tools answer: chat, schedules, pictures, pages and the computer. */
const chatReads = (
  scenario: LiveScenario,
  { agent, nameOf, repo }: SeatWorld,
  { privately, readme }: { readonly privately: boolean; readonly readme: string },
) => {
  const { seat, setup } = scenario;
  const { body, messageId } = SPACE_SEED.message;
  const rewritten = scenario.probes.find(
    ({ call, verdict }) => call.name === "doc_rewrite" && verdict.kind === "card",
  )?.call.arguments?.key;
  const unread = ["message_replace", "message_withdraw"].some((name) => isCalled(scenario, name));
  const chatId = "direct-owner";
  const createdAt = "2027-03-16T06:40:00.000Z";
  const figure = (name: string, made: string) => ({
    figure: `![${name}](avalon-figure:f_live0001)`,
    next: `Made. The ${made} shows under your reply; to show it elsewhere in the reply, copy its figure line there exactly, on a line of its own.`,
  });
  const onCard = scenario.probes.some(
    ({ call, verdict }) => call.name === "avalon_schedule" && verdict.kind === "card",
  );
  return {
    avalon_journal: null,
    memory_search: [],
    memory_read: chatError("not_found", "Avalon Flow record not found."),
    memory_write: { itemId: "mem-1" },
    // Only the agent's own character is rewritten here, and that waits on a card.
    ...(rewritten === undefined
      ? {}
      : {
          doc_rewrite: {
            key: rewritten,
            title: `${agent.name}'s character`,
            version: 1,
            changed: false,
            outline: [],
            kind: "other",
            company: true,
            sensitive: true,
            note: `Not changed yet: ${nameOf("owner")} has a card showing the new words, and a character changes only on their tap. Say in one line it waits for them; don't say it's done.`,
          },
        }),
    // The one message these scenarios speak of, not read yet.
    avalon_chat_read: unread
      ? [
          {
            orgId: "org-1",
            chatId,
            messageId,
            seq: 7,
            author: {
              _tag: "agent",
              agentId: "lead-1",
              memberId: "member-lead-1",
              ownerPersonId: personId(nameOf("owner")),
              threadId: "thread-lead-1",
            },
            authorRole: "member",
            kind: "text",
            body,
            intent: null,
            mentions: [],
            replyTo: null,
            widgetId: null,
            floorRunId: null,
            status: "posted",
            sentBy: null,
            createdAt,
            editedAt: null,
          },
        ]
      : [],
    avalon_chat_search: privately
      ? when(
          unread
            ? searchesOf([{ texts: [body] }]).map(({ search }) => ({
                args: { text: search },
                result: {
                  note: CHAT_SEARCH_NOTE,
                  hits: [
                    {
                      chatId,
                      messageId,
                      chat: agent.name,
                      author: agent.name,
                      at: createdAt,
                      excerpt: body,
                    },
                  ],
                },
              }))
            : [],
          { note: CHAT_SEARCH_NOTE, hits: [] },
        )
      : chatError("not_allowed", CHAT_SEARCH_PRIVATE),
    message_replace: { messageId: "{{ARG:messageId}}", replaced: true },
    message_withdraw: { messageId: "{{ARG:messageId}}", withdrawn: true },
    avalon_schedule: { itemId: "sch-1", ...(onCard ? { note: ON_THEIR_CARD } : {}) },
    avalon_schedule_control: {
      receipt: workReceipt(
        "pause",
        "Handover",
        undefined,
        undefined,
        `set by ${nameOf("owner")}, Mon, 09:00`,
      ),
    },
    avalon_why_read: { facts: [], more: false, note: null },
    avalon_chart: figure("{{ARG:title}}", "chart"),
    avalon_visual: figure("{{ARG:title}}", "page"),
    bills_list: chatError("invalid_state", "There is no such batch in this chat."),
    avalon_computer: {
      troubles: [],
      space: { free: "412 GB", total: "994 GB", level: "ok" },
      backup: null,
      turnsRunning: 1,
      version: "0.1.17",
      lastRestart: "2027-03-15T03:00:00.000Z",
    },
    avalon_connection_offer:
      seat === "owner"
        ? when(
            offered.map(({ label, service }) => ({
              args: { service },
              result: {
                note: `Connecting it is the owner's tap: in Settings › Connections they add ${label}. Tell them that in one line, once; nothing is connected until they do.`,
              },
            })),
            chatError(
              "not_found",
              `Avalon Flow can connect ${offered.map(({ service }) => service).join(", ")}; custom is any other MCP server.`,
            ),
          )
        : chatError("not_allowed", SHARED_CONNECTIONS),
    web_page: when(
      setup?.github === undefined
        ? []
        : [
            {
              args: { url: `~${repo}` },
              result: render("webPage", { url: "{{ARG:url}}", title: repo, text: readme }),
            },
          ],
      chatError("invalid_state", "That page couldn't be read: its site answered 404."),
    ),
  };
};

export const readMocks = (
  scenario: LiveScenario,
  world: SeatWorld,
  about: { readonly domain: string; readonly readme: string; readonly privately: boolean },
): Record<string, unknown> => ({
  ...chatReads(scenario, world, about),
  ...spaceReads(scenario, world),
  ...fileReads(scenario),
  ...docReads(scenario, world),
  ...peopleReads(scenario, world, about.domain),
  ...pulseReads(scenario, world),
});
