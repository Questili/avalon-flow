import { contractMethods } from "./contracts.ts";
import type { SimRule } from "./types.local.ts";

type DropFault = Omit<SimRule, "action"> & {
  readonly action: { readonly kind: "drop"; readonly afterItems: number };
};

export type FaultRule = SimRule | DropFault;

export function methods() {
  return contractMethods();
}

export function faultMatrix() {
  return Object.fromEntries(
    methods().map(({ method, stream, errors }) => {
      const fault = (id: string, action: SimRule["action"]): SimRule => ({
        id: `fault.${method}.${id}`,
        match: { method },
        action,
      });
      const drop: DropFault = {
        id: `fault.${method}.drop`,
        match: { method },
        action: { kind: "drop", afterItems: 1 },
      };
      return [
        method,
        [
          ...errors.map(({ tag, example }) => fault(tag, { kind: "fail", error: example })),
          fault("delay", { kind: "delay", ms: 3_000 }),
          fault("hang", { kind: "hang" }),
          fault("defect", { kind: "defect", message: `Simulated defect in ${method}.` }),
          ...(stream
            ? [
                fault("pace", { kind: "pace", itemMs: 1_000 }),
                fault("cut", { kind: "cut", afterItems: 1 }),
                drop,
              ]
            : []),
        ],
      ] as const;
    }),
  );
}
