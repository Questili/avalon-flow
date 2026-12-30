import { AvalonEnginePageView } from "@t3tools/contracts/avalonEngine";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { AVALON_ENGINE_SAMPLES } from "./samples.testkit.ts";

const decode = Schema.decodeSync(AvalonEnginePageView);

describe("the made-up pages", () => {
  it.each(Object.entries(AVALON_ENGINE_SAMPLES))(
    "%s is a page a host could send",
    (_name, page) => {
      expect(decode(page)).toEqual(page);
    },
  );
});
