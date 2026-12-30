import type { EnvironmentConnectionPresentation } from "../connection/presentation.ts";
import { EnvironmentRpcUnavailableError } from "../rpc/index.ts";
import { EnvironmentAuthorizationError } from "@t3tools/contracts/auth";
import { AvalonChatError, type AvalonOrgsListResult } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as RpcClientError from "effect/rpc/RpcClientError";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it } from "vite-plus/test";

import {
  classifyAvalonProbe,
  AVALON_USE_THIS_HOST,
  avalonHostCandidate,
  avalonHostLink,
  avalonHostIdToSave,
  avalonHostOnPage,
  avalonStandInLine,
  makeAvalonHostAtoms,
  resolveAvalonHost,
  resolveAvalonHostAt,
  splitAvalonStandInMessage,
  type AvalonHost,
  type AvalonProbe,
} from "./avalonHost.ts";

const orgs = (me: AvalonOrgsListResult["me"]) =>
  ({
    orgs: [
      {
        orgId: STORED_ID.defaultOrg,
        name: "Avalon",
        createdAt: "2026-11-08T00:00:00.000Z",
        agents: [],
      },
    ],
    me,
  }) as unknown as AvalonOrgsListResult;
const withIdentity = orgs([
  { orgId: STORED_ID.defaultOrg, personId: STORED_ID.defaultOwner },
] as never);

const fail = (error: unknown) => AsyncResult.failure(Cause.fail(error));

describe("classifyAvalonProbe", () => {
  it.each([
    ["pending", AsyncResult.initial(true), { _tag: "pending" }],
    ["an identity", AsyncResult.success(withIdentity), { _tag: "ready" }],
    ["an empty me", AsyncResult.success(orgs([])), { _tag: "noIdentity" }],
    [
      "Avalon turned off",
      fail(new AvalonChatError({ reason: "disabled", message: "off" })),
      { _tag: "notAvalon" },
    ],
    [
      "an Avalon outage",
      fail(new AvalonChatError({ reason: "unavailable", message: "down" })),
      { _tag: "error", transient: true },
    ],
    [
      "a plain T3 server",
      AsyncResult.failure(Cause.die("Unknown request tag: avalon.orgs.list")),
      { _tag: "notAvalon" },
    ],
    [
      "a plain T3 server's decoded defect",
      AsyncResult.failure(Cause.die(new Error("Unknown request tag: avalon.orgs.list"))),
      { _tag: "notAvalon" },
    ],
    [
      "a decode failure",
      AsyncResult.failure(Cause.die(new Error('Expected string, got undefined at ["me"]'))),
      { _tag: "error", transient: false },
    ],
    [
      "an Avalon refusal",
      fail(new AvalonChatError({ reason: "not_allowed", message: "no" })),
      { _tag: "error", transient: false },
    ],
    [
      "a lost transport",
      fail(
        new RpcClientError.RpcClientError({
          reason: new RpcClientError.RpcClientDefect({ message: "socket closed", cause: null }),
        }),
      ),
      { _tag: "error", transient: true },
    ],
    [
      "an unreachable environment",
      fail(new EnvironmentRpcUnavailableError({ environmentId: "env-a", message: "offline" })),
      { _tag: "error", transient: true },
    ],
    [
      "a missing scope",
      fail(
        new EnvironmentAuthorizationError({
          message: "This connection requires orchestration:read.",
          requiredScope: "orchestration:read",
        }),
      ),
      { _tag: "unauthorized" },
    ],
  ] as const)("classifies %s", (_name, result, expected) => {
    expect(
      classifyAvalonProbe(result as AsyncResult.AsyncResult<AvalonOrgsListResult, unknown>),
    ).toMatchObject(expected);
  });
});

const a = EnvironmentId.make("env-a");
const b = EnvironmentId.make("env-b");
const c = EnvironmentId.make("env-c");
const ready: AvalonProbe = { _tag: "ready", orgs: withIdentity };
const notAvalon: AvalonProbe = { _tag: "notAvalon" };
const pending: AvalonProbe = { _tag: "pending" };

