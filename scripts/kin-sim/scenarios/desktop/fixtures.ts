// @effect-diagnostics nodeBuiltinImport:off -- disposable loopback HTTP boundaries for desktop fixtures.
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import type { KinPeopleListDevicesResult } from "@t3tools/contracts";

import { deviceInvite, personIdOf } from "../../../kin-verify/actors.ts";
import { ORG } from "../../../kin-verify/instance.ts";
import type { DesktopSession } from "../../capture/desktop-runtime.ts";
import { personFor, type Host } from "../../capture/host.ts";
import type { Role } from "../../types.ts";

export async function listener(handler: NodeHttp.RequestListener) {
  const server = NodeHttp.createServer(handler);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as NodeNet.AddressInfo;
  let stopped = false;
  return {
    origin: `http://127.0.0.1:${port}`,
    port,
    close: () =>
      new Promise<void>((resolve, reject) => {
        if (stopped) return resolve();
        stopped = true;
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
}

export const paste = async ({ page }: DesktopSession, link: string) => {
  await page.getByLabel("Join link", { exact: true }).fill(link);
  await page.getByRole("button", { name: "Join", exact: true }).click();
};

export const waitForJoin = ({ page }: DesktopSession) =>
  page.getByRole("heading", { name: "Paste your join link" }).waitFor();

export const deviceLink = async (host: Host, role: Role) =>
  role === "owner"
    ? (await host.signIn("owner")).pairingUrl()
    : `${host.sim.web}/kin/invite#${await deviceInvite(host.instance, personFor(role))}`;

export const invitePost = "/api/kin/invites/accept";

function watchRedeem({ page }: DesktopSession, route = invitePost) {
  const response = page.waitForResponse(
    (reply) => new URL(reply.url()).pathname === route && reply.request().method() === "POST",
    { timeout: 20_000 },
  );
  void response.catch(() => undefined);
  return response;
}

async function requireStatus(response: ReturnType<typeof watchRedeem>, expected: number) {
  const actual = (await response).status();
  if (actual !== expected)
    throw new Error(`Expected invite redemption HTTP ${expected}; got ${actual}`);
}

export const listDevices = async (host: Host, person = "zoya") => {
  const personId = personIdOf(host.instance, person);
  const result = await host.sim.rpc(person, "kin.people.listDevices", { orgId: ORG, personId });
  return (result as KinPeopleListDevicesResult).devices.map(({ sessionId }) => sessionId);
};

export async function revokeDevice(host: Host, sessionId: string, person = "zoya") {
  const personId = personIdOf(host.instance, person);
  const result = await host.sim.rpc(person, "kin.people.revokeDevice", {
    orgId: ORG,
    personId,
    sessionId,
  });
  if (!(result as { readonly revoked: boolean }).revoked)
    throw new Error("The simulator did not revoke the fixture device");
}

export async function disposableDevices(host: Host, role: Role = "teammate") {
  const person = personFor(role);
  const before = new Set(await listDevices(host, person));
  const added = async () => (await listDevices(host, person)).filter((id) => !before.has(id));
  return {
    added,
    close: async () => {
      for (const id of await added()) await revokeDevice(host, id, person);
    },
  };
}

export async function joinTeam(
  session: DesktopSession,
  host: Host,
  role: Role = "teammate",
  useLink = paste,
) {
  await waitForJoin(session);
  const response = watchRedeem(
    session,
    role === "owner" ? "/api/auth/browser-session" : invitePost,
  );
  await useLink(session, await deviceLink(host, role));
  await requireStatus(response, role === "owner" ? 200 : 204);
  const url = await teamPage(session, host.sim.web);
  await session.page.locator("#root > :not(#boot-shell)").first().waitFor({ state: "attached" });
  if (await session.page.locator("#boot-error").isVisible())
    throw new Error("Team renderer did not boot");
  await session.page.getByText("Chief of staff", { exact: true }).first().waitFor();
  return [`Invite accepted by simulator as ${role}; authenticated renderer at ${url.pathname}`];
}

export function deliverDesktopLink({ app }: DesktopSession, link: string) {
  const url = new URL("kin-dev://kin/join");
  url.searchParams.set("link", link);
  return app.evaluate(({ app }, value) => {
    app.emit("second-instance", {}, ["electron", value], process.cwd(), {});
  }, url.href);
}

export async function teamPage({ page }: DesktopSession, origin: string) {
  await page.waitForURL(
    (url) =>
      url.origin === origin &&
      (url.pathname === "/kin" || url.pathname.startsWith("/kin/")) &&
      !url.pathname.startsWith("/kin/invite"),
  );
  return new URL(page.url());
}

export async function fixtureInviteReply(status: number) {
  let observedStatus: number | undefined;
  const fixture = await listener((req, res) => {
    if (req.method === "POST" && req.url === invitePost) {
      res.once("finish", () => {
        observedStatus = res.statusCode;
      });
      res
        .writeHead(status, { "Content-Type": "application/json" })
        .end(JSON.stringify({ message: "Fixture reply" }));
    } else if (req.url === "/kin/invite") {
      // Exercise the shell's HTTP listener without manufacturing the target UI or a real invite.
      res.writeHead(200, { "Content-Type": "text/html" }).end(`<!doctype html>
        <button onclick="fetch('${invitePost}',{method:'POST'})">Send fixture invite response</button>`);
    } else {
      res.writeHead(404).end();
    }
  });
  return {
    ...fixture,
    receipt: () => {
      if (observedStatus !== status)
        throw new Error(`Fixture redeem endpoint did not send HTTP ${status}`);
      return [`Loopback redeem endpoint sent HTTP ${observedStatus}`];
    },
  };
}

export async function faultInvite(session: DesktopSession, origin: string) {
  await paste(session, `${origin}/kin/invite#invented-invite`);
  await session.page.getByRole("button", { name: "Send fixture invite response" }).click();
}
