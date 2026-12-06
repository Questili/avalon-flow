import type { PhoneStep } from "../capture/phone.ts";
import type { SimScenario } from "../types.ts";
import { overrides } from "./overrides/chat-shell.ts";
import { messagesMoneyOverride } from "./overrides/messages-money.ts";
import type { PhoneWitness } from "./witness.ts";

export function planPhone(
  scenario: SimScenario,
  scheme: string,
): {
  readonly scenario: SimScenario;
  readonly witness: PhoneWitness;
  readonly steps: ReadonlyArray<PhoneStep>;
  readonly link: string;
  readonly startWithShelfClosed: boolean;
} {
  const override =
    messagesMoneyOverride(scenario) ??
    (scenario.covers.length === 1 ? overrides[scenario.covers[0]!] : undefined);
  if (override && "unavailable" in override) throw new Error(`Cannot run: ${override.unavailable}`);
  const raw = override?.route ?? scenario.open.phone;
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
  const settle = override?.settle ?? scenario.settle;
  const witness =
    override?.witness ??
    (typeof settle === "object" && "text" in settle ? { text: settle.text } : null);
  if (!witness) throw new Error("No scenario-specific on-screen witness");
  const link = prefix + route;
  return {
    scenario: {
      ...scenario,
      ...(override?.setup === undefined ? {} : { setup: override.setup }),
      ...(override?.rules === undefined ? {} : { rules: override.rules }),
      ...(override?.motion === undefined ? {} : { motion: override.motion }),
      settle,
    },
    witness,
    steps: override?.steps ?? scenario.steps ?? [],
    link,
    startWithShelfClosed: override?.startWithShelfClosed === true,
  };
}
