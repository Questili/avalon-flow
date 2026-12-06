import * as Schema from "effect/Schema";

import generatedSites from "./client-sites.generated.json" with { type: "json" };
import { contractMethods } from "./contracts.ts";
export { faultMatrix, type FaultRule } from "./matrix.ts";

const ClientSites = Schema.Record(
  Schema.String,
  Schema.Array(
    Schema.Struct({
      surface: Schema.Literals(["web", "mobile", "shared"]),
      file: Schema.String,
      line: Schema.Int,
      component: Schema.optionalKey(Schema.String),
    }),
  ),
);

const clientSites = Schema.decodeUnknownSync(ClientSites)(generatedSites);

export function methods() {
  return contractMethods().map((method) => {
    const callSites = clientSites[method.method] ?? [];
    return {
      ...method,
      surfaces: [...new Set(callSites.map(({ surface }) => surface))],
      callSites,
    };
  });
}
