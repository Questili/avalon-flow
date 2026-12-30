import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import type { AvalonExportLink } from "@t3tools/contracts/avalonFinance";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it } from "vite-plus/test";

import { avalonCompanyExportSave } from "./avalonCompanyExport";

const link: AvalonExportLink = {
  url: "/api/avalon/export/t0k3n/avalon-flow-2026-12-14.zip",
  fileName: "avalon-flow-2026-12-14.zip",
  expiresAt: "2026-12-14T21:00:00.000Z",
};

describe("Download everything on the phone", () => {
  it("hands the host's own link and file name on to be saved", async () => {
    const saved: Array<AvalonExportLink> = [];
    const said = await avalonCompanyExportSave({
      ask: async () => AsyncResult.success(link),
      save: async (one) => {
        saved.push(one);
        return null;
      },
    });
    expect([said, saved]).toEqual([null, [link]]);
  });

  it("saves nothing when the host refuses, and says why in its words", async () => {
    const saved: Array<AvalonExportLink> = [];
    const said = await avalonCompanyExportSave({
      ask: async () =>
        AsyncResult.failure(
          Cause.fail(
            new AvalonChatError({ reason: "not_allowed", message: "Only the owner can do that." }),
          ),
        ),
      save: async (one) => {
        saved.push(one);
        return null;
      },
    });
    expect(saved).toEqual([]);
    expect(said).toBe("Only the owner can do that.");
  });

  it("says the download didn't start when the zip can't be fetched or handed on", async () => {
    const said = await avalonCompanyExportSave({
      ask: async () => AsyncResult.success(link),
      save: async () => "Couldn't open that file.",
    });
    expect(said).toBe("Couldn't start the download.");
  });
});
