import {
  EnvironmentId,
  KinOrgId,
  KinPersonId,
  KinRecordId,
  KinRecordKey,
  type KinPartiesInput,
  type KinPartyRow,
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

vi.mock("@t3tools/client-runtime/kin/kinRunCommand", () => ({
  runKinCommand: async (_: unknown, __: unknown, request: { readonly input: KinPartiesInput }) => {
    host.asked.push(request.input);
    const parties = (host.parties as Array<KinPartyRow>).filter(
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
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => AsyncResult.initial() }));
vi.mock("@t3tools/client-runtime/kin/kinAccess", () => ({ kinAccessMeAtom: () => ({}) }));
vi.mock("./kinHookApp", () => ({
  kinHookApp: {
    kinClient: {
      workClients: { label: "kin:work:clients" },
      workLive: () => ({}),
      workRead: { permissionStateAtom: () => ({}) },
    },
    kinReads: {},
    registry: { get: () => AsyncResult.initial() },
    runtime: {},
    useAtomCommand: () => async () => AsyncResult.initial(),
    kinHostConnected: () => true,
    newId: () => "invented-id",
  },
}));
vi.mock("./kinClient", () => ({ retryKinWorkLive: () => {} }));
vi.mock("./useKinHost", () => ({ useKinHostAt: () => null }));
vi.mock("../../../connection/catalog", () => ({ environmentCatalog: { catalogValueAtom: {} } }));
vi.mock("../../../state/atom-registry", () => ({ appAtomRegistry: {} }));

import { KIN_CLIENTS_DEFAULT_FILTER } from "@t3tools/client-runtime/kin/kinWorkClients";
import { useKinClientsList } from "./useKinWork";

const target = { environmentId: EnvironmentId.make("env-1"), orgId: KinOrgId.make("org-1") };
const dev = KinPersonId.make("dev");
const party = (key: string, name: string, prospect: boolean): KinPartyRow => ({
  recordId: KinRecordId.make(`r-${key}`),
  key: KinRecordKey.make(key),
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
  const { state } = useKinClientsList(target, 2, KIN_CLIENTS_DEFAULT_FILTER);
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
