import { AVAILABLE_CONNECTION_STATE } from "@t3tools/client-runtime/connection";
import { kinLiveViewer } from "@t3tools/client-runtime/kin/kinScreenLive";
import { kinAccessMeAtom, kinTeamAccessAtom } from "@t3tools/client-runtime/kin/kinAccess";
import { kinDirectoryOrgsAtom } from "@t3tools/client-runtime/kin/kinRefresh";
import { kinSpaceAmount, kinSpaceValueText } from "@t3tools/client-runtime/kin/kinSpace";
import {
  KinPersonId,
  type AuthSessionState,
  type EnvironmentId,
  type KinOrgId,
  type KinPartyPage,
  type KinShell,
  type KinSpaceView,
} from "@t3tools/contracts";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";

import { environmentCatalog } from "../../connection/catalog";
import { connectionAtomRuntime } from "../../connection/runtime";
import { environmentSession } from "../../state/session";
import { kinClient } from "../kinClient";
import { kinPlacesAtom } from "../kinPlacesAtom";
import { kinWorkLiveAtom } from "../useKinWork";
import type { Kit } from "./kit";

export const SPACE_TEST_ZOYA = KinPersonId.make("person-zoya");

const SPACE_TEST_SHELL: KinShell = {
  rev: 0,
  sections: ["clients", "deals", "money", "invoices", "docs"].map((id) => ({ id, on: true })),
};

const SPACE_TEST_TARGET = { environmentId: "env", orgId: "org" } as unknown as Kit["target"];

type RegistryInitialValues = NonNullable<
  NonNullable<Parameters<typeof AtomRegistry.make>[0]>["initialValues"]
>;

