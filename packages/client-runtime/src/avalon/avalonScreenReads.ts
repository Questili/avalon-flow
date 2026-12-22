import {
  AVALON_MONEY_PARTS,
  type EnvironmentId,
  type AvalonMoneyLive,
  type AvalonMoneyPart,
  type AvalonOrgId,
  type AvalonRecordKey,
} from "@t3tools/contracts";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";

import type { AtomCommandResult } from "../state/runtime.ts";
import {
  avalonPulseScopeOf,
  AVALON_NEEDS_YOU_PAGE,
  type AvalonAttentionScope,
} from "./avalonAttention.ts";
import type { AvalonLiveScope } from "./avalonScreenLive.ts";
import type { AvalonClient } from "./avalonClient.ts";
import { avalonListSend } from "./avalonLists.ts";
import { AVALON_MONEY_SUMMARY } from "./avalonMoneyStream.ts";
import { avalonWorkAgent } from "./avalonWorkHome.ts";

export interface AvalonScreenTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}

/**
 * Where a screen reads a part the host can stream to the owner level. A teammate, or a host that
 * doesn't stream it, reads as before; until the host says which, nothing is read. The host refuses
 * a teammate's stream either way: this only spares the asking.
 */
export function avalonLiveOrPlain(
  ownerLevel: boolean,
  streamed: boolean | null,
): "live" | "plain" | "waiting" {
  if (!ownerLevel || streamed === false) return "plain";
  return streamed === null ? "waiting" : "live";
}

/**
 * `line`: a line of what is owed, which no task moves. `screen`: Money itself, whose coming-up count
 * counts tasks too. `rows`: Money for a viewer who can't open Dates, so it draws the coming-up rows.
 */
export type AvalonMoneyUse = "line" | "screen" | "rows" | "allClients";

type Part<P extends AvalonMoneyPart> = NonNullable<AvalonMoneyLive[P]>;

/** A part as Money's stream keeps it, and how to start that stream over. */
export interface AvalonMoneyLiveRead<P extends AvalonMoneyPart> {
  readonly atom: Atom.Atom<AsyncResult.AsyncResult<Part<P>, unknown>>;
  readonly refresh: () => void;
}

/**
 * The reads Avalon's data hooks share on web and phone: which atom a screen reads, which reads move
 * together after a change, and the send-then-read-again of the owner's taps. React state stays in
 * each app's hook.
 */
