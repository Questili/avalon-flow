import { AvalonOrgId, EnvironmentId } from "@t3tools/contracts";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { expect, it } from "vite-plus/test";

import { avalonFreshNews, rereadAvalonHome } from "./useAvalonBell.ts";

it("news stays new for the whole visit, and no longer on the next one", () => {
  const came = avalonFreshNews({ looking: true, seqs: new Set() }, true, [1]);
  // Marked read on the host while they look.
  const read = avalonFreshNews(came, true, []);
  expect([...read.seqs]).toEqual([1]);
  expect(avalonFreshNews(read, true, [])).toBe(read);

  const left = avalonFreshNews(read, false, []);
  expect([...left.seqs]).toEqual([]);
  // What comes while they are away is new when they are back.
  const back = avalonFreshNews(avalonFreshNews(left, false, [2]), true, [2]);
  expect([...back.seqs]).toEqual([2]);
});

it("a pull on Home reads the Space waits and the bell again, each only where it can be read", async () => {
  const registry = AtomRegistry.make();
  const reads = { open: 0, bell: 0 };
  const answer = (name: keyof typeof reads) =>
    Atom.make(() => {
      reads[name] += 1;
      return AsyncResult.success(reads[name]);
    });
  const [open, page] = [answer("open"), answer("bell")];
  const streamed = Atom.make<boolean | null>(true);
  const allowed = Atom.make(true);
  type Reread = Parameters<typeof rereadAvalonHome>;
  const pull = () =>
    rereadAvalonHome(
      registry,
      { openLive: () => open, openStreamed: () => streamed } as unknown as Reread[1],
      { listRead: { permissionAtom: () => allowed }, page: () => page } as unknown as Reread[2],
      { environmentId: EnvironmentId.make("env"), orgId: AvalonOrgId.make("org") },
    );
  for (const atom of [open, page]) registry.mount(atom);
  await pull();
  expect(reads).toEqual({ open: 2, bell: 2 });
  registry.set(streamed, false);
  registry.set(allowed, false);
  await pull();
  expect(reads).toEqual({ open: 2, bell: 2 });
});
