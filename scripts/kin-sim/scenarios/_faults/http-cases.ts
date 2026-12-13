// oxlint-disable effecttsgo/global-fetch -- health receipt against the isolated loopback host.
import { KIN_INVITE_BROWSER_ACCEPT_ROUTE } from "@t3tools/contracts";
import { deviceInvite } from "../../../kin-verify/actors.ts";
import { instanceOf, mintPairing } from "../../../kin-verify/instance.ts";
import { setHttpFaults } from "../../faults/web-network.ts";
import type { SimHandle, SimScenario } from "../../types.ts";
import { madeUpFile, postAttachments } from "../chat-messages/attachment-fixtures.ts";
import { httpWitness } from "./browser-witness.ts";

async function instance(sim: SimHandle) {
  const state = await sim.state();
  if (!state.instance) throw new Error("The fault needs a named isolated host");
  return instanceOf(state.instance);
}

const image = "Vellum layout reference.png";
const upload = "/api/attachments/upload/*";
const pairing = "/api/auth/browser-session";
const escaped = (path: string) => new RegExp(`^${RegExp.escape(path)}$`);
const base = { covers: [], as: "owner", settle: "idle" } as const;

export const uploadCut = {
  ...base,
  id: "faults.upload-interrupted",
  title: "File upload stops after the first 64 bytes",
  open: { web: "chat:chief" },
  setup: async (sim) => {
    await setHttpFaults(sim, [
      {
        id: "cut-first-upload",
        match: { method: "POST", path: upload },
        action: { truncateRequestAfterBytes: 64 },
        times: 1,
      },
    ]);
  },
  webProof: {
    ...httpWitness("POST", /^\/api\/attachments\/upload\//, 502),
    file: madeUpFile,
    steps: [{ do: "tap", target: "Attach files", value: image }],
    witness: [{ target: "contains:did not upload. Retry it or remove it." }],
  },
} satisfies SimScenario;

export const downloadGone = {
  ...base,
  id: "faults.download-gone",
  title: "A signed chat image URL returns HTTP 404",
  open: { web: "chat:finance" },
  setup: async (sim) => {
    await postAttachments(sim, [image], "The vellum layout proof is attached.");
    await setHttpFaults(sim, [
      {
        id: "asset-not-found",
        match: { method: "GET", path: `/api/assets/*/${encodeURIComponent(image)}` },
        action: { status: 404, body: "Not Found" },
      },
    ]);
  },
  webProof: {
    ...httpWitness("GET", /\/api\/assets\/.*\/Vellum%20layout%20reference\.png$/, 404),
    steps: [{ do: "wait", target: `broken-image:${image}` }],
    witness: [{ target: `role:button:Preview ${image}`, scroll: true }],
  },
} satisfies SimScenario;

export const expiredInvite = {
  ...base,
  id: "faults.invite-expired-over-http",
  title: "The browser join response says the invite has expired",
  open: { web: "/kin/invite" },
  setup: async (sim) => {
    const secret = await deviceInvite(await instance(sim), "zoya");
    await setHttpFaults(sim, [
      {
        id: "invite-expired",
        match: { method: "POST", path: KIN_INVITE_BROWSER_ACCEPT_ROUTE },
        action: { status: 400, delayMs: 800 },
      },
    ]);
    return { webRoute: `/kin/invite#${secret}` };
  },
  webProof: {
    ...httpWitness("POST", escaped(KIN_INVITE_BROWSER_ACCEPT_ROUTE), 400),
    public: true,
    witness: [{ target: "role:heading:This invite link no longer works" }],
  },
} satisfies SimScenario;

export const signInRefused = {
  ...base,
  id: "faults.sign-in-http-refused",
  title: "Browser sign-in gets the host's invalid-credential response",
  open: { web: "/pair" },
  setup: async (sim) => {
    const { token } = mintPairing(await instance(sim), "Ambermill test browser");
    const refused = await fetch(new URL(pairing, sim.web), {
      method: "POST",
      headers: { Origin: sim.web, "content-type": "application/json" },
      body: JSON.stringify({ credential: "ambermill-invalid-fixture" }),
      signal: AbortSignal.timeout(7000),
    });
    if (refused.status !== 401)
      throw new Error(`Real invalid-credential control returned ${refused.status}, not 401`);
    const body: unknown = await refused.json();
    await setHttpFaults(sim, [
      {
        id: "pair-invalid-credential",
        match: { method: "POST", path: pairing },
        action: {
          status: 401,
          body,
          contentType: "application/json",
        },
      },
    ]);
    return { webRoute: `/pair#token=${encodeURIComponent(token)}` };
  },
  webProof: {
    ...httpWitness("POST", escaped(pairing), 401),
    public: true,
    witness: [{ target: "text:Invalid pairing token. Check the token and try again." }],
  },
} satisfies SimScenario;
