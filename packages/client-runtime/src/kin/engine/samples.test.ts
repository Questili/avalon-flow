import { KinEnginePageView } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { KIN_ENGINE_SAMPLES } from "./samples.testkit.ts";

const decode = Schema.decodeSync(KinEnginePageView);

describe("the made-up pages", () => {
  it.each(Object.entries(KIN_ENGINE_SAMPLES))("%s is a page a host could send", (_name, page) => {
    expect(decode(page)).toEqual(page);
  });
});
