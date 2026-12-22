import { describe, expect, it } from "vite-plus/test";

import { avalonDocBlockIndex, avalonDocBlocks, avalonDocParts } from "./avalonDocBlocks.ts";

describe("avalonDocBlocks", () => {
  it.each([
    [
      "a chart and a titled visual",
      "```avalon_chart\n{}\n```\n\n~~~~avalon_visual Funnel  \n<p>```</p>\n~~~~",
      [
        { kind: "chart", info: "", content: "{}" },
        { kind: "visual", info: "Funnel", content: "<p>```</p>" },
      ],
    ],
    [
      "a block saved before the rename",
      "```kin_chart\n{}\n```\n\n```kin_visual Funnel\n<p>\n```",
      [
        { kind: "chart", info: "", content: "{}" },
        { kind: "visual", info: "Funnel", content: "<p>" },
      ],
    ],
    ["inside another fence it is code", "````md\n```avalon_chart\n{}\n```\n````", []],
    [
      "a longer closing fence closes; one with words does not",
      "```avalon_chart\n{}\n``` no\n`````",
      [{ kind: "chart", info: "", content: "{}\n``` no" }],
    ],
    ["indented four spaces is not a fence", "    ```avalon_chart\n{}\n```", []],
    ["an unclosed block draws nothing", "```avalon_visual T\n<p>", []],
    [
      "CRLF line endings",
      "```avalon_chart\r\n{}\r\n```",
      [{ kind: "chart", info: "", content: "{}" }],
    ],
  ] as const)("%s", (_name, body, expected) => {
    expect(avalonDocBlocks(body)).toEqual(expected);
  });

  it("cuts the body around its blocks, keeping other fences and the text between", () => {
    const chart = { kind: "chart", info: "", content: "{}" } as const;
    expect(
      avalonDocParts(
        "Intro\n\n```avalon_chart\n{}\n```\n\n```avalon_chart\n{}\n```\n```ts\nx\n```\nEnd",
      ),
    ).toEqual([
      { type: "text", text: "Intro\n" },
      { type: "block", block: chart },
      { type: "block", block: chart },
      { type: "text", text: "```ts\nx\n```\nEnd" },
    ]);
    expect(avalonDocParts("```avalon_visual T\n<p>")).toEqual([
      { type: "text", text: "```avalon_visual T\n<p>" },
    ]);
  });

  it("finds a reader's block by kind and text, its trailing newline or not", () => {
    const blocks = avalonDocBlocks(
      '```avalon_chart\n{"a":1}\n```\n```avalon_visual X\n{"a":1}\n```',
    );
    expect(avalonDocBlockIndex(blocks, "visual", '{"a":1}\n')).toBe(1);
    expect(avalonDocBlockIndex(blocks, "chart", '{"a":1}')).toBe(0);
    expect(avalonDocBlockIndex(blocks, "chart", "{}")).toBe(-1);
  });
});
