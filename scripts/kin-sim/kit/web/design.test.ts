import { parseLadderArgs } from "./design-ladder.ts";
import { describe, expect, it } from "vite-plus/test";
import { calibrationFor, reviewerFindings } from "./design-policy.ts";
import type { Box } from "../../types.ts";
import { compareDesign, screenDesign, textSizeLadder, type DesignFrame } from "./design.ts";

const frame = (patch: Partial<DesignFrame> = {}): DesignFrame => ({
  version: 1,
  surface: "web",
  theme: "light",
  fontScale: 1,
  width: 390,
  height: 844,
  scales: [],
  tokens: {},
  text: [],
  controls: [],
  colour: [],
  regions: [],
  ...patch,
});
const box: Box = [20, 20, 100, 32];
const element = { key: "one", name: "One", box };
const text = { ...element, evidence: "browser-layout" as const, full: "One" };

describe.each(["web", "phone"] as const)("%s finding names and unknowns", (surface) => {
  it("reports only values outside a supplied reference and sizes density with evidence", () => {
    const candidate = screenDesign(
      frame({
        surface,
        tokens: { radius: [8, 12, "pill"] },
        scales: [
          { ...element, scale: "radius", value: 8.25 },
          { ...element, scale: "radius", value: 11 },
          { ...element, scale: "elevation", value: "custom dark shadow" },
        ],
        controls: [{ ...element, enabled: true, evidence: "accessibility-frame" }],
      }),
    );
    expect(candidate.findings.map((f) => f.kind)).toEqual(["off-scale-radius"]);
    expect(candidate.usage.map((sample) => sample.scale)).toContain("elevation");
    expect(candidate.density).toMatchObject({
      grade: "measured-fact",
      sources: { "accessibility-frame": 1 },
      per100kSquareUnits: 0.3,
    });
  });

  it("does not compare the same phrase on unrelated lists or full names which are equal", () => {
    const first = {
      ...text,
      clip: "ellipsised" as const,
      full: "Consultation • Sales",
      visible: "Consultati…",
      row: "a",
      siblings: "l",
    };
    const second = { ...first, row: "b", full: "Consultation • Support" };
    const run = (items: DesignFrame["text"]) =>
      screenDesign(frame({ surface, text: items })).findings;
    expect(run([first, second]).map((f) => f.kind)).toEqual(["truncation-collision"]);
    expect(run([first, { ...second, siblings: "r" }])).toEqual([]);
    expect(run([first, { ...second, full: first.full }])).toEqual([]);
    expect(run([first, { ...second, visible: "Consultatio…" }])).toEqual([]);
  });

  it("separates reading, semantic and disabled-explanation behavior", () => {
    const result = screenDesign(
      frame({
        surface,
        text: [
          { ...text, disabledExplanation: true, contrast: { ratio: 2.5, minimum: 4.5 } },
          { ...text, key: "ordinary", contrast: { ratio: 2.5, minimum: 4.5 } },
          { ...text, key: "long", prose: true, lines: ["A long line ".repeat(8), "only."] },
        ],
        colour: [
          { ...element, family: "danger", ink: "#cb0000", intent: "neutral" },
          { ...element, family: "danger", ink: "#cb0000", intent: "danger" },
          { ...element, family: "accent", ink: "#0000aa", intent: "selected" },
          { ...element, family: "accent", ink: "#0000aa", intent: "unknown" },
        ],
      }),
    );
    expect(result.findings.map((f) => f.kind)).toEqual([
      "semantic-colour",
      "disabled-explanation-legibility",
      "body-line-length",
      "body-widow",
    ]);
  });

  it("does not conflate a scrollable row under the keyboard with a docked or focused control", () => {
    const focused = {
      ...element,
      box: [60, 690, 70, 40] as Box,
      enabled: true,
      evidence: "fabric-props" as const,
    };
    const pose = frame({ surface, keyboard: [0, 710, 390, 134], safe: [0, 40, 390, 770] });
    expect(screenDesign({ ...pose, controls: [focused] }).findings).toEqual([]);
    expect(
      screenDesign({
        ...pose,
        controls: [
          { ...focused, focused: true },
          { ...focused, key: "dock", box: [10, 815, 50, 30], docked: true },
        ],
      }).findings.map((f) => f.kind),
    ).toEqual(["keyboard-obscured-control", "safe-area-intersection", "keyboard-obscured-control"]);
  });

  it("compares exact pose regions and refuses missing or ambiguous pairs", () => {
    const loading = frame({ surface, skeleton: [element] });
    const ready = frame({
      surface,
      regions: [{ ...element, key: "ready", box: [35, 50, 120, 32] }],
    });
    const pairs = [{ before: "one", after: "ready" }];
    expect(compareDesign("skeleton", loading, ready, pairs)).toMatchObject({
      findings: [{ kind: "skeleton-layout-mismatch" }],
      measurements: [{ delta: 30 }],
    });
    expect(
      compareDesign("skeleton", loading, { ...ready, regions: [] }, pairs).unavailable,
    ).toMatch(/unmatched/);
    expect(
      compareDesign(
        "skeleton",
        loading,
        { ...ready, regions: [...ready.regions, ...ready.regions] },
        pairs,
      ).unavailable,
    ).toMatch(/unmatched/);
    expect(
      compareDesign("skeleton", loading, { ...ready, width: 1440 }, pairs).unavailable,
    ).toMatch(/viewport/);
    expect(compareDesign("skeleton", loading, ready).unavailable).toMatch(/explicit/);
  });

  it("compares geometric, text and surface failures without treating missing data as a pass", () => {
    const before = frame({
      surface,
      regions: [{ ...element, surfaceRatio: 1.2 }],
      text: [{ ...text, contrast: { ratio: 7, minimum: 4.5 } }],
    });
    const dark = frame({
      surface,
      theme: "dark",
      regions: [{ ...element, surfaceRatio: 1.02 }],
      text: [{ ...text, contrast: { ratio: 2, minimum: 4.5 } }],
    });
    expect(compareDesign("theme", before, dark).findings.map((f) => f.kind)).toEqual([
      "theme-surface-contrast",
      "theme-contrast",
    ]);
    expect(compareDesign("theme", before, { ...dark, geometryUnknown: true }).unavailable).toMatch(
      /absolute/,
    );
    expect(
      compareDesign("theme", before, { ...dark, regions: [], text: [] }, [
        { before: "one", after: "one" },
      ]).findings,
    ).toMatchObject([{ kind: "theme-element-missing" }]);
    const larger = frame({
      surface,
      fontScale: 1.25,
      regions: [element],
      text: [{ ...text, clip: "clipped" }],
    });
    expect(compareDesign("text-size", before, larger).findings.map((f) => f.kind)).toEqual([
      "text-size-layout-break",
    ]);
    expect(compareDesign("text-size", before, { ...larger, fontScale: 1 }).unavailable).toMatch(
      /larger/,
    );
  });
});

