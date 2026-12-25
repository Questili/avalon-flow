import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { useAvalonListPull } from "./useAvalonListPull";

async function mount(refresh: () => void | Promise<unknown>) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement("div"));
  const seen: { current: ReturnType<typeof useAvalonListPull> | null } = { current: null };
  function Probe() {
    seen.current = useAvalonListPull(false, refresh);
    return null;
  }
  await act(async () => root.render(<Probe />));
  return {
    refreshing: () => seen.current!.refreshing,
    pull: () => act(async () => seen.current!.onRefresh()),
    [Symbol.asyncDispose]: () => act(async () => root.unmount()),
  };
}

it("lets go of the list when a refresh rejects or throws, says so, and can be pulled again", async () => {
  using warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const lost = new Error("Invented refresh fault");
  const reads: Array<PromiseWithResolvers<void>> = [];
  let throws = false;
  await using list = await mount(() => {
    if (throws) throw lost;
    const read = Promise.withResolvers<void>();
    reads.push(read);
    return read.promise;
  });

  await list.pull();
  expect(list.refreshing()).toBe(true);
  await list.pull();
  expect(reads).toHaveLength(1);
  await act(async () => reads[0]!.reject(lost));
  expect(list.refreshing()).toBe(false);
  expect(warn).toHaveBeenCalledExactlyOnceWith(expect.any(String), lost);

  throws = true;
  await list.pull();
  expect(list.refreshing()).toBe(false);
  expect(warn).toHaveBeenCalledTimes(2);

  throws = false;
  await list.pull();
  expect(list.refreshing()).toBe(true);
  await act(async () => reads[1]!.resolve());
  expect(list.refreshing()).toBe(false);
});
