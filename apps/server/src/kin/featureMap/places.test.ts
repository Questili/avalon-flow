import { describe, expect, it } from "@effect/vitest";

import { loadFeatureMap } from "./featureMap.ts";
import { findPlaces, placeWords } from "./placeTool.ts";
import { KIN_PLACES } from "./places.ts";

describe("Kin places", () => {
  it.each(["pin", "pin space", "unpin", "reorder bar"])("finds bar controls for %s", (words) => {
    expect(findPlaces(words, "member").matches[0]).toMatchObject({
      id: "bottom-bar",
      reach: "yes",
      phone: expect.stringContaining("Bottom bar"),
    });
  });
  it("the places module matches the map", () => {
    expect(
      KIN_PLACES,
      "Regenerate with: node apps/server/scripts/kin-feature-map.ts --places src/kin/featureMap/places.ts",
    ).toEqual(
      loadFeatureMap().features.map(({ id, name, web, phone, roles, note, form, synonyms }) => ({
        id,
        name,
        ...(synonyms === undefined ? {} : { synonyms }),
        web: web ?? [],
        phone: phone ?? [],
        roles,
        note: note ?? "",
        form: form === true,
      })),
    );
  });

  it.each([
    ["archive space", "space-archive"],
    ["restore space", "space-archive"],
    ["workflows", "space-workflows"],
  ])("finds web and phone paths for %s", (about, id) => {
    expect(findPlaces(about, "owner").matches[0]).toMatchObject({
      id,
      say: expect.stringContaining(about === "restore space" ? "Archived" : "Spaces"),
      phone: expect.stringContaining("Settings › Spaces"),
    });
  });

  it.each([
    ["connection-add", "Settings › Connections › Company mail › Add company mail"],
    ["sections-settings", "Settings › Sections"],
    ["company", "Settings › Company details"],
    ["agent-create", "New › New agent"],
  ])("placeWords renders %s", (id, words) => {
    expect(placeWords(KIN_PLACES.find((place) => place.id === id)?.web ?? [])).toBe(words);
  });

  it.each([
    [["home"], "Chats"],
    [["home", "chat", "button:Attach files"], "a chat › Attach files"],
    [["clients", "?client"], "Clients › a client"],
    [["tasks", "?task"], "Tasks › a task"],
    [["money", "?list"], "Money › a list"],
    [["files", "?doc"], "Files › a doc"],
  ] as const)("renders route placeholders as instructions (%j)", (steps, words) => {
    expect(placeWords(steps)).toBe(words);
  });

  it("does not direct people to the retired Docs views", () => {
    expect(
      findPlaces(
        "See what is being worked on as a map, grouped by project, and read a card in place",
        "member",
      ).matches,
    ).toEqual([]);
    expect(
      findPlaces("Files, with docs, uploads, made PDFs and playbooks in folders", "member")
        .matches[0],
    ).toMatchObject({
      id: "docs",
      say: "Files",
    });
  });

  it("a member asking to add an agent gets reach owner", () => {
    expect(findPlaces("add an agent", "member").matches[0]).toMatchObject({
      id: "agent-create",
      say: "New › New agent",
      reach: "owner",
      note: "The owner or a co-owner does this.",
    });
  });
});

it("the personal bar can be changed with a Space tool", () => {
  expect(loadFeatureMap().features.find((entry) => entry.id === "bottom-bar")?.tools).toContain(
    "space_shape",
  );
});
