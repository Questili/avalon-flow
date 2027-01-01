import type * as NodeSqlite from "node:sqlite";

import { GO_ON, goesOn, goOnSource } from "./avalonReadStop.ts";

/** `a * b * up / (c * down)`, half away from zero; blank past `most`, over nothing, or where one is blank. */
export const PRODUCT_OVER = "avalon_product_over";

/**
 * Its text goes into a worker's source, so it names nothing outside itself and holds no function:
 * the build wraps those in a helper of its own.
 */
const productOver = (
  a: unknown,
  b: unknown,
  c: unknown,
  up: unknown,
  down: unknown,
  most: unknown,
) => {
  if (typeof a !== "bigint" || typeof b !== "bigint" || typeof c !== "bigint" || c === 0n)
    return null;
  const top = 2n * a * b * (up as bigint);
  const under = (c < 0n ? -c : c) * (down as bigint);
  const answer = ((top < 0n ? -top : top) + under) / (2n * under);
  if (answer > (most as bigint)) return null;
  return (a < 0n !== b < 0n) !== c < 0n ? -answer : answer;
};
const WHOLE = { deterministic: true, useBigIntArguments: true };

/** What Spaces' SQL calls, for a connection in this process. */
export const addSqlFunctions = (db: NodeSqlite.DatabaseSync) => {
  db.function(GO_ON, { deterministic: true }, goesOn);
  db.function(PRODUCT_OVER, WHOLE, productOver);
};
/** The same in a worker's source, where a read can be stopped. */
export const sqlFunctionsSource = (db: string) => `
  ${db}.function("${GO_ON}", { deterministic: true }, ${goOnSource});
  ${db}.function("${PRODUCT_OVER}", ${JSON.stringify(WHOLE)}, ${productOver.toString()});`;