it("requires all seven web steps and all twelve supported iOS categories", () => {
  expect(textSizeLadder.web).toHaveLength(7);
  expect(textSizeLadder.phone).toHaveLength(12);
});

it.each(Array.from({ length: 10 }, (_, i) => i))(
  "calibrates uncommon comparison edges against controls (%i)",
  (i) => {
    const light = frame({
      regions: [{ ...element, fillRatio: 1.1 + i / 100 }],
      text: [{ ...text, contrast: { ratio: 8, minimum: 4.5 } }],
    });
    const dark = frame({
      theme: "dark",
      regions: [{ ...element, fillRatio: 1 }],
      text: [{ ...text, contrast: { ratio: 4.2 - i / 10, minimum: 4.5 } }],
    });
    expect(compareDesign("theme", light, dark).findings.map((row) => row.kind)).toEqual([
      "theme-fill-vanishes",
      "theme-contrast",
    ]);
    expect(
      compareDesign("theme", light, { ...dark, regions: light.regions, text: light.text }).findings,
    ).toEqual([]);
    const out = compareDesign("theme", light, { ...dark, regions: [] }, [
      { before: "one", after: "one" },
    ]);
    expect(out.findings.map((row) => row.kind)).toContain("theme-element-missing");
    const large = frame({ fontScale: 1.6, regions: [element], contentWidth: 410 + i });
    expect(
      compareDesign("text-size", { ...light, contentWidth: 390 }, large).findings.map(
        (row) => row.kind,
      ),
    ).toEqual(["text-size-layout-break"]);
    const ordinary = screenDesign(
      frame({
        text: [
          {
            ...text,
            prose: true,
            lines: [
              "The first balanced line has a number of words",
              "The second line contains a number of words",
            ],
          },
        ],
      }),
    );
    expect(ordinary.findings).toEqual([]);
    const compound = screenDesign(
      frame({
        text: [
          {
            ...text,
            prose: true,
            lines: ["Solstice", "The first balanced line has a number of words", "clip."],
          },
        ],
      }),
    );
    expect(compound.findings.map((row) => row.kind)).toEqual(["body-orphan", "body-widow"]);
  },
);

it("accepts only an isolated route alias and an explicit visible witness for the live ladder", () => {
  const options = ["--instance", "design", "--out", "/tmp/ladder", "--expect", "Tasks"];
  expect(parseLadderArgs(["tasks", ...options])).toEqual({
    route: "tasks",
    instance: "design",
    out: "/tmp/ladder",
    expect: "Tasks",
  });
  expect(() => parseLadderArgs(["https://example.org/tasks", ...options])).toThrow(
    /seeded page alias/,
  );
  expect(() => parseLadderArgs(["tasks", ...options.slice(0, 4)])).toThrow(/exact visible text/);
});

it("ranks at most ten different review candidates; unknown calibration is never default", () => {
  const flags = Array.from({ length: 20 }, (_, i) => ({
    kind: "off-scale-unmeasured",
    grade: "review-candidate" as const,
    detail: String(i),
    elements: [{ ...element, box: [i, 10, 50, 30] as Box }],
  }));
  const keyboard = { ...flags[0]!, kind: "keyboard-obscured-control" };
  expect(calibrationFor("web", flags[0]!.kind)).toEqual({
    useful: 0,
    noise: 0,
    sample: 0,
    rate: null,
    byDefault: false,
  });
  expect(reviewerFindings("web", flags)).toEqual([]);
  const result = reviewerFindings("web", [...flags, ...flags, keyboard], true);
  expect(result).toHaveLength(10);
  expect(result[0]).toMatchObject({ number: 1, kind: keyboard.kind });
  expect(result.at(-1)?.number).toBe(10);
  expect(new Set(result.map((f) => JSON.stringify(f.elements[0]?.box))).size).toBe(9);
});

it("theme contrast is a parity check, not a duplicate of an equally weak colour", () => {
  const light = (ratio: number) =>
    frame({ text: [{ ...text, contrast: { ratio, minimum: 4.5 } }] });
  const dark = (ratio: number) => ({ ...light(ratio), theme: "dark" as const });
  expect(compareDesign("theme", light(3), dark(3.4)).findings).toEqual([]);
  expect(compareDesign("theme", light(4.49), dark(4.51)).findings).toEqual([]);
  expect(compareDesign("theme", light(4.03), dark(7.38)).findings.map((f) => f.kind)).toEqual([
    "theme-contrast",
  ]);
});
