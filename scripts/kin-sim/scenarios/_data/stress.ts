import {
  formatKinMoney,
  KinAgentPage,
  KinLeadsListResult,
  KinPulseEvent,
  KinDocDetail,
  KinDocsListResult,
  KinFileItem,
  KinListId,
  KinNewExpenseResult,
  KinPartiesResult,
  KinPartyPage,
  KinPeopleListResult,
  KinPersonId,
  KinRecordDetail,
  KinRecordId,
  KinRecordKey,
  KinScheduledDetail,
  KinScheduledId,
  KinScheduledList,
  KinWorkListResult,
  KinWhyPage,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { installChatDomain, pressId } from "../../synth/chat-domain.ts";
import { currencies, moneyEdges, stringCandidates, type Profile } from "../../synth/profiles.ts";
import { recordDomain } from "../../synth/record-domain.ts";
import { developers } from "../dev-host/developer.ts";
import { agentOpen } from "../other/agent-page.ts";
import { attentionCount } from "../other/attention.ts";
import type { SimHandle, SimRule, SimScenario } from "../../types.ts";
import { BRIEF, briefRows, readBrief } from "../docs-files/doc-fixtures.ts";
import { folderRows, paper } from "../docs-files/file-fixtures.ts";
import { row as scheduledRow } from "../scheduled/fixtures.ts";

export type TextStress = "huge" | "long-text" | "bidi" | "cjk" | "zero-width";
type Dates = "past-due" | "far-future";
type Money = keyof typeof moneyEdges;
export type Stress = TextStress | Dates | Money;
type Shape = "list" | "record";

const at = "2030-06-04T02:35:00.000Z";
export const formats = { bidi: "ar-AE", cjk: "ja-JP" } as Readonly<Partial<Record<Stress, string>>>;

export function sampleText(profile: Profile, seq: number, name = "title") {
  const content = stringCandidates({
    method: "",
    name,
    depth: 0,
    index: seq - 1,
    fanout: 1,
    ids: {},
    seed: "",
    profile,
  })[0]!;
  return `Indigo ${String(seq).padStart(4, "0")} ${content}`;
}

type Wire<A> = {
  readonly encode: (value: A) => unknown;
  readonly decode: (value: unknown) => A;
};

function wire<S extends Schema.Codec<unknown, unknown, never, never>>(schema: S): Wire<S["Type"]> {
  const json = Schema.toCodecJson(schema);
  return { encode: Schema.encodeSync(json), decode: Schema.decodeUnknownSync(json) };
}

const workListWire = wire(KinWorkListResult);
const workRecordWire = wire(KinRecordDetail);
const expenseResult = wire(KinNewExpenseResult);
const scheduledListWire = wire(KinScheduledList);
const scheduledRecordWire = wire(KinScheduledDetail);
const docsListWire = wire(KinDocsListResult);
const docsRecordWire = wire(KinDocDetail);
const clientsListWire = wire(KinPartiesResult);
const clientsRecordWire = wire(KinPartyPage);
const teamWire = wire(KinPeopleListResult);
const leadsListWire = wire(KinLeadsListResult);
const agentPageWire = wire(KinAgentPage);
const pulseWire = wire(KinPulseEvent);
const developerWire = wire(KinWhyPage);
const decodeFiles = Schema.decodeSync(Schema.Array(KinFileItem));
const isPulse = Schema.is(KinPulseEvent);

function replace<A>(
  id: string,
  method: string,
  codec: Wire<A>,
  value: NoInfer<A>,
  payloadContains?: unknown,
): SimRule {
  return {
    id: `data-${id}`,
    match: {
      method,
      person: "owner",
      ...(payloadContains === undefined ? {} : { payloadContains }),
    },
    action: { kind: "replace", value: codec.encode(value) },
  };
}

const read = <A>(sim: SimHandle, codec: Wire<A>, method: string, payload?: unknown): Promise<A> =>
  sim.rpc("owner", method, payload).then(codec.decode);

function recipe(
  area: string,
  screen: string,
  profile: Stress,
  route: string,
  witness: string,
  setup: NonNullable<SimScenario["setup"]>,
  required: ReadonlyArray<string>,
): SimScenario {
  const locale = formats[profile];
  return {
    id: `data.${area}-${screen}-${profile}`,
    title: `${area} / ${screen}: ${profile}`,
    as: "owner",
    covers: [],
    open: { web: route },
    ...(locale === undefined ? {} : { locale }),
    setup,
    settle: "idle",
    webProof: {
      witness: [{ target: witness, scroll: true }],
      expectedRules: required.map((name) => `data-${name}`),
      exactPath: true,
      ...(locale === undefined
        ? {}
        : {
            check: async (page) => {
              if ((await page.evaluate(() => navigator.language)) !== locale)
                throw new Error(`Chromium did not apply ${locale}`);
            },
          }),
    },
  };
}

const sizeOf = (profile: Stress) =>
  profile === "huge" ? 2_000 : Object.hasOwn(moneyEdges, profile) ? currencies.length : 3;
const label = (profile: Stress) => sampleText(profile, 1);
const named = (profile: Stress) => `text:${label(profile)}`;
const dates = (profile: Stress) =>
  profile === "past-due"
    ? { dueAt: "2030-06-01T10:00:00.000Z", dueAllDay: true, late: true }
    : profile === "far-future"
      ? { dueAt: "2099-06-04T10:00:00.000Z", dueAllDay: true, late: false }
      : {};

export function work(profile: Stress, shape: Shape, ledger = false): SimScenario {
  const area = ledger ? "money" : "work";
  const list = ledger ? KinListId.make("expenses") : KinListId.make("work");
  const minor = moneyEdges[profile as Money];
  const where = ledger ? "money?list=expenses" : "tasks";
  return recipe(
    area,
    shape,
    profile,
    shape === "list" ? where : `${where}${ledger ? "&" : "?"}task=$key`,
    minor === undefined ? named(profile) : `text:${formatKinMoney(minor, currencies[0]!)}`,
    async (sim) => {
      const page = await read(sim, workListWire, "kin.work.list", { list, limit: 1 });
      const first = page.records[0];
      if (!first && !ledger) throw new Error(`Lifecycle seed lacks ${list} records`);
      const seedKey =
        first?.key ??
        (
          await read(sim, expenseResult, "kin.work.newExpense", {
            clientRequestId: "sim-indigo-expense",
            title: "Indigo ink payment",
            amount: { currency: currencies[0]!, minor: 125_000 },
            paidOn: "2030-06-02",
          })
        ).expense;
      const seed = await read(sim, workRecordWire, "kin.work.get", { key: seedKey });
      const fixture = recordDomain(seed, {
        size: sizeOf(profile),
        namespace: area,
        asOf: at,
        fields: (seq) => ({
          title: sampleText(profile, seq),
          notes: sampleText(profile === "huge" ? "long-text" : profile, seq, "notes").slice(
            0,
            4_000,
          ),
          ...dates(profile),
          ...(minor === undefined ? {} : { amount: { currency: currencies[seq - 1]!, minor } }),
        }),
      });
      const firstPage = fixture.list({ limit: 50 });
      const { key } = firstPage.records[0]!;
      const detail = fixture.get(key)!;
      const target = ledger ? { list } : { byMove: true };
      const history: SimRule[] = [];
      let pageKey = firstPage.nextCursor;
      while (pageKey !== null) {
        const page = fixture.list({ limit: 50, cursor: pageKey });
        const compact = fixture.list({ limit: 50, cursor: pageKey, compact: true });
        history.push(
          replace(`work-compact-${pageKey}`, "kin.work.list", workListWire, compact, {
            ...target,
            cursor: pageKey,
            acceptCompactRows: true,
          }),
          replace(`work-page-${pageKey}`, "kin.work.list", workListWire, page, {
            ...target,
            cursor: pageKey,
          }),
        );
        pageKey = page.nextCursor;
      }
      await sim.setRules([
        ...history,
        replace(
          "work-page-compact",
          "kin.work.list",
          workListWire,
          fixture.list({ limit: 50, compact: true }),
          { ...target, acceptCompactRows: true },
        ),
        replace("work-page", "kin.work.list", workListWire, firstPage, target),
        replace("work-record", "kin.work.get", workRecordWire, detail, { key }),
      ]);
      return { routeValues: { key } };
    },
    shape === "list" ? ["work-page-compact"] : ["work-record"],
  );
}

export function scheduled(profile: TextStress | Dates, shape: Shape): SimScenario {
  const id = KinScheduledId.make("sim-indigo-check");
  return recipe(
    "scheduled",
    shape,
    profile,
    shape === "list" ? "scheduled" : `scheduled?item=${id}`,
    named(profile),
    async (sim) => {
      const items = Array.from({ length: sizeOf(profile) }, (_, n) => ({
        ...scheduledRow,
        id: n === 0 ? id : KinScheduledId.make(`sim-indigo-check-${n}`),
        title: sampleText(profile, n + 1).slice(0, 200),
        nextAt: dates(profile).dueAt ?? scheduledRow.nextAt,
      }));
      await sim.setRules([
        replace("scheduled-list", "kin.scheduled.list", scheduledListWire, {
          items,
          canListEveryone: true,
          allowance: { usedToday: 0, cap: 12, resetsAt: "2030-06-05T00:00:00.000Z" },
        }),
        replace(
          "scheduled-record",
          "kin.scheduled.get",
          scheduledRecordWire,
          { item: items[0]!, words: sampleText(profile, 1, "notes"), runs: [] },
          { id },
        ),
      ]);
    },
    [`scheduled-${shape}`],
  );
}

export function docs(profile: TextStress, shape: Shape): SimScenario {
  return recipe(
    "docs",
    shape,
    profile,
    shape === "list" ? "docs" : `docs?doc=${BRIEF}`,
    named(profile),
    async (sim) => {
      const { list, brief } = await briefRows(sim);
      const detail = await readBrief(sim);
      const items = Array.from({ length: sizeOf(profile) }, (_, n) => ({
        ...brief,
        key: n === 0 ? brief.key : KinRecordKey.make(`D-${101_000 + n}`),
        recordId: n === 0 ? brief.recordId : KinRecordId.make(`sim-indigo-doc-${n}`),
        title: sampleText(profile, n + 1),
      }));
      await sim.setRules([
        replace(
          "docs-list",
          "kin.docs.list",
          docsListWire,
          { ...list, docs: items, total: items.length, nextCursor: null },
          { files: false },
        ),
        replace(
          "docs-record",
          "kin.docs.get",
          docsRecordWire,
          { ...detail, title: items[0]!.title },
          { key: BRIEF },
        ),
      ]);
    },
    [`docs-${shape}`],
  );
}

export function files(profile: TextStress): SimScenario {
  const data = Array.from({ length: sizeOf(profile) }, (_, n) =>
    paper(n, `${sampleText(profile, n + 1)}.pdf`),
  );
  decodeFiles(data);
  return recipe(
    "files",
    "list",
    profile,
    "files",
    `text:${data[0]!.name}`,
    async (sim) => sim.setRules([{ ...folderRows(data), id: "data-files-list" }]),
    ["files-list"],
  );
}

export function clients(profile: TextStress, shape: Shape): SimScenario {
  const key = "C-1";
  return recipe(
    "clients",
    shape,
    profile,
    shape === "list" ? "clients" : `clients?client=${key}`,
    named(profile),
    async (sim) => {
      const list = await read(sim, clientsListWire, "kin.work.parties");
      const detail = await read(sim, clientsRecordWire, "kin.work.party", { key });
      const rows = Array.from({ length: sizeOf(profile) }, (_, n) => ({
        ...detail.party,
        key: n === 0 ? detail.party.key : KinRecordKey.make(`C-${101_000 + n}`),
        recordId: n === 0 ? detail.party.recordId : KinRecordId.make(`sim-indigo-client-${n}`),
        name: sampleText(profile, n + 1),
      }));
      await sim.setRules([
        replace("clients-list", "kin.work.parties", clientsListWire, {
          ...list,
          parties: rows,
          total: rows.length,
          nextCursor: null,
        }),
        replace(
          "clients-record",
          "kin.work.party",
          clientsRecordWire,
          { ...detail, party: rows[0]! },
          { key },
        ),
      ]);
    },
    [`clients-${shape}`],
  );
}

export function team(profile: TextStress): SimScenario {
  return recipe(
    "settings",
    "team",
    profile,
    "/kin?settings=team",
    named(profile),
    async (sim) => {
      const list = await read(sim, teamWire, "kin.people.list");
      const first = list.people.find((person) => person.access === "member");
      if (!first) throw new Error("Lifecycle seed lacks a teammate");
      const additions = Array.from({ length: sizeOf(profile) }, (_, n) => ({
        ...first,
        personId: KinPersonId.make(`sim-indigo-member-${n}`),
        handle: `indigo-member-${n}`,
        displayName: sampleText(profile, n + 1),
      }));
      await sim.setRules([
        replace("team", "kin.people.list", teamWire, {
          ...list,
          people: [...list.people, ...additions],
          joined: [...list.joined, ...additions.map(({ personId }) => personId)],
        }),
      ]);
    },
    ["team"],
  );
}

export function chat(profile: TextStress, shape: Shape): SimScenario {
  const witness =
    shape === "record" ? named(profile) : `text:${sampleText(profile, sizeOf(profile))}`;
  const route = shape === "record" ? "$chat?message=$message" : "home";
  return recipe(
    shape === "record" ? "chat-messages" : "chat-shell",
    shape,
    profile,
    route,
    witness,
    async (sim) => {
      const chat = await installChatDomain(sim, sizeOf(profile), (seq) => sampleText(profile, seq));
      return { routeValues: { chat, message: pressId(1) } };
    },
    [shape === "record" ? "chat-stream" : "chat-list"],
  );
}

export function attention(profile: TextStress | Dates): SimScenario {
  const base = attentionCount(profile === "huge" ? 150 : 1);
  const rules = base.rules!.map((rule) => {
    if (rule.match.method !== "kin.pulse.subscribe" || rule.action.kind !== "replace") return rule;
    const value = rule.action.value;
    const pulse = isPulse(value) ? value : pulseWire.decode(value);
    if (pulse._tag !== "snapshot") throw new Error("Missing attention snapshot");
    return replace(
      "attention-list",
      rule.match.method,
      pulseWire,
      {
        ...pulse,
        read: {
          ...pulse.read,
          facts: pulse.read.facts.map((fact, n) => ({
            ...fact,
            since: DateTime.makeUnsafe(dates(profile).dueAt ?? fact.since),
            subject:
              fact.subject.kind === "record"
                ? { ...fact.subject, title: sampleText(profile, n + 1) }
                : fact.subject,
          })),
        },
      },
      rule.match.payloadContains,
    );
  });
  return recipe(
    "other",
    "attention",
    profile,
    base.open.web!,
    named(profile),
    async (sim) => sim.setRules(rules),
    ["attention-list"],
  );
}

export function agent(profile: TextStress): SimScenario {
  return recipe(
    "other",
    "agent",
    profile,
    agentOpen.web,
    named(profile),
    async (sim) => {
      const list = await read(sim, leadsListWire, "kin.leads.list");
      const id = list.leads.find(({ name }) => name === "Finance")?.agentId;
      if (!id) throw new Error("Lifecycle seed lacks Finance");
      const result = await read(sim, agentPageWire, "kin.lead.page", { agentId: id });
      await sim.setRules([
        replace(
          "other-agent",
          "kin.lead.page",
          agentPageWire,
          {
            ...result,
            profile: { ...result.profile, name: label(profile) },
            playbooks: Array.from({ length: sizeOf(profile) }, (_, n) => ({
              key: KinRecordKey.make(`D-${102_000 + n}`),
              title: sampleText(profile, n + 1),
            })),
          },
          { agentId: id },
        ),
      ]);
    },
    ["other-agent"],
  );
}

export function developer(profile: TextStress): SimScenario {
  const base = developers.capped;
  const rules = base.rules!.map((rule) => {
    if (rule.match.method !== "kin.why.turns" || rule.action.kind !== "replace") return rule;
    const page = developerWire.decode(rule.action.value);
    return {
      ...replace(
        "developer",
        rule.match.method,
        developerWire,
        {
          ...page,
          entries: page.entries.map((entry) => ({
            ...entry,
            agentName: sampleText(profile, entry.attempts ?? 1),
          })),
        },
        rule.match.payloadContains,
      ),
      id: rule.id,
    };
  });
  const authored = base.steps ?? [];
  const selected = profile === "huge" ? authored : authored.slice(0, -3);
  const adapted = (narrow: boolean) =>
    selected.flatMap((step) => {
      if (!step.target) return [step];
      if (step.target === "narrow section picker")
        return narrow ? [{ ...step, target: "role:combobox:Section" }] : [];
      return [{ ...step, target: step.target.replace(/^role=/, "role:") }];
    });
  return {
    ...recipe(
      "dev-host",
      "turns",
      profile,
      base.open.web!,
      named(profile),
      async (sim) => sim.setRules(rules),
      [],
    ),
    webProof: {
      steps: adapted(false),
      narrowSteps: adapted(true),
      witness: [{ target: named(profile), scroll: true }],
      expectedRules: (profile === "huge"
        ? rules
        : rules.filter(({ match }) => match.payloadContains === undefined)
      )
        .filter(({ match }) => match.method === "kin.why.turns")
        .map(({ id }) => id),
    },
  };
}
