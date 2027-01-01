import {
  AVALON_SYNC_EVERY,
  type AvalonEngineSync,
  type AvalonEngineSyncAsk,
  type AvalonEngineSyncPlan,
  type AvalonEngineSyncs,
  type AvalonEngineSyncTool,
  type AvalonEngineSyncTry,
} from "@t3tools/contracts/avalonEngineSync";
import { useState } from "react";

import type { AvalonSyncActs } from "./syncHooks.ts";

type Asked = Readonly<Record<string, string>>;
type Rows = Extract<AvalonEngineSyncTry, { readonly _tag: "rows" }>;

/** What was typed, as the tool takes it; what is left empty isn't asked. */
const askOf = (tool: AvalonEngineSyncTool | undefined, asked: Asked): AvalonEngineSyncAsk =>
  Object.fromEntries(
    (tool?.asks ?? []).flatMap(
      ({ name, kind }): ReadonlyArray<readonly [string, string | number | boolean]> => {
        const said = (asked[name] ?? "").trim();
        if (said === "") return [];
        if (kind === "yesno") return [[name, said === "yes"] as const];
        if (kind === "number")
          return Number.isFinite(Number(said)) ? [[name, Number(said)] as const] : [];
        return [[name, said] as const];
      },
    ),
  );
const askedOf = (ask: AvalonEngineSyncAsk): Asked =>
  Object.fromEntries(
    Object.entries(ask).map(([name, value]) => [
      name,
      typeof value === "boolean" ? (value ? "yes" : "no") : String(value),
    ]),
  );
const fieldsOf = (fields: AvalonEngineSyncPlan["fields"]): Readonly<Record<string, string>> =>
  Object.fromEntries(fields.map(({ field, from }) => [field, from]));

/**
 * Which list of which app fills a kind, and how. The owner is shown that list first, so what is
 * matched is what it has now.
 */
export function useAvalonSyncPlan(input: {
  readonly space: string;
  /** The one it changes, or null for a new one. */
  readonly sync: AvalonEngineSync | null;
  readonly read: AvalonEngineSyncs;
  readonly acts: Pick<AvalonSyncActs, "tryOut" | "save">;
  readonly onDone: () => void;
}) {
  const { read, sync, acts } = input;
  const start = sync?.plan;
  const taken = new Set(
    read.syncs.flatMap((one) => (one.state === "ended" ? [] : [one.plan.kind])),
  );
  const kinds = read.kinds.filter(
    (one) => one.kind === start?.kind || (one.no === undefined && !taken.has(one.kind)),
  );
  const usable = read.services.filter((one) => one.tools.length > 0);
  const [kind, setKind] = useState(start?.kind ?? (kinds.length === 1 ? kinds[0]!.kind : ""));
  const [connectionId, setConnection] = useState(
    start?.connectionId ?? (usable.length === 1 ? usable[0]!.connectionId : ""),
  );
  const service = read.services.find((one) => one.connectionId === connectionId);
  const [picked, setTool] = useState(start?.tool ?? "");
  const tool =
    service?.tools.find((one) => one.tool === picked) ??
    (service?.tools.length === 1 ? service.tools[0] : undefined);
  const [asked, setAsked] = useState<Asked>(() => askedOf(start?.ask ?? {}));
  const [shown, setShown] = useState<{ readonly of: string; readonly rows: Rows } | null>(null);
  const [problem, setProblem] = useState<Extract<
    AvalonEngineSyncTry,
    { readonly _tag: "problem" }
  > | null>(null);
  const [id, setId] = useState(start?.id ?? "");
  const [url, setUrl] = useState(start?.url ?? "");
  const [fields, setFields] = useState(() => fieldsOf(start?.fields ?? []));
  const [every, setEvery] = useState<number>(start?.every ?? AVALON_SYNC_EVERY.usual);

  const of = { kind, connectionId, tool: tool?.tool ?? "", ask: askOf(tool, asked) };
  const key = JSON.stringify(of);
  const into = read.kinds.find((one) => one.kind === kind);
  const isCurrent = shown?.of === key;
  const columns = shown?.rows.columns ?? [];
  const known = new Set(columns.map((one) => one.key));
  const mapped = (into?.fields ?? []).flatMap(({ name }) => {
    const from = fields[name];
    return from === undefined || !known.has(from) ? [] : [{ field: name, from }];
  });
  const plan: AvalonEngineSyncPlan = {
    space: input.space,
    ...of,
    id,
    ...(url === "" || !known.has(url) ? {} : { url }),
    fields: mapped,
    every,
  };
  const words = JSON.stringify([kind, connectionId, picked, asked, id, url, fields, every]);
  const [first] = useState(words);
  // What a disconnected app left is people's own, unless its own list takes it up again.
  const isOtherList =
    start !== undefined &&
    (start.id !== id ||
      start.connectionId !== connectionId ||
      start.tool !== of.tool ||
      JSON.stringify(askOf(tool, askedOf(start.ask))) !== JSON.stringify(of.ask));
  const away = (into?.records ?? 0) + (sync?.state === "ended" && isOtherList ? sync.here : 0);
  return {
    kinds,
    kind,
    setKind: (next: string) => {
      if (next === kind) return;
      setKind(next);
      setShown(null);
      setFields({});
    },
    usable,
    service,
    setConnection: (next: string) => {
      if (next === connectionId) return;
      setConnection(next);
      setTool("");
      setAsked({});
      setShown(null);
      setProblem(null);
    },
    tool,
    setTool: (next: string) => {
      setTool(next);
      setAsked({});
      setShown(null);
      setProblem(null);
    },
    asked,
    ask: (name: string, value: string) => setAsked((was) => ({ ...was, [name]: value })),
    /** Everything it has to be asked with is there. */
    canLook:
      kind !== "" &&
      tool !== undefined &&
      tool.asks.every((one) => !one.need || of.ask[one.name] !== undefined),
    look: async () => {
      setProblem(null);
      const rows = await acts.tryOut(of);
      if (rows === null) return;
      if (rows._tag === "problem") {
        setProblem(rows);
        return;
      }
      const has = new Set(rows.columns.map((one) => one.key));
      const { fits } = rows;
      setShown({ of: key, rows });
      // What the owner chose stands while the app still has it; the rest is what seems to fit.
      setId((was) => (has.has(was) ? was : (fits.id ?? "")));
      setUrl((was) => (has.has(was) ? was : sync === null ? (fits.url ?? "") : ""));
      setFields((was) => {
        const kept = Object.fromEntries(Object.entries(was).filter(([, from]) => has.has(from)));
        return Object.keys(kept).length > 0 ? kept : fieldsOf(fits.fields);
      });
    },
    shown: shown?.rows ?? null,
    isCurrent,
    problem,
    columns,
    sampleOf: (key: string) => columns.find((one) => one.key === key)?.samples[0],
    id,
    setId,
    url,
    setUrl,
    targets: into?.fields ?? [],
    fields,
    fill: (field: string, from: string) =>
      setFields((was) => {
        const { [field]: _old, ...rest } = was;
        return from === "" ? rest : { ...rest, [field]: from };
      }),
    every,
    setEvery,
    /** Records people have here that are put away for it. */
    away,
    ready: isCurrent && known.has(id) && mapped.length > 0,
    typed: words !== first,
    save: async () => {
      const saved = await acts.save(plan, away, sync === null ? undefined : sync.syncId);
      if (saved !== null) input.onDone();
    },
  };
}
