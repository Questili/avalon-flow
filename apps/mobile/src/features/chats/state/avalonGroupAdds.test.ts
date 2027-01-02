import { avalonGroupChoices } from "@t3tools/client-runtime/avalon/avalonGroups";
import { AvalonAgentId, AvalonChatError, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";

import { addToAvalonGroup, avalonGroupAddsProblem } from "./avalonGroupAdds";

const people = [
  { personId: AvalonPersonId.make("ana"), displayName: "Ana Ruiz", handle: "ana" },
  { personId: AvalonPersonId.make("cole"), displayName: "Cole Park", handle: "cole" },
  { personId: AvalonPersonId.make("tess"), displayName: "Tess Lin", handle: "tess" },
];
const picked = avalonGroupChoices({
  leads: {
    leads: [],
    messageable: [{ agentId: AvalonAgentId.make("growth"), name: "Growth" }],
  } as never,
  people: { people, joined: people.map((person) => person.personId) } as never,
  invited: [],
  me: new Set(),
  group: null,
});

/** A host that takes everyone except, the first time it is asked, whoever `refuses` names. */
const host = (refuses: string, cause: unknown) => {
  const asked: Array<string> = [];
  let refused = false;
  return {
    asked,
    add: async ({ name }: { readonly name: string }) => {
      asked.push(name);
      if (name !== refuses || refused) return AsyncResult.success({});
      refused = true;
      return AsyncResult.failure(Cause.fail(cause));
    },
  };
};
/** What the form shows, in English: the words need a screen's translator. */
const said = (adds: Awaited<ReturnType<typeof addToAvalonGroup>>) => {
  let words: string | null = null;
  function Form() {
    words = avalonGroupAddsProblem(adds, useGT(), useMessages(), "en");
    return null;
  }
  renderToStaticMarkup(createElement(Form));
  return words;
};

it("a run that stops part-way says who is in and who isn't, and the next sends only the rest", async () => {
  expect(picked.map((choice) => choice.name)).toEqual([
    "Ana Ruiz",
    "Cole Park",
    "Growth",
    "Tess Lin",
  ]);
  const { asked, add } = host("Growth", new Error("socket closed"));
  const first = await addToAvalonGroup(picked, add);
  expect(asked).toEqual(["Ana Ruiz", "Cole Park", "Growth"]);
  expect(said(first)).toBe(
    "Ana Ruiz and Cole Park are now in the group. Couldn't add Growth. Couldn't reach Avalon Flow. If other websites open, ask whoever runs its computer to check it. If they don't, check your internet connection.",
  );
  const rest = picked.filter((choice) => !first.joined.includes(choice));
  const second = await addToAvalonGroup(rest, add);
  expect(asked.slice(3)).toEqual(["Growth", "Tess Lin"]);
  expect(said(second)).toBeNull();
});

it("a refusal in the host's words still names who it is about, and claims nobody joined", async () => {
  const refusal = new AvalonChatError({ reason: "not_allowed", message: "They left the team." });
  const adds = await addToAvalonGroup(picked, host("Ana Ruiz", refusal).add);
  expect(said(adds)).toBe("Couldn't add Ana Ruiz. They left the team.");
});
