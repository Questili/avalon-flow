import {
  KIN_ENGINE_SAMPLES,
  KIN_ENGINE_SAMPLE_TODAY,
} from "@t3tools/client-runtime/kin/engine/samples";
import { spaceLook } from "@t3tools/client-runtime/kin/engine/spaceLook";
import { mSource } from "gt-react-native";
import { expect, it } from "vite-plus/test";

import { engineCharts, enginePageItems } from "./enginePage";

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

it("shows one of the lists that share a place, with every one of them a tap away", () => {
  const [page] = Object.values(KIN_ENGINE_SAMPLES).filter(
    (one) => one.about === undefined && one.blocks.some((block) => block._tag === "list"),
  );
  const mine = page!.blocks.find((block) => block._tag === "list")!;
  if (mine._tag !== "list") throw new Error("no list");
  const team = { ...mine, id: "home.team", label: "Team", insteadOf: mine.id };
  const look = spaceLook(
    { ...page!, blocks: [...page!.blocks, team] },
    { now: Date.parse(`${KIN_ENGINE_SAMPLE_TODAY}T06:00:00Z`), locale: "en", m: mSource },
  );
  const lists = (picked?: Record<string, string>) =>
    enginePageItems(
      look,
      { day: (day) => day, undated: "No date" },
      `${KIN_ENGINE_SAMPLE_TODAY}T11:30`,
      picked === undefined ? {} : { picked },
    ).flatMap((item) =>
      item.kind === "head" ? [[item.list.id, item.tabs?.lists.map((one) => one.id)]] : [],
    );
  const both = [mine.id, team.id];
  expect(lists()).toContainEqual([mine.id, both]);
  expect(lists().flat()).not.toContain(team.id);
  expect(lists({ [mine.id]: team.id })).toContainEqual([team.id, both]);
});

it("names the source Space on cross-Space bar charts", () => {
  const bars = KIN_ENGINE_SAMPLES.invoiceList.blocks.find((block) => block._tag === "bars");
  if (bars?._tag !== "bars") throw new Error("no bars");
  const charts = engineCharts(
    { ...bars, series: bars.series.map((one) => ({ ...one, from: "Invoices" })) },
    (key) => key,
  );
  expect(charts[0]?.title).toContain("Invoices:");
  expect(charts[0]?.series[0]?.name).toContain("Invoices:");
});
