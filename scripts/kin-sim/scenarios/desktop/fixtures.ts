// @effect-diagnostics nodeBuiltinImport:off -- disposable loopback HTTP boundaries for desktop fixtures.
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import type { KinPeopleListDevicesResult } from "@t3tools/contracts";
import { deviceInvite, personIdOf } from "../../../kin-verify/actors.ts";
import { ORG } from "../../../kin-verify/instance.ts";
import type { DesktopSession } from "../../capture/desktop-runtime.ts";
import type { Host } from "../../capture/host.ts";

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

const person = "zoya";
export const deviceLink = async (host: Host, origin = host.sim.web) =>
  `${origin}/kin/invite#${await deviceInvite(host.instance, person)}`;

export const invitePost = "/api/kin/invites/accept";

function watchRedeem({ page }: DesktopSession) {
  const response = page.waitForResponse(
    (reply) => new URL(reply.url()).pathname === invitePost && reply.request().method() === "POST",
  );
  void response.catch(() => undefined);
  return response;
}

async function requireStatus(response: ReturnType<typeof watchRedeem>, expected: number) {
  const actual = (await response).status();
  if (actual !== expected)
    throw new Error(`Expected invite redemption HTTP ${expected}; got ${actual}`);
}

export const listDevices = async (host: Host) => {
  const personId = personIdOf(host.instance, person);
  const result = await host.sim.rpc(person, "kin.people.listDevices", { orgId: ORG, personId });
  return (result as KinPeopleListDevicesResult).devices.map(({ sessionId }) => sessionId);
};

export async function revokeDevice(host: Host, sessionId: string) {
  const personId = personIdOf(host.instance, person);
  const result = await host.sim.rpc(person, "kin.people.revokeDevice", {
    orgId: ORG,
    personId,
    sessionId,
  });
  if (!(result as { readonly revoked: boolean }).revoked)
    throw new Error("The simulator did not revoke the fixture device");
}

export async function disposableDevices(host: Host) {
  const before = new Set(await listDevices(host));
  const added = async () => (await listDevices(host)).filter((id) => !before.has(id));
  return {
    added,
    close: async () => {
      for (const id of await added()) await revokeDevice(host, id);
    },
  };
}

export async function joinTeam(session: DesktopSession, host: Host, origin = host.sim.web) {
  const response = watchRedeem(session);
  await paste(session, await deviceLink(host, origin));
  await requireStatus(response, 200);
  const url = await teamPage(session, origin);
  return [`Invite accepted by simulator; authenticated renderer at ${url.pathname}`];
}

export async function teamPage({ page }: DesktopSession, origin: string) {
  await page.waitForURL(
    (url) =>
      url.origin === origin &&
      url.pathname.startsWith("/kin/") &&
      !url.pathname.startsWith("/kin/invite"),
  );
  return new URL(page.url());
}

export async function fixtureInviteReply(status: number) {
  const fixture = await listener((req, res) => {
    if (req.method === "POST" && req.url === invitePost) {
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
  return fixture;
}

export async function faultInvite(session: DesktopSession, origin: string, status: number) {
  await paste(session, `${origin}/kin/invite#invented-invite`);
  const response = watchRedeem(session);
  await session.page.getByRole("button", { name: "Send fixture invite response" }).click();
  await requireStatus(response, status);
  return [`Observed loopback HTTP ${status} on the redeem endpoint`];
}
