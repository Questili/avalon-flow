import { describe, expect, it } from "@effect/vitest";

import { loadFeatureMap } from "./featureMap.ts";
import { findPlaces, placeWords } from "./placeTool.ts";
import { AVALON_PLACES } from "./places.ts";

describe("Avalon places", () => {
  it.each(["pin", "pin space", "unpin", "reorder bar"])("finds bar controls for %s", (words) => {
    expect(findPlaces(words, "member").matches[0]).toMatchObject({
      id: "bottom-bar",
      reach: "yes",
      phone: expect.stringContaining("Settings › Spaces"),
    });
  });
  it("the places module matches the map", () => {
    expect(
      AVALON_PLACES,
      "Regenerate with: node apps/server/scripts/avalon-feature-map.ts --places src/avalon/featureMap/places.ts",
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
  ])("finds the path for %s", (about, id) => {
    expect(findPlaces(about, "owner").matches[0]).toMatchObject({
      id,
      say:
        about === "restore space"
          ? "Spaces › Archived › the Space › Bring it back"
          : "Spaces › the Space › Manage › Archive it",
      phone: expect.stringContaining("On the phone, open"),
    });
  });

  it.each([
    ["connection-add", "Settings › Connections › Company mail › Add company mail"],
    ["company", "Settings › Company details"],
    ["agent-create", "New › New agent"],
  ])("placeWords renders %s", (id, words) => {
    expect(placeWords(AVALON_PLACES.find((place) => place.id === id)?.web ?? [])).toBe(words);
  });

  it.each([
    [["home"], "Chats"],
    [["home", "chat", "button:Attach files"], "a chat › Attach files"],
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
