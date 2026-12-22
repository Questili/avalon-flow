import {
  KIN_ENGINE_SAMPLES,
  KIN_ENGINE_SAMPLE_TODAY,
} from "@t3tools/client-runtime/kin/engine/samples";
import { spaceLook } from "@t3tools/client-runtime/kin/engine/spaceLook";
import { mSource } from "gt-react-native";
import { expect, it } from "vite-plus/test";

import { enginePageItems } from "./enginePage";

it("puts every record of every sample page on the phone once, under keys of its own", () => {
  for (const [name, page] of Object.entries(KIN_ENGINE_SAMPLES)) {
    const look = spaceLook(page, {
      now: Date.parse(`${KIN_ENGINE_SAMPLE_TODAY}T06:00:00Z`),
      zone: "Asia/Kolkata",
      locale: "en",
      m: mSource,
    });
    const items = enginePageItems(
      look,
      { day: (day) => day, undated: "No date" },
      `${KIN_ENGINE_SAMPLE_TODAY}T11:30`,
    );
    const drawn = items.flatMap((item) =>
      item.kind === "row"
        ? [`${item.list.id}/${item.row.id}`]
        : item.kind === "board"
          ? item.list.lanes.flatMap((lane) => lane.rows.map((row) => `${item.list.id}/${row.id}`))
          : [],
    );
    const sent = page.blocks.flatMap((block) =>
      block._tag === "list" ? block.rows.map((row) => `${block.id}/${row.id}`) : [],
    );
    expect(drawn.toSorted(), name).toEqual(sent.toSorted());
    expect(new Set(items.map((item) => item.id)).size, name).toBe(items.length);
  }
});
