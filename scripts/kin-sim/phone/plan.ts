import type { SimHandle, SimScenario } from "../types.ts";
import { overrides } from "./overrides/chat-shell.ts";
import { shellBOverrides } from "./overrides/shell-b.ts";
import type { PhoneWitness } from "./witness.ts";

export function planPhone(
  scenario: SimScenario,
  scheme: string,
): {
  readonly scenario: SimScenario;
  readonly witness: PhoneWitness;
  readonly link: string;
  readonly startWithShelfClosed: boolean;
  readonly resolveLink?: (sim: SimHandle) => Promise<string>;
} {
  const override =
    scenario.covers.length === 1
      ? (shellBOverrides[scenario.covers[0]!] ?? overrides[scenario.covers[0]!])
      : undefined;
  if (override && "unavailable" in override) throw new Error(`Cannot run: ${override.unavailable}`);
  const link = phoneLink(scheme, override?.route ?? scenario.open.phone);
  const settle = override?.settle ?? scenario.settle;
  const witness =
    override?.witness ??
    (typeof settle === "object" && "text" in settle ? { text: settle.text } : null);
  if (!witness) throw new Error("No scenario-specific on-screen witness");
  return {
    scenario: {
      ...scenario,
      ...(override?.setup === undefined ? {} : { setup: override.setup }),
      ...(override?.steps === undefined ? {} : { steps: override.steps }),
      ...(override?.rules === undefined ? {} : { rules: override.rules }),
      ...(override?.motion === undefined ? {} : { motion: override.motion }),
      settle,
    },
    witness,
    link,
    ...(override?.resolveRoute === undefined
      ? {}
      : {
          resolveLink: async (sim: SimHandle) =>
            phoneLink(scheme, await override.resolveRoute!(sim)),
        }),
    startWithShelfClosed: override?.startWithShelfClosed === true,
  };
}

function phoneLink(scheme: string, raw: string | undefined) {
  const prefix = `${scheme}://`;
  const route = raw?.startsWith(prefix) ? raw.slice(prefix.length) : raw;
  if (!route) throw new Error("No phone route");
  if (
    !/^(?:kin(?:[/?]|$)|settings[/?]|connections\/new(?:[/?]|$))/.test(route) ||
    /\s|·|→|:\/\//.test(route) ||
    /^(?:kin\/join|connections\/new)\?/.test(route)
  ) {
    throw new Error(
      "No executable native deep link or approved route override; scenario provides prose instructions",
    );
  }
  return prefix + route;
}
