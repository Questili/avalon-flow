import { KinOrgId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  KIN_LIST_NEW_FIELD_TYPES,
  kinListNewCheck,
  kinListNewEmptyDraft,
  kinListNewField,
  type KinListNewDraft,
} from "./kinListNew.ts";
import { KIN_LIST_ACCEPT } from "./kinLists.ts";

const orgId = KinOrgId.make("org");
const draft = (patch: Partial<KinListNewDraft>): KinListNewDraft => ({
  ...kinListNewEmptyDraft(),
  ...patch,
});

describe("kinListNewCheck", () => {
  it("sends the name, fields and categories as list_define takes them", () => {
    expect(
      kinListNewCheck(
        orgId,
        draft({
          name: "  Leave requests ",
          fields: [
            { ...kinListNewField("a"), label: " Starts ", type: "date" },
            {
              ...kinListNewField("b"),
              label: "Kind",
              type: "choice",
              choices: "Sick, Holiday,,Sick",
            },
            // A row left unnamed is dropped, not refused.
            kinListNewField("c"),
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
        accept: [...KIN_LIST_ACCEPT],
      },
    });
  });

  it("leaves out categories and amount nobody asked for", () => {
    const checked = kinListNewCheck(orgId, draft({ name: "Rooms" }));
    expect(checked.ok && checked.input).toEqual({
      orgId,
      name: "Rooms",
      fields: [],
      accept: [...KIN_LIST_ACCEPT],
    });
  });

  it("says what is wrong with each part, by field row", () => {
    expect(
      kinListNewCheck(
        orgId,
        draft({
          name: "123",
          fields: [
            { ...kinListNewField("a"), label: "Kind", type: "choice", choices: " , " },
            { ...kinListNewField("b"), label: "kind" },
            { ...kinListNewField("c"), label: "42" },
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
    const checked = kinListNewCheck(
      orgId,
      draft({
        name: "x".repeat(61),
        fields: Array.from({ length: 21 }, (_, index) => ({
          ...kinListNewField(`f${index}`),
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
    expect(KIN_LIST_NEW_FIELD_TYPES).toEqual([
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
