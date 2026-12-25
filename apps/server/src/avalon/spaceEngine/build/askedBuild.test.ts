import { assert, it } from "@effect/vitest";

import { askedBuildIn, beyondAsked } from "./askedBuild.ts";

const LIVE = `space: yard
name: Yard
kinds:
  jobs:
    title: what
    fields:
      what: {type: text}
    stages: {open: {}, shut: {}}
    moves: {shut: {from: [open], to: shut}}
roles:
  desk:
    jobs: {see: all, show: [what], do: [edit]}
screens:
  home: {all: {list: jobs, show: [what]}}
`;
const asked = { space: "yard", places: ["kinds.jobs.fields.photo"] };
const withPhoto = LIVE.replace(
  "what: {type: text}",
  "what: {type: text}\n      photo: {type: file}",
);

it("an owner's yes covers the parts it named, and their names where things are listed", () => {
  assert.isUndefined(beyondAsked(LIVE, withPhoto, asked));
  assert.isUndefined(
    beyondAsked(LIVE, withPhoto.replaceAll("show: [what]", "show: [what, photo]"), asked),
  );
  const kept = "show: [what], hides: [photo], do";
  assert.isUndefined(beyondAsked(LIVE, withPhoto.replace("show: [what], do", kept), asked));
  assert.isUndefined(beyondAsked(LIVE, `${withPhoto}examples: [{say: It has a photo.}]\n`, asked));

  for (const [more, place] of [
    [
      withPhoto.replace("photo: {type: file}", "photo: {type: file}\n      fee: {type: money}"),
      "fee",
    ],
    [withPhoto.replace("what: {type: text}", "what: {type: text, need: true}"), "what"],
    [withPhoto.replace("do: [edit]", "do: [edit, photo]"), "roles.desk.jobs.do"],
    [withPhoto.replace("show: [what], do", "show: [what, photo, stage], do"), "show"],
    [withPhoto.replace("see: all, show", "see: '1 = 2', show"), "see"],
    [withPhoto.replace("  desk:", "  other:\n    jobs: {see: all}\n  desk:"), "roles.other"],
    [
      withPhoto.replace("kinds:", "kinds:\n  spies: {title: who, fields: {who: {type: text}}}"),
      "spies",
    ],
    [withPhoto.replace("name: Yard", "name: Mine"), "name"],
    ["space: [", "the text"],
  ] as const)
    assert.include(beyondAsked(LIVE, more, asked), place);
});

it("a yes to a new list covers a new Space that keeps that list and no other", () => {
  const visits = { space: "visits", places: ["kinds.visits"] };
  const body = LIVE.replaceAll("jobs", "visits").replace("space: yard", "space: visits");
  assert.isUndefined(beyondAsked(undefined, body, visits));
  assert.strictEqual(beyondAsked(undefined, LIVE, visits), "kinds.jobs");
});

it("an ask names one Space's new parts, never who may see or do what", () => {
  assert.deepStrictEqual(askedBuildIn(["W-1", "build:yard.kinds.jobs.fields.photo"]), asked);
  assert.isUndefined(askedBuildIn(["W-1"]));
  for (const about of [
    ["build:yard"],
    ["build:yard.kinds"],
    ["build:yard.roles.desk"],
    ["build:yard.screens.home"],
    ["build:yard.kinds.jobs"].concat("build:shop.kinds.sales"),
  ])
    assert.property(askedBuildIn(about), "wrong", about.join());
});