const resolve = (
  probes: Record<string, AvalonProbe>,
  options: {
    savedHostId?: EnvironmentId | null;
    /** Not connected; a blip such as the first `connecting` unless `phases` says otherwise. */
    offline?: ReadonlyArray<EnvironmentId>;
    phases?: Record<string, Pick<EnvironmentConnectionPresentation, "phase" | "error">>;
    cached?: Record<string, AvalonOrgsListResult>;
    previous?: AvalonHost;
  } = {},
) =>
  resolveAvalonHost({
    ...(options.previous === undefined ? {} : { previous: options.previous }),
    candidates: [a, b, c].map((environmentId) =>
      avalonHostCandidate(
        environmentId,
        options.phases?.[environmentId] ??
          ((options.offline ?? []).includes(environmentId)
            ? { phase: "connecting", error: null }
            : { phase: "connected", error: null }),
      ),
    ),
    savedHostId: options.savedHostId === undefined ? null : options.savedHostId,
    probe: (environmentId) => probes[environmentId] ?? notAvalon,
    cachedOrgs: (environmentId) => options.cached?.[environmentId] ?? null,
  });

describe("resolveAvalonHost", () => {
  it("hides Avalon when no environment hosts it", () => {
    expect(resolve({})).toEqual({ _tag: "none" });
  });

  it("waits for the saved host id to load", () => {
    expect(
      resolveAvalonHost({ candidates: [], savedHostId: undefined, probe: () => ready })._tag,
    ).toBe("searching");
  });

  it("picks the first Avalon host in catalog order, waiting on earlier probes", () => {
    expect(resolve({ [b]: ready, [c]: ready })).toMatchObject({ _tag: "host", environmentId: b });
    expect(resolve({ [a]: pending, [b]: ready })).toEqual({ _tag: "searching" });
  });

  it("keeps the saved host, even offline, so its cache can show", () => {
    expect(resolve({ [b]: ready, [c]: ready }, { savedHostId: c })).toMatchObject({
      environmentId: c,
      connected: true,
    });
    expect(resolve({ [b]: pending }, { savedHostId: c, offline: [c] })).toMatchObject({
      _tag: "host",
      environmentId: c,
      connected: false,
      probe: pending,
    });
  });

  it.each([
    ["connecting for the first time", { phase: "connecting", error: null }, "connecting"],
    [
      "reconnecting before any attempt failed",
      { phase: "reconnecting", error: null },
      "connecting",
    ],
  ] as const)(
    "holds the saved host's cache while it is %s, saving nothing",
    (_name, phase, link) => {
      const host = resolve({ [b]: ready }, { savedHostId: c, phases: { [c]: phase } });
      expect(host).toMatchObject({ environmentId: c, connected: false });
      expect(avalonHostLink(host)).toBe(link);
      expect(host).not.toHaveProperty("standInFor");
    },
  );

  it.each([
    ["unreachable after a failed attempt", { phase: "reconnecting", error: "timed out" }],
    ["failing", { phase: "error", error: "refused" }],
    ["unsupported", { phase: "unsupported", error: "too old" }],
    ["offline", { phase: "offline", error: null }],
  ] as const)("lets a live host stand in, unsaved, for a saved host %s", (_name, phase) => {
    const host = resolve({ [b]: ready }, { savedHostId: c, phases: { [c]: phase } });
    expect(host).toMatchObject({ environmentId: b, connected: true, probe: ready, standInFor: c });
    expect(avalonHostIdToSave(host)).toBeNull();
    const names = new Map([[b, "Studio Mac"]]);
    expect(avalonStandInLine(host, (id) => names.get(id) ?? null, true, withIdentity)).toEqual({
      message: "Connected to Studio Mac. Your usual computer is offline.",
      usual: c,
      shown: b,
    });
    expect(AVALON_USE_THIS_HOST).toBe("Make default");
    // A usual computer that never named this person held none of their Avalon: nothing to warn of.
    expect(avalonStandInLine(host, () => "Studio Mac", true, null)).toBeNull();
    expect(avalonStandInLine(host, () => "Studio Mac", true, orgs([]))).toBeNull();
    expect(avalonStandInLine(host, () => "Studio Mac", true, withIdentity)?.message).toBe(
      "Connected to Studio Mac. Your usual computer is offline.",
    );
    names.set(c, "Office Mac");
    expect(
      avalonStandInLine(host, (id) => names.get(id) ?? null, true, withIdentity)?.message,
    ).toBe("Connected to Studio Mac. Office Mac is offline.");
    // A teammate never reads a computer's name.
    expect(
      avalonStandInLine(host, (id) => names.get(id) ?? null, false, withIdentity)?.message,
    ).toBe("Connected to another computer. Your usual computer is offline.");
    expect(splitAvalonStandInMessage("Connected to Studio Mac. Office Mac is offline.")).toEqual({
      primary: "Connected to Studio Mac.",
      secondary: "Office Mac is offline.",
    });
    expect(
      splitAvalonStandInMessage("Connected to mac.local. Office Mac is offline. Still no answer."),
    ).toEqual({
      primary: "Connected to mac.local.",
      secondary: "Office Mac is offline. Still no answer.",
    });
    expect(splitAvalonStandInMessage("Custom notice")).toEqual({
      primary: "Custom notice",
      secondary: null,
    });
  });

  it("stands in quietly for a saved host switched off on this device", () => {
    const host = resolve(
      { [b]: ready },
      { savedHostId: c, phases: { [c]: { phase: "available", error: null } } },
    );
    expect(host).toMatchObject({ environmentId: b, connected: true, standInFor: c });
    expect(avalonHostIdToSave(host)).toBeNull();
    expect(avalonStandInLine(host, () => "Studio Mac", true, withIdentity)).toBeNull();
  });

  it("waits on an earlier host's probe before letting a later one stand in", () => {
    const down = { [c]: { phase: "available", error: null } } as const;
    expect(resolve({ [a]: pending, [b]: ready }, { savedHostId: c, phases: down })).toMatchObject({
      environmentId: c,
      connected: false,
    });
    expect(resolve({ [a]: notAvalon, [b]: ready }, { savedHostId: c, phases: down })).toMatchObject(
      {
        environmentId: b,
        standInFor: c,
      },
    );
  });

  it("goes back to the saved host once it reconnects, and keeps its cache with no live host", () => {
    const down = { [c]: { phase: "available", error: null } } as const;
    expect(resolve({ [b]: ready }, { savedHostId: c, phases: down })).toMatchObject({
      environmentId: b,
    });
    const back = resolve({ [b]: ready, [c]: ready }, { savedHostId: c });
    expect(back).toMatchObject({ environmentId: c, connected: true });
    expect(avalonStandInLine(back, () => "Office Mac", true, withIdentity)).toBeNull();
    expect(avalonHostIdToSave(back)).toBe(c);
    const noIdentity: AvalonProbe = { _tag: "noIdentity", orgs: orgs([]) };
    const flaky: AvalonProbe = { _tag: "error", message: "socket closed", transient: true };
    expect(
      resolve({ [a]: noIdentity, [b]: flaky }, { savedHostId: c, phases: down }),
    ).toMatchObject({ environmentId: c, connected: false });
  });

  it("keeps a stand-in while the saved host retries from scratch, as on coming to the front", () => {
    const refused = { phase: "error", error: "refused" } as const;
    const restarting = { phase: "connecting", error: null } as const;
    const failing = { [c]: refused };
    const standing = resolve({ [b]: ready }, { savedHostId: c, phases: failing });
    expect(standing).toMatchObject({ environmentId: b, standInFor: c });
    // Back in front, the saved host starts over: a first attempt with no failure yet.
    const retry = { [c]: restarting };
    expect(
      resolve({ [b]: ready }, { savedHostId: c, phases: retry, previous: standing }),
    ).toMatchObject({ environmentId: b, connected: true, standInFor: c });
    // Once it answers, Avalon goes back to it.
    expect(
      resolve({ [b]: ready, [c]: ready }, { savedHostId: c, previous: standing }),
    ).toMatchObject({ environmentId: c, connected: true });
    // The stand-in restarts too; it holds through its own blip.
    expect(
      resolve(
        { [b]: ready },
        { savedHostId: c, phases: { ...retry, [b]: restarting }, previous: standing },
      ),
    ).toMatchObject({ environmentId: b, standInFor: c, probe: ready });
    // A stand-in that is really down leaves the saved host's cache.
    expect(
      resolve(
        { [b]: ready },
        { savedHostId: c, phases: { ...retry, [b]: refused }, previous: standing },
      ),
    ).toMatchObject({ environmentId: c, connected: false });

    // The app's host atom feeds its last answer back, on web as on the phone.
    const phases =
      Atom.make<Record<string, Pick<EnvironmentConnectionPresentation, "phase" | "error">>>(
        failing,
      );
    const known: Array<EnvironmentId> = [];
    const { hostAtom } = makeAvalonHostAtoms({
      catalogValueAtom: Atom.make({ isReady: true }),
      presentationsAtom: Atom.make(
        (get) =>
          new Map(
            [b, c].map((environmentId) => [
              environmentId,
              { connection: get(phases)[environmentId] ?? { phase: "connected", error: null } },
            ]),
          ),
      ),
      orgs: Atom.family(({ environmentId }: { readonly environmentId: EnvironmentId }) =>
        Atom.make(environmentId === b ? AsyncResult.success(withIdentity) : AsyncResult.initial()),
      ),
      cachedOrgs: () => () => null,
      savedHostId: () => c,
      markKnown: (environmentId) => known.push(environmentId),
    });
    const registry = AtomRegistry.make();
    expect(registry.get(hostAtom)).toMatchObject({ environmentId: b, standInFor: c });
    registry.set(phases, retry);
    expect(registry.get(hostAtom)).toMatchObject({ environmentId: b, standInFor: c });
    expect(new Set(known)).toEqual(new Set([c]));
  });

  it("keeps the whole screen on one host: the page's, or the one Settings was opened for", () => {
    const at = (environmentId: EnvironmentId, connected = true): AvalonHost => ({
      _tag: "host",
      environmentId,
      connected,
      probe: ready,
    });
    const standIn: AvalonHost = { ...at(b), standInFor: c } as AvalonHost;
    const screen = (
      usual: AvalonHost,
      page: { readonly named?: EnvironmentId; readonly covered?: boolean },
      previous?: AvalonHost,
    ) =>
      avalonHostOnPage({
        usual,
        page: { named: page.named ?? null, covered: page.covered === true },
        at: (id) => (id === a ? { _tag: "unpaired" } : at(id, usual !== standIn || id !== c)),
        ...(previous === undefined ? {} : { previous }),
      });
    // The usual host is back: a page of the stand-in's stays the stand-in's, and Home goes back.
    expect(screen(at(c), { named: b }, standIn)).toMatchObject({ environmentId: b });
    expect(screen(at(c), {}, standIn)).toMatchObject({ environmentId: c });
    // Settings over Home keeps the host it was opened for, back or gone.
    expect(screen(at(c), { covered: true }, standIn)).toMatchObject({ environmentId: b });
    expect(screen(standIn, { covered: true }, at(c))).toMatchObject({
      environmentId: c,
      connected: false,
    });
    // A page of the usual host's keeps it while it is down; the stand-in's own says it stands in.
    expect(screen(standIn, { named: c })).toMatchObject({ environmentId: c, connected: false });
    expect(screen(standIn, { named: b })).toBe(standIn);
    // An address of a host this device doesn't hold has no company to show.
    expect(screen(at(c), { named: a })).toMatchObject({ environmentId: c });
  });

  it("saves a host picked over a saved one that isn't Avalon or has no identity", () => {
    const noIdentity: AvalonProbe = { _tag: "noIdentity", orgs: orgs([]) };
    expect(avalonHostIdToSave(resolve({ [a]: notAvalon, [b]: ready }, { savedHostId: a }))).toBe(b);
    expect(avalonHostIdToSave(resolve({ [a]: noIdentity, [b]: ready }, { savedHostId: a }))).toBe(
      b,
    );
  });

  it.each([
    ["the saved directory", { [c]: withIdentity }, ready],
    ["a saved directory without an identity", { [c]: orgs([]) }, pending],
    ["no saved directory", {}, pending],
  ])("reads an offline saved host's identity from %s", (_name, cached, probe) => {
    expect(resolve({}, { savedHostId: c, offline: [c], cached })).toMatchObject({
      connected: false,
      probe,
    });
  });

  it("keeps the saved host through a transient failure, and never picks one that failed", () => {
    const flaky: AvalonProbe = { _tag: "error", message: "socket closed", transient: true };
    expect(resolve({ [a]: flaky, [b]: ready }, { savedHostId: a })).toMatchObject({
      environmentId: a,
      probe: { _tag: "error" },
    });
    expect(resolve({ [a]: flaky, [b]: ready })).toMatchObject({ environmentId: b });
    expect(resolve({ [a]: flaky })).toEqual({ _tag: "none" });
  });

  it("holds nobody the saved host no longer names, and nobody of a host that left", () => {
    const previous = resolve({ [c]: ready }, { savedHostId: c });
    const after = (probe: AvalonProbe) => resolve({ [c]: probe }, { savedHostId: c, previous });
    expect(after(pending)).toMatchObject({ environmentId: c, probe: ready });
    const teammate: AvalonProbe = {
      _tag: "ready",
      orgs: orgs([{ orgId: STORED_ID.defaultOrg, personId: "teammate" }] as never),
    };
    expect(after(teammate)).toMatchObject({ probe: teammate });
    const ended: AvalonProbe = { _tag: "unauthorized", message: "signed out" };
    expect(after(ended)).toMatchObject({ probe: ended });
    expect(after({ _tag: "noIdentity", orgs: orgs([]) })).toMatchObject({
      probe: { _tag: "noIdentity" },
    });
    expect(after(notAvalon)).toEqual({ _tag: "none" });
    // The computer was removed; another one's answer is still awaited.
    expect(
      resolve({ [a]: pending }, { savedHostId: EnvironmentId.make("gone"), previous }),
    ).toEqual({ _tag: "searching" });
  });

  it("moves on from a saved host that is no longer Avalon or left the catalog", () => {
    expect(resolve({ [b]: ready }, { savedHostId: a })).toMatchObject({ environmentId: b });
    expect(resolve({ [b]: ready }, { savedHostId: EnvironmentId.make("gone") })).toMatchObject({
      environmentId: b,
    });
  });

  it("prefers a host with an identity, and falls back to one without", () => {
    const noIdentity: AvalonProbe = { _tag: "noIdentity", orgs: orgs([]) };
    expect(resolve({ [a]: noIdentity, [b]: ready })).toMatchObject({ environmentId: b });
    const host = resolve({ [a]: noIdentity });
    expect(host).toMatchObject({ environmentId: a, probe: { _tag: "noIdentity" } });
    expect(avalonHostIdToSave(host)).toBeNull();
    expect(avalonHostIdToSave(resolve({ [b]: ready }))).toBe(b);
    expect(resolve({ [a]: noIdentity, [b]: ready }, { savedHostId: a })).toMatchObject({
      environmentId: b,
    });
    expect(resolve({ [a]: noIdentity }, { savedHostId: a })).toMatchObject({ environmentId: a });
  });

  it("ignores offline environments it has not saved, saying Avalon may be on one", () => {
    expect(resolve({ [a]: ready }, { offline: [a] })).toEqual({ _tag: "none", unreachable: true });
    // Signed out of the live computer: only ones that don't answer are left, not ones without Avalon.
    const down = { phase: "reconnecting", error: "Couldn't connect." } as const;
    expect(resolve({}, { savedHostId: null, phases: { [a]: down, [b]: down, [c]: down } })).toEqual(
      { _tag: "none", unreachable: true },
    );
  });
});

