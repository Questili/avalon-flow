import { AvalonOrgId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  AVALON_LIST_NEW_FIELD_TYPES,
  avalonListNewCheck,
  avalonListNewEmptyDraft,
  avalonListNewField,
  type AvalonListNewDraft,
} from "./avalonListNew.ts";
import { AVALON_LIST_ACCEPT } from "./avalonLists.ts";

const orgId = AvalonOrgId.make("org");
const draft = (patch: Partial<AvalonListNewDraft>): AvalonListNewDraft => ({
  ...avalonListNewEmptyDraft(),
  ...patch,
});

describe("avalonListNewCheck", () => {
  it("sends the name, fields and categories as list_define takes them", () => {
    expect(
      avalonListNewCheck(
        orgId,
        draft({
          name: "  Leave requests ",
          fields: [
            { ...avalonListNewField("a"), label: " Starts ", type: "date" },
            {
              ...avalonListNewField("b"),
              label: "Kind",
              type: "choice",
              choices: "Sick, Holiday,,Sick",
            },
            // A row left unnamed is dropped, not refused.
            avalonListNewField("c"),
          ],
          categories: "Design, Ops, ",
          amount: true,
        }),
      ),
    ).toEqual({
      ok: true,
      input: {
        orgId,
        name: "Leave requests",
        fields: [
          { label: "Starts", type: "date" },
          { label: "Kind", type: "choice", choices: ["Sick", "Holiday"] },
        ],
        categories: ["Design", "Ops"],
        amount: true,
        accept: [...AVALON_LIST_ACCEPT],
      },
    });
  });

  it("leaves out categories and amount nobody asked for", () => {
    const checked = avalonListNewCheck(orgId, draft({ name: "Rooms" }));
    expect(checked.ok && checked.input).toEqual({
      orgId,
      name: "Rooms",
      fields: [],
      accept: [...AVALON_LIST_ACCEPT],
    });
  });

  it("says what is wrong with each part, by field row", () => {
    expect(
      avalonListNewCheck(
        orgId,
        draft({
          name: "123",
          fields: [
            { ...avalonListNewField("a"), label: "Kind", type: "choice", choices: " , " },
            { ...avalonListNewField("b"), label: "kind" },
            { ...avalonListNewField("c"), label: "42" },
          ],
        }),
      ),
    ).toEqual({
      ok: false,
      problems: {
        name: "Give the list a name with letters in it.",
        field: {
          a: "A choice field needs its choices.",
          b: "Two fields have this name.",
          c: "Name this field with letters in it.",
        },
      },
    });
  });

  it("keeps to the host's limits", () => {
    const checked = avalonListNewCheck(
      orgId,
      draft({
        name: "x".repeat(61),
        fields: Array.from({ length: 21 }, (_, index) => ({
          ...avalonListNewField(`f${index}`),
          label: `Field ${"abcdefghijklmnopqrstu"[index]}`,
        })),
        categories: Array.from({ length: 31 }, (_, index) => `C${index}`).join(","),
      }),
    );
    expect(checked).toEqual({
      ok: false,
      problems: {
        name: "Keep names under 60 characters.",
        fields: "Up to 20 fields.",
        categories: "Up to 30 categories.",
      },
    });
  });

  it("offers every type the host takes from the form, link aside", () => {
    expect(AVALON_LIST_NEW_FIELD_TYPES).toEqual([
      "text",
      "number",
      "date",
      "yesno",
      "choice",
      "person",
      "money",
      "file",
    ]);
  });
});
