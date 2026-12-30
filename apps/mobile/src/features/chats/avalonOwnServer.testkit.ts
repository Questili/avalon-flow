import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";

/** Our own server, on its own origin, as the phone reaches every environment. */
export const OWN = "https://remote-env.ambermill-invented.ts.net";

type Refusal = "refused" | "unreachable";
const refusal = (why: Refusal) =>
  Cause.fail(
    new AvalonChatError({
      reason: why === "refused" ? "not_allowed" : "unavailable",
      message: why,
    }),
  );

/**
 * What `avalon.media.issueUrl` signs in a phone test: by outside address (or `host:<name>`), else
 * every public address loads now from a numbered own-server path.
 */
export const ownServer = {
  signed: new Map<string, { readonly url: string; readonly load: "auto" | "tap" } | Refusal>(),
  asked: [] as Array<Record<string, unknown>>,
  /** Answers the query runner keeps, failures too, until it is told to refresh. */
  kept: new Map<string, ReturnType<typeof sign>>(),
};

/** As our server answers: an address that waits for a tap is signed only for a tapped ask. */
function sign(
  input: Record<string, unknown>,
): { readonly url?: string; readonly load: "auto" | "tap" } | Refusal {
  ownServer.asked.push(input);
  const key = String(
    input._tag === "favicon" && input.host
      ? `host:${String(input.host)}`
      : (input.url ?? input.address ?? ""),
  );
  const found = ownServer.signed.get(key);
  if (typeof found === "string") return found;
  if (found?.load === "tap" && input.tapped !== true) return { load: "tap" as const };
  return (
    found ?? {
      url: `/api/avalon/outside-media/t${ownServer.asked.length}/media`,
      load: "auto" as const,
    }
  );
}

/** Stands in for `features/chats/state/avalonClient`. */
export function avalonClientModule() {
  const atoms = new Map<string, Atom.Atom<unknown>>();
  return {
    avalonClient: {
      outsideMediaUrl: (target: { readonly input: Record<string, unknown> }) => {
        const key = JSON.stringify(target.input);
        const atom =
          atoms.get(key) ??
          Atom.make(() => {
            const signed = sign(target.input);
            return typeof signed === "string"
              ? AsyncResult.failure(refusal(signed))
              : AsyncResult.success({ ...signed, address: "", expiresAt: "" });
          });
        atoms.set(key, atom);
        return atom;
      },
    },
  };
}

/** Stands in for `state/session`, `state/workspace` and `state/use-atom-query-runner`. */
export const sessionModule = () => ({
  usePreparedConnection: () => Option.some({ httpBaseUrl: `${OWN}/` }),
});
export const workspaceModule = () => ({
  useWorkspaceEnvironments: () => [{ environmentId: "env-phone", connectionState: "connected" }],
});
export const queryRunnerModule = () => ({
  useAtomQueryRunner:
    (_family: unknown, options?: { readonly refresh?: boolean }) =>
    async (target: { readonly input: Record<string, unknown> }) => {
      const key = JSON.stringify(target.input);
      const kept = options?.refresh === true ? undefined : ownServer.kept.get(key);
      const signed = kept ?? sign(target.input);
      ownServer.kept.set(key, signed);
      return typeof signed === "string"
        ? { _tag: "Failure", cause: refusal(signed) }
        : { _tag: "Success", value: signed };
    },
});