// Home reads the usual host and a page the one its address names; both keep the same person.
describe.each(["hostAtom", "hostAtAtom"] as const)("%s through a drop", (which) => {
  it("never brings back a signed-out viewer's directory when the host returns", () => {
    const phase = Atom.make<"connected" | "error">("connected");
    const answer = Atom.make<AsyncResult.AsyncResult<AvalonOrgsListResult, unknown>>(
      AsyncResult.success(withIdentity),
    );
    const cache = Atom.make<AvalonOrgsListResult | null>(withIdentity);
    const atoms = makeAvalonHostAtoms({
      catalogValueAtom: Atom.make({ isReady: true }),
      presentationsAtom: Atom.make(
        (get) => new Map([[b, { connection: { phase: get(phase), error: null } }]]),
      ),
      orgs: Atom.family((_: { readonly environmentId: EnvironmentId }) =>
        Atom.make((get) => get(answer)),
      ),
      cachedOrgs: (get) => () => get(cache),
      savedHostId: () => b,
      markKnown: () => {},
    });
    const registry = AtomRegistry.make();
    const route = which === "hostAtom" ? atoms.hostAtom : atoms.hostAtAtom(b);
    const unmount = registry.mount(route);
    expect(registry.get(route)).toMatchObject({ connected: true, probe: ready });
    // Signed out: the socket is blocked and the directory forgotten.
    registry.set(phase, "error");
    registry.set(answer, AsyncResult.initial());
    registry.set(cache, null);
    expect(registry.get(route)).toMatchObject({ connected: false, probe: pending });
    // Paired again on the same environment, still asking who this is.
    registry.set(phase, "connected");
    expect(registry.get(route)).toMatchObject({ connected: true, probe: pending });
    unmount();
  });

  it("holds identity while an async cache atom is still loading on disconnect, and clears once forgotten", () => {
    const phase = Atom.make<"connected" | "error">("connected");
    const answer = Atom.make<AsyncResult.AsyncResult<AvalonOrgsListResult, unknown>>(
      AsyncResult.success(withIdentity),
    );
    const cache = Atom.make<AsyncResult.AsyncResult<AvalonOrgsListResult | null, unknown>>(
      AsyncResult.initial(),
    );
    const atoms = makeAvalonHostAtoms({
      catalogValueAtom: Atom.make({ isReady: true }),
      presentationsAtom: Atom.make(
        (get) => new Map([[b, { connection: { phase: get(phase), error: null } }]]),
      ),
      orgs: Atom.family((_: { readonly environmentId: EnvironmentId }) =>
        Atom.make((get) => get(answer)),
      ),
      cachedOrgs: (get) => () => {
        const cached = get(cache);
        return cached._tag === "Initial" ? undefined : AsyncResult.getOrElse(cached, () => null);
      },
      savedHostId: () => b,
      markKnown: () => {},
    });
    const registry = AtomRegistry.make();
    const route = which === "hostAtom" ? atoms.hostAtom : atoms.hostAtAtom(b);
    const unmount = registry.mount(route);
    expect(registry.get(route)).toMatchObject({ connected: true, probe: ready });
    // Normal disconnect blip: the unsubscribed cache atom remounts as Initial before SQLite answers.
    registry.set(phase, "error");
    registry.set(answer, AsyncResult.initial());
    expect(registry.get(route)).toMatchObject({ connected: false, probe: ready });
    // SQLite answers with the saved directory, then the socket reconnects before avalon.orgs.list settles.
    registry.set(cache, AsyncResult.success(withIdentity));
    expect(registry.get(route)).toMatchObject({ connected: false, probe: ready });
    registry.set(phase, "connected");
    expect(registry.get(route)).toMatchObject({ connected: true, probe: ready });
    // Signed out / removed: the cache settles to Success(null), dropping the viewer immediately.
    registry.set(phase, "error");
    registry.set(cache, AsyncResult.success(null));
    expect(registry.get(route)).toMatchObject({ connected: false, probe: pending });
    // Re-paired on the same environment: starts pending without bringing the signed-out viewer back.
    registry.set(phase, "connected");
    expect(registry.get(route)).toMatchObject({ connected: true, probe: pending });
    unmount();
  });
});

