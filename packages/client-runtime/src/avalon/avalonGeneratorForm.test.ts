import { describe, expect, it } from "vite-plus/test";

import { textGeneratorForm } from "../textGenerators.ts";
import { avalonGeneratorChange, avalonGeneratorView } from "./avalonGeneratorForm.ts";

const key = { sourceId: null, text: "invented" };
const custom = avalonGeneratorChange(textGeneratorForm([], null), { preset: "custom" });
const typed = (form: typeof custom, text: string) => {
  let now = form;
  for (let end = 1; end <= text.length; end++)
    now = avalonGeneratorChange(now, { baseUrl: text.slice(0, end) });
  return now;
};

describe("the text generator form", () => {
  it("starts with no key or address for each service, and keeps the name", () => {
    const first = avalonGeneratorChange(textGeneratorForm([], null), { key });
    expect(avalonGeneratorChange(first, { preset: first.preset })).toBe(first);
    for (const preset of ["openrouter", "custom"] as const)
      expect(avalonGeneratorChange(first, { preset }).key.text).toBe("");

    const named = { ...typed(custom, "https://one.example/v1"), label: "Mine" };
    const back = avalonGeneratorChange(avalonGeneratorChange(named, { preset: "openai" }), {
      preset: "custom",
    });
    expect(back).toMatchObject({ baseUrl: "", label: "Mine" });
  });

  it("keeps the key through letters, a corrected path, and an address typed after it", () => {
    const first = typed(avalonGeneratorChange(custom, { key }), "https://one.example/v");
    const left = avalonGeneratorChange(first, {});
    expect(left.key.text).toBe("invented");
    const path = avalonGeneratorChange(
      avalonGeneratorChange(left, { baseUrl: "https://one.example/v1" }),
      {},
    );
    expect(avalonGeneratorView(path, []).generator).toMatchObject({
      baseUrl: "https://one.example/v1",
      apiKey: "invented",
    });
  });

  it("clears the key for another server when the first was typed without https://", () => {
    for (const host of ["one.example", "localhost:11434"]) {
      const tried = avalonGeneratorChange(avalonGeneratorChange(typed(custom, host), { key }), {
        attempted: true,
      });
      expect(tried.key.text).toBe("invented");
      const whole = avalonGeneratorChange(tried, { baseUrl: `https://${host}` });
      expect(avalonGeneratorView(whole, []).generator).toMatchObject({ apiKey: "invented" });
      const moved = avalonGeneratorChange(tried, { baseUrl: "https://two.example/v1" });
      expect(avalonGeneratorView(moved, []).generator).toBeNull();
      expect(avalonGeneratorChange(moved, { attempted: true }).key.text).toBe("");
    }
  });

  it("clears the key for another server, and stops one save to say so", () => {
    const first = avalonGeneratorChange(typed(custom, "https://one.example/v1"), { key });
    const moved = avalonGeneratorChange(first, { baseUrl: "https://two.example/v1" });
    const stopped = avalonGeneratorView(moved, []);
    expect(stopped.generator).toBeNull();
    expect(stopped.keyNote).toContain("The key was cleared because");

    const said = avalonGeneratorChange(moved, { attempted: true });
    expect(said.key.text).toBe("");
    expect(avalonGeneratorView(said, [])).toMatchObject({
      generator: { baseUrl: "https://two.example/v1", apiKey: "" },
      keyNote: stopped.keyNote,
    });
    // Typing onto a key that should be gone doesn't keep it.
    const more = avalonGeneratorChange(moved, { key: { sourceId: null, text: "invented2" } });
    expect(more.key.text).toBe("");
    const other = avalonGeneratorChange(said, { key: { sourceId: null, text: "other" } });
    expect(avalonGeneratorView(other, [])).toMatchObject({
      generator: { apiKey: "other" },
      keyNote: null,
    });
  });
});
