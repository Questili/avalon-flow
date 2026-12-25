import { expect, it } from "vite-plus/test";

import { avalonOneAtATime } from "./avalonOneAtATime";

it("a second call in the same tick does nothing; the next runs once the first ends, even badly", async () => {
  const once = avalonOneAtATime();
  const ran: Array<string> = [];
  const run = (name: string, fails = false) =>
    once(async () => {
      ran.push(name);
      await Promise.resolve();
      if (fails) throw new Error(name);
      return name;
    });
  await expect(Promise.all([run("first"), run("second")])).resolves.toEqual(["first", undefined]);
  await expect(run("third", true)).rejects.toThrow("third");
  await expect(run("fourth")).resolves.toBe("fourth");
  expect(ran).toEqual(["first", "third", "fourth"]);
});