describe("resolveAvalonHostAt", () => {
  const at = (
    environmentId: EnvironmentId,
    probes: Record<string, AvalonProbe>,
    offline: ReadonlyArray<EnvironmentId> = [],
  ) =>
    resolveAvalonHostAt({
      candidates: [a, b].map((id) => ({ environmentId: id, connected: !offline.includes(id) })),
      environmentId,
      probe: (id) => probes[id] ?? notAvalon,
      cachedOrgs: (id) => (id === a ? withIdentity : null),
    });

  it("uses the route's host, not the first or saved Avalon host", () => {
    expect(at(b, { [a]: ready, [b]: ready })).toMatchObject({
      _tag: "host",
      environmentId: b,
      connected: true,
    });
  });

  it("keeps an offline route host so its cache or offline state shows", () => {
    expect(at(a, { [b]: ready }, [a])).toMatchObject({
      _tag: "host",
      environmentId: a,
      connected: false,
      probe: ready,
    });
    expect(at(b, { [b]: ready }, [b])).toMatchObject({ connected: false, probe: pending });
  });

  it.each([
    ["connecting", null, "connecting"],
    ["connected", null, "connected"],
    ["reconnecting", null, "connecting"],
    ["reconnecting", "refused", "offline"],
    ["error", "refused", "offline"],
    ["offline", null, "offline"],
  ] as const)("reads a %s route host (error %s) as %s", (phase, error, link) => {
    const host = resolveAvalonHostAt({
      candidates: [avalonHostCandidate(a, { phase, error })],
      environmentId: a,
      probe: () => ready,
    });
    expect(avalonHostLink(host)).toBe(link);
  });

  it("tells an unpaired route environment from one that isn't Avalon", () => {
    expect(at(EnvironmentId.make("gone"), { [a]: ready })).toEqual({ _tag: "unpaired" });
    expect(at(b, { [a]: ready })).toEqual({ _tag: "none" });
    expect(at(a, { [a]: pending })).toMatchObject({ environmentId: a, probe: pending });
  });

  it("holds who the viewer is through a reconnect or restart, until the host says otherwise", () => {
    const previous = at(b, { [b]: ready });
    const outage: AvalonProbe = { _tag: "error", message: "restarting", transient: true };
    const again = (probe: AvalonProbe, connected = true, cached?: AvalonOrgsListResult | null) =>
      resolveAvalonHostAt({
        candidates: [{ environmentId: b, connected }],
        environmentId: b,
        probe: () => probe,
        cachedOrgs: () => cached,
        previous,
      });
    expect(again(pending)).toMatchObject({ connected: true, probe: ready });
    expect(again(outage)).toMatchObject({ connected: true, probe: ready });
    expect(again(pending, false, orgs([]))).toMatchObject({ connected: false, probe: ready });
    // Still reading the saved directory while down keeps the last ready answer without flashing.
    expect(again(pending, false, undefined)).toMatchObject({ connected: false, probe: ready });
    // A forgotten directory (sign-out, removal) holds nothing while down.
    expect(again(pending, false, null)).toMatchObject({ connected: false, probe: pending });
    const signedOut: AvalonProbe = { _tag: "unauthorized", message: "signed out" };
    expect(again(signedOut)).toMatchObject({ probe: signedOut });
    expect(again(notAvalon)).toEqual({ _tag: "none" });
    // Another route's last answer never stands in.
    expect(
      resolveAvalonHostAt({
        candidates: [{ environmentId: a, connected: true }],
        environmentId: a,
        probe: () => pending,
        previous,
      }),
    ).toMatchObject({ probe: pending });
  });
});
