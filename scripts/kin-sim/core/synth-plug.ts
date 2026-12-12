// oxlint-disable effecttsgo/node-builtin-import -- optional simulator-only generator.
import * as NodeFS from "node:fs";

type Generate = (
  method: string,
  payload: unknown,
  profile: string,
  options?: { readonly errorIndex?: number },
) => unknown;
type SynthModule = { readonly synth?: Generate; readonly synthItems?: Generate };

const modulePath = new URL("../synth/index.ts", import.meta.url);

export type SynthPlug = (
  method: string,
  payload: unknown,
  profile: string,
  stream: boolean,
  errorIndex?: number,
) => Promise<unknown>;

export const makeSynthPlug =
  (source: URL = modulePath): SynthPlug =>
  async (method, payload, profile, stream, errorIndex) => {
    if (!NodeFS.existsSync(source)) throw new Error("no synth module");
    const mod = (await import(source.href)) as SynthModule;
    const synth = stream && typeof mod.synthItems === "function" ? mod.synthItems : mod.synth;
    if (typeof synth !== "function") throw new Error("synth module does not export synth");
    return synth(method, payload, profile, errorIndex === undefined ? {} : { errorIndex });
  };