export function makeAvalonScreenReads(
  avalonClient: AvalonClient,
  registry: AtomRegistry.AtomRegistry,
) {
  const lists = ({ environmentId, orgId }: AvalonScreenTarget, archived: boolean) =>
    avalonClient.workLists({
      environmentId,
      input: archived ? { orgId, archived: true } : { orgId },
    });
  /** With `party`, for that client's page: its line alone, as the host lets this viewer see it. */
  const money = (
    { environmentId, orgId }: AvalonScreenTarget,
    use: AvalonMoneyUse,
    party?: AvalonRecordKey,
  ) =>
    use === "line"
      ? avalonClient.workOwed({
          environmentId,
          input: { orgId, upcomingRows: false, ...(party === undefined ? {} : { party }) },
        })
      : avalonClient.workMoney({
          environmentId,
          input:
            use === "rows"
              ? { orgId }
              : use === "allClients"
                ? { orgId, upcomingRows: false, allClients: true }
                : { orgId, upcomingRows: false },
        });
  const refreshMoney = (target: AvalonScreenTarget) => {
    for (const use of ["line", "screen", "rows", "allClients"] as const)
      registry.refresh(money(target, use));
  };
  const refreshLists = (target: AvalonScreenTarget) => {
    registry.refresh(lists(target, false));
    registry.refresh(lists(target, true));
  };

  /** Home reads only Money's summary; the Money screen shares one full 7-part stream across panels. */
  const moneyStreamInput = (
    { environmentId, orgId }: AvalonScreenTarget,
    summaryOnly: boolean,
  ) => ({
    environmentId,
    input: { orgId, parts: summaryOnly ? AVALON_MONEY_SUMMARY : AVALON_MONEY_PARTS },
  });
  const moneyPartAtom = Atom.family((key: string) => {
    const [environmentId, orgId, part, scope, summaryOnly] = JSON.parse(key) as [
      EnvironmentId,
      AvalonOrgId,
      AvalonMoneyPart,
      AvalonLiveScope,
      boolean,
    ];
    return Atom.make((get) =>
      AsyncResult.map(
        get(avalonClient.moneyLive(moneyStreamInput({ environmentId, orgId }, summaryOnly), scope)),
        (live) => live[part],
      ),
    ).pipe(Atom.setIdleTTL(0), Atom.withLabel(`avalon:money:part:${part}:${environmentId}`));
  });
  /**
   * `part` from Money's stream for the owner level on a host that streams Money. Null where screens
   * read it as before (a teammate, an older host); undefined while the host hasn't said.
   */
  const moneyLive = <P extends AvalonMoneyPart>(
    target: AvalonScreenTarget,
    part: P,
    ownerLevel: boolean,
    streamed: boolean | null,
    scope: AvalonLiveScope,
    summaryOnly = false,
  ): AvalonMoneyLiveRead<P> | null | undefined => {
    const where = avalonLiveOrPlain(ownerLevel, streamed);
    if (where === "plain") return null;
    if (where === "waiting") return undefined;
    const narrow = part === "summary" && summaryOnly;
    return {
      atom: moneyPartAtom(
        JSON.stringify([target.environmentId, target.orgId, part, scope, narrow]),
      ) as Atom.Atom<AsyncResult.AsyncResult<Part<P>, unknown>>,
      refresh: () =>
        registry.refresh(avalonClient.moneyLive(moneyStreamInput(target, narrow), scope)),
    };
  };
  /**
   * What a screen reads: the live part when there is one, else `plain`; nothing while the host
   * hasn't said, or while the screen is off (`enabled`).
   */
  const chosen = <A>(
    live: { readonly atom: Atom.Atom<A>; readonly refresh: () => void } | null | undefined,
    plain: Atom.Atom<A>,
    enabled: boolean,
  ) => ({
    atom: enabled && live !== undefined ? (live?.atom ?? plain) : null,
    refresh: live?.refresh ?? (() => registry.refresh(plain)),
  });

  /**
   * `paged`: the first open facts Needs you shows, and counts of the rest (`outline`). `scope`: only
   * what a client's, project's or Money's own section is about; the section still filters exactly.
   */
  const attentionInput = (
    { environmentId, orgId }: AvalonScreenTarget,
    paged: boolean,
    scope: AvalonAttentionScope | undefined,
  ) => ({
    environmentId,
    input: {
      orgId,
      includeHandled: true,
      ...(paged ? { limit: AVALON_NEEDS_YOU_PAGE } : {}),
      ...(scope === undefined ? {} : { scope: avalonPulseScopeOf(scope) }),
    },
  });
  const attention = (
    target: AvalonScreenTarget,
    streamed: boolean,
    paged = false,
    scope?: AvalonAttentionScope,
  ) => {
    const asked = attentionInput(target, paged, scope);
    if (!streamed) return avalonClient.attention(asked);
    // The whole list also carries Tasks' count, for the Tasks badge (`useAvalonTasksNeedsYou`).
    const whole = !paged && scope === undefined;
    return avalonClient.attentionLive(
      whole ? { ...asked, input: { ...asked.input, tasksNeedsYou: true } } : asked,
    );
  };
  const attentionStreamed = ({ environmentId, orgId }: AvalonScreenTarget) =>
    avalonClient.attentionStreamed({ environmentId, input: { orgId } });
  /** Facts answered on this device, hidden until the live read says where they stand now. */
  const answeredAtom = Atom.family((_target: string) =>
    Atom.make<ReadonlyArray<string>>([]).pipe(Atom.keepAlive),
  );
  const answered = ({ environmentId, orgId }: AvalonScreenTarget) =>
    answeredAtom(`${environmentId}:${orgId}`);
  // A lift names only the record, so the facts set aside with it are kept to show them again.
  const asideFacts = new Map<string, ReadonlyArray<string>>();
  const asideKey = ({ environmentId, orgId }: AvalonScreenTarget, record: string) =>
    `${environmentId}:${orgId}:${record}`;
  const markAnswered = (
    target: AvalonScreenTarget,
    factKey: string,
    on: boolean,
    record?: string,
  ) => {
    const atom = answered(target);
    const rest = registry.get(atom).filter((key) => key !== factKey);
    registry.set(atom, on ? [...rest, factKey] : rest);
    if (on && record !== undefined) {
      const key = asideKey(target, record);
      asideFacts.set(key, [...(asideFacts.get(key) ?? []), factKey]);
    }
  };
  const liftAnswered = (target: AvalonScreenTarget, record: string) => {
    const key = asideKey(target, record);
    for (const factKey of asideFacts.get(key) ?? []) markAnswered(target, factKey, false);
    asideFacts.delete(key);
  };
  /** A host that streams Needs attention sends an answer's effect; an older one is asked again. */
  const afterAttentionHandle = (target: AvalonScreenTarget, scope?: AvalonAttentionScope) => {
    if (registry.get(attentionStreamed(target)) !== false) return;
    registry.refresh(attention(target, false));
    registry.refresh(attention(target, false, true));
    if (scope !== undefined) registry.refresh(attention(target, false, false, scope));
  };

  /** The agents an Ask can reach: with the retired ones where the viewer may restore them. */
  const askLeads = ({ environmentId, orgId }: AvalonScreenTarget, canRestore: boolean) =>
    canRestore
      ? avalonClient.agents({ environmentId, orgId })
      : avalonClient.leads({ environmentId, input: { orgId } });

  /**
   * One of the owner's changes to an entry: sent when the host is reachable, then the entry and
   * Money are read again either way, for the answer or what it became meanwhile.
   */
  const sendEntryChange = async <A>(
    target: AvalonScreenTarget,
    key: AvalonRecordKey | undefined,
    online: () => boolean,
    send: () => Promise<AtomCommandResult<A, unknown>>,
  ) => {
    const outcome = await avalonListSend({ online, send });
    if (key !== undefined)
      registry.refresh(
        avalonClient.workItem({
          environmentId: target.environmentId,
          input: { orgId: target.orgId, key },
        }),
      );
    refreshMoney(target);
    return outcome;
  };

  return {
    lists,
    money,
    refreshMoney,
    refreshLists,
    moneyLive,
    chosen,
    attention,
    attentionStreamed,
    answered,
    markAnswered,
    liftAnswered,
    afterAttentionHandle,
    askLeads,
    sendEntryChange,
  };
}

/** The agent a Needs-you row names, while it works; else the one Tasks hands over to. */
export function avalonAskAboutAgent<
  Lead extends {
    readonly agentId: string;
    readonly name: string;
    readonly domain: string;
    readonly retired?: unknown;
  },
>(leads: ReadonlyArray<Lead>, agentId: string | null): Lead | null {
  return (
    leads.find((lead) => lead.agentId === agentId && lead.retired === undefined) ??
    avalonWorkAgent(leads, "tasks")
  );
}

export type AvalonScreenReads = ReturnType<typeof makeAvalonScreenReads>;
