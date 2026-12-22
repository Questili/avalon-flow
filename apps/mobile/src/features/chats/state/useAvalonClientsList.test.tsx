import {
  EnvironmentId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordId,
  AvalonRecordKey,
  type AvalonPartiesInput,
  type AvalonPartyRow,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

// Invented company and people only. A host that answers as Clients does: `withoutProspects`
// leaves prospects out, everything else lists them.
const { host } = vi.hoisted(() => ({
  host: { parties: [] as Array<unknown>, asked: [] as Array<unknown> },
}));

vi.mock("@t3tools/client-runtime/avalon/avalonRunCommand", () => ({
  runAvalonCommand: async (
    _: unknown,
    __: unknown,
    request: { readonly input: AvalonPartiesInput },
  ) => {
    host.asked.push(request.input);
    const parties = (host.parties as Array<AvalonPartyRow>).filter(
      (one) => request.input.withoutProspects !== true || one.prospect !== true,
    );
    return AsyncResult.success({
      parties,
      total: parties.length,
      nextCursor: null,
      seq: 2,
      asOf: "2026-12-10T09:00:00.000Z",
    });
  },
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => null }));
vi.mock("@t3tools/client-runtime/avalon/avalonAccess", () => ({ avalonAccessMeAtom: () => ({}) }));
vi.mock("./avalonHookApp", () => ({
  avalonHookApp: {
    avalonClient: { workClients: { label: "avalon:work:clients" } },
    avalonReads: {},
    registry: {},
    runtime: {},
    useAtomCommand: () => async () => AsyncResult.initial(),
    avalonHostConnected: () => true,
    newId: () => "invented-id",
  },
}));
vi.mock("./avalonClient", () => ({ retryAvalonWorkLive: () => {} }));
vi.mock("./useAvalonHost", () => ({ useAvalonHostAt: () => null }));
vi.mock("../../../connection/catalog", () => ({ environmentCatalog: { catalogValueAtom: {} } }));
vi.mock("../../../state/atom-registry", () => ({ appAtomRegistry: {} }));

import { AVALON_CLIENTS_DEFAULT_FILTER } from "@t3tools/client-runtime/avalon/avalonWorkClients";
import { useAvalonClientsList } from "./useAvalonWork";

const target = { environmentId: EnvironmentId.make("env-1"), orgId: AvalonOrgId.make("org-1") };
const dev = AvalonPersonId.make("dev");
const party = (key: string, name: string, prospect: boolean): AvalonPartyRow => ({
  recordId: AvalonRecordId.make(`r-${key}`),
  key: AvalonRecordKey.make(key),
  name,
  kind: "client",
  ...(prospect ? { prospect: true } : {}),
  owner: { _tag: "person", personId: dev },
  active: true,
  sensitive: false,
  weOwe: 0,
  theyOwe: 0,
  late: 0,
  overdue: 0,
  lastContactAt: null,
  next: null,
  rev: 1,
});

const shown: Array<ReadonlyArray<string>> = [];
function ClientsOnThePhone() {
  // As the phone's Clients list reads it: its Open, and no Prospects space to leave them to.
  const { state } = useAvalonClientsList(target, 2, AVALON_CLIENTS_DEFAULT_FILTER);
  shown.push(state.records.map((one) => one.name));
  return null;
}

let unmount: (() => void) | null = null;
afterEach(() => {
  unmount?.();
  unmount = null;
  shown.length = 0;
  host.asked = [];
});

describe("the phone's Clients list", () => {
  it("lists the prospect a teammate just added under Open, as before Prospects had a space", async () => {
    host.parties = [
      party("C-1", "Invented Harbour Clinic", false),
      party("C-2", "Invented Fennick Bakery", true),
    ];
    const root = createRoot(document.createElement("div"));
    unmount = () => act(() => root.unmount());
    await act(async () => root.render(<ClientsOnThePhone />));
    await vi.waitFor(() =>
      expect(shown.at(-1)).toEqual(["Invented Harbour Clinic", "Invented Fennick Bakery"]),
    );
    expect(host.asked.at(-1)).not.toHaveProperty("withoutProspects");
  });
});
