import { STORED_ID } from "./avalonStoredIds.ts";
import { expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import {
  AuthDiagnosticsReadScope,
  AuthEnvironmentScope,
  AuthGrantScope,
  AuthAvalonChatScope,
  AuthAvalonTasksScope,
  AuthStandardClientScopes,
  sessionGrantsScope,
  sessionIsChatOnly,
} from "./auth.ts";
import { clientRpcRequiredScopes } from "./clientRpcPermissions.ts";
import { AvalonCacheDailyInput } from "./avalonHostCare.ts";
import { AvalonBankSenderRpcs } from "./avalonBankSenders.ts";
import {
  AVALON_RPC_AGGREGATES,
  AVALON_RPC_SCOPES,
  avalonAccessAllows,
  avalonHandoverAccess,
  avalonRpcAccess,
} from "./avalonRpcs.ts";

it("calls a session chat-only when it reaches Avalon chats and none of the coding app", () => {
  const granted = (permissions: ReadonlyArray<AuthEnvironmentScope>) => ({
    authenticated: true,
    permissions,
    auth: { serverUpdateScope: "environment:maintain" },
  });
  expect(sessionIsChatOnly(granted([`${STORED_ID.prefix}chat`]))).toBe(true);
  expect(sessionIsChatOnly(granted([`${STORED_ID.prefix}chat`, "orchestration:read"]))).toBe(false);
  // An owner's standard session reaches chat through its other grants, never as chat-only.
  expect(sessionIsChatOnly(granted([...AuthStandardClientScopes]))).toBe(false);
  expect(sessionGrantsScope(granted(AuthStandardClientScopes), AuthAvalonChatScope)).toBe(true);
  for (const missing of AuthStandardClientScopes)
    expect(
      sessionGrantsScope(
        granted(AuthStandardClientScopes.filter((scope) => scope !== missing)),
        AuthAvalonChatScope,
      ),
    ).toBe(false);
  expect(
    sessionGrantsScope({ ...granted([]), scopes: AuthStandardClientScopes }, AuthAvalonChatScope),
  ).toBe(false);
  expect(sessionIsChatOnly(granted([]))).toBe(false);
  expect(sessionIsChatOnly({ ...granted([`${STORED_ID.prefix}chat`]), authenticated: false })).toBe(
    false,
  );
});

const isEnvironmentScope = Schema.is(AuthEnvironmentScope);
const isGrantScope = Schema.is(AuthGrantScope);

it("decodes a coding-agent key's scope without allowing a pairing grant to mint it", () => {
  expect(isEnvironmentScope(AuthAvalonTasksScope)).toBe(true);
  expect(isGrantScope(AuthAvalonTasksScope)).toBe(false);
  expect(isGrantScope(AuthAvalonChatScope)).toBe(true);
});

it.each(AvalonBankSenderRpcs)(
  "guards $._tag for owners and co-owners with the Avalon chat grant",
  ({ _tag }) => {
    expect(clientRpcRequiredScopes(_tag, undefined)).toEqual([AuthAvalonChatScope]);
    expect(avalonRpcAccess(_tag)).toBe("owner_level");
  },
);

it("requires the person scope for avalon.work.looked even in the avalon-work aggregate", () => {
  const method = "avalon.work.looked";
  expect(avalonRpcAccess(method)).toBe("person");
  expect(AVALON_RPC_AGGREGATES[method]).toBe("avalon-work");
  const scope = AVALON_RPC_SCOPES[method];
  expect(scope).toBe(AuthAvalonChatScope);
  expect(sessionGrantsScope({ authenticated: true, scopes: [AuthAvalonTasksScope] }, scope)).toBe(
    false,
  );
});

const billSenderRpcs = ["list", "approve", "decline", "remove", "add", "readSince"] as const;
it.each(billSenderRpcs)("guards billing sender %s for owners and co-owners", (method) => {
  const tag = `avalon.billSenders.${method}`;
  expect(clientRpcRequiredScopes(tag, undefined)).toEqual([AuthAvalonChatScope]);
  expect(avalonRpcAccess(tag as Parameters<typeof avalonRpcAccess>[0])).toBe("owner_level");
});

it("requires the Usage grant and the owner level for daily cache figures, with a real local date", () => {
  const tag = "avalon.host.cacheDaily";
  expect(clientRpcRequiredScopes(tag, {})).toEqual([AuthDiagnosticsReadScope]);
  expect(avalonRpcAccess(tag)).toBe("owner_level");
  const accepts = Schema.is(AvalonCacheDailyInput);
  expect(accepts({})).toBe(true);
  expect(accepts({ localDate: "2028-02-29" })).toBe(true);
  for (const localDate of ["2026-02-29", "2026-02-30", "2026-13-01", "2026-11-28T00:00:00Z", null])
    expect(accepts({ localDate })).toBe(false);
});

it.each(["avalon.work.recordPayment", "avalon.work.voidPayment"] as const)(
  "%s takes the books: seeing Money alone records nothing",
  (tag) => {
    const access = avalonRpcAccess(tag);
    expect(access).toBe("handover:books");
    if (access === undefined) throw new Error("Missing access entry");
    expect(avalonAccessAllows("co_owner", access)).toBe(true);
    expect(avalonAccessAllows("member", access)).toBe(false);
    expect(avalonAccessAllows("member", access, [{ thing: "money" }])).toBe(false);
    expect(avalonAccessAllows("member", access, [{ thing: "books" }])).toBe(true);
  },
);

it.each([
  ["avalon.memory.readRules", "handover:agents"],
  ["avalon.memory.saveRules", "handover:agents"],
  ["avalon.host.statusList", "handover:company"],
] as const)(
  "requires the chat scope and an owner, or the handover's holder, for %s",
  (tag, expected) => {
    expect(clientRpcRequiredScopes(tag, {})).toEqual([AuthAvalonChatScope]);
    const access = avalonRpcAccess(tag);
    expect(access).toBe(expected);
    if (access === undefined) throw new Error("Missing owner-level access entry");
    expect(avalonAccessAllows("owner", access)).toBe(true);
    expect(avalonAccessAllows("co_owner", access)).toBe(true);
    expect(avalonAccessAllows("member", access)).toBe(false);
    expect(avalonAccessAllows(null, access)).toBe(false);
    // Only the handover the RPC names opens it.
    expect(avalonAccessAllows("member", access, [{ thing: "agents" }])).toBe(
      expected === "handover:agents",
    );
    expect(avalonAccessAllows("member", access, [{ thing: "company" }])).toBe(
      expected === "handover:company",
    );
    expect(
      sessionGrantsScope(
        { authenticated: true, scopes: [AuthAvalonTasksScope] },
        AuthAvalonChatScope,
      ),
    ).toBe(false);
  },
);

it.each([
  "avalon.files.emptyTrash",
  "avalon.files.setAudience",
  "avalon.files.label",
  "avalon.files.check",
])("requires the chat scope and the files handover for %s, never a tasks key", (tag) => {
  expect(clientRpcRequiredScopes(tag, {})).toEqual([AuthAvalonChatScope]);
  const access = avalonRpcAccess(tag);
  expect(access).toBe(avalonHandoverAccess("files"));
  if (access === undefined) throw new Error("Missing Files access entry");
  expect(avalonAccessAllows("owner", access)).toBe(true);
  expect(avalonAccessAllows("co_owner", access)).toBe(true);
  expect(avalonAccessAllows("member", access, [{ thing: "files" }])).toBe(true);
  expect(avalonAccessAllows("member", access)).toBe(false);
  expect(avalonAccessAllows(null, access)).toBe(false);
  expect(AVALON_RPC_AGGREGATES[tag as keyof typeof AVALON_RPC_AGGREGATES]).toBe("avalon-files");
});
