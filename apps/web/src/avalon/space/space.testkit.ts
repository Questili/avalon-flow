import { AVAILABLE_CONNECTION_STATE } from "@t3tools/client-runtime/connection";
import { avalonLiveViewer } from "@t3tools/client-runtime/avalon/avalonScreenLive";
import {
  avalonAccessMeAtom,
  avalonTeamAccessAtom,
} from "@t3tools/client-runtime/avalon/avalonAccess";
import { avalonDirectoryOrgsAtom } from "@t3tools/client-runtime/avalon/avalonRefresh";
import {
  avalonSpaceAmount,
  avalonSpaceValueText,
} from "@t3tools/client-runtime/avalon/avalonSpace";
import {
  AvalonPersonId,
  type AuthSessionState,
  type EnvironmentId,
  type AvalonOrgId,
  type AvalonPartyPage,
  type AvalonShell,
  type AvalonSpaceView,
  STORED_ID,
} from "@t3tools/contracts";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";

import { environmentCatalog } from "../../connection/catalog";
import { connectionAtomRuntime } from "../../connection/runtime";
import { environmentSession } from "../../state/session";
import { avalonClient } from "../avalonClient";
import { avalonPlacesAtom } from "../avalonPlacesAtom";
import { avalonWorkLiveAtom } from "../useAvalonWork";
import type { Kit } from "./kit";

export const SPACE_TEST_ZOYA = AvalonPersonId.make("person-zoya");

const SPACE_TEST_SHELL: AvalonShell = {
  rev: 0,
  sections: ["clients", "deals", "money", "invoices", "docs"].map((id) => ({ id, on: true })),
};

const SPACE_TEST_TARGET = { environmentId: "env", orgId: "org" } as unknown as Kit["target"];

type RegistryInitialValues = NonNullable<
  NonNullable<Parameters<typeof AtomRegistry.make>[0]>["initialValues"]
>;

export function makeSpaceTestRegistry(input: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly personId?: AvalonPersonId;
  readonly openParties?: number;
  readonly connectedHost?: boolean;
  readonly space?: AvalonSpaceView;
  readonly openPage?: string;
  readonly spaces?: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly rev: number;
    readonly mine: boolean;
    readonly dock: boolean;
  }>;
  readonly detail?: AvalonPartyPage;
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
  const scope = { viewer: avalonLiveViewer(target, me), active: true };
  const answer = <A>(atom: Atom.Atom<AsyncResult.AsyncResult<A, unknown>>, value: unknown) =>
    Atom.initialValue(atom, AsyncResult.success(value as A));
  return AtomRegistry.make({
    initialValues: [
      Atom.initialValue(avalonPlacesAtom(target), {
        destinations: ["chats", "tasks", "money", "clients", "files"],
      } as never),
      Atom.initialValue(
        avalonClient.workRead.permissionStateAtom(environmentId),
        "granted" as const,
      ),
      Atom.initialValue(avalonClient.workCreate.permissionAtom(environmentId), true),
      Atom.initialValue(avalonClient.workProjectCreate.permissionAtom(environmentId), true),
      Atom.initialValue(avalonClient.workUpdate.permissionAtom(environmentId), true),
      Atom.initialValue(avalonClient.workNewInvoice.permissionAtom(environmentId), true),
      Atom.initialValue(avalonClient.workNewExpense.permissionAtom(environmentId), true),
      Atom.initialValue(avalonClient.spaceChange.permissionAtom(environmentId), true),
      Atom.initialValue(avalonClient.spaceShape.permissionAtom(environmentId), true),
      answer(avalonWorkLiveAtom(target), {
        seq: 1,
        lists: {},
        changed: {},
        rows: null,
        unnamed: 0,
        unlisted: 0,
        failed: false,
        summary: { parties: { open: input.openParties ?? 0 }, edits: true },
      }),
      Atom.initialValue(avalonAccessMeAtom(connectionAtomRuntime, environmentId), me),
      answer(avalonTeamAccessAtom(connectionAtomRuntime, environmentId, orgId), me),
      answer(avalonClient.people({ environmentId, input: { orgId } }), {
        people: [{ personId, displayName: "Zoya" }],
        joined: [],
        apart: [],
      }),
      answer(avalonClient.workZone({ environmentId, input: { orgId } }), { timeZone: "UTC" }),
      answer(avalonClient.workChoices({ environmentId, input: { orgId } }), {
        clients: [],
        projects: [],
      }),
      answer(avalonClient.leads({ environmentId, input: { orgId } }), { leads: [] }),
      ...(input.connectedHost
        ? [
            Atom.initialValue(avalonDirectoryOrgsAtom(environmentId), [orgId]),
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
            answer(avalonClient.orgs({ environmentId, input: {} }), {
              orgs: [],
              me: [{ orgId, personId }],
            }),
          ]
        : []),
      ...(input.spaces !== undefined
        ? [
            answer(avalonClient.spacesList({ environmentId, input: { orgId } }), {
              spaces: input.spaces,
            }),
          ]
        : space !== undefined
          ? [
              answer(avalonClient.spacesList({ environmentId, input: { orgId } }), {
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
                scopes: [`${STORED_ID.prefix}chat`],
                auth: {
                  policy: "loopback-browser",
                  bootstrapMethods: [],
                  sessionMethods: [],
                  sessionCookieName: "test-session",
                },
              }),
            ),
            answer(
              avalonClient.spaceLive(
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
                    avalonClient.spaceLive(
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
              avalonClient.workClient({ environmentId, input: { orgId, key: detail.party.key } }),
              detail,
            ),
          ]),
      ...(input.extra ?? []),
    ],
  });
}

export function makeTestKit(
  view: AvalonSpaceView,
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
    text: (field, value) => avalonSpaceValueText(view, field, value, { day: (iso) => iso, locale }),
    amount: (amount, currency) => avalonSpaceAmount(amount, currency, locale),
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
