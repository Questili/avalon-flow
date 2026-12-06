import {
  KinConnectionDetail,
  KinConnectionsView,
  KinMyMailbox,
  KinOwnMailbox,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { ORG } from "../../../kin-verify/instance.ts";
import type { SimHandle, SimRule } from "../../types.ts";
import { answer, tap } from "./fixtures.ts";

const decodeList = Schema.decodeUnknownSync(Schema.toCodecJson(KinConnectionsView));
const encodeList = Schema.encodeSync(Schema.toCodecJson(KinConnectionsView));
const decodeDetail = Schema.decodeUnknownSync(Schema.toCodecJson(KinConnectionDetail));
const encodeDetail = Schema.encodeSync(Schema.toCodecJson(KinConnectionDetail));
const decodeMine = Schema.decodeUnknownSync(Schema.toCodecJson(KinMyMailbox));
const encodeMine = Schema.encodeSync(Schema.toCodecJson(KinMyMailbox));
const decodeMailbox = Schema.decodeSync(KinOwnMailbox);

export const companyAddress = "accounts@ambermill.example";
export const openCompanyMail = tap(`Open: ${companyAddress}`);

export function companyMailState(state: "needs_sign_in" | "paused", detail: boolean) {
  return async (sim: SimHandle) => {
    const list = decodeList(await sim.rpc("owner", "kin.connections.list"));
    const mailbox = list.connections.find((entry) => entry.accountLabel === companyAddress);
    if (mailbox === undefined) throw new Error("Run with the Ambermill lifecycle seed");
    const change = (connection: typeof mailbox) =>
      state === "paused"
        ? { ...connection, paused: true }
        : { ...connection, state, lastError: "The mailbox sign-in expired." };
    await sim.setRules([
      answer(
        "kin.connections.list",
        encodeList({
          ...list,
          connections: list.connections.map((entry) =>
            entry.connectionId === mailbox.connectionId ? change(entry) : entry,
          ),
        }),
      ),
      ...(detail
        ? [
            answer(
              "kin.connections.get",
              encodeDetail({
                ...decodeDetail(
                  await sim.rpc("owner", "kin.connections.get", {
                    connectionId: mailbox.connectionId,
                  }),
                ),
                connection: change(mailbox),
              }),
            ),
          ]
        : []),
    ]);
  };
}

export function mailboxFixture(
  state: "active" | "needs_sign_in",
  extra: ReadonlyArray<SimRule> = [],
) {
  return async (sim: SimHandle) => {
    const current = decodeMine(await sim.rpc("owner", "kin.connections.mine"));
    const preset = current.services.find((service) => service.ready)?.service;
    if (preset === undefined) throw new Error("Mailbox fixtures need a configured seed service");
    const mailbox = decodeMailbox({
      connectionId: "conn_settings_personal",
      preset,
      account: "rhea@paper.example",
      state,
    });
    await sim.setRules([
      ...extra,
      answer("kin.connections.mine", encodeMine({ ...current, mailbox, mailboxes: [mailbox] })),
    ]);
  };
}

export const githubCodeFixture = {
  orgId: ORG,
  account: null,
  signIn: {
    code: "DEMO-PAPR",
    url: "http://127.0.0.1:1/settings-proof-sign-in",
    expiresAt: Date.parse("2099-01-01T00:00:00Z"),
  },
  failed: null,
};

export const companySignInStarted = answer("kin.connections.signInStart", {
  signInId: "settings-paper-sign-in",
  authorizationUrl: "http://127.0.0.1:1/settings-proof-sign-in",
  host: "accounts.paper.example",
  expiresAt: Date.parse("2099-01-01T00:00:00Z"),
});

export const beginCompanySignIn = [
  openCompanyMail,
  tap("Sign in again"),
  tap('css=[role=alertdialog] button:text-matches("^Continue to ")'),
];

export function otherServices(count: 1 | 160) {
  return async (sim: SimHandle) => {
    const current = decodeList(await sim.rpc("owner", "kin.connections.list"));
    const at = Date.parse("2026-12-01T09:00:00Z");
    const extra = Array.from({ length: count }, (_, n) => ({
      connectionId: `conn_settings_archive_${n + 1}`,
      preset: null,
      label: `Paper catalogue study edition ${n + 1} with appendix references and editorial notes`,
      kind: "remote",
      url: "https://archive.paper.example/mcp",
      urlHost: "archive.paper.example",
      auth: "none",
      reach: "open",
      state: "active",
      paused: false,
      accountLabel: null,
      protocolVersion: null,
      instructions: null,
      instructionsDigest: null,
      acceptedInstructions: null,
      changedTools: 0,
      readTools: 3,
      createdAt: at,
      updatedAt: at,
      listedAt: at,
      lastOkAt: at,
      lastError: null,
    }));
    await sim.setRules([
      answer(
        "kin.connections.list",
        encodeList(
          decodeList({
            ...current,
            connections: [...current.connections, ...extra],
          }),
        ),
      ),
    ]);
  };
}

export function oneOfferedService(field: "org" | "secretUrl") {
  return async (sim: SimHandle) => {
    const current = decodeList(await sim.rpc("owner", "kin.connections.list"));
    const service = current.services.find((entry) => entry.fields.includes(field));
    if (service === undefined)
      throw new Error(`Lifecycle seed needs an offered service with ${field}`);
    await sim.setRules([
      answer("kin.connections.list", encodeList({ ...current, services: [service] })),
    ]);
  };
}