export function makeSpaceTestRegistry(input: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly personId?: KinPersonId;
  readonly openParties?: number;
  readonly connectedHost?: boolean;
  readonly space?: KinSpaceView;
  readonly openPage?: string;
  readonly spaces?: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly rev: number;
    readonly mine: boolean;
    readonly dock: boolean;
  }>;
  readonly detail?: KinPartyPage;
  readonly extra?: RegistryInitialValues;
}) {
  const { environmentId, orgId, space, openPage, detail } = input;
  const personId = input.personId ?? SPACE_TEST_ZOYA;
  const target = { environmentId, orgId };
  const me = {
    personId,
    access: "owner" as const,
    places: { clients: true, money: true, docs: true },
    shell: SPACE_TEST_SHELL,
  };
  const scope = { viewer: kinLiveViewer(target, me), active: true };
  const answer = <A>(atom: Atom.Atom<AsyncResult.AsyncResult<A, unknown>>, value: unknown) =>
    Atom.initialValue(atom, AsyncResult.success(value as A));
  return AtomRegistry.make({
    initialValues: [
      Atom.initialValue(kinPlacesAtom(target), {
        destinations: ["chats", "tasks", "money", "clients", "files"],
      } as never),
      Atom.initialValue(kinClient.workRead.permissionStateAtom(environmentId), "granted" as const),
      Atom.initialValue(kinClient.workCreate.permissionAtom(environmentId), true),
      Atom.initialValue(kinClient.workProjectCreate.permissionAtom(environmentId), true),
      Atom.initialValue(kinClient.workUpdate.permissionAtom(environmentId), true),
      Atom.initialValue(kinClient.workNewInvoice.permissionAtom(environmentId), true),
      Atom.initialValue(kinClient.workNewExpense.permissionAtom(environmentId), true),
      Atom.initialValue(kinClient.spaceChange.permissionAtom(environmentId), true),
      Atom.initialValue(kinClient.spaceShape.permissionAtom(environmentId), true),
      answer(kinWorkLiveAtom(target), {
        seq: 1,
        lists: {},
        changed: {},
        rows: null,
        unnamed: 0,
        unlisted: 0,
        failed: false,
        summary: { parties: { open: input.openParties ?? 0 }, edits: true },
      }),
      Atom.initialValue(kinAccessMeAtom(connectionAtomRuntime, environmentId), me),
      answer(kinTeamAccessAtom(connectionAtomRuntime, environmentId, orgId), me),
      answer(kinClient.people({ environmentId, input: { orgId } }), {
        people: [{ personId, displayName: "Zoya" }],
        joined: [],
        apart: [],
      }),
      answer(kinClient.workZone({ environmentId, input: { orgId } }), { timeZone: "UTC" }),
      answer(kinClient.workChoices({ environmentId, input: { orgId } }), {
        clients: [],
        projects: [],
      }),
      answer(kinClient.leads({ environmentId, input: { orgId } }), { leads: [] }),
      ...(input.connectedHost
        ? [
            Atom.initialValue(kinDirectoryOrgsAtom(environmentId), [orgId]),
            // Seed the host streams, not the derived route. Discovery would replace that route after mount.
            Atom.initialValue(
              environmentCatalog.catalogAtom,
              AsyncResult.success({
                isReady: true,
                entries: new Map([
                  [environmentId, { enabled: true, target: { environmentId, label: "Studio" } }],
                ]),
              } as never),
              { skipInitialRun: true },
            ),
            Atom.initialValue(
              environmentCatalog.stateAtom(environmentId),
              AsyncResult.success({
                ...AVAILABLE_CONNECTION_STATE,
                desired: true,
                phase: "connected" as const,
              }),
              { skipInitialRun: true },
            ),
            answer(kinClient.orgs({ environmentId, input: {} }), {
              orgs: [],
              me: [{ orgId, personId }],
            }),
          ]
        : []),
      ...(input.spaces !== undefined
        ? [
            answer(kinClient.spacesList({ environmentId, input: { orgId } }), {
              spaces: input.spaces,
            }),
          ]
        : space !== undefined
          ? [
              answer(kinClient.spacesList({ environmentId, input: { orgId } }), {
                spaces: [{ id: space.space, name: "Mine", rev: 1, mine: true, dock: true }],
              }),
            ]
          : []),
      ...(space === undefined
        ? []
        : [
            Atom.initialValue(
              environmentSession.sessionStateAtom(environmentId),
              AsyncResult.success<AuthSessionState>({
                authenticated: true,
                scopes: ["kin:chat"],
                auth: {
                  policy: "loopback-browser",
                  bootstrapMethods: [],
                  sessionMethods: [],
                  sessionCookieName: "test-session",
                },
              }),
            ),
            answer(
              kinClient.spaceLive(
                {
                  environmentId,
                  input: { orgId, space: space.space, homeOnly: true },
                },
                scope,
              ),
              space,
            ),
            ...(openPage === undefined
              ? []
              : (space.opened ?? []).map(({ row }) =>
                  answer(
                    kinClient.spaceLive(
                      {
                        environmentId,
                        input: {
                          orgId,
                          space: space.space,
                          homeOnly: true,
                          openPage,
                          openKey: row.key,
                        },
                      },
                      scope,
                    ),
                    space,
                  ),
                )),
          ]),
      ...(detail === undefined
        ? []
        : [
            answer(
              kinClient.workClient({ environmentId, input: { orgId, key: detail.party.key } }),
              detail,
            ),
          ]),
      ...(input.extra ?? []),
    ],
  });
}

export function makeTestKit(
  view: KinSpaceView,
  m: Kit["m"],
  overrides: Partial<Omit<Kit, "view" | "m">> & { readonly locale?: string } = {},
): Kit {
  const { locale = "en-US", ...rest } = overrides;
  return {
    target: SPACE_TEST_TARGET,
    view,
    m,
    now: 0,
    param: undefined,
    settling: false,
    text: (field, value) => kinSpaceValueText(view, field, value, { day: (iso) => iso, locale }),
    amount: (amount, currency) => kinSpaceAmount(amount, currency, locale),
    reshape: () => undefined,
    edit: async () => true,
    send: {} as Kit["send"],
    openKey: null,
    open: () => undefined,
    owner: null,
    narrowTo: () => undefined,
    ...rest,
  };
}
